import { Button, Container, Link, Navbar } from "@lily-ui/react";
import type { ReactNode } from "react";
import { LINKS, type Content } from "./content";

/**
 * "404" with the stump of the logo as its zero. On load an axe swings in and sticks in the stump,
 * and a few chips fly off. It plays once; with reduced motion the axe is simply already there.
 */
function Stump404({ label }: { label: string }) {
  return (
    <svg className="lost" viewBox="0 0 640 330" role="img" aria-label={label}>
      <text className="lost__digit" x="112" y="262" textAnchor="middle">
        4
      </text>
      <text className="lost__digit" x="528" y="262" textAnchor="middle">
        4
      </text>
      <g className="lost__stump">
        <circle cx="320" cy="190" r="104" className="rings__bark" />
        <circle cx="320" cy="190" r="95" className="rings__face" />
        <circle cx="320" cy="190" r="72" className="lost__ring" />
        <circle cx="322" cy="192" r="48" className="lost__ring" />
        <circle cx="324" cy="193" r="24" className="lost__ring" />
        <circle cx="324" cy="193" r="6" className="rings__pith" />
      </g>
      <g className="lost__chips" aria-hidden="true">
        <rect x="372" y="112" width="14" height="6" rx="2" className="lost__chip lost__chip--a" />
        <rect x="364" y="104" width="10" height="5" rx="2" className="lost__chip lost__chip--b" />
        <rect x="380" y="122" width="9" height="5" rx="2" className="lost__chip lost__chip--c" />
      </g>
      <g className="lost__axe">
        <path d="M374 122 L478 38" className="lost__handle" />
        <path d="M344 112 Q352 92 380 84 L402 112 Q384 126 362 134 Z" className="lost__head" />
      </g>
    </svg>
  );
}

export function NotFound({ t, toggle }: { t: Content; toggle: ReactNode }) {
  const home = t.locale === "ja" ? "/ja/" : "/";
  const other = t.locale === "ja" ? "/" : "/ja/";
  return (
    <>
      <a className="skip-link" href="#main">
        {t.nav.skip}
      </a>
      <header className="site-header">
        <Container width="xl">
          <Navbar
            label={t.nav.label}
            brandHref={home}
            brand={
              <span className="brand">
                <img className="brand__logo brand__logo--light" src="/kikori-logo-light.svg" alt="kikori" width="118" height="34" />
                <img className="brand__logo brand__logo--dark" src="/kikori-logo-dark.svg" alt="kikori" width="118" height="34" />
              </span>
            }
          >
            <a href={LINKS.repo}>{t.nav.github}</a>
            <a href={other} lang={t.otherLocale.lang} hrefLang={t.otherLocale.lang}>
              {t.otherLocale.label}
            </a>
            {toggle}
          </Navbar>
        </Container>
      </header>
      <main id="main" className="lost-page">
        <Container width="xl" className="lost-page__inner">
          <Stump404 label={t.notFound.picture} />
          <h1>{t.notFound.title}</h1>
          <p className="lost-page__lead">{t.notFound.body}</p>
          <p className="lost-page__actions">
            <Button as="a" href={home} status="primary" size="lg">
              {t.notFound.home}
            </Button>
            <Link href={LINKS.readme(t.locale)}>{t.hero.docs}</Link>
          </p>
        </Container>
      </main>
    </>
  );
}
