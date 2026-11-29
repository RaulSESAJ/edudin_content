import {
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";
import type { ActivityKind } from "../../db/schema";

const KINDS = [
  "video",
  "game",
  "quiz",
  "reading",
  "family",
  "group",
  "teacher_task",
] as const;

const RESOURCE_KINDS = [
  "video",
  "image",
  "audio",
  "pdf",
  "html",
  "link",
  "bundle",
] as const;
export class CreateCatalogItemDto {
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: "El slug debe ser minusculas, numeros y guiones",
  })
  slug!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(256)
  title!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsIn(KINDS, { message: "kind invalido" })
  kind!: ActivityKind;

  @IsOptional()
  @IsInt()
  @Min(0)
  durationMinutes?: number;

  /** Portada obligatoria: id del media_asset de tipo imagen. */
  @IsUUID("4")
  coverAssetId!: string;

  /** Recursos del item, en orden. */
  @IsArray()
  @IsUUID("4", { each: true })
  resourceIds!: string[];

  @IsOptional()
  @IsString()
  @MaxLength(32)
  status?: "draft" | "published" | "archived";
}

export class UpdateCatalogItemDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(256)
  title?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsIn(KINDS)
  kind?: ActivityKind;

  @IsOptional()
  @IsInt()
  @Min(0)
  durationMinutes?: number;

  @IsOptional()
  @IsUUID("4")
  coverAssetId?: string;

  @IsOptional()
  @IsArray()
  @IsUUID("4", { each: true })
  resourceIds?: string[];

  @IsOptional()
  @IsIn(["draft", "published", "archived"])
  status?: "draft" | "published" | "archived";
}

export class RegisterResourceDto {
  @IsIn(RESOURCE_KINDS)
  kind!: (typeof RESOURCE_KINDS)[number];

  @IsString()
  @MaxLength(512)
  label?: string;
}

