import type { Page } from "playwright";
import { tr } from "../../i18n.js";
import { snap } from "../record.js";
import { assertSupported, withPage } from "../page.js";
import { failOrReview, failure } from "../../findings.js";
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

/** はみ出した向き。横書きのページでは右 (右から左に書くページでは左)、縦書きのページでは下。 */
type Side = "right" | "left" | "bottom";

interface Overflowing extends ElementInfo {
  overflowPx: number;
  side: Side;
  /** 表や画像など、2 次元のレイアウトが必要なコンテンツか */
  twoDimensional: boolean;
  fixed: boolean;
  /** ページと違う向きで書かれているか (縦書きのページの中の横書き、またはその逆) */
  mixed: boolean;
  /** はみ出した部分を、contain: paint の祖先が切り取っているか。切り取られた部分は見えず、ページも広げない。 */
  paintClipped: boolean;
  /** はみ出した部分に、スクロールで届かないか。右から左に書くページで、右端より右にはみ出したもの。 */
  unreachable?: true;
  /** 端を越えるのが、文字、操作部品、意味のある画像か。そうでない箱は、不適合とは言い切らない。 */
  substantive: boolean;
}

interface ScrollRegion extends ElementInfo {
  /** スクロールする向きの、内容の長さと、見えている長さ */
  scrollSize: number;
  clientSize: number;
  twoDimensional: boolean;
}

interface OverflowReport {
  viewportWidth: number;
  viewportHeight: number;
  documentScrollWidth: number;
  documentScrollHeight: number;
  /** ページが縦書きか。縦書きでは、行が右から左 (または左から右) へ進み、横のスクロールはふつうの読み方になる。 */
  vertical: boolean;
  /** html か body が、はみ出しを隠しているか。隠していれば、利用者はスクロールできない。ページのスクロール元があるときは null。 */
  clippedBy: "html" | "body" | null;
  /** html が overflow を隠し body がスクロールするとき body。画面全体を覆う殻が 1 つだけスクロールするとき shell。 */
    pageScroller: "body" | "shell" | null;
  scrollerScroll: number;
  scrollerClient: number;
  /** 画面全体を覆ってスクロールする殻が複数あり、どれをページのスクロールとみなすか決められなかったとき、その数。 */
  ambiguousShells?: number;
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
    const { truncated: textTruncated } = await page.evaluate((limit) => ({ count: window.__kikori.collectText(limit), truncated: window.__kikori.textTruncated }), TEXT_LIMIT);
    const before = await page.evaluate(() => window.__kikori.measureText());
    const sizesBefore = await page.evaluate(fontSizes);

    // 1.4.4: 200% に拡大した状態 (幅 640px) で、文字が切れていないか。もとから切れているものも含めて拾う。
    await page.setViewportSize({ width: BASELINE.width / 2, height: BASELINE.height / 2 });
    const settledZoomed = await settleLayout(page);
    await snap(page, "zoom-200", { description: "The page at 200% zoom (640px wide)", criteria: ["1.4.4"], fullPage: true });
    const zoomed = await page.evaluate(() => window.__kikori.measureText());
    const sizesZoomed = await page.evaluate(fontSizes);
    // 1.4.4: 幅 1280px で見えていた文字が、200% に拡大した状態で見えなくなったもの。切れた文字としても、大きくならない文字としても拾えない。
    // 開く部品から読める内容と、ほかの場所に同じ文字が見えている内容は、幅 320px のときと同じ決まりで除く。この幅のうちに調べる。
    const vanishedZoomed: number[] = [];
    zoomed.forEach((m, i) => {
      if (!m.visible && before[i]?.visible) vanishedZoomed.push(i);
    });
    const lostZoomed = await lostByWidth(page, vanishedZoomed, { width: BASELINE.width / 2, height: BASELINE.height / 2 });

    await page.setViewportSize(viewport);
    const settled = await settleLayout(page);

    await snap(page, `width-${viewport.width}`, { description: `The page at ${viewport.width}px wide`, criteria: ["1.4.10"], fullPage: true });
    const after = await page.evaluate(() => window.__kikori.measureText());
    const report = await page.evaluate(collectOverflow);

    const findings: Finding[] = [];
    const notes: string[] = [];
    // 切れた文字、見えなくなった文字、拡大しても大きくならない文字は、文字を持つ要素を上限まで集めて調べる。はみ出しの検査は、上限なしにページ全体を見る。
    // 上限を超えて残った要素の切れや消失は見ていないので、1.4.4 と 1.4.10 は確かめたことにしない。上限ちょうどで尽きたときは、すべてを見ている。
    if (textTruncated) {
      notes.push(
        tr(
          `文字を持つ要素が多いため、切れた文字、見えなくなった文字、拡大しても大きくならない文字は、先頭の ${TEXT_LIMIT} 件だけを検査しました。残りの要素は見ていないので、1.4.4 と 1.4.10 は確かめたことにしていません。`,
          `Too many elements contain text; clipped text, text that disappears, and text that does not grow when zoomed were checked on the first ${TEXT_LIMIT} only. The rest were not looked at, so 1.4.4 and 1.4.10 are not counted as checked.`,
        ),
      );
    }
    // 1.4.10 は、横に書く内容では幅 320px で横のスクロールを、縦に書く内容では高さ 256px で縦のスクロールを、求めないことを求める。
    // 縦書きのページでは、行が横に進むので、横のスクロールはふつうの読み方になる。そのときは、縦のはみ出しを調べる。
    // https://www.w3.org/WAI/WCAG22/Understanding/reflow.html
    const vertical = report.vertical;
    // body や、画面全体を覆う殻がスクロールするときは、その箱をページのスクロール元として測る。
    const scrollSize = report.pageScroller ? report.scrollerScroll : vertical ? report.documentScrollHeight : report.documentScrollWidth;
    const viewportSize = report.pageScroller ? report.scrollerClient : vertical ? report.viewportHeight : report.viewportWidth;
    // html か body が、はみ出しを隠していれば (overflow: hidden か clip)、ページはスクロールしない。はみ出した部分は見えなくなる。
    const pageScrolls = report.pageScroller ? scrollSize > viewportSize + 1 : scrollSize > viewportSize + 1 && report.clippedBy === null;
    const at = vertical ? tr(`高さ ${viewport.height}px で`, `at ${viewport.height}px high`) : tr(`幅 ${viewport.width}px で`, `at ${viewport.width}px wide`);
    const toward = (side: Side): { ja: string; en: string } => ({ ja: { right: "右", left: "左", bottom: "下" }[side], en: { right: "right", left: "left", bottom: "bottom" }[side] });
    const way = vertical ? { ja: "縦", en: "vertically" } : { ja: "横", en: "horizontally" };

    // 不適合と要確認は、別々に上限で切る。はみ出し量の大きい順に並べたまま切ると、表などの要確認が上限を埋めて、不適合が報告から落ちる。
    const classified = report.overflowing.map((el) => {
      const side = toward(el.side);
      const details = { overflowPx: el.overflowPx, side: el.side, text: el.text, viewportWidth: report.viewportWidth, ...(vertical ? { viewportHeight: report.viewportHeight } : {}) };
      const overflows = tr(`${at}${side.ja}に ${el.overflowPx}px はみ出しています。`, `Overflows the ${side.en} edge by ${el.overflowPx}px ${at}.`);
      if (el.twoDimensional) {
        return {
          sc: SC.reflow,
          severity: "review",
          selector: el.selector,
          message: tr(
            `${at}${side.ja}に ${el.overflowPx}px はみ出しています。表や画像など 2 次元の表示が欠かせない内容であれば例外にあたるため、必要性を確認してください。`,
            `Overflows the ${side.en} edge by ${el.overflowPx}px ${at}. Content that needs a two-dimensional layout, such as tables or images, is exempt; confirm that this is such content.`,
          ),
          details,
        } satisfies Finding;
      }
      if (el.paintClipped) {
        return {
          sc: SC.reflow,
          severity: "review",
          selector: el.selector,
          message:
            overflows +
            tr(
              "祖先の contain: paint が、はみ出した部分を切り取っています。ページはスクロールしませんが、切り取られた部分は見えません。内容が欠けていないか確認してください。",
              " An ancestor with contain: paint clips what overflows. The page does not scroll, but the clipped part cannot be seen. Check that no content is lost.",
            ),
          details: { ...details, paintClipped: true },
        } satisfies Finding;
      }
      if (el.mixed) {
        return {
          sc: SC.reflow,
          severity: "review",
          selector: el.selector,
          message:
            overflows +
            tr(
              "この要素は、ページと違う向きで書かれています (縦書きと横書きが混ざっています)。読むのに縦と横の 2 方向のスクロールが要るかどうかは、機械的に決められないので確認してください。",
              " This element is written in a different direction from the page (vertical and horizontal writing are mixed). Whether reading it needs scrolling in two directions cannot be decided automatically, so check it.",
            ),
          details: { ...details, mixed: true },
        } satisfies Finding;
      }
      if (el.fixed || el.unreachable || !pageScrolls) {
        const clipped =
          report.clippedBy !== null && !el.fixed
            ? tr(`${report.clippedBy} 要素の overflow が、はみ出した部分を隠しているので、ページはスクロールしません。`, ` The overflow of the ${report.clippedBy} element hides what overflows, so the page does not scroll.`)
            : "";
        return {
          sc: SC.reflow,
          severity: "review",
          selector: el.selector,
          message: tr(
            `${at}${side.ja}に ${el.overflowPx}px はみ出し、画面の外に出た部分が見えません。${clipped}内容が欠けていないか確認してください。`,
            `Overflows the ${side.en} edge by ${el.overflowPx}px ${at}, and the part outside the viewport cannot be seen.${clipped} Check that no content is lost.`,
          ),
          details: { ...details, ...(clipped ? { clippedBy: report.clippedBy } : {}) },
        } satisfies Finding;
      }
      // 配置が落ち着かないまま測ったはみ出しは、落ち着いたあとも残るとは言い切れないので要確認にする。
      if (!settled) {
        return {
          sc: SC.reflow,
          severity: "review",
          selector: el.selector,
          message: tr(
            `${at}${side.ja}に ${el.overflowPx}px はみ出し、ページに${way.ja}スクロールが発生しています。ただし、幅を変えたあと ${SETTLE_LIMIT / 1000} 秒待っても、ページの大きさが変わり続けていました。配置が落ち着いたあとも、はみ出すか確認してください。`,
            `Overflows the ${side.en} edge by ${el.overflowPx}px ${at} and makes the page scroll ${way.en}. The size of the page was still changing ${SETTLE_LIMIT / 1000} seconds after the resize, though. Check whether it still overflows once the layout settles.`,
          ),
          details: { ...details, doubt: "unsettled" },
        } satisfies Finding;
      }
      // 1.4.10 が問題にするのは、情報や機能が 2 方向のスクロールを要すること (Understanding 1.4.10)。中身のない箱や背景だけは、不適合とは言い切らない。
      if (!el.substantive) {
        return {
          sc: SC.reflow,
          severity: "review",
          selector: el.selector,
          message:
            overflows +
            tr(
              "端を越えているのは、文字、操作部品、意味のある画像ではない箱です。背景や飾りがはみ出しているだけなら、1.4.10 の不適合とは言い切れません。読む内容や操作が端の外に出ていないか確認してください。",
              " What crosses the edge is a box that is not text, a control or a meaningful image. A background or decoration alone cannot be called a failure of 1.4.10. Check that no content to read and no control sits past the edge.",
            ),
          details: { ...details, substantive: false },
        } satisfies Finding;
      }
      // 画面全体を覆ってスクロールする殻を、ページのスクロール元とみなしたのは、形からの推定である。殻がページのスクロール元でなく、
      // ページの中のスクロールする領域なら、その中のはみ出しは 1.4.10 の不適合とは言い切れない。不適合にできるのは、
      // html が overflow を隠し body がスクロールする、CSS の決まりでページのスクロール元が決まるときだけにする。
      if (report.pageScroller === "shell") {
        return {
          sc: SC.reflow,
          severity: "review",
          selector: el.selector,
          message:
            overflows +
            tr(
              "画面全体を覆ってスクロールする領域の中で、端を越えています。この領域をページのスクロール元とみなしましたが、それは形からの推定です。この領域で読む内容に、縦と横の 2 方向のスクロールが要らないか確認してください。",
              " It crosses the edge inside a region that covers the viewport and scrolls. That region was taken to be the page's scrolling box, but only from its shape. Check that reading the content of this region does not require scrolling in two directions.",
            ),
          details: { ...details, doubt: "shell" },
        } satisfies Finding;
      }
      return failure({ basis: "measured", confirmed: { overflowPx: el.overflowPx, substantive: el.substantive, pageScrolls } }, {
        sc: SC.reflow,
        selector: el.selector,
        message: tr(`${at}${side.ja}に ${el.overflowPx}px はみ出し、ページに${way.ja}スクロールが発生しています。`, `Overflows the ${side.en} edge by ${el.overflowPx}px ${at} and makes the page scroll ${way.en}.`),
        details,
      }) satisfies Finding;
    });
    const overflowFails = classified.filter((f) => f.severity === "fail");
    const overflowReviews = classified.filter((f) => f.severity === "review");
    findings.push(...overflowFails.slice(0, MAX_REPORTED), ...overflowReviews.slice(0, MAX_REPORTED));
    if (overflowFails.length > MAX_REPORTED) {
      notes.push(tr(`はみ出した要素のうち、不適合は ${overflowFails.length} 件あり、はみ出し量の大きい ${MAX_REPORTED} 件だけを報告しています。`, `Of the overflowing elements, ${overflowFails.length} are failures; only the ${MAX_REPORTED} largest are reported.`));
    }
    if (overflowReviews.length > MAX_REPORTED) {
      notes.push(tr(`はみ出した要素のうち、要確認は ${overflowReviews.length} 件あり、はみ出し量の大きい ${MAX_REPORTED} 件だけを報告しています。`, `Of the overflowing elements, ${overflowReviews.length} are review items; only the ${MAX_REPORTED} largest are reported.`));
    }
    if (report.ambiguousShells) {
      notes.push(
        tr(
          `画面全体を覆ってスクロールする領域が ${report.ambiguousShells} 個あります。どれをページのスクロールとみなすか決められないので、ページ全体のはみ出しとしては扱わず、領域の要確認のままにしています。`,
          `${report.ambiguousShells} regions cover the viewport and scroll. Which one is the page's scrolling box cannot be decided, so their overflow is left as a region to review rather than treated as the page scrolling.`,
        ),
      );
    }

    if (pageScrolls && overflowFails.length === 0) {
      // 見える要素がはみ出していないのにページが広がるのは、見えない要素 (画面の外に置いた、隠したメニューなど) のためと考えられる。
      // 横にスクロールした先に読む内容がなければ、利用者は 2 方向にスクロールしなくてよいので、不適合とは言い切れない。
      const hidden =
        report.overflowing.every((el) => el.unreachable)
          ? tr(
              "画面に見える要素で、はみ出しているものは見つかりませんでした。見えない要素 (画面の外に置いて隠したメニューなど) がページの幅を広げていると考えられます。スクロールした先に読む内容がないか確認してください。",
              " No visible element overflows the edge, so something not visible, such as a hidden menu placed off screen, likely widens the page. Check that nothing to read lies beyond the edge.",
            )
          : "";
      findings.push({
        sc: SC.reflow,
        severity: "review",
        selector: "html",
        message: tr(`${at}ページ全体が${way.ja}に ${scrollSize - viewportSize}px スクロールします。`, `The whole page scrolls ${way.en} by ${scrollSize - viewportSize}px ${at}.`) + hidden,
        // body や殻がスクロールするときは、文書の大きさではなく、そのスクロール元の大きさを示す。メッセージの量もその差である。
        details: report.pageScroller
          ? { pageScroller: report.pageScroller, scrollerScroll: report.scrollerScroll, scrollerClient: report.scrollerClient }
          : vertical
            ? { documentScrollHeight: report.documentScrollHeight, viewportHeight: report.viewportHeight }
            : { documentScrollWidth: report.documentScrollWidth, viewportWidth: report.viewportWidth },
      });
    }

    // 表などを含む領域を除いてから、上限で切る。先に切ると、除く領域が上限を埋めて、文章の領域が報告から落ちる。
    const textRegions = report.scrollRegions.filter((region) => !region.twoDimensional);
    for (const region of textRegions.slice(0, MAX_REPORTED)) {
      findings.push({
        sc: SC.reflow,
        severity: "review",
        selector: region.selector,
        message: tr(
          `${at}、この領域の中に${way.ja}スクロールが発生しています (内容 ${region.scrollSize}px / 表示 ${region.clientSize}px)。文章を読むのに縦横 2 方向のスクロールが要らないか確認してください。`,
          `This region scrolls ${way.en} ${at} (content ${region.scrollSize}px / visible ${region.clientSize}px). Check that reading the text does not require scrolling in two directions.`,
        ),
        details: vertical ? { scrollHeight: region.scrollSize, clientHeight: region.clientSize, text: region.text } : { scrollWidth: region.scrollSize, clientWidth: region.clientSize, text: region.text },
      });
    }
    if (textRegions.length > MAX_REPORTED) {
      notes.push(tr(`${way.ja}にスクロールする領域は ${textRegions.length} 件あり、先頭の ${MAX_REPORTED} 件だけを報告しています。`, `${textRegions.length} regions scroll ${way.en}; only the first ${MAX_REPORTED} are reported.`));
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
    const lost = await lostByWidth(page, vanished, viewport);
    if (lost) {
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
      if (lost.behindToggles.count > 0) findings.push(behindTogglesFinding(SC.reflow, lost.behindToggles, { ja: `幅 ${viewport.width}px `, en: `at ${viewport.width}px wide` }, false));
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
    if (lostZoomed && lostZoomed.behindToggles.count > 0) findings.push(behindTogglesFinding(SC.resizeText, lostZoomed.behindToggles, { ja: "200% に拡大した状態", en: "at 200% zoom" }, true));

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
      const shown = (ratio: number): string => `${Math.round(ratio * 100)}%`;
      findings.push(failOrReview({ basis: "measured", confirmed: { enoughElements: unscaled >= 3, mostOfTheText: unscaled * 2 >= measured } }, (proven) => ({
        sc: SC.resizeText,
        selector: infos[0]!.selector,
        message: proven
          ? tr(
              `測った ${measured} 個の要素のうち ${unscaled} 個で、200% に拡大しても文字が大きくなりません (最も小さいもので ${shown(worst)})。文字の大きさを画面の幅 (vw など) だけで決めていると、拡大しても大きくなりません (WCAG の失敗例 F94)。rem などを使い、拡大に合わせて大きくなるようにしてください。`,
              `In ${unscaled} of the ${measured} elements measured, text does not grow when the page is zoomed to 200% (the smallest grows to ${shown(worst)}). Text sized only by the viewport width (vw and similar) does not grow with zoom (WCAG failure F94). Use rem or similar so the text grows with zoom.`,
            )
          : tr(
              `${shrinking.length} 個の要素で、200% に拡大しても、文字が 2 倍まで大きくなりません (最も小さいもので ${shown(worst)})。文字の大きさに画面の幅 (vw など) を混ぜていると、拡大の効きが弱くなります。200% まで読める大きさになるか、確認してください。`,
              `In ${shrinking.length} elements, text does not grow to twice its size when the page is zoomed to 200% (the smallest grows to ${shown(worst)}). Text sized partly by the viewport width (vw and similar) grows less with zoom. Check that the text can be read at 200%.`,
            ),
        details: { count: shrinking.length, smallestGrowth: Number(worst.toFixed(2)), elements: infos.map((info, i) => ({ selector: info.selector, text: info.text, growth: Number(sample[i]!.ratio.toFixed(2)) })) },
      })));
    }

    if (clippedWhenZoomed.length > MAX_REPORTED) {
      notes.push(
        tr(
          `200% に拡大すると文字が切れる要素は ${clippedWhenZoomed.length} 件あり、先頭の ${MAX_REPORTED} 件だけを報告しています。`,
          `${clippedWhenZoomed.length} elements have clipped text at 200% zoom; only the first ${MAX_REPORTED} are reported.`,
        ),
      );
    }
    if (!settledZoomed || !settled) {
      const widths = [...(settledZoomed ? [] : [BASELINE.width / 2]), ...(settled ? [] : [viewport.width])].join(tr("px と ", "px and "));
      notes.push(
        tr(
          `幅 ${widths}px では、幅を変えたあと ${SETTLE_LIMIT / 1000} 秒待っても、ページの大きさが変わり続けていました。その幅の測定は、動いている途中の配置を測ったかもしれません。`,
          `At ${widths}px wide, the size of the page was still changing ${SETTLE_LIMIT / 1000} seconds after the resize. The measurements at that width may have caught the layout while it moved.`,
        ),
      );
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
      checked: textTruncated ? [] : ["1.4.4", "1.4.10"],
      // 打ち切ったことを、達成基準の補足に残す。ほかの検査 (axe の meta-viewport など) が同じ達成基準を見ていても、補足のない「問題なし」にしない。
      ...(textTruncated
        ? {
            unexamined: ["1.4.4", "1.4.10"].map((id) => ({
              id,
              feature: "reflow",
              what: tr(
                `文字を持つ要素が多いため、reflow は先頭の ${TEXT_LIMIT} 件だけを調べました。残りの要素の文字が切れたり見えなくなったりしないかは、確かめていません。`,
                `There were too many elements with text, so reflow looked at the first ${TEXT_LIMIT} only. Whether the text of the rest is clipped or disappears was not checked.`,
              ),
            })),
          }
        : {}),
      data: {
        viewportWidth: report.viewportWidth,
        documentScrollWidth: report.documentScrollWidth,
        ...(vertical ? { writingMode: "vertical", viewportHeight: report.viewportHeight, documentScrollHeight: report.documentScrollHeight } : {}),
        ...(report.clippedBy !== null ? { clippedBy: report.clippedBy } : {}),
      },
      ...(notes.length > 0 ? { notes } : {}),
    };
  });
}

/** 幅を変えたあと、配置が落ち着くのを待つ上限 (ms) */
const SETTLE_LIMIT = 3000;
/** ページの大きさが、この長さ (ms) 変わらなければ、落ち着いたとみなす。リサイズの処理を 500ms ほど遅らせるページも待てる長さにする。 */
const SETTLE_QUIET = 600;

/**
 * 幅を変えたあと、配置が落ち着くのを待つ。落ち着けば true、上限まで待っても変わり続けていれば false。
 * 幅の遷移 (transition) や、リサイズの処理を遅らせて (debounce) 配置し直すスクリプトは、すぐには終わらない。
 * 途中の配置を測ると、落ち着いたあとはスクロールしないページを、不適合にしてしまう。
 * - 終わりのあるアニメーションと遷移が終わるのを待つ。
 * - 文書の大きさ (scrollWidth、scrollHeight) が、SETTLE_QUIET の間変わらなくなるまで待つ。
 */
async function settleLayout(page: Page): Promise<boolean> {
  const started = Date.now();
  await page.waitForTimeout(200);
  await page
    .evaluate(async (limit) => {
      const running = document.getAnimations().filter((animation) => {
        try {
          const end = animation.effect?.getComputedTiming().endTime;
          return animation.playState === "running" && typeof end === "number" && Number.isFinite(end);
        } catch {
          return false;
        }
      });
      await Promise.race([Promise.all(running.map((animation) => animation.finished.catch(() => undefined))), new Promise((resolve) => setTimeout(resolve, limit))]);
    }, SETTLE_LIMIT - 200)
    .catch(() => undefined);
  // 長いアニメーションを待ちきったあとも、大きさが変わらないかを確かめる時間は残す。
  const deadline = Math.max(started + SETTLE_LIMIT, Date.now() + SETTLE_QUIET + 200);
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
    } else if (Date.now() - since >= SETTLE_QUIET) return true;
    await page.waitForTimeout(100);
  }
  return false;
}

/** ブラウザ側で実行する。collectText で集めた要素の文字の大きさ (px) を、同じ並びで返す。 */
function fontSizes(): number[] {
  return window.__kikori.textElements.map((el) => (el.isConnected ? parseFloat(getComputedStyle(el).fontSize) || 0 : 0));
}

/**
 * 見えなくなった文字のうち、開く部品 (aria-controls で指す、aria-expanded を持つ部品の親の中、summary の details) の後ろにあるとみなしたものの要確認。
 * kikori は部品を押していないので、押すと本当にその内容が現れて読めるかは確かめていない。機械では決めきれないので、要確認にする。
 */
function behindTogglesFinding(sc: Finding["sc"], behind: LostText["behindToggles"], where: { ja: string; en: string }, zoomed: boolean): Finding {
  const names = behind.toggles.map((toggle) => toggle.name || toggle.selector);
  return {
    sc,
    severity: "review",
    selector: behind.toggles[0]?.selector ?? "html",
    message: tr(
      `${where.ja}で見えなくなった文字のうち ${behind.count} 件は、開く部品 (${names.join("、")}) の後ろにあるとみなして、見えなくなった文字には数えていません。kikori はその部品を押していません。押すとその内容が現れて読めるか確認してください。`,
      `Of the text no longer shown ${where.en}, ${behind.count} pieces were taken to be behind controls that open them (${names.join(", ")}) and were not counted as lost. kikori did not press those controls. Check that pressing them reveals the content so that it can be read.`,
    ),
    details: { behindToggles: behind.count, toggles: behind.toggles, ...(zoomed ? { zoom: "200%" } : {}) },
  };
}

/** ブラウザ側で実行する。外側の変数は参照できない。 */
interface LostText {
  count: number;
  texts: { selector: string; text: string }[];
  controls: string[];
  /** 開く部品の後ろにあるとみなして除いた文字の数と、その部品。部品は押していないので、開けば本当に読めるかは確かめていない。 */
  behindToggles: { count: number; toggles: { selector: string; name: string }[] };
}

/**
 * 見えなくなった文字のうち、画面の幅を狭めたことで見えなくなったものを調べる。
 * 自動で切り替わる部品 (カルーセルなど) の文字は、幅と関係なく見えなくなる。報告する前に、幅を 1280px に戻して、また見えることと、
 * もう一度狭めて、また見えなくなることを確かめる。呼ばれたときも戻るときも、画面の大きさは narrow。
 */
async function lostByWidth(page: Page, vanished: number[], narrow: { width: number; height: number }): Promise<LostText | null> {
  if (vanished.length === 0) return null;
  const lost = await page.evaluate(findLostText, vanished);
  if (lost.texts.length === 0) return lost;
  const measure = async (size: { width: number; height: number }): Promise<boolean[]> => {
    await page.setViewportSize(size);
    await settleLayout(page);
    return (await page.evaluate(() => window.__kikori.measureText())).map((each) => each.visible);
  };
  const wide = await measure(BASELINE);
  const again = await measure(narrow);
  const kept = vanished.filter((i) => wide[i] && !again[i]);
  return kept.length === 0 ? null : page.evaluate(findLostText, kept);
}

/** ブラウザ側で実行する。見えなくなった文字のうち、開く部品から読めないものと、この幅で見えるボタンの名前を返す。 */
function findLostText(indexes: number[]): LostText {
  const kikori = window.__kikori;
  const toggles = kikori.queryAll("[aria-controls], [aria-expanded], summary").filter((el) => kikori.isVisible(el));
  const opener = (el: Element): Element | undefined =>
    toggles.find((toggle) => {
      const [parent, controlled] = [kikori.flatParent(toggle), kikori.referencedBy(toggle, "aria-controls")];
      if (controlled.some((target) => kikori.flatContains(target, el))) return true;
      if (toggle.matches("summary")) return parent !== null && kikori.flatContains(parent, el);
      return toggle.hasAttribute("aria-expanded") && parent !== null && parent !== document.body && kikori.flatContains(parent, el);
    });
  const lost: Element[] = [];
  let behind = 0;
  const usedToggles = new Set<Element>();
  for (const i of indexes) {
    const el = kikori.textElement(i);
    if (!el || !el.isConnected || kikori.flatClosest(el, "[aria-hidden='true']")) continue;
    const toggle = opener(el);
    if (toggle) {
      // 開く部品の後ろにある内容は、開けば読めるとみなして、見えなくなった文字には数えない。押していないので、別の要確認にする。
      behind++;
      usedToggles.add(toggle);
      continue;
    }
    // 同じ文字が、この幅でほかの場所に見えていれば、読めるので除く。狭い画面向けに別の場所へ出し直す作りがある。
    const text = kikori.squeeze(kikori.wordsOf(el));
    if (text.length === 0) continue;
    lost.push(el);
  }
  const visibleText = kikori.squeeze(kikori.shownWords(document.body ?? document.documentElement));
  const kept = lost.filter((el) => !visibleText.includes(kikori.squeeze(kikori.wordsOf(el))));
  const controls = kikori
    .queryAll("button, [role='button'], summary")
    .filter((el) => kikori.isVisible(el))
    .map((el) => kikori.nameOf(el))
    .filter((name) => name.length > 0)
    .slice(0, 6)
    // 指摘の文に入るので、ページの文字をそのまま長く流さない。開く部品の名前 (toggles) と同じく 60 字で切る。
    .map((name) => (name.length > 60 ? `${name.slice(0, 60)}…` : name));
  return {
    count: kept.length,
    texts: kept.slice(0, 6).map((el) => ({ selector: kikori.describe(el).selector, text: kikori.squeeze(kikori.wordsOf(el), 80) })),
    controls,
    behindToggles: {
      count: behind,
      toggles: [...usedToggles].slice(0, 6).map((el) => ({ selector: kikori.selector(el), name: kikori.nameOf(el, 60) })),
    },
  };
}

function collectOverflow(): OverflowReport {
  const kikori = window.__kikori;
  const html = document.documentElement;
  // body のない HTML の文書 (スクリプトが body を消したものなど) では、html を body の代わりに使う。
  // SVG のような HTML ではない文書では null のままにする。読もうとして失敗し、withPage が HTML ではない文書として伝える。
  const body = (document.body ?? (html.localName === "html" ? html : null)) as Element;
  const viewportWidth = html.clientWidth;
  const viewportHeight = html.clientHeight;
  const documentScrollWidth = Math.max(html.scrollWidth, body.scrollWidth);
  const documentScrollHeight = Math.max(html.scrollHeight, body.scrollHeight);
  // ARIA で作った表や格子、画像、アプリケーションも、HTML の表や画像と同じく 2 次元の表示が要る内容として扱う (Understanding 1.4.10)。
  const TWO_DIMENSIONAL = "table, pre, img, picture, video, canvas, svg, iframe, object, embed, math, [role=table], [role=grid], [role=treegrid], [role=img], [role=application]";
  // ページの書字の向きは、body の指定で決まる (CSS Writing Modes の principal writing mode)。
  const isVertical = (el: Element): boolean => /^(vertical|sideways)/.test(getComputedStyle(el).writingMode);
  const vertical = isVertical(body);
  /** 調べる向きの overflow。横書きでは横 (overflow-x)、縦書きでは縦 (overflow-y)。 */
  const overflowOf = (el: Element): string => {
    const style = getComputedStyle(el);
    return vertical ? style.overflowY : style.overflowX;
  };
  // html の overflow が visible なら、body の overflow がビューポートに移る。どちらで隠しても、ページはその向きにスクロールしない。
  const hides = (value: string): boolean => value === "hidden" || value === "clip";
  // html が overflow を隠し、body がその向きにスクロールするときは、body がページのスクロール元である。
  // よくあるアプリの殻 (html { overflow: hidden; height: 100% } body { overflow: auto; height: 100% }) がこれにあたる。
  const bodyScrollable = overflowOf(body) === "auto" || overflowOf(body) === "scroll";
  const bodyScrollSize = vertical ? body.scrollHeight : body.scrollWidth;
  const bodyClientSize = vertical ? body.clientHeight : body.clientWidth;
  const bodyIsPage = hides(overflowOf(html)) && bodyScrollable && bodyScrollSize > bodyClientSize + 1;
  const coversViewport = (el: Element): boolean => {
    const rect = el.getBoundingClientRect();
    return rect.top <= 2 && rect.left <= 2 && rect.width >= viewportWidth - 4 && rect.height >= viewportHeight - 4;
  };
  // 画面全体を覆ってスクロールする殻を、ページのスクロール元の候補にするのは、html か body がその向きのはみ出しを隠し、
  // 文書そのものがその向きにスクロールできないときだけにする。文書がスクロールできるページでは、上端に置いた横に流れるカルーセルなども
  // 画面全体を覆う大きさになりうるが、それはページのスクロール元ではなく、ページの中のスクロールする領域である。
  const documentClipped = hides(overflowOf(html)) || hides(overflowOf(body));
  const shells: Element[] = [];
  if (!bodyIsPage && documentClipped) {
    const look: ParentNode[] = [body];
    for (let i = 0; i < look.length; i++) {
      for (const el of look[i]!.querySelectorAll("*")) {
        if (el.shadowRoot) look.push(el.shadowRoot);
        if (el.closest("dialog, [role='dialog'], [role='alertdialog']")) continue;
        const value = overflowOf(el);
        if (value !== "auto" && value !== "scroll") continue;
        if (!coversViewport(el) || !kikori.isVisible(el)) continue;
        const size = vertical ? el.scrollHeight : el.scrollWidth;
        const client = vertical ? el.clientHeight : el.clientWidth;
        if (size > client + 1) shells.push(el);
      }
    }
  }
  // 殻が 1 つだけのときだけ、ページのスクロール元にする。複数あるときは、どれか決めずに領域の要確認のままにする。
  const pageShell = !bodyIsPage && shells.length === 1 ? shells[0]! : null;
  const pageScroller: Element | null = bodyIsPage ? body : pageShell;
  // 横へどちらに動くかは、実際にスクロールする入れ物の向きで決まる。本文が右から左でも、左から右の殻の中では、右へはみ出した部分に届く。
  const rtl = !vertical && getComputedStyle(pageScroller ?? body).direction === "rtl";
  const clippedBy = pageScroller ? null : hides(overflowOf(html)) ? "html" : hides(overflowOf(body)) ? "body" : null;

  /**
   * contain: paint (strict と content も paint を含む) の箱か。この箱は、中身を overflow: clip と同じく両方の向きで切り取り、
   * 中身ははみ出してもページを広げない (CSS Containment の paint containment)。
   * 箱を作らない要素、inline の要素、セル以外の表の内部の要素、ルビの要素には効かない。
   * https://www.w3.org/TR/css-contain-2/#paint-containment
   */
  const paintContained = (el: Element): boolean => {
    const style = getComputedStyle(el);
    // content-visibility の auto と hidden も、paint containment をかける。計算値の contain には現れない。
    if (!/\b(paint|strict|content)\b/.test(style.contain) && !/^(auto|hidden)$/.test(style.contentVisibility ?? "")) return false;
    return !/^(inline|contents|none|ruby|ruby-base|ruby-text|ruby-base-container|ruby-text-container)$|^table-(row|row-group|header-group|footer-group|column|column-group)$/.test(style.display);
  };
  /**
   * 祖先のどこかで、調べる向きが切られているか、スクロールできるなら、ページ全体には影響しない ("overflow" を返す)。
   * overflow の祖先がなく、contain: paint の祖先だけが切り取るときは "paint" を返す。ページは広げないが、切り取られた部分は見えないので、要確認にする。
   * overflow: hidden か clip で切り取られた文字は、文字の切れの検査 (helpers.ts の isClipped) が拾う。contain: paint で切り取られた文字は、そこで拾わないので、ここで拾う。
   */
  /** 親をたどる。shadow root の直下の要素は、その host へ進む。 */
  const up = (el: Element): Element | null => {
    if (el.parentElement) return el.parentElement;
    const parent = el.parentNode;
    return parent instanceof ShadowRoot ? parent.host : null;
  };
  const containedByAncestor = (el: Element): "overflow" | "paint" | null => {
    let paint = false;
    for (let cur = up(el); cur && cur !== body && cur !== html; cur = up(cur)) {
      // ページのスクロール元である殻は、中のはみ出しをページから切り離さない。
      if (cur === pageShell) continue;
      // display: contents の要素は箱を持たないので、overflow の指定があっても、はみ出しを切りもスクロールさせもしない (CSS Display)。
      if (getComputedStyle(cur).display === "contents") continue;
      if (overflowOf(cur) !== "visible") return "overflow";
      if (paintContained(cur)) paint = true;
    }
    return paint ? "paint" : null;
  };
  /** ビューポートの外へはみ出した向きと量。はみ出していなければ null。 */
  const overflowOfRect = (rect: DOMRect): { side: Side; px: number; unreachable?: true } | null => {
    if (vertical) return rect.bottom > viewportHeight + 1 && rect.top < viewportHeight ? { side: "bottom", px: rect.bottom - viewportHeight } : null;
    // 右から左に書くページは、左へスクロールする。左から右に書くページでは、左端より左にはみ出した部分にスクロールで届かないので、これまでどおり数えない。
    if (rtl && rect.left < -1 && rect.right > 0) return { side: "left", px: -rect.left };
    // 右から左に書くページで右端より右にはみ出した部分には、スクロールで届かない。ページを横へスクロールさせはしないが、
    // その部分は見えないので、「画面の外に出た部分が見えない」要確認として残す。何も言わずに確かめたことにはしない。
    if (rect.right > viewportWidth + 1 && rect.left < viewportWidth) return { side: "right", px: rect.right - viewportWidth, ...(rtl ? { unreachable: true as const } : {}) };
    return null;
  };

  /**
   * 要素の直接の文字を囲む矩形。箱が画面に収まっていても、折り返せない長い語は、箱の外へはみ出してページを広げる。
   * 要素自身の overflow がはみ出しを切るか、スクロールさせるなら、文字はページを広げないので null を返す。
   * 要素自身の contain: paint が切るときは、祖先が切るときと同じく要確認にするので、矩形を返す。
   */
  const ownTextRect = (el: Element): DOMRect | null => {
    if (overflowOf(el) !== "visible") return null;
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    const range = document.createRange();
    for (const node of el.childNodes) {
      if (!(node instanceof Text) || node.data.trim() === "") continue;
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        if (r.width === 0 || r.height === 0) continue;
        left = Math.min(left, r.left);
        top = Math.min(top, r.top);
        right = Math.max(right, r.right);
        bottom = Math.max(bottom, r.bottom);
      }
    }
    return left === Infinity ? null : new DOMRect(left, top, right - left, bottom - top);
  };
  /**
   * 要素の文字が、切り取られて見えないか。スクリーンリーダー向けに隠した文字 (a11yproject の visually-hidden など) は、
   * 1px の箱の外へ続いても見えないので、はみ出した文字として示さない。次のどれかにあたれば、切り取ったとみなす。
   * - 要素か祖先の clip (絶対配置の要素に効く) が、1px 以下の範囲しか残さない
   * - 要素か祖先の clip-path: inset() が、1px 以下の範囲しか残さない
   * - 要素か祖先が overflow: hidden か clip で、その箱が 1px 以下
   * 1px の箱でも、何も切り取らなければ、文字は見えるので除かない。
   */
  const textClippedAway = (el: Element): boolean => {
    const length = (value: string, base: number): number | null => {
      const number = parseFloat(value);
      if (Number.isNaN(number)) return null;
      return value.trim().endsWith("%") ? (number / 100) * base : number;
    };
    const clipping = (value: string): boolean => value === "hidden" || value === "clip";
    for (let cur: Element | null = el; cur && cur !== html; cur = up(cur)) {
      const style = getComputedStyle(cur);
      // display: contents の要素は箱を持たない。overflow、clip、clip-path は効かないので、切り取りに数えない。
      if (style.display === "contents") continue;
      const box = cur.getBoundingClientRect();
      if (style.display !== "inline" && ((clipping(style.overflowX) && box.width <= 1) || (clipping(style.overflowY) && box.height <= 1))) return true;
      // clip: rect(上, 右, 下, 左)。右と下は左上からの位置で、auto は箱の端を表す。
      const rect = /^rect\((.*)\)$/.exec(style.clip);
      if (rect && (style.position === "absolute" || style.position === "fixed")) {
        const [top, right, bottom, left] = rect[1]!.split(/\s*,\s*|\s+/).map((part) => (part === "auto" ? null : parseFloat(part)));
        if ((right ?? box.width) - (left ?? 0) <= 1 || (bottom ?? box.height) - (top ?? 0) <= 1) return true;
      }
      // clip-path: inset(上 右 下 左 round ...)。値の数が少ないときは、margin と同じ規則で補う。
      const inset = /^inset\(([^)]*)\)$/.exec(style.clipPath);
      if (inset) {
        const [top = "0", right = top, bottom = top, left = right] = inset[1]!.split(/\s+round\s+/)[0]!.trim().split(/\s+/);
        const t = length(top, box.height);
        const r = length(right, box.width);
        const b = length(bottom, box.height);
        const l = length(left, box.width);
        if (t !== null && r !== null && b !== null && l !== null && (box.width - l - r <= 1 || box.height - t - b <= 1)) return true;
      }
    }
    return false;
  };
  /** 画面に固定した箱の中にあるか。固定した箱は、ページのスクロールの幅を広げない (CSS Overflow の scrollable overflow に入らない)。 */
  const insideFixed = (el: Element): boolean => {
    for (let cur: Element | null = el; cur && cur !== html; cur = up(cur)) {
      // ページのスクロール元である殻の中身は、殻とともにスクロールする。殻やその外側が position: fixed でも、中のはみ出しをページのスクロールから外さない。
      if (cur === pageShell) break;
      // display: contents の要素は箱を持たないので、position: fixed の指定があっても、固定した箱にならない。
      const style = getComputedStyle(cur);
      if (style.display !== "contents" && style.position === "fixed") return true;
    }
    return false;
  };

  /** はみ出した要素と、はみ出しを測った矩形 (箱か、直接の文字) */
  const candidates = new Map<Element, DOMRect>();
  /** はみ出した部分を、contain: paint の祖先か、その要素自身が切り取っている要素 */
  const paintClipped = new Set<Element>();
  const scrollRegions: ScrollRegion[] = [];
  // 開いた shadow root の中も見る。閉じた shadow root は host の外から中の要素を特定できない。
  const scopes: ParentNode[] = [body];
  for (let scopeIndex = 0; scopeIndex < scopes.length; scopeIndex++) {
    for (const el of scopes[scopeIndex]!.querySelectorAll("*")) {
    if (el.shadowRoot) scopes.push(el.shadowRoot);
    if (!kikori.isVisible(el)) continue;
    const scrolls = overflowOf(el) === "auto" || overflowOf(el) === "scroll";
    const scrollSize = vertical ? el.scrollHeight : el.scrollWidth;
    const clientSize = vertical ? el.clientHeight : el.clientWidth;
    if (scrolls && scrollSize > clientSize + 1 && el !== pageShell) {
      scrollRegions.push({
        ...kikori.describe(el),
        scrollSize,
        clientSize,
        twoDimensional: el.matches(TWO_DIMENSIONAL) || el.querySelector(TWO_DIMENSIONAL) !== null,
      });
    }
    const box = el.getBoundingClientRect();
    const text = overflowOfRect(box) || textClippedAway(el) ? null : ownTextRect(el);
    const rect = text && overflowOfRect(text) ? text : box;
    if (!overflowOfRect(rect)) continue;
    const contained = containedByAncestor(el);
    if (contained === "overflow") continue;
    candidates.set(el, rect);
    if (contained === "paint" || (rect === text && paintContained(el))) paintClipped.add(el);
    }
  }

  const CONTROL = "a[href], area[href], button, input:not([type='hidden']), select, textarea, summary, [role='button'], [role='link'], [role='checkbox'], [role='radio'], [role='switch']";
  /** 端を越える文字、操作部品、意味のある画像か。空の飾りや、背景だけがはみ出す箱は、これにあたらない。 */
  const substantiveOf = (el: Element): boolean => {
    if (el.matches(CONTROL) && !el.matches(":disabled")) return true;
    const role = el.getAttribute("role");
    const named = (el.getAttribute("aria-label") ?? "").trim() !== "" || (el.getAttribute("aria-labelledby") ?? "").trim() !== "";
    const presentational = (role === "presentation" || role === "none") && !named;
    if (!presentational && el instanceof HTMLImageElement && (named || el.getAttribute("alt") !== "")) return true;
    if (el instanceof HTMLInputElement && el.type === "image") return true;
    // SVG 要素の tagName は、文書の書き方で大文字にも小文字にもなる。localName で比べる。
    if (!presentational && (el.localName === "svg" || el.tagName === "CANVAS" || role === "img")) {
      if (named || role === "img") return true;
      if (el.localName === "svg" && el.querySelector("title, text") !== null) return true;
    }
    const text = ownTextRect(el);
    return text !== null && overflowOfRect(text) !== null;
  };
  // 親子がそろってはみ出しているときは、原因に近い子のほうだけを残す。
  // ただし、子が中身のない箱 (飾りの線など) で、親の文字や部品が端を越えているときは、親を残して子を除く。
  // 子だけを残すと、端を越える文字の不適合が、飾りのはみ出しの要確認に置き換わってしまう。
  const substantive = new Map<Element, boolean>();
  const substantiveAt = (el: Element): boolean => {
    let known = substantive.get(el);
    if (known === undefined) {
      known = substantiveOf(el);
      substantive.set(el, known);
    }
    return known;
  };
  /** 要素か、はみ出した子孫 (はみ出した子をたどった先) に、端を越える文字、部品、画像があるか */
  const subtreeSubstantive = (el: Element): boolean => substantiveAt(el) || Array.from(el.children).some((child) => candidates.has(child) && subtreeSubstantive(child));
  /** はみ出した子があっても残す親。自身が端を越える中身を持ち、はみ出した子孫のどれも中身を持たない。 */
  const keptParent = (el: Element): boolean => substantiveAt(el) && !Array.from(el.children).some((child) => candidates.has(child) && subtreeSubstantive(child));
  const overflowing: Overflowing[] = [];
  /** 子のはみ出しが、親のはみ出しの原因になりうるか。スクロールで届かない側へ出た子は、届く側への親のはみ出しの原因ではない。 */
  const mayExplain = (child: Element, el: Element): boolean => {
    const rect = candidates.get(child);
    return rect !== undefined && !(overflowOfRect(rect)?.unreachable && !overflowOfRect(candidates.get(el)!)?.unreachable);
  };
  for (const [el, rect] of candidates) {
    const parentOfCandidate = Array.from(el.children).some((child) => mayExplain(child, el));
    if (parentOfCandidate && !keptParent(el)) continue;
    // 残した親の中の、中身のないはみ出しは、親のはみ出しとして示したので、別には挙げない。
    let explained = false;
    for (let cur = el.parentElement; cur && candidates.has(cur); cur = cur.parentElement) {
      if (keptParent(cur)) {
        explained = true;
        break;
      }
    }
    if (explained) continue;
    const over = overflowOfRect(rect);
    if (!over) continue;
    overflowing.push({
      ...kikori.describe(el),
      overflowPx: Math.round(over.px),
      side: over.side,
      ...(over.unreachable ? { unreachable: true as const } : {}),
      twoDimensional: kikori.flatClosest(el, TWO_DIMENSIONAL) !== null,
      // 固定した箱の中身も、固定した箱と同じく、ページを広げない。sticky の箱は、もとの位置でページの幅に数えられるので、含めない。
      fixed: insideFixed(el),
      mixed: isVertical(el) !== vertical,
      paintClipped: paintClipped.has(el),
      substantive: substantiveAt(el),
    });
  }
  overflowing.sort((a, b) => b.overflowPx - a.overflowPx);
  const scrollerScroll = pageScroller ? (vertical ? pageScroller.scrollHeight : pageScroller.scrollWidth) : 0;
  const scrollerClient = pageScroller ? (vertical ? pageScroller.clientHeight : pageScroller.clientWidth) : 0;
  return {
    viewportWidth,
    viewportHeight,
    documentScrollWidth,
    documentScrollHeight,
    vertical,
    clippedBy,
    pageScroller: bodyIsPage ? "body" : pageShell ? "shell" : null,
    scrollerScroll,
    scrollerClient,
    ...(shells.length > 1 ? { ambiguousShells: shells.length } : {}),
    overflowing,
    scrollRegions,
  };
}
