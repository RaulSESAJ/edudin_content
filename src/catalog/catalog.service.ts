import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { and, asc, eq, inArray, type SQL } from "drizzle-orm";
import { DB, type DrizzleDb } from "../db/db.module";
import {
  adminUsers,
  catalogItemResources,
  catalogItems,
  mediaAssets,
  type CatalogItem,
  type MediaAsset,
} from "../db/schema";
import { publicAssetUrl } from "../media/storage.config";
import { MediaService } from "../media/media.service";
import type {
  CreateCatalogItemDto,
  UpdateCatalogItemDto,
} from "./dto/catalog.dto";
import type { AuthenticatedUser } from "../auth/auth.types";

/**
 * Manifest que consume el LMS para renderizar una actividad.
 * Es el contrato acordado: descripcion, duracion, portada y recursos con
 * URLs de acceso (poster + play para video/imagen/pdf/audio).
 */
export interface ActivityManifest {
  id: string;
  slug: string;
  type: string;
  title: string;
  description: string | null;
  durationMinutes: number | null;
  coverUrl: string | null;
  poster: { url: string | null; alt: string };
  resources: Array<{
    kind: string;
    role: string;
    url: string;
    provider: "uploaded" | "external";
    originalUrl: string | null;
    mime: string | null;
    sizeBytes: number | null;
    durationSeconds: number | null;
    posterUrl: string | null;
    /** Solo para bundles: URL del index.html del paquete. */
    entryUrl: string | null;
  }>;
  trace: {
    catalogItemId: string;
    source: "content-server";
  };
}

@Injectable()
export class CatalogService {
  constructor(
    @Inject(DB) private readonly db: DrizzleDb,
    private readonly media: MediaService,
  ) {}

  private assetUrl(asset: MediaAsset | undefined | null): string | null {
    if (!asset) return null;
    if (asset.origin === "external") return asset.originalUrl;
    return publicAssetUrl(asset.id);
  }

  /**
   * Verifica que el usuario pueda modificar el item.
   * - admin: siempre
   * - creator: solo si el item lo creo el
   */
  private async assertCanEdit(
    id: string,
    user: AuthenticatedUser,
  ): Promise<void> {
    const [row] = await this.db
      .select({ createdBy: catalogItems.createdBy })
      .from(catalogItems)
      .where(eq(catalogItems.id, id))
      .limit(1);
    if (!row) throw new NotFoundException("Item de catalogo no encontrado");
    if (user.role !== "admin" && row.createdBy !== user.id) {
      throw new ForbiddenException(
        "Solo puedes editar el contenido que tu creaste",
      );
    }
  }

  /** Lista items publicados (o todos, con `includeDrafts`). */
  async list(opts: {
    kind?: string;
    includeDrafts?: boolean;
    ownerId?: string;
    status?: string;
  }): Promise<
    Array<{
      id: string;
      slug: string;
      title: string;
      description: string | null;
      kind: string;
      status: string;
      durationMinutes: number | null;
      coverUrl: string | null;
      createdBy: string;
      creatorName: string | null;
      createdAt: string;
    }>
  > {
    const conds: SQL[] = [];
    if (!opts.includeDrafts) conds.push(eq(catalogItems.status, "published"));
    if (opts.kind) conds.push(eq(catalogItems.kind, opts.kind as never));
    if (opts.status) conds.push(eq(catalogItems.status, opts.status as never));
    if (opts.ownerId) conds.push(eq(catalogItems.createdBy, opts.ownerId));

    const rows = await this.db
      .select()
      .from(catalogItems)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(asc(catalogItems.title));

    const covers = await this.loadCovers(rows.map((r) => r.coverAssetId));
    const owners = new Map(
      (
        await this.db
          .select({
            id: adminUsers.id,
            displayName: adminUsers.displayName,
          })
          .from(adminUsers)
      ).map((u) => [u.id, u.displayName]),
    );

    return rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      title: r.title,
      description: r.description,
      kind: r.kind,
      status: r.status,
      durationMinutes: r.durationMinutes,
      coverUrl: this.assetUrl(covers.get(r.coverAssetId ?? "")),
      createdBy: r.createdBy,
      creatorName: owners.get(r.createdBy) ?? null,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  /** Manifest completo de una actividad, por id de item de catalogo. */
  async manifest(id: string): Promise<ActivityManifest> {
    const [item] = await this.db
      .select()
      .from(catalogItems)
      .where(eq(catalogItems.id, id))
      .limit(1);
    if (!item) {
      throw new NotFoundException("Item de catalogo no encontrado");
    }

    const links = await this.db
      .select()
      .from(catalogItemResources)
      .where(eq(catalogItemResources.catalogItemId, item.id))
      .orderBy(asc(catalogItemResources.sortOrder));

    const assets = await this.loadAssets(links.map((l) => l.assetId));
    const cover = item.coverAssetId
      ? (await this.loadAssets([item.coverAssetId])).get(item.coverAssetId)
      : undefined;

    const coverUrl = this.assetUrl(cover);

    return {
      id: item.id,
      slug: item.slug,
      type: item.kind,
      title: item.title,
      description: item.description,
      durationMinutes: item.durationMinutes,
      coverUrl,
      poster: {
        url: coverUrl,
        alt: item.title,
      },
      resources: links.map((l) => {
        const a = assets.get(l.assetId);
        const isBundle = a?.kind === "bundle";
        const url = this.assetUrl(a) ?? "";
        return {
          kind: a?.kind ?? "link",
          role: l.role,
          // Un bundle se sirve como sitio estatico: la URL apunta al entry.
          url: isBundle ? `${url}/bundle/index.html` : url,
          provider: (a?.origin ?? "external") as "uploaded" | "external",
          originalUrl: a?.origin === "external" ? a?.originalUrl ?? null : null,
          mime: a?.mime ?? null,
          sizeBytes: a?.sizeBytes ?? null,
          durationSeconds: a?.durationSeconds ?? null,
          /*
           * Un recurso externo no tiene imagen de portada: el backend
           * rellenaba esto con la URL del recurso, que para un video de
           * Vimeo es una pagina HTML. Solo se usa si es imagen real.
           */
          posterUrl: a?.kind === "image" ? this.assetUrl(a) : null,
          entryUrl: isBundle ? `${url}/bundle/index.html` : null,
        };
      }),
      trace: { catalogItemId: item.id, source: "content-server" },
    };
  }

  async create(
    dto: CreateCatalogItemDto,
    adminId: string,
  ): Promise<CatalogItem> {
    const existing = await this.db
      .select({ id: catalogItems.id })
      .from(catalogItems)
      .where(eq(catalogItems.slug, dto.slug))
      .limit(1);
    if (existing.length) {
      throw new ConflictException(`Ya existe un item con el slug '${dto.slug}'`);
    }

    const [created] = await this.db
      .insert(catalogItems)
      .values({
        slug: dto.slug,
        title: dto.title,
        description: dto.description ?? null,
        kind: dto.kind,
        status: dto.status ?? "draft",
        coverAssetId: dto.coverAssetId,
        durationMinutes: dto.durationMinutes ?? null,
        createdBy: adminId,
      })
      .returning();

    await this.replaceResources(created.id, dto.resourceIds);
    return created;
  }

  async update(
    id: string,
    dto: UpdateCatalogItemDto,
    user: AuthenticatedUser,
  ): Promise<CatalogItem> {
    await this.assertCanEdit(id, user);

    // Solo el admin puede publicar/archivar.
    if (dto.status !== undefined && user.role !== "admin") {
      throw new ForbiddenException(
        "Solo un administrador puede publicar o archivar contenido",
      );
    }

    const patch: Partial<typeof catalogItems.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (dto.title !== undefined) patch.title = dto.title;
    if (dto.description !== undefined) patch.description = dto.description;
    if (dto.kind !== undefined) patch.kind = dto.kind;
    if (dto.durationMinutes !== undefined)
      patch.durationMinutes = dto.durationMinutes;
    if (dto.coverAssetId !== undefined) patch.coverAssetId = dto.coverAssetId;
    if (dto.status !== undefined) patch.status = dto.status;

    const [updated] = await this.db
      .update(catalogItems)
      .set(patch)
      .where(eq(catalogItems.id, id))
      .returning();

    if (dto.resourceIds) {
      await this.replaceResources(id, dto.resourceIds);
    }
    return updated;
  }

  async remove(id: string, user: AuthenticatedUser): Promise<void> {
    await this.assertCanEdit(id, user);
    await this.db.delete(catalogItems).where(eq(catalogItems.id, id));
  }

  private async replaceResources(
    catalogItemId: string,
    assetIds: string[],
  ): Promise<void> {
    await this.db
      .delete(catalogItemResources)
      .where(eq(catalogItemResources.catalogItemId, catalogItemId));
    if (assetIds.length === 0) return;

    await this.db.insert(catalogItemResources).values(
      assetIds.map((assetId, index) => ({
        catalogItemId,
        assetId,
        role: index === 0 ? "main" : "extra",
        sortOrder: index,
      })),
    );
  }

  private async loadCovers(
    ids: Array<string | null>,
  ): Promise<Map<string, MediaAsset>> {
    const valid = ids.filter((x): x is string => Boolean(x));
    return this.loadAssets(valid);
  }

  private async loadAssets(ids: string[]): Promise<Map<string, MediaAsset>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const rows = await this.db
      .select()
      .from(mediaAssets)
      .where(inArray(mediaAssets.id, unique));
    return new Map(rows.map((r) => [r.id, r]));
  }

  async adminInfo(id: string) {
    const [admin] = await this.db
      .select({ displayName: adminUsers.displayName })
      .from(adminUsers)
      .where(eq(adminUsers.id, id))
      .limit(1);
    return admin?.displayName ?? null;
  }
}
