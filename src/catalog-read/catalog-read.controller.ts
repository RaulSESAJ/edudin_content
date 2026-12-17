import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from "@nestjs/common";
import { CatalogReadService } from "./catalog-read.service";
import { LicenseGuard } from "../licensing/license.guard";
import { RequireRead } from "../licensing/scopes.decorator";
import { Public } from "../auth/public.decorator";

/**
 * Contenido transferido para el LMS y la plataforma.
 *
 * Requiere credencial de contenido: token de licencia (LMS) o
 * X-Content-Key (plataforma). Se aplica con LicenseGuard.
 *
 *   GET /api/content/courses                    → cursos para la pantalla inicial
 *   GET /api/content/courses/:id/activities     → portadas de actividades
 *   GET /api/content/activities/:id/content     → contenido bajo demanda
 *
 * `@Public()` desactiva el JwtAuthGuard global: la autenticacion la hace
 * LicenseGuard, que entiende el token de licencia del LMS.
 */
@Controller("content")
@Public()
@UseGuards(LicenseGuard)
@RequireRead()
export class CatalogReadController {
  constructor(private readonly catalog: CatalogReadService) {}

  @Get("courses")
  listCourses() {
    return this.catalog.listCourses();
  }

  /** Planes de estudio (D49): oficial y por grado/materia. */
  @Get("study-plans")
  listStudyPlans() {
    return this.catalog.listStudyPlans();
  }

  @Get("courses/:id/activities")
  listActivities(@Param("id", ParseUUIDPipe) id: string) {
    return this.catalog.listActivities(id);
  }

  @Get("activities/:id/content")
  getActivityContent(@Param("id", ParseUUIDPipe) id: string) {
    return this.catalog.getActivityContent(id);
  }
}
