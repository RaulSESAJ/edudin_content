import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { CatalogService } from "./catalog.service";
import { ContentKeyGuard } from "./content-key.guard";
import { Public } from "../auth/public.decorator";
import {
  CreateCatalogItemDto,
  UpdateCatalogItemDto,
} from "./dto/catalog.dto";
import type { AuthenticatedUser } from "../auth/auth.types";

/**
 * Catalogo publico (consumido por la plataforma EDUDIN y el LMS) y
 * gestion del catalogo (frontpage, via JWT).
 *
 * Reglas:
 *  - Listado publico y manifest: X-Content-Key (sin JWT).
 *  - Gestion: JWT. El creator solo ve/edita lo suyo; el admin ve todo y
 *    ademas puede publicar/archivar.
 */
@Controller("catalog")
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  /**
   * Lista publica del catalogo (solo publicados). Requiere `X-Content-Key`.
   * `GET /api/catalog?kind=video`
   */
  @Public()
  @UseGuards(ContentKeyGuard)
  @Get()
  list(@Query("kind") kind?: string) {
    return this.catalog.list({ kind, includeDrafts: false });
  }

  /**
   * Manifest de una actividad: JSON que consume el LMS.
   * `GET /api/catalog/:id/manifest`
   */
  @Public()
  @UseGuards(ContentKeyGuard)
  @Get(":id/manifest")
  manifest(@Param("id", ParseUUIDPipe) id: string) {
    return this.catalog.manifest(id);
  }

  /**
   * Listado de gestion (incluye borradores).
   * El creator solo ve sus propios items.
   */
  @Get("admin")
  listAdmin(
    @Req() req: { user: AuthenticatedUser },
    @Query("kind") kind?: string,
    @Query("status") status?: string,
  ) {
    return this.catalog.list({
      kind,
      status,
      includeDrafts: true,
      ownerId: req.user.role === "admin" ? undefined : req.user.id,
    });
  }

  @Post()
  create(
    @Body() dto: CreateCatalogItemDto,
    @Req() req: { user: AuthenticatedUser },
  ) {
    // El creator no puede publicar directamente.
    if (req.user.role !== "admin" && dto.status && dto.status !== "draft") {
      dto.status = "draft";
    }
    return this.catalog.create(dto, req.user.id);
  }

  @Patch(":id")
  update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateCatalogItemDto,
    @Req() req: { user: AuthenticatedUser },
  ) {
    return this.catalog.update(id, dto, req.user);
  }

  @Delete(":id")
  @HttpCode(204)
  async remove(
    @Param("id", ParseUUIDPipe) id: string,
    @Req() req: { user: AuthenticatedUser },
  ) {
    await this.catalog.remove(id, req.user);
  }
}
