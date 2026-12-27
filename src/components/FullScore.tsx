import type { ReactNode } from "react";
import { useTextOnly } from "../App";

/**
 * A count in a table, in a filled round shape when it is everything there was to find. `mark` says the same in words,
 * for screen readers and for the Markdown version, which show no shape.
 */
export function FullScore({ found, all, mark, children = found }: { found: number; all: number; mark: string; children?: ReactNode }) {
  if (all === 0 || found !== all) return children;
  return (
    <strong className="full-score">
      {children}
      <span className="visually-hidden"> {mark}</span>
    </strong>
  );
}

/**
 * Says what the shape means, above the table. The sample is read out with `mark`, so that the meaning does not depend on
 * seeing the shape. The Markdown version explains the words instead: `asText`.
 */
export function FullScoreLegend({ sample, mark, text, asText }: { sample: ReactNode; mark: string; text: string; asText: string }) {
  if (useTextOnly()) return <p>{asText}</p>;
  return (
    <p>
      <FullScore found={1} all={1} mark={mark}>
        {sample}
      </FullScore>{" "}
      {text}
    </p>
  );
}
