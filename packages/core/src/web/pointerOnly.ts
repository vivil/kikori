import type { Page } from "playwright";
import { tr } from "../i18n.js";
import { criterion } from "../criteria.js";
import { failure } from "../findings.js";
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
 * - ほかに道がないこと: 部品に既定の動作 (リンクの移動、フォームの送信、入力、popovertarget や commandfor による開閉) がなく、
 *   部品にも祖先にも文書にも window にも、click やキーの処理がない。
 *
 * そう言えないときは、要確認にとどめる。F54 が失敗とするのは「機能を」ポインタ専用の処理だけで動かすことで、
 * 2.1.1 が求めるのは、機能がキーボードで使えることである。次の場合は、機能がほかの手段で使えるかを、機械的には決められない。
 * - 祖先や文書に click やキーの処理がある。フレームワークが 1 か所でまとめてイベントを受けている。そこで動くかもしれない。
 * - 操作する部品の role がない。スワイプする領域、ドラッグで動かす領域、計測のために押下を記録しているだけの要素かもしれない。
 * - 処理がタッチのイベントだけ。スワイプなどの身ぶりを受ける領域で、同じ機能に別のボタンがあることが多い。
 */
export async function findPointerOnlyControls(page: Page): Promise<{ findings: Finding[]; notes: string[]; complete: boolean }> {
  const report = await collectListeners(page, [...POINTER_ONLY, ...KEYBOARD_REACHES]).catch(() => null);
  if (!report) {
    // 処理を読めなければ、ポインタ専用の処理しか持たない部品を探せない。黙って何もないことにはしない。
    return {
      findings: [],
      notes: [
        tr(
          "2.1.1 (F54): イベントの処理を読めなかったため、ポインタ専用の処理しか持たない部品は探していません。",
          "2.1.1 (F54): Event handlers could not be read, so controls with only pointer handlers were not looked for.",
        ),
      ],
      complete: false,
    };
  }
  const pick = (types: string[]): string[] => [...new Set(report.listeners.filter((l) => types.includes(l.type)).map((l) => l.selector))];
  const { found, hidden } = await page.evaluate(pointerOnlyIn, { pointer: pick(POINTER_ONLY), reaches: pick(KEYBOARD_REACHES), delegated: report.delegated && !report.resolved });
  // 読めなかった処理は、外側の要素にあるかもしれない。処理が多すぎて読み切れなかったときと同じく、不適合と言い切らない。
  const partial = report.truncated || report.unread > 0;
  // 要素ごとに、登録されていたポインタ専用のイベントの種類を、属性で書かれたものと合わせる。
  const typesOf = (selector: string): string[] => [...new Set(report.listeners.filter((l) => l.selector === selector && POINTER_ONLY.includes(l.type)).map((l) => l.type))];
  const all = found.map(({ info, events: fromAttributes, elsewhere, control }) => {
    const events = [...new Set([...fromAttributes, ...typesOf(info.selector)])];
    if (elsewhere !== null) return finding(info, events, elsewhere);
    // タッチのイベントだけを受ける要素と、操作する部品だと分からない要素は、不適合と言い切らない。
    const touchOnly = events.length > 0 && events.every((type) => type.startsWith("touch"));
    if (touchOnly || !control) return unsure(info, events, touchOnly ? "touch-only" : "not-a-control");
    // 処理が多すぎて読み切れなかったときは、読まなかった処理が外側にあるかもしれないので、言い切らない。
    return partial ? unsure(info, events, report.truncated ? "listeners-truncated" : "listeners-unread") : finding(info, events, null);
  });
  const notes: string[] = [];
  if (report.truncated && all.some((f) => f.details?.doubt === "listeners-truncated")) {
    notes.push(
      tr(
        "2.1.1 (F54): ページにはイベントの処理が多く、すべては読んでいません。読まなかった処理が外側の要素にあるかもしれないので、ポインタ専用の処理しか見つからなかった部品も、要確認にしています。",
        "2.1.1 (F54): The page has too many event handlers for all of them to be read. A handler that was not read may sit on an outer element, so controls with only pointer handlers found are review items.",
      ),
    );
  }
  if (report.unread > 0) {
    notes.push(
      tr(
        `2.1.1 (F54): イベントの処理のうち ${report.unread} 個は、付いている要素を読めませんでした。その処理が外側の要素にあるかもしれないので、ポインタ専用の処理しか見つからなかった部品も、要確認にしています。`,
        `2.1.1 (F54): For ${report.unread} event handlers, the element they are attached to could not be read. Such a handler may sit on an outer element, so controls with only pointer handlers found are review items.`,
      ),
    );
  }
  if (report.inFrames > 0) {
    notes.push(
      tr(
        "2.1.1 (F54): iframe の中の文書に付いた処理は読んでいません。iframe の中の部品は調べていません。",
        "2.1.1 (F54): Handlers in documents inside iframes were not read, and controls inside iframes were not examined.",
      ),
    );
  }
  if (hidden > 0) {
    notes.push(
      tr(
        `2.1.1 (F54): 閉じた Shadow DOM の中にある、ポインタ専用の処理 ${hidden} 個は、付いている要素をたどれないので調べていません。`,
        `2.1.1 (F54): ${hidden} pointer handlers inside closed shadow roots were not examined, because the elements they are attached to cannot be reached.`,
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
          `2.1.1 (F54): ポインタ専用の処理しか持たない部品のうち、${kind}は ${count} 件あり、文書の順に最初の ${MAX_REPORTED} 件だけを報告しています。`,
          `2.1.1 (F54): Of the controls with only pointer handlers, ${count} are ${kind}; only the first ${MAX_REPORTED} in document order are reported.`,
        ),
      );
    }
  }
  return { findings: [...fails.slice(0, MAX_REPORTED), ...reviews.slice(0, MAX_REPORTED)], notes, complete: true };
}

/** 機能がほかの手段で使えるかを決められないときの、要確認の指摘。 */
function unsure(info: ElementInfo, events: string[], doubt: "touch-only" | "not-a-control" | "listeners-truncated" | "listeners-unread"): Finding {
  const why =
    doubt === "listeners-unread"
      ? tr(
          "部品にも、その外側にも、読んだ範囲では click やキー操作の処理がありません。ただし、付いている要素を読めなかった処理があります。その処理で同じ操作ができるかもしれないので、キーボードだけで操作できるか、確認してください。",
          "Among the handlers read, neither the control nor anything around it has a click or key handler. Some handlers could not be tied to an element, though, and one of them may do the same. Check that the control can be operated with the keyboard alone.",
        )
      : doubt === "listeners-truncated"
      ? tr(
          "部品にも、その外側にも、読んだ範囲では click やキー操作の処理がありません。ただし、ページにはイベントの処理が多く、すべては読んでいません。読まなかった処理で同じ操作ができるかもしれないので、キーボードだけで操作できるか、確認してください。",
          "Among the handlers read, neither the control nor anything around it has a click or key handler. The page has too many event handlers for all of them to be read, though, and one that was not read may do the same. Check that the control can be operated with the keyboard alone.",
        )
      : doubt === "touch-only"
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
      ? failure({ basis: "read", confirmed: { handlers: events, noOtherHandler: elsewhere === null } }, {
          sc: criterion("2.1.1"),
          selector: info.selector,
          message: tr(
            `この部品はキーボードでフォーカスできますが、付いている処理は ${events.join("、")} だけです。Enter キーやスペースキーを押しても、この処理は動きません。部品にも、その外側にも、click やキー操作の処理がありません。click の処理に置き換えるか、キー操作の処理を足してください (WCAG の失敗例 F54)。`,
            `This control can be focused with the keyboard, but its only handlers are ${events.join(", ")}. Pressing Enter or Space does not run them. Neither the control nor anything around it has a click or key handler. Use a click handler instead, or add key handling (WCAG failure F54).`,
          ),
          details: { text: info.text, tag: info.tag, technique: "F54", events },
        })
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
function pointerOnlyIn({ pointer, reaches, delegated }: { pointer: string[]; reaches: string[]; delegated: boolean }): {
  found: { info: ElementInfo; events: string[]; elsewhere: string | null; control: boolean }[];
  /** 閉じた shadow root の中にあって、たどれなかったポインタ専用の処理の数 */
  hidden: number;
} {
  const kikori = window.__kikori;
  const POINTER_ATTRS = ["onmousedown", "onmouseup", "onpointerdown", "onpointerup", "ontouchstart", "ontouchend"];
  const REACH_ATTRS = ["onclick", "onkeydown", "onkeyup", "onkeypress"];
  // 押すと、ブラウザが自分で何かをする要素。処理がなくても、キーボードで動く。
  const HAS_DEFAULT_ACTION = "a[href], area[href], input, select, textarea, summary, label, option, audio[controls], video[controls], [contenteditable]:not([contenteditable='false'])";
  /**
   * 処理を集めたときのセレクタを、要素に戻す。shadow root の中の要素のセレクタは " >> " で木をつなぐので、ホストの shadow root をたどって解決する。
   * 閉じた shadow root の中の要素は、たどれないので null になる。
   */
  const find = (selector: string): Element | null => {
    const parts = selector.split(" >> ");
    try {
      if (parts.length === 1) return document.querySelector(selector);
      let found: Element | null = null;
      for (let i = 0; i < parts.length; i++) {
        const scope: Document | ShadowRoot | null = found ? found.shadowRoot : document;
        if (!scope) return null;
        // shadow root の中の道筋は根に結び付いていないので、同じ形の別の要素に当たりうる。セレクタが一致する要素だけを選び、なければ解決できないとする。
        const want = parts.slice(0, i + 1).join(" >> ");
        const matches: Element[] = Array.from(scope.querySelectorAll(parts[i]!));
        found = matches.find((m) => kikori.selector(m) === want) ?? null;
        if (!found) return null;
      }
      return found;
    } catch {
      // セレクターとして読めないものは飛ばす。
      return null;
    }
  };
  /** 解決できなかった、shadow root の中の要素のセレクタ */
  const unresolved: string[] = [];
  const resolve = (selectors: string[]): Set<Element> => {
    const set = new Set<Element>();
    for (const selector of selectors) {
      const el = find(selector);
      if (el) set.add(el);
      else if (selector.includes(" >> ")) unresolved.push(selector);
    }
    return set;
  };
  // popovertarget や commandfor で、ほかの要素を開閉するボタン。押すとブラウザが動かすので、Enter キーやスペースキーでも動く。
  // 指す先が文書にあるときに限る。popovertarget は、指す先に popover 属性があり、commandfor は、command 属性があるときに動く。
  const invokes = (el: Element): boolean => {
    if (!(el instanceof HTMLButtonElement)) return false;
    const root = el.getRootNode() as Document | ShadowRoot;
    const target = (id: string | null): Element | null => (id ? root.getElementById(id) : null);
    // スクリプトは、属性を書かずに、要素をプロパティへ直接入れることもできる。shadow root をまたぐときは、この書き方になる。
    const linked = el as { popoverTargetElement?: Element | null; commandForElement?: Element | null };
    const popover = linked.popoverTargetElement ?? target(el.getAttribute("popovertarget"));
    if (popover?.hasAttribute("popover")) return true;
    return (linked.commandForElement ?? target(el.getAttribute("commandfor"))) !== null && (el.getAttribute("command") ?? "").trim() !== "";
  };
  const withPointer = resolve(pointer.filter((s) => s !== "document" && s !== "window"));
  for (const el of document.querySelectorAll(POINTER_ATTRS.map((a) => `[${a}]`).join(", "))) withPointer.add(el);
  const hiddenPointer = unresolved.length;
  const withReach = resolve(reaches.filter((s) => s !== "document" && s !== "window"));
  for (const el of document.querySelectorAll(REACH_ATTRS.map((a) => `[${a}]`).join(", "))) withReach.add(el);
  // 閉じた shadow root の中にある click やキーの処理は、どの要素にあるかをたどれない。
  // その処理は、ホストの中の要素 (slot に入れた要素を含む) のためのものかもしれないので、ホストを外側の処理として扱う。
  const hiddenReach = new Map<Element, string>();
  for (const selector of unresolved.slice(hiddenPointer)) {
    const parts = selector.split(" >> ");
    for (let i = parts.length - 1; i > 0; i--) {
      const host = find(parts.slice(0, i).join(" >> "));
      if (host) {
        if (!hiddenReach.has(host)) hiddenReach.set(host, selector);
        break;
      }
    }
  }
  // 文書や window でまとめてキーやクリックを受ける処理は、どの部品のためのものかもしれない。
  const onDocument = reaches.includes("document") || delegated;
  const onWindow = reaches.includes("window");

  // 押して動かす部品の role。これらを持つ要素か button 要素は、操作するための部品だと分かる。
  const CONTROL_ROLES = new Set(["button", "link", "checkbox", "radio", "switch", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "treeitem"]);
  const isControl = (el: Element): boolean => el instanceof HTMLButtonElement || CONTROL_ROLES.has((el.getAttribute("role") ?? "").trim().split(/\s+/)[0]!.toLowerCase());

  const out: { info: ElementInfo; events: string[]; elsewhere: string | null; control: boolean }[] = [];
  for (const el of withPointer) {
    if (!(el instanceof HTMLElement) || el === document.body || el === document.documentElement) continue;
    if (el.tabIndex < 0 || el.matches(":disabled") || !kikori.isVisible(el)) continue;
    if (withReach.has(el) || el.matches(HAS_DEFAULT_ACTION) || invokes(el)) continue;
    // フォームを送信する、または入力を戻すボタンは、押すとブラウザが動かす。
    if (el instanceof HTMLButtonElement && el.form !== null && el.type !== "button") continue;
    // 絵を描く領域のように、ポインタの動きそのものが入力になる要素は、キーボードで操作できなくてもよい (2.1.1 の例外)。
    if (el.matches("canvas, svg")) continue;
    const events = POINTER_ATTRS.filter((a) => el.hasAttribute(a)).map((a) => a.slice(2));
    let elsewhere: string | null = null;
    // キーとクリックのイベントは、shadow の境界を越えて伝わる。slot に入れた要素からは slot とその祖先へ、
    // shadow root の中の要素からはホストへと、イベントが通る道 (平らな木) をたどる。
    const up = (node: Element): Element | null => node.assignedSlot ?? node.parentElement ?? (node.getRootNode() instanceof ShadowRoot ? (node.getRootNode() as ShadowRoot).host : null);
    for (let cur = up(el); cur; cur = up(cur)) {
      if (withReach.has(cur)) {
        elsewhere = kikori.selector(cur);
        break;
      }
      const hidden = hiddenReach.get(cur);
      if (hidden !== undefined) {
        elsewhere = hidden;
        break;
      }
    }
    if (elsewhere === null && (onDocument || onWindow)) elsewhere = onDocument ? "document" : "window";
    out.push({ info: kikori.describe(el), events, elsewhere, control: isControl(el) });
  }
  return { found: out, hidden: hiddenPointer };
}
