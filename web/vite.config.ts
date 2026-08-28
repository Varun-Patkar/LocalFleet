import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const target = "http://127.0.0.1:8799";

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "../supervisor/web-dist",
    emptyOutDir: true,
  },
  server: {
    port: 5199,
    proxy: {
      "/bots": target,
      "/config": target,
      "/engines": target,
      "/threads": target,
      "/events": target,
      "/health": target,
    },
  },
});
