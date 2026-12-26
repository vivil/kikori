import { LocaleProvider, ThemeProvider } from "@lily-ui/react";
import type { i18n } from "i18next";
import { createContext, useContext, useSyncExternalStore, type ComponentType } from "react";
import { I18nextProvider, useTranslation } from "react-i18next";
import type { PageKind } from "../scripts/pages.mjs";
import type { Locale } from "./i18n";
import type { Switch } from "./switch";

const TextOnly = createContext(false);
/** True while the Markdown version is made. Parts that need a pointer or a key then give everything they can show as text. */
export const useTextOnly = () => useContext(TextOnly);

const Current = createContext<PageKind>("home");
/** The page being shown. */
export const useCurrent = () => useContext(Current);

const Switching = createContext<Switch | undefined>(undefined);
/** Shows the page in the other language without loading it again. Missing while the pages are built. */
export const useSwitch = () => useContext(Switching);

export function useLocale(): Locale {
  return useTranslation().i18n.language as Locale;
}

/**
 * Paths from the page being shown. They are relative, so that the site works at any address, except on the not-found
 * page: it is served at whatever address was asked for, so its paths start at the top of the site.
 */
export function usePaths() {
  const locale = useLocale();
  const current = useCurrent();
  const lost = current === "not-found";
  const deep = current !== "home" && !lost;
  const home = lost ? (locale === "ja" ? "/ja/" : "/") : deep ? "../" : "./";
  const root = lost ? "/" : locale === "en" ? home : deep ? "../../" : "../";
  const here = deep ? `${current}/` : "";
  return {
    /** The top of the site, where the shared files are. */
    root,
    /** The home page in this language. */
    home,
    /** Another page in this language. */
    to: (page: Exclude<PageKind, "home" | "not-found">) => `${home}${page}/`,
    /** The same page in the other language. */
    other: locale === "ja" ? `${root}${here}` : `${root}ja/${here}`,
  };
}

export function App({ i18n, page, Page, textOnly = false, switchTo }: { i18n: i18n; page: PageKind; Page: ComponentType; textOnly?: boolean; switchTo?: Switch }) {
  const language = useSyncExternalStore(
    (changed) => {
      i18n.on("languageChanged", changed);
      return () => i18n.off("languageChanged", changed);
    },
    () => i18n.language,
    () => i18n.language,
  );
  return (
    <I18nextProvider i18n={i18n}>
      <LocaleProvider locale={language as Locale}>
        <ThemeProvider defaultMode="system">
          <TextOnly value={textOnly}>
            <Switching value={switchTo}>
              <Current value={page}>
                <Page />
              </Current>
            </Switching>
          </TextOnly>
        </ThemeProvider>
      </LocaleProvider>
    </I18nextProvider>
  );
}
