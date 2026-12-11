import { defineConfig } from "vite";

// `npm run dev`  -> http://localhost:5173 (com o Python rodando em :8000 para a API)
// `npm run build` -> gera src/ifinance/web/dist, servido pelo `ifinance web`
export default defineConfig({
  server: {
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
  build: {
    outDir: "../src/ifinance/web/dist",
    emptyOutDir: true,
  },
});
