-- 0000: base del servidor de contenidos EDUDIN.
-- Proyecto independiente: su propia base, sin relacion con edudin-platform.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'resource_origin') THEN
    CREATE TYPE "public"."resource_origin" AS ENUM('uploaded', 'external');
  END IF;
END $$;--> statement-breakpoint

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'resource_kind') THEN
    CREATE TYPE "public"."resource_kind" AS ENUM('video', 'image', 'audio', 'pdf', 'html', 'link');
  END IF;
END $$;--> statement-breakpoint

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'catalog_item_status') THEN
    CREATE TYPE "public"."catalog_item_status" AS ENUM('draft', 'published', 'archived');
  END IF;
END $$;--> statement-breakpoint

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'activity_kind') THEN
    CREATE TYPE "public"."activity_kind" AS ENUM('video', 'game', 'quiz', 'reading', 'family', 'group', 'teacher_task');
  END IF;
END $$;--> statement-breakpoint

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'admin_role') THEN
    CREATE TYPE "public"."admin_role" AS ENUM('admin', 'creator');
  END IF;
END $$;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "admin_users" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "email" varchar(255) NOT NULL,
  "password_hash" text NOT NULL,
  "display_name" varchar(128) NOT NULL,
  "role" "admin_role" DEFAULT 'creator' NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "last_login_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "admin_users_email_uniq" ON "admin_users" ("email");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "admin_users_role_idx" ON "admin_users" ("role");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "media_assets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "origin" "resource_origin" NOT NULL,
  "kind" "resource_kind" NOT NULL,
  "storage_path" text,
  "original_name" varchar(512),
  "original_url" text,
  "mime" varchar(128),
  "size_bytes" bigint,
  "duration_seconds" integer,
  "width" integer,
  "height" integer,
  "poster_asset_id" uuid,
  "label" varchar(255),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "media_assets_origin_idx" ON "media_assets" ("origin");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "media_assets_kind_idx" ON "media_assets" ("kind");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "catalog_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "slug" varchar(160) NOT NULL,
  "title" varchar(256) NOT NULL,
  "description" text,
  "kind" "activity_kind" NOT NULL,
  "status" "catalog_item_status" DEFAULT 'draft' NOT NULL,
  "cover_asset_id" uuid,
  "duration_minutes" integer,
  "metadata" jsonb DEFAULT '{}' NOT NULL,
  "created_by" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'catalog_items_cover_asset_id_media_assets_id_fk') THEN
    ALTER TABLE "catalog_items" ADD CONSTRAINT "catalog_items_cover_asset_id_media_assets_id_fk" FOREIGN KEY ("cover_asset_id") REFERENCES "public"."media_assets"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'catalog_items_created_by_admin_users_id_fk') THEN
    ALTER TABLE "catalog_items" ADD CONSTRAINT "catalog_items_created_by_admin_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."admin_users"("id") ON DELETE restrict ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "catalog_items_slug_uniq" ON "catalog_items" ("slug");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "catalog_items_kind_idx" ON "catalog_items" ("kind");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "catalog_items_status_idx" ON "catalog_items" ("status");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "catalog_item_resources" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "catalog_item_id" uuid NOT NULL,
  "asset_id" uuid NOT NULL,
  "role" varchar(32) DEFAULT 'main' NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'catalog_item_resources_catalog_item_id_catalog_items_id_fk') THEN
    ALTER TABLE "catalog_item_resources" ADD CONSTRAINT "catalog_item_resources_catalog_item_id_catalog_items_id_fk" FOREIGN KEY ("catalog_item_id") REFERENCES "public"."catalog_items"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'catalog_item_resources_asset_id_media_assets_id_fk') THEN
    ALTER TABLE "catalog_item_resources" ADD CONSTRAINT "catalog_item_resources_asset_id_media_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."media_assets"("id") ON DELETE restrict ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "catalog_item_resources_item_idx" ON "catalog_item_resources" ("catalog_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "catalog_item_resources_item_asset_uniq" ON "catalog_item_resources" ("catalog_item_id","asset_id");
