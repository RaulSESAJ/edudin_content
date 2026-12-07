import { Module } from "@nestjs/common";
import { CatalogReadController } from "./catalog-read.controller";
import { CatalogReadService } from "./catalog-read.service";
import { LicensingModule } from "../licensing/licensing.module";

/**
 * Lectura del contenido transferido para el LMS.
 *
 * Separado del CatalogModule (gestion con JWT) porque aqui el consumidor es
 * una escuela, autenticada con token de licencia.
 */
@Module({
  imports: [LicensingModule],
  controllers: [CatalogReadController],
  providers: [CatalogReadService],
  exports: [CatalogReadService],
})
export class CatalogReadModule {}
