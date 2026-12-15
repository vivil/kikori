// Writes the rendered page into the built HTML files, so that the content is there before any
// script runs. The browser then attaches the interactive parts to that HTML.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { NOT_FOUND, SITE, entries } from "./pages.mjs";
import { sitemap } from "./sitemap.mjs";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";
import { build } from "vite";

const root = new URL("../", import.meta.url);
const out = new URL("dist-ssr/", root);

await build({
  logLevel: "warn",
  build: { ssr: "src/entry-server.tsx", outDir: "dist-ssr", emptyOutDir: true, rollupOptions: { input: "src/entry-server.tsx" } },
});
const { render, nameOf, LINKS } = await import(new URL("entry-server.js", out).href);

// The pages come from scripts/pages.mjs, the one list that the sitemap, the Vite inputs and the font subsets share.
const PAGES = [
  ...entries().map((each) => ({ ...each, file: `dist/${each.shell}` })),
  ...NOT_FOUND.map((each) => ({ locale: each.locale, key: "not-found", file: `dist/${each.shell}` })),
];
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
// The parts of a comparison row sit side by side on the page. In text they need something between them.
// The task under the name of a page in the token table is on a line of its own on the page. In text it follows a colon.
turndown.addRule("task", {
  filter: (node) => node.nodeName === "SPAN" && node.getAttribute("class") === "task",
  replacement: (content) => `: ${content.trim()}`,
});
const ROW_PARTS = { log__label: ": ", log__value: " / ", log__split: " / ", glance__label: ": ", glance__value: " / ", glance__caption: " ", can__label: ": ", hero__link: " / " };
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

function writeMarkdown({ locale, file, address, html, rendered }) {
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
  return `# kikori\n\n> ${home.description}\n\nEvery page of this site is also served as Markdown: ask for it with the header "Accept: text/markdown", or add index.md to the address of the page.\n\n## Pages\n\n${list("en")}\n\n## Pages in Japanese\n\n${list("ja")}\n\n## Source\n\n- [kikori on GitHub](${LINKS.repo}): source code and documentation\n- [kikori on npm](${LINKS.npm})\n`;
}

// Structured data, written into the head of each page as JSON-LD. It says only what the site itself says:
// the home pages describe the website and the software, the other pages say where they sit in the site.
// There are no ratings and no reviews, because there are none to report.
function structuredData({ locale, key, address, alternates }, description) {
  const home = alternates[locale].replace(/[^/]+\/$/, "");
  if (key !== "home") {
    const crumb = (position, name, item) => ({ "@type": "ListItem", position, name, item });
    return { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [crumb(1, nameOf(locale, "home"), home), crumb(2, nameOf(locale, key), address)] };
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

const markdownPages = [];
for (const page of PAGES) {
  const { locale, key, file } = page;
  const path = new URL(file, root);
  let html = readFileSync(path, "utf8");
  // A not-found page is served at whatever address was asked for, at any depth, so paths that are
  // relative to the page would point nowhere. Make them start at the top of the site.
  if (key === "not-found") html = html.replace(/(href|src)="(?:\.\.?\/)+/g, '$1="/');
  const marker = '<div id="root"></div>';
  if (!html.includes(marker)) throw new Error(`${file} has no ${marker}`);
  const rendered = render(locale, key);
  let written = html.replace(marker, `<div id="root">${rendered}</div>`);
  if (key !== "not-found") {
    if (!written.includes("</head>")) throw new Error(`${file} has no </head>`);
    const description = metaOf(html, /<meta name="description" content="(.*?)"/);
    written = written.replace("</head>", `  ${jsonLd(structuredData(page, description))}\n  </head>`);
  }
  writeFileSync(path, written);
  console.log(`prerendered ${file}`);
  if (key !== "not-found") markdownPages.push(writeMarkdown({ locale, file, address: page.address, html, rendered }));
}
writeFileSync(new URL("dist/llms.txt", root), llmsTxt(markdownPages));
console.log("wrote dist/llms.txt");
const map = sitemap();
writeFileSync(new URL("dist/sitemap.xml", root), map.xml);
console.log(`wrote dist/sitemap.xml: ${map.total} pages, ${map.dated} with lastmod${map.known ? "" : ` (lastmod is left out: ${map.reason})`}`);
rmSync(out, { recursive: true, force: true });
