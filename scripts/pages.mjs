// The one list of the site's pages. Everything that has to know which pages exist reads it:
// the Vite inputs (vite.config.ts), the page switch (src/App.tsx, src/main.tsx), the prerender and
// llms.txt (scripts/prerender.mjs), the sitemap (scripts/sitemap.mjs), the font subsets
// (scripts/subset-fonts.mjs) and the build check (scripts/check-pages.mjs).
//
// This file is also bundled into the page, so it must not import anything from Node.js.

/** Where the site is published. Canonical addresses, alternates and the sitemap start here. */
export const SITE = "https://kikori.dev/";

/** The languages every page exists in. The first one is the default (x-default) and sits at the top of the site. */
export const LOCALES = /** @type {const} */ (["en", "ja"]);

/** Files that every page renders: the layout with the header and the footer, and the text of all pages. */
export const SHARED_SOURCES = ["src/App.tsx", "src/content.ts"];

/**
 * One entry per page. `key` names the page in the code and is its directory (the home page has none).
 * `sources` are the files that make up what a visitor reads on that page, besides its HTML shell and
 * SHARED_SOURCES: the components it renders and the data files it shows. The sitemap takes the page's
 * lastmod from their last commit, and the font subsets take their characters from them.
 */
export const PAGES = /** @type {const} */ ([
  { key: "home", sources: ["src/Rings.tsx", "src/data/act.json", "src/data/example.json"] },
  { key: "how", sources: ["src/Pages.tsx"] },
  { key: "tools", sources: ["src/Pages.tsx"] },
  { key: "example", sources: ["src/Example.tsx", "src/data/example.json"] },
  { key: "results", sources: ["src/Results.tsx", "src/data/act.json", "src/data/operated.json", "src/data/sites.json", "src/data/tokens.json"] },
  { key: "start", sources: ["src/Pages.tsx"] },
  { key: "axe", sources: ["src/Axe.tsx", "src/Compare.tsx", "src/data/act.json"] },
  { key: "evidence", sources: ["src/Evidence.tsx"] },
]);

/** The not-found pages. They are built and prerendered, but have no address of their own and are not listed anywhere. */
export const NOT_FOUND = /** @type {const} */ ([
  { locale: "en", shell: "404.html" },
  { locale: "ja", shell: "ja/404.html" },
]);

/** Files with text that only the not-found pages and the shared images show. The font subsets need their characters too. */
export const OTHER_TEXT_SOURCES = ["src/NotFound.tsx", "scripts/og-image.mjs"];

/**
 * The directory of a page, from the top of the site: "" for the English home page, "ja/how/" for a Japanese page.
 * @param {string} locale
 * @param {string} key
 */
export function directoryOf(locale, key) {
  return `${locale === LOCALES[0] ? "" : `${locale}/`}${key === "home" ? "" : `${key}/`}`;
}

/**
 * Every page in every language, with the addresses that its HTML head and the sitemap must carry.
 * @returns {{ locale: "en" | "ja", key: (typeof PAGES)[number]["key"], shell: string, address: string, markdown: string, alternates: Record<string, string>, sources: string[] }[]}
 */
export function entries() {
  return PAGES.flatMap((page) =>
    LOCALES.map((locale) => {
      const directory = directoryOf(locale, page.key);
      const alternates = Object.fromEntries(LOCALES.map((each) => [each, `${SITE}${directoryOf(each, page.key)}`]));
      alternates["x-default"] = `${SITE}${directoryOf(LOCALES[0], page.key)}`;
      return {
        locale,
        key: page.key,
        shell: `${directory}index.html`,
        address: `${SITE}${directory}`,
        markdown: `${SITE}${directory}index.md`,
        alternates,
        sources: [`${directory}index.html`, ...SHARED_SOURCES, ...page.sources],
      };
    }),
  );
}

/** Every HTML file the build starts from: the pages and the not-found pages. */
export function shells() {
  return [...entries().map((each) => each.shell), ...NOT_FOUND.map((each) => each.shell)];
}

/** Every file that holds text shown on the site. */
export function textSources() {
  return [...new Set([...entries().flatMap((each) => each.sources), ...NOT_FOUND.map((each) => each.shell), ...OTHER_TEXT_SOURCES])];
}
