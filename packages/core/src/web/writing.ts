import type { Page } from "playwright";

/**
 * 文章についてのレベル AAA の達成基準 (2.4.10、3.1.3、3.1.4、3.1.5) の判断材料を集める。
 *
 * どれも、内容を読まないと決められない。ここでは材料を集めるだけで、不適合も要確認も出さない。
 * - 2.4.10 は、文章が節に分かれているときに、節ごとの見出しを求める。
 *   https://www.w3.org/WAI/WCAG22/Understanding/section-headings.html
 * - 3.1.3 は、慣用句や専門用語の定義を知る手段を求める。
 *   https://www.w3.org/WAI/WCAG22/Understanding/unusual-words.html
 * - 3.1.4 は、略語の元の語句や意味を知る手段を求める。
 *   https://www.w3.org/WAI/WCAG22/Understanding/abbreviations.html
 * - 3.1.5 は、前期中等教育の水準を超える読む力が要る文章に、補足の内容かやさしい版を求める。
 *   https://www.w3.org/WAI/WCAG22/Understanding/reading-level.html
 */

export interface WritingSection {
  /** この区切りの先頭にある見出し。最初の見出しより前の文章では null */
  heading: { level: string; text: string; selector: string } | null;
  /** 見出しの下に続く段落の数 */
  paragraphs: number;
  characters: number;
  /** 段落ごとの書き出し */
  paragraphStarts: string[];
  startsTruncated: boolean;
}

export interface AbbreviationCandidate {
  text: string;
  occurrences: number;
  /** 最初に出てくる箇所の前後の文章 */
  firstContext: string;
  firstSelector: string;
  /** abbr 要素の title 属性。付いている箇所がなければ null */
  abbrTitle: string | null;
  /** 候補のすぐ後ろの括弧の中身か、候補が括弧の中にあるときは括弧の前の語句。occurrence は、何番目の箇所かを表す */
  nearParentheses: { text: string; occurrence: number } | null;
  /** 候補がリンクの中にあるときの、リンクの行き先 */
  linkedTo: string | null;
  /** 候補を用語にした定義リストがあるときの、その説明 */
  definition: string | null;
}

interface NamedLink {
  name: string;
  href: string;
}

export interface WritingReport {
  /** 文章として数えた段落の数と、その文字数 */
  paragraphs: number;
  characters: number;
  sections: WritingSection[];
  sectionsTruncated: boolean;
  /** 段落を HTML の順につないだ文章。長いときは途中で打ち切る */
  text: string;
  textTruncated: boolean;
  statistics: {
    sentences: number;
    /** 1 文あたりの語の数。空白で語を区切る文章だけ */
    wordsPerSentence: number | null;
    lettersPerWord: number | null;
    /** 1 文あたりの文字数と、かなと漢字のうち漢字の割合。日本語や中国語の文章だけ */
    charactersPerSentence: number | null;
    kanjiShare: number | null;
  };
  longestSentences: string[];
  abbreviations: AbbreviationCandidate[];
  abbreviationsTotal: number;
  definitions: {
    inlineDefinitions: { term: string; context: string }[];
    definitionLists: { term: string; definition: string }[];
    inPageLinks: { text: string; href: string; target: string }[];
    glossaryLinks: NamedLink[];
  };
  supplements: {
    summaryLinks: NamedLink[];
    illustrations: { selector: string; tag: string; name: string | null }[];
    illustrationsTotal: number;
    mediaElements: number;
  };
}

/**
 * 2.4.10 を判断に回す段落の数。節が 2 つあるには、段落が少なくとも 2 つ要る。
 * 段落が 2 つまでのページは、節に分けるほどの長さがないことが多いので、3 つからにする。
 * これより短いページを「該当しない」とは言わない。手動のままにする。
 */
const SECTIONED_WRITING_PARAGRAPHS = 3;

export async function probeWriting(page: Page): Promise<WritingReport> {
  return page.evaluate(collectWriting);
}

/**
 * 集めた材料から、判断待ちにする達成基準を決める。対象になる内容がないものは挙げない。
 * 文章が 1 段落でもあれば、語の使い方 (3.1.3) と読みやすさ (3.1.5) は問える。略語 (3.1.4) は、候補が見つかったときだけにする。
 */
export function writingCriteria(report: WritingReport): string[] {
  return [
    ...(report.paragraphs >= SECTIONED_WRITING_PARAGRAPHS ? ["2.4.10"] : []),
    ...(report.paragraphs > 0 ? ["3.1.3"] : []),
    ...(report.abbreviationsTotal > 0 ? ["3.1.4"] : []),
    ...(report.paragraphs > 0 ? ["3.1.5"] : []),
  ];
}

/** ブラウザ側で実行する。外側の変数は参照できない。 */
function collectWriting(): WritingReport {
  const kikori = window.__kikori;
  // ふりがな (ruby の rt) と、ふりがなに対応しないブラウザ向けの括弧 (rp) は、本文の文字ではない。数えると、語や文が読みで割れる。
  const SKIP_TEXT = ["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "OPTION", "TEXTAREA", "RT", "RP"];
  const HEADING = 'h1, h2, h3, h4, h5, h6, [role="heading"]';
  /** 文章の段落に数えない要素。操作部品、ナビゲーション、表の見出し、コードなど。 */
  const NOT_PROSE = 'nav, [role="navigation"], button, [role="button"], label, legend, select, th, caption, summary, code, pre, kbd, samp, var, [contenteditable=""], [contenteditable="true"]';
  /** 略語を探さない要素。コードの中の大文字は、略語ではなく識別子であることが多い。 */
  const NOT_WORDS = "code, pre, kbd, samp, var";
  const MAX_SECTIONS = 40;
  const MAX_STARTS = 8;
  const MAX_TEXT = 3000;
  const MAX_ABBREVIATIONS = 30;
  /** 前後の文章まで調べる候補の数。これを超えた候補は、数えるだけにする。 */
  const MAX_EXAMINED = 200;
  /** 候補の前後から取る文章の長さ */
  const CONTEXT = 400;
  const collapse = (value: string | null | undefined): string => (value ?? "").replace(/\s+/g, " ").trim();
  const clip = (value: string | null | undefined, max: number): string => collapse(value).slice(0, max);
  const CJK = /[぀-ヿ㐀-鿿]/g;
  /** 段落とみなす長さ。日本語や中国語の 1 文字は、2 文字分に数える。1 文に満たない短い文字を外すための目安。 */
  const PROSE_WEIGHT = 60;
  const weight = (text: string): number => text.length + (text.match(CJK)?.length ?? 0);

  const seen = new Map<Element, boolean>();
  const shown = (el: Element): boolean => {
    if (!seen.has(el)) seen.set(el, kikori.isVisible(el));
    return seen.get(el)!;
  };
  // いちばん近いブロック。display が inline や ruby で始まる値でも contents でもない要素か、float した要素。
  // inline-block や ruby (ふりがな) の要素は、文の中に並ぶので、段落を分けない。日本語のページは、改行の位置を整えるために文の一部を inline-block にすることがある。
  const owners = new Map<Element, Element>();
  const nearestBlock = (el: Element): Element => {
    const known = owners.get(el);
    if (known) return known;
    let cur = el;
    while (cur !== document.body && cur.parentElement) {
      const style = getComputedStyle(cur);
      if (!(/^(inline|ruby)/.test(style.display) || style.display === "contents") || style.float !== "none") break;
      cur = cur.parentElement;
    }
    owners.set(el, cur);
    return cur;
  };

  // 2.4.10: 見えている文章を、見出しごとに HTML の順で区切る。
  interface Run {
    block: Element;
    parts: string[];
    section: number;
  }
  const sections: { heading: WritingSection["heading"]; runs: Run[] }[] = [{ heading: null, runs: [] }];
  const runs: Run[] = [];
  // 3.1.4: 略語の候補。大文字が 2 つ以上ある語と、1 文字ごとにピリオドを打った語。
  // 後読みを使えないブラウザがあるので、前の 1 文字は一致に含めて、位置をずらす。
  const ABBREVIATION = /(^|[^A-Za-z0-9.])(?:([A-Z][A-Z0-9&]*[A-Z0-9])s?|((?:[A-Za-z]\.){2,}))(?![A-Za-z0-9])/g;
  /**
   * 全角の英数字 (ＷＣＡＧ) も略語として拾えるよう、全角と半角の形の文字 (U+FF00 から U+FFEF) だけを NFKC で正規化した文字列で探す。
   * ™ や № のような記号は、NFKC では TM や No になるが、略語ではない。記号は正規化せず、語の区切りとして残す。
   * 1 文字ずつ正規化し、正規化した文字列の位置から、元の文字列の位置を引けるようにする。
   */
  const normalize = (value: string): { text: string; origin: number[] } => {
    let text = "";
    const origin: number[] = [];
    for (let i = 0; i < value.length; ) {
      const code = value.codePointAt(i) ?? 0;
      const size = code > 0xffff ? 2 : 1;
      const original = value.slice(i, i + size);
      const piece = code >= 0xff00 && code <= 0xffef ? original.normalize("NFKC") : original;
      text += piece;
      for (let k = 0; k < piece.length; k++) origin.push(i);
      i += size;
    }
    origin.push(value.length);
    return { text, origin };
  };
  /**
   * 大文字だけで書いた英語の文の範囲。そうした文の語は、略語の並びではない。
   * かなや漢字、文の終わりで区切った英字の並びごとに決める。日本語の文に混じる略語 (本サイトは WCAG と ARIA に従う) は、文全体では大文字の語だけになるが、略語である。
   */
  const SEGMENT = /(?:[^.!?\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff]|[.!?](?=[^\s\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff]))+[.!?]*/g;
  const shoutingSpans = (text: string): [number, number][] => {
    const spans: [number, number][] = [];
    for (const segment of text.matchAll(SEGMENT)) {
      const latin = segment[0].match(/[A-Za-z]{2,}/g) ?? [];
      if (latin.length >= 3 && latin.every((word) => word === word.toUpperCase())) spans.push([segment.index, segment.index + segment[0].length]);
    }
    return spans;
  };
  /** 39 までのローマ数字。章や世代の番号で、略語ではない。 */
  const ROMAN = /^X{0,3}(?:IX|IV|V?I{0,3})$/;
  interface Found {
    text: string;
    occurrences: number;
    first: { block: Element; before: string; after: string };
    abbrTitle: string | null;
    nearParentheses: { text: string; occurrence: number } | null;
    linkedTo: string | null;
    /** ナビゲーションやボタンではなく、文章の中に出てくるか */
    inProse: boolean;
  }
  const found = new Map<string, Found>();
  /** 前後の文章を調べなかった候補 */
  const uncounted = new Set<string>();
  // 前後の文章は、同じブロックの中から、決まった長さだけ取る。ブロック全体を読むと、大きなブロックに候補が多いページで時間がかかる。
  const beside = (block: Element, node: Node, forward: boolean): string => {
    const near = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    near.currentNode = node;
    let text = "";
    for (let steps = 0; steps < 60 && text.length < CONTEXT; steps++) {
      const next = forward ? near.nextNode() : near.previousNode();
      if (!next) break;
      // スクリプトの中身と、複数行の入力欄に入っている値は、文章ではない。
      if (SKIP_TEXT.includes(next.parentElement?.tagName ?? "")) continue;
      text = forward ? text + (next.textContent ?? "") : (next.textContent ?? "") + text;
    }
    return text;
  };
  const around = (block: Element, node: Node, start: number, end: number): { before: string; after: string } => {
    const value = node.textContent ?? "";
    const head = value.slice(0, start);
    const tail = value.slice(end);
    return {
      before: (head.length < CONTEXT ? beside(block, node, false) + head : head).slice(-CONTEXT),
      after: (tail.length < CONTEXT ? tail + beside(block, node, true) : tail).slice(0, CONTEXT),
    };
  };
  // 2.4.10: 見出しが上限を超えたあとの文章は、どの区切りにも入れない。最後の区切りに足すと、別の節の段落が 1 つの見出しの下に並んでしまう。
  let overflow = false;

  const walker = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as Element;
      if (!el.matches(HEADING) || !shown(el)) continue;
      if (sections.length > MAX_SECTIONS) overflow = true;
      else {
        // 水準は、正の整数の aria-level、なければ h1 から h6 の数字、どちらもなければ 2 (WAI-ARIA 1.2 の heading)。
        const ariaLevel = el.getAttribute("aria-level") ?? "";
        const level = /^\s*[1-9]\d*\s*$/.test(ariaLevel) ? String(Number(ariaLevel)) : /^H[1-6]$/.test(el.tagName) ? el.tagName.slice(1) : "2";
        sections.push({ heading: { level, text: clip((el as HTMLElement).innerText, 80), selector: kikori.selector(el) }, runs: [] });
      }
      continue;
    }
    const parent = node.parentElement;
    const value = node.textContent ?? "";
    if (!parent || SKIP_TEXT.includes(parent.tagName) || parent.closest("rt, rp") || !value.trim() || !shown(parent)) continue;

    if (!parent.closest(NOT_WORDS)) {
      const normalized = normalize(value);
      const shouting = shoutingSpans(normalized.text);
      for (const match of normalized.text.matchAll(ABBREVIATION)) {
        const text = match[2] ?? match[3]!;
        if (match[2] && ((text.match(/[A-Z]/g)?.length ?? 0) < 2 || ROMAN.test(text))) continue;
        const at = match.index + match[1]!.length;
        if (shouting.some(([from, to]) => at >= from && at < to)) continue;
        // 前後の文章は、元の文字列から取る。
        const start = normalized.origin[at]!;
        const end = normalized.origin[at + text.length]!;
        let entry = found.get(text);
        if (!entry && found.size >= MAX_EXAMINED) {
          uncounted.add(text);
          continue;
        }
        const block = nearestBlock(parent);
        if (!entry) {
          entry = { text, occurrences: 0, first: { block, ...around(block, node, start, end) }, abbrTitle: null, nearParentheses: null, linkedTo: null, inProse: false };
          found.set(text, entry);
        }
        entry.occurrences++;
        entry.inProse ||= !parent.closest(HEADING) && !parent.closest(NOT_PROSE);
        entry.abbrTitle ??= collapse(parent.closest("abbr[title], acronym[title]")?.getAttribute("title")) || null;
        entry.linkedTo ??= parent.closest("a[href]")?.getAttribute("href") ?? null;
        // 元の語句を括弧で添える書き方を探す。最初の 5 か所まで。
        if (!entry.nearParentheses && entry.occurrences <= 5) {
          const { before, after } = entry.occurrences === 1 ? entry.first : around(block, node, start, end);
          const following = /^s?\s*[(（]([^)）]{2,80})[)）]/.exec(after);
          const inside = /[(（]\s*$/.test(before) && /^s?\s*[)）]/.test(after);
          if (following) entry.nearParentheses = { text: collapse(following[1]), occurrence: entry.occurrences };
          else if (inside) entry.nearParentheses = { text: collapse(before.replace(/[(（]\s*$/, "")).slice(-80), occurrence: entry.occurrences };
        }
      }
    }

    if (parent.closest(HEADING) || parent.closest(NOT_PROSE)) continue;
    const block = nearestBlock(parent);
    const section = overflow ? -1 : sections.length - 1;
    const last = runs[runs.length - 1];
    if (last && last.block === block && last.section === section) last.parts.push(value);
    else runs.push({ block, parts: [value], section });
  }

  const paragraphs = runs.map((run) => ({ ...run, text: collapse(run.parts.join("")) })).filter((run) => weight(run.text) >= PROSE_WEIGHT);
  const outline: WritingSection[] = sections
    .map((section, index) => {
      const own = paragraphs.filter((run) => run.section === index);
      return {
        heading: section.heading,
        paragraphs: own.length,
        characters: own.reduce((sum, run) => sum + run.text.length, 0),
        paragraphStarts: own.slice(0, MAX_STARTS).map((run) => run.text.slice(0, 70)),
        startsTruncated: own.length > MAX_STARTS,
      };
    })
    // 見出しのない先頭の区切りは、文章があるときだけ残す。
    .filter((section) => section.heading !== null || section.paragraphs > 0);

  // 3.1.5: 文と語の長さ。読解の水準そのものではなく、目安として返す。
  const whole = paragraphs.map((run) => run.text).join("\n");
  const sample = whole.slice(0, 20000);
  const sentences = sample
    .replace(/([.!?])\s+/g, "$1\n")
    .replace(/([。！？])/g, "$1\n")
    .split("\n")
    .map((sentence) => sentence.trim())
    .filter((sentence) => /[A-Za-zÀ-ɏ぀-ヿ㐀-鿿]/.test(sentence));
  const words = sample.match(/[A-Za-zÀ-ɏ]+(?:['’-][A-Za-zÀ-ɏ]+)*/g) ?? [];
  const letters = words.reduce((sum, word) => sum + word.length, 0);
  const cjk = sample.match(CJK)?.length ?? 0;
  const kanji = sample.match(/[㐀-鿿]/g)?.length ?? 0;
  const spaced = letters >= cjk;
  const round = (value: number): number => Math.round(value * 10) / 10;
  const count = Math.max(1, sentences.length);

  const dts = Array.from((document.body ?? document.documentElement).querySelectorAll<HTMLElement>("dl dt")).filter((dt) => shown(dt));
  const definitionOf = (dt: HTMLElement): string => {
    let next = dt.nextElementSibling;
    while (next && next.tagName === "DT") next = next.nextElementSibling;
    return next?.tagName === "DD" ? clip(kikori.wordsOf(next), 120) : "";
  };
  const wordIn = (text: string, word: string): boolean => normalize(text).text.split(/[^A-Za-z0-9.&]+/).includes(word);

  const links = Array.from((document.body ?? document.documentElement).querySelectorAll<HTMLAnchorElement>("a[href]")).filter((a) => shown(a));
  const named = (pattern: RegExp, max: number): NamedLink[] =>
    links
      .map((a) => ({ name: clip(a.getAttribute("aria-label")?.trim() || a.innerText, 80), href: a.getAttribute("href") ?? "" }))
      .filter((link) => pattern.test(link.name) || pattern.test(link.href))
      .slice(0, max);
  const GLOSSARY = /glossar|dictionar|definition|abbreviation|acronym|terminolog|用語|略語|辞書|辞典|語句の説明/i;
  const SUMMARY = /summar|easy[\s-]?read|plain[\s-]?(language|english)|simple version|in brief|overview|要約|概要|まとめ|やさしい|かんたん|あらまし/i;

  const pictures = Array.from((document.body ?? document.documentElement).querySelectorAll<HTMLElement>("img, svg, canvas, [role='img']")).filter((el) => {
    if (!shown(el) || el.parentElement?.closest("svg, [role='img']")) return false;
    const rect = el.getBoundingClientRect();
    // 小さな絵はアイコンで、文章の内容を説明する図ではない。
    return rect.width >= 100 && rect.height >= 100;
  });

  return {
    paragraphs: paragraphs.length,
    characters: whole.length,
    sections: outline.slice(0, MAX_SECTIONS),
    sectionsTruncated: overflow || outline.length > MAX_SECTIONS,
    text: whole.slice(0, MAX_TEXT),
    textTruncated: whole.length > MAX_TEXT,
    statistics: {
      sentences: sentences.length,
      wordsPerSentence: spaced && words.length > 0 ? round(words.length / count) : null,
      lettersPerWord: spaced && words.length > 0 ? round(letters / words.length) : null,
      charactersPerSentence: !spaced && cjk > 0 ? round(sample.replace(/\s/g, "").length / count) : null,
      kanjiShare: !spaced && cjk > 0 ? Math.round((kanji / cjk) * 100) / 100 : null,
    },
    longestSentences: [...sentences].sort((a, b) => b.length - a.length).slice(0, 3).map((sentence) => sentence.slice(0, 300)),
    // 件数を絞るときは、文章の中に出てくる候補を先に残す。メニューの語で枠が埋まらないようにする。
    abbreviations: [...found.values()].filter((entry) => entry.inProse).concat([...found.values()].filter((entry) => !entry.inProse)).slice(0, MAX_ABBREVIATIONS).map((entry) => {
      const before = collapse(entry.first.before);
      const after = collapse(entry.first.after);
      const dt = dts.find((each) => wordIn(collapse(each.textContent), entry.text));
      return {
        text: entry.text,
        occurrences: entry.occurrences,
        firstContext: `${before.slice(-70)}${/\s$/.test(entry.first.before) ? " " : ""}${entry.text}${/^\s/.test(entry.first.after) ? " " : ""}${after.slice(0, 70)}`.trim(),
        firstSelector: kikori.selector(entry.first.block),
        abbrTitle: entry.abbrTitle,
        nearParentheses: entry.nearParentheses,
        linkedTo: entry.linkedTo,
        definition: (dt ? definitionOf(dt) : "") || null,
      };
    }),
    abbreviationsTotal: found.size + uncounted.size,
    definitions: {
      inlineDefinitions: Array.from((document.body ?? document.documentElement).querySelectorAll<HTMLElement>("dfn"))
        .filter((el) => shown(el))
        .slice(0, 20)
        .map((el) => ({ term: clip(el.getAttribute("title") ?? el.innerText, 60), context: clip(kikori.wordsOf(nearestBlock(el.parentElement ?? el)), 200) })),
      definitionLists: dts.slice(0, 30).map((dt) => ({ term: clip(kikori.wordsOf(dt), 60), definition: definitionOf(dt) })),
      // 文章の中から、同じページの定義へ張ったリンク。
      inPageLinks: links
        .filter((a) => (a.getAttribute("href") ?? "").startsWith("#") && a.getAttribute("href") !== "#" && !a.closest(NOT_PROSE))
        .slice(0, 20)
        .map((a) => {
          const href = a.getAttribute("href")!;
          let target: Element | null = null;
          try {
            target = document.getElementById(decodeURIComponent(href.slice(1)));
          } catch {
            target = null;
          }
          const described = target?.tagName === "DT" ? `${collapse(kikori.wordsOf(target))}: ${definitionOf(target as HTMLElement)}` : kikori.wordsOf(target);
          return { text: clip(a.innerText, 60), href, target: clip(described, 120) };
        }),
      glossaryLinks: named(GLOSSARY, 10),
    },
    supplements: {
      summaryLinks: named(SUMMARY, 10),
      illustrations: pictures.slice(0, 8).map((el) => ({
        selector: kikori.selector(el),
        tag: el.tagName.toLowerCase(),
        // 空や空白だけの aria-label は、名前にならない (accname 1.2)。
        name: collapse(el.getAttribute("aria-label")?.trim() || (el.getAttribute("alt") ?? el.querySelector(":scope > title")?.textContent)) || null,
      })),
      illustrationsTotal: pictures.length,
      mediaElements: Array.from((document.body ?? document.documentElement).querySelectorAll("video, audio")).filter((el) => shown(el)).length,
    },
  };
}
