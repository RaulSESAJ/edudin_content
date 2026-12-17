-- D49: planes de estudio transferidos (plan oficial -> grados y materias)
--
-- Complementa transferred_courses. El LMS compone, por grado, el plan oficial
-- (items = una materia/grado) y lista los cursos de contenido que hay para
-- cada materia. El contenido sigue viviendo en transferred_*.

CREATE TABLE IF NOT EXISTS transferred_study_plans (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_plan_id uuid NOT NULL,
  name           varchar(256) NOT NULL,
  kind           varchar(32) NOT NULL DEFAULT 'official',
  level          varchar(32) NOT NULL,
  is_official    boolean NOT NULL DEFAULT true,
  version        integer NOT NULL DEFAULT 1,
  transferred_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS transferred_study_plans_source_uniq
  ON transferred_study_plans (source_plan_id);

CREATE TABLE IF NOT EXISTS transferred_study_plan_items (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id      uuid NOT NULL REFERENCES transferred_study_plans(id) ON DELETE CASCADE,
  grade        integer NOT NULL,
  subject_name varchar(128) NOT NULL,
  sort_order   integer NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS transferred_study_plan_items_plan_idx
  ON transferred_study_plan_items (plan_id);
CREATE INDEX IF NOT EXISTS transferred_study_plan_items_grade_idx
  ON transferred_study_plan_items (grade);

COMMENT ON TABLE transferred_study_plans IS
  'Planes de estudio transferidos desde edudin-platform.';
COMMENT ON TABLE transferred_study_plan_items IS
  'Items de un plan: una materia por grado y orden.';
