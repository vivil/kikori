import type { Page } from "playwright";

/**
 * 見出しのように目立たせてあるのに、見出しとしてマークアップされていない文字 (1.3.1) の候補を集める。
 *
 * axe の p-as-heading は、後ろに同じ親の p が続く p しか見ない。div や span、表のセル、font の中の文字は拾えない。
 * ここでは、ページの本文の文字と比べて大きい、または太い短い文字のまとまりのうち、後ろに本文が続くものを候補にする。
 * 見出しかどうかは、文字の見た目からは決められない。標語、価格、数値なども候補に入るので、判断に回すだけにする。
 */

export interface PseudoHeadingCandidate {
  selector: string;
  text: string;
  /** 文字の大きさ (px)。まとまりの中でいちばん小さいもの */
  fontSize: number;
  /** 本文の文字の大きさに対する倍率 */
  sizeRatio: number;
  fontWeight: number;
  italic: boolean;
  /** ページの先頭からの位置 (px)。スクリーンショットで探すのに使う */
  top: number;
  left: number;
  /** 後ろに続く本文の最初の部分 */
  followedBy: string;
}

export interface PseudoHeadingReport {
  /** 本文の文字の大きさと太さ。見えている文字の、文字数で重みを付けた最頻値 */
  baseline: { fontSize: number; fontWeight: number };
  candidates: PseudoHeadingCandidate[];
  /** 上限で打ち切る前の候補の数 */
  total: number;
}

/** 返す候補の数の上限 */
const MAX_CANDIDATES = 20;

export async function probePseudoHeadings(page: Page): Promise<PseudoHeadingReport> {
  return page.evaluate(collectPseudoHeadings, MAX_CANDIDATES);
}

/** ブラウザ側で実行する。外側の変数は参照できない。 */
function collectPseudoHeadings(maxCandidates: number): PseudoHeadingReport {
  const kikori = window.__kikori;
  const SKIP_TEXT = ["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "OPTION", "TEXTAREA"];
  /** 中にあっても、中に含んでいても、候補にしない要素。見出しや、別の役割を持つ文字。 */
  const EXCLUDED =
    'h1, h2, h3, h4, h5, h6, [role="heading"], a, [role="link"], button, [role="button"], label, legend, caption, th, [role="columnheader"], [role="rowheader"], summary, input, select, textarea, [contenteditable=""], [contenteditable="true"], figcaption, nav, [role="navigation"]';
  const HEADING = 'h1, h2, h3, h4, h5, h6, [role="heading"]';
  const collapse = (value: string): string => value.replace(/\s+/g, " ").trim();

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

  // 文字の見た目は、文字を直接持つ要素の計算済みスタイルで測る。内側の font や span が大きさを変えていれば、それを使う。
  interface Part {
    node: Text;
    parent: Element;
    chars: number;
    size: number;
    weight: number;
    italic: boolean;
  }
  const runs: { owner: Element; parts: Part[] }[] = [];
  // body のない HTML の文書では、html の下を見る。
  const walker = document.createTreeWalker((document.body ?? (document.documentElement.localName === "html" ? document.documentElement : null)) as Node, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const parent = node.parentElement;
    const chars = collapse(node.textContent ?? "").length;
    if (!parent || chars === 0 || SKIP_TEXT.includes(parent.tagName) || !shown(parent)) continue;
    const style = getComputedStyle(parent);
    const part: Part = { node, parent, chars, size: parseFloat(style.fontSize) || 0, weight: parseInt(style.fontWeight, 10) || 400, italic: style.fontStyle !== "normal" };
    const owner = nearestBlock(parent);
    const last = runs[runs.length - 1];
    // 同じブロックの文字でも、間に別のブロックが挟まれば、別のまとまりにする。
    if (last?.owner === owner) last.parts.push(part);
    else runs.push({ owner, parts: [part] });
  }

  // 本文の大きさと太さ。文字数で重みを付けた最頻値。
  const mode = (pick: (part: Part) => number): number => {
    const counts = new Map<number, number>();
    for (const run of runs) for (const part of run.parts) counts.set(pick(part), (counts.get(pick(part)) ?? 0) + part.chars);
    let best = 0;
    let bestCount = -1;
    for (const [value, count] of counts) {
      if (count > bestCount) {
        best = value;
        bestCount = count;
      }
    }
    return best;
  };
  const baseSize = mode((part) => Math.round(part.size * 2) / 2);
  const baseWeight = mode((part) => part.weight);
  const baseItalic = mode((part) => (part.italic ? 1 : 0)) === 1;
  if (!baseSize) return { baseline: { fontSize: 0, fontWeight: baseWeight }, candidates: [], total: 0 };

  const prominent = (part: Part): boolean => {
    const ratio = part.size / baseSize;
    return ratio >= 1.4 || (ratio >= 1.15 && (part.weight - baseWeight >= 150 || (part.italic && !baseItalic)));
  };
  const textOf = (run: { parts: Part[] }): string => collapse(run.parts.map((part) => part.node.textContent ?? "").join(""));
  const isHeadingRun = (run: { parts: Part[] }): boolean => run.parts.some((part) => part.parent.closest(HEADING) !== null);
  /** まとまりの範囲に、候補から外す要素が重なっているか。中にある場合も、中に含む場合も外す。 */
  const touchesExcluded = (run: { owner: Element; parts: Part[] }): boolean => {
    if (run.parts.some((part) => part.parent.closest(EXCLUDED) !== null)) return true;
    const range = document.createRange();
    range.setStartBefore(run.parts[0]!.node);
    range.setEndAfter(run.parts[run.parts.length - 1]!.node);
    return Array.from(run.owner.querySelectorAll(EXCLUDED)).some((el) => range.intersectsNode(el));
  };
  // 文の終わり。句点、感嘆符、疑問符のあとに空白か終わりが来るところ。
  const sentenceEnds = (text: string): number => (text.match(/[.!?。！？](?=\s|$)|[。！？](?=.)/g) ?? []).length;
  const isBody = (run: { parts: Part[] }): boolean => {
    const chars = run.parts.reduce((n, part) => n + part.chars, 0);
    const bodyChars = run.parts.filter((part) => Math.abs(part.size / baseSize - 1) <= 0.15).reduce((n, part) => n + part.chars, 0);
    return bodyChars * 2 > chars;
  };

  const candidates: PseudoHeadingCandidate[] = [];
  let total = 0;
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i]!;
    const text = textOf(run);
    if (text.length < 2 || text.length > 120 || sentenceEnds(text) > 1) continue;
    if (!run.parts.every(prominent) || touchesExcluded(run)) continue;
    // 後ろの 5 つのまとまりのうちに、本文の大きさで、候補より長い文章があるか。目立つまとまりは飛ばし、本当の見出しで止める。
    let followedBy: string | null = null;
    for (let j = i + 1; j < runs.length && j <= i + 5; j++) {
      const next = runs[j]!;
      if (isHeadingRun(next)) break;
      if (next.parts.every(prominent)) continue;
      const nextText = textOf(next);
      if (isBody(next) && nextText.length > text.length) {
        followedBy = nextText;
        break;
      }
    }
    if (followedBy === null) continue;
    total++;
    if (candidates.length >= maxCandidates) continue;
    // まとまりがブロックの文字のすべてなら、ブロックを指す。ほかの文字も持つブロックなら、文字を直接持つ要素を指す。
    const whole = collapse((run.owner as HTMLElement).innerText ?? "") === text;
    const target = whole ? run.owner : run.parts[0]!.parent;
    const range = document.createRange();
    range.setStartBefore(run.parts[0]!.node);
    range.setEndAfter(run.parts[run.parts.length - 1]!.node);
    const rect = range.getBoundingClientRect();
    const smallest = run.parts.reduce((a, b) => (b.size < a.size ? b : a));
    candidates.push({
      selector: kikori.selector(target),
      text,
      fontSize: Math.round(smallest.size * 10) / 10,
      sizeRatio: Math.round((smallest.size / baseSize) * 100) / 100,
      fontWeight: smallest.weight,
      italic: smallest.italic,
      top: Math.round(rect.top + scrollY),
      left: Math.round(rect.left + scrollX),
      followedBy: followedBy.length > 160 ? `${followedBy.slice(0, 160).trimEnd()} …` : followedBy,
    });
  }
  return { baseline: { fontSize: baseSize, fontWeight: baseWeight }, candidates, total };
}
