import {
  ExecutionContext,
  ForbiddenException,
  Injectable,
  CanActivate,
} from "@nestjs/common";

/**
 * Candado de lectura del catalogo para consumidores externos.
 * La plataforma EDUDIN y el LMS deben enviar el header `X-Content-Key`
 * con el valor de CONTENT_API_KEY. La frontpage usa JWT y no este header.
 */
@Injectable()
export class ContentKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const expected = process.env.CONTENT_API_KEY;
    if (!expected) {
      // Sin clave configurada, no bloqueamos (dev).
      return true;
    }
    const provided = req.headers["x-content-key"];
    if (provided !== expected) {
      throw new ForbiddenException("X-Content-Key invalida o ausente");
    }
    return true;
  }
}
