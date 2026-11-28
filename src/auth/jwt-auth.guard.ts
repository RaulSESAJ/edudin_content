import { Injectable } from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { Reflector } from "@nestjs/core";
import { PUBLIC_KEY } from "./public.decorator";
import type { ExecutionContext } from "@nestjs/common";

/**
 * Guard global de JWT para la frontpage de administracion.
 * Los endpoints marcados con @Public() se saltan la verificacion.
 * La entrega de catalogo publico usa, ademas, una API key (X-Content-Key).
 */
@Injectable()
export class JwtAuthGuard extends AuthGuard("jwt") {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    return super.canActivate(context);
  }
}
