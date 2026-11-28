import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ROLES_KEY } from "./roles.decorator";
import type { AdminRole } from "../db/schema";
import type { AuthenticatedUser } from "./auth.types";

/**
 * Comprueba que el usuario tenga alguno de los roles declarados con @Roles().
 * Sin roles declarados, basta con estar autenticado (JwtAuthGuard).
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<AdminRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!required || required.length === 0) return true;

    const req = context.switchToHttp().getRequest();
    const user = req.user as AuthenticatedUser | undefined;
    if (!user) throw new ForbiddenException("Usuario no autenticado");
    if (!required.includes(user.role)) {
      throw new ForbiddenException("No tiene permisos para esta operacion");
    }
    return true;
  }
}
