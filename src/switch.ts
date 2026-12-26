import type { i18n } from "i18next";
import { textOf, type PageKind } from "../scripts/pages.mjs";
import type { Locale, Text } from "./i18n";

export type Switch = (href: string) => Promise<void>;

/** What scripts/head.mjs writes for one language, and the structured data. */
const HEAD = 'title, meta[name="description"], meta[property^="og:"], link[rel="canonical"], link[rel="alternate"], script[type="application/ld+json"]';

const otherOf = (locale: Locale): Locale => (locale === "ja" ? "en" : "ja");

/** Puts the head of the same page in the other language in place of this one. The built page is the only source of it. */
async function headOf(address: string) {
  const response = await fetch(address);
  if (!response.ok) throw new Error(`${address}: ${response.status}`);
  const next = new DOMParser().parseFromString(await response.text(), "text/html");
  const parts = [...next.querySelectorAll(HEAD)];
  if (!parts.length) throw new Error(`${address} has no head to use`);
  return () => {
    for (const old of document.querySelectorAll(HEAD)) old.remove();
    document.head.append(...parts.map((part) => document.importNode(part, true)));
  };
}

/**
 * Changes the language of the page without loading it again: the text, the address, the title and the rest of the
 * head. What the visitor opened or chose stays as it is. Going back in the browser returns to the former language.
 * If anything cannot be fetched, the browser opens the other page in the usual way.
 */
export function languageSwitch(i18n: i18n, page: PageKind, load: (locale: Locale) => Promise<Text>): Switch {
  const start = i18n.language as Locale;
  /** The address of this page in each language that has been shown. */
  const paths: Partial<Record<Locale, string>> = { [start]: location.pathname };
  let latest = 0;

  const show = async (locale: Locale, address: string, push: boolean) => {
    const turn = ++latest;
    try {
      const [text, applyHead] = await Promise.all([load(locale), headOf(address)]);
      if (turn !== latest) return;
      for (const name of textOf(page)) if (!i18n.hasResourceBundle(locale, name)) i18n.addResourceBundle(locale, name, text[name]);
      // The address first: the links of the page are relative to it.
      if (push) history.pushState(null, "", address + location.hash);
      applyHead();
      document.documentElement.lang = locale;
      await i18n.changeLanguage(locale);
    } catch {
      if (turn === latest) location.assign(address);
    }
  };

  addEventListener("popstate", () => {
    const locale = (Object.keys(paths) as Locale[]).find((each) => paths[each] === location.pathname);
    // Also when a switch is under way: it must not finish after the visitor has gone back.
    if (locale) void show(locale, location.pathname, false);
  });

  return (href) => {
    const locale = otherOf(i18n.language as Locale);
    const address = new URL(href, location.href).pathname;
    paths[locale] = address;
    return show(locale, address, true);
  };
}
