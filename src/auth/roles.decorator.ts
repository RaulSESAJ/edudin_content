import { SetMetadata } from "@nestjs/common";
import type { AdminRole } from "../db/schema";

export const ROLES_KEY = "roles";

/** Restringe un endpoint a uno o mas roles del servidor de contenidos. */
export const Roles = (...roles: AdminRole[]) => SetMetadata(ROLES_KEY, roles);
