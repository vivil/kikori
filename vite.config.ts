import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { withHead } from "./scripts/head.mjs";
import { entries, notFoundEntries } from "./scripts/pages.mjs";

/**
 * Every page is made from index.html. The build renders them in scripts/prerender.mjs. The development server
 * has no build, so this answers a page's address with index.html filled in for that page, and any other
 * address without a file with the not-found page.
 */
const pages = (): Plugin => ({
  name: "kikori-pages",
  apply: "serve",
  transformIndexHtml: {
    order: "pre",
    handler(html, { originalUrl = "/" }) {
      const path = new URL(originalUrl, "http://localhost").pathname.replace(/index\.html$/, "");
      const page = entries().find((each) => new URL(each.address).pathname === path);
      const lost = notFoundEntries().find((each) => each.locale === (path.startsWith("/ja/") ? "ja" : "en"))!;
      return withHead(html, page ?? lost);
    },
  },
});

// The site is served from https://kikori.dev/. Asset paths are relative, so the same build also
// works at any other address, such as the preview addresses Cloudflare Pages gives each build.
export default defineConfig(({ command }) => ({
  base: command === "build" ? "./" : "/",
  plugins: [react(), pages()],
  // The prerender reads the manifest to tell the browser early which files a page needs.
  build: { manifest: true },
}));
