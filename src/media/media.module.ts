import { Module } from "@nestjs/common";
import { MediaController } from "./media.controller";
import { MediaService } from "./media.service";
import { BundleService } from "./bundle.service";

@Module({
  controllers: [MediaController],
  providers: [MediaService, BundleService],
  exports: [MediaService, BundleService],
})
export class MediaModule {}
