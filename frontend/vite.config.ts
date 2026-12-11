import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// `npm run dev`  -> http://localhost:5173 (com o Python rodando em :8000 para a API)
// `npm run build` -> gera src/ifinance/web/dist, servido pelo `ifinance web`
// Duas páginas: index.html (app em TS puro) e dashboard.html (React + Tailwind).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
  build: {
    outDir: "../src/ifinance/web/dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, "index.html"),
        dashboard: resolve(import.meta.dirname, "dashboard.html"),
      },
    },
  },
});
