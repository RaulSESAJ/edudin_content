-- D29: estructura transferida (cursos -> actividades)
--
-- El LMS consume contenido agrupado por curso. Estas tablas son una capa de
-- agrupacion sobre catalog_items: no duplican contenido, solo orden.
--
-- Solo cambian cuando llega una nueva transferencia desde edudin-platform.

CREATE TABLE IF NOT EXISTS transferred_courses (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_course_id uuid NOT NULL,
  title            varchar(256) NOT NULL,
  description      text,
  level            varchar(32) NOT NULL,
  grade            integer NOT NULL,
  subject_name     varchar(128) NOT NULL,
  subject_color    varchar(16),
  cover_asset_id   uuid REFERENCES media_assets(id) ON DELETE SET NULL,
  sort_order       integer NOT NULL DEFAULT 0,
  version          integer NOT NULL DEFAULT 1,
  transferred_at   timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS transferred_courses_source_uniq
  ON transferred_courses (source_course_id);
CREATE INDEX IF NOT EXISTS transferred_courses_level_grade_idx
  ON transferred_courses (level, grade);
CREATE INDEX IF NOT EXISTS transferred_courses_subject_idx
  ON transferred_courses (subject_name);

CREATE TABLE IF NOT EXISTS transferred_activities (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id          uuid NOT NULL REFERENCES transferred_courses(id) ON DELETE CASCADE,
  source_activity_id uuid NOT NULL,
  type               activity_kind NOT NULL,
  title              varchar(256) NOT NULL,
  description        text,
  duration_minutes   integer,
  position           integer NOT NULL DEFAULT 0,
  catalog_item_id    uuid REFERENCES catalog_items(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS transferred_activities_course_idx
  ON transferred_activities (course_id);
CREATE UNIQUE INDEX IF NOT EXISTS transferred_activities_source_uniq
  ON transferred_activities (course_id, source_activity_id);
CREATE UNIQUE INDEX IF NOT EXISTS transferred_activities_course_position_uniq
  ON transferred_activities (course_id, position);

COMMENT ON TABLE transferred_courses IS
  'Cursos transferidos desde edudin-platform. Inmutables para el LMS.';
COMMENT ON TABLE transferred_activities IS
  'Actividades de un curso transferido. catalog_item_id apunta al contenido real.';
