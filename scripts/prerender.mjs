// Writes the rendered page into the built HTML files, so that the content is there before any
// script runs. The browser then attaches the interactive parts to that HTML.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";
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
  ["en", "how", "dist/how/index.html"],
  ["ja", "how", "dist/ja/how/index.html"],
  ["en", "tools", "dist/tools/index.html"],
  ["ja", "tools", "dist/ja/tools/index.html"],
  ["en", "start", "dist/start/index.html"],
  ["ja", "start", "dist/ja/start/index.html"],
  ["en", "not-found", "dist/404.html"],
  ["ja", "not-found", "dist/ja/404.html"],
];
// Each page is also written as Markdown, next to its HTML (index.md beside index.html), for agents and
// other programs that read text. It holds what is inside <main>: the header, the footer and anything
// hidden from assistive technology are left out. functions/_middleware.js serves it when a request
// asks for text/markdown, and dist/llms.txt lists every page.
const SITE = "https://kikori.dev/";
const turndown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced", bulletListMarker: "-" });
turndown.use(gfm);
// Left out: what is hidden from assistive technology, and controls that do nothing in text.
turndown.addRule("left-out", {
  filter: (node) => node.getAttribute?.("aria-hidden") === "true" || ["SCRIPT", "STYLE", "BUTTON"].includes(node.nodeName),
  replacement: () => "",
});
// A drawing with a text alternative becomes that text.
turndown.addRule("figure", {
  filter: (node) => node.nodeName.toLowerCase() === "svg" && node.getAttribute("role") === "img",
  replacement: (_, node) => `\n\n_${node.getAttribute("aria-label")}_\n\n`,
});
// The parts of a comparison row sit side by side on the page. In text they need something between them.
const ROW_PARTS = { log__label: ": ", log__value: " / ", log__split: " / ", glance__label: ": ", glance__value: " / " };
turndown.addRule("row-part", {
  filter: (node) => node.nodeName === "SPAN" && node.getAttribute("class") in ROW_PARTS,
  replacement: (content, node) => content.trim() + ROW_PARTS[node.getAttribute("class")],
});
// Links are written in full, so that they still work when the text is read away from the site.
turndown.addRule("link", {
  filter: (node) => node.nodeName === "A" && node.getAttribute("href"),
  replacement: (content, node, options) => (content.trim() ? `[${content.trim()}](${new URL(node.getAttribute("href"), options.base).href})` : ""),
});
const metaOf = (html, pattern) => (html.match(pattern)?.[1] ?? "").replace(/&amp;/g, "&");

function writeMarkdown({ locale, file, html, rendered }) {
  const address = new URL(file.replace(/^dist\//, "").replace(/index\.html$/, ""), SITE).href;
  const main = rendered.match(/<main[^>]*>([\s\S]*)<\/main>/)?.[1];
  if (!main) throw new Error(`${file} has no <main>`);
  turndown.options.base = address;
  const title = metaOf(html, /<title>(.*?)<\/title>/);
  const description = metaOf(html, /<meta name="description" content="(.*?)"/);
  const body = turndown.turndown(main).replace(/ \/ *$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  const target = file.replace(/index\.html$/, "index.md");
  writeFileSync(new URL(target, root), `<!-- ${address} -->\n\n${body}\n`);
  console.log(`wrote ${target}`);
  return { locale, title: title.replace(/ \| kikori$/, ""), description, markdown: `${address}index.md` };
}

function llmsTxt(pages) {
  const list = (locale) => pages.filter((each) => each.locale === locale).map((each) => `- [${each.title}](${each.markdown}): ${each.description}`).join("\n");
  const home = pages.find((each) => each.locale === "en");
  return `# kikori\n\n> ${home.description}\n\nEvery page of this site is also served as Markdown: ask for it with the header "Accept: text/markdown", or add index.md to the address of the page.\n\n## Pages\n\n${list("en")}\n\n## Pages in Japanese\n\n${list("ja")}\n\n## Source\n\n- [kikori on GitHub](https://github.com/vivil/kikori): source code and documentation\n- [kikori on npm](https://www.npmjs.com/package/kikori)\n`;
}

const markdownPages = [];
for (const [locale, page, file] of PAGES) {
  const path = new URL(file, root);
  let html = readFileSync(path, "utf8");
  // A not-found page is served at whatever address was asked for, at any depth, so paths that are
  // relative to the page would point nowhere. Make them start at the top of the site.
  if (page === "not-found") html = html.replace(/(href|src)="(?:\.\.?\/)+/g, '$1="/');
  const marker = '<div id="root"></div>';
  if (!html.includes(marker)) throw new Error(`${file} has no ${marker}`);
  const rendered = render(locale, page);
  writeFileSync(path, html.replace(marker, `<div id="root">${rendered}</div>`));
  console.log(`prerendered ${file}`);
  if (page !== "not-found") markdownPages.push(writeMarkdown({ locale, file, html, rendered }));
}
writeFileSync(new URL("dist/llms.txt", root), llmsTxt(markdownPages));
console.log("wrote dist/llms.txt");
rmSync(out, { recursive: true, force: true });
