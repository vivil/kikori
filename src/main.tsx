import "@lily-ui/css/styles";
import "./theme.css";
import { StrictMode } from "react";
import { hydrateRoot } from "react-dom/client";
import { App, type PageKind } from "./App";
import type { Locale } from "./content";

const locale: Locale = document.documentElement.lang === "ja" ? "ja" : "en";
const PAGES: PageKind[] = ["home", "how", "tools", "example", "results", "start", "not-found"];
const named = document.documentElement.dataset.page as PageKind | undefined;
const page: PageKind = named && PAGES.includes(named) ? named : "home";
hydrateRoot(
  document.getElementById("root")!,
  <StrictMode>
    <App locale={locale} page={page} />
  </StrictMode>,
);
