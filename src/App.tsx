import { Button, Container, CopyButton, Footer, Link, MotionProvider, Navbar, ThemeProvider, animationClass, cx, effectClass, useTheme } from "@lily-ui/react";
import { Fragment, type ReactNode } from "react";
import { PAGES } from "../scripts/pages.mjs";
import { Axe } from "./Axe";
import { CONTENT, LINKS, type Content, type Locale } from "./content";
import example from "./data/example.json";
import { Example } from "./Example";
import { NotFound } from "./NotFound";
import { Results } from "./Results";
import { How, Start, Tools, withOptions } from "./Pages";
import { Rings } from "./Rings";

function ThemeToggle({ labels }: { labels: Content["nav"]["theme"] }) {
  const { resolvedTheme, toggle } = useTheme();
  const dark = resolvedTheme === "dark";
  return (
    <Button variant="ghost" status="neutral" size="sm" className="theme-toggle" onClick={toggle} aria-label={dark ? labels.toLight : labels.toDark}>
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
        {dark ? (
          <path fill="currentColor" d="M12 4a1 1 0 0 1 1 1v1a1 1 0 1 1-2 0V5a1 1 0 0 1 1-1Zm0 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10Zm7-6a1 1 0 1 1 0 2h-1a1 1 0 1 1 0-2h1ZM6 12a1 1 0 0 1-1 1H4a1 1 0 1 1 0-2h1a1 1 0 0 1 1 1Zm6 5a1 1 0 0 1 1 1v1a1 1 0 1 1-2 0v-1a1 1 0 0 1 1-1Z" />
        ) : (
          <path fill="currentColor" d="M20.4 14.2A8.5 8.5 0 0 1 9.8 3.6a.75.75 0 0 0-1-.9A9.5 9.5 0 1 0 21.3 15.2a.75.75 0 0 0-.9-1Z" />
        )}
      </svg>
    </Button>
  );
}

/** Keeps a term on one line, wherever it occurs, so that a hyphenated name is not broken at its hyphen. */
export function keepTogether(text: string, term: string) {
  const parts = text.split(term);
  if (parts.length === 1) return text;
  return (
    <>
      {parts.map((part, index) => (
        <Fragment key={index}>
          {index > 0 ? <span className="nowrap">{term}</span> : null}
          {part}
        </Fragment>
      ))}
    </>
  );
}

/** Where a page sits: how to reach the top of the site, this language's home and the same page in the other language. */
export interface Place {
  /** Path from this page to the top of the site, where the shared files are. */
  root: string;
  /** Path from this page to the home page in its own language. */
  home: string;
  /** Path from this page to the same page in the other language. */
  other: string;
}

export function placeOf(locale: Locale, slug: string | null): Place {
  const up = slug ? "../" : "./";
  const root = locale === "ja" ? (slug ? "../../" : "../") : up;
  return { root, home: up, other: locale === "ja" ? `${root}${slug ? `${slug}/` : ""}` : `${up}ja/${slug ? `${slug}/` : ""}` };
}

/** The page a visitor is on: one of the pages listed in scripts/pages.mjs. */
export type Current = (typeof PAGES)[number]["key"];
/** The pages that have an entry in the header menu. The others are reached from the home page. */
type InMenu = "how" | "tools" | "example" | "results" | "start";

/** The header, the footer and the skip link that every page shares. */
export function Layout({ t, place, current, children }: { t: Content; place: Place; current: Current; children: ReactNode }) {
  const item = (slug: InMenu, label: string) => (
    <a href={`${place.home}${slug}/`} aria-current={current === slug ? "page" : undefined}>
      {label}
    </a>
  );
  return (
    <>
      <a className="skip-link" href="#main">
        {t.nav.skip}
      </a>
      <header className="site-header">
        <Container width="xl">
          <Navbar
            label={t.nav.label}
            toggleLabel={t.nav.menu}
            brandHref={place.home}
            brand={
              <span className="brand">
                <img className="brand__logo brand__logo--light" src={`${place.root}kikori-logo-light.svg`} alt="kikori" width="118" height="34" fetchPriority="high" />
                <img className="brand__logo brand__logo--dark" src={`${place.root}kikori-logo-dark.svg`} alt="kikori" width="118" height="34" fetchPriority="high" />
              </span>
            }
          >
            {item("how", t.nav.how)}
            {item("tools", t.nav.checks)}
            {item("example", t.nav.example)}
            {item("results", t.nav.results)}
            {item("start", t.nav.start)}
            <a href={LINKS.repo}>{t.nav.github}</a>
            <a href={place.other} lang={t.otherLocale.lang} hrefLang={t.otherLocale.lang}>
              {t.otherLocale.label}
            </a>
            <ThemeToggle labels={t.nav.theme} />
          </Navbar>
        </Container>
      </header>

      {children}

      <Footer bordered className="site-footer">
        <Container width="xl" className="site-footer__inner">
          <p>
            {t.footer.license} {t.footer.disclaimer}
          </p>
          <ul>
            <li>
              <a className={effectClass("lift")} href={LINKS.repo}>
                {t.footer.github}
              </a>
            </li>
            <li>
              <a className={effectClass("lift")} href={LINKS.npm}>
                {t.footer.npm}
              </a>
            </li>
            <li>
              <a className={effectClass("lift")} href={LINKS.issues}>
                {t.footer.issues}
              </a>
            </li>
          </ul>
        </Container>
      </Footer>
    </>
  );
}

function Home({ t }: { t: Content }) {
  const place = placeOf(t.locale, null);
  const ringOf = (key: "axe" | "judged" | "experimental") => t.rings.items.find((item) => item.key === key)!;
  const finding = example[t.locale].finding;
  const failed = example[t.locale].counts.before.fail;
  return (
    <Layout t={t} place={place} current="home">
      <main id="main">
        <section className="hero" aria-labelledby="hero-title">
          <Container width="xl" className="hero__grid">
            <div className={cx("hero__copy", animationClass("fade-in-up"))}>
              <h1 id="hero-title">{t.hero.title}</h1>
              <p className="hero__lead">{t.hero.lead}</p>
              <div className="install">
                <code className="install__code">
                  {t.hero.install.split(" ").map((word, index) => (
                    <Fragment key={index}>
                      {index > 0 ? " " : null}
                      <span>{word}</span>
                    </Fragment>
                  ))}
                </code>
                <CopyButton value={t.hero.install} copyLabel={t.hero.copy} copiedLabel={t.hero.copied} size="sm" className="install__copy" />
              </div>
              <p className="hero__more">
                <span className="hero__link">
                  <a href="start/">{t.hero.start}</a>
                </span>
                <Link href={LINKS.readme(t.locale)}>{t.hero.docs}</Link>
              </p>
            </div>
            <figure className="hero__figure">
              <Rings items={t.rings.items} summary={t.rings.summary} />
              <figcaption className="glance">
                <span className="glance__item glance__item--axe">
                  <span className="glance__label">{t.rings.glance.from}</span>
                  <span className="glance__value">{ringOf("axe").value.toFixed(1)}%</span>
                </span>
                <span className="glance__item glance__item--judged">
                  <span className="glance__label">{t.rings.glance.to}</span>
                  <span className="glance__value">{ringOf("judged").value.toFixed(1)}%</span>
                </span>
                <span className="glance__item glance__item--top">
                  <span className="glance__label">{t.rings.glance.top}</span>
                  <span className="glance__value">{ringOf("experimental").value.toFixed(1)}%</span>
                </span>
                <span className="glance__caption">{t.rings.glance.caption}</span>
                <a className="glance__link" href="results/">
                  {t.rings.glance.link}
                </a>
              </figcaption>
            </figure>
          </Container>
        </section>

        <section className="band band--bark band--can" aria-labelledby="can-title">
          <Container width="xl">
            <h2 id="can-title">{t.can.heading}</h2>
            <ul className="can">
              {t.can.items.map((item) => (
                <li key={item.key} className="can__item">
                  <h3>{keepTogether(item.title, "axe-core")}</h3>
                  <p className="can__body">{withOptions(item.body)}</p>
                  {/* Something concrete for each: a browser window, the output of an audit, the papers handed over. */}
                  <div className={`vig vig--${item.key}`}>
                    <p className="vig__caption" id={`can-${item.key}`}>
                      {item.key === "operate" ? (
                        <span className="vig__dots" aria-hidden="true">
                          <span />
                          <span />
                          <span />
                        </span>
                      ) : null}
                      {item.key === "record" ? <span className="vig__tab" aria-hidden="true" /> : null}
                      {item.sample.caption}
                    </p>
                    {item.sample.rows ? (
                      <ul aria-labelledby={`can-${item.key}`}>
                        {item.sample.rows.map((row) => (
                          <li key={row.label}>
                            <span className={row.note ? "can__label" : undefined}>{row.label}</span>
                            {row.note ? <span className="can__note">{row.note}</span> : null}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      // A finding as kikori returned it for the example page: the criterion, the element, the reason.
                      <>
                        <p className="vig__criterion">
                          <span className="can__label">
                            {finding.sc.id} {finding.sc.name}
                          </span>
                          <code className="vig__verdict">{finding.severity}</code>
                        </p>
                        <p className="vig__where">
                          <code>{finding.selector}</code>
                        </p>
                        <p className="vig__why">{finding.message}</p>
                        <p className="vig__total">{item.sample.total?.(failed)}</p>
                      </>
                    )}
                    {item.sample.reply ? (
                      <div className="vig__reply">
                        <p className="vig__caption">{item.sample.reply.caption}</p>
                        <p className="vig__answer">{item.sample.reply.label}</p>
                        <p className="vig__rule">{item.sample.reply.note}</p>
                      </div>
                    ) : null}
                  </div>
                  <p className="can__more">
                    {item.more.page === "evidence" ? <Link href={LINKS.evidence(t.locale)}>{item.more.label}</Link> : <a href={`${item.more.page}/`}>{item.more.label}</a>}
                  </p>
                </li>
              ))}
            </ul>
          </Container>
        </section>

        <section className="band band--sap" aria-labelledby="index-title">
          <Container width="xl">
            <h2 id="index-title">{t.pages.index.heading}</h2>
            <ul className="index">
              {t.pages.index.items.map((item) => (
                <li key={item.key}>
                  <h3>
                    <a href={`${item.key}/`}>{item.title}</a>
                  </h3>
                  <p>{item.body}</p>
                </li>
              ))}
            </ul>
          </Container>
        </section>
      </main>
    </Layout>
  );
}

export type PageKind = Current | "not-found";

export function App({ locale, page = "home" }: { locale: Locale; page?: PageKind }) {
  const t = CONTENT[locale];
  // One component for each page in scripts/pages.mjs: a page without one does not compile.
  const pages: Record<Current, (props: { t: Content }) => ReactNode> = { home: Home, how: How, tools: Tools, example: Example, results: Results, start: Start, axe: Axe };
  const Page = page === "not-found" ? null : pages[page];
  const body = Page ? <Page t={t} /> : <NotFound t={t} toggle={<ThemeToggle labels={t.nav.theme} />} />;
  return (
    <ThemeProvider defaultMode="system">
      <MotionProvider>{body}</MotionProvider>
    </ThemeProvider>
  );
}
