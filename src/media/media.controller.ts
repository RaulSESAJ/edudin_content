import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { diskStorage } from "multer";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Response } from "express";
import { MediaService, kindFromMime } from "./media.service";
import { STORAGE_DIR } from "./storage.config";
import { Public } from "../auth/public.decorator";

/**
 * Persistencia de archivos subidos.
 * El nombre final (UUID + extension) se decide aqui; la ruta relativa que
 * se guarda en la BD es `<kind>/<uuid><ext>`, y es la MISMA en la que Multer
 * deja el binario. Asi el registro y el archivo siempre coinciden.
 */
const multerStorage = diskStorage({
  destination: (_req, file, cb) => {
    const kind = kindFromMime(file.mimetype, file.originalname);
    const dir = join(STORAGE_DIR, kind);
    mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    const kind = kindFromMime(file.mimetype, file.originalname);
    const ext = EXT_BY_KIND[kind] ?? ".bin";
    cb(null, `${randomUUID()}${ext}`);
  },
});

/** Extension canonica por familia de recurso. */
const EXT_BY_KIND: Record<string, string> = {
  video: ".mp4",
  image: ".png",
  audio: ".mp3",
  pdf: ".pdf",
  html: ".html",
  link: ".bin",
};

const MAX_BYTES = 500 * 1024 * 1024; // 500 MB (video/PDF)

@Controller("media")
export class MediaController {
  constructor(private readonly media: MediaService) {}

  /** Sube un binario. Devuelve el asset registrado + su URL publica. */
  @Post("upload")
  @UseInterceptors(
    FileInterceptor("file", {
      storage: multerStorage,
      limits: { fileSize: MAX_BYTES },
    }),
  )
  async upload(@UploadedFile() file?: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException("No se recibio ningun archivo (campo 'file')");
    }
    const asset = await this.media.saveUpload(file);
    return {
      id: asset.id,
      kind: asset.kind,
      origin: asset.origin,
      mime: asset.mime,
      sizeBytes: asset.sizeBytes,
      url: this.media.assetPublicUrl(asset),
    };
  }

  /** Registra una URL externa (proxy + trazabilidad). */
  @Post("external")
  async registerExternal(
    @Body()
    body: {
      url: string;
      kind: "video" | "image" | "audio" | "pdf" | "html" | "link";
      label?: string;
    },
  ) {
    const asset = await this.media.registerExternal(
      body.url,
      body.kind,
      body.label,
    );
    return {
      id: asset.id,
      kind: asset.kind,
      origin: asset.origin,
      url: asset.originalUrl,
    };
  }

  @Get(":id/meta")
  async meta(@Param("id", ParseUUIDPipe) id: string) {
    const asset = await this.media.getById(id);
    return {
      id: asset.id,
      kind: asset.kind,
      origin: asset.origin,
      mime: asset.mime,
      sizeBytes: asset.sizeBytes,
      label: asset.label,
      url: this.media.assetPublicUrl(asset),
    };
  }

  /**
   * Entrega publica del binario. No requiere JWT: el LMS y la plataforma
   * consumen las URLs directamente (el id opaco actua como token).
   */
  @Public()
  @Get(":id")
  async serve(@Param("id", ParseUUIDPipe) id: string, @Res() res: Response) {
    await this.media.streamAsset(id, res);
  }
}
