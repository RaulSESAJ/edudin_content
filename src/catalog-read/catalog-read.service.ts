import { Injectable, NotFoundException } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { asc, eq } from "drizzle-orm";
import { DB, type DrizzleDb } from "../db/db.module";
import {
  catalogItemResources,
  catalogItems,
  mediaAssets,
  transferredActivities,
  transferredCourses,
} from "../db/schema";

/**
 * Lectura del contenido transferido para el LMS.
 *
 * Dos niveles deliberados:
 *
 *   1. listActivities()  → solo portadas + metadatos. Lo que pinta la
 *      cuadricula. Ligero: no toca recursos ni bundles.
 *
 *   2. getActivityContent() → el contenido real, bajo demanda. Existe en dos
 *      sabores que conviven:
 *
 *      a) Catalogá alojado (catalog_item_id): bundle propio, se sirve con
 *         token desde este servidor.
 *
 *      b) Config externa (external_config): vimeo, PDF, juego en un sitio
 *         de terceros. Se devuelve la URL absoluta y el visor la incrusta.
 *
 * Esta separacion es lo que permite que un curso con 20 actividades cargue
 * en un segundo: la pantalla de seleccion no descarga 2 GB de juegos.
 *
 * Los conteos se hacen con consultas agrupadas y un Map, no con subqueries
 * correlacionadas en SQL crudo (Drizzle devolvia 0 en ese caso).
 */

export interface CourseSummary {
  id: string;
  sourceCourseId: string;
  title: string;
  description: string | null;
  level: string;
  grade: number;
  subject: string;
  subjectColor: string | null;
  coverUrl: string | null;
  activityCount: number;
  version: number;
}

export interface ActivityCard {
  id: string;
  type: string;
  title: string;
  description: string | null;
  /** URL de la portada; null si la actividad no tiene imagen. */
  coverUrl: string | null;
  durationMinutes: number | null;
  position: number;
  /** true si hay algo que ejecutar (catalogo o config externa). */
  hasContent: boolean;
}

export interface ActivityContent {
  id: string;
  type: string;
  title: string;
  /** URL que el LMS carga en el iframe. Absoluta (externo) o relativa. */
  entryUrl: string;
  /** Recursos adicionales (guia, poster...). */
  resources: Array<{ role: string; kind: string; url: string }>;
}

@Injectable()
export class CatalogReadService {
  constructor(@Inject(DB) private readonly db: DrizzleDb) {}

  /** Lista de cursos para la pantalla inicial del LMS. */
  async listCourses(): Promise<CourseSummary[]> {
    const courses = await this.db
      .select({
        course: transferredCourses,
        cover: mediaAssets,
      })
      .from(transferredCourses)
      .leftJoin(mediaAssets, eq(transferredCourses.coverAssetId, mediaAssets.id))
      .orderBy(
        asc(transferredCourses.level),
        asc(transferredCourses.grade),
        asc(transferredCourses.sortOrder),
      );

    const counts = await this.db
      .select({
        courseId: transferredActivities.courseId,
        id: transferredActivities.id,
      })
      .from(transferredActivities);

    const countByCourse = new Map<string, number>();
    for (const row of counts) {
      countByCourse.set(row.courseId, (countByCourse.get(row.courseId) ?? 0) + 1);
    }

    return courses.map(({ course, cover }) => ({
      id: course.id,
      sourceCourseId: course.sourceCourseId,
      title: course.title,
      description: course.description,
      level: course.level,
      grade: course.grade,
      subject: course.subjectName,
      subjectColor: course.subjectColor,
      coverUrl: cover ? this.assetUrl(cover.id) : null,
      activityCount: countByCourse.get(course.id) ?? 0,
      version: course.version,
    }));
  }

  /**
   * Cuadricula de actividades de un curso: solo portadas y metadatos.
   * No expone config, ni bundles, ni recursos.
   */
  async listActivities(courseId: string): Promise<ActivityCard[]> {
    const course = await this.db
      .select({ id: transferredCourses.id })
      .from(transferredCourses)
      .where(eq(transferredCourses.id, courseId))
      .limit(1)
      .then((r) => r[0]);

    if (!course) {
      throw new NotFoundException("Curso no encontrado");
    }

    const rows = await this.db
      .select({
        activity: transferredActivities,
        cover: mediaAssets,
      })
      .from(transferredActivities)
      .leftJoin(
        catalogItems,
        eq(transferredActivities.catalogItemId, catalogItems.id),
      )
      .leftJoin(mediaAssets, eq(catalogItems.coverAssetId, mediaAssets.id))
      .where(eq(transferredActivities.courseId, courseId))
      .orderBy(asc(transferredActivities.position));

    return rows.map(({ activity, cover }) => ({
      id: activity.id,
      type: activity.type,
      title: activity.title,
      description: activity.description,
      coverUrl: cover ? this.assetUrl(cover.id) : null,
      durationMinutes: activity.durationMinutes,
      position: activity.position,
      // Hay contenido si tiene catalogo asociado o config externa util.
      hasContent:
        Boolean(activity.catalogItemId) ||
        Boolean(pickExternalUrl(activity.type, activity.externalConfig)),
    }));
  }

  /**
   * Contenido ejecutable de una actividad. Se pide al pulsar la portada.
   *
   * Orden de resolucion:
   *   1. Catalogá alojado  → URL relativa /api/media/... (proxea el LMS)
   *   2. Config externa    → URL absoluta (el visor la incrusta directo)
   *   3. Nada              → 404
   *
   * `entryUrl` relativa: el LMS la resuelve contra su propio proxy, de modo
   * que el navegador del alumno nunca conoce la IP interna del servidor de
   * contenidos.
   */
  async getActivityContent(activityId: string): Promise<ActivityContent> {
    const row = await this.db
      .select({
        activity: transferredActivities,
        item: catalogItems,
      })
      .from(transferredActivities)
      .leftJoin(
        catalogItems,
        eq(transferredActivities.catalogItemId, catalogItems.id),
      )
      .where(eq(transferredActivities.id, activityId))
      .limit(1)
      .then((r) => r[0]);

    if (!row) {
      throw new NotFoundException("Actividad no encontrada");
    }

    const { activity, item } = row;

    // 1) Catalogá alojado
    if (item) {
      const resources = await this.db
        .select({
          role: catalogItemResources.role,
          sortOrder: catalogItemResources.sortOrder,
          asset: mediaAssets,
        })
        .from(catalogItemResources)
        .innerJoin(mediaAssets, eq(catalogItemResources.assetId, mediaAssets.id))
        .where(eq(catalogItemResources.catalogItemId, item.id))
        .orderBy(asc(catalogItemResources.sortOrder));

      const main = resources.find((r) => r.role === "main") ?? resources[0] ?? null;

      if (main) {
        return {
          id: activity.id,
          type: activity.type,
          title: activity.title,
          entryUrl: this.entryUrlFor(main.asset.id, main.asset.kind),
          resources: resources.map((r) => ({
            role: r.role,
            kind: r.asset.kind,
            url: this.assetUrl(r.asset.id),
          })),
        };
      }
    }

    // 2) Config externa: vimeo, PDF, juego en un sitio tercero
    const external = pickExternalUrl(activity.type, activity.externalConfig);
    if (external) {
      return {
        id: activity.id,
        type: activity.type,
        title: activity.title,
        entryUrl: external,
        resources: [],
      };
    }

    // 3) Sin contenido
    throw new NotFoundException(
      "Esta actividad no tiene contenido ejecutable",
    );
  }

  /** URL de entrada segun el tipo de recurso. */
  private entryUrlFor(assetId: string, kind: string): string {
    if (kind === "bundle") {
      // Los bundles sirven su index.html desde un subarbol propio.
      return `/api/media/${assetId}/bundle/index.html`;
    }
    return `/api/media/${assetId}`;
  }

  private assetUrl(assetId: string): string {
    return `/api/media/${assetId}`;
  }
}

/* ------------------------------------------------------------------ *
 * Resolucion de contenido externo a partir de `config`
 * ------------------------------------------------------------------ */

/**
 * Extrae la URL ejecutable de una config libre. La plataforma guarda
 * distinto campo segun el tipo de actividad:
 *
 *   video    → vimeoUrl (se convierte al player incrustable)
 *   game     → gameUrl | wsUrl
 *   quiz     → quizUrl | wsUrl
 *   reading  → pdfUrl | url
 *   otro     → url | wsUrl | gameUrl
 */
export function pickExternalUrl(
  type: string,
  config: unknown,
): string | null {
  if (!config || typeof config !== "object") return null;
  const cfg = config as Record<string, unknown>;
  const str = (k: string) =>
    typeof cfg[k] === "string" && (cfg[k] as string).trim()
      ? (cfg[k] as string).trim()
      : null;

  switch (type) {
    case "video":
      return toEmbeddable(str("vimeoUrl") ?? str("videoUrl") ?? str("url"));
    case "game":
    case "game_standalone":
      return str("gameUrl") ?? str("wsUrl") ?? str("url");
    case "game_after_video":
      return str("gameUrl") ?? toEmbeddable(str("vimeoUrl"));
    case "quiz":
      return str("quizUrl") ?? str("wsUrl") ?? str("url");
    case "reading":
      return str("pdfUrl") ?? str("url");
    default:
      return str("url") ?? str("wsUrl") ?? str("gameUrl");
  }
}

/**
 * Convierte una URL de Vimeo a su player incrustable.
 * `https://vimeo.com/123456` -> `https://player.vimeo.com/video/123456`
 * La forma normal bloquea el iframe; la del player no.
 */
function toEmbeddable(url: string | null): string | null {
  if (!url) return null;
  const m = url.match(/vimeo\.com\/(\d+)/);
  if (m) return `https://player.vimeo.com/video/${m[1]}`;
  // YouTube: normalizar a /embed/
  const yt = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]{11})/);
  if (yt) return `https://www.youtube.com/embed/${yt[1]}`;
  return url;
}
