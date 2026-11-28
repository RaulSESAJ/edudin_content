import { Injectable } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { UnauthorizedException } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { Inject } from "@nestjs/common";
import { DB, type DrizzleDb } from "../db/db.module";
import { adminUsers } from "../db/schema";
import { hashPassword, verifyPassword } from "./password.util";

export interface LoginResult {
  accessToken: string;
  user: {
    id: string;
    email: string;
    displayName: string;
    role: "admin" | "creator";
  };
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: DrizzleDb,
    private readonly jwt: JwtService,
  ) {}

  async login(email: string, password: string): Promise<LoginResult> {
    const [user] = await this.db
      .select()
      .from(adminUsers)
      .where(eq(adminUsers.email, email.toLowerCase().trim()))
      .limit(1);

    if (!user || !user.isActive) {
      throw new UnauthorizedException("Credenciales invalidas");
    }

    const ok = verifyPassword(password, user.passwordHash);
    if (!ok) {
      throw new UnauthorizedException("Credenciales invalidas");
    }

    await this.db
      .update(adminUsers)
      .set({ lastLoginAt: new Date() })
      .where(eq(adminUsers.id, user.id));

    const accessToken = await this.jwt.signAsync({
      sub: user.id,
      email: user.email,
      name: user.displayName,
      role: user.role,
    });

    return {
      accessToken,
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
      },
    };
  }

  async createUser(input: {
    email: string;
    password: string;
    displayName: string;
    role: "admin" | "creator";
  }): Promise<void> {
    await this.db.insert(adminUsers).values({
      email: input.email.toLowerCase().trim(),
      passwordHash: hashPassword(input.password),
      displayName: input.displayName,
      role: input.role,
    });
  }
}

