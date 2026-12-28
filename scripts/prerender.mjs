// Makes the published pages from the built index.html: fills in the head of each page, writes the rendered
// page into it, so that the content is there before any script runs, and tells the browser which files the
// page needs. The browser then attaches the interactive parts to that HTML.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";
import { build } from "vite";
import { metaOf, withHead } from "./head.mjs";
import { SITE, entries, notFoundEntries, textOf } from "./pages.mjs";
import { sitemap } from "./sitemap.mjs";

const root = new URL("../", import.meta.url);
const dist = new URL("dist/", root);
const ssr = new URL("dist-ssr/", root);

await build({
  logLevel: "warn",
  build: { ssr: "src/entry-server.tsx", outDir: "dist-ssr", emptyOutDir: true, manifest: false },
});
const { render, themeScript, LINKS } = await import(new URL("entry-server.js", ssr).href);

const template = readFileSync(new URL("index.html", dist), "utf8");
const manifest = JSON.parse(readFileSync(new URL(".vite/manifest.json", dist), "utf8"));

/** The script files of the page's component and text, with what they import, that index.html does not name already. */
function preloads({ locale, key }) {
  const files = new Set();
  const add = (name) => {
    const chunk = manifest[name];
    if (!chunk) throw new Error(`the build manifest has no ${name}`);
    if (files.has(chunk.file)) return;
    files.add(chunk.file);
    chunk.imports?.forEach(add);
  };
  add(`src/pages/${key === "not-found" ? "NotFound" : key[0].toUpperCase() + key.slice(1)}.tsx`);
  for (const name of textOf(key)) add(`src/locales/${locale}/${name}.json`);
  return [...files].filter((file) => !template.includes(file)).map((file) => `<link rel="modulepreload" crossorigin href="./${file}" />`);
}

// Each page is also written as Markdown, next to its HTML (index.md beside index.html), for agents and
// other programs that read text. It holds what is inside <main>: the header, the footer and anything
// hidden from assistive technology are left out. functions/_middleware.js serves it when a request
// asks for text/markdown, and dist/llms.txt lists every page.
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
// The task under the name of a page in the token table is on a line of its own on the page. In text it follows a colon.
turndown.addRule("task", {
  filter: (node) => node.nodeName === "SPAN" && node.getAttribute("class") === "task",
  replacement: (content) => `: ${content.trim()}`,
});
// Links are written in full, so that they still work when the text is read away from the site.
turndown.addRule("link", {
  filter: (node) => node.nodeName === "A" && node.getAttribute("href"),
  replacement: (content, node, options) => (content.trim() ? `[${content.trim()}](${new URL(node.getAttribute("href"), options.base).href})` : ""),
});
const pageName = (locale, key) => metaOf(locale, key).title.replace(/ \| kikori$/, "");

function writeMarkdown({ locale, key, file, address, markdown }, text) {
  const main = text.match(/<main[^>]*>([\s\S]*)<\/main>/)?.[1];
  if (!main) throw new Error(`${file} has no <main>`);
  turndown.options.base = address;
  // The characters that only steer line breaks (src/i18n.ts) have no use in Markdown.
  const body = turndown.turndown(main).replace(/\u00a0/g, " ").replace(/[\u2060\u200b]/g, "").replace(/\n{3,}/g, "\n\n").trim();
  writeFileSync(new URL(file.replace(/index\.html$/, "index.md"), dist), `<!-- ${address} -->\n\n${body}\n`);
  return { locale, title: pageName(locale, key), description: metaOf(locale, key).description, markdown };
}

function llmsTxt(pages) {
  const list = (locale) => pages.filter((each) => each.locale === locale).map((each) => `- [${each.title}](${each.markdown}): ${each.description}`).join("\n");
  const home = pages.find((each) => each.locale === "en");
  return `# kikori\n\n> ${home.description}\n\nEvery page of this site is also served as Markdown: ask for it with the header "Accept: text/markdown", or add index.md to the address of the page.\n\n## Pages\n\n${list("en")}\n\n## Pages in Japanese\n\n${list("ja")}\n\n## Source\n\n- [kikori on GitHub](${LINKS.repo}): source code and documentation\n- [kikori on npm](${LINKS.npm})\n`;
}

// Structured data, written into the head of each page as JSON-LD. It says only what the site itself says:
// the home pages describe the website and the software, the other pages say where they sit in the site.
// There are no ratings and no reviews, because there are none to report.
function structuredData({ locale, key, address, alternates }) {
  const { description } = metaOf(locale, key);
  if (key !== "home") {
    const home = entries().find((each) => each.key === "home" && each.locale === locale).address;
    const crumb = (position, name, item) => ({ "@type": "ListItem", position, name, item });
    return { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [crumb(1, "kikori", home), crumb(2, pageName(locale, key), address)] };
  }
  return {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", "@id": `${SITE}#website`, url: SITE, name: "kikori", description, inLanguage: Object.keys(alternates).filter((each) => each !== "x-default") },
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE}#software`,
        name: "kikori",
        description,
        url: address,
        applicationCategory: "DeveloperApplication",
        softwareRequirements: "Node.js 22 or later",
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
        isAccessibleForFree: true,
        license: "https://spdx.org/licenses/MIT.html",
        downloadUrl: LINKS.npm,
        sameAs: [LINKS.repo, LINKS.npm],
      },
    ],
  };
}
// "<" is written as an escape, so that nothing in the text can end the script element.
const jsonLd = (data) => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;

const marker = '<div id="root"></div>';
if (!template.includes(marker)) throw new Error(`dist/index.html has no ${marker}`);

const markdownPages = [];
for (const page of [...entries(), ...notFoundEntries()]) {
  const { locale, key, file } = page;
  const { html, text } = await render(locale, key);
  const extra = [themeScript, ...preloads(page), ...(key === "not-found" ? [] : [jsonLd(structuredData(page))])].join("\n    ");
  // The asset paths of the template are relative to the top of the site. A not-found page is served at whatever
  // address was asked for, at any depth, so there they start at the top of the site.
  const top = key === "not-found" ? "/" : "../".repeat(file.split("/").length - 1) || "./";
  const written = withHead(template, page, extra)
    .replace(/(href|src)="\.\//g, `$1="${top}`)
    .replace(marker, () => `<div id="root">${html}</div>`);
  const target = new URL(file, dist);
  mkdirSync(new URL(".", target), { recursive: true });
  writeFileSync(target, written);
  if (key !== "not-found") markdownPages.push(writeMarkdown(page, text));
}
console.log(`prerendered ${markdownPages.length} pages with their Markdown, and the not-found pages`);
writeFileSync(new URL("dist/llms.txt", root), llmsTxt(markdownPages));
console.log("wrote dist/llms.txt");
const map = sitemap();
writeFileSync(new URL("dist/sitemap.xml", root), map.xml);
console.log(`wrote dist/sitemap.xml: ${map.total} pages, ${map.dated} with lastmod${map.known ? "" : ` (lastmod is left out: ${map.reason})`}`);
// Only this script needs the manifest.
rmSync(new URL(".vite/", dist), { recursive: true, force: true });
rmSync(ssr, { recursive: true, force: true });
