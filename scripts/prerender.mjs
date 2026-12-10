// Writes the rendered page into the built HTML files, so that the content is there before any
// script runs. The browser then attaches the interactive parts to that HTML.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { build } from "vite";

const root = new URL("../", import.meta.url);
const out = new URL("dist-ssr/", root);

await build({
  logLevel: "warn",
  build: { ssr: "src/entry-server.tsx", outDir: "dist-ssr", emptyOutDir: true, rollupOptions: { input: "src/entry-server.tsx" } },
});
const { render } = await import(new URL("entry-server.js", out).href);

const PAGES = [
  ["en", "home", "dist/index.html"],
  ["ja", "home", "dist/ja/index.html"],
  ["en", "example", "dist/example/index.html"],
  ["ja", "example", "dist/ja/example/index.html"],
  ["en", "results", "dist/results/index.html"],
  ["ja", "results", "dist/ja/results/index.html"],
  ["en", "not-found", "dist/404.html"],
  ["ja", "not-found", "dist/ja/404.html"],
];
for (const [locale, page, file] of PAGES) {
  const path = new URL(file, root);
  let html = readFileSync(path, "utf8");
  // A not-found page is served at whatever address was asked for, at any depth, so paths that are
  // relative to the page would point nowhere. Make them start at the top of the site.
  if (page === "not-found") html = html.replace(/(href|src)="(?:\.\.?\/)+/g, '$1="/');
  const marker = '<div id="root"></div>';
  if (!html.includes(marker)) throw new Error(`${file} has no ${marker}`);
  writeFileSync(path, html.replace(marker, `<div id="root">${render(locale, page)}</div>`));
  console.log(`prerendered ${file}`);
}
rmSync(out, { recursive: true, force: true });
