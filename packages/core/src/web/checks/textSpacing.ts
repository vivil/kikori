import { tr } from "../../i18n.js";
import { snap } from "../record.js";
import { withPage } from "../page.js";
import { failure } from "../../findings.js";
import { SC, summarize, type CheckResult, type Finding } from "../../types.js";
import type { TextMeasure } from "../helpers.js";

export interface TextSpacingOptions {
  url: string;
  width?: number;
  height?: number;
  waitForSelector?: string;
  waitMs?: number;
}

/** 達成基準 1.4.12 が求める 4 つの値。利用者スタイルシートを模して !important で上書きする。 */
export const TEXT_SPACING_CSS = `
* {
  line-height: 1.5 !important;
  letter-spacing: 0.12em !important;
  word-spacing: 0.16em !important;
}
p {
  margin-bottom: 2em !important;
}
`;

const TEXT_LIMIT = 1500;
const MAX_REPORTED = 20;

/**
 * 動いているアニメーションを止める。ブラウザ側で実行する。終わりのあるもの (遷移など) は終わった状態にし、繰り返すものはその場で止める。
 * 前後の測定のあいだに、ティッカーやカルーセルが動いて、文字の間隔のせいにされるのを防ぐ。
 */
async function holdAnimations(): Promise<void> {
  // 読み込みの直後は、CSS のアニメーションがまだ作られていないことがある。1 回描画を待ってから集める。
  await Promise.race([new Promise((resolve) => requestAnimationFrame(resolve)), new Promise((resolve) => setTimeout(resolve, 100))]);
  const animations = document.getAnimations();
  for (const animation of animations) {
    try {
      const end = animation.effect?.getComputedTiming().endTime;
      if (typeof end === "number" && Number.isFinite(end)) animation.finish();
      else animation.pause();
    } catch {
      try {
        animation.pause();
      } catch {
        // 止められないものは、そのままにする。
      }
    }
  }
  // 止める指示は、次の描画で効く。それまでは時間が進むので、止まるのを待つ (Web Animations の pending pause)。
  await Promise.race([Promise.all(animations.map((animation) => animation.ready.catch(() => undefined))), new Promise((resolve) => setTimeout(resolve, 500))]);
}

/** 同じ要素の 2 回の測定が、見え方、切れ、位置と大きさ (1px の余裕をみる) で一致するか */
function sameMeasure(a: TextMeasure, b: TextMeasure): boolean {
  if (a.visible !== b.visible || a.clipped !== b.clipped) return false;
  if (!a.visible) return true;
  return Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && Math.abs(a.w - b.w) <= 1 && Math.abs(a.h - b.h) <= 1;
}

export async function checkTextSpacing(options: TextSpacingOptions): Promise<CheckResult> {
  const viewport = { width: options.width ?? 1280, height: options.height ?? 720 };

  return withPage({ ...options, check: "text_spacing", viewport, mustStay: true, holdMoves: "note" }, async (page) => {
    const { count, truncated } = await page.evaluate((limit) => ({ count: window.__kikori.collectText(limit), truncated: window.__kikori.textTruncated }), TEXT_LIMIT);
    // 前後の測定のあいだに動いたものを、文字の間隔のせいにしない。測る前に、アニメーションを止める。
    await page.evaluate(holdAnimations).catch(() => undefined);
    const before = await page.evaluate(() => window.__kikori.measureText());
    const overlapsBefore = new Set(await page.evaluate(() => window.__kikori.overlappingPairs()));

    // style 要素を差し込むと、ページの Content Security Policy に止められることがある。
    // スクリプトから作るスタイルシートは対象外なので、そちらで上書きする。
    await page.evaluate((css) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      Reflect.set(window, "__kikoriSpacingSheet", sheet);
    }, TEXT_SPACING_CSS);
    await page.waitForTimeout(150);
    // 間隔の変更で始まった遷移は、終わった状態で測る。
    await page.evaluate(holdAnimations).catch(() => undefined);

    const after = await page.evaluate(() => window.__kikori.measureText());
    const overlapsAfter = await page.evaluate(() => window.__kikori.overlappingPairs());
    // 画面を撮ると、繰り返すアニメーションが初めから動き直す。測ったあとに撮る。
    await snap(page, "spacing-widened", { description: "The page with the text spacing of 1.4.12 applied", criteria: ["1.4.12"], fullPage: true });

    // 間隔を戻して、もう一度測る。間隔を広げる前と、戻したあとで違う要素は、スクリプトのタイマーなど、間隔と関係なく動いた。
    // その要素の切れや重なりは、間隔のせいとは言い切れないので、不適合にせず要確認にする。
    await page.evaluate(() => {
      const sheet = Reflect.get(window, "__kikoriSpacingSheet") as CSSStyleSheet | undefined;
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((each) => each !== sheet);
    });
    await page.waitForTimeout(150);
    await page.evaluate(holdAnimations).catch(() => undefined);
    const restored = await page.evaluate(() => window.__kikori.measureText());
    const overlapsRestored = new Set(await page.evaluate(() => window.__kikori.overlappingPairs()));
    const moved = new Set<number>();
    before.forEach((m, i) => {
      const again = restored[i];
      if (!again || !sameMeasure(m, again)) moved.add(i);
    });

    const findings: Finding[] = [];

    const newlyClipped: number[] = [];
    after.forEach((m, i) => {
      const base = before[i];
      // 前に見えていなかった要素は、間隔を広げて新たに切れたとは言えない。
      if (m.visible && m.clipped && base?.visible && !base.clipped) newlyClipped.push(i);
    });
    // 不適合と要確認は、別々に上限で切る。
    const clippedFails = newlyClipped.filter((i) => !moved.has(i));
    const clippedReviews = newlyClipped.filter((i) => moved.has(i));
    const clippedInfos = await page.evaluate(
      (indexes) => indexes.map((i) => window.__kikori.describe(window.__kikori.textElement(i)!)),
      [...clippedFails.slice(0, MAX_REPORTED), ...clippedReviews.slice(0, MAX_REPORTED)],
    );
    clippedInfos.forEach((info, n) => {
      if (n < Math.min(clippedFails.length, MAX_REPORTED)) {
        findings.push(failure({ basis: "measured", confirmed: { stillWithoutSpacing: !moved.has(clippedFails[n]!) } }, {
          sc: SC.textSpacing,
          selector: info.selector,
          message: tr("テキストの間隔を広げると、文字が親要素の overflow で切れて読めなくなります。高さや幅を固定せず、内容に合わせて伸びるようにしてください。", "With the text spacing applied, the text is clipped by an ancestor's overflow and cannot be read. Do not fix the height or width; let the box grow with its content."),
          details: { text: info.text },
        }));
        return;
      }
      findings.push({
        sc: SC.textSpacing,
        severity: "review",
        selector: info.selector,
        message: tr(
          "テキストの間隔を広げると、文字が親要素の overflow で切れました。ただし、この要素は間隔を変えなくても、測るあいだに位置や見え方が変わりました (スクリプトで動く表示など)。間隔のせいで切れるのかを確認してください。",
          "With the text spacing applied, the text was clipped by an ancestor's overflow. This element also moved or changed while it was measured, without any change of spacing (content moved by a script, for example). Check whether the spacing is what clips it.",
        ),
        details: { text: info.text, doubt: "moved" },
      });
    });

    const clippedSet = new Set(newlyClipped);
    const newOverlaps = overlapsAfter
      .filter((pair) => !overlapsBefore.has(pair))
      .map((pair) => pair.split(":").map(Number) as [number, number])
      // 切れている要素はすでに報告済みなので、重なりとしては数えない。
      .filter(([a, b]) => !clippedSet.has(a) && !clippedSet.has(b));
    // 間隔と関係なく動いた要素や、前に見えていなかった要素、間隔を戻しても重なる組は、間隔のせいとは言い切れないので要確認にする。
    const unsure = ([x, y]: [number, number]): boolean =>
      moved.has(x) || moved.has(y) || !before[x]?.visible || !before[y]?.visible || overlapsRestored.has(`${x}:${y}`);
    // 斜めに描かれた文字は、それを囲む水平な矩形どうしが重なっても、文字は離れていることがある (斜めの列見出しなど)。
    const tilted = new Set(await page.evaluate((indexes) => indexes.filter((i) => window.__kikori.tilted(i)), [...new Set(newOverlaps.flat())]));
    const slanted = ([x, y]: [number, number]): boolean => tilted.has(x) || tilted.has(y);
    // 本文が伸びて、画面に固定したフッターなどの裏へ入っただけなら、スクロールすれば読める。
    const layered = new Set((await page.evaluate((pairs) => pairs.map(([a, b]) => window.__kikori.onOtherLayer(a, b)), newOverlaps)).flatMap((other, i) => (other ? [newOverlaps[i]!.join(":")] : [])));
    const pinned = (pair: [number, number]): boolean => layered.has(pair.join(":"));
    const overlapFails = newOverlaps.filter((pair) => !unsure(pair) && !slanted(pair) && !pinned(pair));
    const overlapReviews = newOverlaps.filter((pair) => unsure(pair) || slanted(pair) || pinned(pair));
    const overlapInfos = await page.evaluate(
      (pairs) =>
        pairs.map(([a, b]) => ({
          first: window.__kikori.describe(window.__kikori.textElement(a)!),
          second: window.__kikori.describe(window.__kikori.textElement(b)!),
        })),
      [...overlapFails.slice(0, MAX_REPORTED), ...overlapReviews.slice(0, MAX_REPORTED)],
    );
    overlapInfos.forEach(({ first, second }, n) => {
      const details = { text: first.text, overlapsWith: second.selector, overlapsWithText: second.text };
      if (n < Math.min(overlapFails.length, MAX_REPORTED)) {
        findings.push(failure({ basis: "measured", confirmed: { notMovedOrShownLate: !unsure(overlapFails[n]!), notSlanted: !slanted(overlapFails[n]!), sameLayer: !pinned(overlapFails[n]!) } }, {
          sc: SC.textSpacing,
          selector: first.selector,
          message: tr(`テキストの間隔を広げると、別の文字 (${second.selector}) と重なります。高さを固定している箇所がないか確認してください。`, `With the text spacing applied, the text overlaps other text (${second.selector}). Check for a fixed height.`),
          details,
        }));
        return;
      }
      const pair = overlapReviews[n - Math.min(overlapFails.length, MAX_REPORTED)]!;
      if (!unsure(pair) && pinned(pair)) {
        findings.push({
          sc: SC.textSpacing,
          severity: "review",
          selector: first.selector,
          message: tr(
            `テキストの間隔を広げると、別の文字 (${second.selector}) と重なりました。ただし、どちらかは画面に固定した部分 (position: fixed か sticky) にあります。スクロールすれば、どちらの文字もすべて読めるか確認してください。`,
            `With the text spacing applied, the text overlapped other text (${second.selector}). One of them, though, is in a part that stays on screen (position: fixed or sticky). Check that all of the text can be read by scrolling.`,
          ),
          details: { ...details, doubt: "fixed-layer" },
        });
        return;
      }
      if (!unsure(pair)) {
        findings.push({
          sc: SC.textSpacing,
          severity: "review",
          selector: first.selector,
          message: tr(
            `テキストの間隔を広げると、別の文字 (${second.selector}) を囲む範囲と重なりました。ただし、どちらかが斜めに描かれているので、文字そのものは離れているかもしれません。間隔を広げたときに文字が重なるか、確認してください。`,
            `With the text spacing applied, the area around the text overlapped that of other text (${second.selector}). One of them, though, is drawn at an angle, so the text itself may still be apart. Check whether the text overlaps when the spacing is applied.`,
          ),
          details: { ...details, doubt: "rotated" },
        });
        return;
      }
      findings.push({
        sc: SC.textSpacing,
        severity: "review",
        selector: first.selector,
        message: tr(
          `テキストの間隔を広げると、別の文字 (${second.selector}) と重なりました。ただし、どちらかが間隔を変えなくても測るあいだに動いたか、前は見えていませんでした (スクリプトで動く表示や、遅れて出る表示など)。間隔のせいで重なるのかを確認してください。`,
          `With the text spacing applied, the text overlapped other text (${second.selector}). One of them, though, moved while it was measured without any change of spacing, or was not shown before (content moved by a script, or shown late, for example). Check whether the spacing is what makes them overlap.`,
        ),
        details: { ...details, doubt: "moved" },
      });
    });

    const notes: string[] = [];
    // 上限を超えて残った要素は見ていないので、1.4.12 は確かめたことにしない。上限ちょうどで尽きたときは、すべてを見ている。
    if (truncated) {
      notes.push(
        tr(
          `文字を持つ要素が多いため、先頭の ${TEXT_LIMIT} 件だけを検査しました。残りの要素は見ていないので、1.4.12 は確かめたことにしていません。`,
          `Too many elements contain text; only the first ${TEXT_LIMIT} were checked. The rest were not looked at, so 1.4.12 is not counted as checked.`,
        ),
      );
    }
    if ([clippedFails, clippedReviews, overlapFails, overlapReviews].some((list) => list.length > MAX_REPORTED)) {
      notes.push(
        tr(
          `指摘が多いため、種類ごとに、不適合と要確認をそれぞれ先頭の ${MAX_REPORTED} 件だけ報告しています (切れ: 不適合 ${clippedFails.length} 件、要確認 ${clippedReviews.length} 件 / 重なり: 不適合 ${overlapFails.length} 件、要確認 ${overlapReviews.length} 件)。`,
          `Too many findings; only the first ${MAX_REPORTED} failures and the first ${MAX_REPORTED} reviews of each kind are reported (clipped: ${clippedFails.length} failures, ${clippedReviews.length} reviews / overlapping: ${overlapFails.length} failures, ${overlapReviews.length} reviews).`,
        ),
      );
    }
    if (moved.size > 0) {
      notes.push(
        tr(
          `文字を持つ要素のうち ${moved.size} 件は、間隔を変えなくても、測るあいだに位置や見え方が変わりました。その要素の切れや重なりは、不適合にせず要確認にしています。`,
          `${moved.size} elements with text moved or changed while they were measured, without any change of spacing. Clipping or overlap that involves them is reported for review, not as a failure.`,
        ),
      );
    }

    return {
      check: "text_spacing",
      url: options.url,
      viewport,
      summary: summarize(findings),
      findings,
      checked: truncated ? [] : ["1.4.12"],
      // 打ち切ったことを、達成基準の補足に残す。axe の avoid-inline-spacing が 1.4.12 を見ていても、補足のない「問題なし」にしない。
      ...(truncated
        ? {
            unexamined: [
              {
                id: "1.4.12",
                feature: "text_spacing",
                what: tr(
                  `文字を持つ要素が多いため、text_spacing は先頭の ${TEXT_LIMIT} 件だけを調べました。残りの要素で、間隔を広げたときに文字が切れたり重なったりしないかは、確かめていません。`,
                  `There were too many elements with text, so text_spacing looked at the first ${TEXT_LIMIT} only. Whether the text of the rest is clipped or overlaps when spacing is increased was not checked.`,
                ),
              },
            ],
          }
        : {}),
      data: { inspectedTextElements: count },
      ...(notes.length > 0 ? { notes } : {}),
    };
  });
}
