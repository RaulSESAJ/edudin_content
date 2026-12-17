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
  transferredStudyPlanItems,
  transferredStudyPlans,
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
  /** Destinatario: student | family | teacher. */
  audience: string;
  /** true si hay algo que ejecutar (catalogo o config externa). */
  hasContent: boolean;
}

export interface ActivityContent {
  id: string;
  type: string;
  title: string;
  /** URL que el LMS carga en el iframe. Absoluta (externo) o relativa. */
  entryUrl: string;
  /**
   * Naturaleza del contenido para que el LMS decida como incrustarlo:
   *  - "bundle"   → sitio estatico (index.html + assets), Incrustable.
   *  - "pdf"      → PDF; el iframe debe ir SIN sandbox (Chrome bloquea el
   *                 visor PDF con sandbox) o abrirse en pestaña nueva.
   *  - "html"     → HTML autocontenido.
   *  - "external" → dominio ajeno (puede negar incrustacion).
   */
  contentKind?: "bundle" | "pdf" | "html" | "external";
  /** Destinatario: student | family | teacher (alumno por defecto). */
  audience?: string;
  /**
   * Solo para "video y juego": URL del video (Vimeo) que se reproduce antes
   * del juego (`entryUrl`). El LMS encadena video -> juego si viene presente.
   * Se devuelve ya en forma incrustable (player.vimeo.com).
   */
  videoUrl?: string | null;
  /** Recursos adicionales (guia, poster...). */
  resources: Array<{ role: string; kind: string; url: string }>;
}

export interface StudyPlanItemSummary {
  grade: number;
  subject: string;
  sortOrder: number;
}

export interface StudyPlanSummary {
  id: string;
  name: string;
  kind: string;
  level: string;
  isOfficial: boolean;
  items: StudyPlanItemSummary[];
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
   * Planes de estudio (D49) para el LMS: por grado, la lista ordenada de
   * materias. El LMS compone la malla del ciclo actual con esto.
   */
  async listStudyPlans(): Promise<StudyPlanSummary[]> {
    const plans = await this.db
      .select()
      .from(transferredStudyPlans)
      .orderBy(
        asc(transferredStudyPlans.level),
        asc(transferredStudyPlans.name),
      );

    if (!plans.length) return [];

    const items = await this.db
      .select()
      .from(transferredStudyPlanItems)
      .orderBy(
        asc(transferredStudyPlanItems.grade),
        asc(transferredStudyPlanItems.sortOrder),
      );

    const byPlan = new Map<string, StudyPlanItemSummary[]>();
    for (const it of items) {
      const list = byPlan.get(it.planId) ?? [];
      list.push({
        grade: it.grade,
        subject: it.subjectName,
        sortOrder: it.sortOrder,
      });
      byPlan.set(it.planId, list);
    }

    return plans.map((p) => ({
      id: p.id,
      name: p.name,
      kind: p.kind,
      level: p.level,
      isOfficial: p.isOfficial,
      items: byPlan.get(p.id) ?? [],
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
      audience: activity.audience,
      // Hay contenido si tiene catalogo asociado o config externa util.
      hasContent:
        Boolean(activity.catalogItemId) ||
        Boolean(str((activity.externalConfig ?? {}) as Record<string, unknown>, "catalogItemId")) ||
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
    const cfg = (activity.externalConfig ?? {}) as Record<string, unknown>;

    // Video de la secuencia "video y juego" (se transfiere como type=game
    // con vimeoUrl dentro de externalConfig).
    const videoUrl = toEmbeddable(str(cfg, "vimeoUrl") ?? str(cfg, "videoUrl"));

    // 1) Catalogá alojado: la columna catalogItemId o, si no, el que venga
    //    dentro de externalConfig (así lo manda la plataforma al transferir).
    const effectiveItem =
      item ??
      (str(cfg, "catalogItemId")
        ? await this.loadCatalogItem(str(cfg, "catalogItemId")!)
        : null);

    if (effectiveItem) {
      const resources = await this.db
        .select({
          role: catalogItemResources.role,
          sortOrder: catalogItemResources.sortOrder,
          asset: mediaAssets,
        })
        .from(catalogItemResources)
        .innerJoin(mediaAssets, eq(catalogItemResources.assetId, mediaAssets.id))
        .where(eq(catalogItemResources.catalogItemId, effectiveItem.id))
        .orderBy(asc(catalogItemResources.sortOrder));

      const main = resources.find((r) => r.role === "main") ?? resources[0] ?? null;

      if (main) {
        return {
          id: activity.id,
          type: activity.type,
          title: activity.title,
          entryUrl: this.entryUrlFor(main.asset.id, main.asset.kind),
          contentKind: kindFromAsset(main.asset.kind),
          audience: activity.audience,
          videoUrl: videoUrl ?? null,
          resources: resources.map((r) => ({
            role: r.role,
            kind: r.asset.kind,
            url: this.assetUrl(r.asset.id),
          })),
        };
      }
    }

    // 2) Config externa: bundle/html suelto, vimeo, PDF, juego tercero.
    const external = pickExternalUrl(activity.type, activity.externalConfig);
    if (external) {
      return {
        id: activity.id,
        type: activity.type,
        title: activity.title,
        entryUrl: external,
        contentKind: kindFromExternal(activity.type, activity.externalConfig, external),
        audience: activity.audience,
        videoUrl: videoUrl ?? null,
        resources: [],
      };
    }

    // 3) Sin contenido: mensaje con pistas para depurar (tipo + claves del
    //    config presentes), para saber por que no resolvio.
    const cfgKeys = Object.keys(cfg).join(",") || "(vacio)";
    throw new NotFoundException(
      `Esta actividad no tiene contenido ejecutable (type=${activity.type}, config=${cfgKeys})`,
    );
  }

  /** Carga un item de catalogo por id (para resolver su bundle principal). */
  private async loadCatalogItem(id: string) {
    return this.db
      .select()
      .from(catalogItems)
      .where(eq(catalogItems.id, id))
      .limit(1)
      .then((r) => r[0] ?? null);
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

/** contentKind a partir del `kind` del asset resuelto (catalogo). */
function kindFromAsset(
  kind: string,
): "bundle" | "pdf" | "html" | "external" {
  if (kind === "bundle") return "bundle";
  if (kind === "pdf") return "pdf";
  if (kind === "html") return "html";
  // video/imagen/audio/link: no deberia llegar como entryUrl principal,
  // pero si lo hace es mejor tratarlo como externo/no incrustable.
  return "external";
}

/**
 * contentKind para un entryUrl de config externa (sin catalogo).
 * - bundle/html subido por asset id → su kind
 * - URL absoluta → "external"
 * - PDF por pdfAssetId/pdfUrl → "pdf"
 */
function kindFromExternal(
  type: string,
  config: unknown,
  entryUrl: string,
): "bundle" | "pdf" | "html" | "external" {
  const cfg = (config ?? {}) as Record<string, unknown>;
  if (str(cfg, "bundleAssetId")) return "bundle";
  if (str(cfg, "htmlAssetId")) return "html";
  if (/^https?:\/\//i.test(entryUrl)) return "external";
  // entryUrl relativo /api/media/<id>: reading → pdf; resto → html.
  if (type === "reading") return "pdf";
  return "html";
}

/** Lee un valor string no vacio de un config. */
function str(cfg: Record<string, unknown>, key: string): string | null {
  const v = cfg?.[key];
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/**
 * Extrae la URL ejecutable de una config libre. La plataforma guarda
 * distinto campo segun el tipo de actividad:
 *
 *   video    → vimeoUrl (se convierte al player incrustable)
 *   game     → bundleAssetId | htmlAssetId | gameUrl
 *   game_after_video → video (vimeoUrl) + juego (bundle/html/catalogo/gameUrl)
 *   quiz     → quizUrl | wsUrl
 *   reading  → htmlAssetId | pdfAssetId | pdfUrl | url
 *   otro     → url | wsUrl | gameUrl
 *
 * Nota: el juego por catalogo (catalogItemId) se resuelve en
 * getActivityContent() con la DB; aquí no se puede (no hay acceso al item).
 */
export function pickExternalUrl(
  type: string,
  config: unknown,
): string | null {
  if (!config || typeof config !== "object") return null;
  const cfg = config as Record<string, unknown>;

  switch (type) {
    case "video":
      return toEmbeddable(
        str(cfg, "vimeoUrl") ?? str(cfg, "videoUrl") ?? str(cfg, "url"),
      );
    case "game":
    case "game_standalone": {
      // Juego con bundle/html propio instalado, o URL externa clasica.
      const bundle = str(cfg, "bundleAssetId");
      if (bundle) return `/api/media/${bundle}/bundle/index.html`;
      const html = str(cfg, "htmlAssetId");
      if (html) return `/api/media/${html}`;
      return str(cfg, "gameUrl") ?? str(cfg, "wsUrl") ?? str(cfg, "url");
    }
    case "game_after_video": {
      // El juego (entryUrl); el video viaja aparte en `videoUrl`.
      const bundle = str(cfg, "bundleAssetId");
      if (bundle) return `/api/media/${bundle}/bundle/index.html`;
      const html = str(cfg, "htmlAssetId");
      if (html) return `/api/media/${html}`;
      return str(cfg, "gameUrl") ?? toEmbeddable(str(cfg, "vimeoUrl"));
    }
    case "quiz":
      return str(cfg, "quizUrl") ?? str(cfg, "wsUrl") ?? str(cfg, "url");
    case "reading": {
      // Lectura subida como asset suelto (HTML autocontenido o PDF) o URL.
      const html = str(cfg, "htmlAssetId");
      if (html) return `/api/media/${html}`;
      const pdf = str(cfg, "pdfAssetId");
      if (pdf) return `/api/media/${pdf}`;
      return str(cfg, "pdfUrl") ?? str(cfg, "url");
    }
    default:
      return str(cfg, "url") ?? str(cfg, "wsUrl") ?? str(cfg, "gameUrl");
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
