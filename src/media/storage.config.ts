import { join } from "node:path";
import { mkdirSync } from "node:fs";

/** Carpeta fisica donde vive el contenido subido a este servidor. */
export const STORAGE_DIR = join(process.cwd(), "storage");

try {
  mkdirSync(STORAGE_DIR, { recursive: true });
} catch {
  /* ya existe */
}

/** Ruta publica con la que se sirven los binarios: /api/media/<id> */
export const MEDIA_ROUTE_PREFIX = "api/media";

/**
 * URL absoluta con la que un cliente externo (plataforma EDUDIN, LMS)
 * accede a un recurso servido por este servidor.
 */
export function publicAssetUrl(assetId: string): string {
  const base = (process.env.PUBLIC_BASE_URL ?? "http://localhost:3002").replace(
    /\/+$/,
    "",
  );
  return `${base}/${MEDIA_ROUTE_PREFIX}/${assetId}`;
}
