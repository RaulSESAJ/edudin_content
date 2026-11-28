import { SetMetadata } from "@nestjs/common";

export const PUBLIC_KEY = "isPublic";

/** Marca un endpoint como publico (sin JWT de la frontpage). */
export const Public = () => SetMetadata(PUBLIC_KEY, true);
