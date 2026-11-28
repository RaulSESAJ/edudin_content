import type { AdminUser } from "../db/schema";

/** Usuario adjunto a `request.user` tras validar el JWT. */
export interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
  role: "admin" | "creator";
}

export type { AdminUser };
