import { BadRequestException, Inject, Injectable, Logger } from "@nestjs/common";
import { asc, eq } from "drizzle-orm";
import { DB, type DrizzleDb } from "../db/db.module";
import {
  transferredActivities,
  transferredCourses,
} from "../db/schema";
import type { ActivityKind } from "../db/schema";

interface IncomingActivity {
  sourceActivityId: string;
  type: string;
  title: string;
  description?: string | null;
  durationMinutes?: number | null;
  position: number;
  /** student | family | teacher (alumno por defecto). */
  audience?: string | null;
  catalogItemId?: string | null;
  /**
   * Config libre de la plataforma (vimeoUrl, pdfUrl, wsUrl, quizId...).
   * Se guarda tal cual: este servidor no la interpreta, solo la sirve al
   * LMS, que resuelve la URL ejecutable segun el tipo de actividad.
   */
  externalConfig?: Record<string, unknown> | null;
}

interface IncomingCourse {
  sourceCourseId: string;
  title: string;
  description?: string | null;
  level: string;
  grade: number;
  subjectName: string;
  subjectColor?: string | null;
  coverAssetId?: string | null;
  sortOrder?: number;
  activities: IncomingActivity[];
}

/** Valores aceptados por el enum activity_kind de PostgreSQL. */
const VALID_KINDS: readonly string[] = [
  "video",
  "game",
  "quiz",
  "reading",
  "family",
  "group",
  "teacher_task",
];

/**
 * Upsert de la estructura transferida.
 *
 * Idempotente por `sourceCourseId`: una re-transferencia del mismo curso
 * incrementa la version y reemplaza el arbol de actividades. Las posiciones
 * se aplican en una transaccion para no violar el indice unico
 * (course_id, position) a mitad del reemplazo.
 *
 * Contenido de cada actividad, dos vias que conviven:
 *   - catalogItemId  → bundle alojado en este servidor
 *   - externalConfig → config libre de la plataforma (pdf, vimeo, juego...)
 */
@Injectable()
export class TransferService {
  private readonly logger = new Logger(TransferService.name);

  constructor(@Inject(DB) private readonly db: DrizzleDb) {}

  async upsert(dto: IncomingCourse) {
    if (!dto.activities?.length) {
      throw new BadRequestException("El curso no tiene actividades");
    }

    const invalid = dto.activities
      .map((a) => a.type)
      .filter((t) => !VALID_KINDS.includes(t));
    if (invalid.length) {
      throw new BadRequestException(
        `Tipos de actividad no soportados: ${[...new Set(invalid)].join(", ")}`,
      );
    }

    const positions = dto.activities.map((a) => a.position);
    if (new Set(positions).size !== positions.length) {
      throw new BadRequestException("Hay posiciones de actividad repetidas");
    }

    return this.db.transaction(async (tx) => {
      const existing = await tx
        .select({
          id: transferredCourses.id,
          version: transferredCourses.version,
        })
        .from(transferredCourses)
        .where(eq(transferredCourses.sourceCourseId, dto.sourceCourseId))
        .limit(1)
        .then((r) => r[0]);

      const nextVersion = existing ? existing.version + 1 : 1;

      let courseId: string;

      if (existing) {
        courseId = existing.id;
        await tx
          .update(transferredCourses)
          .set({
            title: dto.title,
            description: dto.description ?? null,
            level: dto.level,
            grade: dto.grade,
            subjectName: dto.subjectName,
            subjectColor: dto.subjectColor ?? null,
            coverAssetId: dto.coverAssetId ?? null,
            sortOrder: dto.sortOrder ?? 0,
            version: nextVersion,
            transferredAt: new Date(),
          })
          .where(eq(transferredCourses.id, courseId));

        // Reemplazo total: el curso transferido no se edita parcialmente.
        await tx
          .delete(transferredActivities)
          .where(eq(transferredActivities.courseId, courseId));
      } else {
        const [created] = await tx
          .insert(transferredCourses)
          .values({
            sourceCourseId: dto.sourceCourseId,
            title: dto.title,
            description: dto.description ?? null,
            level: dto.level,
            grade: dto.grade,
            subjectName: dto.subjectName,
            subjectColor: dto.subjectColor ?? null,
            coverAssetId: dto.coverAssetId ?? null,
            sortOrder: dto.sortOrder ?? 0,
            version: 1,
          })
          .returning({ id: transferredCourses.id });
        courseId = created.id;
      }

      // Orden estable para que el indice unico (course_id, position) no
      // colisione si el origen envia posiciones desordenadas.
      const sorted = [...dto.activities].sort((a, b) => a.position - b.position);

      for (const a of sorted) {
        await tx.insert(transferredActivities).values({
          courseId,
          sourceActivityId: a.sourceActivityId,
          type: a.type as ActivityKind,
          title: a.title,
          description: a.description ?? null,
          durationMinutes: a.durationMinutes ?? null,
          position: a.position,
          audience: a.audience ?? "student",
          catalogItemId: a.catalogItemId ?? null,
          externalConfig: a.externalConfig ?? null,
        });
      }

      this.logger.log(
        `Curso transferido ${dto.sourceCourseId} v${nextVersion} (${sorted.length} actividades)`,
      );

      return {
        ok: true,
        courseId,
        sourceCourseId: dto.sourceCourseId,
        version: nextVersion,
        activities: sorted.length,
      };
    });
  }

  /**
   * Inventario de cursos transferidos (depuracion y verificacion).
   *
   * El conteo se hace con una consulta aparte agrupada por course_id, no con
   * una subquery correlacionada en SQL crudo: Drizzle no interpola de forma
   * fiable `${tabla.columna}` en `sql` cuando la tabla ya esta en el FROM, y
   * el resultado era siempre 0.
   */
  async list() {
    const courses = await this.db
      .select()
      .from(transferredCourses)
      .orderBy(asc(transferredCourses.level), asc(transferredCourses.grade));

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

    return courses.map((c) => ({
      ...c,
      activityCount: countByCourse.get(c.id) ?? 0,
    }));
  }

  /** Actividades de un curso transferido concreto. */
  async activitiesOf(courseId: string) {
    return this.db
      .select()
      .from(transferredActivities)
      .where(eq(transferredActivities.courseId, courseId))
      .orderBy(asc(transferredActivities.position));
  }
}
