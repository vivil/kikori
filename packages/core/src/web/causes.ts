import type { Page } from "playwright";
import type { ElementInfo } from "./helpers.js";

/**
 * ページの中で起きた変化を、それを起こしたイベントに結び付ける。
 *
 * 操作の検査は、フォーカス、ポインタ、キー、値の変更をページに与えて、起きた変化を読む。変化が操作の直後に起きただけでは、
 * 操作が原因とは言えない。読み込みのときに始まったタイマーが、たまたま重なることがあるため。そこで、次の 2 つで原因を決める。
 *
 * 1. 変化が起きたときに処理の途中だったイベントを記録する (installCauses、installEffects)。イベントの処理が 1 秒以内のタイマーで
 *    遅らせた変化も、元のイベントに結び付ける。どの検査も、イベントは __kikoriCauses.current() で読み、window.event は使わない。
 * 2. イベントが分からない変化は、操作のせいとも、関係がないとも言わない。読み込みを待ってから起こした変化 (fetch のあとの処理) は、
 *    ページの中からはイベントとのつながりが見えないため。何もしないときとの比較か、もう一度の操作で、同じことが起きるかを確かめる。
 */
export interface Cause {
  /** イベントの種類 */
  type: string;
  /** イベントを受けた要素。文書や window なら、その値 */
  target: EventTarget | null;
  /** イベントが起きた時刻 (performance.now) */
  at: number;
  /** キーのイベントなら、押したキー */
  key: string | null;
  trusted: boolean;
}

export interface KikoriCauses {
  /** いま動いている処理の元になったイベント。分からなければ null。 */
  current(): Cause | null;
  /** イベントの処理が 1 秒以内のタイマーで遅らせた仕事のうち、まだ動いていないものが、すべて動き終えるまでの時間 (ミリ秒)。なければ 0 */
  delayedMs(): number;
  /** フォーカスを受けた処理が、タイマーで仕事を遅らせた要素 */
  delayedOnFocus: Set<Element>;
  /**
   * root とその中の開いた shadow root の書き換えを、起こしたイベントと一緒に記録し始める。あとから加わった shadow root も見る。
   * 書き換えの記録は、変えた処理のすぐあとに届くので、原因のイベントをそこで読める。検査ごとに MutationObserver を書かず、これを使う。
   * onRoot は、見始めた木 (root と shadow root) ごとに 1 回だけ呼ぶ。
   * 同じ値を書き直しただけの記録は、何も変えていないので、どの検査にも渡さない。
   */
  watchChanges(root: Node & ParentNode, options: MutationObserverInit, onRecords?: (records: MutationRecord[], from: Cause | null) => void, onRoot?: (root: Node & ParentNode) => void): ChangeLog;
  /** 子を入れ替えても、文字は同じままか。要素ごと作り直した書き換えも含む。要素は別のものになるので、文字の変化だけを見る検査が使う。 */
  sameWords(record: MutationRecord): boolean;
  /** 子を入れ替えても、文字も、要素とその属性も同じままか。画像の替わりも見分けたい検査が使う。 */
  sameContent(record: MutationRecord): boolean;
}

/** 書き換えの記録 */
export interface ChangeLog {
  /** イベントの処理が変えたか加えたと分かるもの */
  caused: Set<Node>;
  /** 原因の分からない変化が起きた回数 */
  uncaused: Map<Node, number>;
  /** 同じ値を書き直したもの。何も変わっていないので、上の 2 つには入れず、同じ分け方で別に覚える。前からあった内容を、出し直したかを知りたい検査が使う。 */
  rewritten: Pick<ChangeLog, "caused" | "uncaused">;
  /** 見ている木のうち、いまページにあるもの。始めに渡した root が先頭で、そのあとに開いた shadow root が続く */
  roots: Set<Node & ParentNode>;
  /** root と、その中の開いた shadow root も見る。すでに見ているものは、重ねて見ない */
  follow(root: Node & ParentNode): void;
  stop(): void;
}

/** 起きた変化。from は、変化を起こした処理が受けていたイベント。分からなければ null。 */
export type Effect = { from: Cause | null; at: number } & (
  | { kind: "url"; url: string }
  | { kind: "title"; before: string; title: string }
  | { kind: "heading" }
  | { kind: "window"; url: string }
  /** スクリプトがフォーカスを別の要素へ移した (focus() か、ダイアログを開く呼び出し) */
  | { kind: "focus"; to: Element }
);

declare global {
  interface Window {
    __kikoriCauses?: KikoriCauses;
    __kikoriEffects?: Effect[];
    /** 変化を記録した直後に呼ぶ関数。フォーカスの移動のように、あとからでは読めなくなることを、その場で読むために使う。 */
    __kikoriOnEffect?: (effect: Effect) => void;
  }
}

/**
 * 処理の原因を知るために、検査が置くイベントの処理。ページに登録された処理を数えるときは、これを除く (page.ts の OWN_LISTENER)。
 * ブラウザ側で実行する。外側の変数は参照できない。すでに置いてあれば、何もしない。
 */
function installCauses(): void {
  if (window.__kikoriCauses) return;
  /** 処理が遅らせた変化を、元のイベントに結び付けてよい長さ。これより後の変化は、時間制限のように別の原因と区別できない。 */
  const DELAY_MS = 1000;
  /** 処理が返ったあとに続く、Promise の処理をたどる段数。別のタスクには及ばない。 */
  const HOPS = 30;
  const dispatching: (Cause & { event: Event })[] = [];
  /** inherited は、イベントの処理が遅らせた仕事の、元のイベント。lingering は、スクリプトが起こしたイベントの処理に続く Promise の処理の、元のイベント。 */
  const state: { inherited: Cause | null; lingering: Cause | null; continuing: boolean; mixed: boolean } = { inherited: null, lingering: null, continuing: false, mixed: false };
  const TYPES = [
    "focus", "focusin", "blur", "focusout", "input", "change", "submit", "invalid", "click", "keydown", "keypress", "keyup",
    "pointerdown", "pointerup", "mousedown", "mouseup", "pointerover", "pointerenter", "pointermove", "mouseover", "mouseenter", "mousemove",
  ];
  const microtask = window.queueMicrotask.bind(window);
  const after = (hops: number, done: () => void): void => {
    if (hops === 0) done();
    else microtask(() => after(hops - 1, done));
  };
  // 関数の名前は、検査が自分で置いた処理を見分ける目印になる (OWN_LISTENER)。
  function kikoriHoldWatch(event: Event): void {
    const cause: Cause = { type: event.type, target: event.target, at: performance.now(), key: event instanceof KeyboardEvent ? event.key : null, trusted: event.isTrusted };
    dispatching.push({ ...cause, event });
    // 検査が el.focus() や dispatchEvent() で起こしたイベントでは、処理に続く Promise の処理が、イベントを配り終えてから動く。
    // 続けて別の要素のイベントが起きていたら、どちらの続きか分からないので、原因は決めない。
    if (state.lingering) {
      if (state.lingering.target !== cause.target) state.mixed = true;
      return;
    }
    state.lingering = cause;
    // 続きの処理が動き始めるまでは、結び付けない。イベントを起こしたスクリプトの、すぐ次の行の変化は、そのイベントが原因ではない。
    // 無関係なタイマーが、focus() のあとでダイアログを開いたり、要素を取り除いて blur を起こしたあとで focus() を呼んだりする。
    after(1, () => {
      state.continuing = true;
    });
    after(HOPS, () => {
      state.lingering = null;
      state.continuing = false;
      state.mixed = false;
    });
  }
  for (const type of TYPES) window.addEventListener(type, kikoriHoldWatch, true);
  /** いま処理の途中にあるイベントのうち、いちばん外側のもの。利用者の操作にいちばん近い。 */
  const current = (): Cause | null => {
    // 配り終えたイベントは、eventPhase が NONE に戻る。
    const live = dispatching.filter((each) => each.event.eventPhase !== Event.NONE);
    dispatching.splice(0, dispatching.length, ...live);
    return state.inherited ?? live[0] ?? (state.mixed || !state.continuing ? null : state.lingering);
  };
  // イベントの処理がタイマーで少しだけ遅らせた変化は、そのイベントが原因。
  // 遅らせた仕事がまだ残っているかを、検査が待つために、動く予定の時刻を覚えておく。
  const pending = new Map<number, number>();
  const delayedMs = (): number => {
    const now = performance.now();
    // ページが clearTimeout を先に取り出して持っていると、取り消したことが分からず、記録が残る。予定の時刻を過ぎたものは、待たない。
    for (const [id, due] of pending) if (due < now - 100) pending.delete(id);
    return pending.size === 0 ? 0 : Math.max(1, Math.ceil(Math.max(...pending.values()) - now));
  };
  const delayedOnFocus = new Set<Element>();
  /** handler を、from が原因の仕事として動かす。続く Promise の処理も、同じ原因とする。 */
  const run = (from: Cause, handler: (...args: unknown[]) => unknown, self: unknown, args: unknown[]): unknown => {
    state.inherited = from;
    // 続く Promise の処理は、次のタスクが始まる前にすべて動く。段数を数えて戻すので、別のタスクの原因にはならない。
    after(HOPS, () => {
      if (state.inherited === from) state.inherited = null;
    });
    return handler.apply(self, args);
  };
  for (const name of ["clearTimeout", "clearInterval"] as const) {
    const clear = window[name] as (id?: number) => void;
    window[name] = function (id?: number): void {
      if (id !== undefined) pending.delete(Number(id));
      clear.call(window, id);
    } as typeof window.clearTimeout;
  }
  const timeout = window.setTimeout as unknown as (this: Window, ...args: unknown[]) => number;
  window.setTimeout = function (this: unknown, handler: TimerHandler, delay?: number, ...rest: unknown[]): number {
    const from = current();
    const wait = Math.max(0, Number(delay) || 0);
    // タイマーの中からさらにタイマーで遅らせたものは、合わせた長さで比べる。1 秒以内のタイマーをつないだだけの時間制限を、元のイベントのせいにしないため。
    const delayed = from && state.inherited ? performance.now() + wait - from.at : wait;
    if (!from || typeof handler !== "function" || delayed > DELAY_MS) return timeout.call(window, handler, delay, ...rest);
    if ((from.type === "focus" || from.type === "focusin") && from.target instanceof Element) delayedOnFocus.add(from.target);
    const wrapped = function (this: unknown, ...args: unknown[]): unknown {
      pending.delete(id);
      return run(from, handler as (...a: unknown[]) => unknown, this, args);
    };
    const id = timeout.call(window, wrapped, delay, ...rest);
    pending.set(id, performance.now() + wait);
    return id;
  } as typeof window.setTimeout;
  const frame = window.requestAnimationFrame;
  window.requestAnimationFrame = function (callback: FrameRequestCallback): number {
    const from = current();
    if (!from || typeof callback !== "function" || performance.now() - from.at > DELAY_MS) return frame.call(window, callback);
    return frame.call(window, (time) => run(from, callback as (...a: unknown[]) => unknown, undefined, [time]));
  };
  const sameWords = (record: MutationRecord): boolean => {
    const kikori = window.__kikori;
    const words = (nodes: NodeList): string => [...nodes].map((node) => (node instanceof Element ? kikori.wordsOf(node) : node instanceof Text ? node.data : "")).join("");
    return record.type === "childList" && words(record.addedNodes) === words(record.removedNodes);
  };
  const sameContent = (record: MutationRecord): boolean =>
    sameWords(record) && record.addedNodes.length === record.removedNodes.length && [...record.addedNodes].every((node, index) => node.isEqualNode(record.removedNodes[index]!));
  /**
   * 同じ値の書き直しか。古い値は、記録が届いたときの値と比べる。
   * 子の入れ替えは、文字だけを入れ替えたときに限る。要素が替わると、値が同じでも、フォーカスや開いた状態が失われるため。
   */
  const rewritesSameValue = (record: MutationRecord): boolean => {
    if (record.type === "attributes") return record.oldValue === (record.target as Element).getAttributeNS(record.attributeNamespace, record.attributeName!);
    if (record.type === "characterData") return record.oldValue === (record.target as CharacterData).data;
    return record.addedNodes.length > 0 && [...record.addedNodes, ...record.removedNodes].every((node) => node instanceof Text) && sameWords(record);
  };
  const watchChanges: KikoriCauses["watchChanges"] = (root, options, onRecords, onRoot) => {
    const changes = { caused: new Set<Node>(), uncaused: new Map<Node, number>() };
    const rewritten = { caused: new Set<Node>(), uncaused: new Map<Node, number>() };
    const note = (into: ChangeLog["rewritten"], records: MutationRecord[], from: Cause | null): void => {
      for (const node of new Set<Node>(records.flatMap((record) => [record.target, ...record.addedNodes]))) {
        if (from) into.caused.add(node);
        else into.uncaused.set(node, (into.uncaused.get(node) ?? 0) + 1);
      }
    };
    const roots = new Set<Node & ParentNode>();
    const known = new WeakSet<Node>();
    const observer = new MutationObserver((all) => {
      const from = current();
      const records: MutationRecord[] = [];
      const same: MutationRecord[] = [];
      for (const record of all) (rewritesSameValue(record) ? same : records).push(record);
      note(rewritten, same, from);
      if (records.length === 0) return;
      note(changes, records, from);
      // 部品を外したときは、その shadow root を数えない。戻したときは、下でまた加わる。
      if (records.some((record) => record.removedNodes.length > 0)) for (const each of roots) if (each !== root && !each.isConnected) roots.delete(each);
      // 部品をあとから加えたときは、その shadow root の中の書き換えも見る。
      for (const record of records) for (const node of record.addedNodes) if (node instanceof Element) for (const inner of window.__kikori.openRoots(node)) watch(inner);
      onRecords?.(records, from);
    });
    const watch = (each: Node & ParentNode): void => {
      roots.add(each);
      if (known.has(each)) return;
      known.add(each);
      // 古い値は、見ている種類にだけ求める。求めると、その種類も見始めてしまう。
      observer.observe(each, { subtree: true, ...options, ...(options.attributes || options.attributeFilter ? { attributeOldValue: true } : {}), ...(options.characterData ? { characterDataOldValue: true } : {}) });
      onRoot?.(each);
    };
    const follow = (top: Node & ParentNode): void => [top, ...window.__kikori.openRoots(top)].forEach(watch);
    follow(root);
    return { ...changes, rewritten, roots, follow, stop: () => observer.disconnect() };
  };
  window.__kikoriCauses = { current, delayedMs, delayedOnFocus, watchChanges, sameWords, sameContent };
}

/** 変化の原因を記録し始める。文書が替わったら、もう一度呼ぶ。 */
export async function trackCauses(page: Page): Promise<void> {
  await page.evaluate(installCauses);
}

/**
 * ブラウザ側で実行する。URL、題名、最初の h1、新しいウィンドウ、フォーカスの移動を、原因のイベントと一緒に記録し始める。
 * installCauses のあとで呼ぶ。外側の変数は参照できない。
 */
function installEffects(): void {
  if (window.__kikoriEffects) return;
  const causes = window.__kikoriCauses!;
  const log: Effect[] = [];
  window.__kikoriEffects = log;
  type Entry = Effect extends infer E ? (E extends Effect ? Omit<E, "from" | "at"> : never) : never;
  const add = (entry: Entry, from: Cause | null = causes.current()): void => {
    const effect = { ...entry, from, at: performance.now() } as Effect;
    log.push(effect);
    // 数秒おきに書き換わり続けるページで、記録が増え続けないようにする。
    if (log.length > 2000) log.splice(0, 1000);
    window.__kikoriOnEffect?.(effect);
  };
  if ("navigation" in window) EventTarget.prototype.addEventListener.call(navigation, "currententrychange", () => add({ kind: "url", url: location.href }));

  let title = document.title.trim();
  // 書き換えのたびに読むので、ページの全体はたどらない。h1 のある木が 2 つ以上あるときだけ、ページの順で最初のものを選ぶ。
  const headingNow = (): string => {
    const tops = [...changes.roots].flatMap((root) => root.querySelector("h1") ?? []);
    return window.__kikori.squeeze(window.__kikori.wordsOf(tops.length > 1 ? window.__kikori.queryAll("h1")[0] : tops[0]));
  };
  const changes = causes.watchChanges(document, { childList: true, characterData: true, attributes: true }, () => {
    // 記録はイベントの処理のすぐあとに届くので、add の中でも原因のイベントを読める。
    const now = document.title.trim();
    if (now !== title) {
      add({ kind: "title", before: title, title: now });
      title = now;
    }
    const top = headingNow();
    if (top !== heading) {
      heading = top;
      add({ kind: "heading" });
    }
  });
  // 記録が届くのは、この処理が終わったあとなので、始めの見出しは、見始めてから読む。
  let heading = headingNow();

  const open = window.open;
  window.open = function (this: Window, ...args: Parameters<typeof window.open>): ReturnType<typeof window.open> {
    let url = "about:blank";
    try {
      if (args[0] !== undefined && String(args[0]) !== "") url = new URL(String(args[0]), document.baseURI).href;
    } catch {
      url = String(args[0]);
    }
    add({ kind: "window", url });
    return open.apply(this, args);
  };

  const active = (): Element | null => {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el;
  };
  // フォーカスを移す呼び出し。ダイアログを開く呼び出しは、focus() を通らずに中へフォーカスを移す。
  // focus() の中から別の focus() が呼ばれると、内側が先に記録する。外側は、終わったときの位置が記録と同じなら、重ねて記録しない。
  const wrap = (proto: object, name: string): void => {
    const original = (proto as Record<string, unknown>)[name];
    if (typeof original !== "function") return;
    Object.defineProperty(proto, name, {
      configurable: true,
      enumerable: true,
      writable: true,
      value: function (this: unknown, ...args: unknown[]): unknown {
        const before = active();
        const at = log.length;
        // 移した先の focus イベントは、この呼び出しの中で配り終わる。それを原因と取り違えないよう、呼び出す前に読む。
        const from = causes.current();
        try {
          return Reflect.apply(original, this, args);
        } finally {
          const now = active();
          const known = log.slice(at).some((each) => each.kind === "focus" && each.to === now);
          if (now && now !== before && now !== document.body && !known) add({ kind: "focus", to: now }, from);
        }
      },
    });
  };
  wrap(HTMLElement.prototype, "focus");
  wrap(SVGElement.prototype, "focus");
  wrap(HTMLElement.prototype, "showPopover");
  wrap(HTMLElement.prototype, "togglePopover");
  for (const name of ["show", "showModal"]) wrap(HTMLDialogElement.prototype, name);
}

/** URL、題名、最初の h1、新しいウィンドウ、フォーカスの移動を、原因と一緒に記録し始める。文書が替わったら、もう一度呼ぶ。 */
export async function trackEffects(page: Page): Promise<void> {
  await trackCauses(page);
  await page.evaluate(installEffects);
}

/** 変化の記録を、検査の側へ渡す形にしたもの。フォーカスの移動は、要素のまま使うので含めない。 */
export interface EffectReport {
  kind: "url" | "title" | "heading" | "window";
  /** 移った先の URL (url、window) */
  url: string;
  /** 変わる前と変わったあとの題名 (title) */
  before: string;
  title: string;
  /** 原因のイベント。分からなければ null。 */
  from: { type: string; target: ElementInfo | null; /** 検査が付けた目印 (data-kikori-probe) */ mark: string | null; key: string | null; at: number } | null;
}

/** ブラウザ側で実行する。まだ読んでいない変化の記録を返して、空にする。 */
function drainEffects(kinds: string[]): EffectReport[] {
  const log = window.__kikoriEffects;
  if (!log) return [];
  const taken = log.filter((each) => kinds.includes(each.kind));
  log.splice(0, log.length, ...log.filter((each) => !kinds.includes(each.kind) && each.kind !== "focus"));
  const kikori = window.__kikori;
  const describe = (el: Element): ElementInfo =>
    el.isConnected
      ? kikori.describe(el)
      : { selector: el.id ? `#${CSS.escape(el.id)}` : el.tagName.toLowerCase(), tag: el.tagName.toLowerCase(), role: el.getAttribute("role"), text: kikori.squeeze(kikori.wordsOf(el), 80) };
  return taken.map((each) => ({
    kind: each.kind as EffectReport["kind"],
    url: "url" in each ? each.url : "",
    before: each.kind === "title" ? each.before : "",
    title: each.kind === "title" ? each.title : "",
    from: each.from && {
      type: each.from.type,
      target: each.from.target instanceof Element ? describe(each.from.target) : null,
      mark: each.from.target instanceof Element ? (each.from.target.closest("[data-kikori-probe]")?.getAttribute("data-kikori-probe") ?? null) : null,
      key: each.from.key,
      at: each.from.at,
    },
  }));
}

/** まだ読んでいない変化の記録を、種類を選んで取り出す。文書が替わる途中なら、空を返す。 */
export async function takeEffects(page: Page, ...kinds: EffectReport["kind"][]): Promise<EffectReport[]> {
  return page.evaluate(drainEffects, kinds).catch(() => []);
}

/** 何もしないときの変化を見る時間 (ミリ秒)。1 秒ごとに書き換わる時計や、数えている題名を見つけられる長さにする。 */
export const IDLE_WATCH_MS = 1200;

/** 操作をせずに待ち、その間にひとりでに変わったものの種類を返す。操作のせいか分からない変化を、報告する前に使う。 */
export async function changesWhenIdle(page: Page, ...kinds: EffectReport["kind"][]): Promise<Set<EffectReport["kind"]>> {
  await takeEffects(page, ...kinds);
  await page.waitForTimeout(IDLE_WATCH_MS);
  return new Set((await takeEffects(page, ...kinds)).filter((each) => each.from === null).map((each) => each.kind));
}
