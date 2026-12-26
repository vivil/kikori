import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocale, useTextOnly } from "../App";
import act from "../data/act.json";

/** The rings from the pith outwards, with their radius. Each is a column of the ACT results. */
const RINGS = [
  { key: "axe", radius: 45 },
  { key: "kikori", radius: 84 },
  { key: "withJudgment", radius: 123 },
  { key: "experimentalWithJudgment", radius: 162 },
] as const;
const LAST = RINGS.length - 1;

/** Tells when the figure has come into view, once. */
function useSeen() {
  const ref = useRef<SVGSVGElement>(null);
  /** null until the browser has looked: without JavaScript the rings are simply drawn. */
  const [seen, setSeen] = useState<boolean | null>(null);
  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        // A third of the figure, or half the window where the figure is larger than it, as when zoomed in.
        const enough = entry.isIntersecting && (entry.intersectionRatio >= 0.35 || entry.intersectionRect.height >= (entry.rootBounds?.height ?? 0) / 2);
        setSeen(enough);
        if (enough) observer.disconnect();
      },
      { threshold: [0, 0.1, 0.2, 0.35] },
    );
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return [ref, seen] as const;
}

/**
 * The comparison drawn as the face of a tree stump, seen from above. Each growth ring is an arc. Its solid part is the
 * share of expected failures reported as failures, and the pale part that continues it is the share only flagged for
 * review. The rings grow when the figure comes into view, and then an axe drives a wedge into the bark, as in the logo.
 * The picture is one image for assistive technology; the numbers are in the text beside it.
 */
export function Rings({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation("rings");
  const locale = useLocale();
  const [figure, seen] = useSeen();
  const [chosen, setChosen] = useState(LAST);
  /** Counts the times the rings have grown. A new number draws them again from nothing. */
  const [round, setRound] = useState(0);
  /** Whether the whole stump grows, ring after ring, or only the ones up to the chosen ring, at once. */
  const [whole, setWhole] = useState(true);

  const percent = (key: (typeof RINGS)[number]["key"]) => `${act.columns[key].surfaced.toFixed(1)}%`;
  const countOf = (key: (typeof RINGS)[number]["key"]) => t("count", { found: act.columns[key].found + act.columns[key].flagged });
  const name = (key: (typeof RINGS)[number]["key"]) => t(`items.${key}`);

  if (useTextOnly()) {
    return (
      <>
        {children}
        <ul>
          {RINGS.map(({ key }) => (
            <li key={key}>
              {name(key)}: {percent(key)} ({countOf(key)})
            </li>
          ))}
        </ul>
        <p>{t("note")}</p>
      </>
    );
  }

  const list = new Intl.ListFormat(locale, { style: "long", type: "unit" }).format(RINGS.map(({ key }) => `${name(key)} ${percent(key)}`));
  const current = RINGS[chosen]!.key;
  return (
    <>
      <svg ref={figure} className={seen === false ? "rings rings--waiting" : "rings"} viewBox="0 0 400 400" role="img" aria-label={t("picture", { list })}>
        <circle cx="200" cy="200" r="194" className="rings__bark" />
        <circle cx="200" cy="200" r="183" className="rings__face" />
        {RINGS.map(({ key, radius }, index) => {
          const { surfaced, recall } = act.columns[key];
          const arc = { cx: 200, cy: 200, r: radius, pathLength: 100, transform: "rotate(-90 200 200)" };
          return (
            <g key={key}>
              <circle cx="200" cy="200" r={radius} className="rings__track" />
              {index > chosen
                ? null
                : // Pale: reported or flagged for review. Solid, on top of it: reported as failures.
                  ([["soft", surfaced], ["solid", recall]] as const).map(([part, share]) => (
                    <circle
                      key={`${part}-${round}`}
                      {...arc}
                      className={`rings__arc rings__arc--${key} rings__arc--${part}`}
                      style={{ strokeDasharray: `${share} 100`, ["--v" as string]: share, ["--order" as string]: whole ? index : 0 }}
                    />
                  ))}
            </g>
          );
        })}
        <circle cx="200" cy="200" r="9" className="rings__pith" />
        <path key={round} d="M304 38 L333 62 L236 174 Z" className="rings__cut" />
      </svg>
      <div className="stack">
        {children}
        <p className="big" role="status">
          <strong className="big__number">{percent(current)}</strong> <span className="big__label">{`${name(current)}: ${countOf(current)}`}</span>
        </p>
        <div role="group" aria-label={t("group")} className="choices">
          {RINGS.map(({ key }, index) => (
            <button
              key={key}
              type="button"
              className="choice"
              aria-pressed={index === chosen}
              onClick={() => {
                setWhole(false);
                setChosen(index);
              }}
            >
              <span className={`choice__dot choice__dot--${key}`} aria-hidden="true" />
              {name(key)}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="text-button"
          onClick={() => {
            setWhole(true);
            setChosen(LAST);
            setRound(round + 1);
          }}
        >
          {t("replay")}
        </button>
        <p className="small">{t("note")}</p>
      </div>
    </>
  );
}
