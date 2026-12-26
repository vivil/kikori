import "@lily-ui/css/styles";
import "./styles/index.css";
import { StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { textOf, type PageKind } from "../scripts/pages.mjs";
import { App } from "./App";
import { createI18n, type Locale, type Text } from "./i18n";
import { ROUTES } from "./routes";
import { languageSwitch } from "./switch";

// One file per language and part of the site. Only the ones this page shows are downloaded.
const FILES = import.meta.glob<object>(["./locales/*/*.json", "!./locales/*/meta.json"], { import: "default" });

const { lang, dataset } = document.documentElement;
const locale = lang as Locale;
const page = dataset.page as PageKind;
const load = async (language: Locale): Promise<Text> =>
  Object.fromEntries(await Promise.all(textOf(page).map(async (name) => [name, await FILES[`./locales/${language}/${name}.json`]!()] as const)));

const [{ default: Page }, text] = await Promise.all([ROUTES[page](), load(locale)]);
const i18n = createI18n(locale, text);
const app = (
  <StrictMode>
    <App i18n={i18n} page={page} Page={Page} switchTo={languageSwitch(i18n, page, load)} />
  </StrictMode>
);
const root = document.getElementById("root")!;
// The built pages already hold their HTML. The development server starts from an empty page.
if (root.hasChildNodes()) hydrateRoot(root, app);
else createRoot(root).render(app);
