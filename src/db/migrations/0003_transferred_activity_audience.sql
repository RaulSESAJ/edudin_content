-- Destinatario de la actividad transferida (student | family | teacher).
-- Alumno por defecto. Idempotente.

ALTER TABLE transferred_activities
  ADD COLUMN IF NOT EXISTS audience varchar(16) NOT NULL DEFAULT 'student';
