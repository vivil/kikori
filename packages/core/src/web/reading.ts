import type { Page } from "playwright";
import { criterion } from "../criteria.js";
import { tr } from "../i18n.js";
import type { Finding } from "../types.js";
import type { JaReading } from "./jaReadings.js";

/**
 * スクリーンリーダーが日本語を読み上げるときに、書き手の意図と違って読まれそうな箇所を集める。
 *
 * 対象は、lang が ja の部分の、横書きの文章。ルビが振られている箇所は、読みを示す配慮があるので外す。
 * ここで分かるのは「そう読まれるおそれがある」ことまでで、実際にどう読まれるかは、スクリーンリーダーによって違う。
 */

/**
 * - spaced-characters: 1 文字ずつ、空白で区切って並べている
 * - broken-by-line-breaks: 1 文字ずつ、改行で区切って並べている。または、カタカナとカタカナの間で改行している (語の途中かもしれない)
 * - half-width-katakana: 半角カタカナ
 * - machine-dependent: 丸数字、組文字、ローマ数字などの文字
 * - symbol-as-word: 見出しやリンクやボタンの名前の中で、記号を言葉の代わりに使っている
 * - text-art: 文字や記号を並べて作った図、顔文字
 * - abbreviated-date: 斜線や波線で略して書いた日付や時刻
 */
export type ReadingKind = "spaced-characters" | "broken-by-line-breaks" | "half-width-katakana" | "machine-dependent" | "symbol-as-word" | "text-art" | "abbreviated-date";

export interface ReadingNote {
  kind: ReadingKind;
  selector: string;
  /** 該当する部分の文字 */
  text: string;
  /** 見出し、リンク、ボタンの名前の中か、本文の中か */
  where: "heading" | "link" | "button" | "body";
  /** broken-by-line-breaks のうち、カタカナとカタカナの間の改行。1 つの語の途中か、別々の語の境目かは、機械では決められない */
  betweenKatakana?: true;
}

export interface ReadingCandidate {
  word: string;
  readings: string[];
  /** 語の前後の文 */
  context: string;
  selector: string;
  /** 語のすぐ前か後ろが漢字のとき true。複合語の一部で、読みが決まっていることがある */
  besideKanji?: true;
}

export interface ReadingReport {
  /** 日本語として調べた文章があったか */
  japanese: boolean;
  notes: ReadingNote[];
  /** 種類ごとの件数。notes は上限で打ち切るので、全体の数はここで分かる */
  counts: Partial<Record<ReadingKind, number>>;
  /** 本文の中で、言葉の代わりに使われていそうな記号の数。本文のものは一覧にせず、数だけを返す */
  symbolsInBody: number;
  /** 読みが複数ある語の候補 */
  candidates: ReadingCandidate[];
  /** 上限を超えて、打ち切った一覧。reviews は、notes のうち 1.3.2 の要確認にあたる種類 */
  truncated: ("notes" | "reviews" | "candidates")[];
}

/** 一覧に入れる件数の上限。1.3.2 の要確認にあたる種類は MAX_REVIEWS で数え、ほかの種類の MAX_NOTES の枠を使わない。 */
const MAX_NOTES = 40;
const MAX_REVIEWS = 20;
const MAX_PER_KIND = 10;
const MAX_CANDIDATES = 20;

export async function probeReading(page: Page, words: readonly JaReading[]): Promise<ReadingReport> {
  return page.evaluate(collectReading, { words: [...words], maxNotes: MAX_NOTES, maxReviews: MAX_REVIEWS, maxPerKind: MAX_PER_KIND, maxCandidates: MAX_CANDIDATES });
}

/** 指摘の根拠として挙げる資料 */
export const READING_SOURCES = [
  "JIS X 8341-3:2016 解説 (達成基準 1.3.2 の、単語の途中の空白や改行)",
  "ウェブアクセシビリティ基盤委員会 (WAIC)「JIS X 8341-3:2016 解説」および「達成方法集」",
];

export interface ReadingVerdict {
  findings: Finding[];
  /** 内容を見た判断が要る達成基準の番号 */
  needsJudgment: string[];
  notes: string[];
}

/**
 * 集めた箇所のうち、達成基準 1.3.2 にあたるものを要確認にする。
 * それ以外は WCAG の達成基準に収まらないので、指摘にはせず、一覧のまま返す。
 *
 * 読みが複数ある語の候補があるときは、達成基準 3.1.6 を判断待ちにする。指摘にはしない。
 * 3.1.6 はレベル AAA なので、状態に表れるのは、目標が AAA のときだけである。
 * 3.1.6 が求めるのは、文脈の中で、発音が分からないと意味があいまいになる語に、発音を知る手段があること。
 * 語が一覧にあるだけでは、文脈の中であいまいかどうかは決まらない。そこは内容を見て判断する。
 * https://www.w3.org/WAI/WCAG22/Understanding/pronunciation.html
 * 候補がないときは、何も言わない。一覧は網羅していないので、3.1.6 を調べたことにはならない。
 */
export function judgeReading(report: ReadingReport): ReadingVerdict {
  const findings: Finding[] = [];
  for (const note of report.notes) {
    if (note.kind === "spaced-characters") {
      findings.push({
        sc: criterion("1.3.2"),
        severity: "review",
        selector: note.selector,
        message: tr(
          `「${note.text}」は、1 文字ずつ空白で区切られています。スクリーンリーダーは 1 文字ずつ区切って読むか、別の語として読みます。字間は CSS の letter-spacing で空けてください。`,
          `"${note.text}" is written one character at a time with spaces in between. A screen reader reads the characters one by one, or as different words. Space the characters with CSS letter-spacing instead.`,
        ),
        details: { kind: note.kind, text: note.text },
      });
    } else if (note.kind === "broken-by-line-breaks") {
      findings.push({
        sc: criterion("1.3.2"),
        severity: "review",
        selector: note.selector,
        message: note.betweenKatakana
          ? tr(
              `「${note.text}」は、カタカナとカタカナの間で改行されています。1 つの語の途中で改行しているなら、スクリーンリーダーは、改行のところで語を区切って読むことがあります。その場合は、改行を CSS で行ってください。住所や社名のように、別々の語を行ごとに並べているだけなら、問題ありません。`,
              `"${note.text}" has a line break between two katakana characters. If the break is inside one word, a screen reader may split the word there; then break lines with CSS instead. If separate words, as in an address or a company name, are only placed on separate lines, this is fine.`,
            )
          : tr(
              `「${note.text}」は、語の途中で改行されています。スクリーンリーダーは、改行のところで語を区切って読むことがあります。改行は CSS で行ってください。`,
              `"${note.text}" has a line break inside a word. A screen reader may split the word at the break. Break lines with CSS instead.`,
            ),
        details: { kind: note.kind, text: note.text, ...(note.betweenKatakana ? { betweenKatakana: true } : {}) },
      });
    }
  }
  const notes: string[] = [];
  const lists = report.truncated.filter((list) => list !== "reviews");
  if (lists.length > 0) {
    notes.push(
      tr(
        `読み上げについての一覧は、件数が多いため途中で打ち切っています (${lists.join("、")})。全体の件数は data.counts にあります。`,
        `The lists about reading aloud were cut short because there were many entries (${lists.join(", ")}). data.counts gives the totals.`,
      ),
    );
  }
  if (report.truncated.includes("reviews")) {
    notes.push(
      tr(
        `1.3.2 の要確認は、先頭の ${findings.length} 件だけを挙げ、残りは省きました。全体の件数は data.counts の spaced-characters と broken-by-line-breaks にあります。`,
        `Only the first ${findings.length} items to review under 1.3.2 are listed, and the rest were left out. data.counts gives the totals under spaced-characters and broken-by-line-breaks.`,
      ),
    );
  }
  const needsJudgment = report.candidates.length > 0 ? ["3.1.6"] : [];
  if (needsJudgment.length > 0) {
    notes.push(
      tr(
        "読みが複数ある語の候補が見つかりました。候補は data.ambiguousReadings にあります。3.1.6 はレベル AAA の達成基準です。目標に 3.1.6 が入るときは、collect_evidence で材料を集めて、文脈の中で意味があいまいになるかを判断してください。",
        "Words with more than one reading were found. The candidates are in data.ambiguousReadings. 3.1.6 is a Level AAA criterion. When it is within the target, gather the material with collect_evidence and judge whether the meaning is ambiguous in context.",
      ),
    );
  }
  return { findings, needsJudgment, notes };
}

/** ブラウザ側で実行する。外側の変数は参照できない。 */
function collectReading({ words, maxNotes, maxReviews, maxPerKind, maxCandidates }: { words: JaReading[]; maxNotes: number; maxReviews: number; maxPerKind: number; maxCandidates: number }): ReadingReport {
  const kikori = window.__kikori;
  const JP = "\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}ー々";
  // 1 文字ずつ、空白で区切った並び。3 文字以上続くものだけを拾う。2 文字の並びは、語の列挙と区別がつかない。
  const SPACED = new RegExp(`(?<![${JP}])(?:[${JP}][ \\u3000\\u00a0]+){2,}[${JP}](?![${JP}])`, "u");
  const HALF_KATAKANA = /[ｦ-ﾟ]{2,}/u;
  const MACHINE = /[①-⓿㈀-㏿Ⅰ-ⅿ]/u;
  const SYMBOL = /[→←↑↓⇒⇔※〜～■□●○◆◇★☆▶▷▼▽]|(?<=[^\s<>/])[／/](?=[^\s<>/\d])/u;
  const SYMBOL_ALL = /[→←↑↓⇒⇔※〜～■□●○◆◇★☆▶▷▼▽]/gu;
  const TEXT_ART = /\([^()\n]{0,6}[\^;・ω´`＾Д∀][^()\n]{0,8}\)|[★☆●○■□＿_＝=―ー\-]{4,}|[(（][笑泣汗怒][)）]/u;
  const DATE = /(?<![\d/.])\d{1,2}\/\d{1,2}(?![\d/])|\d{1,2}[:：]\d{2}\s*[〜～~\-]\s*\d{1,2}[:：]\d{2}/u;

  /** 要素が、日本語の、横書きの文章か。lang は、いちばん近い祖先のものに従う。 */
  const isTarget = (el: Element): boolean => {
    const lang = el.closest("[lang]")?.getAttribute("lang") ?? "";
    if (!/^ja\b/i.test(lang)) return false;
    return !getComputedStyle(el).writingMode.startsWith("vertical");
  };
  const whereOf = (el: Element): ReadingNote["where"] => {
    if (el.closest("h1, h2, h3, h4, h5, h6, [role='heading']")) return "heading";
    if (el.closest("a[href], [role='link']")) return "link";
    if (el.closest("button, [role='button'], input[type='button'], input[type='submit']")) return "button";
    return "body";
  };
  const clean = (value: string, max = 60): string => value.replace(/\s+/g, " ").trim().slice(0, max);
  // innerText と、子孫の文字の中身は、1 回の収集の中で要素ごとに 1 度だけ求める。
  // 文章の単位ごとに、親や兄弟の部分木を何度も読み直すと、大きなページで時間がかかる。収集の間に DOM は変わらない。
  const innerTexts = new Map<HTMLElement, string>();
  const innerTextOf = (el: HTMLElement): string => {
    let text = innerTexts.get(el);
    if (text === undefined) {
      text = el.innerText ?? "";
      innerTexts.set(el, text);
    }
    return text;
  };
  const JP_CHAR = new RegExp(`[${JP}]`, "u");
  const japaneseInside = new Map<Node, boolean>();
  /** 子孫の文字 (textContent) に、日本語の文字があるか */
  const hasJapanese = (node: Node): boolean => {
    let found = japaneseInside.get(node);
    if (found === undefined) {
      found = false;
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE ? JP_CHAR.test(child.nodeValue ?? "") : child.nodeType === Node.ELEMENT_NODE && hasJapanese(child)) {
          found = true;
          break;
        }
      }
      japaneseInside.set(node, found);
    }
    return found;
  };
  /** 子の要素に、空白で区切った並びがあるか */
  const spacedInChild = new Map<HTMLElement, boolean>();
  const hasSpacedChild = (scope: HTMLElement): boolean => {
    let found = spacedInChild.get(scope);
    if (found === undefined) {
      found = Array.from(scope.children).some((child) => child instanceof HTMLElement && SPACED.test(innerTextOf(child)));
      spacedInChild.set(scope, found);
    }
    return found;
  };

  const NUMERAL = /[0-9０-９〇一二三四五六七八九十百千万億兆]/u;
  /** 文字列の中の、語の切れ目の位置。単語分割が使えないときは null。 */
  const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("ja", { granularity: "word" }) : null;
  const wordCuts = (text: string): Set<number> | null => {
    if (!segmenter) return null;
    const cuts = new Set<number>([text.length]);
    for (const part of segmenter.segment(text)) cuts.add(part.index);
    return cuts;
  };

  const counts: Partial<Record<ReadingKind, number>> = {};
  const notes: ReadingNote[] = [];
  const truncated = new Set<"notes" | "reviews" | "candidates">();
  const seen = new Set<string>();
  // 1.3.2 の要確認にあたる種類は、ほかの種類と別の枠で数える。ほかの種類が先に多く並ぶページでも、要確認を落とさない。
  let reviews = 0;
  let memos = 0;
  const add = (kind: ReadingKind, el: Element, text: string, extra: { betweenKatakana?: true } = {}): void => {
    const key = `${kind} ${text}`;
    if (seen.has(key)) return;
    seen.add(key);
    counts[kind] = (counts[kind] ?? 0) + 1;
    if (kind === "spaced-characters" || kind === "broken-by-line-breaks") {
      if (reviews >= maxReviews) {
        truncated.add("reviews");
        return;
      }
      reviews++;
    } else {
      if (memos >= maxNotes || counts[kind]! > maxPerKind) {
        truncated.add("notes");
        return;
      }
      memos++;
    }
    notes.push({ kind, selector: kikori.selector(el), text: clean(text), where: whereOf(el), ...extra });
  };

  // 文字を直接持つ要素を、文章の単位として調べる。ルビの中と、読み上げられない部分は外す。
  const SKIP = "script, style, template, noscript, ruby, rt, rp, code, pre, kbd, samp, [aria-hidden='true']";
  const blocks: HTMLElement[] = [];
  const walker = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_TEXT);
  const owners = new Set<HTMLElement>();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || !(node.nodeValue ?? "").trim() || parent.closest(SKIP)) continue;
    if (owners.has(parent)) continue;
    owners.add(parent);
    if (kikori.isVisible(parent) && isTarget(parent)) blocks.push(parent);
  }
  let japanese = false;
  let symbolsInBody = 0;
  // 候補は、漢字が隣り合わないものと、隣り合うものに分けて集める。
  const plain: ReadingCandidate[] = [];
  const flagged: ReadingCandidate[] = [];
  const candidateKeys = new Set<string>();

  for (const el of blocks) {
    // この要素が直接持つ文字だけを見る。子の要素の文字は、その要素の番で見る。
    const own = Array.from(el.childNodes)
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.nodeValue ?? "")
      .join("");
    if (!new RegExp(`[${JP}\\uff66-\\uff9f]`, "u").test(own) && !hasJapanese(el)) continue;
    japanese = true;

    // 空白で区切った並びは、文字を 1 つずつ別の要素に入れていることもある。この要素と、その親の、見えている文章全体で調べる。
    // 子の要素にも同じ並びがあるなら、いちばん内側の要素の番で拾う。
    for (const scope of [el, el.parentElement]) {
      if (!(scope instanceof HTMLElement) || scope === document.body || !isTarget(scope)) continue;
      const spaced = SPACED.exec(innerTextOf(scope));
      if (spaced && !hasSpacedChild(scope)) {
        add("spaced-characters", scope, spaced[0]);
        break;
      }
    }

    // 改行で区切った並び。1 文字ずつ <br> で区切っているものと、カタカナの語の途中の <br>。
    if (el.querySelector(":scope > br")) {
      const parts: string[] = [];
      let current = "";
      for (const node of Array.from(el.childNodes)) {
        if (node.nodeName === "BR") {
          parts.push(current.trim());
          current = "";
        } else {
          current += node.textContent ?? "";
        }
      }
      parts.push(current.trim());
      const single = new RegExp(`^[${JP}]$`, "u");
      let run = 0;
      let longest = 0;
      for (const part of parts) {
        run = single.test(part) ? run + 1 : 0;
        longest = Math.max(longest, run);
      }
      if (longest >= 3) add("broken-by-line-breaks", el, parts.join(" / "));
      else {
        for (let i = 0; i + 1 < parts.length; i++) {
          if (/[\p{sc=Katakana}ー]$/u.test(parts[i]!) && /^[\p{sc=Katakana}ー]/u.test(parts[i + 1]!)) {
            // 住所や社名のように、別々のカタカナの語を行ごとに並べただけのこともある。語の途中かは決めずに、そのことを書き添える。
            add("broken-by-line-breaks", el, `${parts[i]!.slice(-8)} / ${parts[i + 1]!.slice(0, 8)}`, { betweenKatakana: true });
            break;
          }
        }
      }
    }

    const half = HALF_KATAKANA.exec(own);
    if (half) add("half-width-katakana", el, half[0]);
    const machine = MACHINE.exec(own);
    if (machine) add("machine-dependent", el, own.slice(Math.max(0, machine.index - 6), machine.index + 8));
    const art = TEXT_ART.exec(own);
    if (art) add("text-art", el, art[0]);
    const date = DATE.exec(own);
    if (date) add("abbreviated-date", el, date[0]);
    // 記号は、日本語の文章ではよく使われる。名前として読まれる場所にあるものだけを一覧にし、本文のものは数える。
    const where = whereOf(el);
    if (where === "body") symbolsInBody += (own.match(SYMBOL_ALL) ?? []).length;
    else {
      const symbol = SYMBOL.exec(own);
      if (symbol) add("symbol-as-word", el, own.slice(Math.max(0, symbol.index - 8), symbol.index + 9));
    }

    // 読みが複数ある語。語の切れ目に合うものだけを拾う。より長い語の一部 (大人気の「人気」) は拾わない。
    // 日本語は語の間に空白がないので、前後が漢字かどうかでは、語の切れ目は分からない。
    // 「今日人気の店」の「人気」や「12月1日」の「1日」は、漢字に続いていても 1 つの語である。
    // 切れ目は、ブラウザの単語分割 (Intl.Segmenter) で求める。使えないブラウザでは、前後が漢字のものを外す。
    // 送り仮名で終わる語 (行った) は、語の始まりだけを切れ目に合わせる。
    // 単語分割は「行ったら」を「行 / っ / たら」と分けるので、終わりは切れ目に合わない。
    const cuts = wordCuts(own);
    for (const { word, readings } of words) {
      let from = 0;
      for (;;) {
        const at = own.indexOf(word, from);
        if (at === -1) break;
        from = at + word.length;
        const before = own[at - 1] ?? "";
        const after = own[at + word.length] ?? "";
        const kanjiBefore = /\p{sc=Han}/u.test(before);
        const kanjiAfter = /\p{sc=Han}$/u.test(word) && /\p{sc=Han}/u.test(after);
        const endsInKanji = /\p{sc=Han}$/u.test(word);
        if (cuts ? !cuts.has(at) || (endsInKanji && !cuts.has(at + word.length)) : kanjiBefore || kanjiAfter) continue;
        // 数で始まる語は、前も数なら、別の数の一部である (二十一日の「一日」)。
        if (NUMERAL.test(word[0]!) && NUMERAL.test(before)) continue;
        const key = `${word} ${kikori.selector(el)}`;
        if (candidateKeys.has(key)) continue;
        candidateKeys.add(key);
        // 漢字が隣り合う語は、複合語の一部かもしれない (市場調査の「市場」)。決められないので、印を付けて残す。
        const beside = kanjiBefore || kanjiAfter;
        const list = beside ? flagged : plain;
        if (list.length >= maxCandidates) {
          truncated.add("candidates");
          continue;
        }
        list.push({
          word,
          readings,
          context: clean(own.slice(Math.max(0, at - 20), at + word.length + 20), 80),
          selector: kikori.selector(el),
          ...(beside ? { besideKanji: true as const } : {}),
        });
      }
    }
  }
  // 一覧には、漢字が隣り合わない候補を先に入れる。
  // 印の付いた候補は「人気商品」のような複合語が多い。先に入れると、上限までの枠を使い切ることがある。
  if (plain.length + flagged.length > maxCandidates) truncated.add("candidates");
  const candidates = [...plain, ...flagged].slice(0, maxCandidates);
  return { japanese, notes, counts, symbolsInBody, candidates, truncated: [...truncated] };
}
