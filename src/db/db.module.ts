import {
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  OnModuleDestroy,
} from "@nestjs/common";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export const DB = Symbol("DB");

export type DrizzleDb = NodePgDatabase<typeof schema>;

@Injectable()
class DatabaseLifecycle implements OnModuleDestroy {
  constructor(@Inject(DB) private readonly pool: Pool) {}

  async onModuleDestroy() {
    await this.pool.end();
  }
}

/**
 * Conexion unica a la base de datos PROPIA del servidor de contenidos.
 * Es independiente de la base de edudin-platform y del LMS.
 */
@Global()
@Module({
  providers: [
    {
      provide: DB,
      useFactory: () => {
        const connectionString = process.env.DATABASE_URL;
        if (!connectionString) {
          throw new Error(
            "DATABASE_URL no esta definida. Copia .env.example a .env",
          );
        }

        const pool = new Pool({ connectionString });
        pool.on("error", (err) => {
          Logger.error(
            `Error en el pool de PostgreSQL: ${err.message}`,
            undefined,
            "Database",
          );
        });
        return drizzle(pool, { schema });
      },
    },
    DatabaseLifecycle,
  ],
  exports: [DB],
})
export class DbModule {}
