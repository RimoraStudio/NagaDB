import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  optimizeDeps: { include: ["@nagadb/shared"] },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "@nagadb/shared": path.resolve(__dirname, "../../packages/shared/src/index.ts"),
    },
  },
  server: {
    port: 4101,
    proxy: { "/v1": "http://localhost:4100" },
  },
});
