import { cx } from "@lily-ui/react";
import type { ReactNode } from "react";

export type Tone = "sun" | "bark" | "moss";

/** A full-width band of one colour. `split` sets its two parts side by side where there is room. */
export function Band({ tone, split = false, labelledBy, children }: { tone: Tone; split?: boolean; labelledBy?: string; children: ReactNode }) {
  return (
    <section className={cx("band", `band--${tone}`, (tone === "bark" || tone === "moss") && "on-dark")} aria-labelledby={labelledBy}>
      <div className={cx("wrap", split ? "split" : "stack")}>{children}</div>
    </section>
  );
}
