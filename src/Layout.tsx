import { useTheme } from "@lily-ui/react";
import { useState, type MouseEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useCurrent, useLocale, usePaths, useSwitch } from "./App";
import { Flag } from "./components/Flag";
import { FooterIcon } from "./components/FooterIcon";
import { LINKS } from "./links";

const MENU = ["tools", "example", "results", "start"] as const;

function ThemeToggle() {
  const { t } = useTranslation();
  const { resolvedTheme, toggle } = useTheme();
  const dark = resolvedTheme === "dark";
  return (
    <button type="button" className="theme-toggle" onClick={toggle} aria-label={dark ? t("theme.toLight") : t("theme.toDark")}>
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
        {dark ? (
          <path fill="currentColor" d="M12 4a1 1 0 0 1 1 1v1a1 1 0 1 1-2 0V5a1 1 0 0 1 1-1Zm0 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10Zm7-6a1 1 0 1 1 0 2h-1a1 1 0 1 1 0-2h1ZM6 12a1 1 0 0 1-1 1H4a1 1 0 1 1 0-2h1a1 1 0 0 1 1 1Zm6 5a1 1 0 0 1 1 1v1a1 1 0 1 1-2 0v-1a1 1 0 0 1 1-1Z" />
        ) : (
          <path fill="currentColor" d="M20.4 14.2A8.5 8.5 0 0 1 9.8 3.6a.75.75 0 0 0-1-.9A9.5 9.5 0 1 0 21.3 15.2a.75.75 0 0 0-.9-1Z" />
        )}
      </svg>
    </button>
  );
}

/** The same page in the other language, as its flag. It changes in place; without JavaScript, or in a new tab, it is a link like any other. */
function LanguageLink() {
  const { t } = useTranslation();
  const paths = usePaths();
  const locale = useLocale();
  const lost = useCurrent() === "not-found";
  const switchTo = useSwitch();
  const [switched, setSwitched] = useState(false);
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    // The not-found page has no address of its own, so there the link leads to the other home page.
    if (!switchTo || lost || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void switchTo(event.currentTarget.href).then(() => setSwitched(true));
  };
  return (
    <>
      <a className="language" href={paths.other} lang={t("language.lang")} hrefLang={t("language.lang")} aria-label={t("language.label")} title={t("language.label")} onClick={open}>
        <Flag of={locale === "ja" ? "en" : "ja"} />
      </a>
      <span className="visually-hidden" role="status">
        {switched ? t("language.switched") : ""}
      </span>
    </>
  );
}

/** The skip link, the header, the main content and the footer that every page shares. */
export function Layout({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const paths = usePaths();
  const current = useCurrent();
  return (
    <>
      <a className="skip-link" href="#main">
        {t("skip")}
      </a>
      <header className="site-header on-dark">
        <div className="wrap site-header__inner">
          <a className="brand" href={paths.home} aria-current={current === "home" ? "page" : undefined}>
            <img className="brand__logo" src={`${paths.root}kikori-logo-yellow.svg`} alt={t("nav.home")} width={118} height={34} />
          </a>
          <nav className="site-header__menu" aria-label={t("nav.label")}>
            <ul className="menu">
              {MENU.map((page) => (
                <li key={page}>
                  <a href={paths.to(page)} aria-current={current === page ? "page" : undefined}>
                    {t(`nav.${page}`)}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <div className="site-header__tools">
            <ThemeToggle />
            <LanguageLink />
          </div>
        </div>
      </header>
      <main id="main">{children}</main>
      <footer className="site-footer on-dark">
        <div className="wrap">
          <nav aria-label={t("footer.label")}>
            <ul className="menu">
              {(["github", "npm", "issues"] as const).map((key) => (
                <li key={key}>
                  <a href={{ github: LINKS.repo, npm: LINKS.npm, issues: LINKS.issues }[key]}>
                    <FooterIcon name={key} />
                    <span>{t(`footer.${key}`)}</span>
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <p>{t("footer.license")}</p>
        </div>
      </footer>
    </>
  );
}
