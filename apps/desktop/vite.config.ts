import { defineConfig } from "vite";
import { resolve } from "node:path";

// The UI reads brand sprites and protocol types from elsewhere in the repo, so the dev server may serve the repo root.
export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true, fs: { allow: [resolve(import.meta.dirname, "../..")] } },
  build: { target: "es2022", outDir: "dist" },
});
