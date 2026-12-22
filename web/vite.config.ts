import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Tauri 2 约定：dev 固定 1420 端口（strictPort），产物落 web/dist（见 src-tauri/tauri.conf.json）。
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
  },
  build: {
    target: "es2021",
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
  },
});
