/**
 * Forma del token emitido por edudin-platform (POST /api/license/token).
 *
 * Se firma con HS256 usando LICENSE_JWT_SECRET, que debe ser IDENTICO en
 * ambos servicios.
 */
export interface LicenseTokenPayload {
  iss: "edudin-platform";
  aud: "edudin-content";
  /** Id de la escuela (schoolId). */
  sub: string;
  plan: "basic" | "extended";
  /** Scopes separados por espacio: "content:read content:local_write". */
  scope: string;
  iat: number;
  exp: number;
}

/** Scopes conocidos. No existe un scope para escribir contenido EDUDIN. */
export const SCOPE_CONTENT_READ = "content:read";
export const SCOPE_LOCAL_WRITE = "content:local_write";

export type Scope = typeof SCOPE_CONTENT_READ | typeof SCOPE_LOCAL_WRITE;

/**
 * Datos de licencia adjuntos al request tras validar el token.
 * Disponibles en los handlers con @License().
 */
export interface LicenseInfo {
  schoolId: string;
  plan: "basic" | "extended";
  scopes: string[];
  /** true si la escuela puede crear/editar contenido PROPIO. */
  canWriteLocal: boolean;
  expiresAt: Date;
}
