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
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";
import { ContentKeyGuard } from "../catalog/content-key.guard";
import { Public } from "../auth/public.decorator";
import { StudyPlansTransferService } from "./study-plans-transfer.service";

class TransferPlanItemDto {
  @IsInt()
  @Min(1)
  grade!: number;

  @IsString()
  subjectName!: string;

  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

class TransferStudyPlanDto {
  @IsUUID("4")
  sourcePlanId!: string;

  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  kind?: string;

  @IsString()
  level!: string;

  @IsOptional()
  @IsBoolean()
  isOfficial?: boolean;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TransferPlanItemDto)
  items!: TransferPlanItemDto[];
}

/**
 * Recepcion de planes de estudio desde edudin-platform (D49).
 *
 *   POST /api/admin/transferred-study-plans   → upsert plan + items
 *   GET  /api/admin/transferred-study-plans   → inventario (depuracion)
 */
@Controller("admin/transferred-study-plans")
@Public()
@UseGuards(ContentKeyGuard)
export class StudyPlansTransferController {
  constructor(private readonly service: StudyPlansTransferService) {}

  @Post()
  @HttpCode(200)
  receive(@Body() dto: TransferStudyPlanDto) {
    return this.service.upsert(dto);
  }

  @Get()
  list() {
    return this.service.list();
  }
}
