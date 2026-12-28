import { createInstance, type i18n } from "i18next";
import { initReactI18next } from "react-i18next";
import { LOCALES } from "../scripts/pages.mjs";
import { FACTS } from "./facts";

export type Locale = (typeof LOCALES)[number];
/** The text of one language: the content of its JSON files, by file name. */
export type Text = Record<string, object>;

const NO_BREAK_SPACE = "\u00a0";
const WORD_JOINER = "\u2060";
const ZERO_WIDTH_SPACE = "\u200b";

/**
 * Keeps together what a Japanese line must not be broken inside, beyond what the browser knows: a particle and the
 * Latin word or number before it ("axe-core は", "20 ページ"), the parts of a date, and a few characters in brackets.
 */
function keepTogether<T>(value: T): T {
  if (typeof value === "string") {
    return value
      .replace(/(?<=[A-Za-z)%]|<\/code>) (?=[ぁ-ん])/g, NO_BREAK_SPACE)
      .replace(/(?<=\d|\}\}) (?=[ぁ-んァ-ヶ一-龠])/g, NO_BREAK_SPACE)
      .replace(/\((?=[ぁ-んァ-ヶー一-龠]{2,6}\))[^)]*/g, (bracket) => [...bracket].join(WORD_JOINER))
      .replace(/WCAG (?=\d)/g, `WCAG${NO_BREAK_SPACE}`)
      .replace(/MCP (?=サーバー)/g, `MCP${NO_BREAK_SPACE}`)
      // The browser takes the は of はみ出す for a particle.
      .replace(/はみ出/g, `は${WORD_JOINER}み${WORD_JOINER}出`) as T;
  }
  if (Array.isArray(value)) return value.map(keepTogether) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, keepTogether(each)])) as T;
  return value;
}

/**
 * For a narrow place such as a table heading: "|" in the text marks where a line may break, as in a heading, and the
 * line breaks nowhere else. The browser takes 自動検査 for 自動検 and 査. Text without "|" is left to the browser.
 */
export const breakAtBars = (text: string) =>
  text.includes("|") ? text.split("|").map((phrase) => [...phrase].join(WORD_JOINER)).join(ZERO_WIDTH_SPACE) : text;

const keepDates = (value: unknown) => String(value).replace(/^(\d{4})-(\d\d)-(\d\d)$/, `$1-${WORD_JOINER}$2-${WORD_JOINER}$3`);

/**
 * Sets up i18next for one language with text that is already loaded, so that the first render, on the server and in
 * the browser, has everything it needs. `strict` makes a missing text or number an error: the build uses it, so that
 * a page with a hole in it is never published.
 */
export function createI18n(locale: Locale, text: Text, { strict = false } = {}): i18n {
  const instance = createInstance();
  const fail = (what: string) => {
    if (strict) throw new Error(`${locale}: ${what}`);
    console.error(`${locale}: ${what}`);
  };
  void instance.use(initReactI18next).init({
    lng: locale,
    // There is no fallback language: a page never mixes two of them. scripts/check-locales.mjs compares the files.
    fallbackLng: false,
    ns: Object.keys(text),
    defaultNS: "common",
    resources: { [locale]: locale === "ja" ? keepTogether(text) : text },
    initAsync: false,
    interpolation: { escapeValue: true, escape: keepDates, defaultVariables: FACTS },
    react: { useSuspense: false },
    parseMissingKeyHandler: (key) => {
      fail(`no text for ${key}`);
      return key;
    },
    missingInterpolationHandler: (value) => {
      fail(`nothing to put into "${value}"`);
      return "";
    },
  });
  return instance;
}
