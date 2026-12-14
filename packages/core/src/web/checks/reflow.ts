import { tr } from "../../i18n.js";
import { snap } from "../record.js";
import { assertSupported, withPage } from "../page.js";
import { SC, summarize, type CheckResult, type Finding } from "../../types.js";
import type { ElementInfo } from "../helpers.js";

export interface ReflowOptions {
  url: string;
  /** 検査する幅。1280px を 400% に拡大した状態が 320px にあたる。 */
  width?: number;
  height?: number;
  waitForSelector?: string;
  waitMs?: number;
}

interface Overflowing extends ElementInfo {
  overflowPx: number;
  /** 表や画像など、2 次元のレイアウトが必要なコンテンツか */
  twoDimensional: boolean;
  fixed: boolean;
}

interface ScrollRegion extends ElementInfo {
  scrollWidth: number;
  clientWidth: number;
  twoDimensional: boolean;
}

interface OverflowReport {
  viewportWidth: number;
  documentScrollWidth: number;
  overflowing: Overflowing[];
  scrollRegions: ScrollRegion[];
}

const BASELINE = { width: 1280, height: 720 };
const TEXT_LIMIT = 3000;
const MAX_REPORTED = 20;
/** 200% に拡大したときの文字の大きさの倍率が、これ未満なら要確認にする */
const RESIZE_REVIEW = 1.8;
/** これ以下なら、拡大しても大きくならないとみなして不適合にする */
const RESIZE_FAIL = 1.1;

export async function checkReflow(options: ReflowOptions): Promise<CheckResult> {
  assertSupported("check_reflow");
  const viewport = { width: options.width ?? 320, height: options.height ?? 256 };

  return withPage({ ...options, check: "reflow", viewport: BASELINE, mustStay: true, holdMoves: "note" }, async (page) => {
    // 広い画面での状態を基準にして、狭めたときに新しく切れた文字だけを拾う。
    await page.evaluate((limit) => window.__kikori.collectText(limit), TEXT_LIMIT);
    const before = await page.evaluate(() => window.__kikori.measureText());
    const sizesBefore = await page.evaluate(fontSizes);

    // 1.4.4: 200% に拡大した状態 (幅 640px) で、文字が切れていないか。もとから切れているものも含めて拾う。
    await page.setViewportSize({ width: BASELINE.width / 2, height: BASELINE.height / 2 });
    await page.waitForTimeout(200);
    await snap(page, "zoom-200", { description: "The page at 200% zoom (640px wide)", criteria: ["1.4.4"], fullPage: true });
    const zoomed = await page.evaluate(() => window.__kikori.measureText());
    const sizesZoomed = await page.evaluate(fontSizes);
    // 1.4.4: 幅 1280px で見えていた文字が、200% に拡大した状態で見えなくなったもの。切れた文字としても、大きくならない文字としても拾えない。
    // 開く部品から読める内容と、ほかの場所に同じ文字が見えている内容は、幅 320px のときと同じ決まりで除く。この幅のうちに調べる。
    const vanishedZoomed: number[] = [];
    zoomed.forEach((m, i) => {
      if (!m.visible && before[i]?.visible) vanishedZoomed.push(i);
    });
    const lostZoomed = vanishedZoomed.length > 0 ? await page.evaluate(findLostText, vanishedZoomed) : null;

    await page.setViewportSize(viewport);
    await page.waitForTimeout(300);

    await snap(page, `width-${viewport.width}`, { description: `The page at ${viewport.width}px wide`, criteria: ["1.4.10"], fullPage: true });
    const after = await page.evaluate(() => window.__kikori.measureText());
    const report = await page.evaluate(collectOverflow);

    const findings: Finding[] = [];
    const pageScrolls = report.documentScrollWidth > report.viewportWidth + 1;

    for (const el of report.overflowing.slice(0, MAX_REPORTED)) {
      const details = { overflowPx: el.overflowPx, text: el.text, viewportWidth: report.viewportWidth };
      if (el.twoDimensional) {
        findings.push({
          sc: SC.reflow,
          severity: "review",
          selector: el.selector,
          message: tr(`幅 ${viewport.width}px で右に ${el.overflowPx}px はみ出しています。表や画像など 2 次元の表示が欠かせない内容であれば例外にあたるため、必要性を確認してください。`, `Overflows the right edge by ${el.overflowPx}px at ${viewport.width}px wide. Content that needs a two-dimensional layout, such as tables or images, is exempt; confirm that this is such content.`),
          details,
        });
      } else if (el.fixed || !pageScrolls) {
        findings.push({
          sc: SC.reflow,
          severity: "review",
          selector: el.selector,
          message: tr(`幅 ${viewport.width}px で右に ${el.overflowPx}px はみ出し、画面の外に出た部分が見えません。内容が欠けていないか確認してください。`, `Overflows the right edge by ${el.overflowPx}px at ${viewport.width}px wide, and the part outside the viewport cannot be seen. Check that no content is lost.`),
          details,
        });
      } else {
        findings.push({
          sc: SC.reflow,
          severity: "fail",
          selector: el.selector,
          message: tr(`幅 ${viewport.width}px で右に ${el.overflowPx}px はみ出し、ページに横スクロールが発生しています。`, `Overflows the right edge by ${el.overflowPx}px at ${viewport.width}px wide and makes the page scroll horizontally.`),
          details,
        });
      }
    }

    if (pageScrolls && !findings.some((f) => f.severity === "fail")) {
      findings.push({
        sc: SC.reflow,
        severity: report.overflowing.length > 0 ? "review" : "fail",
        selector: "html",
        message: tr(`幅 ${viewport.width}px でページ全体が横に ${report.documentScrollWidth - report.viewportWidth}px スクロールします。`, `The whole page scrolls horizontally by ${report.documentScrollWidth - report.viewportWidth}px at ${viewport.width}px wide.`),
        details: { documentScrollWidth: report.documentScrollWidth, viewportWidth: report.viewportWidth },
      });
    }

    for (const region of report.scrollRegions.slice(0, MAX_REPORTED)) {
      if (region.twoDimensional) continue;
      findings.push({
        sc: SC.reflow,
        severity: "review",
        selector: region.selector,
        message: tr(`幅 ${viewport.width}px で、この領域の中に横スクロールが発生しています (内容 ${region.scrollWidth}px / 表示 ${region.clientWidth}px)。文章を読むのに縦横 2 方向のスクロールが要らないか確認してください。`, `This region scrolls horizontally at ${viewport.width}px wide (content ${region.scrollWidth}px / visible ${region.clientWidth}px). Check that reading the text does not require scrolling in two directions.`),
        details: { scrollWidth: region.scrollWidth, clientWidth: region.clientWidth, text: region.text },
      });
    }

    const newlyClipped: number[] = [];
    after.forEach((m, i) => {
      const base = before[i];
      if (m.visible && m.clipped && base && !(base.visible && base.clipped)) newlyClipped.push(i);
    });
    if (newlyClipped.length > 0) {
      const infos = await page.evaluate(
        (indexes) => indexes.map((i) => window.__kikori.describe(window.__kikori.textElement(i)!)),
        newlyClipped.slice(0, MAX_REPORTED),
      );
      for (const info of infos) {
        findings.push({
          sc: SC.reflow,
          severity: "review",
          selector: info.selector,
          message: tr(`幅 ${viewport.width}px にすると文字が切れて見えなくなります。省略された内容をほかの手段で読めるか確認してください。`, `Text is clipped and hidden at ${viewport.width}px wide. Check that the omitted content can be read some other way.`),
          details: { text: info.text },
        });
      }
    }

    // 幅 1280px で見えていた文字が、幅 320px で見えなくなったもの。display: none で隠した内容は、切れた文字としては拾えない。
    // メニューにたたんだナビのように、開く部品から読める内容は除く。開く部品は、aria-controls でその内容を指すか、
    // aria-expanded を持ち、その部品の親がその内容を含むもの。除いたあとに残った文字は、ほかの手段で読めるかを機械的には決められないので、要確認にする。
    const vanished: number[] = [];
    after.forEach((m, i) => {
      if (!m.visible && before[i]?.visible) vanished.push(i);
    });
    if (vanished.length > 0) {
      const lost = await page.evaluate(findLostText, vanished);
      if (lost.texts.length > 0) {
        findings.push({
          sc: SC.reflow,
          severity: "review",
          selector: lost.texts[0]!.selector,
          message: tr(
            `幅 ${viewport.width}px にすると、幅 1280px で見えていた文字が ${lost.count} 件、見えなくなります (例: 「${lost.texts[0]!.text}」)。同じ内容をほかの手段で読めるか確認してください。${lost.controls.length > 0 ? `この幅で見えるボタン: ${lost.controls.join("、")}` : "この幅で見えるボタンは見つかりませんでした。"}`,
            `At ${viewport.width}px wide, ${lost.count} pieces of text that were visible at 1280px are no longer shown (for example "${lost.texts[0]!.text}"). Check that the same content can be read some other way. ${lost.controls.length > 0 ? `Buttons shown at this width: ${lost.controls.join(", ")}` : "No button is shown at this width."}`,
          ),
          details: { count: lost.count, texts: lost.texts, controls: lost.controls },
        });
      }
    }

    if (lostZoomed && lostZoomed.texts.length > 0) {
      findings.push({
        sc: SC.resizeText,
        severity: "review",
        selector: lostZoomed.texts[0]!.selector,
        message: tr(
          `200% に拡大すると、拡大する前に見えていた文字が ${lostZoomed.count} 件、見えなくなります (例: 「${lostZoomed.texts[0]!.text}」)。拡大しても、同じ内容をほかの手段で読めるか確認してください。${lostZoomed.controls.length > 0 ? `この状態で見えているボタン: ${lostZoomed.controls.join("、")}。` : ""}`,
          `At 200% zoom, ${lostZoomed.count} pieces of text that were visible before zooming are no longer shown (for example "${lostZoomed.texts[0]!.text}"). Check that the same content can still be read some other way when zoomed. ${lostZoomed.controls.length > 0 ? `Buttons shown at this zoom: ${lostZoomed.controls.join(", ")}.` : ""}`,
        ),
        details: { count: lostZoomed.count, texts: lostZoomed.texts, controls: lostZoomed.controls, zoom: "200%" },
      });
    }

    const clippedWhenZoomed: number[] = [];
    zoomed.forEach((m, i) => {
      if (m.visible && m.clipped) clippedWhenZoomed.push(i);
    });
    if (clippedWhenZoomed.length > 0) {
      const infos = await page.evaluate(
        (indexes) => indexes.map((i) => window.__kikori.describe(window.__kikori.textElement(i)!)),
        clippedWhenZoomed.slice(0, MAX_REPORTED),
      );
      for (const info of infos) {
        findings.push({
          sc: SC.resizeText,
          severity: "review",
          selector: info.selector,
          message: tr(
            "200% に拡大すると、文字が親要素の overflow で切れています。切れた内容をほかの手段で読めるか確認してください。読めない場合は、高さや幅を固定せず、内容に合わせて伸びるようにしてください。",
            "At 200% zoom the text is clipped by an ancestor's overflow. Check that the clipped content can be read some other way. If not, do not fix the height or width; let the box grow with its content.",
          ),
          details: { text: info.text },
        });
      }
    }

    // 1.4.4: 幅を半分にして 200% の拡大の代わりにしているので、拡大で大きくなる文字は、ここでの大きさが変わらない。
    // 実際の拡大率は 2 × (幅 640px での大きさ) ÷ (幅 1280px での大きさ) で、ビューポートの単位 (vw など) だけで決めた文字は 1 倍のままになる (失敗例 F94)。
    // 見出しなどは、狭い画面向けの指定 (メディアクエリ) で小さくなることがある。それだけでは不適合と言えないので、
    // 不適合にするのは、測った文字の半分以上が拡大しても大きくならないとき、つまりページ全体の文字を画面の幅で決めているときだけにする。
    const shrinking: { index: number; ratio: number }[] = [];
    let measured = 0;
    sizesZoomed.forEach((size, i) => {
      const base = sizesBefore[i];
      if (!base || !size || !before[i]?.visible || !zoomed[i]?.visible) return;
      measured++;
      const ratio = (2 * size) / base;
      if (ratio < RESIZE_REVIEW) shrinking.push({ index: i, ratio });
    });
    if (shrinking.length > 0) {
      shrinking.sort((a, b) => a.ratio - b.ratio);
      const worst = shrinking[0]!.ratio;
      const sample = shrinking.slice(0, 5);
      const infos = await page.evaluate((indexes) => indexes.map((i) => window.__kikori.describe(window.__kikori.textElement(i)!)), sample.map((each) => each.index));
      const unscaled = shrinking.filter((each) => each.ratio <= RESIZE_FAIL).length;
      const fail = unscaled >= 3 && unscaled * 2 >= measured;
      const shown = (ratio: number): string => `${Math.round(ratio * 100)}%`;
      findings.push({
        sc: SC.resizeText,
        severity: fail ? "fail" : "review",
        selector: infos[0]!.selector,
        message: fail
          ? tr(
              `測った ${measured} 個の要素のうち ${unscaled} 個で、200% に拡大しても文字が大きくなりません (最も小さいもので ${shown(worst)})。文字の大きさを画面の幅 (vw など) だけで決めていると、拡大しても大きくなりません (WCAG の失敗例 F94)。rem などを使い、拡大に合わせて大きくなるようにしてください。`,
              `In ${unscaled} of the ${measured} elements measured, text does not grow when the page is zoomed to 200% (the smallest grows to ${shown(worst)}). Text sized only by the viewport width (vw and similar) does not grow with zoom (WCAG failure F94). Use rem or similar so the text grows with zoom.`,
            )
          : tr(
              `${shrinking.length} 個の要素で、200% に拡大しても、文字が 2 倍まで大きくなりません (最も小さいもので ${shown(worst)})。文字の大きさに画面の幅 (vw など) を混ぜていると、拡大の効きが弱くなります。200% まで読める大きさになるか、確認してください。`,
              `In ${shrinking.length} elements, text does not grow to twice its size when the page is zoomed to 200% (the smallest grows to ${shown(worst)}). Text sized partly by the viewport width (vw and similar) grows less with zoom. Check that the text can be read at 200%.`,
            ),
        details: { count: shrinking.length, smallestGrowth: Number(worst.toFixed(2)), elements: infos.map((info, i) => ({ selector: info.selector, text: info.text, growth: Number(sample[i]!.ratio.toFixed(2)) })) },
      });
    }

    const notes: string[] = [];
    if (clippedWhenZoomed.length > MAX_REPORTED) {
      notes.push(
        tr(
          `200% に拡大すると文字が切れる要素は ${clippedWhenZoomed.length} 件あり、先頭の ${MAX_REPORTED} 件だけを報告しています。`,
          `${clippedWhenZoomed.length} elements have clipped text at 200% zoom; only the first ${MAX_REPORTED} are reported.`,
        ),
      );
    }
    if (report.overflowing.length > MAX_REPORTED) {
      notes.push(tr(`はみ出した要素は ${report.overflowing.length} 件あり、はみ出し量の大きい ${MAX_REPORTED} 件だけを報告しています。`, `${report.overflowing.length} elements overflow; only the ${MAX_REPORTED} largest are reported.`));
    }
    if (newlyClipped.length > MAX_REPORTED) {
      notes.push(tr(`文字が切れた要素は ${newlyClipped.length} 件あり、先頭の ${MAX_REPORTED} 件だけを報告しています。`, `${newlyClipped.length} elements have clipped text; only the first ${MAX_REPORTED} are reported.`));
    }

    return {
      check: "reflow",
      url: options.url,
      viewport,
      summary: summarize(findings),
      findings,
      checked: ["1.4.4", "1.4.10"],
      data: { viewportWidth: report.viewportWidth, documentScrollWidth: report.documentScrollWidth },
      ...(notes.length > 0 ? { notes } : {}),
    };
  });
}

/** ブラウザ側で実行する。collectText で集めた要素の文字の大きさ (px) を、同じ並びで返す。 */
function fontSizes(): number[] {
  return window.__kikori.textElements.map((el) => (el.isConnected ? parseFloat(getComputedStyle(el).fontSize) || 0 : 0));
}

/** ブラウザ側で実行する。外側の変数は参照できない。 */
interface LostText {
  count: number;
  texts: { selector: string; text: string }[];
  controls: string[];
}

/** ブラウザ側で実行する。見えなくなった文字のうち、開く部品から読めないものと、この幅で見えるボタンの名前を返す。 */
function findLostText(indexes: number[]): LostText {
  const kikori = window.__kikori;
  const toggles = [...document.querySelectorAll("[aria-controls], [aria-expanded], summary")].filter((el) => kikori.isVisible(el));
  const opens = (el: Element): boolean =>
    toggles.some((toggle) => {
      const ids = (toggle.getAttribute("aria-controls") ?? "").split(/\s+/).filter(Boolean);
      if (ids.some((id) => document.getElementById(id)?.contains(el))) return true;
      if (toggle.matches("summary")) return toggle.parentElement?.contains(el) === true;
      return toggle.hasAttribute("aria-expanded") && toggle.parentElement !== null && toggle.parentElement !== document.body && toggle.parentElement.contains(el);
    });
  const lost: Element[] = [];
  for (const i of indexes) {
    const el = kikori.textElement(i);
    if (!el || !el.isConnected || el.closest("[aria-hidden='true']")) continue;
    if (opens(el)) continue;
    // 同じ文字が、この幅でほかの場所に見えていれば、読めるので除く。狭い画面向けに別の場所へ出し直す作りがある。
    const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text.length === 0) continue;
    lost.push(el);
  }
  const visibleText = (document.body.innerText ?? "").replace(/\s+/g, " ");
  const kept = lost.filter((el) => !visibleText.includes((el.textContent ?? "").replace(/\s+/g, " ").trim()));
  const controls = [...document.querySelectorAll("button, [role='button'], summary")]
    .filter((el) => kikori.isVisible(el))
    .map((el) => (el.getAttribute("aria-label") ?? el.textContent ?? "").replace(/\s+/g, " ").trim())
    .filter((name) => name.length > 0)
    .slice(0, 6);
  return { count: kept.length, texts: kept.slice(0, 6).map((el) => ({ selector: kikori.describe(el).selector, text: (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 80) })), controls };
}

function collectOverflow(): OverflowReport {
  const kikori = window.__kikori;
  const viewportWidth = document.documentElement.clientWidth;
  const documentScrollWidth = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
  const TWO_DIMENSIONAL = "table, pre, img, picture, video, canvas, svg, iframe, object, embed, math";

  /** 祖先のどこかで横方向が切られているか、スクロールできるなら、ページ全体の横幅には影響しない。 */
  const containedByAncestor = (el: Element): boolean => {
    for (let cur = el.parentElement; cur && cur !== document.body && cur !== document.documentElement; cur = cur.parentElement) {
      if (getComputedStyle(cur).overflowX !== "visible") return true;
    }
    return false;
  };

  const candidates = new Set<Element>();
  const scrollRegions: ScrollRegion[] = [];
  for (const el of document.body.querySelectorAll("*")) {
    if (!kikori.isVisible(el)) continue;
    const style = getComputedStyle(el);
    if ((style.overflowX === "auto" || style.overflowX === "scroll") && el.scrollWidth > el.clientWidth + 1) {
      scrollRegions.push({
        ...kikori.describe(el),
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        twoDimensional: el.matches(TWO_DIMENSIONAL) || el.querySelector(TWO_DIMENSIONAL) !== null,
      });
    }
    const rect = el.getBoundingClientRect();
    if (rect.right > viewportWidth + 1 && rect.left < viewportWidth && !containedByAncestor(el)) candidates.add(el);
  }

  // 親子がそろってはみ出しているときは、原因に近い子のほうだけを残す。
  const overflowing: Overflowing[] = [];
  for (const el of candidates) {
    if (Array.from(el.children).some((child) => candidates.has(child))) continue;
    const rect = el.getBoundingClientRect();
    overflowing.push({
      ...kikori.describe(el),
      overflowPx: Math.round(rect.right - viewportWidth),
      twoDimensional: el.closest(TWO_DIMENSIONAL) !== null,
      fixed: getComputedStyle(el).position === "fixed",
    });
  }
  overflowing.sort((a, b) => b.overflowPx - a.overflowPx);
  return { viewportWidth, documentScrollWidth, overflowing, scrollRegions };
}
