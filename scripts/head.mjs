// Fills in index.html for one page: the language, the page's name, the title, the description, the
// addresses and the tags for shared links. The text is in src/locales/<language>/meta.json.
// scripts/prerender.mjs uses it for the published pages and vite.config.ts for the development server.
import { readFileSync } from "node:fs";
import { LOCALES } from "./pages.mjs";

const read = (file) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
const OG_LOCALE = { en: "en_US", ja: "ja_JP" };

export const escapeHtml = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The title, the description and the text for the shared image of a page. The numbers come from src/data/act.json. */
export function metaOf(locale, key) {
  const meta = read(`src/locales/${locale}/meta.json`);
  if (!meta[key]?.title) throw new Error(`src/locales/${locale}/meta.json has no title for ${key}`);
  const { columns } = read("src/data/act.json");
  const image = meta.image.replace(/\{\{(\w+)\}\}/g, (_, name) => {
    if (!columns[name]) throw new Error(`src/data/act.json has no column ${name}`);
    return columns[name].surfaced.toFixed(1);
  });
  return { title: meta[key].title, description: meta[key].description ?? "", image };
}

/**
 * @param {string} template index.html, as written or as built
 * @param {{ locale: string, key: string, address?: string, markdown?: string, alternates?: Record<string, string> }} page
 * @param {string} [extra] more tags for the head
 */
export function withHead(template, page, extra = "") {
  const { title, description, image } = metaOf(page.locale, page.key);
  const meta = (name, content) => `<meta ${name.startsWith("og:") ? "property" : "name"}="${name}" content="${escapeHtml(content)}" />`;
  const link = (attributes) => `<link ${Object.entries(attributes).map(([name, value]) => `${name}="${escapeHtml(value)}"`).join(" ")} />`;
  const tags = [`<title>${escapeHtml(title)}</title>`];
  if (page.address) {
    const site = new URL("/", page.address).href;
    tags.push(
      meta("description", description),
      link({ rel: "canonical", href: page.address }),
      ...Object.entries(page.alternates).map(([hreflang, href]) => link({ rel: "alternate", hreflang, href })),
      link({ rel: "alternate", type: "text/markdown", href: page.markdown }),
      meta("og:type", "website"),
      meta("og:site_name", "kikori"),
      meta("og:title", title),
      meta("og:description", description),
      meta("og:url", page.address),
      meta("og:image", `${site}og-${page.locale}.png`),
      meta("og:image:width", "1200"),
      meta("og:image:height", "630"),
      meta("og:image:alt", image),
      meta("og:locale", OG_LOCALE[page.locale]),
      ...LOCALES.filter((locale) => locale !== page.locale).map((locale) => meta("og:locale:alternate", OG_LOCALE[locale])),
      meta("twitter:card", "summary_large_image"),
    );
  } else {
    tags.push(meta("robots", "noindex"));
  }
  if (extra) tags.push(extra);
  for (const marker of ["<html>", "<!--page-head-->"]) if (!template.includes(marker)) throw new Error(`index.html has no ${marker}`);
  // The note at the top of index.html is for whoever edits it.
  return template.replace(/<!-- .*? -->\n/, "").replace("<html>", `<html lang="${page.locale}" data-page="${page.key}">`).replace("<!--page-head-->", () => tags.join("\n    "));
}
