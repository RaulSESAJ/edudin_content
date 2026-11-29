import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { createReadStream, existsSync, statSync, unlinkSync, rmSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";
import { and, eq } from "drizzle-orm";
import type { Response } from "express";
import { DB, type DrizzleDb } from "../db/db.module";
import {
  mediaAssets,
  type MediaAsset,
  type ResourceKind,
} from "../db/schema";
import { STORAGE_DIR, publicAssetUrl } from "./storage.config";

/** Mapa MIME -> extension con la que guardamos el binario. */
const MIME_EXT: Record<string, string> = {
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/svg+xml": ".svg",
  "audio/mpeg": ".mp3",
  "audio/wav": ".wav",
  "audio/ogg": ".ogg",
  "application/pdf": ".pdf",
  "text/html": ".html",
  "application/zip": ".zip",
};

/** Extension -> familia de recurso. */
const EXT_KIND: Record<string, ResourceKind> = {
  ".mp4": "video",
  ".webm": "video",
  ".mov": "video",
  ".png": "image",
  ".jpg": "image",
  ".jpeg": "image",
  ".webp": "image",
  ".gif": "image",
  ".svg": "image",
  ".mp3": "audio",
  ".wav": "audio",
  ".ogg": "audio",
  ".pdf": "pdf",
  ".html": "html",
  ".htm": "html",
  ".zip": "html",
};

export function kindFromMime(
  mime: string | undefined,
  filename: string,
): ResourceKind {
  const ext = extname(filename).toLowerCase();
  const byExt = EXT_KIND[ext];
  if (byExt) return byExt;
  if (mime?.startsWith("video/")) return "video";
  if (mime?.startsWith("image/")) return "image";
  if (mime?.startsWith("audio/")) return "audio";
  if (mime === "application/pdf") return "pdf";
  if (mime === "text/html") return "html";
  return "link";
}

export function isAllowedMime(mime: string | undefined): boolean {
  if (!mime) return false;
  if (mime.startsWith("video/") || mime.startsWith("image/")) return true;
  if (mime.startsWith("audio/")) return true;
  return (
    mime === "application/pdf" ||
    mime === "text/html" ||
    mime === "application/zip"
  );
}

@Injectable()
export class MediaService {
  constructor(@Inject(DB) private readonly db: DrizzleDb) {}

  /** Guarda un archivo subido y registra el `media_asset` correspondiente. */
  async saveUpload(file: Express.Multer.File): Promise<MediaAsset> {
    if (!isAllowedMime(file.mimetype)) {
      throw new BadRequestException(
        `Tipo de archivo no permitido: ${file.mimetype}`,
      );
    }

    const kind = kindFromMime(file.mimetype, file.originalname);

    // Multer ya escribio el binario en <storage>/<kind>/<uuid><ext>.
    // Reconstruimos esa misma ruta relativa a partir de su filename.
    const storedName = file.filename ?? `${randomUUID()}${extname(file.originalname)}`;
    const relPath = `${kind}/${storedName}`.replace(/\\/g, "/");

    const [asset] = await this.db
      .insert(mediaAssets)
      .values({
        origin: "uploaded",
        kind,
        storagePath: relPath,
        originalName: file.originalname,
        mime: file.mimetype,
        sizeBytes: file.size,
        label: file.originalname,
      })
      .returning();

    return asset;
  }

  /**
   * Registra una URL externa como recurso. No descarga el binario: lo deja
   * referenciado para trazabilidad y lo sirve por proxy cuando se solicite.
   */
  async registerExternal(
    url: string,
    kind: ResourceKind,
    label?: string,
  ): Promise<MediaAsset> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new BadRequestException("URL externa invalida");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new BadRequestException("Solo se admiten URLs http/https");
    }

    const [asset] = await this.db
      .insert(mediaAssets)
      .values({
        origin: "external",
        kind,
        originalUrl: parsed.toString(),
        label: label ?? parsed.hostname,
        mime: null,
        sizeBytes: null,
      })
      .returning();

    return asset;
  }

  async getById(id: string): Promise<MediaAsset> {
    const [asset] = await this.db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.id, id))
      .limit(1);
    if (!asset) {
      throw new NotFoundException("Recurso no encontrado");
    }
    return asset;
  }

  /** URL publica de un recurso (uploaded -> /media/:id; external -> original). */
  assetPublicUrl(asset: MediaAsset): string {
    if (asset.origin === "external" && asset.originalUrl) {
      return asset.originalUrl;
    }
    return publicAssetUrl(asset.id);
  }

  /** Delete fisico + registro (usado al eliminar un ítem de catálogo). */
  async deleteById(id: string): Promise<void> {
    const asset = await this.getById(id);
    if (asset.origin === "uploaded" && asset.storagePath) {
      if (asset.kind === "bundle") {
        // Un bundle es un directorio completo, no un archivo.
        try {
          rmSync(this.resolveStoragePath(asset.storagePath), {
            recursive: true,
            force: true,
          });
        } catch {
          /* directorio ya ausente */
        }
      } else {
        const abs = this.resolveStoragePath(asset.storagePath);
        if (existsSync(abs)) {
          try {
            unlinkSync(abs);
          } catch {
            /* archivo ya ausente */
          }
        }
      }
    }
    await this.db.delete(mediaAssets).where(eq(mediaAssets.id, id));
  }

  /**
   * Stream de un recurso. Para `uploaded` lee del disco; para `external`
   * hace proxy del binario remoto y transmite la respuesta.
   */
  async streamAsset(id: string, res: Response): Promise<void> {
    const asset = await this.getById(id);

    if (asset.origin === "external") {
      if (!asset.originalUrl) {
        throw new NotFoundException("Recurso externo sin URL");
      }
      await this.proxyExternal(asset.originalUrl, res);
      return;
    }

    if (!asset.storagePath) {
      throw new NotFoundException("Recurso sin archivo asociado");
    }

    const abs = this.resolveStoragePath(asset.storagePath);
    if (!existsSync(abs)) {
      throw new NotFoundException("Archivo no encontrado en disco");
    }

    const stat = statSync(abs);
    if (asset.mime) res.setHeader("Content-Type", asset.mime);
    res.setHeader("Content-Length", String(stat.size));
    res.setHeader("Cache-Control", "public, max-age=86400");
    createReadStream(abs).pipe(res);
  }

  private async proxyExternal(url: string, res: Response): Promise<void> {
    const upstream = await fetch(url, {
      headers: { Accept: "*/*" },
      redirect: "follow",
    });

    if (!upstream.ok || !upstream.body) {
      throw new NotFoundException(
        `No se pudo obtener el recurso externo (${upstream.status})`,
      );
    }

    const contentType = upstream.headers.get("content-type");
    const contentLength = upstream.headers.get("content-length");
    if (contentType) res.setHeader("Content-Type", contentType);
    if (contentLength) res.setHeader("Content-Length", contentLength);
    res.setHeader("Cache-Control", "public, max-age=3600");

    const reader = upstream.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(value);
    }
    res.end();
  }

  private resolveStoragePath(relPath: string): string {
    const normalized = normalize(relPath).replace(/^([/\\])+/, "");
    if (normalized.startsWith("..") || normalized.includes(`..${sep}`)) {
      throw new BadRequestException("Ruta de almacenamiento invalida");
    }
    return join(STORAGE_DIR, normalized);
  }

  /** Assets ordenados de un ítem de catálogo (para el manifest). */
  async listAssetsByIds(ids: string[]): Promise<MediaAsset[]> {
    if (ids.length === 0) return [];
    const rows = await this.db.select().from(mediaAssets);
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids
      .map((id) => byId.get(id))
      .filter((a): a is MediaAsset => Boolean(a));
  }

  async findUploadedByPath(path: string): Promise<MediaAsset | null> {
    const [asset] = await this.db
      .select()
      .from(mediaAssets)
      .where(
        and(eq(mediaAssets.origin, "uploaded"), eq(mediaAssets.storagePath, path)),
      )
      .limit(1);
    return asset ?? null;
  }
}
