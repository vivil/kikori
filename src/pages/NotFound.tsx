import { useTranslation } from "react-i18next";
import { useLocale, usePaths } from "../App";
import { Layout } from "../Layout";
import { LINKS } from "../links";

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
        <circle cx="320" cy="190" r="104" className="lost__bark" />
        <circle cx="320" cy="190" r="95" className="lost__face" />
        <circle cx="320" cy="190" r="72" className="lost__ring" />
        <circle cx="322" cy="192" r="48" className="lost__ring" />
        <circle cx="324" cy="193" r="24" className="lost__ring" />
        <circle cx="324" cy="193" r="6" className="lost__pith" />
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

export default function NotFound() {
  const { t } = useTranslation("not-found");
  const paths = usePaths();
  return (
    <Layout>
      <section className="lost-page">
        <Stump404 label={t("picture")} />
        <h1>{t("title")}</h1>
        <p>{t("body")}</p>
        <p className="lost-page__actions">
          <a className="button" href={paths.home}>
            {t("home")}
          </a>
          <a href={LINKS.readme(useLocale())}>GitHub</a>
        </p>
      </section>
    </Layout>
  );
}
