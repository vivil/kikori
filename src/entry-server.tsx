import { ThemeScript } from "@lily-ui/react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { textOf, type PageKind } from "../scripts/pages.mjs";
import { App } from "./App";
import { createI18n, type Locale } from "./i18n";
import { ROUTES } from "./routes";

const FILES = import.meta.glob<object>("./locales/*/*.json", { import: "default", eager: true });
const textFor = (locale: Locale, page: PageKind) => Object.fromEntries(textOf(page).map((name) => [name, FILES[`./locales/${locale}/${name}.json`]!]));

/**
 * Renders a page at build time: its HTML, so that it can be read without JavaScript, and the HTML its Markdown version
 * is made from. A missing text or number stops the build.
 */
export async function render(locale: Locale, page: PageKind): Promise<{ html: string; text: string }> {
  const { default: Page } = await ROUTES[page]();
  const i18n = createI18n(locale, textFor(locale, page), { strict: true });
  return {
    html: renderToString(<App i18n={i18n} page={page} Page={Page} />),
    text: renderToStaticMarkup(<App i18n={i18n} page={page} Page={Page} textOnly />),
  };
}

/** Sets the theme before the first paint, so that a page opened in the dark theme does not flash in the light one. */
export const themeScript = renderToStaticMarkup(<ThemeScript />);

export { LINKS } from "./links";
