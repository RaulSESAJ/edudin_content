import { Module } from "@nestjs/common";
import { LicenseGuard } from "./license.guard";

/**
 * Validacion de licencias de las escuelas.
 *
 * No tiene controladores propios: solo expone LicenseGuard, que se usa con
 * @UseGuards en las rutas que consumen el LMS.
 *
 * Requiere en el .env:
 *   LICENSE_JWT_SECRET=<el mismo que edudin-platform>
 */
@Module({
  providers: [LicenseGuard],
  exports: [LicenseGuard],
})
export class LicensingModule {}
