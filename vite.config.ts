import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

/**
 * Frontpage del servidor de contenidos (subir + catálogo).
 * La API Nest corre aparte en 3002; en dev, /api y /media se proxean allí.
 */
export default defineConfig({
  plugins: [react()],
  root: ".",
  build: {
    outDir: "dist/web",
    emptyOutDir: true,
  },
  server: {
    port: 5174,
    proxy: {
      "/api": { target: "http://localhost:3002", changeOrigin: true },
      "/media": { target: "http://localhost:3002", changeOrigin: true },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src/web"),
    },
  },
});
