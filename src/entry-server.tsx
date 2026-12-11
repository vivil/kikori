import { renderToString } from "react-dom/server";
import { App, type PageKind } from "./App";
import { CONTENT, LINKS, type Locale } from "./content";

/** Renders the page to HTML at build time, so that it can be read without JavaScript. */
export function render(locale: Locale, page: PageKind = "home"): string {
  return renderToString(<App locale={locale} page={page} />);
}

/** The short name of a page, as the home page's index calls it. The structured data uses it for the breadcrumbs. */
export function nameOf(locale: Locale, page: PageKind): string {
  if (page === "home") return "kikori";
  const item = CONTENT[locale].pages.index.items.find((each) => each.key === page);
  if (!item) throw new Error(`The index on the home page has no entry for ${page}`);
  return item.title;
}

export { LINKS };
