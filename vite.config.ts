import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { defineConfig } from "vite";

// The site is served from https://kikori.dev/. Asset paths are relative, so the same build also
// works at any other address, such as the preview addresses Cloudflare Pages gives each build.
export default defineConfig({
  base: "./",
  plugins: [react()],
  build: {
    rollupOptions: {
      input: {
        en: resolve(import.meta.dirname, "index.html"),
        ja: resolve(import.meta.dirname, "ja/index.html"),
        notFound: resolve(import.meta.dirname, "404.html"),
        notFoundJa: resolve(import.meta.dirname, "ja/404.html"),
      },
    },
  },
});
