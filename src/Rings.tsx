import type { Ring } from "./content";

/**
 * The comparison drawn as the face of a tree stump, seen from above.
 * Each growth ring is an arc. Its solid part is the share of expected failures reported as failures, and the
 * pale part that continues it is the share only flagged for review.
 * The picture is one image for assistive technology; the same numbers follow it as text.
 */
const RADII: Record<Ring["key"], number> = { experimental: 162, judged: 123, automatic: 84, axe: 45 };
const ORDER: Ring["key"][] = ["axe", "automatic", "judged", "experimental"];

export function Rings({ items, summary }: { items: Ring[]; summary: string }) {
  const byKey = Object.fromEntries(items.map((item) => [item.key, item])) as Record<Ring["key"], Ring>;
  return (
    <svg className="rings" viewBox="0 0 400 400" role="img" aria-label={summary}>
      {/* Bark, then the pale face of the cut wood. */}
      <circle cx="200" cy="200" r="194" className="rings__bark" />
      <circle cx="200" cy="200" r="183" className="rings__face" />
      {ORDER.map((key, index) => (
        <g key={key}>
          <circle cx="200" cy="200" r={RADII[key]} className="rings__track" />
          {/* Pale: reported or flagged for review. Solid, on top of it: reported as failures. */}
          {([["soft", byKey[key].value], ["solid", byKey[key].reported]] as const).map(([part, share]) => (
            <circle
              key={part}
              cx="200"
              cy="200"
              r={RADII[key]}
              pathLength={100}
              className={`rings__arc rings__arc--${key} rings__arc--${part}`}
              style={{ strokeDasharray: `${share} 100`, ["--v" as string]: share, ["--order" as string]: index }}
              transform="rotate(-90 200 200)"
            />
          ))}
        </g>
      ))}
      <circle cx="200" cy="200" r="9" className="rings__pith" />
      {/* The axe cut, as in the logo: a wedge driven in from the bark. */}
      <path d="M304 38 L333 62 L236 174 Z" className="rings__cut" />
    </svg>
  );
}
