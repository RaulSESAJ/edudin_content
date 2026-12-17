import {
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
  integer,
  bigint,
  boolean,
  jsonb,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/* ------------------------------------------------------------------ *
 * Enums
 * ------------------------------------------------------------------ */

/**
 * Origen de un recurso: su binario vive en ESTE servidor (`uploaded`) o se
 * registra como referencia a una URL externa (`external`) que se proxea.
 */
export const resourceOrigin = pgEnum("resource_origin", [
  "uploaded",
  "external",
]);

/**
 * Naturaleza del recurso. Define cómo lo previsualiza el cliente
 * (poster + play para imagen/video/pdf/audio) y cómo lo sirve el proxy.
 */
export const resourceKind = pgEnum("resource_kind", [
  "video",
  "image",
  "audio",
  "pdf",
  "html",
  "link",
  /** Paquete ZIP descomprimido (juego/cuestionario autocontenido). */
  "bundle",
]);

/**
 * Estado de un ítem de catálogo.
 * - draft: en construcción, no aparece en el catálogo público
 * - published: visible para la plataforma y el LMS
 * - archived: retirado, se conserva por trazabilidad
 */
export const catalogItemStatus = pgEnum("catalog_item_status", [
  "draft",
  "published",
  "archived",
]);

/** Tipo de actividad que caracteriza al ítem (alineado con EDUDIN + LMS). */
export const activityKind = pgEnum("activity_kind", [
  "video",
  "game",
  "quiz",
  "reading",
  "family",
  "group",
  "teacher_task",
]);

/* ------------------------------------------------------------------ *
 * Usuarios de la frontpage (administradores del servidor de contenidos)
 * ------------------------------------------------------------------ */

/**
 * Rol dentro del servidor de contenidos.
 * - admin: gestiona usuarios, ve reportes y publica/archiva cualquier item.
 * - creator: sube contenido y gestiona SOLO los items que el creo.
 */
export const adminRole = pgEnum("admin_role", ["admin", "creator"]);

export const adminUsers = pgTable(
  "admin_users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: varchar("email", { length: 255 }).notNull(),
    passwordHash: text("password_hash").notNull(),
    displayName: varchar("display_name", { length: 128 }).notNull(),
    role: adminRole("role").notNull().default("creator"),
    isActive: boolean("is_active").notNull().default(true),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("admin_users_email_uniq").on(t.email),
    index("admin_users_role_idx").on(t.role),
  ],
);

/* ------------------------------------------------------------------ *
 * Recursos (binarios subidos o referencias externas)
 * ------------------------------------------------------------------ */

/**
 * Un recurso es la unidad atómica de contenido servida por este servidor.
 * Puede ser un archivo subido (binario en `storage/`) o una referencia
 * externa (Vimeo, Drive, etc.) que se registra para trazabilidad.
 */
export const mediaAssets = pgTable(
  "media_assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    origin: resourceOrigin("origin").notNull(),
    kind: resourceKind("kind").notNull(),

    /** Ruta relativa dentro de `storage/` (solo si origin=uploaded). */
    storagePath: text("storage_path"),
    /** Nombre original del archivo subido (trazabilidad). */
    originalName: varchar("original_name", { length: 512 }),
    /** URI original externa (solo si origin=external). */
    originalUrl: text("original_url"),

    /** MIME declarado o detectado. */
    mime: varchar("mime", { length: 128 }),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    /** Duraciones / dimensiones, cuando aplican. */
    durationSeconds: integer("duration_seconds"),
    width: integer("width"),
    height: integer("height"),

    /** Y para video/imagen: usado como poster antes de reproducir. */
    posterAssetId: uuid("poster_asset_id"),

    /** Etiqueta visible del recurso ("Video principal", "PDF guía"...). */
    label: varchar("label", { length: 255 }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("media_assets_origin_idx").on(t.origin),
    index("media_assets_kind_idx").on(t.kind),
  ],
);

/* ------------------------------------------------------------------ *
 * Ítems de catálogo
 * ------------------------------------------------------------------ */

/**
 * Una entrada del catálogo: agrupa una portada, una descripción, uno o varios
 * recursos y los metadatos que viajan al LMS (duración, tipo).
 *
 * `slug` estable + `id` UUID: el id es la referencia de trazabilidad que la
 * plataforma EDUDIN guarda en `activities.config.catalogItemId`.
 */
export const catalogItems = pgTable(
  "catalog_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: varchar("slug", { length: 160 }).notNull(),
    title: varchar("title", { length: 256 }).notNull(),
    description: text("description"),
    kind: activityKind("kind").notNull(),
    status: catalogItemStatus("status").notNull().default("draft"),

    /** Portada obligatoria (recurso de tipo image). */
    coverAssetId: uuid("cover_asset_id").references(() => mediaAssets.id, {
      onDelete: "set null",
    }),

    durationMinutes: integer("duration_minutes"),

    /** Metadatos libres adicionales (p. ej. tags, materia sugerida). */
    metadata: jsonb("metadata").notNull().default({}),

    createdBy: uuid("created_by")
      .notNull()
      .references(() => adminUsers.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("catalog_items_slug_uniq").on(t.slug),
    index("catalog_items_kind_idx").on(t.kind),
    index("catalog_items_status_idx").on(t.status),
  ],
);

/**
 * Recursos asociados a un ítem de catálogo, ordenados.
 * Un ítem puede tener varios (p. ej. video + PDF guía + juego HTML).
 */
/**
 * Contenido de la actividad. Nulo para tipos sin contenido propio.
 * Al resolverlo se obtienen portada y recursos.
 */
export const catalogItemResources = pgTable(
  "catalog_item_resources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    catalogItemId: uuid("catalog_item_id")
      .notNull()
      .references(() => catalogItems.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => mediaAssets.id, { onDelete: "restrict" }),
    /** Rol del recurso dentro del ítem: main, guide, poster, extra... */
    role: varchar("role", { length: 32 }).notNull().default("main"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("catalog_item_resources_item_idx").on(t.catalogItemId),
    uniqueIndex("catalog_item_resources_item_asset_uniq").on(
      t.catalogItemId,
      t.assetId,
    ),
  ],
);

/* ------------------------------------------------------------------ *
 * Tipos
 * ------------------------------------------------------------------ */

export type AdminUser = typeof adminUsers.$inferSelect;
export type NewAdminUser = typeof adminUsers.$inferInsert;
export type AdminRole = (typeof adminRole.enumValues)[number];
export type MediaAsset = typeof mediaAssets.$inferSelect;
export type NewMediaAsset = typeof mediaAssets.$inferInsert;
export type CatalogItem = typeof catalogItems.$inferSelect;
export type NewCatalogItem = typeof catalogItems.$inferInsert;
export type CatalogItemResource = typeof catalogItemResources.$inferSelect;
export type NewCatalogItemResource =
  typeof catalogItemResources.$inferInsert;
export type ResourceOrigin = (typeof resourceOrigin.enumValues)[number];
export type ResourceKind = (typeof resourceKind.enumValues)[number];
export type CatalogItemStatus = (typeof catalogItemStatus.enumValues)[number];
export type ActivityKind = (typeof activityKind.enumValues)[number];
/* ------------------------------------------------------------------ *
 * Estructura transferida (D29): cursos -> actividades
 *
 * El LMS consume contenido agrupado por curso: una pantalla de cursos, y
 * dentro de cada curso la cuadricula de portadas de actividades.
 *
 * Estas tablas NO sustituyen a `catalog_items`: un curso transferido apunta
 * a items del catalogo. Es una capa de agrupacion y orden que la plataforma
 * envia junto con la licencia.
 *
 * Inmutabilidad: el contenido EDUDIN no se edita desde el LMS. La tabla es
 * de solo lectura para el consumidor; solo cambia cuando llega una nueva
 * transferencia (version incrementa).
 * ------------------------------------------------------------------ */

/**
 * Un curso transferido. Se identifica por `sourceCourseId`, el id del curso
 * en edudin-platform, para que las re-transferencias actualicen en lugar de
 * duplicar.
 */
export const transferredCourses = pgTable(
  "transferred_courses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Id del curso en edudin-platform. */
    sourceCourseId: uuid("source_course_id").notNull(),
    title: varchar("title", { length: 256 }).notNull(),
    description: text("description"),
    /** "primaria" | "secundaria" | "preparatoria" */
    level: varchar("level", { length: 32 }).notNull(),
    grade: integer("grade").notNull(),
    /** Nombre de la materia instanciada ("Matematicas primaria 1"). */
    subjectName: varchar("subject_name", { length: 128 }).notNull(),
    subjectColor: varchar("subject_color", { length: 16 }),

    coverAssetId: uuid("cover_asset_id").references(() => mediaAssets.id, {
      onDelete: "set null",
    }),
    sortOrder: integer("sort_order").notNull().default(0),

    /** Version de la transferencia; incrementa al re-enviar. */
    version: integer("version").notNull().default(1),
    transferredAt: timestamp("transferred_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("transferred_courses_source_uniq").on(t.sourceCourseId),
    index("transferred_courses_level_grade_idx").on(t.level, t.grade),
    index("transferred_courses_subject_idx").on(t.subjectName),
  ],
);

/**
 * Una actividad dentro de un curso transferido.
 *
 * `catalogItemId` es el contenido real (portada + recursos). Puede ser nulo
 * en tipos que no tienen contenido propio (family, group, teacher_task).
 */
export const transferredActivities = pgTable(
  "transferred_activities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => transferredCourses.id, { onDelete: "cascade" }),
    /** Id de la actividad en edudin-platform. */
    sourceActivityId: uuid("source_activity_id").notNull(),

    type: activityKind("type").notNull(),
    title: varchar("title", { length: 256 }).notNull(),
    description: text("description"),
    durationMinutes: integer("duration_minutes"),
    position: integer("position").notNull().default(0),
    /** Destinatario: student | family | teacher (alumno por defecto). */
    audience: varchar("audience", { length: 16 }).notNull().default("student"),

    /**
     * Contenido de la actividad. Nulo para tipos sin contenido propio.
     * Al resolverlo se obtienen portada y recursos.
     */
    catalogItemId: uuid("catalog_item_id").references(() => catalogItems.id, {
      onDelete: "set null",
    }),
      /**
       * Config libre que envia la plataforma (vimeoUrl, pdfUrl, wsUrl...).
       * Este servidor no la interpreta: solo la guarda para que el LMS
       * resuelva la URL ejecutable segun el tipo de actividad.
       */
      externalConfig: jsonb("external_config"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("transferred_activities_course_idx").on(t.courseId),
    uniqueIndex("transferred_activities_source_uniq").on(
      t.courseId,
      t.sourceActivityId,
    ),
    uniqueIndex("transferred_activities_course_position_uniq").on(
      t.courseId,
      t.position,
    ),
  ],
);

/* ------------------------------------------------------------------ *
 * Planes de estudio transferidos (D49)
 *
 * Un plan oficial define, por grado, la lista ordenada de materias.
 * El LMS lo usa para componer la malla de un grado y vincular los cursos
 * de contenido (transferred_courses) por materia.
 * ------------------------------------------------------------------ */

export const transferredStudyPlans = pgTable(
  "transferred_study_plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Id del plan en edudin-platform. */
    sourcePlanId: uuid("source_plan_id").notNull(),
    name: varchar("name", { length: 256 }).notNull(),
    /** "official" | "custom" */
    kind: varchar("kind", { length: 32 }).notNull().default("official"),
    level: varchar("level", { length: 32 }).notNull(),
    isOfficial: boolean("is_official").notNull().default(true),
    version: integer("version").notNull().default(1),
    transferredAt: timestamp("transferred_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("transferred_study_plans_source_uniq").on(t.sourcePlanId),
  ],
);

/** Item de un plan: una materia dentro de un grado, ordenada. */
export const transferredStudyPlanItems = pgTable(
  "transferred_study_plan_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    planId: uuid("plan_id")
      .notNull()
      .references(() => transferredStudyPlans.id, { onDelete: "cascade" }),
    grade: integer("grade").notNull(),
    subjectName: varchar("subject_name", { length: 128 }).notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [
    index("transferred_study_plan_items_plan_idx").on(t.planId),
    index("transferred_study_plan_items_grade_idx").on(t.grade),
  ],
);

export type TransferredStudyPlan = typeof transferredStudyPlans.$inferSelect;
export type NewTransferredStudyPlan =
  typeof transferredStudyPlans.$inferInsert;
export type TransferredStudyPlanItem =
  typeof transferredStudyPlanItems.$inferSelect;
