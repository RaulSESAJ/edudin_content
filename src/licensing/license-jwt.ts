import {
  createHmac,
  timingSafeEqual,
} from "node:crypto";
import type { LicenseTokenPayload } from "./license.types";

/**
 * Verificacion de JWT HS256.
 *
 * Implementacion minima sin dependencia externa: el token lo emite la
 * plataforma con HS256 (ver LicenseTokenService.signJwt), asi que aqui solo
 * hace falta comprobar la firma y las reclamaciones.
 */

export interface VerifyOptions {
  secret: string;
  /** Tolerancia de reloj en segundos (por defecto 60). */
  clockTolerance?: number;
}

export type VerifyResult =
  | { ok: true; payload: LicenseTokenPayload }
  | { ok: false; reason: string };

function b64urlDecode(input: string): Buffer {
  const pad = input.length % 4 === 0 ? "" : "=".repeat(4 - (input.length % 4));
  return Buffer.from(input.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64");
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** Verifica firma, formato y reclamaciones temporales. */
export function verifyLicenseToken(
  token: string,
  opts: VerifyOptions,
): VerifyResult {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return { ok: false, reason: "Formato de token invalido" };
  }

  const [h, p, sig] = parts;

  let header: { alg?: string; typ?: string };
  try {
    header = JSON.parse(b64urlDecode(h).toString("utf8"));
  } catch {
    return { ok: false, reason: "Cabecera ilegible" };
  }

  if (header.alg !== "HS256") {
    return { ok: false, reason: `Algoritmo no soportado: ${header.alg}` };
  }

  const expected = b64url(
    createHmac("sha256", opts.secret).update(`${h}.${p}`).digest(),
  );
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(sig, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, reason: "Firma invalida" };
  }

  let payload: LicenseTokenPayload;
  try {
    payload = JSON.parse(b64urlDecode(p).toString("utf8"));
  } catch {
    return { ok: false, reason: "Payload ilegible" };
  }

  if (payload.aud !== "edudin-content") {
    return { ok: false, reason: "Audiencia invalida" };
  }
  if (payload.iss !== "edudin-platform") {
    return { ok: false, reason: "Emisor invalido" };
  }

  const now = Math.floor(Date.now() / 1000);
  const tol = opts.clockTolerance ?? 60;

  if (typeof payload.exp !== "number" || payload.exp + tol < now) {
    return { ok: false, reason: "Token expirado" };
  }
  if (typeof payload.iat !== "number" || payload.iat - tol > now) {
    return { ok: false, reason: "Token emitido en el futuro" };
  }

  return { ok: true, payload };
}
