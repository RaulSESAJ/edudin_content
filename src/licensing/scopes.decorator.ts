import { SetMetadata } from "@nestjs/common";
import { SCOPE_CONTENT_READ, type Scope } from "./license.types";

export const SCOPES_KEY = "license:scopes";

/**
 * Declara los scopes que exige un handler.
 *
 *   @UseGuards(LicenseGuard)
 *   @RequireScope(SCOPE_CONTENT_READ)
 *   @Get("catalog/courses")
 *   listCourses() { ... }
 *
 * Si el token no trae al menos uno de los scopes, el guard responde 403.
 */
export const RequireScope = (...scopes: Scope[]) =>
  SetMetadata(SCOPES_KEY, scopes);

/** Alias corto: la mayoria de rutas solo leen contenido. */
export const RequireRead = () => RequireScope(SCOPE_CONTENT_READ);
