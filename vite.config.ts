import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

// The text that describes the shared image names the benchmark numbers the image shows. They are
// written into the HTML from src/data/act.json, so that no number is typed by hand: {{surfaced.axe}}
// becomes the share of expected failures that the column `axe` reported or flagged for review.
const numbers = (): Plugin => ({
  name: "kikori-numbers",
  transformIndexHtml(html) {
    const { columns } = JSON.parse(readFileSync(resolve(import.meta.dirname, "src/data/act.json"), "utf8")) as { columns: Record<string, { recall: number; surfaced: number }> };
    return html.replace(/\{\{(recall|surfaced)\.(\w+)\}\}/g, (_, kind: "recall" | "surfaced", key: string) => {
      const column = columns[key];
      if (!column) throw new Error(`src/data/act.json has no column ${key}`);
      return column[kind].toFixed(1);
    });
  },
});

// The site is served from https://kikori.dev/. Asset paths are relative, so the same build also
// works at any other address, such as the preview addresses Cloudflare Pages gives each build.
export default defineConfig({
  base: "./",
  plugins: [react(), numbers()],
  build: {
    rollupOptions: {
      input: {
        en: resolve(import.meta.dirname, "index.html"),
        ja: resolve(import.meta.dirname, "ja/index.html"),
        example: resolve(import.meta.dirname, "example/index.html"),
        exampleJa: resolve(import.meta.dirname, "ja/example/index.html"),
        results: resolve(import.meta.dirname, "results/index.html"),
        resultsJa: resolve(import.meta.dirname, "ja/results/index.html"),
        how: resolve(import.meta.dirname, "how/index.html"),
        howJa: resolve(import.meta.dirname, "ja/how/index.html"),
        tools: resolve(import.meta.dirname, "tools/index.html"),
        toolsJa: resolve(import.meta.dirname, "ja/tools/index.html"),
        start: resolve(import.meta.dirname, "start/index.html"),
        startJa: resolve(import.meta.dirname, "ja/start/index.html"),
        notFound: resolve(import.meta.dirname, "404.html"),
        notFoundJa: resolve(import.meta.dirname, "ja/404.html"),
      },
    },
  },
});
