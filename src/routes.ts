import type { ComponentType } from "react";
import type { PageKind } from "../scripts/pages.mjs";

/**
 * The component of each page in scripts/pages.mjs, loaded only when it is needed: a visitor downloads one page.
 * A page in the list without a component does not compile.
 */
export const ROUTES: Record<PageKind, () => Promise<{ default: ComponentType }>> = {
  home: () => import("./pages/Home"),
  tools: () => import("./pages/Tools"),
  example: () => import("./pages/Example"),
  results: () => import("./pages/Results"),
  details: () => import("./pages/Details"),
  start: () => import("./pages/Start"),
  "not-found": () => import("./pages/NotFound"),
};
