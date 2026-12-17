import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  UseGuards,
} from "@nestjs/common";
import {
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";
import { ContentKeyGuard } from "../catalog/content-key.guard";
import { Public } from "../auth/public.decorator";
import { TransferService } from "./transfer.service";

/* ------------------------------------------------------------------ *
 * DTOs
 *
 * IMPORTANTE: el ValidationPipe global de este servidor usa
 * `forbidNonWhitelisted: true`. Cualquier propiedad que llegue en el body
 * y NO este declarada aqui hace que la peticion entera se rechace con
 * 400 "property X should not exist".
 *
 * Es por lo que `externalConfig` tiene que estar declarado en el DTO y no
 * solo en el servicio: el pipe corta antes de llegar al servicio.
 * ------------------------------------------------------------------ */

class TransferActivityDto {
  @IsUUID("4")
  sourceActivityId!: string;

  /** activity_kind del enum de este servidor. */
  @IsString()
  type!: string;

  @IsString()
  title!: string;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  durationMinutes?: number | null;

  @IsInt()
  @Min(0)
  position!: number;

  /** Destinatario: student | family | teacher (alumno por defecto). */
  @IsOptional()
  @IsIn(["student", "family", "teacher"], {
    message: "audience debe ser student, family o teacher",
  })
  audience?: string;

  /** Id del item de catalogo con el contenido real (opcional). */
  @IsOptional()
  @IsUUID("4")
  catalogItemId?: string | null;

  /**
   * Config libre de la plataforma: vimeoUrl, pdfUrl, wsUrl, quizId...
   * Este servidor NO la interpreta, solo la guarda para que el LMS resuelva
   * la URL ejecutable segun el tipo de actividad.
   */
  @IsOptional()
  @IsObject()
  externalConfig?: Record<string, unknown> | null;
}

class TransferCourseDto {
  @IsUUID("4")
  sourceCourseId!: string;

  @IsString()
  title!: string;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsString()
  level!: string;

  @IsInt()
  @Min(1)
  grade!: number;

  @IsString()
  subjectName!: string;

  @IsOptional()
  @IsString()
  subjectColor?: string | null;

  @IsOptional()
  @IsUUID("4")
  coverAssetId?: string | null;

  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TransferActivityDto)
  activities!: TransferActivityDto[];
}

/* ------------------------------------------------------------------ *
 * Controlador
 * ------------------------------------------------------------------ */

/**
 * Recepcion de cursos transferidos desde edudin-platform.
 *
 * Autenticado con X-Content-Key: es la PLATAFORMA quien envia, no un LMS.
 * Las rutas de lectura para el LMS viven en /api/content/* (LicenseGuard).
 *
 *   POST /api/admin/transferred-courses   → upsert de un curso + actividades
 *   GET  /api/admin/transferred-courses   → inventario (depuracion)
 *
 * El upsert es idempotente por sourceCourseId: reenviar el mismo curso
 * incrementa `version` y reemplaza las actividades, sin duplicar.
 *
 * `@Public()` desactiva el JwtAuthGuard global; despues ContentKeyGuard
 * exige la clave de servicio.
 */
@Controller("admin/transferred-courses")
@Public()
@UseGuards(ContentKeyGuard)
export class TransferController {
  constructor(private readonly transfer: TransferService) {}

  @Post()
  @HttpCode(200)
  receive(@Body() dto: TransferCourseDto) {
    return this.transfer.upsert(dto);
  }

  @Get()
  list() {
    return this.transfer.list();
  }
}
