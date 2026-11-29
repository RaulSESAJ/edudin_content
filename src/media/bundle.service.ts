import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { mkdirSync, createReadStream, statSync, existsSync, rmSync } from "node:fs";
import { join, normalize, sep, extname, resolve } from "node:path";
import unzipper from "unzipper";
import type { Response } from "express";
import { eq } from "drizzle-orm";
import { DB, type DrizzleDb } from "../db/db.module";
import { mediaAssets, type MediaAsset } from "../db/schema";
import { STORAGE_DIR, publicAssetUrl } from "./storage.config";

/* ------------------------------------------------------------------ */
/* Limites                                                             */
/* ------------------------------------------------------------------ */

/** Numero maximo de entradas en el ZIP (corta bombas de archivos). */
const MAX_ENTRIES = 5_000;

/**
 * Bytes maximos descomprimidos. Se controla aparte del tamano del ZIP
 * porque un zip bomb declara un tamano comprimido minimo y expande a GB.
 */
const MAX_UNCOMPRESSED_BYTES = 500 * 1024 * 1024; // 500 MB

/** Profundidad maxima de directorios dentro del paquete. */
const MAX_DEPTH = 10;

/** Punto de entrada obligatorio del paquete. */
const ENTRY_FILE = "index.html";

/** Directorio donde viven los bundles descomprimidos. */
export const BUNDLES_DIR = join(STORAGE_DIR, "bundles");

/* ------------------------------------------------------------------ */
/* MIME por extension (para servir los estaticos del bundle)           */
/* ------------------------------------------------------------------ */

const MIME_BY_EXT: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
};

function mimeForPath(p: string): string {
  return MIME_BY_EXT[extname(p).toLowerCase()] ?? "application/octet-stream";
}

/* ------------------------------------------------------------------ */
/* Servicio                                                            */
/* ------------------------------------------------------------------ */

@Injectable()
export class BundleService {
  constructor(@Inject(DB) private readonly db: DrizzleDb) {}

  /**
   * Recibe un ZIP ya escrito en disco por Multer, valida su contenido y lo
   * descomprime en storage/bundles/<uuid>/. Registra el media_asset.
   *
   * Fallos posibles y por que se rechazan:
   *  - zip-slip: entradas con `..` o ruta absoluta escriben fuera del destino
   *  - zip bomb: entradas excesivas o expansion gigante agota el disco
   *  - sin entry point: el paquete no es servible
   */
  async installFromZip(
    zipPath: string,
    originalName: string,
    sizeBytes: number,
  ): Promise<MediaAsset> {
    const bundleId = randomUUID();
    const targetDir = join(BUNDLES_DIR, bundleId);

    mkdirSync(targetDir, { recursive: true });

    try {
      const directory = await unzipper.Open.file(zipPath);

      const entries = directory.files ?? [];
      if (entries.length === 0) {
        throw new BadRequestException("El paquete ZIP esta vacio");
      }
      if (entries.length > MAX_ENTRIES) {
        throw new BadRequestException(
          `El paquete tiene ${entries.length} archivos; el máximo es ${MAX_ENTRIES}`,
        );
      }

      // 1) Validar TODAS las rutas antes de escribir nada.
      for (const entry of entries) {
        this.assertSafeEntryPath(entry.path);
      }

      // 2) Control de expansion antes de extraer.
      const declared = entries.reduce(
        (sum, e) => sum + (Number(e.uncompressedSize) || 0),
        0,
      );
      if (declared > MAX_UNCOMPRESSED_BYTES) {
        throw new BadRequestException(
          `El paquete expande a ${Math.round(
            declared / (1024 * 1024),
          )} MB; el máximo es ${MAX_UNCOMPRESSED_BYTES / (1024 * 1024)} MB`,
        );
      }

      // 3) Extraer con verificacion del tamano real escrito.
      const rootPrefix = detectRootPrefix(entries);
      let written = 0;

      for (const entry of entries) {
        if (entry.type === "Directory") continue;

        // Quita el directorio envolvente (`mi-juego/index.html` -> `index.html`).
        const rel = rootPrefix
          ? entry.path.slice(rootPrefix.length)
          : entry.path;
        if (!rel) continue;

        const abs = join(targetDir, rel);
        mkdirSync(join(abs, ".."), { recursive: true });

        const content = await entry.buffer();
        written += content.length;
        if (written > MAX_UNCOMPRESSED_BYTES) {
          throw new BadRequestException(
            "El paquete supera el tamaño máximo descomprimido",
          );
        }

        const { writeFile } = await import("node:fs/promises");
        await writeFile(abs, content);
      }

      // 4) El paquete debe ser servible.
      const entryFile = join(targetDir, ENTRY_FILE);
      if (!existsSync(entryFile)) {
        throw new BadRequestException(
          `El paquete no contiene ${ENTRY_FILE} en la raíz`,
        );
      }

      const [asset] = await this.db
        .insert(mediaAssets)
        .values({
          origin: "uploaded",
          kind: "bundle",
          storagePath: `bundles/${bundleId}`,
          originalName,
          mime: "text/html",
          sizeBytes,
          label: originalName,
        })
        .returning();

      return asset;
    } catch (err) {
      // Cualquier fallo deja el directorio a medias: se borra completo.
      try {
        rmSync(targetDir, { recursive: true, force: true });
      } catch {
        /* nada que limpiar */
      }
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException(
        `No se pudo procesar el paquete: ${(err as Error).message}`,
      );
    }
  }

  /**
   * Rechaza entradas que escapan del directorio destino.
   * Cubre: rutas absolutas, `..`, y separadores de Windows.
   */
  private assertSafeEntryPath(entryPath: string): void {
    const p = entryPath.replace(/\\/g, "/");

    if (p.startsWith("/") || /^[a-zA-Z]:/.test(p)) {
      throw new BadRequestException(`Ruta absoluta en el paquete: ${entryPath}`);
    }
    if (p.split("/").some((seg) => seg === "..")) {
      throw new BadRequestException(
        `Ruta con '..' en el paquete: ${entryPath}`,
      );
    }
    if (p.split("/").length > MAX_DEPTH) {
      throw new BadRequestException(
        `El paquete excede la profundidad máxima de directorios: ${entryPath}`,
      );
    }
    if (!p.trim()) {
      throw new BadRequestException("Entrada con nombre vacío en el paquete");
    }
  }

  /** URL publica de un bundle (su index.html). */
  bundleEntryUrl(assetId: string): string {
    const base = (process.env.PUBLIC_BASE_URL ?? "http://localhost:3002").replace(
      /\/+$/,
      "",
    );
    return `${base}/api/media/${assetId}/bundle/${ENTRY_FILE}`;
  }

  /**
   * Sirve un archivo estatico del bundle.
   * `relPath` ya viene del controlador; aqui se vuelve a validar porque
   * es la unica barrera contra traversal en lectura.
   */
  async streamBundleFile(
    assetId: string,
    relPath: string,
    res: Response,
  ): Promise<void> {
    const [asset] = await this.db
      .select()
      .from(mediaAssets)
      .where(eqAsset(assetId))
      .limit(1);

    if (!asset || asset.kind !== "bundle" || !asset.storagePath) {
      throw new NotFoundException("Bundle no encontrado");
    }

    const bundleDir = resolve(STORAGE_DIR, asset.storagePath);
    if (!existsSync(bundleDir)) {
      throw new NotFoundException("Bundle no encontrado en disco");
    }

    const rel = normalize(relPath || ENTRY_FILE).replace(/^([/\\])+/, "");
    if (rel.startsWith("..") || rel.includes(`..${sep}`)) {
      throw new BadRequestException("Ruta de bundle invalida");
    }

    const abs = resolve(bundleDir, rel);

    // Segunda barrera: la ruta resuelta debe seguir dentro del bundle.
    if (!abs.startsWith(bundleDir + sep) && abs !== bundleDir) {
      throw new BadRequestException("Ruta fuera del bundle");
    }

    if (!existsSync(abs) || !statSync(abs).isFile()) {
      // SPA fallback: cualquier ruta desconocida devuelve index.html, para
      // que un juego con router por hash/historia no rompa al recargar.
      const index = join(bundleDir, ENTRY_FILE);
      if (existsSync(index)) {
        return this.sendFile(index, res, "text/html; charset=utf-8");
      }
      throw new NotFoundException("Archivo no encontrado en el bundle");
    }

    return this.sendFile(abs, res, mimeForPath(abs));
  }

  private sendFile(abs: string, res: Response, mime: string): void {
    const stat = statSync(abs);
    res.setHeader("Content-Type", mime);
    res.setHeader("Content-Length", String(stat.size));
    // Los bundles llevan hash en los nombres (Vite), pero el index no:
    // cache corta para el HTML, larga para el resto.
    const isHtml = mime.startsWith("text/html");
    res.setHeader(
      "Cache-Control",
      isHtml ? "public, max-age=60" : "public, max-age=3600",
    );
    // El contenido se incrusta en un iframe sandbox: se aisla con CSP.
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; " +
        "img-src 'self' data: blob:; media-src 'self' data: blob:; " +
        "connect-src 'self' data: blob:; frame-ancestors *",
    );
    createReadStream(abs).pipe(res);
  }

  /** Borra el directorio fisico de un bundle (al eliminar el asset). */
  removeBundleDir(storagePath: string): void {
    const dir = resolve(STORAGE_DIR, storagePath);
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }

  /** Para el manifest: URL de entrada del bundle. */
  static entryUrl(assetId: string): string {
    return publicAssetUrl(assetId) + `/bundle/${ENTRY_FILE}`;
  }
}

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

function eqAsset(id: string) {
  return eq(mediaAssets.id, id);
}

/**
 * Detecta si todas las entradas comparten un directorio raiz unico
 * (tipico de `vite build` empaquetado como `mi-juego/dist/index.html`).
 * Devuelve el prefijo con barra final, o "" si los archivos ya estan
 * en la raiz del ZIP.
 */
function detectRootPrefix(entries: Array<{ path: string }>): string {
  const files = entries
    .filter((e) => !e.path.endsWith("/"))
    .map((e) => e.path.replace(/\\/g, "/"));

  if (files.length === 0) return "";

  const hasRootIndex = files.some(
    (f) => f.toLowerCase() === ENTRY_FILE,
  );
  if (hasRootIndex) return "";

  const firstSegments = new Set(
    files.map((f) => (f.includes("/") ? f.split("/")[0] : "")),
  );
  if (firstSegments.size !== 1) return "";

  const only = [...firstSegments][0];
  if (!only) return "";
  return `${only}/`;
}
