// The one list of the site's pages. Everything that has to know which pages exist reads it: the page
// switch (src/routes.ts), the head of each page (scripts/head.mjs), the development server
// (vite.config.ts), the prerender and llms.txt (scripts/prerender.mjs), the sitemap (scripts/sitemap.mjs),
// the font subsets (scripts/subset-fonts.mjs) and the checks (scripts/check-pages.mjs, scripts/check-locales.mjs).
//
// This file is also bundled into the page, so it must not import anything from Node.js.

/** Where the site is published. Canonical addresses, alternates and the sitemap start here. */
export const SITE = "https://kikori.dev/";

/** The languages every page exists in. The first one is the default (x-default) and sits at the top of the site. */
export const LOCALES = /** @type {const} */ (["en", "ja"]);

/** Files that every page renders: the header, the footer and the parts the pages share. */
export const SHARED_SOURCES = ["src/Layout.tsx", "src/components/Flag.tsx"];

/** The text that every page shows, as files in src/locales/<language>/. */
export const SHARED_TEXT = /** @type {const} */ (["common"]);

/**
 * One entry per page. `key` names the page in the code and is its directory (the home page has none).
 * `text` names the files in src/locales/<language>/ that the page shows besides SHARED_TEXT: the browser loads
 * only these. `sources` are the other files that make up what a visitor reads: its component, the parts it
 * renders and the data files it shows. The sitemap takes the page's lastmod from the last commit of all of them.
 */
export const PAGES = /** @type {const} */ ([
  { key: "home", text: ["home", "demo", "rings", "pile"], sources: ["src/pages/Home.tsx", "src/components/Demo.tsx", "src/components/Install.tsx", "src/components/Rings.tsx", "src/components/Woodpile.tsx", "src/links.ts", "src/data/act.json", "src/data/statuses.json"] },
  { key: "tools", text: ["tools"], sources: ["src/pages/Tools.tsx"] },
  { key: "example", text: ["example", "pile"], sources: ["src/pages/Example.tsx", "src/components/Woodpile.tsx", "src/data/example.json", "src/data/statuses.json"] },
  { key: "results", text: ["results", "rings"], sources: ["src/pages/Results.tsx", "src/components/FullScore.tsx", "src/components/Bars.tsx", "src/components/Rings.tsx", "src/data/act.json", "src/data/act-guidelines.json", "src/data/models.json", "src/data/operated.json", "src/data/sites.json", "src/data/tokens.json"] },
  { key: "details", text: ["details"], sources: ["src/pages/Details.tsx", "src/components/FullScore.tsx", "src/data/act.json", "src/data/act-rules.json", "src/data/models.json", "src/data/operated.json", "src/data/operated-cases.json", "src/data/sites.json", "src/data/tokens.json"] },
  { key: "start", text: ["start"], sources: ["src/pages/Start.tsx", "src/components/Install.tsx", "src/links.ts"] },
]);

/** The not-found page, in each language. It is prerendered, but has no address of its own and is not listed anywhere. */
export const NOT_FOUND = /** @type {const} */ ({ key: "not-found", text: ["not-found"], sources: ["src/pages/NotFound.tsx"] });

/** @typedef {(typeof PAGES)[number]["key"]} PageKey */
/** @typedef {PageKey | "not-found"} PageKind */
/** @typedef {(typeof LOCALES)[number]} Locale */

/**
 * The directory of a page, from the top of the site: "" for the English home page, "ja/tools/" for a Japanese page.
 * @param {string} locale
 * @param {string} key
 */
export function directoryOf(locale, key) {
  return `${locale === LOCALES[0] ? "" : `${locale}/`}${key === "home" ? "" : `${key}/`}`;
}

/** The names of the text files a page needs. @param {string} key */
export function textOf(key) {
  const page = key === NOT_FOUND.key ? NOT_FOUND : PAGES.find((each) => each.key === key);
  if (!page) throw new Error(`scripts/pages.mjs has no page ${key}`);
  return [...SHARED_TEXT, ...page.text];
}

/** @param {string} locale @param {string} name */
const localeFile = (locale, name) => `src/locales/${locale}/${name}.json`;

/**
 * Every page in every language, with the addresses that its HTML head and the sitemap must carry.
 * @returns {{ locale: Locale, key: PageKey, file: string, address: string, markdown: string, alternates: Record<string, string>, sources: string[] }[]}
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
        file: `${directory}index.html`,
        address: `${SITE}${directory}`,
        markdown: `${SITE}${directory}index.md`,
        alternates,
        sources: [...SHARED_SOURCES, ...page.sources, ...textOf(page.key).map((name) => localeFile(locale, name))],
      };
    }),
  );
}

/**
 * The not-found page of each language.
 * @returns {{ locale: Locale, key: "not-found", file: string }[]}
 */
export function notFoundEntries() {
  return LOCALES.map((locale) => ({ locale, key: NOT_FOUND.key, file: `${directoryOf(locale, "home")}404.html` }));
}

/** Every file that holds text shown on the site or in the shared images. The font subsets take their characters from these. */
export function textSources() {
  const pages = [...PAGES, NOT_FOUND];
  return [
    ...new Set([
      ...SHARED_SOURCES,
      ...pages.flatMap((page) => [...page.sources, ...LOCALES.flatMap((locale) => textOf(page.key).map((name) => localeFile(locale, name)))]),
      "scripts/og-image.mjs",
    ]),
  ];
}
