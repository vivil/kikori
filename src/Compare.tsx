import type { Content, Ring } from "./content";

/**
 * The comparison as four logs laid side by side, the shortest first. The solid part of a log is the
 * share of expected failures reported as failures, and the pale part that continues it the share only
 * flagged for review. A notch on kikori's logs marks where axe-core alone ends.
 * The logs are decoration: every number they show is in the text of the same row.
 */
const ORDER: Ring["key"][] = ["axe", "automatic", "judged", "experimental"];

export function Compare({ t }: { t: Content }) {
  const byKey = Object.fromEntries(t.rings.items.map((item) => [item.key, item])) as Record<Ring["key"], Ring>;
  const axe = byKey.axe.value;
  return (
    <ol className="logs" style={{ ["--axe" as string]: `${axe}%` }}>
      {ORDER.map((key) => {
        const item = byKey[key];
        return (
          <li key={key} className={`log log--${key}`}>
            <span className="log__label">{item.label}</span>
            <span className="log__value">{item.value.toFixed(1)}%</span>
            <span className="log__bar" aria-hidden="true">
              <span className="log__part log__part--soft" style={{ inlineSize: `${item.value}%` }} />
              <span className="log__part log__part--solid" style={{ inlineSize: `${item.reported}%` }} />
            </span>
            <span className="log__split">{t.rings.split(item)}</span>
            {key === "axe" ? null : <span className="log__gain">{t.rings.gain((((item.count - byKey.axe.count) / t.rings.expected) * 100).toFixed(1))}</span>}
          </li>
        );
      })}
    </ol>
  );
}
