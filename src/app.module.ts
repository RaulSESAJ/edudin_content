import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { DbModule } from "./db/db.module";
import { AuthModule } from "./auth/auth.module";
import { MediaModule } from "./media/media.module";
import { CatalogModule } from "./catalog/catalog.module";
import { UsersModule } from "./users/users.module";
import { CatalogReadModule } from "./catalog-read/catalog-read.module";
import { LicensingModule } from "./licensing/licensing.module";
import { TransferModule } from "./transfer/transfer.module";

/**
 * Servidor de contenidos EDUDIN.
 *
 * Proyecto INDEPENDIENTE de edudin-platform y del LMS:
 *  - base de datos propia (DATABASE_URL)
 *  - almacenamiento propio (storage/)
 *  - autenticacion propia (JWT_SECRET)
 *  - puerto propio (3002)
 *
 * Roles:
 *  - admin: gestiona usuarios, reportes y publicacion de contenido.
 *  - creator: sube contenido y gestiona solo lo que el creo.
 */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ".env" }),
    DbModule,
    AuthModule,
    MediaModule,
    CatalogModule,
    UsersModule,
    LicensingModule,
    CatalogReadModule,
    TransferModule,
  ],
})
export class AppModule {}
