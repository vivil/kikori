import type { Page } from "playwright";
import { closeWebSockets, freezeNetwork, holdNavigations, withPage, type PageOptions } from "./page.js";
import { getWebSettings } from "./settings.js";

/**
 * 操作で始まる、動きのあるアニメーションを探す (2.3.3)。
 *
 * ページを 2 回開く。1 回めは動きを減らす設定なし、2 回めは設定あり (prefers-reduced-motion: reduce)。
 * どちらでも同じ操作をして、始まったアニメーションを記録する。試す操作は、スクロールとホバー。
 * 設定があっても同じ要素が動いたものを返す。達成基準には、欠かせない動きは除くという例外がある。
 * スクロールで動いたように見える要素があれば、ページを 3 回めに開き、何も操作しなくても動くかどうかを確かめる。
 * ページが独自の設定で動きを止められる場合もある。このため、返したものは不適合とは決めない。
 *
 * 見つけられるのは、CSS のトランジションとアニメーション、Web Animations API、スクロールに連動する
 * タイムラインで宣言された動きに限る。スクリプトがスタイルを少しずつ書き換える動きは、見つけられない。
 * @see https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html
 * @see https://www.w3.org/WAI/WCAG22/Techniques/css/C39
 */

export interface InteractionMotion {
  /** 動いた要素 */
  selector: string;
  trigger: "scroll" | "hover";
  /** ホバーで始まった場合の、ポインタを載せた要素 */
  hovered: string | null;
  /** transition は CSS のトランジション、animation は CSS のアニメーション、script は Web Animations API、scroll-timeline はスクロールに連動するもの */
  kind: "transition" | "animation" | "script" | "scroll-timeline";
  /** 動きを作っているプロパティ */
  properties: string[];
  /** 動きを減らす設定があるときの長さ (ミリ秒)。スクロールに連動するものは null */
  durationMs: number | null;
  /** 設定がないときの長さ (ミリ秒) */
  durationWithoutPreferenceMs: number | null;
}

type Seen = Omit<InteractionMotion, "durationWithoutPreferenceMs"> & {
  /** ホバーで始まったもののうち、ポインタを載せた要素の中でも、それを含む要素でもない所が動いたもの */
  apart?: boolean;
};

/**
 * 位置、大きさ、形を変えるプロパティ。色、透明度、ぼかしの変化は、位置や大きさや形が変わって見えないかぎり、
 * 動きのあるアニメーションにあたらない (WCAG の motion animation の定義)。
 */
const MOTION_PROPERTIES = [
  "transform", "translate", "rotate", "scale", "offsetDistance", "offsetPath", "offsetPosition",
  "top", "right", "bottom", "left", "inset", "insetBlockStart", "insetBlockEnd", "insetInlineStart", "insetInlineEnd",
  "width", "height", "maxWidth", "maxHeight", "minWidth", "minHeight", "inlineSize", "blockSize",
  "margin", "marginTop", "marginRight", "marginBottom", "marginLeft",
  "backgroundPosition", "backgroundPositionX", "backgroundPositionY", "backgroundSize", "clipPath", "fontSize",
];
/**
 * これより短いアニメーションは、途中の段階が 1 コマも描かれないので、動きとして数えない (60 Hz の 1 コマは約 17 ミリ秒)。
 * 動きを減らす設定のときに、長さを 0.01 ミリ秒のようにごく短くするページを、止めたものとして扱うため。
 */
const MIN_DURATION_MS = 17;
/** 操作する前に、ページが自分で始めるアニメーションを見る時間 (ミリ秒) */
const IDLE_MS = 500;
/** スクロールやホバーのあと、アニメーションが始まるのを待つ時間 (ミリ秒) */
const SCROLL_WAIT_MS = 200;
const HOVER_WAIT_MS = 120;
/** ホバーをやめてから、もう一度試すまでの時間 (ミリ秒) */
const HOVER_REST_MS = 100;
const MAX_SCROLL_STEPS = 6;
/** スクロールしないで見比べるときに、余分に待つ時間 (ミリ秒)。ページを開くたびに、タイマーの時刻は少しずれる。 */
const CONTROL_MARGIN_MS = 300;
const MAX_HOVER_TARGETS = 10;

type Phase = "idle" | "off" | "scroll" | "hover" | "control";

interface Watch {
  phase: Phase;
  hovered: string | null;
  /** 直前のスクロール位置 */
  previousTop: number;
  seen: Seen[];
  targets: Element[];
}

declare global {
  interface Window {
    __kikoriMotion?: Watch;
  }
}

/** 設定のあるときとないときの両方で、操作によって動いた要素を返す。 */
export async function findInteractionMotion(options: PageOptions): Promise<InteractionMotion[]> {
  const without = await observe(options, "no-preference");
  // 設定がないときに何も動かなければ、比べるものがない。
  if (without.length === 0) return [];
  const reduced = await observe(options, "reduce");
  const key = (each: Seen): string => `${each.trigger} ${each.selector}`;
  const before = new Map<string, Seen>();
  for (const each of without) if (!before.has(key(each))) before.set(key(each), each);
  const found = new Map<string, InteractionMotion>();
  const apart = new Set<string>();
  for (const each of reduced) {
    const same = before.get(key(each));
    if (!same) continue;
    const known = found.get(key(each));
    if (each.apart) apart.add(key(each));
    if (known) known.properties = [...new Set([...known.properties, ...each.properties])];
    else {
      const { apart: _, ...rest } = each;
      found.set(key(each), { ...rest, durationWithoutPreferenceMs: same.durationMs });
    }
  }
  const motions = [...found.values()];
  // タイマーで始まるアニメーションが、たまたまスクロールの間に始まることがある。これはページが自分で始めた動きで、2.2.2 の対象。
  // スクロールで始まったように見えるものがあれば、ページをもう一度開き、何も操作しないで同じ時間だけ待つ。
  // そこでも動いた要素は、スクロールが原因とは言えないので除く。
  // ホバーも同じ。タイマーが要素を作り続けるページでは、2 回載せても、どちらでも同じ場所の要素が動く。
  // ポインタを載せた要素の中か、それを含む要素が動いたものは、載せたことが原因なので確かめない。
  const doubtful = (each: InteractionMotion): boolean => (each.trigger === "scroll" ? each.kind !== "scroll-timeline" : apart.has(key(each)));
  if (!motions.some(doubtful)) return motions;
  const unprompted = await observeUnprompted(options);
  return motions.filter((each) => !doubtful(each) || !unprompted.has(each.selector));
}

/** ページを開き、何も操作しないで、スクロールを試すのと同じ時間だけ待つ。その間に動きのあるアニメーションが始まった要素を返す。 */
async function observeUnprompted(options: PageOptions): Promise<Set<string>> {
  const beforeLoad = (page: Page): Promise<void> => page.emulateMedia({ reducedMotion: "reduce" });
  return withPage({ ...options, check: "interaction_motion", beforeLoad, mustStay: true, holdMoves: "note" }, async (page) => {
    await page.evaluate(watchMotion, { properties: MOTION_PROPERTIES, minDurationMs: MIN_DURATION_MS, phase: "control" as Phase });
    await page.waitForTimeout(IDLE_MS + MAX_SCROLL_STEPS * SCROLL_WAIT_MS + CONTROL_MARGIN_MS);
    return new Set(await page.evaluate(() => window.__kikoriMotion?.seen.map((each) => each.selector) ?? []));
  });
}

/** ページを開き、スクロールとホバーを試して、それで始まった動きのあるアニメーションを返す。 */
async function observe(options: PageOptions, reducedMotion: "reduce" | "no-preference"): Promise<Seen[]> {
  // ページのスクリプトは、読み込みの時点で設定を読むことがある。読み込む前に設定を決めておく。
  const beforeLoad = (page: Page): Promise<void> => page.emulateMedia({ reducedMotion });
  return withPage({ ...options, check: "interaction_motion", beforeLoad, mustStay: true, holdMoves: "quiet" }, async (page) => {
    // ページを移動する要求と、GET 以外の要求は止める。ホバーで何かを送信させないため。
    await holdNavigations(page, { blockWrites: true });
    // 開いている WebSocket は、ホバーをサーバーへ伝えうる。GET 以外の要求と同じく、試す前に閉じる。
    if (getWebSettings().storageState !== null) await freezeNetwork(page);
    else await closeWebSockets(page);

    const seen: Seen[] = [];
    const take = async (): Promise<Seen[]> => page.evaluate(() => window.__kikoriMotion?.seen.splice(0) ?? []);
    const setPhase = (phase: Phase, hovered: string | null = null): Promise<void> =>
      page.evaluate((next) => {
        if (window.__kikoriMotion) Object.assign(window.__kikoriMotion, next);
      }, { phase, hovered });

    await page.evaluate(watchMotion, { properties: MOTION_PROPERTIES, minDurationMs: MIN_DURATION_MS, phase: "idle" as Phase });
    await page.waitForTimeout(IDLE_MS);

    // --- スクロール ---
    const steps = await page.evaluate((max) => Math.min(max, Math.ceil((document.documentElement.scrollHeight - window.innerHeight) / (window.innerHeight * 0.8))), MAX_SCROLL_STEPS);
    await setPhase("scroll");
    for (let step = 1; step <= steps; step++) {
      await page.evaluate((to) => {
        if (window.__kikoriMotion) window.__kikoriMotion.previousTop = window.scrollY;
        window.scrollTo({ top: to * window.innerHeight * 0.8, behavior: "instant" });
      }, step);
      await page.waitForTimeout(SCROLL_WAIT_MS);
    }
    seen.push(...(await take()));
    await setPhase("off");
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));

    // --- ホバー ---
    const targets = await page.evaluate(pickHoverTargets, { max: MAX_HOVER_TARGETS, properties: MOTION_PROPERTIES });
    const hover = async (index: number): Promise<Seen[]> => {
      await setPhase("off");
      await page.mouse.move(0, 0);
      const at = await page.evaluate((i) => {
        const el = window.__kikoriMotion?.targets[i];
        if (!el) return null;
        el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        const box = el.getBoundingClientRect();
        return { x: box.left + box.width / 2, y: box.top + box.height / 2, selector: window.__kikori.selector(el) };
      }, index);
      if (!at) return [];
      await page.waitForTimeout(HOVER_REST_MS);
      await take();
      await setPhase("hover", at.selector);
      await page.mouse.move(at.x, at.y);
      await page.waitForTimeout(HOVER_WAIT_MS);
      return take();
    };
    for (let index = 0; index < targets; index++) {
      const first = await hover(index);
      if (first.length === 0) continue;
      // たまたま同じときに始まったアニメーションを除くため、もう一度載せて、同じ要素がまた動くものだけを残す。
      const again = new Set((await hover(index)).map((each) => each.selector));
      seen.push(...first.filter((each) => again.has(each.selector)));
    }
    await setPhase("off");
    await page.mouse.move(0, 0);
    return seen;
  });
}

/**
 * ブラウザ側で実行する。新しく始まったアニメーションを、描画のたびに調べて記録する。
 * 操作する前から動いていたものと、操作していない間に始まったものは、ページが自分で始めたものなので記録しない。
 * phase が control のときは逆に、何も操作しないで始まったものを記録する。
 */
function watchMotion({ properties, minDurationMs, phase }: { properties: string[]; minDurationMs: number; phase: Phase }): void {
  const watch: Watch = { phase, hovered: null, previousTop: 0, seen: [], targets: [] };
  window.__kikoriMotion = watch;
  const known = new WeakSet<Animation>();
  /** 操作していない間にアニメーションが始まった要素 */
  const spontaneous = new WeakSet<Element>();
  const pinned = (el: Element): boolean => {
    for (let node: Element | null = el; node; node = window.__kikori.flatParent(node)) {
      const position = getComputedStyle(node).position;
      if (position === "fixed" || position === "sticky") return true;
    }
    return false;
  };
  const tick = (): void => {
    if (window.__kikoriMotion !== watch) return;
    for (const animation of document.getAnimations()) {
      const effect = animation.effect;
      if (!(effect instanceof KeyframeEffect) || !effect.target) continue;
      // スクロールに連動するアニメーションは、ページを開いたときからあり、スクロールした分だけ進む。
      const scrollDriven = animation.timeline !== null && !(animation.timeline instanceof DocumentTimeline);
      if (known.has(animation)) continue;
      if (scrollDriven && watch.phase !== "scroll") continue;
      // スクロールに連動するものは、画面の外にあるうちは既知にしない。画面に入って動いたときに記録する。
      if (!scrollDriven) known.add(animation);
      const target = effect.target;
      const moving = properties.filter((property) => effect.getKeyframes().some((frame) => property in frame));
      if (moving.length === 0) {
        known.add(animation);
        continue;
      }
      const timing = effect.getComputedTiming();
      const repeats = Number.isFinite(timing.iterations) ? Number(timing.iterations) : 1;
      const durationMs = Number(timing.duration) * repeats;
      if (!scrollDriven && !(durationMs > minDurationMs)) continue;
      const kind = scrollDriven ? "scroll-timeline" : animation instanceof CSSTransition ? "transition" : animation instanceof CSSAnimation ? "animation" : "script";
      if (watch.phase === "control") {
        // 何も操作していないので、見えているかどうかによらず、始まったものをすべて記録する。
        if (!scrollDriven) watch.seen.push({ selector: window.__kikori.selector(target), trigger: "scroll", hovered: null, kind, properties: moving, durationMs: Math.round(durationMs) });
        continue;
      }
      if (watch.phase === "idle" && !scrollDriven) {
        spontaneous.add(target);
        continue;
      }
      if (watch.phase === "off" || watch.phase === "idle" || spontaneous.has(target)) continue;
      // 見えないところで動いても、動きは伝わらない。
      const box = target.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0 || box.bottom <= 0 || box.top >= window.innerHeight || box.right <= 0 || box.left >= window.innerWidth) continue;
      if (watch.phase === "scroll" && !scrollDriven && !pinned(target)) {
        // スクロールの前から全体が見えていた要素は、スクロールで現れたものではない。たまたま同じときに動いたものとして除く。
        const top = box.top + window.scrollY;
        const bottom = box.bottom + window.scrollY;
        if (top >= watch.previousTop && bottom <= watch.previousTop + window.innerHeight) continue;
      }
      known.add(animation);
      const over = watch.phase === "hover" && watch.hovered !== null ? window.__kikori.find(watch.hovered) : null;
      watch.seen.push({
        selector: window.__kikori.selector(target),
        trigger: watch.phase === "hover" ? "hover" : "scroll",
        hovered: watch.phase === "hover" ? watch.hovered : null,
        kind,
        properties: moving,
        durationMs: scrollDriven ? null : Math.round(durationMs),
        ...(watch.phase === "hover" && over && !over.contains(target) && !target.contains(over) ? { apart: true } : {}),
      });
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/**
 * ブラウザ側で実行する。ポインタを載せる要素を選んで記憶し、その数を返す。
 * 動きのあるトランジションを宣言している要素を先に、リンクやボタンをそのあとに選ぶ。
 */
function pickHoverTargets({ max, properties }: { max: number; properties: string[] }): number {
  const watch = window.__kikoriMotion;
  if (!watch) return 0;
  const hyphenated = properties.map((property) => property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`));
  const declares = (el: Element): boolean => {
    const style = getComputedStyle(el);
    const durations = style.transitionDuration.split(",").map((value) => parseFloat(value) * (value.trim().endsWith("ms") ? 1 : 1000));
    return style.transitionProperty.split(",").some((name, index) => {
      const property = name.trim();
      return (durations[index % durations.length] ?? 0) > 0 && (property === "all" || hyphenated.includes(property));
    });
  };
  // 見えないものと、操作できないものには、ポインタを載せない。
  const kikori = window.__kikori;
  const shown = (el: Element): boolean => kikori.isVisible(el) && !kikori.hiddenByClip(el) && !kikori.isInert(el);
  const interactive = new Set(document.querySelectorAll("a[href], button, [role='button'], [role='menuitem'], [role='tab'], summary, [tabindex]:not([tabindex='-1'])"));
  const all = [...(document.body ?? document.documentElement).querySelectorAll("*")].filter(shown);
  const declared = all.filter(declares);
  watch.targets = [...new Set([...declared.filter((el) => interactive.has(el)), ...declared, ...all.filter((el) => interactive.has(el))])].slice(0, max);
  return watch.targets.length;
}
