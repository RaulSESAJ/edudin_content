import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { asc, count, eq, sql } from "drizzle-orm";
import { DB, type DrizzleDb } from "../db/db.module";
import {
  adminUsers,
  catalogItems,
  mediaAssets,
  type AdminUser,
} from "../db/schema";
import { hashPassword } from "../auth/password.util";
import { CreateUserDto, UpdateUserDto } from "./dto/user.dto";

export interface PublicUser {
  id: string;
  email: string;
  displayName: string;
  role: "admin" | "creator";
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

function toPublic(u: AdminUser): PublicUser {
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    role: u.role,
    isActive: u.isActive,
    lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
    createdAt: u.createdAt.toISOString(),
  };
}

@Injectable()
export class UsersService {
  constructor(@Inject(DB) private readonly db: DrizzleDb) {}

  async list(): Promise<PublicUser[]> {
    const rows = await this.db
      .select()
      .from(adminUsers)
      .orderBy(asc(adminUsers.createdAt));
    return rows.map(toPublic);
  }

  async create(dto: CreateUserDto): Promise<PublicUser> {
    const email = dto.email.toLowerCase().trim();
    const existing = await this.db
      .select({ id: adminUsers.id })
      .from(adminUsers)
      .where(eq(adminUsers.email, email))
      .limit(1);
    if (existing.length) {
      throw new ConflictException(`Ya existe un usuario con ${email}`);
    }

    const [created] = await this.db
      .insert(adminUsers)
      .values({
        email,
        passwordHash: hashPassword(dto.password),
        displayName: dto.displayName,
        role: dto.role,
      })
      .returning();

    return toPublic(created);
  }

  async update(id: string, dto: UpdateUserDto): Promise<PublicUser> {
    const current = await this.getRow(id);

    // No permitir quedarse sin ningun administrador activo.
    if (
      current.role === "admin" &&
      ((dto.role !== undefined && dto.role !== "admin") ||
        dto.isActive === false)
    ) {
      const [{ value: adminsActive }] = await this.db
        .select({ value: count() })
        .from(adminUsers)
        .where(sql`${adminUsers.role} = 'admin' AND ${adminUsers.isActive} = true`);
      if (Number(adminsActive) <= 1) {
        throw new BadRequestException(
          "Debe existir al menos un administrador activo",
        );
      }
    }

    const patch: Partial<typeof adminUsers.$inferInsert> = {};
    if (dto.displayName !== undefined) patch.displayName = dto.displayName;
    if (dto.role !== undefined) patch.role = dto.role;
    if (dto.isActive !== undefined) patch.isActive = dto.isActive;
    if (dto.password !== undefined)
      patch.passwordHash = hashPassword(dto.password);

    const [updated] = await this.db
      .update(adminUsers)
      .set(patch)
      .where(eq(adminUsers.id, id))
      .returning();
    return toPublic(updated);
  }

  async remove(id: string): Promise<void> {
    const row = await this.getRow(id);

    if (row.role === "admin") {
      const [{ value: adminsActive }] = await this.db
        .select({ value: count() })
        .from(adminUsers)
        .where(sql`${adminUsers.role} = 'admin' AND ${adminUsers.isActive} = true`);
      if (Number(adminsActive) <= 1) {
        throw new BadRequestException(
          "Debe existir al menos un administrador activo",
        );
      }
    }

    const [{ value: owned }] = await this.db
      .select({ value: count() })
      .from(catalogItems)
      .where(eq(catalogItems.createdBy, id));
    if (Number(owned) > 0) {
      throw new BadRequestException(
        `El usuario tiene ${owned} item(s) de catalogo; desactivalo en lugar de eliminarlo`,
      );
    }

    await this.db.delete(adminUsers).where(eq(adminUsers.id, id));
  }

  private async getRow(id: string): Promise<AdminUser> {
    const [row] = await this.db
      .select()
      .from(adminUsers)
      .where(eq(adminUsers.id, id))
      .limit(1);
    if (!row) throw new NotFoundException("Usuario no encontrado");
    return row;
  }

  /** Reporte de contenido subido, agrupado por creador y por tipo. */
  async report() {
    const totals = await this.db
      .select({
        total: count(),
        published: sql<number>`count(*) filter (where ${catalogItems.status} = 'published')`,
        draft: sql<number>`count(*) filter (where ${catalogItems.status} = 'draft')`,
        archived: sql<number>`count(*) filter (where ${catalogItems.status} = 'archived')`,
      })
      .from(catalogItems);

    const byKind = await this.db
      .select({
        kind: catalogItems.kind,
        total: count(),
      })
      .from(catalogItems)
      .groupBy(catalogItems.kind);

    const byCreator = await this.db
      .select({
        userId: adminUsers.id,
        displayName: adminUsers.displayName,
        email: adminUsers.email,
        role: adminUsers.role,
        items: count(catalogItems.id),
      })
      .from(adminUsers)
      .leftJoin(catalogItems, eq(catalogItems.createdBy, adminUsers.id))
      .groupBy(adminUsers.id, adminUsers.displayName, adminUsers.email, adminUsers.role);

    const assets = await this.db
      .select({
        origin: mediaAssets.origin,
        total: count(),
        bytes: sql<number>`coalesce(sum(${mediaAssets.sizeBytes}), 0)`,
      })
      .from(mediaAssets)
      .groupBy(mediaAssets.origin);

    const t = totals[0];
    return {
      catalog: {
        total: Number(t.total),
        published: Number(t.published),
        draft: Number(t.draft),
        archived: Number(t.archived),
      },
      byKind: byKind.map((k) => ({ kind: k.kind, total: Number(k.total) })),
      byCreator: byCreator.map((c) => ({
        userId: c.userId,
        displayName: c.displayName,
        email: c.email,
        role: c.role,
        items: Number(c.items),
      })),
      storage: assets.map((a) => ({
        origin: a.origin,
        files: Number(a.total),
        bytes: Number(a.bytes),
      })),
    };
  }
}
