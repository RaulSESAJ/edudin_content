import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { diskStorage } from "multer";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Request, Response } from "express";
import { MediaService, kindFromMime } from "./media.service";
import { BundleService } from "./bundle.service";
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

/**
 * Los ZIP se guardan primero en `storage/tmp/` y BundleService los
 * descomprime. No comparten el diskStorage de los medios porque el destino
 * final no depende del tipo detectado sino del proceso de instalacion.
 */
const bundleStorage = diskStorage({
  destination: (_req, _file, cb) => {
    const dir = join(STORAGE_DIR, "tmp");
    mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    cb(null, `${randomUUID()}${file.originalname.toLowerCase().endsWith(".zip") ? ".zip" : ".bin"}`);
  },
});

@Controller("media")
export class MediaController {
  constructor(
    private readonly media: MediaService,
    private readonly bundles: BundleService,
  ) {}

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

  /**
   * Instala un paquete ZIP como bundle (juego/cuestionario autocontenido).
   * El ZIP debe traer `index.html` en la raiz (o dentro de un unico
   * directorio envolvente). Se valida y descomprime en storage/bundles/<uuid>/.
   */
  @Post("bundle")
  @UseInterceptors(
    FileInterceptor("file", {
      storage: bundleStorage,
      limits: { fileSize: MAX_BYTES },
    }),
  )
  async uploadBundle(@UploadedFile() file?: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException(
        "No se recibio ningun archivo (campo 'file'). Debe ser un .zip",
      );
    }
    if (!file.originalname.toLowerCase().endsWith(".zip")) {
      throw new BadRequestException("El paquete debe ser un archivo .zip");
    }

    const asset = await this.bundles.installFromZip(
      file.path,
      file.originalname,
      file.size,
    );

    // El ZIP temporal ya no se necesita una vez descomprimido.
    try {
      rmSync(file.path, { force: true });
    } catch {
      /* se limpia en la proxima purga */
    }

    return {
      id: asset.id,
      kind: asset.kind,
      origin: asset.origin,
      sizeBytes: asset.sizeBytes,
      url: this.bundles.bundleEntryUrl(asset.id),
    };
  }

  /**
   * Sirve un archivo estatico del bundle.
   * Ruta comodin: cualquier archivo bajo la raiz del paquete.
   * Si el archivo no existe se devuelve index.html (fallback SPA), para
   * que un juego con router interno no rompa al recargar.
   */
  @Public()
  @Get(":id/bundle/*path")
  async serveBundle(
    @Param("id", ParseUUIDPipe) id: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    // Express entrega la parte comodin en `req.params`. Se reconstruye a
    // mano para no depender del nombre que use el router.
    const prefix = `/api/media/${id}/bundle/`;
    const raw = req.path.startsWith(prefix)
      ? req.path.slice(prefix.length)
      : "";
    const relPath = decodeURIComponent(raw || "index.html");
    await this.bundles.streamBundleFile(id, relPath, res);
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
      /** Solo para bundles: URL de entrada del paquete. */
      entryUrl: asset.kind === "bundle" ? this.bundles.bundleEntryUrl(asset.id) : null,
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
