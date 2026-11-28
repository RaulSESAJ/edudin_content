import { Injectable, UnauthorizedException } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";
import { ExtractJwt, Strategy } from "passport-jwt";
import type { AuthenticatedUser } from "./auth.types";

interface JwtPayload {
  sub: string;
  email: string;
  name: string;
  role: "admin" | "creator";
}

/**
 * Valida el JWT emitido por la frontpage de este servidor.
 * No comparte secreto ni usuarios con edudin-platform: son dominios separados.
 */
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor() {
    const secret = process.env.JWT_SECRET;
    if (!secret) {
      throw new Error("JWT_SECRET no esta definido en .env");
    }
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: secret,
    });
  }

  validate(payload: JwtPayload): AuthenticatedUser {
    if (!payload?.sub) {
      throw new UnauthorizedException("Token invalido");
    }
    return {
      id: payload.sub,
      email: payload.email,
      displayName: payload.name,
      role: payload.role ?? "creator",
    };
  }
}
