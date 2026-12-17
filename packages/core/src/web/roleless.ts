import type { Page } from "playwright";
import { tr } from "../i18n.js";
import { criterion } from "../criteria.js";
import type { Finding } from "../types.js";
import type { ElementInfo } from "./helpers.js";
import { collectListeners } from "./listeners.js";

/** 操作の処理とみなすイベント */
const ACTIVATION_EVENTS = ["click", "keydown", "keyup", "keypress"];
const MAX_REPORTED = 20;

/**
 * tabindex でフォーカスできるようにし、クリックかキーの処理を付けたのに、役割 (role) のない要素を探す (WCAG の失敗例 F59)。
 * 支援技術は、その要素を操作部品として伝えられない。roots を渡すと、その中の要素だけを見る。
 */
export async function findRolelessControls(page: Page, roots?: string[]): Promise<{ findings: Finding[]; delegated: boolean; notes: string[] }> {
  const listeners = await collectListeners(page, ACTIVATION_EVENTS).catch(() => null);
  const selectors = [...new Set((listeners?.listeners ?? []).map((l) => l.selector))];
  const clicks = [...new Set((listeners?.listeners ?? []).filter((l) => l.type === "click").map((l) => l.selector))];
  const found = await page.evaluate(rolelessIn, { selectors, clicks, roots: roots ?? null });
  const all = found.map(({ info, handledBy, keyOnly }): Finding =>
    handledBy === null && keyOnly
      ? {
          sc: criterion("4.1.2"),
          severity: "review" as const,
          selector: info.selector,
          message: tr(
            `tabindex でフォーカスできるようにし、キー操作の処理を付けていますが、役割 (role) がなく、クリックの処理もありません。矢印キーで動かす領域のように、部品ではないものかもしれません。操作できる部品なら、スクリーンリーダーはそれを伝えられないので、button などのネイティブの要素を使うか、合う role を付けてください (WCAG の失敗例 F59)。`,
            `This element is made focusable with tabindex and has a key handler, but it has no role and no click handler. It may not be a control, such as an area moved with the arrow keys. If it is a control, screen readers cannot tell users so; use a native element such as button, or add a role that fits (WCAG failure F59).`,
          ),
          details: { text: info.text, tag: info.tag, technique: "F59", keyOnly: true },
        }
      : handledBy === null
      ? {
          sc: criterion("4.1.2"),
          severity: "fail" as const,
          selector: info.selector,
          message: tr(
            `tabindex でフォーカスできるようにし、クリックかキー操作の処理を付けていますが、役割 (role) がありません。スクリーンリーダーは、これを操作できる部品として伝えられません。button などのネイティブの要素を使うか、合う role を付けてください (WCAG の失敗例 F59)。`,
            `This element is made focusable with tabindex and has a click or key handler, but it has no role. Screen readers cannot tell users that it is a control. Use a native element such as button, or add a role that fits (WCAG failure F59).`,
          ),
          details: { text: info.text, tag: info.tag, technique: "F59" },
        }
      : {
          sc: criterion("4.1.2"),
          severity: "review" as const,
          selector: info.selector,
          message: tr(
            `tabindex でフォーカスできるようにした、役割 (role) のない要素です。すぐ外側の ${handledBy} に、クリックかキー操作の処理があります。この処理がこの要素を操作できる部品にしているなら、スクリーンリーダーはそれを伝えられません。操作できる部品なら、button などのネイティブの要素を使うか、合う role を付けてください (WCAG の失敗例 F59)。`,
            `This element is made focusable with tabindex and has no role. ${handledBy}, just outside it, has a click or key handler. If that handler makes this element a control, screen readers cannot tell users so. If it is a control, use a native element such as button, or add a role that fits (WCAG failure F59).`,
          ),
          details: { text: info.text, tag: info.tag, technique: "F59", handledBy },
        },
  );
  const notes: string[] = [];
  // 処理が多すぎて読み切れなかったときは、処理を持つ要素を見落としているかもしれない。
  // 不適合は、要素そのものに処理があると読めたものだけなので、読まなかった処理があっても変わらない。
  if (listeners?.truncated) {
    notes.push(
      tr(
        "4.1.2 (F59): ページにはイベントの処理が多く、すべては読んでいません。読まなかった処理を持つ、役割 (role) のない部品を見落としているかもしれません。",
        "4.1.2 (F59): The page has too many event handlers for all of them to be read. Controls without a role whose handlers were not read may have been missed.",
      ),
    );
  }
  // 不適合と要確認は、別々に上限で切る。要確認が上限を埋めて、不適合が報告から落ちないようにする。
  const fails = all.filter((f) => f.severity === "fail");
  const reviews = all.filter((f) => f.severity !== "fail");
  for (const [kind, count] of [
    [tr("不適合", "failures"), fails.length],
    [tr("要確認", "review items"), reviews.length],
  ] as const) {
    if (count > MAX_REPORTED) {
      notes.push(
        tr(
          `4.1.2 (F59): 役割 (role) のない部品のうち、${kind}は ${count} 件あり、文書の順に最初の ${MAX_REPORTED} 件だけを報告しています。`,
          `4.1.2 (F59): Of the controls without a role, ${count} are ${kind}; only the first ${MAX_REPORTED} in document order are reported.`,
        ),
      );
    }
  }
  return { delegated: listeners?.delegated ?? false, findings: [...fails.slice(0, MAX_REPORTED), ...reviews.slice(0, MAX_REPORTED)], notes };
}

/** ブラウザ側で実行する。外側の変数は参照できない。 */
function rolelessIn({ selectors, clicks, roots }: { selectors: string[]; clicks: string[]; roots: string[] | null }): { info: ElementInfo; handledBy: string | null; keyOnly: boolean }[] {
  const kikori = window.__kikori;
  const NATIVE = "a[href], button, input, select, textarea, summary, details, label, option, audio[controls], video[controls], [contenteditable]:not([contenteditable='false'])";
  const NO_ROLE = new Set(["", "generic", "presentation", "none"]);
  const candidates = new Set<Element>(document.querySelectorAll("[onclick], [onkeydown], [onkeyup], [onkeypress]"));
  for (const selector of selectors) {
    try {
      const el = document.querySelector(selector);
      if (el && el !== document.body && el !== document.documentElement) candidates.add(el);
    } catch {
      // セレクタとして使えない文字列 (document、window など) は対象外。
    }
  }
  // クリックの処理を持つ要素。キー操作の処理だけの要素は、部品でないこともあるので、要確認にとどめる。
  const clickable = new Set<Element>(document.querySelectorAll("[onclick]"));
  for (const selector of clicks) {
    try {
      const el = document.querySelector(selector);
      if (el) clickable.add(el);
    } catch {
      // セレクタとして使えない文字列は対象外。
    }
  }
  const scopes = roots ? roots.map((r) => document.querySelector(r)).filter((r): r is Element => r !== null) : null;
  // 処理をまとめて親で受ける作り (イベントの委譲) もある。すぐ外側 (3 階層まで) の要素が処理を持てば、要確認として拾う。
  // ページ全体を包む要素の処理は、何にでも当てはまってしまうので数えない。
  const WRAPPERS = new Set(["BODY", "HTML", "MAIN", "HEADER", "FOOTER", "ARTICLE", "SECTION", "FORM"]);
  const handlerAbove = (el: Element): Element | null => {
    let cur = el.parentElement;
    for (let depth = 0; cur && depth < 3; depth++, cur = cur.parentElement) {
      if (WRAPPERS.has(cur.tagName)) return null;
      if (candidates.has(cur)) return cur;
    }
    return null;
  };
  /** スクロールする領域は、キーボードで動かせるよう tabindex="0" を付けるのが正しい作りなので除く。 */
  const scrolls = (el: Element): boolean => {
    const style = getComputedStyle(el);
    return (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1) || (/(auto|scroll)/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1);
  };
  return Array.from(document.querySelectorAll("[tabindex]"))
    .filter((el) => {
      const tabindex = el.getAttribute("tabindex");
      if (tabindex === null || Number.isNaN(Number(tabindex)) || Number(tabindex) < 0) return false;
      if (!NO_ROLE.has((el.getAttribute("role") ?? "").trim().toLowerCase())) return false;
      if (el.matches(NATIVE) || el.querySelector(NATIVE) !== null || scrolls(el)) return false;
      if (!kikori.isVisible(el) || el.closest("[inert], [aria-hidden='true']") !== null) return false;
      if (scopes && !scopes.some((scope) => scope.contains(el))) return false;
      return candidates.has(el) || handlerAbove(el) !== null;
    })
    .map((el) => {
      const above = candidates.has(el) ? null : handlerAbove(el);
      return { info: kikori.describe(el), handledBy: above ? kikori.selector(above) : null, keyOnly: above === null && !clickable.has(el) };
    });
}
