import type { CDPSession, Page } from "playwright";
import { OWN_LISTENER } from "./page.js";

export interface ListenerSummary {
  /** イベントの種類 (click、pointerdown など) */
  type: string;
  selector: string;
}

export interface ListenerReport {
  listeners: ListenerSummary[];
  /** フレームワークが 1 か所でまとめてイベントを受けているか */
  delegated: boolean;
  /** まとめて受けている場合に、個々の要素の処理をフレームワークの内部情報から読み取れたか */
  resolved: boolean;
  /** 処理が多すぎて、すべては読まなかったか。true なら、listeners にない処理もある。 */
  truncated: boolean;
  /** iframe の中の文書の要素に付いた処理の数。主文書の要素ではないので、listeners に入れていない。 */
  inFrames: number;
  /** 付いている要素を読めなかった処理の数。listeners に入れていない。 */
  unread: number;
}

/**
 * window に登録された処理のうち、読む種類。端末の動きは window でしか受けられない。
 * click とキーの処理は、ページが window でまとめて受ける作りがあるので読む。
 */
const FROM_WINDOW = new Set(["devicemotion", "deviceorientation", "click", "keydown", "keyup", "keypress"]);
/** 要素を調べる処理の数の上限 (window と document のそれぞれで)。1 つにつき、ブラウザとのやり取りが 2 回要る。 */
const MAX_LISTENERS = 300;
/** React の根の処理とみなすのに要る、同じ関数を bind した処理が付いている種類の数。React は 1 つの関数を何十種類にも付ける。 */
const REACT_MIN_TYPES = 4;
/**
 * Playwright が自分のスクリプトを読み込んだときに window に置く処理 (waitForSelector などで読み込む)。ページのものではない。
 * 検査の都合で置かれるかどうかが変わるので、数えると、同じページの結果が開き方で変わってしまう。
 */
const PLAYWRIGHT_LISTENER = /_hitTargetInterceptor|__playwright_/;
/** 検査やブラウザの操作のために置かれた処理で、ページのものではないか */
const notThePage = (description: string): boolean => OWN_LISTENER.test(description) || PLAYWRIGHT_LISTENER.test(description);
/** 中身のない関数 */
const EMPTY_FUNCTION = /^(?:function\s*[\w$]*\s*\(\s*\)\s*\{\s*\}|\(\s*\)\s*=>\s*\{\s*\})$/;

/** bind した関数か。DevTools のプロトコルは bind を解き、originalHandler に bind した関数そのもの ([native code]) を返す。 */
function isBound(listener: { handler?: { description?: string }; originalHandler?: { description?: string } }): boolean {
  return /\[native code\]/.test(listener.originalHandler?.description ?? "") && !/\[native code\]/.test(listener.handler?.description ?? "");
}

/**
 * ページに登録されたイベントの処理を集める。
 * Chromium のデバッグ用プロトコルで addEventListener の登録を読み、
 * React のように 1 か所でまとめて受ける作りでは、要素に付いたプロパティから読む。
 */
export async function collectListeners(page: Page, types: string[]): Promise<ListenerReport> {
  const wanted = new Set(types);
  const listeners: ListenerSummary[] = [];
  let delegated = false;
  let truncated = false;
  let inFrames = 0;
  let unread = 0;

  const cdp: CDPSession = await page.context().newCDPSession(page);
  try {
    await cdp.send("DOM.enable");
    await cdp.send("DOM.getDocument", { depth: 0 });
    for (const [expression, depth, fallback] of [["window", 0, "window"], ["document", -1, "document"]] as const) {
      // グループの名前を渡すと、Chromium は処理の関数も返す。検査が自分で置いた処理を見分けるのに使う。
      const { result } = await cdp.send("Runtime.evaluate", { expression, objectGroup: "kikori-listeners" });
      if (!result.objectId) continue;
      const found = await cdp.send("DOMDebugger.getEventListeners", { objectId: result.objectId, depth, pierce: true });
      // window の処理は、決まった種類だけを読む。検査が移動の原因を知るために置いた処理 (OWN_LISTENER) と Playwright の処理は、ページのものではないので除く。
      const usable = found.listeners.filter((l) => wanted.has(l.type) && (expression !== "window" || FROM_WINDOW.has(l.type)) && !notThePage(l.handler?.description ?? ""));
      if (usable.length > MAX_LISTENERS) truncated = true;
      // React は根の要素に、自分の数少ない関数 (dispatchDiscreteEvent など) を bind したものを、何十種類ものイベントに付ける。
      // DevTools のプロトコルは bind を解いて返すので、handler は元の関数の中身、originalHandler が bind した関数 ([native code]) になる。
      // 同じ元の関数を bind したものが同じ要素の多くの種類に付いていれば、React 自身の処理とみる。ページが自分で bind した処理は、
      // ふつう 1 つか 2 つの種類にしか付かないので、祖先の処理として残る。種類は、絞り込む前の全部の処理で数える。
      const boundTypes = new Map<string, Set<string>>();
      for (const l of found.listeners) {
        if (!l.backendNodeId || !isBound(l)) continue;
        const key = `${l.backendNodeId}\u0000${l.handler?.description ?? ""}`;
        const set = boundTypes.get(key) ?? new Set<string>();
        set.add(l.type);
        boundTypes.set(key, set);
      }
      for (const listener of usable.slice(0, MAX_LISTENERS)) {
        let selector: string = fallback;
        if (listener.backendNodeId) {
          // pierce を付けると、同じオリジンの iframe の中の要素の処理も返る。関数はその要素の文書 (iframe の window) で動き、
          // そこには window.__kikori がない。iframe の中の要素は主文書の要素ではないので、数えるだけにして飛ばす。
          const described = await cdp
            .send("DOM.resolveNode", { backendNodeId: listener.backendNodeId })
            .then(({ object }) =>
              object.objectId
                ? cdp.send("Runtime.callFunctionOn", {
                    objectId: object.objectId,
                    returnByValue: true,
                    functionDeclaration: `function () {
                      if (window !== window.top) return { frame: true };
                      if (this.nodeType !== 1) return { selector: "document", root: false };
                      const root = Object.keys(this).some((k) => k.startsWith("__reactContainer$")) || "_reactRootContainer" in this;
                      return { selector: window.__kikori.selector(this), root };
                    }`,
                  })
                : null,
            )
            .catch(() => null);
          const value = (described && !described.exceptionDetails ? described.result.value : undefined) as { selector?: string; root?: boolean; frame?: boolean } | undefined;
          if (value?.frame) {
            inFrames++;
            continue;
          }
          if (typeof value?.selector !== "string") {
            unread++;
            continue;
          }
          // React 自身の処理だけは、ここからは何も分からないとみなす。ページが自分で根に付けた処理 (Enter を扱う keydown など) は、
          // 祖先の処理として残す。捨てると、その処理で操作できる部品を、キー操作のないものとして不適合にしてしまう。
          if (value.root && isBound(listener) && (boundTypes.get(`${listener.backendNodeId}\u0000${listener.handler?.description ?? ""}`)?.size ?? 0) >= REACT_MIN_TYPES) {
            delegated = true;
            continue;
          }
          // React は根の要素の onclick にも、何もしない関数を入れる (iOS の Safari で click を受けるため)。中身のない関数は、何も操作できない。
          if (value.root && EMPTY_FUNCTION.test(listener.handler?.description ?? "")) continue;
          selector = value.selector;
        }
        listeners.push({ type: listener.type, selector });
      }
    }
  } finally {
    await cdp.send("Runtime.releaseObjectGroup", { objectGroup: "kikori-listeners" }).catch(() => undefined);
    await cdp.detach().catch(() => undefined);
  }

  const react = await page.evaluate((typeList) => {
    const wantedTypes = new Set(typeList);
    const found: { type: string; selector: string }[] = [];
    let sawProps = false;
    for (const el of document.querySelectorAll("*")) {
      const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
      if (!key) continue;
      sawProps = true;
      const props = (el as unknown as Record<string, Record<string, unknown> | undefined>)[key] ?? {};
      for (const [name, handler] of Object.entries(props)) {
        const match = /^on([A-Z][A-Za-z]*?)(Capture)?$/.exec(name);
        if (!match || typeof handler !== "function") continue;
        const type = match[1]!.toLowerCase();
        if (wantedTypes.has(type)) found.push({ type, selector: window.__kikori.selector(el) });
      }
    }
    return { found, sawProps };
  }, types);

  return { listeners: [...listeners, ...react.found], delegated, resolved: react.sawProps, truncated, inFrames, unread };
}

export interface ListenerTypes {
  /** window、document、要素のどれかに登録されているイベントの種類 */
  types: string[];
  /** フレームワークが 1 か所でまとめてイベントを受けているか。true なら、types に現れない種類も受けている。 */
  delegated: boolean;
}

/**
 * ページに登録されたイベントの種類を、すべて集める。on で始まる属性の処理も含む。
 * 「この種類の処理はページのどこにもない」と言い切るために使う。
 */
export async function collectListenerTypes(page: Page): Promise<ListenerTypes> {
  const types = new Set<string>();
  const cdp: CDPSession = await page.context().newCDPSession(page);
  try {
    await cdp.send("DOM.enable");
    await cdp.send("DOM.getDocument", { depth: 0 });
    for (const [expression, depth] of [["window", 0], ["document", -1]] as const) {
      // グループの名前を渡すと、Chromium は処理の関数も返す。検査が自分で置いた処理を見分けるのに使う。
      const { result } = await cdp.send("Runtime.evaluate", { expression, objectGroup: "kikori-listeners" });
      if (!result.objectId) throw new Error(`Could not resolve ${expression}.`);
      const found = await cdp.send("DOMDebugger.getEventListeners", { objectId: result.objectId, depth, pierce: true });
      for (const listener of found.listeners) {
        // 検査が自分で置いた処理は、ページのものではない。
        if (!notThePage(listener.handler?.description ?? "") && !PLAYWRIGHT_LISTENER.test(listener.type)) types.add(listener.type);
      }
    }
  } finally {
    await cdp.detach().catch(() => undefined);
  }
  const delegated = await page.evaluate(() => Array.from(document.querySelectorAll("*")).some((el) => "_reactRootContainer" in el || Object.keys(el).some((k) => k.startsWith("__reactContainer$") || k.startsWith("__reactProps$"))));
  return { types: [...types].sort(), delegated };
}
