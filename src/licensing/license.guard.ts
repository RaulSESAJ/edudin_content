import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { verifyLicenseToken } from "./license-jwt";
import type { LicenseInfo } from "./license.types";
import { SCOPES_KEY } from "./scopes.decorator";

/** Request con la licencia adjunta tras pasar el guard. */
export interface LicensedRequest extends Request {
  license?: LicenseInfo;
}

/**
 * Valida el token de contenido que presenta el LMS de una escuela.
 *
 * Espera UNA de dos credenciales:
 *
 *   Authorization: Bearer <token de licencia>   → LMS (valida licencia)
 *   X-Content-Key: <CONTENT_API_KEY>            → plataforma (clave de servicio)
 *
 * El token de licencia lo emite edudin-platform (POST /api/license/token) y
 * caduca en 24 h. La clave de servicio es estatica y solo la conoce la
 * plataforma, que no puede mantener una licencia por escuela.
 *
 * Que comprueba con token:
 *   1. firma HS256 con LICENSE_JWT_SECRET
 *   2. aud === "edudin-content" e iss === "edudin-platform"
 *   3. exp / iat con 60 s de tolerancia de reloj
 *   4. que el token traiga alguno de los scopes declarados con @RequireScope
 *
 * Estados:
 *   401 → falta la credencial o el token es invalido/expirado
 *   403 → token valido pero sin el scope requerido / clave invalida
 */
@Injectable()
export class LicenseGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly config: ConfigService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<LicensedRequest>();

    // 1) Clave de servicio: la plataforma consulta sin licencia por escuela.
    if (this.isServiceKey(req)) return true;

    // 2) Token de licencia: el LMS.
    const token = extractBearer(req);
    if (!token) {
      throw new UnauthorizedException(
        "Falta credencial: Authorization: Bearer <token> o X-Content-Key",
      );
    }

    const secret = this.config.get<string>("LICENSE_JWT_SECRET");
    if (!secret || secret.length < 32) {
      throw new UnauthorizedException("Configuracion de licencias incompleta");
    }

    const result = verifyLicenseToken(token, { secret });
    if (!result.ok) {
      throw new UnauthorizedException(result.reason);
    }

    const payload = result.payload;
    const scopes = payload.scope.split(" ").filter(Boolean);

    req.license = {
      schoolId: payload.sub,
      plan: payload.plan,
      scopes,
      canWriteLocal: scopes.includes("content:local_write"),
      expiresAt: new Date(payload.exp * 1000),
    };

    return this.checkScopes(context, scopes);
  }

  /**
   * La clave de servicio concede todos los scopes de lectura pero NO de
   * escritura local: la plataforma no crea contenido propio de escuela.
   */
  private isServiceKey(req: Request): boolean {
    const expected = this.config.get<string>("CONTENT_API_KEY");
    if (!expected) return false;
    const provided = req.headers["x-content-key"];
    return typeof provided === "string" && provided === expected;
  }

  private checkScopes(context: ExecutionContext, scopes: string[]): boolean {
    const required =
      this.reflector.getAllAndOverride<string[]>(SCOPES_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];

    if (required.length === 0) return true;

    if (!required.some((s) => scopes.includes(s))) {
      throw new ForbiddenException(
        `La licencia de la escuela no incluye el permiso requerido (${required.join(" | ")})`,
      );
    }
    return true;
  }
}

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const [scheme, value] = header.split(" ");
  if (!scheme || scheme.toLowerCase() !== "bearer" || !value) return null;
  return value.trim() || null;
}
