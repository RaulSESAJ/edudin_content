import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

/**
 * Vite solo construye el frontend (carpeta src/web).
 * La API Nest corre aparte en 3001; en dev, /api se proxya alli para evitar
 * problemas de CORS/cookies durante el desarrollo.
 */
export default defineConfig(({ mode }) => {
  // loadEnv es necesario: process.env no ve el .env del proyecto en el config.
  const env = loadEnv(mode, process.cwd(), "");

  return {
    plugins: [react()],
    root: ".",
    build: {
      outDir: "dist/web",
      emptyOutDir: true,
    },
    server: {
      port: 5173,
      proxy: {
        /*
         * Servidor de contenidos. DEBE ir antes que "/api": Vite evalua las
         * claves en orden y gana la primera coincidencia.
         *
         * /api/content/media/<id>/bundle/index.html
         *   -> http://localhost:3002/api/media/<id>/bundle/index.html
         */
        "/api/content": {
          target: env.CONTENT_SERVER_URL || "http://localhost:3002",
          changeOrigin: true,
          rewrite: (p) => p.replace(/^\/api\/content/, "/api"),
          headers: {
            "X-Content-Key": env.CONTENT_API_KEY ?? "",
          },
        },

        // API de la plataforma.
        "/api": {
          target: "http://localhost:3001",
          changeOrigin: true,
        },

        // Portadas subidas a la plataforma.
        "/uploads": {
          target: "http://localhost:3001",
          changeOrigin: true,
        },
      },
    },
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "src/web"),
      },
    },
  };
});
