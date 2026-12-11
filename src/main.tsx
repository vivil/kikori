import "@lily-ui/css/styles";
import "./theme.css";
import { StrictMode } from "react";
import { hydrateRoot } from "react-dom/client";
import { PAGES } from "../scripts/pages.mjs";
import { App, type PageKind } from "./App";
import type { Locale } from "./content";

const locale: Locale = document.documentElement.lang === "ja" ? "ja" : "en";
const KINDS: PageKind[] = [...PAGES.map((each) => each.key), "not-found"];
const named = document.documentElement.dataset.page as PageKind | undefined;
const page: PageKind = named && KINDS.includes(named) ? named : "home";
hydrateRoot(
  document.getElementById("root")!,
  <StrictMode>
    <App locale={locale} page={page} />
  </StrictMode>,
);
