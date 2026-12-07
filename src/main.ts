import { NestFactory } from "@nestjs/core";
import { ValidationPipe, Logger } from "@nestjs/common";
import { NestExpressApplication } from "@nestjs/platform-express";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { AppModule } from "./app.module";
import { JwtAuthGuard } from "./auth/jwt-auth.guard";
import { Reflector } from "@nestjs/core";

/**
 * Arranque del servidor de contenidos EDUDIN.
 * Puerto 3002: independiente de la plataforma (3001) y del LMS (3000).
 *
 * Sirve ademas la frontpage compilada (dist/web) y los binarios publicos
 * de /api/media/:id (que consumen el LMS y la plataforma).
 */
const licenseSecret = process.env.LICENSE_JWT_SECRET;
if (!licenseSecret || licenseSecret.length < 32) {
  throw new Error(
    "LICENSE_JWT_SECRET no configurado (min 32 chars). Debe coincidir con edudin-platform.",
  );
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  app.setGlobalPrefix("api");
  app.enableCors({ origin: true, credentials: true });

  // JWT global: solo se salta con @Public().
  const reflector = app.get(Reflector);
  app.useGlobalGuards(new JwtAuthGuard(reflector));

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  // Frontpage React (si esta compilada).
  // Las rutas de la SPA (/, /login, /item/:id...) no empiezan por /api,
  // asi que se resuelven con un fallback a index.html.
  const webDir = join(process.cwd(), "dist", "web");
  if (existsSync(webDir)) {
    app.useStaticAssets(webDir);
    app.use((req: any, res: any, next: () => void) => {
      if (req.method !== "GET") return next();
      if (req.path.startsWith("/api") || req.path.includes(".")) {
        return next();
      }
      res.sendFile(join(webDir, "index.html"));
    });
  }

  const port = Number(process.env.PORT ?? 3002);
  await app.listen(port);
  Logger.log(
    `Servidor de contenidos en http://localhost:${port} (web: /, api: /api)`,
    "Bootstrap",
  );
}
void bootstrap();
