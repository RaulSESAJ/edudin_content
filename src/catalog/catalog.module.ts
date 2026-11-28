import { Module } from "@nestjs/common";
import { CatalogController } from "./catalog.controller";
import { CatalogService } from "./catalog.service";
import { ContentKeyGuard } from "./content-key.guard";
import { MediaModule } from "../media/media.module";

@Module({
  imports: [MediaModule],
  controllers: [CatalogController],
  providers: [CatalogService, ContentKeyGuard],
  exports: [CatalogService],
})
export class CatalogModule {}
