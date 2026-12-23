import type { Page } from "playwright";
import { criterion } from "../criteria.js";
import { lang, tr } from "../i18n.js";
import { failOrReview } from "../findings.js";
import type { Finding } from "../types.js";

/**
 * lang 属性の言語と、文章の文字の種類が合わない箇所 (3.1.1、3.1.2) を調べる。
 *
 * 見るのは文字の種類だけで、言語そのものは見分けない。英語とフランス語のように、同じ文字で書く言語どうしの取り違えは決めない。
 * 決められないページでは何も出さない。3.1.1 と 3.1.2 は、これまでどおり判断に回る。
 *
 * 根拠:
 * - 3.1.1 の解説は、複数の言語を使うページの既定の言語を、いちばん多く使われている言語としている。
 *   https://www.w3.org/WAI/WCAG22/Understanding/language-of-page.html
 * - ACT ルール ucwvc8 は、html 要素の lang 属性の言語がページの既定の言語と違うことを、3.1.1 の不適合に対応づける。
 *   https://www.w3.org/WAI/standards-guidelines/act/rules/ucwvc8/
 * - 3.1.2 の解説は、言語の指定がない語句の言語を、ページの既定の言語として扱う。
 *   本文は、固有名詞、専門用語、言語を決められない語、周りの言語に取り込まれた語句を除く。
 *   https://www.w3.org/WAI/WCAG22/Understanding/language-of-parts.html
 * - 達成方法 H58 の検証手順は、lang 属性の言語コードが、それが効く内容の言語と合っていることを確かめる。
 *   https://www.w3.org/WAI/WCAG22/Techniques/html/H58
 */

/** 見分ける文字の種類。code は ISO 15924 の符号、property は Unicode の Script_Extensions の値。 */
const SCRIPTS = [
  { code: "Latn", property: "Latin" },
  { code: "Cyrl", property: "Cyrillic" },
  { code: "Grek", property: "Greek" },
  { code: "Hebr", property: "Hebrew" },
  { code: "Arab", property: "Arabic" },
  { code: "Thai", property: "Thai" },
  { code: "Deva", property: "Devanagari" },
  { code: "Hira", property: "Hiragana" },
  { code: "Kana", property: "Katakana" },
  { code: "Hang", property: "Hangul" },
  { code: "Hani", property: "Han" },
] as const;
type ScriptCode = (typeof SCRIPTS)[number]["code"];
/** 上の一覧にない文字 */
const OTHER = "Zzzz";

const LATIN = ["af", "ca", "cs", "cy", "da", "de", "en", "eo", "es", "et", "eu", "fi", "fo", "fr", "fy", "ga", "gl", "hr", "hu", "is", "it", "lb", "lt", "lv", "mt", "nb", "nl", "nn", "no", "pl", "pt", "sk", "sl", "sq", "sv"];

/**
 * 言語と、その言語を書く文字。1 種類の文字で書く言語から、一部を選んだ。
 * IANA の言語サブタグの登録簿は、文章のほとんどが 1 種類の文字で書かれる言語に、Suppress-Script という項目を付けている。
 * https://www.w3.org/International/questions/qa-choosing-language-tags
 * この表は、登録簿そのものとは照らし合わせていない。テストで、CLDR の対応 (Intl.Locale の maximize) とだけ突き合わせている。
 * 中国語 (zh) やセルビア語 (sr) のように、複数の文字で書く言語は載せない。
 * 主にラテン文字で書くが、ほかの文字での書き方も知られている言語も載せない。
 * ルーマニア語 (ro) のキリル文字、ベトナム語 (vi) の漢字、インドネシア語 (id)、スワヒリ語 (sw)、トルコ語 (tr) のアラビア文字、タガログ語 (tl) のバイバイン文字がそれにあたる。
 * WCAG は言語タグに文字の指定を求めないので、こうした文章の言語の指定は、誤りと言い切れない。
 * 日本語の Jpan は漢字、ひらがな、カタカナを、韓国語の Kore はハングルと漢字を指す。
 */
export const WRITTEN_IN: Record<string, readonly ScriptCode[]> = {
  ...Object.fromEntries(LATIN.map((language) => [language, ["Latn"] as const])),
  be: ["Cyrl"],
  bg: ["Cyrl"],
  mk: ["Cyrl"],
  ru: ["Cyrl"],
  uk: ["Cyrl"],
  el: ["Grek"],
  he: ["Hebr"],
  ar: ["Arab"],
  fa: ["Arab"],
  ur: ["Arab"],
  th: ["Thai"],
  hi: ["Deva"],
  ja: ["Hani", "Hira", "Kana"],
  ko: ["Hang", "Hani"],
};

/**
 * 不適合や要確認にするのに要る、文字の数。これより少ない文章は、名前や見出しだけのことがあるので決めない。
 * WCAG が決めた数ではない。確かに言える場合に絞るための余裕として置いている。下の 3 つの値も同じ。
 */
const MIN_LETTERS = 50;
/** 言語の指定と合わない文字が、文章の文字に占める割合の下限 */
const MIN_SHARE = 0.9;
/** lang 属性のない文章を挙げるのに要る語の数。大文字と小文字の区別がある文字で書かれた文章に使う。 */
const MIN_WORDS = 8;
/** 区切りの記号で分けたまとまりのうち、この語数までのものは、並べた項目とみなして語に数えない。 */
const LIST_ITEM_WORDS = 3;
/** lang 属性のない文章を挙げるのに要る文字の数。大文字と小文字の区別がない文字で書かれた文章に使う。 */
const MIN_UNCASED_LETTERS = 30;
/** 項目を並べるときの区切り */
const LIST_SEPARATOR = /[,;|\u3001\uFF0C\uFF1B\u30FB]/u;
/**
 * 文の終わりのしるし。大文字と小文字の区別がない文字では、名前の並びと文を語の形で見分けられないので、これを使う。
 * 1 つめは、その文字に固有の句点 (。や ؟ など) が文字のすぐ後ろにあるもの。
 * 2 つめは、ピリオドなどのあとに、同じまとまりの文字が続くもの。まとまりの最後のピリオドは、周りの文のものかもしれないので数えない。
 */
const SENTENCE_END = /\p{L}[\u3002\uFF0E\uFF61\uFF01\uFF1F\u061F\u06D4\u0964\u0965]|\p{L}[.!?]\s+\p{L}/u;
const MAX_REPORTED = 5;

export interface LanguageSegment {
  /** 文章を含むブロックのセレクター */
  selector: string;
  text: string;
  /** html 以外の要素の lang 属性が効いているときの、その値 */
  partLang?: string;
  /** その lang 属性が付いた要素のセレクター */
  partSelector?: string;
}

export interface LanguageReport {
  /** html 要素の lang 属性の値 */
  pageLang: string | null;
  /** 見えている文章を、ブロックごと、効いている lang 属性ごとに区切ったもの。開いた shadow root の中の文章も含む */
  segments: LanguageSegment[];
  /**
   * 閉じた shadow root を持ちうる部品 (shadow root の見えない、定義済みのカスタム要素) の数。ないときは省く。
   * 閉じた shadow root の中の文章は、ページの中からは読めないので、数えていない。
   */
  closedHosts?: number;
}

export interface LanguageVerdict {
  findings: Finding[];
  notes: string[];
}

export async function probeLanguage(page: Page): Promise<LanguageReport> {
  return page.evaluate(collectLanguage);
}

/**
 * 言語タグが示す言語を書く文字を返す。決められないときは null を返す。
 * 文字の指定が付いたタグ (ja-Latn など) は、書き手が文字を明示しているので、ここでは決めない。
 */
export function expectedScripts(tag: string): readonly ScriptCode[] | null {
  const subtags = tag.trim().toLowerCase().split("-");
  if (subtags.slice(1).some((subtag) => /^[a-z]{4}$/.test(subtag))) return null;
  return WRITTEN_IN[subtags[0] ?? ""] ?? null;
}

const LETTER = /\p{L}/u;

/**
 * Strips what is not a letter from both ends of a token. Written as two scans
 * because the page chooses the text, and a regular expression that looks for
 * a trailing run retries from every position of a long token without letters.
 */
function trimToLetters(token: string): string {
  const chars = Array.from(token);
  let start = 0;
  let end = chars.length;
  while (start < end && !LETTER.test(chars[start]!)) start++;
  while (end > start && !LETTER.test(chars[end - 1]!)) end--;
  return chars.slice(start, end).join("");
}
const CASED = /[\p{Lu}\p{Ll}\p{Lt}]/u;
const NO_SCRIPT = /[\p{Script=Common}\p{Script=Inherited}]/u;
const TESTS = SCRIPTS.map((script) => ({ code: script.code, test: new RegExp(`\\p{scx=${script.property}}`, "u") }));

/** 文字の種類。文字でないものと、どの文字の種類にも属さない文字は null。 */
function scriptOf(char: string): ScriptCode | typeof OTHER | null {
  if (!LETTER.test(char)) return null;
  // 長音符のように複数の文字の種類で使う文字は、Script_Extensions で見分ける。
  for (const { code, test } of TESTS) if (test.test(char)) return code;
  return NO_SCRIPT.test(char) ? null : OTHER;
}

interface Counts {
  letters: number;
  by: Map<string, number>;
}

function count(texts: string[]): Counts {
  const by = new Map<string, number>();
  let letters = 0;
  for (const text of texts) {
    for (const char of text) {
      const script = scriptOf(char);
      if (!script) continue;
      letters++;
      by.set(script, (by.get(script) ?? 0) + 1);
    }
  }
  return { letters, by };
}

interface Mismatch {
  severity: "fail" | "review";
  /** 言語の指定と合わない文字が、文章の文字に占める割合 (%) */
  percent: number;
  /** 合わない文字の種類。多い順 */
  scripts: string[];
}

/**
 * 言語を書く文字と、文章の文字が合わないかを決める。total は、割合の分母にする文字の数。
 * ラテン文字で書かれた文章は、要確認にとどめる。日本語のローマ字のように、どの言語にもラテン文字での書き方があるため。
 * 逆に、表にあるラテン文字の言語には、かなや漢字、キリル文字での書き方が知られていない。この場合は不適合にする。
 * 合わない文字が 50 文字に届かないときは、名前や見出しだけのことがあるので決めない。
 */
function mismatch(expected: readonly ScriptCode[], own: Counts, total: number): Mismatch | null {
  const foreign = [...own.by].filter(([script]) => !(expected as readonly string[]).includes(script)).sort((a, b) => b[1] - a[1]);
  const outside = foreign.reduce((n, [, letters]) => n + letters, 0);
  if (outside < MIN_LETTERS || outside < total * MIN_SHARE) return null;
  const latin = own.by.get("Latn") ?? 0;
  const certain = expected.includes("Latn") || outside - latin >= total * MIN_SHARE;
  return {
    severity: certain ? "fail" : "review",
    percent: Math.floor((outside / total) * 100),
    scripts: foreign.filter(([, letters]) => letters * 10 >= outside).map(([script]) => script),
  };
}

function scriptNames(scripts: string[]): string {
  const names = new Intl.DisplayNames([lang()], { type: "script" });
  return scripts.map((script) => (script === OTHER ? tr("そのほかの文字", "other scripts") : (names.of(script) ?? script))).join(tr("、", ", "));
}

interface Passage {
  text: string;
  scripts: string[];
}

/**
 * ページの言語を書く文字とは別の文字が続くところから、語句ではなく文章と言える長さのものを探す。
 * 3.1.2 は、固有名詞、専門用語、周りの言語に取り込まれた語句を除く。数語の外国語や名前の並びは、ここでは挙げない。
 * - 大文字と小文字の区別がある文字: 8 語以上で、その半分以上が小文字だけの語。名前や略語は大文字で始まるので、名前の並びは外れる。
 *   読点などで区切って並べた 3 語までの項目は、用語の並びとみなして語に数えない。
 * - 区別がない文字: 30 文字以上で、文の終わりのしるしがあるもの。名前や住所の並びには、句点がない。
 * URL のように、記号や数字を含む語は、語に数えない。
 * 区切りなしに並べた 8 語以上の小文字の用語は、文章と見分けられないので挙がる。要確認の文面で、例外にあたる場合を示す。
 */
function foreignPassage(text: string, expected: readonly ScriptCode[]): Passage | null {
  const properties = SCRIPTS.filter((script) => expected.includes(script.code)).map((script) => `\\p{scx=${script.property}}`);
  for (const [run] of text.matchAll(new RegExp(`[^${properties.join("")}]+`, "gu"))) {
    const counts = count([run]);
    if (counts.letters === 0) continue;
    const cased = [...run].filter((char) => scriptOf(char) && CASED.test(char)).length;
    let enough: boolean;
    if (cased * 2 >= counts.letters) {
      const words = run.split(LIST_SEPARATOR).flatMap((piece) => {
        const tokens = piece.split(/\s+/).map(trimToLetters);
        const found = tokens.filter((token) => /^\p{L}+(?:['’-]\p{L}+)*$/u.test(token));
        return found.length > LIST_ITEM_WORDS ? found : [];
      });
      const lower = words.filter((word) => /^\p{Ll}+(?:['’-]\p{Ll}+)*$/u.test(word));
      enough = words.length >= MIN_WORDS && lower.length * 2 >= words.length;
    } else {
      enough = counts.letters >= MIN_UNCASED_LETTERS && SENTENCE_END.test(run);
    }
    if (enough) return { text: run.trim(), scripts: [...counts.by].sort((a, b) => b[1] - a[1]).map(([script]) => script).slice(0, 3) };
  }
  return null;
}

const excerpt = (text: string): string => (text.length > 80 ? `${text.slice(0, 80).trimEnd()} …` : text);

/** 集めた文章から、3.1.1 と 3.1.2 の指摘を作る。ブラウザを使わないので、文章だけを渡して試せる。 */
export function judgeLanguage(report: LanguageReport): LanguageVerdict {
  const findings: Finding[] = [];
  const notes: string[] = [];
  const ownPage = report.segments.filter((segment) => segment.partSelector === undefined);
  const pageScripts = report.pageLang === null ? null : expectedScripts(report.pageLang);

  // 3.1.1: html 要素の lang 属性が効いている文章が、ページの文字のほとんどを占め、その文字が言語と合わない。
  // 別の lang 属性が付いた部分も分母に入れる。その部分が本文なら、ページの既定の言語はそちらで決まるため。
  let pageMismatch: Mismatch | null = null;
  if (pageScripts && report.pageLang !== null) {
    const all = count(report.segments.map((segment) => segment.text));
    pageMismatch = mismatch(pageScripts, count(ownPage.map((segment) => segment.text)), all.letters);
    // 閉じた shadow root の中の文章は数えていない。そこに本文があれば、割合が変わるので、不適合とは言い切らない。
    const unseen = pageMismatch?.severity === "fail" && (report.closedHosts ?? 0) > 0;
    if (pageMismatch && unseen) pageMismatch = { ...pageMismatch, severity: "review" };
    if (pageMismatch) {
      const names = scriptNames(pageMismatch.scripts);
      const found = tr(
        `html 要素の lang 属性は「${report.pageLang}」ですが、ページの文章の文字の ${pageMismatch.percent}% は${names}です。`,
        `The lang attribute of the html element is "${report.pageLang}", but ${pageMismatch.percent}% of the letters in the page's text are ${names}.`,
      );
      const certainAdvice = tr("lang 属性が示す言語は、この文字では書きません。lang 属性の値を、ページで主に使っている言語に直してください。ページの主な言語が lang 属性のとおりであれば、別の言語で書かれた部分に、その言語の lang 属性を付けてください。", " The language that lang names is not written in these scripts. Change lang to the language the page mainly uses. If the page's main language is the one lang names, put a lang attribute for the other language on the parts written in it.");
      const { severity, percent, scripts } = pageMismatch;
      findings.push(failOrReview({ basis: "read", confirmed: { percent, wroteInOtherScript: severity === "fail", readAll: !unseen } }, (proven) => ({
        sc: criterion("3.1.1"),
        selector: "html",
        message:
          proven
            ? found + certainAdvice
            : unseen
              ? found +
                certainAdvice +
                tr(
                  "ただし、閉じた shadow root を持ちうる部品があり、その中の文章は数えていません。そこに本文があれば、ページの主な言語が変わります。どの言語が主かを確かめてください。",
                  " However, some components may have a closed shadow root, and the text inside it was not counted. If the main text is there, the page's main language may differ. Check which language the page mainly uses.",
                )
              : found +
              tr(
                "別の言語の文章であれば、lang 属性の値を、ページで主に使っている言語に直してください。lang 属性が示す言語をローマ字で書いた文章であれば、失敗にあたりません。どちらにあたるかを確かめてください。",
                " If the text is in another language, change lang to the language the page mainly uses. It is not a failure if the text is in the language that lang names, written in Latin letters (romanized). Check which applies.",
              ),
        details: { lang: report.pageLang, percent, scripts, ...(unseen ? { doubt: "closed-shadow-root" } : {}) },
      })));
    }
  }

  // 3.1.2: lang 属性の付いた部分の文章が、その言語と合わない文字で書かれている。
  // 部分は、セレクターと言語の組でまとめる。shadow root の中の部分は、ホストのセレクターで指すので、言語の違う部分が同じセレクターになることがある。
  const parts = new Map<string, { selector: string; lang: string; texts: string[] }>();
  for (const segment of report.segments) {
    if (segment.partSelector === undefined) continue;
    const key = `${segment.partSelector}\u0000${segment.partLang ?? ""}`;
    const part = parts.get(key) ?? { selector: segment.partSelector, lang: segment.partLang ?? "", texts: [] };
    part.texts.push(segment.text);
    parts.set(key, part);
  }
  const mismatched: Finding[] = [];
  for (const { selector, ...part } of parts.values()) {
    const expected = expectedScripts(part.lang);
    if (!expected) continue;
    const own = count(part.texts);
    const found = mismatch(expected, own, own.letters);
    if (!found) continue;
    const names = scriptNames(found.scripts);
    const what = tr(
      `この部分の lang 属性は「${part.lang}」ですが、文章の文字の ${found.percent}% は${names}です。`,
      `The lang attribute of this part is "${part.lang}", but ${found.percent}% of the letters in its text are ${names}.`,
    );
    mismatched.push(failOrReview({ basis: "read", confirmed: { percent: found.percent, wroteInOtherScript: found.severity === "fail" } }, (proven) => ({
      sc: criterion("3.1.2"),
      selector,
      message:
        proven
          ? what + tr("lang 属性が示す言語は、この文字では書きません。lang 属性の値を、この部分の文章の言語に直してください。", " The language that lang names is not written in these scripts. Change lang to the language of this part's text.")
          : what +
            tr(
              "別の言語の文章であれば、lang 属性の値を、この部分の文章の言語に直してください。lang 属性が示す言語をローマ字で書いた文章であれば、失敗にあたりません。どちらにあたるかを確かめてください。",
              " If the text is in another language, change lang to the language of this part's text. It is not a failure if the text is in the language that lang names, written in Latin letters (romanized). Check which applies.",
            ),
      details: { lang: part.lang, percent: found.percent, scripts: found.scripts, text: excerpt(part.texts.join(" ")) },
    })));
  }
  // 不適合を先に並べて、上限で切る。
  mismatched.sort((a, b) => Number(b.severity === "fail") - Number(a.severity === "fail"));
  findings.push(...mismatched.slice(0, MAX_REPORTED));
  if (mismatched.length > MAX_REPORTED) {
    notes.push(
      tr(
        `lang 属性と文章の文字が合わない部分は ${mismatched.length} 件あり、先頭の ${MAX_REPORTED} 件だけを報告しています。`,
        `${mismatched.length} parts have a lang attribute that does not fit the script of their text; only the first ${MAX_REPORTED} are reported.`,
      ),
    );
  }

  // 3.1.2: html 要素の lang 属性が効いている文章の中に、別の文字で書かれた文章がある。
  // ページの言語の指定が合っていないときは、lang 属性のない文章を 1 つずつ挙げない。直すのは html 要素の lang 属性になる。
  if (pageScripts && !pageMismatch) {
    const unmarked: Finding[] = [];
    const seen = new Set<string>();
    // 要確認が 1 件でもあると、3.1.2 の状態は判断待ちから要確認に変わる。調べていない範囲が残ることを、文面に書く。
    const notChecked = tr(
      "この検査が見るのは、文字の種類だけです。ページの言語と同じ文字で書かれた別の言語の文章は、調べていません。collect_evidence の材料でも 3.1.2 を判断してください。",
      "This check looks only at the script. Passages in another language that is written in the same script as the page's language were not looked for, so also judge 3.1.2 from the material of collect_evidence.",
    );
    for (const segment of ownPage) {
      if (seen.has(segment.selector)) continue;
      const passage = foreignPassage(segment.text, pageScripts);
      if (!passage) continue;
      seen.add(segment.selector);
      const names = scriptNames(passage.scripts);
      const text = excerpt(passage.text);
      unmarked.push({
        sc: criterion("3.1.2"),
        severity: "review",
        selector: segment.selector,
        message: tr(
          `${names}で書かれた文章「${text}」に、lang 属性がありません。ページの言語 (${report.pageLang}) は、この文字では書きません。別の言語の文章であれば、lang 属性で言語を示してください。固有名詞、専門用語、言語を決められない語、周りの言語に取り込まれた語句だけであれば、失敗にあたりません。どちらにあたるかを確かめてください。${notChecked}`,
          `Text written in ${names} ("${text}") has no lang attribute. The page's language (${report.pageLang}) is not written in these scripts. If it is a passage in another language, name its language with a lang attribute. It is not a failure if the text is only proper names, technical terms, words of indeterminate language, or words or phrases that have become part of the surrounding language. Check which applies. ${notChecked}`,
        ),
        details: { pageLang: report.pageLang, scripts: passage.scripts, text },
      });
    }
    findings.push(...unmarked.slice(0, MAX_REPORTED));
    if (unmarked.length > 0) notes.push(tr("3.1.2 の要確認は、文字の種類から見つけた文章だけです。", "The 3.1.2 review items are only the passages found from their script. ") + notChecked);
    if (unmarked.length > MAX_REPORTED) {
      notes.push(
        tr(
          `ページの言語とは別の文字で書かれ、lang 属性のない文章は ${unmarked.length} 件あり、先頭の ${MAX_REPORTED} 件だけを報告しています。`,
          `${unmarked.length} passages are written in a script other than the page language's and have no lang attribute; only the first ${MAX_REPORTED} are reported.`,
        ),
      );
    }
  }
  return { findings, notes };
}

/** ブラウザ側で実行する。外側の変数は参照できない。 */
function collectLanguage(): LanguageReport {
  const kikori = window.__kikori;
  // 中の文字を文章として数えない要素。プログラムのコードや入力の例は、人の言語の文章ではない。
  const SKIP = "script, style, noscript, template, textarea, option, code, pre, kbd, samp, var";
  const root = document.documentElement;

  const seen = new Map<Element, boolean>();
  const shown = (el: Element): boolean => {
    if (!seen.has(el)) seen.set(el, kikori.isVisible(el));
    return seen.get(el)!;
  };
  // いちばん近いブロック。display が inline でも contents でもない要素か、float した要素。
  const owners = new Map<Element, Element>();
  const nearestBlock = (el: Element): Element => {
    const known = owners.get(el);
    if (known) return known;
    let cur = el;
    while (cur !== document.body && cur.parentElement) {
      const style = getComputedStyle(cur);
      if (!["inline", "contents"].includes(style.display) || style.float !== "none") break;
      cur = cur.parentElement;
    }
    owners.set(el, cur);
    return cur;
  };

  /**
   * shadow root の中の要素は、外から指すセレクターが作れない。いちばん外側のホストを返し、そのセレクターで指す。
   */
  const outermost = (el: Element): Element => {
    let cur = el;
    for (let rootNode = cur.getRootNode(); rootNode instanceof ShadowRoot; rootNode = cur.getRootNode()) cur = rootNode.host;
    return cur;
  };
  /**
   * 要素に効いている lang 属性を持つ要素。shadow root の中では、shadow root の外のホストから受け継ぐ (HTML の言語の決め方)。
   * https://html.spec.whatwg.org/multipage/dom.html#language
   */
  const langOwner = (el: Element): Element | null => {
    for (let cur: Element | null = el; cur; ) {
      const owner = cur.closest("[lang]");
      if (owner) return owner;
      const rootNode = cur.getRootNode();
      cur = rootNode instanceof ShadowRoot ? rootNode.host : null;
    }
    return null;
  };
  /** SKIP に当たるか。shadow root の中では、ホストの外側の祖先もたどる */
  const skipped = (el: Element): boolean => {
    for (let cur: Element | null = el; cur; ) {
      if (cur.closest(SKIP)) return true;
      const rootNode = cur.getRootNode();
      cur = rootNode instanceof ShadowRoot ? rootNode.host : null;
    }
    return false;
  };

  const runs: { block: Element; part: Element | null; texts: string[] }[] = [];
  // コードなどを挟んだ前後は、同じブロックでも別のまとまりにする。
  let broken = true;
  if (!document.body) return { pageLang: root.getAttribute("lang"), segments: [] };
  // 閉じた shadow root を持ちうる部品。shadow root が見えない、定義済みのカスタム要素で、表示されているもの。
  let closedHosts = 0;
  /** 文章のノードを、開いた shadow root の中もたどって集める。shadow root の中は、ホストの位置で読む。 */
  const walk = (start: Node): void => {
    const walker = document.createTreeWalker(start, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node instanceof Element) {
        if (node.shadowRoot) {
          broken = true;
          walk(node.shadowRoot);
          broken = true;
        } else if (node.localName.includes("-") && customElements.get(node.localName) && shown(node)) {
          closedHosts++;
        }
        continue;
      }
      const parent = node.parentElement;
      const text = node.textContent ?? "";
      if (!parent) continue;
      if (text.trim() === "") {
        // 空白だけのノードは、前の文章との区切りとして残す。隣り合うインライン要素の語がつながらないようにする。
        if (!broken) runs[runs.length - 1]?.texts.push(" ");
        continue;
      }
      if (skipped(parent)) {
        broken = true;
        continue;
      }
      if (!shown(parent)) continue;
      const owner = langOwner(parent);
      const part = owner && owner !== root ? owner : null;
      const block = nearestBlock(parent);
      const last = runs[runs.length - 1];
      if (!broken && last && last.block === block && last.part === part) last.texts.push(text);
      else runs.push({ block, part, texts: [text] });
      broken = false;
    }
  };
  walk(document.body);
  return {
    pageLang: root.getAttribute("lang"),
    segments: runs.map((run) => ({
      selector: kikori.selector(outermost(run.block)),
      text: run.texts.join("").replace(/\s+/g, " ").trim(),
      ...(run.part ? { partLang: run.part.getAttribute("lang") ?? "", partSelector: kikori.selector(outermost(run.part)) } : {}),
    })),
    ...(closedHosts > 0 ? { closedHosts } : {}),
  };
}
