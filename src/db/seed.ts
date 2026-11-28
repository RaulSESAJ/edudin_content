import "dotenv/config";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import * as schema from "./schema";
import { adminUsers } from "./schema";
import { hashPassword } from "../auth/password.util";

/**
 * Crea los usuarios iniciales del servidor de contenidos:
 *  - admin   : gestiona usuarios, reportes y publicacion
 *  - creator : sube contenido y gestiona lo que el mismo creo
 *
 * Idempotente: si el correo ya existe, no hace nada.
 *
 *   npm run seed
 */
async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL no esta definida");
  }

  const seeds = [
    {
      email: (process.env.ADMIN_EMAIL ?? "contenido@edudin.com")
        .toLowerCase()
        .trim(),
      password: process.env.ADMIN_PASSWORD ?? "Contenido2026!",
      displayName: "Administrador de contenidos",
      role: "admin" as const,
    },
    {
      email: (process.env.CREATOR_EMAIL ?? "creador@edudin.com")
        .toLowerCase()
        .trim(),
      password: process.env.CREATOR_PASSWORD ?? "Creador2026!",
      displayName: "Creador de contenidos",
      role: "creator" as const,
    },
  ];

  const pool = new Pool({ connectionString });
  const db = drizzle(pool, { schema });

  for (const s of seeds) {
    const existing = await db
      .select({ id: adminUsers.id })
      .from(adminUsers)
      .where(eq(adminUsers.email, s.email))
      .limit(1);

    if (existing.length > 0) {
      console.log(`[${s.role}] ${s.email} ya existe; nada que hacer.`);
      continue;
    }

    await db.insert(adminUsers).values({
      email: s.email,
      passwordHash: hashPassword(s.password),
      displayName: s.displayName,
      role: s.role,
    });
    console.log(`[${s.role}] creado: ${s.email}`);
  }

  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
