import "@lily-ui/css/styles";
import "./theme.css";
import { StrictMode } from "react";
import { hydrateRoot } from "react-dom/client";
import { App, type PageKind } from "./App";
import type { Locale } from "./content";

const locale: Locale = document.documentElement.lang === "ja" ? "ja" : "en";
const page: PageKind = document.documentElement.dataset.page === "not-found" ? "not-found" : "home";
hydrateRoot(
  document.getElementById("root")!,
  <StrictMode>
    <App locale={locale} page={page} />
  </StrictMode>,
);
