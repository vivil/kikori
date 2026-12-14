import type { Page } from "playwright";
import { tr } from "../i18n.js";
import { criterion } from "../criteria.js";
import type { Finding } from "../types.js";
import type { ElementInfo } from "./helpers.js";
import { collectListeners } from "./listeners.js";

/** ポインタを押す、放すときにだけ起きるイベント。キーボードで部品を押しても起きない。 */
const POINTER_ONLY = ["mousedown", "mouseup", "pointerdown", "pointerup", "touchstart", "touchend"];
/** キーボードで部品を押したときにも起きるイベント。click は、Enter キーやスペースキーでも起きる。 */
const KEYBOARD_REACHES = ["click", "keydown", "keyup", "keypress"];
const MAX_REPORTED = 20;

/**
 * フォーカスできるのに、ポインタ専用のイベントの処理しか持たない部品を探す (WCAG の失敗例 F54)。
 * Enter キーやスペースキーを押しても、その処理は動かない。
 *
 * 不適合にするのは、操作するための部品だと分かり、キーボードで動く道がほかにないと言えるときだけにする。
 * - 部品であること: button 要素か、ボタンやタブのような、操作する部品の role を持つ。
 * - ほかに道がないこと: 部品に既定の動作 (リンクの移動、フォームの送信、入力) がなく、部品にも祖先にも文書にも、click やキーの処理がない。
 *
 * そう言えないときは、要確認にとどめる。F54 が失敗とするのは「機能を」ポインタ専用の処理だけで動かすことで、
 * 2.1.1 が求めるのは、機能がキーボードで使えることである。次の場合は、機能がほかの手段で使えるかを、機械的には決められない。
 * - 祖先や文書に click やキーの処理がある。フレームワークが 1 か所でまとめてイベントを受けている。そこで動くかもしれない。
 * - 操作する部品の role がない。スワイプする領域、ドラッグで動かす領域、計測のために押下を記録しているだけの要素かもしれない。
 * - 処理がタッチのイベントだけ。スワイプなどの身ぶりを受ける領域で、同じ機能に別のボタンがあることが多い。
 */
export async function findPointerOnlyControls(page: Page): Promise<Finding[]> {
  const report = await collectListeners(page, [...POINTER_ONLY, ...KEYBOARD_REACHES]).catch(() => null);
  if (!report) return [];
  const pick = (types: string[]): string[] => [...new Set(report.listeners.filter((l) => types.includes(l.type)).map((l) => l.selector))];
  const found = await page.evaluate(pointerOnlyIn, { pointer: pick(POINTER_ONLY), reaches: pick(KEYBOARD_REACHES), delegated: report.delegated && !report.resolved });
  // 要素ごとに、登録されていたポインタ専用のイベントの種類を、属性で書かれたものと合わせる。
  const typesOf = (selector: string): string[] => [...new Set(report.listeners.filter((l) => l.selector === selector && POINTER_ONLY.includes(l.type)).map((l) => l.type))];
  return found.slice(0, MAX_REPORTED).map(({ info, events: fromAttributes, elsewhere, control }) => {
    const events = [...new Set([...fromAttributes, ...typesOf(info.selector)])];
    if (elsewhere !== null) return finding(info, events, elsewhere);
    // タッチのイベントだけを受ける要素と、操作する部品だと分からない要素は、不適合と言い切らない。
    const touchOnly = events.length > 0 && events.every((type) => type.startsWith("touch"));
    return touchOnly || !control ? unsure(info, events, touchOnly ? "touch-only" : "not-a-control") : finding(info, events, null);
  });
}

/** 機能がほかの手段で使えるかを決められないときの、要確認の指摘。 */
function unsure(info: ElementInfo, events: string[], doubt: "touch-only" | "not-a-control"): Finding {
  const why =
    doubt === "touch-only"
      ? tr(
          "処理はタッチのイベントだけなので、スワイプなどの身ぶりを受ける領域かもしれません。同じ機能を、キーボードで押せるボタンなどで使えるか、確認してください。",
          "Its handlers are touch events only, so it may be an area that takes gestures such as a swipe. Check that the same function can be used with the keyboard, for example through buttons.",
        )
      : tr(
          "ボタンなどの、操作する部品の role がないので、押して動かす部品かどうかを決められません。ドラッグで動かす領域や、押下を記録しているだけの要素かもしれません。この処理が利用者に機能を提供しているなら、同じ機能をキーボードで使えるか、確認してください。",
          "It has no role of a control such as a button, so it cannot be told whether it is a control to press. It may be an area to drag, or an element that only records presses. If the handler gives the user a function, check that the same function can be used with the keyboard.",
        );
  return {
    sc: criterion("2.1.1"),
    severity: "review",
    selector: info.selector,
    message: tr(
      `この要素はキーボードでフォーカスできますが、付いている処理は ${events.join("、")} だけです。Enter キーやスペースキーを押しても、この処理は動きません。${why} (WCAG の失敗例 F54)`,
      `This element can be focused with the keyboard, but its only handlers are ${events.join(", ")}. Pressing Enter or Space does not run them. ${why} (WCAG failure F54)`,
    ),
    details: { text: info.text, tag: info.tag, technique: "F54", events, doubt },
  };
}

function finding(info: ElementInfo, events: string[], elsewhere: string | null): Finding {
  return (
    elsewhere === null
      ? {
          sc: criterion("2.1.1"),
          severity: "fail" as const,
          selector: info.selector,
          message: tr(
            `この部品はキーボードでフォーカスできますが、付いている処理は ${events.join("、")} だけです。Enter キーやスペースキーを押しても、この処理は動きません。部品にも、その外側にも、click やキー操作の処理がありません。click の処理に置き換えるか、キー操作の処理を足してください (WCAG の失敗例 F54)。`,
            `This control can be focused with the keyboard, but its only handlers are ${events.join(", ")}. Pressing Enter or Space does not run them. Neither the control nor anything around it has a click or key handler. Use a click handler instead, or add key handling (WCAG failure F54).`,
          ),
          details: { text: info.text, tag: info.tag, technique: "F54", events },
        }
      : {
          sc: criterion("2.1.1"),
          severity: "review" as const,
          selector: info.selector,
          message: tr(
            `この部品はキーボードでフォーカスできますが、部品そのものに付いている処理は ${events.join("、")} だけです。Enter キーやスペースキーを押しても、この処理は動きません。${elsewhere} に click かキー操作の処理があるので、そこで同じ操作ができるかもしれません。キーボードだけで操作できるか、確認してください (WCAG の失敗例 F54)。`,
            `This control can be focused with the keyboard, but the only handlers on the control itself are ${events.join(", ")}. Pressing Enter or Space does not run them. ${elsewhere} has a click or key handler, which may do the same. Check that the control can be operated with the keyboard alone (WCAG failure F54).`,
          ),
          details: { text: info.text, tag: info.tag, technique: "F54", events, handledBy: elsewhere },
        }
  );
}

/** ブラウザ側で実行する。外側の変数は参照できない。 */
function pointerOnlyIn({ pointer, reaches, delegated }: { pointer: string[]; reaches: string[]; delegated: boolean }): { info: ElementInfo; events: string[]; elsewhere: string | null; control: boolean }[] {
  const kikori = window.__kikori;
  const POINTER_ATTRS = ["onmousedown", "onmouseup", "onpointerdown", "onpointerup", "ontouchstart", "ontouchend"];
  const REACH_ATTRS = ["onclick", "onkeydown", "onkeyup", "onkeypress"];
  // 押すと、ブラウザが自分で何かをする要素。処理がなくても、キーボードで動く。
  const HAS_DEFAULT_ACTION = "a[href], area[href], input, select, textarea, summary, label, option, audio[controls], video[controls], [contenteditable]:not([contenteditable='false'])";
  const resolve = (selectors: string[]): Set<Element> => {
    const set = new Set<Element>();
    for (const selector of selectors) {
      try {
        const el = document.querySelector(selector);
        if (el) set.add(el);
      } catch {
        // セレクターとして読めないものは飛ばす。
      }
    }
    return set;
  };
  const withPointer = resolve(pointer.filter((s) => s !== "document" && s !== "window"));
  for (const el of document.querySelectorAll(POINTER_ATTRS.map((a) => `[${a}]`).join(", "))) withPointer.add(el);
  const withReach = resolve(reaches.filter((s) => s !== "document" && s !== "window"));
  for (const el of document.querySelectorAll(REACH_ATTRS.map((a) => `[${a}]`).join(", "))) withReach.add(el);
  const pageWide = reaches.some((s) => s === "document" || s === "window") || delegated;

  // 押して動かす部品の role。これらを持つ要素か button 要素は、操作するための部品だと分かる。
  const CONTROL_ROLES = new Set(["button", "link", "checkbox", "radio", "switch", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "treeitem"]);
  const isControl = (el: Element): boolean => el instanceof HTMLButtonElement || CONTROL_ROLES.has((el.getAttribute("role") ?? "").trim().split(/\s+/)[0]!.toLowerCase());

  const out: { info: ElementInfo; events: string[]; elsewhere: string | null; control: boolean }[] = [];
  for (const el of withPointer) {
    if (!(el instanceof HTMLElement) || el === document.body || el === document.documentElement) continue;
    if (el.tabIndex < 0 || el.matches(":disabled") || !kikori.isVisible(el)) continue;
    if (withReach.has(el) || el.matches(HAS_DEFAULT_ACTION)) continue;
    // フォームを送信する、または入力を戻すボタンは、押すとブラウザが動かす。
    if (el instanceof HTMLButtonElement && el.form !== null && el.type !== "button") continue;
    // 絵を描く領域のように、ポインタの動きそのものが入力になる要素は、キーボードで操作できなくてもよい (2.1.1 の例外)。
    if (el.matches("canvas, svg")) continue;
    const events = POINTER_ATTRS.filter((a) => el.hasAttribute(a)).map((a) => a.slice(2));
    let elsewhere: string | null = null;
    for (let cur = el.parentElement; cur; cur = cur.parentElement) {
      if (withReach.has(cur)) {
        elsewhere = kikori.selector(cur);
        break;
      }
    }
    if (elsewhere === null && pageWide) elsewhere = "document";
    out.push({ info: kikori.describe(el), events, elsewhere, control: isControl(el) });
  }
  return out;
}
