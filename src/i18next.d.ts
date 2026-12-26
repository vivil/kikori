import "i18next";
import type common from "./locales/en/common.json";
import type demo from "./locales/en/demo.json";
import type details from "./locales/en/details.json";
import type example from "./locales/en/example.json";
import type home from "./locales/en/home.json";
import type notFound from "./locales/en/not-found.json";
import type pile from "./locales/en/pile.json";
import type results from "./locales/en/results.json";
import type rings from "./locales/en/rings.json";
import type start from "./locales/en/start.json";
import type tools from "./locales/en/tools.json";

// The English files give the keys their types, so a key that does not exist does not compile.
declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "common";
    resources: {
      common: typeof common;
      demo: typeof demo;
      details: typeof details;
      example: typeof example;
      home: typeof home;
      "not-found": typeof notFound;
      pile: typeof pile;
      results: typeof results;
      rings: typeof rings;
      start: typeof start;
      tools: typeof tools;
    };
  }
}
