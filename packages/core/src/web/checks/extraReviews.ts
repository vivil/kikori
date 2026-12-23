import type { Frame, Page } from "playwright";
import { criterion } from "../../criteria.js";
import { tr } from "../../i18n.js";
import { SC, summarize, type CheckResult, type Finding } from "../../types.js";
import { holdNavigations, withPage } from "../page.js";
import { getWebSettings } from "../settings.js";
import { closeSocketsBeforeActing, probeCharacterKeys } from "./interaction.js";

export interface ExtraReviewsOptions {
  url: string;
  width?: number;
  height?: number;
  waitForSelector?: string;
  waitMs?: number;
}

/** 文字の書き換わりを見はじめるまでの時間。2.2.2 が問題にするのは、5 秒を超えて続く変化。 */
const WATCH_AFTER_MS = 5000;
/** 文字の書き換わりを見る長さ。1 秒おき、2 秒おきの書き換えを拾える長さにする。 */
const WATCH_FOR_MS = 2500;
/** check_interaction が試さない、記号のキー。 */
const SYMBOL_KEYS = [..."+-=[];',.\\`!@#$%^&*()_{}|:\"<>~"];
/** WebSocket を閉じたあと、ページが書き換わらないかを見る長さ */
const QUIET_WATCH_MS = 1500;
const MAX_REPORTED = 5;
const MAX_FRAMES = 30;

interface FrameFacts {
  selector: string;
  /** 支援技術に伝わる名前。参照先、aria-label、title の順に採る */
  name: string;
  tabindex: number | null;
  hidden: boolean;
  /** 操作の対象から外れているか */
  inert: boolean;
  url: string;
  /** 中に表示されている文章 */
  text: string;
  /** 中にある、キーボードで操作できる要素の数 */
  focusable: number;
  /** 入れ子の深さ。1 は、ページに直接置かれたフレーム */
  depth: number;
}

/**
 * 既定の検査が見ていないところを調べる。出すのは要確認までで、不適合は出さない。
 * - 同じ名前で中身の違う iframe (4.1.2)
 * - tabindex が負で、中に操作できる要素がある iframe (2.1.1)
 * - ARIA で作った表の、どのセルにも結び付かない見出しセル (1.3.1)
 * - 読み込みから 5 秒を過ぎても書き換わり続ける文字 (2.2.2)
 * - 記号のキーだけで動くショートカット (2.1.4)
 */
export async function checkExtraReviews(options: ExtraReviewsOptions): Promise<CheckResult> {
  const viewport = { width: options.width ?? 1280, height: options.height ?? 720 };
  return withPage({ ...options, check: "extra_reviews", viewport, mustStay: true, holdMoves: "quiet" }, async (page) => {
    const findings: Finding[] = [];
    const notes: string[] = [];

    // キーを試す間は、ページの移動と、GET 以外の通信を止める。サーバー側のデータは変えない。
    page.on("popup", (popup) => void popup.close().catch(() => undefined));
    const navigations = (await holdNavigations(page, { blockWrites: true })).attempts;
    // 開いている WebSocket は、キーを試す直前まで閉じない。閉じると「再接続しています」のような表示が現れ、文字の書き換わりとして拾うため。

    // 文字の書き換わりは、ほかの調べものより先に見はじめる。待つ間に、読むだけの調べものを済ませる。
    await page.evaluate(startTextWatch, WATCH_AFTER_MS);
    const started = Date.now();

    const { facts: frames, cut: framesCut } = await collectFrames(page);
    const judged = judgeFrames(frames);
    findings.push(...judged.findings);
    notes.push(...judged.notes);
    // 上限で調べずに残したフレームがあるときだけ書く。ちょうど上限の数なら、すべて調べている。
    if (framesCut) notes.push(tr(`iframe は、先頭の ${MAX_FRAMES} 個だけを調べました。`, `Only the first ${MAX_FRAMES} iframes were looked at.`));

    // 上限を 1 件超えて集め、超えたかどうかを補足に書く。
    const headers = await page.evaluate(collectUnassignedHeaders, MAX_REPORTED + 1);
    if (headers.length > MAX_REPORTED) {
      notes.push(
        tr(
          `ARIA で作った表で、どのセルにも結び付かない見出しセルが ${MAX_REPORTED} 件を超えたので、先頭の ${MAX_REPORTED} 件だけを報告しています。`,
          `More than ${MAX_REPORTED} header cells in tables built with ARIA have no cell assigned to them; only the first ${MAX_REPORTED} are reported.`,
        ),
      );
    }
    for (const header of headers.slice(0, MAX_REPORTED)) {
      findings.push({
        sc: criterion("1.3.1"),
        severity: "review",
        selector: header.selector,
        message: tr(
          `見出しセル「${header.text}」(${header.role}) に結び付くセルが、表の中に見当たりません。${header.role === "columnheader" ? "同じ列" : "同じ行"}にデータのセルがあるか、行や列の組み立てが意図どおりかを確認してください。`,
          `No cell in the table is assigned to the header cell "${header.text}" (${header.role}). Check that there is a data cell in the same ${header.role === "columnheader" ? "column" : "row"}, and that the rows and columns are built as intended.`,
        ),
        details: { role: header.role, text: header.text, table: header.table },
      });
    }

    await page.waitForTimeout(Math.max(0, WATCH_AFTER_MS + WATCH_FOR_MS - (Date.now() - started)));
    const watched = await page.evaluate(stopTextWatch, MAX_REPORTED);
    if (watched.total > MAX_REPORTED) {
      notes.push(
        tr(
          `読み込みから 5 秒を過ぎてから書き換わった文字が ${watched.total} か所あり、先頭の ${MAX_REPORTED} か所だけを報告しています。`,
          `Text was rewritten more than 5 seconds after load in ${watched.total} places; only the first ${MAX_REPORTED} are reported.`,
        ),
      );
    }
    for (const changed of watched.changed) {
      findings.push({
        sc: SC.pauseStopHide,
        severity: "review",
        selector: changed.selector,
        // 見ている間に 1 回だけ変わったものは、遅れて読み込んだ内容かもしれない。書き換わり続けているとは言わない。
        message:
          changed.changes > 1
            ? tr(
                `読み込みから 5 秒を過ぎても、この部分の文字が書き換わり続けています (${WATCH_FOR_MS / 1000} 秒の間に ${changed.changes} 回)。ほかの内容と並んで表示される場合は、一時停止、停止、非表示のいずれかの手段があるか確認してください。`,
                `The text of this part is still being rewritten more than 5 seconds after load (${changed.changes} times in ${WATCH_FOR_MS / 1000} seconds). If it is shown alongside other content, check that it can be paused, stopped or hidden.`,
              )
            : tr(
                `読み込みから 5 秒を過ぎてから、この部分の文字が書き換わりました (${WATCH_FOR_MS / 1000} 秒の間に 1 回)。遅れて読み込んだ内容が 1 回だけ入ったのか、自動で更新し続けているのかは、分かりません。自動で更新し続け、ほかの内容と並んで表示される場合は、一時停止、停止、非表示、更新の頻度を変えるいずれかの手段があるか確認してください。`,
                `The text of this part was rewritten more than 5 seconds after load (once in ${WATCH_FOR_MS / 1000} seconds). Whether content that loaded late came in once, or the part keeps updating, is not known. If it keeps updating and is shown alongside other content, check that it can be paused, stopped, hidden, or set to update less often.`,
              ),
        details: { detectedBy: "text-changes", changes: changed.changes, text: changed.text },
      });
    }

    // 記号のキー。ひとりでに書き換わるページでは、変化がキーのせいかどうかを見分けられないので、試さない。
    let reacted: string[] = [];
    /** 実際に押した記号のキーの数。試さなかったときは 0 */
    let symbolKeysTried = 0;
    if (watched.mutations > 0) {
      notes.push(
        tr(
          "見ている間に、ページがひとりでに書き換わったので、記号のキーのショートカットは調べていません。キーによる変化と見分けられないためです。",
          "The page rewrote itself while it was watched, so shortcuts on symbol keys were not looked at: a change caused by a key could not be told apart.",
        ),
      );
    } else {
      // キーを押す直前に WebSocket を閉じる。ログイン状態を読み込んでいるときは、試す間の通信をすべて止める。
      await closeSocketsBeforeActing(page, getWebSettings().storageState !== null);
      // 閉じたあとも書き換わり続けるなら (再接続までの秒読みなど)、キーによる変化と見分けられないので、試さない。
      if ((await page.evaluate(countMutations, QUIET_WATCH_MS)) > 0) {
        notes.push(
          tr(
            "WebSocket を閉じたあと、キーを試す前に、ページが書き換わりました。キーによる変化と見分けられないので、記号のキーのショートカットは調べていません。",
            "After WebSocket connections were closed and before any key was tried, the page was rewritten. A change caused by a key could not be told apart, so shortcuts on symbol keys were not looked at.",
          ),
        );
      } else {
        reacted = await probeCharacterKeys(page, navigations, SYMBOL_KEYS);
        symbolKeysTried = SYMBOL_KEYS.length;
      }
    }
    if (reacted.length > 0) {
      findings.push({
        sc: SC.characterKeyShortcuts,
        severity: "review",
        selector: "html",
        message: tr(
          `記号のキー (${reacted.slice(0, 12).join(" ")}) を押しただけで画面が変化しました。1 文字のショートカットがある場合は、無効にするか、修飾キーつきに変える手段が必要です。`,
          `Pressing a symbol key alone (${reacted.slice(0, 12).join(" ")}) changed the page. If there are single-character shortcuts, a way to turn them off or remap them to include a modifier key is required.`,
        ),
        details: { keys: reacted },
      });
    }

    return {
      check: "extra_reviews",
      url: options.url,
      viewport,
      summary: summarize(findings),
      findings,
      // 見ているのは一部の形だけ。指摘がなくても、その達成基準を調べたとは言わない。
      checked: [],
      data: { frames: frames.length, symbolKeysTried },
      ...(notes.length > 0 ? { notes } : {}),
    };
  });
}

/** ページの中のフレームを、入れ子のものも含めて調べる。cut は、上限に達したために調べなかったフレームがあるか。 */
async function collectFrames(page: Page): Promise<{ facts: FrameFacts[]; cut: boolean }> {
  const depthOf = (frame: Frame): number => {
    let depth = 0;
    for (let cur: Frame | null = frame; cur && cur !== page.mainFrame(); cur = cur.parentFrame()) depth++;
    return depth;
  };
  const facts: FrameFacts[] = [];
  let cut = false;
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    if (facts.length >= MAX_FRAMES) {
      cut = true;
      break;
    }
    try {
      const element = await frame.frameElement();
      const outer = await element.evaluate((node) => {
        const el = node as HTMLElement;
        const squeeze = (value: string | null | undefined): string => (value ?? "").replace(/\s+/g, " ").trim();
        // フレームの中のフレームには、共通の関数を入れていない。そこでは、同じ文書の中の参照だけを、そのまま読む。
        const named = window.__kikori
          ? window.__kikori.ariaName(el)
          : squeeze((el.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => (id ? (el.ownerDocument.getElementById(id)?.textContent ?? "") : "")).join(" ")) || squeeze(el.getAttribute("aria-label"));
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        const tabindex = el.getAttribute("tabindex");
        // ページのいちばん外からたどれる形にはできないので、フレームの中での位置を書く。
        // :nth-of-type は、文書全体の番号ではなく、同じ親の兄弟の中の番号である。文書全体の番号は、どの要素も指さない。
        const selectorOf = (node: Element): string => {
          if (node.id) {
            const id = `#${CSS.escape(node.id)}`;
            try {
              if (node.ownerDocument.querySelectorAll(id).length === 1) return id;
            } catch {
              // id をセレクタにできないときは、道筋で指す。
            }
          }
          const parent = node.parentElement;
          const tag = node.tagName.toLowerCase();
          const siblings = parent ? Array.from(parent.children).filter((child) => child.tagName === node.tagName) : [];
          const part = siblings.length > 1 ? `${tag}:nth-of-type(${siblings.indexOf(node) + 1})` : tag;
          if (!parent || parent === node.ownerDocument.documentElement) return part;
          return `${selectorOf(parent)} > ${part}`;
        };
        return {
          selector: window.__kikori?.selector(el) ?? selectorOf(el),
          name: (named || squeeze(el.getAttribute("title"))).slice(0, 120),
          tabindex: tabindex !== null && /^-?\d+$/.test(tabindex.trim()) ? Number(tabindex) : null,
          // 1px しかないフレームは、利用者に見せるためのものではない。
          hidden: el.clientWidth < 2 || el.clientHeight < 2 || rect.width <= 0 || style.display === "none" || style.visibility !== "visible" || el.closest("[aria-hidden='true']") !== null,
          // inert の中と、開いているモーダルダイアログの外は、操作の対象から外れている。
          inert: el.closest("[inert]") !== null || Array.from(el.ownerDocument.querySelectorAll("dialog")).some((dialog) => dialog.matches(":modal") && !dialog.contains(el)),
        };
      });
      const inner = await frame.evaluate(() => {
        const shown = (el: Element): boolean => {
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return rect.width > 0 && rect.height > 0 && style.visibility === "visible" && style.display !== "none";
        };
        const CONTROLS = "a[href], button:not([disabled]), input:not([type='hidden']):not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, audio[controls], video[controls], [contenteditable=''], [contenteditable='true'], [tabindex]";
        const focusable = Array.from(document.querySelectorAll<HTMLElement>(CONTROLS)).filter((el) => shown(el) && el.tabIndex >= 0).length;
        // フレームの中には、共通の関数を入れていない。
        return { text: `${document.title} ${(document.body?.innerText ?? "").replace(/\s+/g, " ").trim()}`.slice(0, 5000), focusable };
      });
      facts.push({ ...outer, ...inner, url: frame.url(), depth: depthOf(frame) });
    } catch {
      // 読み込みの途中で消えたフレームや、中を読めないフレームは数えない。
    }
  }
  return { facts, cut };
}

function judgeFrames(frames: FrameFacts[]): { findings: Finding[]; notes: string[] } {
  const findings: Finding[] = [];
  const notes: string[] = [];
  const seen = frames.filter((frame) => !frame.hidden);

  // 同じ名前のフレームは、同じ目的のものとして読み上げられる。中身が違えば、名前で見分けられない。
  const byName = new Map<string, FrameFacts[]>();
  for (const frame of seen) {
    if (!frame.name) continue;
    const key = frame.name.toLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), frame]);
  }
  // srcdoc などの about: の URL は、どのフレームでも同じなので、中身の違いだけで比べる。
  const differing = [...byName.values()].filter((group) => group.some((frame) => (frame.url !== group[0]!.url || frame.url.startsWith("about:")) && frame.text !== group[0]!.text));
  if (differing.length > MAX_REPORTED) {
    notes.push(
      tr(
        `同じ名前で中身の違う iframe の組が ${differing.length} 組あり、先頭の ${MAX_REPORTED} 組だけを報告しています。`,
        `${differing.length} groups of iframes share a name but differ in content; only the first ${MAX_REPORTED} are reported.`,
      ),
    );
  }
  for (const group of differing.slice(0, MAX_REPORTED)) {
    findings.push({
      sc: criterion("4.1.2"),
      severity: "review",
      selector: group[0]!.selector,
      message: tr(
        `「${group[0]!.name}」という同じ名前の iframe が ${group.length} 個あり、中身が違います。名前だけでは見分けられないので、それぞれの目的が同じかどうかを確認し、違うなら名前を変えてください。`,
        `${group.length} iframes share the name "${group[0]!.name}", and their content differs. They cannot be told apart by name, so check whether they serve the same purpose, and give them different names if they do not.`,
      ),
      details: { name: group[0]!.name, frames: group.map((frame) => ({ selector: frame.selector, url: frame.url, depth: frame.depth })) },
    });
  }

  // tabindex が負の iframe は、中の要素ごと Tab キーの順路から外すブラウザがある。
  const outOfOrder = seen.filter((each) => !each.inert && each.tabindex !== null && each.tabindex < 0 && each.focusable > 0);
  if (outOfOrder.length > MAX_REPORTED) {
    notes.push(
      tr(
        `tabindex が負の iframe で、中にキーボードで操作できる要素があるものが ${outOfOrder.length} 個あり、先頭の ${MAX_REPORTED} 個だけを報告しています。`,
        `${outOfOrder.length} iframes with a negative tabindex hold elements that take keyboard focus; only the first ${MAX_REPORTED} are reported.`,
      ),
    );
  }
  for (const frame of outOfOrder.slice(0, MAX_REPORTED)) {
    findings.push({
      sc: criterion("2.1.1"),
      severity: "review",
      selector: frame.selector,
      message: tr(
        `この iframe は tabindex が ${frame.tabindex} で、中にキーボードで操作できる要素が ${frame.focusable} 個あります。ブラウザによっては、中の要素に Tab キーで移れません。キーボードだけで操作できるか確認してください。`,
        `This iframe has tabindex ${frame.tabindex} and holds ${frame.focusable} element(s) that take keyboard focus. In some browsers the Tab key cannot reach them. Check that they can be operated with the keyboard alone.`,
      ),
      details: { tabindex: frame.tabindex, focusable: frame.focusable, url: frame.url },
    });
  }
  return { findings, notes };
}

/** ブラウザ側で実行する。ms ミリ秒の間に起きた DOM の変化を数える。 */
async function countMutations(ms: number): Promise<number> {
  let count = 0;
  const observer = new MutationObserver((records) => (count += records.length));
  observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  await new Promise((resolve) => setTimeout(resolve, ms));
  observer.disconnect();
  return count;
}

/** ブラウザ側で実行する。文字の書き換わりを数えはじめる。after ミリ秒が過ぎるまでの変化は数えない。 */
function startTextWatch(after: number): void {
  const counts = new Map<Element, number>();
  const from = performance.now() + after;
  const observer = new MutationObserver((records) => {
    if (performance.now() < from) return;
    for (const record of records) {
      state.mutations++;
      // 属性だけの変化は、文字の書き換わりには数えない。ページがひとりでに変わっていることだけを覚えておく。
      if (record.type === "attributes") continue;
      const target = record.type === "characterData" ? record.target.parentElement : (record.target as Element);
      if (target) counts.set(target, (counts.get(target) ?? 0) + 1);
    }
  });
  observer.observe(document.body ?? document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
  const state = { counts, observer, mutations: 0 };
  (window as unknown as { __kikoriTextWatch?: typeof state }).__kikoriTextWatch = state;
}

/** ブラウザ側で実行する。書き換わった要素のうち、見えていて文字のあるものを返す。 */
function stopTextWatch(max: number): { mutations: number; total: number; changed: { selector: string; text: string; changes: number }[] } {
  const watch = (window as unknown as { __kikoriTextWatch?: { counts: Map<Element, number>; observer: MutationObserver; mutations: number } }).__kikoriTextWatch;
  if (!watch) return { mutations: 0, total: 0, changed: [] };
  watch.observer.disconnect();
  const kikori = window.__kikori;
  const found: { el: Element; changes: number }[] = [];
  for (const [el, changes] of watch.counts) {
    if (!el.isConnected || !kikori.isVisible(el) || !kikori.shownWords(el).trim()) continue;
    // 動画や音声の操作部品、入力中の欄は、文字の内容にあたらない。
    if (kikori.flatClosest(el, "video, audio, input, textarea, [contenteditable='true']")) continue;
    // 外側の要素が数えられていれば、内側は重ねて出さない。
    if (found.some((known) => kikori.flatContains(known.el, el))) continue;
    for (let i = found.length - 1; i >= 0; i--) if (kikori.flatContains(el, found[i]!.el)) found.splice(i, 1);
    found.push({ el, changes });
  }
  // 2.2.2 が問題にするのは、ほかの内容と並んで表示される変化。変わる部分のほかに文字がなければ、対象にしない。
  const squeeze = (value: string | null | undefined): string => (value ?? "").replace(/\s+/g, "");
  const whole = squeeze(kikori.shownWords(document.body ?? document.documentElement)).length;
  const alone = found.reduce((sum, { el }) => sum + squeeze(kikori.shownWords(el)).length, 0) >= whole;
  if (alone) return { mutations: watch.mutations, total: 0, changed: [] };
  return {
    mutations: watch.mutations,
    total: found.length,
    changed: found.slice(0, max).map(({ el, changes }) => ({ selector: kikori.selector(el), text: kikori.squeeze(kikori.shownWords(el), 80), changes })),
  };
}

/**
 * ブラウザ側で実行する。ARIA の役割で作った表から、どのセルにも結び付かない見出しセルを探す。
 * table 要素で作った表は、axe が調べるので対象にしない。行や列をまたぐ指定のある表は、位置を決めきれないので調べない。
 */
function collectUnassignedHeaders(max: number): { selector: string; text: string; role: "columnheader" | "rowheader"; table: string }[] {
  const kikori = window.__kikori;
  const found: { selector: string; text: string; role: "columnheader" | "rowheader"; table: string }[] = [];
  const TABLES = "[role='table'], [role='grid'], [role='treegrid']";
  const CELLS = "[role='columnheader'], [role='rowheader'], [role='cell'], [role='gridcell']";
  for (const table of kikori.queryAll(TABLES)) {
    if (found.length >= max) break;
    if (table.tagName === "TABLE" || !kikori.isVisible(table) || kikori.flatClosest(table, "[aria-hidden='true']")) continue;
    if (kikori.flatQuery(table, "table, [aria-rowspan], [aria-colspan], [aria-owns]").length > 0 || table.hasAttribute("aria-owns")) continue;
    const rows = kikori.flatQuery(table, "[role='row']").filter((row) => kikori.flatClosest(row, TABLES) === table);
    const grid = rows.map((row) => kikori.flatQuery(row, CELLS).filter((cell) => kikori.flatClosest(cell, "[role='row']") === row));
    grid.forEach((cells, rowIndex) => {
      cells.forEach((cell, column) => {
        const role = cell.getAttribute("role");
        if (found.length >= max || (role !== "columnheader" && role !== "rowheader")) return;
        const isData = (other: Element | undefined): boolean => other !== undefined && other !== cell && ["cell", "gridcell"].includes(other.getAttribute("role") ?? "");
        // 列見出しは同じ列のほかの行に、行見出しは同じ行に、データのセルが要る。
        // 行見出しの列の上にある列見出し (表の角のセル) は、行見出しに結び付いているものとして扱う。
        const below = (other: Element | undefined): boolean => isData(other) || other?.getAttribute("role") === "rowheader";
        const assigned = role === "columnheader" ? grid.some((others, index) => index !== rowIndex && below(others[column])) : cells.some((other) => isData(other));
        if (!assigned) found.push({ selector: kikori.selector(cell), text: kikori.squeeze(kikori.wordsOf(cell), 60), role, table: kikori.selector(table) });
      });
    });
  }
  return found;
}
