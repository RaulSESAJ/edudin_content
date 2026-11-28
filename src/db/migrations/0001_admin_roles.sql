-- 0001: roles de usuario (admin | creator) en el servidor de contenidos.
-- La base ya tenia admin_users sin rol; se agrega con default 'creator' y
-- el usuario existe (creado por el seed) se promueve a admin.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'admin_role') THEN
    CREATE TYPE "public"."admin_role" AS ENUM('admin', 'creator');
  END IF;
END $$;--> statement-breakpoint

ALTER TABLE "admin_users" ADD COLUMN IF NOT EXISTS "role" "admin_role" DEFAULT 'creator' NOT NULL;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "admin_users_role_idx" ON "admin_users" ("role");--> statement-breakpoint

-- El administrador sembrado originalmente queda como admin.
UPDATE "admin_users" SET "role" = 'admin' WHERE "email" = 'contenido@edudin.com';
