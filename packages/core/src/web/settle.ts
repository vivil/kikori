import type { Page } from "playwright";

/**
 * 動いているページが落ち着くのを待つ。何を待つかで関数を分ける。
 * - layoutSettled: 幅を変えたあと、配置が落ち着くのを待つ。
 * - pageSettled: 部品を押したあと、動きが終わり、中身が増えなくなるのを待つ。
 * タイマーで遅らせた処理と、移動の応答を待つのは page.ts (waitForDelayedWork、awaitPendingMove)。
 */
export interface SettleTools {
  /**
   * いま動いているアニメーション。ending は、待てば自分で終わるもの。endless は、くり返し続けるもの。
   * スクロールに連動するものは、時間では進まないので、ending にも endless にも入れない。
   */
  running(kind: "ending" | "endless" | "any"): Animation[];
  /** ページにあるアニメーションのすべて。終わったもの、止めてあるものも含む。document.getAnimations は shadow root の中を返さないので、開いた shadow root ごとに集める。 */
  animations(): Animation[];
  /** 変えた見た目が描かれるのを待つ。描画が止まっているページのために、limitMs で切り上げられる。 */
  painted(limitMs?: number): Promise<void>;
}

declare global {
  interface Window {
    __kikoriSettle: SettleTools;
  }
}

/** ブラウザ側で実行する。外側の変数は参照できない。 */
export function installSettle(): void {
  window.__kikoriSettle = {
    running(kind) {
      return window.__kikoriSettle.animations().filter((animation) => {
        if (animation.playState !== "running") return false;
        if (kind === "any") return true;
        const end = animation.effect?.getComputedTiming().endTime;
        return typeof end === "number" && (Number.isFinite(end) ? kind === "ending" : kind === "endless");
      });
    },
    animations: () => [document, ...window.__kikori.openRoots()].flatMap((root) => root.getAnimations()),
    painted: (limitMs) =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        if (limitMs !== undefined) setTimeout(resolve, limitMs);
      }),
  };
}

/** 配置が落ち着くのを待つ上限 (ms) */
export const LAYOUT_LIMIT_MS = 3000;
/** ページの大きさが、この長さ (ms) 変わらなければ、落ち着いたとみなす。リサイズの処理を 500ms ほど遅らせるページも待てる長さにする。 */
const LAYOUT_QUIET_MS = 600;

/**
 * 幅を変えたあと、配置が落ち着くのを待つ。落ち着けば true、上限まで待っても変わり続けていれば false。
 * 幅の遷移 (transition) や、リサイズの処理を遅らせて (debounce) 配置し直すスクリプトは、すぐには終わらない。
 * 途中の配置を測ると、落ち着いたあとはスクロールしないページを、不適合にしてしまう。
 * - 終わりのあるアニメーションと遷移が終わるのを待つ。
 * - 文書の大きさ (scrollWidth、scrollHeight) が、LAYOUT_QUIET_MS の間変わらなくなるまで待つ。
 */
export async function layoutSettled(page: Page): Promise<boolean> {
  const started = Date.now();
  await page.waitForTimeout(200);
  await page
    .evaluate(async (limit) => {
      const ends = window.__kikoriSettle.running("ending").map((animation) => animation.finished.catch(() => undefined));
      await Promise.race([Promise.all(ends), new Promise((resolve) => setTimeout(resolve, limit))]);
    }, LAYOUT_LIMIT_MS - 200)
    .catch(() => undefined);
  // 長いアニメーションを待ちきったあとも、大きさが変わらないかを確かめる時間は残す。
  const deadline = Math.max(started + LAYOUT_LIMIT_MS, Date.now() + LAYOUT_QUIET_MS + 200);
  let last = "";
  let since = Date.now();
  while (Date.now() < deadline) {
    const size = await page
      .evaluate(() => {
        const html = document.documentElement;
        const body = document.body;
        return [html.scrollWidth, html.scrollHeight, body?.scrollWidth ?? 0, body?.scrollHeight ?? 0].join(",");
      })
      .catch(() => "");
    if (size !== last) {
      last = size;
      since = Date.now();
    } else if (Date.now() - since >= LAYOUT_QUIET_MS) return true;
    await page.waitForTimeout(100);
  }
  return false;
}

/** 部品を押したあと、アニメーションが終わり、ページの大きさと要素の数が落ち着くまで待つ。limitMs で落ち着かなければ false。 */
export async function pageSettled(page: Page, limitMs: number): Promise<boolean> {
  const deadline = Date.now() + limitMs;
  let last = "";
  while (Date.now() < deadline) {
    await page.waitForTimeout(120);
    const now = await page
      .evaluate(() => {
        const root = document.documentElement;
        return `${window.__kikoriSettle.running("ending").length}|${root.scrollWidth}x${root.scrollHeight}|${document.querySelectorAll("*").length}`;
      })
      .catch(() => "moving");
    if (now === last && now.startsWith("0|")) return true;
    last = now;
  }
  return false;
}
