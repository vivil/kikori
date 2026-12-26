import { tr } from "../../i18n.js";
import { collectNotices, type FieldNotice } from "../notice.js";
import { snap } from "../record.js";
import type { Page } from "playwright";
import { measureAllFlashes, SAFE_AREA_PX } from "../flashes.js";
import { findInteractionMotion, type InteractionMotion } from "../interaction-motion.js";
import { acceptMove, closeWebSockets, documentReplaced, freezeNetwork, holdNavigations, isNavigationError, openedWindows, SENSORS_KEY, waitForDelayedWork, withPage, type NavigationAttempt, type NavigationHold } from "../page.js";
import { isExperimental } from "../settings.js";
import { unexamined } from "../unexamined.js";
import { getWebSettings } from "../settings.js";
import { failOrReview, failure } from "../../findings.js";
import { SC, summarize, type CheckResult, type Finding, type Unexamined } from "../../types.js";
import type { ElementInfo } from "../helpers.js";
import { collectListeners } from "../listeners.js";
import { changesWhenIdle, takeEffects, trackEffects, type EffectReport } from "../causes.js";
import { attemptedMove, movedOnBlur, pageAttemptedMove } from "./focusMoves.js";
import { decodePng } from "../pixels.js";

export interface InteractionOptions {
  url: string;
  width?: number;
  height?: number;
  waitForSelector?: string;
  waitMs?: number;
  /** false を指定すると、操作で始まる動き (2.3.3) を調べない。達成基準がレベル AAA なので、目標がそれより低い検査では省く。 */
  interactionMotion?: boolean;
}

const POINTER_EVENTS = ["dragstart", "touchmove", "gesturestart", "gesturechange", "gestureend", "mousedown", "pointerdown", "pointermove", "pointerup", "touchstart", "touchend", "devicemotion", "deviceorientation"];

/**
 * 認知機能のテストの候補。kind は見つけた手がかりの種類を表す。
 * - captcha-markup: CAPTCHA のサービスや、captcha を含む class、id
 * - captcha-wording: 「画像認証」「ロボットではありません」などの文言
 * - arithmetic: 計算の問い
 * - partial-secret: パスワードなどの一部の文字だけを入れさせる問い
 * - image-beside-field: パスワードなどの欄があるフォームで、入力欄の隣にある、説明のない画像
 */
interface CognitiveTest extends ElementInfo {
  kind: "captcha-markup" | "captcha-wording" | "arithmetic" | "partial-secret" | "image-beside-field";
  /** 手がかりになった文言。文言によらない候補では空 */
  matched: string;
  /** 同じフォームに、パスワードなどの欄やログインの文言があるか */
  authContext: boolean;
}

/**
 * 境界のコントラストが足りなくても、不適合と言い切れない事情。
 * - inactive: 操作できない状態かもしれない
 * - content: 欄の中に値やプレースホルダーなどの表示がある
 * - label: 見えるラベルがある
 * - wrapper: 欄だけを囲む要素が、枠線や影を持っている
 * - ua-default: 作成者が欄の見た目を変えていない
 * - nearby: 欄と同じ行か、そのすぐ上か下に、はっきり見える表示がある
 * - unmeasured: 欄の周りを測れなかった
 */
type BoundaryDoubt = "inactive" | "content" | "label" | "wrapper" | "ua-default" | "nearby" | "unmeasured";

interface StaticReport {
  lowContrastControls: (ElementInfo & { ratio: number; boundary: string; background: string; doubts: BoundaryDoubt[] })[];
  hasFlashingMedia: boolean;
  liveRegions: number;
  statusCandidates: ElementInfo[];
  hasScriptsOrForms: boolean;
  /** script 要素か、on で始まる属性があるか */
  hasScripts: boolean;
  formControls: number;
  /** role で作った、値を入力または選択する部品の数 (role="combobox" など) */
  customControls: number;
  /** 開いた shadow root の中にある、入力欄と role で作った部品の数。値を変えて試さず、認知機能のテストも探さない。 */
  shadowControls: number;
  /** iframe と frame の数 (開いた shadow root の中も含む)。中の文書は調べない。 */
  frames: number;
  /** draggable 属性が付いた要素のセレクタ */
  draggable: string[];
  /** パスワードの入力欄と、その入力を妨げる指定 */
  passwordFields: (ElementInfo & { autocompleteOff: boolean; pasteBlocked: boolean })[];
  /** 画像の文字を読ませるなど、認知機能のテストを課していそうな要素 */
  cognitiveTests: CognitiveTest[];
  /** target="_blank" などで新しいウィンドウを開くリンク。warned は、名前や説明に新しいウィンドウで開くことが書かれているか */
  newWindowLinks: (ElementInfo & { warned: boolean })[];
}

/** ドラッグで操作する要素 */
interface DragTarget {
  selector: string;
  /** 手がかりになったイベントの種類。draggable 属性だけのときは draggable。 */
  events: string[];
  /** 押したまま動かしたときに、ポインタに付いて動いた要素。試していないときは null。 */
  moved: string | null;
  /** document か window が dragstart を受け取っている。どの要素をドラッグするのかは分からない。 */
  wholeDocument?: true;
}

/**
 * ドラッグの代わりになりそうな部品。
 * - aria-controls: aria-controls でドラッグする要素を指している
 * - nearby: ドラッグする要素の中か、すぐ隣にある
 */
interface DragAlternative {
  selector: string;
  text: string;
  relation: "aria-controls" | "nearby";
}

const MAX_REPORTED = 15;
const MAX_DRAG_TARGETS = 8;
/** 押したままポインタを動かす距離 (px) */
const DRAG_PX = 40;
/** 押したまま動かす距離。短いほうで何も動かなければ、長いほうで試し直す。 */
const DRAG_DISTANCES = [DRAG_PX, DRAG_PX * 2];
/**
 * 文字キーの探りで押すキー。2.1.4 の文字キーには、大文字と小文字の英字も入る。大文字は Shift と英字のキーで押す。
 * https://www.w3.org/WAI/WCAG22/Understanding/character-key-shortcuts.html
 */
const PROBE_KEYS = [..."abcdefghijklmnopqrstuvwxyz0123456789", "?", "/", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((letter) => `Shift+Key${letter}`)];
const MAX_HOVER_TARGETS = 40;
/** ホバーで現れた内容のうち、載せられるか、消せるかまで試す数 */
const MAX_HOVER_CONTENTS = 8;
/**
 * ホバーで現れた内容へポインタを動かす経路。edge は部品と内容の境目を通り、horizontal と vertical は L 字に曲がる。
 * この 3 つは途中を細かくたどる。jump は途中を通らずに、内容の上の点へ一度に移す。
 */
const HOVER_PATHS = ["edge", "horizontal", "vertical", "jump"] as const;
/** 経路をたどるとき、1 回のポインタの移動で進む距離 (px)。これより広いすき間は、途中で必ず踏む。 */
const HOVER_STEP_PX = 4;
const MAX_INPUT_TARGETS = 10;
/** 入力欄を 1 つずつ試す間に、タイマーで遅らせた仕事を待つ時間の合計の上限 (ミリ秒)。使い切ったら、残りの欄は試さない。 */
const DELAYED_WORK_BUDGET_MS = 20_000;
/** ジェスチャの候補として調べる、pointerdown を受け取る要素の数 */
const MAX_GESTURE_CANDIDATES = 40;
/** 新しいウィンドウで開くかを調べるリンクの数 */
const MAX_NEW_WINDOW_LINKS = 50;

/**
 * 実際に操作して確かめる検査。ホバー、文字キー、入力欄の変更を試す。
 * ページを移動する要求と、GET 以外の要求は止めるので、サーバー側のデータは変えない。
 */
export async function checkInteraction(options: InteractionOptions): Promise<CheckResult> {
  const viewport = { width: options.width ?? 1280, height: options.height ?? 720 };

  const result = await withPage({ ...options, check: "interaction", viewport, mustStay: true, holdMoves: "quiet" }, async (page): Promise<CheckResult> => {
    const findings: Finding[] = [];
    const notes: string[] = [];
    const checked: string[] = [];
    const inapplicable: string[] = [];
    const needsJudgment: string[] = [];
    /** 有効にしていない実験的な検査だけが調べる範囲。達成基準の一覧で、補足になる。 */
    const gaps: Unexamined[] = [];
    /** ドラッグで操作する要素。moved は、押したまま動かしたときにポインタに付いて動いた要素。 */
    const dragTargets: DragTarget[] = [];
    /** 押したときの処理を持つ要素と、そのイベントの種類 */
    const dragCandidates = new Map<string, string[]>();
    /** 2.5.7 を調べ終えたか。リスナーを読めなかったときと、押したまま動かす操作を試せなかったときは false。 */
    let draggingExamined = false;
    /** イベントの処理をすべて読めたので、センサーの記録しだいで 2.5.4 を確かめたことにできるか */
    let sensorsDecide = false;
    /** 操作を試す前に読んだ、センサーの記録 */
    let sensorsAtLoad: string[] | null = null;
    /** センサーの記録を読んだあとに、主文書が新しい文書を読み込んだ回数。読み込むと、それまでの記録は消える。 */
    let documentsSinceLoad = 0;

    /** 要確認を上限で切ったことを、補足に書く。ここで切るのは要確認だけなので、不適合と分けて切る必要はない。 */
    const cutNote = (sc: string, ja: string, en: string): void => {
      notes.push(
        tr(
          `${sc}: ${ja}が ${MAX_REPORTED} 件を超えたので、先頭の ${MAX_REPORTED} 件だけを報告しています。`,
          `${sc}: More than ${MAX_REPORTED} ${en} were found, so only the first ${MAX_REPORTED} are reported.`,
        ),
      );
    };

    let popups = 0;
    page.on("popup", (popup) => {
      popups++;
      void popup.close().catch(() => undefined);
    });
    // ページが自分から始める移動は、止めて記録する。GET 以外の要求も止める。
    const hold = await holdNavigations(page, { blockWrites: true });
    // 開いている WebSocket は、ページを操作するまで閉じない。閉じると「再接続しています」のような表示が現れ、読むだけの調べものがそれを拾うため。
    const navigations = hold.attempts;
    /** 止められない移動のあと、元のページを開き直せなかった。残りの操作は試せない。 */
    let gone = false;
    /**
     * 操作をひとつ試す。その間に、止められない移動でページが別の文書へ移ったら、その操作の結果は使わず、元のページを開き直す。
     * それまでに集めた指摘は残す。試せなかったときは null を返す。
     */
    const tryOut = async <T>(ja: string, en: string, run: () => Promise<T>): Promise<T | null> => {
      if (gone) return null;
      let value: T | null = null;
      let moved: boolean;
      try {
        value = await run();
        moved = await documentReplaced(page);
      } catch (error) {
        if (!(await documentReplaced(page)) && !isNavigationError(error)) throw error;
        moved = true;
      }
      if (!moved) return value;
      gone = !(await hold.reopen());
      notes.push(
        gone
          ? tr(
              `${ja}を試している間に、ページが自分から別の文書へ移り、止められませんでした。元のページを開き直せなかったので、${ja}と、そのあとの操作は試していません。`,
              `While ${en} was being tried, the page moved to another document by itself and could not be held back. The page could not be reopened, so ${en} and the later interactions were not tried.`,
            )
          : tr(
              `${ja}を試している間に、ページが自分から別の文書へ移り、止められませんでした。${ja}は確かめていません。元のページを開き直して、残りの操作を続けました。`,
              `While ${en} was being tried, the page moved to another document by itself and could not be held back. ${en[0]!.toUpperCase()}${en.slice(1)} was not checked. The page was reopened and the remaining interactions went on.`,
            ),
      );
      return null;
    };

    // --- 静的に分かること: コントラスト、速い点滅、ステータスメッセージ ---
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.waitForTimeout(100);
    const report = await page.evaluate(collectStatic);
    // ここまでは、ページに何も操作していない。この時点までに開いたウィンドウは、利用者が求めずに開いたもの。
    findings.push(...newWindowFindings(openedWindows(page), report.newWindowLinks.slice(0, MAX_NEW_WINDOW_LINKS)));
    if (report.newWindowLinks.filter((link) => !link.warned).length > MAX_REPORTED) cutNote("3.2.5", "新しいウィンドウで開くと示していないリンク", "links that open a new window without saying so");
    if (report.newWindowLinks.length > MAX_NEW_WINDOW_LINKS) {
      notes.push(tr(`3.2.5: 新しいウィンドウで開くリンクは、先頭の ${MAX_NEW_WINDOW_LINKS} 個だけを調べました。`, `3.2.5: Only the first ${MAX_NEW_WINDOW_LINKS} links that open a new window were looked at.`));
    }
    // 速い明滅は、アニメーションを 1 周期ぶん刻んで撮り、回数、面積、明るさの差を測る。
    // そのあと、描かれたコマを数秒ぶん受け取って、スクリプトによる明滅のように宣言のないものを測る。
    const measuredFlashes = await measureAllFlashes(page).catch(() => null);
    const flashes = measuredFlashes?.declared ?? [];
    const sampledFlash = measuredFlashes?.sampled ?? null;
    await page.emulateMedia({ reducedMotion: "reduce" });

    // 先に不適合かを確かめてから、不適合と要確認を別々に上限で切る。確かめる前に切ると、要確認が上限を埋めて、
    // 後ろにある確かな不適合が報告から落ちる。確かめるには画面を撮るので、不適合が上限を超えたら、残りは確かめない。
    const unconfirmed = await confirmBoundaries(page, report.lowContrastControls, MAX_REPORTED + 1);
    const boundaryFails = report.lowContrastControls.filter((control) => control.doubts.length === 0 && !unconfirmed.includes(control));
    const boundaryReviews = report.lowContrastControls.filter((control) => control.doubts.length > 0);
    if (unconfirmed.length > 0) {
      notes.push(
        tr(
          `1.4.11: 境界のコントラストが 3:1 に届かず、不適合と確かめた入力欄が ${MAX_REPORTED} 件を超えたので、文書の順に最初の ${MAX_REPORTED} 件だけを報告しています。残りの ${unconfirmed.length} 個の欄は確かめていません。`,
          `1.4.11: More than ${MAX_REPORTED} fields were confirmed to fail because their boundary contrast is below 3:1, so only the first ${MAX_REPORTED} in document order are reported. The remaining ${unconfirmed.length} fields were not checked.`,
        ),
      );
    }
    for (const [kind, count] of [
      [tr("不適合", "failures"), unconfirmed.length > 0 ? 0 : boundaryFails.length],
      [tr("要確認", "review items"), boundaryReviews.length],
    ] as const) {
      if (count > MAX_REPORTED) {
        notes.push(
          tr(
            `1.4.11: 境界のコントラストが 3:1 に届かない入力欄のうち、${kind}は ${count} 件あり、文書の順に最初の ${MAX_REPORTED} 件だけを報告しています。`,
            `1.4.11: Of the fields whose boundary contrast is below 3:1, ${count} are ${kind}; only the first ${MAX_REPORTED} in document order are reported.`,
          ),
        );
      }
    }
    const reportedBoundaries = new Set([...boundaryFails.slice(0, MAX_REPORTED), ...boundaryReviews.slice(0, MAX_REPORTED)]);
    for (const control of report.lowContrastControls.filter((each) => reportedBoundaries.has(each))) {
      const measured = tr(`入力欄の境界 (${control.boundary}) と周りの背景 (${control.background}) のコントラスト比が ${control.ratio.toFixed(2)}:1 で、3:1 に届きません。`, `The contrast between the field boundary (${control.boundary}) and the surrounding background (${control.background}) is ${control.ratio.toFixed(2)}:1, below 3:1.`);
      findings.push(failOrReview({ basis: "measured", confirmed: { noDoubt: control.doubts.length === 0 } }, (certain) => ({
        sc: SC.nonTextContrast,
        selector: control.selector,
        message: certain
          ? `${measured}${tr("欄は空です。同じ行にも、そのすぐ上と下にも、3:1 以上の差がある表示がありません。ラベルにあたるものが見えず、境界だけが欄の位置を示しているので、枠線や背景の色を濃くしてください。", " The field is empty, and nothing in the same row or just above or below it differs by 3:1 or more. No label is visible there and the boundary alone shows where the field is, so darken the border or the background.")}`
          : `${measured}${control.doubts.map(boundaryDoubt).join("")}${tr("境界のほかに欄を見分ける手がかりがなければ、枠線や背景の色を濃くしてください。", " If nothing but the boundary identifies the field, darken the border or the background.")}`,
        details: { ratio: Number(control.ratio.toFixed(2)), boundary: control.boundary, background: control.background, ...(certain ? {} : { doubts: control.doubts }) },
      })));
    }
    checked.push("1.4.11");
    // アイコンや図のコントラストは、画面を見て判断する必要がある。
    needsJudgment.push("1.4.11");

    for (const flash of flashes) {
      if (flash.verdict === "below") continue;
      const measured = {
        cycleMs: Math.round(flash.cycleMs),
        flashesPerSecond: flash.flashesPerSecond,
        areaPx: flash.areaPx,
        safeAreaPx: SAFE_AREA_PX,
        luminanceSwing: flash.luminanceSwing,
        saturatedRed: flash.saturatedRed,
        ...(flash.reducedBy !== undefined ? { reducedBy: flash.reducedBy } : {}),
        ...(flash.wholeViewport ? { wholeViewport: true } : {}),
        ...(flash.mixedChanges ? { mixedChanges: true } : {}),
      };
      findings.push(failOrReview({ basis: "measured", confirmed: { overThreshold: flash.verdict === "fail" } }, (proven) => ({
        sc: SC.threeFlashes,
        selector: flash.selector,
        message:
          proven
            ? tr(
                `1 秒に ${flash.flashesPerSecond} 回の明滅が、${flash.areaPx} 平方ピクセルの範囲で起きています。1 秒に 3 回を超え、面積も閾値 (${SAFE_AREA_PX} 平方ピクセル) を大きく超えています。回数を 3 回以下にするか、範囲を小さくしてください。`,
                `An area of ${flash.areaPx} square pixels flashes ${flash.flashesPerSecond} times a second. That is more than three times a second, over an area well above the threshold (${SAFE_AREA_PX} square pixels). Reduce it to three flashes or fewer, or make the area smaller.`,
              )
            : flash.verdict === "review" && flash.reducedBy !== undefined
              ? // 大きな要素は、コマを縮めて測る。細かい部分の明暗が平均されて精度が下がるので、不適合とは言い切らない。
                tr(
                  `1 秒に ${flash.flashesPerSecond} 回の明滅が、${flash.areaPx} 平方ピクセルの範囲で起きています。要素が大きいので、画面のコマを縦横とも ${flash.reducedBy} 倍に縮めて測りました。縮めると細かい部分の明暗が平均されて精度が下がるため、不適合としては報告していません。面積と明るさの差を確認してください。`,
                  `An area of ${flash.areaPx} square pixels flashes ${flash.flashesPerSecond} times a second. The element is large, so its frames were measured reduced ${flash.reducedBy} times in each direction. Reducing averages out the light and dark of small details and lowers the precision, so this is not reported as a failure. Check the area and the difference in brightness.`,
                )
              : flash.verdict === "review" && flash.mixedChanges
              ? // 刻んで撮る間に、アニメーションのほかの変化が混ざった。その回数は実際の時間での回数ではないので、数は示さず、不適合とも言い切らない。
                tr(
                  `色や透明度が ${Math.round(flash.cycleMs)} ミリ秒の周期で繰り返し変わります。測っている間に、スクリプトによる書き換えなど、アニメーションのほかの変化も起きていたため、明滅の回数を確かめられませんでした。1 秒に 3 回を超える閃光にあたらないか確認してください。`,
                  `Color or opacity changes repeatedly every ${Math.round(flash.cycleMs)} ms. Something other than the animation, such as a script, also changed the area while it was measured, so the number of flashes could not be confirmed. Check that it does not flash more than three times a second.`,
                )
              : flash.verdict === "review" && flash.wholeViewport
              ? // 影や outline、擬似要素のように要素の枠の外に描く明滅は、表示領域の全体を撮って測る。ほかの部分の変化も写りうるので、不適合とは言い切らない。
                tr(
                  `1 秒に ${flash.flashesPerSecond} 回の明滅が、${flash.areaPx} 平方ピクセルの範囲で起きています。この要素の明滅は枠の外 (影、輪郭線、擬似要素など) にも描かれるので、表示領域の全体を撮って測りました。ほかの部分の変化も写りうるため、不適合としては報告していません。明滅している範囲、面積、明るさの差を確認してください。`,
                  `An area of ${flash.areaPx} square pixels flashes ${flash.flashesPerSecond} times a second. This element's flashing is also drawn outside its box (a shadow, an outline or a pseudo-element), so the whole viewport was captured to measure it. Other changes on screen may have been captured too, so this is not reported as a failure. Check what flashes, its area and the difference in brightness.`,
                )
              : flash.verdict === "review"
              ? tr(
                  `1 秒に ${flash.flashesPerSecond} 回の明滅が、${flash.areaPx} 平方ピクセルの範囲で起きています。閾値のあたりなので、面積と明るさの差を確認してください。`,
                  `An area of ${flash.areaPx} square pixels flashes ${flash.flashesPerSecond} times a second. This is near the threshold, so check the area and the difference in brightness.`,
                )
              : tr(
                  `色や透明度が ${Math.round(flash.cycleMs)} ミリ秒の周期で繰り返し変わりますが、測れませんでした (${flash.reason})。1 秒に 3 回を超える閃光にあたらないか確認してください。`,
                  `Color or opacity changes repeatedly every ${Math.round(flash.cycleMs)} ms, but it could not be measured (${flash.reason}). Check that it does not flash more than three times a second.`,
                ),
        details: measured,
      })));
    }
    // 測る数の上限で測らなかった明滅は、閃光にあたるかが分からないので、要確認にする。
    const skippedFlashes = measuredFlashes?.skipped ?? [];
    if (skippedFlashes.length > 0) {
      notes.push(
        tr(
          `2.3.1: 測る数の上限 (${flashes.length} 個) を超えた ${skippedFlashes.length} 個の明滅は、測っていません。明滅しうる面積の広いものから測りました。測っていないものは要確認にし、2.3.1 は確かめたことにしていません。`,
          `2.3.1: ${skippedFlashes.length} flashing elements beyond the limit of ${flashes.length} measured were not measured. The ones that may flash over the largest areas were measured first. Those not measured are review items, and 2.3.1 is not counted as checked.`,
        ),
      );
    }
    if (skippedFlashes.length > MAX_REPORTED) cutNote("2.3.1", "測っていない、色や透明度の繰り返し", "repeating changes of color or opacity that were not measured");
    for (const each of skippedFlashes.slice(0, MAX_REPORTED)) {
      findings.push({
        sc: SC.threeFlashes,
        severity: "review",
        selector: each.selector,
        message: tr(
          `色や透明度が ${Math.round(each.cycleMs)} ミリ秒の周期で繰り返し変わりますが、測る数の上限を超えたので測っていません。1 秒に 3 回を超える閃光にあたらないか、面積と明るさの差を確認してください。`,
          `Color or opacity changes repeatedly every ${Math.round(each.cycleMs)} ms, but it was not measured because the limit on measured elements was reached. Check its area and brightness difference to make sure it is not a flash occurring more than three times a second.`,
        ),
        details: { cycleMs: Math.round(each.cycleMs), measured: false },
      });
    }
    const declaredUnmeasured = measuredFlashes === null || measuredFlashes.declaredFailed;
    if (declaredUnmeasured) {
      notes.push(
        tr(
          "2.3.1: 宣言されたアニメーションの明滅を測る途中で失敗したため、CSS などで宣言された明滅は測っていません。そのため、2.3.1 は確かめたことにしていません。",
          "2.3.1: Measuring declared animations failed partway, so flashing declared in CSS and the like was not measured. So 2.3.1 is not counted as checked.",
        ),
      );
    }
    if (sampledFlash && sampledFlash.verdict !== "below") {
      findings.push(failOrReview({ basis: "measured", confirmed: { overThreshold: sampledFlash.verdict === "fail" } }, (failed) => ({
        sc: SC.threeFlashes,
        selector: sampledFlash.selector ?? "html",
        message: failed
          ? tr(
              `画面に描かれたコマを調べたところ、1 秒の間に ${sampledFlash.flashesPerSecond} 回の明滅が、${sampledFlash.areaPx} 平方ピクセルの範囲で起きていました。1 秒に 3 回を超え、面積も閾値 (${SAFE_AREA_PX} 平方ピクセル) を大きく超えています。回数を 3 回以下にするか、範囲を小さくしてください。`,
              `The frames drawn on screen show an area of ${sampledFlash.areaPx} square pixels flashing ${sampledFlash.flashesPerSecond} times within one second. That is more than three times a second, over an area well above the threshold (${SAFE_AREA_PX} square pixels). Reduce it to three flashes or fewer, or make the area smaller.`,
            )
          : tr(
              `画面に描かれたコマを調べたところ、1 秒の間に ${sampledFlash.flashesPerSecond} 回の明滅が、${sampledFlash.areaPx} 平方ピクセルの範囲で起きていました。閾値のあたりなので、面積と明るさの差を確認してください。`,
              `The frames drawn on screen show an area of ${sampledFlash.areaPx} square pixels flashing ${sampledFlash.flashesPerSecond} times within one second. This is near the threshold, so check the area and the difference in brightness.`,
            ),
        details: { method: "frames", flashesPerSecond: sampledFlash.flashesPerSecond, areaPx: sampledFlash.areaPx, safeAreaPx: SAFE_AREA_PX, luminanceSwing: sampledFlash.luminanceSwing, saturatedRed: sampledFlash.saturatedRed, region: sampledFlash.region, frames: sampledFlash.frames },
      })));
    }
    if (sampledFlash === null) {
      notes.push(tr("画面に描かれたコマを受け取れなかったため、スクリプトによる明滅は測っていません。", "The frames drawn on screen could not be received, so flashing made by scripts was not measured."));
    }
    // スクリプトが画面を書き換えて起こす明滅は、描かれたコマを測らないと分からない。
    // 2.3.1 は、ウェブページにある明滅するものすべてを対象にする。スクリプトのあるページでコマを受け取れなかったときは、見ていない範囲が残るので、調べたとは言わない。
    // https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html
    const scriptsUnmeasured = report.hasScripts && sampledFlash === null;
    if (report.hasFlashingMedia) needsJudgment.push("2.3.1");
    else if (!scriptsUnmeasured && !declaredUnmeasured && skippedFlashes.length === 0) checked.push("2.3.1");

    // フォームは、iframe や frame の中、閉じた shadow root の中にもありうる。その中は調べないので、フォームの達成基準を該当しないとは言わない。
    // 開いた shadow root の中の欄は数えるが、値を変えて試さず、認知機能のテストも探さないので、確かめたとも言わない。
    const closedRoots = await hasClosedShadowRoots(page);
    const formsUnseen = report.frames > 0 || closedRoots !== false;
    if (report.frames > 0) {
      notes.push(
        tr(
          "iframe や frame の中の文書は調べていないので、その中のフォームも調べていません。そのため、3.2.2、3.3.8、3.3.9、4.1.3 は、該当しないとも、確かめたとも言っていません。",
          "Documents inside iframes and frames were not examined, so forms inside them were not looked at either. So 3.2.2, 3.3.8, 3.3.9 and 4.1.3 are neither reported as not applicable nor counted as checked.",
        ),
      );
    }
    if (closedRoots !== false) {
      notes.push(
        closedRoots
          ? tr(
              "ページには閉じた shadow root があり、その中に入力欄があるかは確かめられません。そのため、3.2.2、3.3.8、3.3.9、4.1.3 は、該当しないとも、確かめたとも言っていません。",
              "The page has closed shadow roots, and whether they hold form fields cannot be checked. So 3.2.2, 3.3.8, 3.3.9 and 4.1.3 are neither reported as not applicable nor counted as checked.",
            )
          : tr(
              "閉じた shadow root があるかを確かめられませんでした。そのため、3.2.2、3.3.8、3.3.9、4.1.3 は、該当しないとも、確かめたとも言っていません。",
              "Whether the page has closed shadow roots could not be checked. So 3.2.2, 3.3.8, 3.3.9 and 4.1.3 are neither reported as not applicable nor counted as checked.",
            ),
      );
    }
    if (report.shadowControls > 0) {
      notes.push(
        tr(
          `開いた shadow root の中にある入力欄 ${report.shadowControls} 個は、値を変えて試しておらず、その近くで認知機能のテストも探していません。そのため、3.2.2、3.3.8、3.3.9 は確かめたことにしていません。`,
          `${report.shadowControls} form fields inside open shadow roots were not tried by changing their value, and no cognitive function test was looked for near them. So 3.2.2, 3.3.8 and 3.3.9 are not counted as checked.`,
        ),
      );
    }

    if (!report.hasScriptsOrForms && report.shadowControls === 0) {
      if (!formsUnseen) inapplicable.push("4.1.3");
    } else {
      if (report.statusCandidates.length > MAX_REPORTED) cutNote("4.1.3", "ステータスメッセージの領域に見える要素", "elements that look like regions for status messages");
      for (const candidate of report.statusCandidates.slice(0, MAX_REPORTED)) {
        findings.push({
          sc: SC.statusMessages,
          severity: "review",
          selector: candidate.selector,
          message: tr('ステータスメッセージを表示する領域に見えますが、role="status" や aria-live の指定がありません。フォーカスを移さずに表示する通知であれば、指定を追加してください。', 'Looks like a region for status messages but has no role="status" or aria-live. If it shows notifications without moving focus, add one.'),
          details: { text: candidate.text },
        });
      }
      if (!formsUnseen) needsJudgment.push("4.1.3");
    }

    // --- イベントリスナーから分かること: ジェスチャ、押した時点での実行、動きによる起動 ---
    const listenerReport = await collectListeners(page, POINTER_EVENTS).catch(() => null);
    if (!listenerReport) {
      notes.push(tr("イベントリスナーを取得できなかったため、2.5.1、2.5.2、2.5.4 は検査していません。", "Event listeners could not be read, so 2.5.1, 2.5.2 and 2.5.4 were not checked."));
    } else {
      const direct = listenerReport.listeners;
      const group = (types: string[]): Map<string, string[]> => {
        const bySelector = new Map<string, string[]>();
        for (const l of direct) {
          if (types.includes(l.type)) bySelector.set(l.selector, [...new Set([...(bySelector.get(l.selector) ?? []), l.type])]);
        }
        return bySelector;
      };
      const report251 = group(["touchmove", "gesturestart", "gesturechange", "gestureend"]);
      if (report251.size > MAX_REPORTED) cutNote("2.5.1", "touchmove などのジェスチャのイベントを受け取る要素", "elements that listen for gesture events such as touchmove");
      for (const [selector, types] of [...report251].slice(0, MAX_REPORTED)) {
        findings.push({
          sc: SC.pointerGestures,
          severity: "review",
          selector,
          message: tr(`${types.join("、")} のイベントを受け取っています。スワイプやピンチのような操作を使う場合は、1 回のタップやボタンでも同じことができるか確認してください。`, `Listens for ${types.join(", ")}. If gestures such as swipe or pinch are used, check that a single tap or a button can do the same.`),
          details: { events: types },
        });
      }
      // スワイプは、touchmove を使わず、触れた位置 (touchstart) と離した位置 (touchend) の差だけでも作れる。
      // その組を受け取る要素も、ジェスチャの候補にする。Understanding 2.5.1 は、始点と終点だけで決まる操作も経路に基づく操作に含める。
      // https://www.w3.org/WAI/WCAG22/Understanding/pointer-gestures.html
      const touchEnds = group(["touchend"]);
      const swipes = [...group(["touchstart"]).keys()].filter((selector) => touchEnds.has(selector) && !report251.has(selector));
      if (swipes.length > MAX_REPORTED) cutNote("2.5.1", "touchstart と touchend を受け取る要素", "elements that listen for touchstart and touchend");
      for (const selector of swipes.slice(0, MAX_REPORTED)) {
        findings.push({
          sc: SC.pointerGestures,
          severity: "review",
          selector,
          message: tr(
            "touchstart と touchend のイベントを受け取っています。触れた位置と離した位置の差でスワイプを作っている場合は、1 回のタップやボタンでも同じことができるか確認してください。",
            "Listens for touchstart and touchend. If a swipe is made from where the touch starts and ends, check that a single tap or a button can do the same.",
          ),
          details: { events: ["touchstart", "touchend"] },
        });
      }
      // スワイプやピンチは、pointer 系のイベントでも作れる。touch-action でブラウザのスクロールや拡大を止め、
      // pointerdown と、pointermove か pointerup を受け取る要素を、ジェスチャの候補にする。
      // 近くにある前後や拡大のボタンは、代わりの手段の候補として伝える。同じ操作になるかは、押して確かめていない。
      const followsPointer = direct.some((l) => l.type === "pointermove" || l.type === "pointerup");
      const pressed = [...group(["pointerdown"]).keys()].filter((selector) => selector !== "document" && selector !== "window" && !report251.has(selector));
      if (followsPointer && pressed.length > 0) {
        const probed = await installFinder(page)
          .then(() => page.evaluate(findPointerGestures, pressed.slice(0, MAX_GESTURE_CANDIDATES)))
          .catch(() => null);
        const gestures = probed?.gestures ?? [];
        if (probed === null) {
          notes.push(tr("2.5.1: pointer のイベントでスクロールや拡大を止めている要素は、探す途中で失敗したため、探していません。", "2.5.1: Looking for elements that listen for pointer events and stop scrolling or zooming failed, so they were not looked for."));
        } else if (probed.unresolved > 0) {
          notes.push(
            tr(
              `2.5.1: pointerdown を受け取る要素のうち ${probed.unresolved} 個は、見つけ直せなかったので、スクロールや拡大を止めているかを確かめていません。`,
              `2.5.1: ${probed.unresolved} elements that listen for pointerdown could not be found again, so whether they stop scrolling or zooming was not checked.`,
            ),
          );
        }
        if (pressed.length > MAX_GESTURE_CANDIDATES) {
          notes.push(tr(`2.5.1: pointerdown を受け取る要素は、先頭の ${MAX_GESTURE_CANDIDATES} 個だけを、ジェスチャの候補として調べました。`, `2.5.1: Only the first ${MAX_GESTURE_CANDIDATES} elements that listen for pointerdown were looked at as gesture candidates.`));
        }
        if (gestures.length > MAX_REPORTED) cutNote("2.5.1", "pointer のイベントでスクロールや拡大を止めている要素", "elements that listen for pointer events and stop scrolling or zooming");
        for (const gesture of gestures.slice(0, MAX_REPORTED)) {
          findings.push({
            sc: SC.pointerGestures,
            severity: "review",
            selector: gesture.selector,
            message: tr(
              `pointer のイベントを受け取り、touch-action: ${gesture.touchAction} でブラウザのスクロールや拡大を止めています。スワイプやピンチのような操作を使う場合は、1 回のタップやボタンでも同じことができるか確認してください。${gesture.controls.length > 0 ? `近くにあるボタン: ${gesture.controls.join("、")}` : "近くに、代わりになりそうなボタンは見つかりませんでした。"}`,
              `Listens for pointer events and stops the browser's scrolling or zooming with touch-action: ${gesture.touchAction}. If gestures such as swipe or pinch are used, check that a single tap or a button can do the same. ${gesture.controls.length > 0 ? `Buttons nearby: ${gesture.controls.join(", ")}` : "No button that could serve as an alternative was found nearby."}`,
            ),
            details: { events: ["pointerdown", "pointermove"], touchAction: gesture.touchAction, controls: gesture.controls },
          });
        }
      }
      const report252 = group(["mousedown", "pointerdown", "touchstart"]);
      if (report252.size > MAX_REPORTED) cutNote("2.5.2", "押した時点のイベントを受け取る要素", "elements that listen for down events");
      for (const [selector, types] of [...report252].slice(0, MAX_REPORTED)) {
        findings.push({
          sc: SC.pointerCancellation,
          severity: "review",
          selector,
          message: tr(`${types.join("、")} のイベントを受け取っています。押した時点で機能を実行している場合は、離した時点で実行するように変えるか、取り消せるようにしてください。`, `Listens for ${types.join(", ")}. If the function runs on the down event, run it on the up event instead or make it possible to cancel.`),
          details: { events: types },
        });
      }
      // document と window の dragstart は、どの要素のドラッグかを決めない。セレクタにならないので、文書全体の要確認にまとめる。
      const draggable = new Map([...group(["dragstart"])].filter(([selector]) => selector !== "document" && selector !== "window"));
      const wholeDocument = direct.some((l) => l.type === "dragstart" && (l.selector === "document" || l.selector === "window"));
      for (const selector of report.draggable) if (!draggable.has(selector)) draggable.set(selector, ["draggable"]);
      // 報告の上限は、押したまま動かして見つけた要素と合わせて、あとで切る。
      for (const [selector, types] of draggable) dragTargets.push({ selector, events: types, moved: null });
      if (wholeDocument) dragTargets.push({ selector: "html", events: ["dragstart"], moved: null, wholeDocument: true });
      // 押したときの処理を持つ要素は、あとで実際に押したまま動かして、ポインタに付いて動くかを確かめる。
      for (const [selector, types] of group(["mousedown", "pointerdown"])) {
        if (selector !== "document" && selector !== "window" && !draggable.has(selector)) dragCandidates.set(selector, types);
      }
      draggingExamined = true;
      const report254 = group(["devicemotion", "deviceorientation"]);
      // 読み込みのときに作られたセンサーを、操作を試す前に読んでおく。操作の途中でページが別の文書へ移ると、それまでの記録は消える。
      sensorsAtLoad = await readSensors(page);
      page.on("domcontentloaded", () => documentsSinceLoad++);
      for (const [selector, types] of report254) {
        findings.push({
          sc: SC.motionActuation,
          severity: "review",
          selector,
          message: tr(`${types.join("、")} のイベントを受け取っています。端末を動かして操作する機能がある場合は、画面上の部品でも操作でき、動きによる起動を無効にできるか確認してください。`, `Listens for ${types.join(", ")}. If a function is operated by moving the device, check that on-screen controls can do the same and that motion actuation can be turned off.`),
          details: { events: types },
        });
      }
      if (listenerReport.truncated) {
        // 処理が多すぎて、上限で読むのをやめた。読まなかった処理の要素は、報告も、押したまま動かす試しもしていない。
        draggingExamined = false;
        needsJudgment.push("2.5.1", "2.5.2", "2.5.4");
        notes.push(
          tr(
            "イベントの処理が多すぎて、すべては読んでいません。読まなかった処理を持つ要素は、2.5.1、2.5.2、2.5.4 の指摘にも、押したまま動かす試しにも入っていません。そのため、2.5.1、2.5.2、2.5.4、2.5.7 は確かめたことにしていません。",
            "The page has too many event handlers for all of them to be read. Elements whose handlers were not read are neither reported for 2.5.1, 2.5.2 and 2.5.4 nor pressed and moved. So 2.5.1, 2.5.2, 2.5.4 and 2.5.7 are not counted as checked.",
          ),
        );
      } else {
        // 2.5.4 は、操作を試し終えてからセンサーの記録を読んで決める (下の readSensors)。
        sensorsDecide = true;
        if (listenerReport.delegated && !listenerReport.resolved) {
          // 全種類のイベントを 1 か所で受ける作りで、個々の要素の処理も読み取れなかった。
          needsJudgment.push("2.5.1", "2.5.2");
          notes.push(tr("フレームワークがイベントをまとめて受け取っているため、2.5.1 と 2.5.2 はリスナーの有無から判断できません。ソースコードで touchmove や pointerdown の扱いを確認してください。", "A framework receives events in one place, so 2.5.1 and 2.5.2 cannot be decided from the listeners. Check how touchmove and pointerdown are handled in the source code."));
        } else {
          checked.push("2.5.1", "2.5.2");
        }
      }
    }

    // --- ここから、ページを操作する ---
    // 開いている WebSocket は、キーやポインタの操作をサーバーへ伝えうる。GET 以外の要求と同じく、最初の操作の直前に閉じる。
    // ログイン済みの状態で操作を試す間は、通信をすべて止める。画像の読み込みや送信用の API を使っても、
    // 本人の権限で設定の切り替えなどを実行できないようにする。
    const frozen = getWebSettings().storageState !== null;
    await closeSocketsBeforeActing(page, frozen);
    if (frozen) {
      notes.push(
        tr(
          "ログイン済みの状態を読み込んでいるため、操作を試す間は通信をすべて止めました。ホバーで現れる内容のうち、通信して取得するものは検出できていません。",
          "A login state is loaded, so all requests were blocked while trying interactions. Hover content that is fetched over the network was not detected.",
        ),
      );
    }
    // パスワードの欄に、取り消せる paste イベントを送る。ページの処理が動くので、WebSocket を閉じたあとで送る。
    const pasteBlocked = await installFinder(page)
      .then(() => page.evaluate(probePaste, report.passwordFields.map((field) => field.selector)))
      .catch(() => report.passwordFields.map(() => null));
    report.passwordFields.forEach((field, index) => (field.pasteBlocked = pasteBlocked[index] ?? false));
    const pasteUntried = pasteBlocked.filter((each) => each === null).length;
    if (pasteUntried > 0) {
      notes.push(
        tr(
          `3.3.8: パスワードの欄のうち ${pasteUntried} 個は、見つけ直せなかったので、貼り付けを取り消すかを試していません。`,
          `3.3.8: ${pasteUntried} password fields could not be found again, so whether they cancel paste was not tried.`,
        ),
      );
    }

    // --- 3.3.8 / 3.3.9: 認証で、覚える・書き写す・解くことを強いていないか ---
    // パスワードの欄も CAPTCHA も、入力を受け付ける部品もなければ、認証の手順はない。
    // 部品があれば、確認コードや秘密の質問のように、パスワードを使わない認証がありうるので、該当しないとは言わない。
    if (report.passwordFields.length === 0 && report.cognitiveTests.length === 0) {
      if (report.formControls === 0 && report.customControls === 0 && report.shadowControls === 0 && !formsUnseen) inapplicable.push("3.3.8", "3.3.9");
    } else {
      for (const field of report.passwordFields) {
        if (field.pasteBlocked) {
          // 試したのは、合成した paste イベントが取り消されるかどうかだけ。取り消したあとに、前後の空白を除くなどして
          // 自分で値を入れる処理があり、そのときは貼り付けで入力できる。パスワード管理ツールで入力できても、3.3.8 を満たす。
          // どちらもできないとは確かめていないので、要確認にする。
          findings.push({
            sc: SC.accessibleAuthentication,
            severity: "review",
            selector: field.selector,
            message: tr(
              `パスワードの欄の paste イベントの処理が、ブラウザによる貼り付けを取り消しています。取り消したあとに、値を整えて自分で入れる処理もあり、そのときは貼り付けで入力できます。実際に貼り付けて値が入るか、パスワード管理ツールで入力できるかを確認してください。どちらもできなければ、覚えるか書き写すしかなくなるので、不適合です。${field.autocompleteOff ? 'この欄には autocomplete="off" も指定されています。current-password か new-password を指定してください。' : ""}`,
              `A paste handler on the password field cancels the browser's paste. Some handlers then tidy the value and insert it themselves, and then pasting still works. Check that a pasted value is entered, and that a password manager can fill the field. If neither works, users have to memorise or transcribe the password, and this fails.${field.autocompleteOff ? ' The field also has autocomplete="off"; set current-password or new-password.' : ""}`,
            ),
            details: { text: field.text, pasteIntercepted: true, ...(field.autocompleteOff ? { autocompleteOff: true } : {}) },
          });
        } else if (field.autocompleteOff) {
          findings.push({
            sc: SC.accessibleAuthentication,
            severity: "review",
            selector: field.selector,
            message: tr(
              'パスワードの欄に autocomplete="off" が指定されています。パスワード管理ツールで入力できるか確認し、current-password か new-password を指定してください。',
              'The password field has autocomplete="off". Check that a password manager can fill it, and set current-password or new-password.',
            ),
            details: { text: field.text },
          });
        }
      }
      if (report.cognitiveTests.length > MAX_REPORTED) cutNote(tr("3.3.8 と 3.3.9", "3.3.8 and 3.3.9"), "認知機能のテストに見える要素", "elements that look like cognitive function tests");
      for (const candidate of report.cognitiveTests.slice(0, MAX_REPORTED)) {
        for (const sc of [SC.accessibleAuthentication, SC.accessibleAuthenticationEnhanced]) {
          findings.push({
            sc,
            severity: "review",
            selector: candidate.selector,
            message: cognitiveTestMessage(candidate, sc.id === "3.3.9"),
            details: { text: candidate.text, kind: candidate.kind, matched: candidate.matched, authContext: candidate.authContext },
          });
        }
      }
      if (report.shadowControls === 0 && !formsUnseen) checked.push("3.3.8", "3.3.9");
    }

    // --- 2.1.4: 文字キーだけで動くショートカットがないか ---
    const keyWatch: { dom: boolean; shiftAlone?: boolean; unsure?: boolean } = { dom: true };
    const reacted = await tryOut("文字キー", "character keys", () => probeCharacterKeys(page, navigations, PROBE_KEYS, keyWatch));
    if (reacted && reacted.length > 0) {
      findings.push({
        sc: SC.characterKeyShortcuts,
        severity: "review",
        selector: "html",
        message: tr(`文字キー (${reacted.slice(0, 12).join(" ")}) を押しただけで画面が変化しました。1 文字のショートカットがある場合は、無効にするか、修飾キーつきに変える手段が必要です。`, `Pressing a character key alone (${reacted.slice(0, 12).join(" ")}) changed the page. If there are single-character shortcuts, a way to turn them off or remap them to include a modifier key is required.`),
        details: { keys: reacted },
      });
    }
    if (reacted && keyWatch.shiftAlone) {
      // 大文字のショートカットは試していない。
      needsJudgment.push("2.1.4");
      notes.push(
        tr(
          "2.1.4: Shift キーだけを押しても画面が変わったので、Shift と英字 (大文字) のショートカットは試していません。そのため、2.1.4 は確かめたことにしていません。",
          "2.1.4: Pressing Shift alone changed the page, so shortcuts on Shift with a letter (upper case) were not tried. So 2.1.4 is not counted as checked.",
        ),
      );
    } else if (reacted && keyWatch.dom && keyWatch.unsure) {
      needsJudgment.push("2.1.4");
      notes.push(
        tr(
          "2.1.4: 文字キーを押している間に、ページが書き換わりましたが、同じキーをもう一度押しても起きませんでした。タイマーなどによる変化とみなして、報告していません。1 回だけ動くショートカットを見落としているかもしれないので、2.1.4 は確かめたことにしていません。",
          "2.1.4: The page was rewritten while character keys were being pressed, but pressing the same key again did not do it. It is taken as a change made by a timer or similar and is not reported. A shortcut that works only once may have been missed, so 2.1.4 is not counted as checked.",
        ),
      );
    } else if (reacted && keyWatch.dom) checked.push("2.1.4");
    else if (reacted) {
      // DOM の変化を見張れなかったので、URL、スクロール、フォーカス、移動しか比べていない。内容を開くだけのショートカットは見えない。
      needsJudgment.push("2.1.4");
      notes.push(
        tr(
          "2.1.4: ページがひとりでに書き換わり続けているので、文字キーを押したあとの DOM の変化は見ていません。URL、スクロール、フォーカス、移動だけを比べたので、内容を開くだけのショートカットは見つけられません。そのため、2.1.4 は確かめたことにしていません。",
          "2.1.4: The page keeps rewriting itself, so changes to the DOM after each character key were not watched. Only the URL, scrolling, focus and navigation were compared, so a shortcut that only shows content cannot be found. So 2.1.4 is not counted as checked.",
        ),
      );
    }
    // 試すのは、英字、数字、? と / だけ。ショートカットはスクリプトが作るので、スクリプトのないページには補足を付けない。
    if (report.hasScripts) gaps.push(...unexamined("extra-reviews", ["2.1.4"], "記号のキーだけで動くショートカットは、試していません。", "Shortcuts on symbol keys alone were not tried."));
    // 操作で始まる動きは CSS だけでも作れるので、ページの作りでは絞らない。
    gaps.push(...unexamined("interaction-motion", ["2.3.3"], "操作で始まる動きは、調べていません。", "Motion started by interaction was not looked at."));

    // --- 1.4.13: ホバーで現れる内容が、消せて、ポインタを載せられるか ---
    const hover = await tryOut("ホバー", "hover", () => probeHover(page));
    if (hover) {
      findings.push(...hover.findings);
      // 上限で試さなかった内容や部品、shadow root の中で試さなかった部品が残るときは、確かめたことにしない。
      if (hover.skipped === 0 && hover.notRestored === 0 && hover.vanished === 0 && !hover.truncated && hover.inShadowRoots === 0) checked.push("1.4.13");
      if (hover.vanished > 0) {
        notes.push(
          tr(
            `ホバーで現れる内容のうち ${hover.vanished} 個は、一度現れたあと消え、ポインタを載せ直しても現れませんでした。1 回限りの通知かもしれませんが、ポインタを載せても消えないことと、消せることは確かめていません。そのため、1.4.13 は確かめたことにしていません。`,
            `${hover.vanished} pieces of content shown on hover appeared once, then disappeared and did not appear again when the pointer was put back. They may be one-time notifications, but whether they stay while the pointer is over them and whether they can be dismissed was not checked. So 1.4.13 is not counted as checked.`,
          ),
        );
      }
      if (hover.notRestored > 0) {
        notes.push(
          tr(
            `ホバーで現れる内容のうち ${hover.notRestored} 個は、キーボードのフォーカスで現れるかを試したあと、ポインタを載せ直しても現れませんでした。これらは、ポインタを載せても消えないか、消せるかを試していません。そのため、1.4.13 は確かめたことにしていません。`,
            `${hover.notRestored} pieces of content shown on hover did not appear again when the pointer was put back after trying keyboard focus. Whether they stay while the pointer is over them and whether they can be dismissed was not tried. So 1.4.13 is not counted as checked.`,
          ),
        );
      }
      if (hover.skipped > 0) {
        notes.push(
          tr(
            `ホバーで現れる内容が ${hover.found} 個見つかり、先頭の ${MAX_HOVER_CONTENTS} 個だけを試しました。残りの ${hover.skipped} 個は、ポインタを載せても消えないか、消せるか、キーボードのフォーカスでも現れるかを試していません。そのため、1.4.13 は確かめたことにしていません。`,
            `${hover.found} pieces of content shown on hover were found, and only the first ${MAX_HOVER_CONTENTS} were tried. For the other ${hover.skipped}, whether they stay while the pointer is over them, whether they can be dismissed, and whether they also appear on keyboard focus were not tried. So 1.4.13 is not counted as checked.`,
          ),
        );
      }
    }
    if (hover?.truncated) {
      notes.push(
        tr(
          `ホバーを試したのは先頭の ${MAX_HOVER_TARGETS} 個の要素だけです。残りの要素で現れる内容は試していないので、1.4.13 は確かめたことにしていません。`,
          `Hover was tried on the first ${MAX_HOVER_TARGETS} elements only. Content shown by the other elements was not tried, so 1.4.13 is not counted as checked.`,
        ),
      );
    }
    if (hover && hover.inShadowRoots > 0) {
      notes.push(
        tr(
          `開いた shadow root の中の部品 ${hover.inShadowRoots} 個には、ホバーを試していません。そのため、1.4.13 は確かめたことにしていません。`,
          `Hover was not tried on ${hover.inShadowRoots} controls inside open shadow roots. So 1.4.13 is not counted as checked.`,
        ),
      );
    }

    // --- 3.2.2: 入力欄の値を変えただけで、画面が移動しないか ---
    if (report.formControls === 0) {
      // role で作った部品は値を変えて試していないので、該当しないとは言わず、確かめていないままにする。
      if (report.customControls === 0 && report.shadowControls === 0 && !formsUnseen) inapplicable.push("3.2.2");
    } else {
      const probed = await tryOut("入力欄", "form fields", () => probeInputs(page, hold, () => popups, closedRoots !== false));
      if (probed) {
        findings.push(...probed.findings);
        notes.push(...probed.notes);
        // 途中で打ち切ったときは、試していない欄が残るので、確かめたことにしない。
        if (probed.complete && report.shadowControls === 0 && !formsUnseen) checked.push("3.2.2");
      }
    }

    // --- 2.5.7: 押したまま動かすと、ポインタに付いて動く要素がないか ---
    // ページの状態を変えるので、ほかの検査が済んでから試す。
    if (dragCandidates.size > 0 && !gone) {
      try {
        const probed = await probeDragging(page, dragCandidates);
        dragTargets.push(...probed.found);
        // 上限で試さなかった候補や、押せなかった候補が残るときは、ドラッグで操作する要素を見落としうるので、確かめたことにしない。
        if (probed.truncated || probed.unexamined > 0) draggingExamined = false;
        if (probed.truncated) {
          notes.push(
            tr(
              `押したまま動かして試したのは、先頭の ${MAX_DRAG_TARGETS} 個の要素だけです。残りは試していないので、2.5.7 は確かめたことにしていません。`,
              `Pressing and moving was tried on the first ${MAX_DRAG_TARGETS} elements only. The rest were not tried, so 2.5.7 is not counted as checked.`,
            ),
          );
        }
        if (probed.controls > 0) {
          notes.push(
            tr(
              `押したときの処理を持つボタンやリンクなど ${probed.controls} 個は、押すと機能を実行するおそれがあるので、押したまま動かす操作を試していません。カーソルの形か touch-action の指定がドラッグを示すものは試しています。`,
              `${probed.controls} buttons, links or similar controls that listen for the down event were not pressed and moved, because pressing them may run their function. Those whose cursor or touch-action points to dragging were tried.`,
            ),
          );
        }
        if (probed.unexamined > 0) {
          notes.push(
            tr(
              `押したときの処理を持つ要素のうち ${probed.unexamined} 個は、別の要素に隠れているなどで押せなかったので、ドラッグで操作するかを確かめていません。そのため、2.5.7 は確かめたことにしていません。`,
              `${probed.unexamined} elements that listen for the down event could not be pressed, for example because another element covers them, so whether they are operated by dragging was not checked. So 2.5.7 is not counted as checked.`,
            ),
          );
        }
      } catch {
        // 途中で止まったので、2.5.7 を確かめたことにしない。
        draggingExamined = false;
        notes.push(tr("押したまま動かす操作を試せなかったため、ポインタのイベントで作ったドラッグ操作は探していません。", "Pressing and moving could not be tried, so dragging built on pointer events was not looked for."));
      }
    }
    const dragging = await tryOut("押したまま動かす操作", "pressing and moving", () => draggingFindings(page, dragTargets.slice(0, MAX_REPORTED)));
    if (dragging) findings.push(...dragging);
    if (dragging && dragTargets.length > MAX_REPORTED) cutNote("2.5.7", "ドラッグで操作する要素", "elements operated by dragging");
    if (draggingExamined && dragging) checked.push("2.5.7");

    // Generic Sensor API のセンサーは、イベントの処理ではないので、リスナーを読んでも見つからない。ページを開く前に入れた仕掛けが、作られたセンサーを記録している。
    // キーやポインタの操作で作られるセンサーもあるので、操作を試し終えてから読む。iframe の中で作られることもあるので、すべてのフレームで読む。
    // 読めないフレームが 1 つでもあれば、そこでセンサーが作られたかは分からない。途中で文書が替わったときも、消えた記録の分は分からない。
    const sensorsAfter = await readSensors(page);
    const sensors = sensorsAtLoad === null || sensorsAfter === null || documentsSinceLoad > 0 ? null : [...new Set([...sensorsAtLoad, ...sensorsAfter])];
    const sensorsSeen = [...new Set([...(sensorsAtLoad ?? []), ...(sensorsAfter ?? [])])];
    if (sensorsSeen.length > 0) {
      findings.push({
        sc: SC.motionActuation,
        severity: "review",
        selector: "html",
        message: tr(
          `ページが ${sensorsSeen.join("、")} のセンサーを使っています。端末を動かして操作する機能がある場合は、画面上の部品でも操作でき、動きによる起動を無効にできるか確認してください。`,
          `The page uses the ${sensorsSeen.join(", ")} sensor. If a function is operated by moving the device, check that on-screen controls can do the same and that motion actuation can be turned off.`,
        ),
        details: { sensors: sensorsSeen },
      });
    }
    if (sensorsDecide) {
      if (sensors === null) {
        needsJudgment.push("2.5.4");
        notes.push(
          tr(
            "2.5.4: Generic Sensor API (Accelerometer など) を使うかを、すべてのフレームでは記録できなかったか、検査の途中でページが別の文書へ移って記録が消えたので、2.5.4 は確かめたことにしていません。",
            "2.5.4: Whether the page uses the Generic Sensor API (Accelerometer and the like) could not be recorded in every frame, or the record was lost when the page moved to another document during the check, so 2.5.4 is not counted as checked.",
          ),
        );
      } else checked.push("2.5.4");
    }

    const result: CheckResult = {
      check: "interaction",
      url: options.url,
      viewport,
      summary: summarize(findings),
      findings,
      checked,
      inapplicable,
      needsJudgment,
      ...(gaps.length > 0 ? { unexamined: gaps } : {}),
      data: { hoverContentFound: hover?.found ?? 0, formControls: report.formControls, liveRegions: report.liveRegions },
      ...(notes.length > 0 ? { notes } : {}),
    };
    // 開き直せなかったときは、移った先の文書が残っている。そのことは補足に書いたので、ここまでの結果を返す。
    return gone ? acceptMove(result) : result;
  });
  if (!isExperimental("interaction-motion") || options.interactionMotion === false) return result;

  // --- 2.3.3: 操作で始まる動きが、動きを減らす設定で止まるか ---
  // 設定を変えてページを開き直すので、上の検査とは別に行う。
  const { interactionMotion: _unused, ...pageOptions } = options;
  const motions = await findInteractionMotion({ ...pageOptions, viewport }).catch(() => null);
  if (motions === null) {
    const note = tr("操作で始まる動きを調べる途中で失敗したため、2.3.3 は検査していません。", "Looking for motion started by interaction failed partway, so 2.3.3 was not checked.");
    return { ...result, notes: [...(result.notes ?? []), note] };
  }
  // 見つけられるのは宣言された動きだけなので、何も見つからなくても、調べたとは言わない。
  const findings = [...result.findings, ...motions.slice(0, MAX_REPORTED).map(motionFinding)];
  const cut =
    motions.length > MAX_REPORTED
      ? [tr(`2.3.3: 動きを減らす設定でも止まらなかった動きが ${MAX_REPORTED} 件を超えたので、先頭の ${MAX_REPORTED} 件だけを報告しています。`, `2.3.3: More than ${MAX_REPORTED} motions that did not stop with the reduced motion preference were found, so only the first ${MAX_REPORTED} are reported.`)]
      : [];
  return { ...result, findings, summary: summarize(findings), ...(cut.length > 0 ? { notes: [...(result.notes ?? []), ...cut] } : {}) };
}

/**
 * 認知機能のテストの候補に付けるメッセージ。
 * 候補は不適合にしない。達成基準は、別の認証の手段か、入力を助ける仕組みがあれば満たせる。
 * 物体の認識と、本人が登録した非テキストコンテンツの例外は 3.3.8 だけにあり、3.3.9 にはない。
 * https://www.w3.org/WAI/WCAG22/Understanding/accessible-authentication-minimum.html
 * https://www.w3.org/WAI/WCAG22/Understanding/accessible-authentication-enhanced.html
 */
function cognitiveTestMessage(candidate: CognitiveTest, enhanced: boolean): string {
  const clueJa = candidate.matched === "" ? "" : `手がかりは「${candidate.matched}」です。`;
  const clueEn = candidate.matched === "" ? "" : ` The clue is "${candidate.matched}".`;
  const scopeJa = candidate.authContext ? "" : "認証の手順でなければ、この達成基準の対象ではありません。";
  const scopeEn = candidate.authContext ? "" : " If this is not a step of authentication, the criterion does not apply.";
  if (candidate.kind === "arithmetic") {
    return tr(
      `計算の問いに見える入力欄があります。${clueJa}計算は認知機能のテストです。認証の手順の一部なら、計算に頼らない認証の手段があるか確認してください。${scopeJa}`,
      `This field looks like an arithmetic question.${clueEn} A calculation is a cognitive function test. If it is a step of authentication, check that there is a way to authenticate that does not depend on it.${scopeEn}`,
    );
  }
  if (candidate.kind === "partial-secret") {
    // F109: パスワードやコードを、作ったときと違う形で入れさせると、別の手段がないかぎり不適合になる。
    // https://www.w3.org/WAI/WCAG22/Techniques/failures/F109
    return tr(
      `パスワードなどの一部の文字だけを入力させているように見えます。${clueJa}この形では、パスワード管理ツールや貼り付けを使えません。これに頼らない認証の手段がなければ不適合です (F109)。別の手段があるか確認してください。${scopeJa}`,
      `This looks like a request for selected characters of a password or code.${clueEn} A password manager or paste cannot fill it in this form. It is a failure unless there is another way to authenticate (F109). Check whether there is one.${scopeEn}`,
    );
  }
  const exceptionJa = enhanced
    ? "3.3.9 には、物体の認識と、本人が登録した画像の例外がありません。"
    : "物体を見分けるだけのテストと、本人が登録した画像を選ぶテストは、3.3.8 の例外です。";
  const exceptionEn = enhanced
    ? " 3.3.9 has no exception for object recognition or for images the user provided."
    : " A test that only asks users to recognise objects, or to pick an image they provided, is an exception in 3.3.8.";
  if (candidate.kind === "image-beside-field") {
    return tr(
      `パスワードなどの欄があるフォームで、入力欄の隣に、説明のない画像があります。画像の文字を書き写させる入力欄かもしれません。そうであれば、それに頼らない認証の手段があるか確認してください。${exceptionJa}`,
      `In a form that has a password or one-time-code field, there is an image with no description next to this field. The field may ask users to transcribe characters from the image. If so, check that there is a way to authenticate that does not depend on it.${exceptionEn}`,
    );
  }
  return tr(
    `CAPTCHA のような、認知機能のテストに見える要素があります。${clueJa}文字の読み取りやパズルを課す場合は、それに頼らない認証の手段があるか確認してください。${exceptionJa}${scopeJa}`,
    `This looks like a cognitive function test, such as a CAPTCHA.${clueEn} If it asks users to read characters or solve a puzzle, check that there is a way to authenticate that does not depend on it.${exceptionEn}${scopeEn}`,
  );
}

/** 動きを減らす設定でも止まらなかった動きを、要確認として伝える。欠かせない動きかどうかは、機械的には決められない。 */
function motionFinding(motion: InteractionMotion): Finding {
  const properties = motion.properties.join(", ");
  const length = motion.durationMs === null ? tr("スクロールに連動", "tied to scrolling") : tr(`${motion.durationMs} ミリ秒`, `${motion.durationMs} ms`);
  const advice = tr(
    "機能や情報に欠かせない動きでなければ、この設定のときは動かさないでください。ページに動きを止める設定がある場合は、その設定で止まるか確認してください。",
    "Unless the motion is essential to the functionality or the information, do not animate when this preference is set. If the page has its own setting that turns motion off, check that it stops this one.",
  );
  return {
    sc: SC.animationFromInteractions,
    severity: "review",
    selector: motion.selector,
    message:
      motion.trigger === "scroll"
        ? tr(
            `スクロールすると、この要素が動きます (${properties}、${length})。動きを減らす設定 (prefers-reduced-motion: reduce) でも、同じように動きました。${advice}`,
            `Scrolling animates this element (${properties}, ${length}). It moved the same way with the reduced motion preference (prefers-reduced-motion: reduce). ${advice}`,
          )
        : tr(
            `${motion.hovered ?? motion.selector} にポインタを載せると、この要素が動きます (${properties}、${length})。動きを減らす設定 (prefers-reduced-motion: reduce) でも、同じように動きました。${advice}`,
            `Hovering over ${motion.hovered ?? motion.selector} animates this element (${properties}, ${length}). It moved the same way with the reduced motion preference (prefers-reduced-motion: reduce). ${advice}`,
          ),
    details: { trigger: motion.trigger, ...(motion.hovered ? { hovered: motion.hovered } : {}), kind: motion.kind, properties: motion.properties, durationMs: motion.durationMs, durationWithoutPreferenceMs: motion.durationWithoutPreferenceMs },
  };
}

/** WebSocket を閉じてから、ページがそれに応じて書き換わるのを待つ時間 */
const SOCKET_CLOSE_SETTLE_MS = 500;

/**
 * ページを操作する直前に、WebSocket を閉じる。freeze が true なら、通信をすべて止める。
 * 閉じたことに応じた表示 (「再接続しています」など) が、次の操作への反応と取り違えられないよう、少し待つ。
 */
export async function closeSocketsBeforeActing(page: Page, freeze: boolean): Promise<void> {
  if (freeze) await freezeNetwork(page);
  else await closeWebSockets(page);
  await page.waitForTimeout(SOCKET_CLOSE_SETTLE_MS);
}

/**
 * ページに、作成者が作った閉じた shadow root があるかを返す。確かめられなかったときは null を返す。
 * 閉じた shadow root は、ページの中からは見えないので、Chromium のデバッグ用プロトコルで、shadow root を含めた文書の木を読む。
 * ブラウザが作る shadow root (video の操作部品など) は数えない。
 */
async function hasClosedShadowRoots(page: Page): Promise<boolean | null> {
  type DomNode = { children?: DomNode[]; shadowRoots?: (DomNode & { shadowRootType?: string })[] };
  const cdp = await page.context().newCDPSession(page).catch(() => null);
  if (!cdp) return null;
  try {
    const { root } = (await cdp.send("DOM.getDocument", { depth: -1, pierce: true })) as { root: DomNode };
    const closedIn = (node: DomNode): boolean =>
      (node.shadowRoots ?? []).some((shadow) => shadow.shadowRootType === "closed" || (shadow.shadowRootType !== "user-agent" && closedIn(shadow))) || (node.children ?? []).some(closedIn);
    return closedIn(root);
  } catch {
    return null;
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}

declare global {
  interface Window {
    /** installFinder が置く。セレクタを、開いた shadow root もたどって要素に戻す。 */
    __kikoriFind?: (selector: string) => Element | null;
  }
}

/**
 * ページに、セレクタを要素に戻す関数 (window.__kikoriFind) を置く。セレクタを要素に戻す処理を呼ぶ前に、そのたびに呼ぶ。
 * ページを開き直すと消えるため。
 * selector() は、shadow root の中の要素を、ホストを指すセレクタから順に、木ごとのセレクタを " >> " でつないで表す。
 * " >> " は CSS のセレクタとしては正しくないので、document.querySelector では解決できない。そこで、木ごとに、
 * その木の中で selector() が同じ文字列になる要素を探す。閉じた shadow root の中や、消えた要素は null になる。
 */
async function installFinder(page: Page): Promise<void> {
  await page.evaluate(() => {
    if (window.__kikoriFind) return;
    window.__kikoriFind = (selector: string): Element | null => {
      const parts = selector.split(" >> ");
      try {
        if (parts.length === 1) return document.querySelector(selector);
        let found: Element | null = null;
        for (let i = 0; i < parts.length; i++) {
          const scope: Document | ShadowRoot | null = found ? found.shadowRoot : document;
          if (!scope) return null;
          const want = parts.slice(0, i + 1).join(" >> ");
          found = Array.from(scope.querySelectorAll(parts[i]!)).find((m) => window.__kikori.selector(m) === want) ?? null;
          if (!found) return null;
        }
        return found;
      } catch {
        return null;
      }
    };
  });
}

/**
 * ブラウザ側で実行する。パスワードの欄に取り消せる paste イベントを送り、取り消されたかを欄ごとに返す。値は変わらない。
 * 取り消しても、処理が自分で値を入れることがあるので、貼り付けができないとまでは言えない。
 * 欄を見つけられなかったときは null を返す。installFinder を先に呼んでおく。
 */
function probePaste(selectors: string[]): (boolean | null)[] {
  return selectors.map((selector) => {
    const el = window.__kikoriFind!(selector);
    if (!el) return null;
    return !el.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true }));
  });
}

/** 文字キーを押している間の、文書の書き換えの記録。keys は、書き換えた処理が受けたキー。unknown は、原因の分からない書き換えの数。 */
interface KeyWatch {
  keys: string[];
  unknown: number;
  observer: MutationObserver | null;
}

declare global {
  interface Window {
    __kikoriKeys?: KeyWatch;
  }
}

/** キーを押した処理が受けるイベント */
const KEY_EVENTS = new Set(["keydown", "keypress", "keyup", "input"]);

/**
 * 文字キーを 1 つずつ押し、画面が変化したキーを返す。
 * watch を渡すと、DOM の変化を見張れたかを watch.dom に書く。ページがひとりでに書き換わり続けるときは見張らないので false になり、
 * そのときは、内容を開くだけのショートカットは見えない。キーのせいか分からない書き換えが重なったときは、watch.unsure を true にする。
 */
export async function probeCharacterKeys(page: Page, navigations: NavigationAttempt[], keys: readonly string[] = PROBE_KEYS, watch?: { dom: boolean; shiftAlone?: boolean; unsure?: boolean }): Promise<string[]> {
  // キーの処理の中で始まった移動だけを、キーへの反応に数える。タイマーで始まった移動が、押した直後にたまたま重なることがあるため。
  // 要求の段階で止めた移動は、何の処理が始めたのかが分からないので、これまでどおり数える。
  const byKey = (each: NavigationAttempt): boolean => each.held === "request" || (each.trigger !== null && KEY_EVENTS.has(each.trigger));
  // タイマーなどで勝手に書き換わるページでは、DOM の変化をキーの影響と区別できない。
  const idle = await page.evaluate(async () => {
    (document.activeElement as HTMLElement | null)?.blur();
    let count = 0;
    const observer = new MutationObserver((records) => (count += records.length));
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    await new Promise((resolve) => setTimeout(resolve, 300));
    observer.disconnect();
    return count;
  });
  await page.evaluate((watchDom) => {
    const state: KeyWatch = { keys: [], unknown: 0, observer: null };
    if (watchDom) {
      state.observer = new MutationObserver((records) => {
        // 書き換えの記録は、キーの処理のすぐあとに届く。どのキーの処理が書き換えたかを、ここで読む。
        const from = window.__kikoriCauses?.current() ?? null;
        if (from === null) state.unknown += records.length;
        else if (from.key !== null) state.keys.push(from.key);
      });
      state.observer.observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
    }
    window.__kikoriKeys = state;
  }, idle === 0);
  if (watch) watch.dom = idle === 0;

  const snapshot = (): Promise<string> =>
    page.evaluate(() => {
      const active = document.activeElement;
      return [location.href, window.scrollX, window.scrollY, active ? window.__kikori.selector(active) : ""].join("|");
    });

  const reacted: string[] = [];
  // 試したキーと、報告に使う名前。Shift と英字のキーは、打たれる大文字で報告する。
  const label = (key: string): string => key.replace(/^Shift\+Key/, "");
  const started = navigations.length;
  try {
    let before = await snapshot();
    let from = navigations.length;
    /** 書き換えたキーと、原因の分からない書き換えの数を取り出す。 */
    const rewrites = (): Promise<{ keys: string[]; unknown: number }> =>
      page.evaluate(() => {
        const state = window.__kikoriKeys!;
        const taken = { keys: state.keys.splice(0), unknown: state.unknown };
        state.unknown = 0;
        return taken;
      });
    /** 書き換えを起こしたと分かったキー。処理がタイマーで遅らせた書き換えは、次のキーを押したあとで分かる。 */
    const wrote = new Set<string>();
    const read = async (): Promise<number> => {
      const { keys: named, unknown } = await rewrites();
      for (const key of named) wrote.add(key);
      return unknown;
    };
    /**
     * キーを押し、画面が変わったか、このキーを受けた処理が移動を始めたかを返す。前に押したキーの処理が遅らせた移動は、このキーに数えない。
     * 原因の分からない書き換えは、もう一度押して、また起きたときだけ数える。読み込みを待って書き換える処理と、たまたま重なったタイマーを見分けるため。
     */
    const changes = async (key: string, name: string): Promise<boolean> => {
      from = navigations.length;
      await page.keyboard.press(key);
      await page.waitForTimeout(25);
      let unknown = await read();
      if (wrote.has(name) || (await snapshot()) !== before || navigations.slice(from).some((each) => byKey(each) && (each.key === null || each.key === name))) return true;
      if (unknown === 0) return false;
      await page.waitForTimeout(100);
      await read();
      await page.keyboard.press(key);
      await page.waitForTimeout(25);
      unknown = await read();
      if (unknown > 0) return true;
      if (watch) watch.unsure = true;
      return false;
    };
    const settle = async (): Promise<void> => {
      // 開いたダイアログなどを閉じ、次のキーを同じ条件で試す。
      await page.keyboard.press("Escape");
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.waitForTimeout(25);
      await read();
      before = await snapshot();
    };
    /** Shift だけを押して確かめたか */
    let shiftTried = false;
    for (const key of keys) {
      if (key.startsWith("Shift+") && !shiftTried) {
        // Shift+英字は、先に Shift だけの keydown を送る。Shift だけに反応するページ (キーの案内を出すなど) では、
        // どの大文字でも画面が変わり、26 個のショートカットに見えてしまう。先に Shift だけを押し、反応するなら大文字は試さない。
        shiftTried = true;
        if (await changes("Shift", "Shift")) {
          if (watch) watch.shiftAlone = true;
          await settle();
        }
      }
      if (key.startsWith("Shift+") && watch?.shiftAlone) continue;
      if (await changes(key, label(key))) {
        reacted.push(label(key));
        await settle();
      }
    }
    // 処理がタイマーで遅らせた移動は、次のキーを押したあとで始まる。最後のキーのあとも待ち、移動を始めたキーを、押したキーの名前で数える。
    await waitForDelayedWork(page);
    await read();
    const names = keys.map(label);
    for (const key of wrote) if (names.includes(key) && !reacted.includes(key)) reacted.push(key);
    for (const each of navigations.slice(started)) {
      if (byKey(each) && each.key !== null && names.includes(each.key) && !reacted.includes(each.key)) reacted.push(each.key);
    }
    reacted.sort((a, b) => names.indexOf(a) - names.indexOf(b));
  } finally {
    // 試し終えたら、DOM の変化を数える仕掛けを外す。残すと、このあとの検査の間も、ページの変化を数え続ける。
    // ページが移ったあとは、外す相手がないので、失敗しても構わない。
    await page
      .evaluate(() => {
        window.__kikoriKeys?.observer?.disconnect();
        delete window.__kikoriKeys;
      })
      .catch(() => undefined);
  }
  return reacted;
}

/**
 * ブラウザ側で実行する。pointerdown を受け取る要素のうち、touch-action でスクロールや拡大を止めているものと、近くのボタンの名前を返す。
 * 近くとは、要素を含むいちばん内側の区画 (section、article、li など)。区画がなければ、親の親の範囲。ボタンや入力欄そのものは、押して実行する部品なので除く。
 */
function findPointerGestures(selectors: string[]): { gestures: { selector: string; touchAction: string; controls: string[] }[]; unresolved: number } {
  const kikori = window.__kikori;
  const result: { selector: string; touchAction: string; controls: string[] }[] = [];
  /** 見つけ直せなかった要素の数。ジェスチャの候補かどうかを確かめていない。 */
  let unresolved = 0;
  for (const selector of selectors) {
    const el = window.__kikoriFind!(selector);
    if (!el) {
      unresolved++;
      continue;
    }
    if (!kikori.isVisible(el) || el.matches("button, input, select, textarea, a[href], [role='button'], [role='slider']")) continue;
    const touchAction = getComputedStyle(el).touchAction;
    if (!/^(none|pan-x|pan-y|pinch-zoom)$/.test(touchAction)) continue;
    // 近くの範囲は、要素を含むいちばん内側の区画。区画がなければ、親の親までにする。ページ全体のボタンを拾わないため。
    const parent = kikori.flatParent(el);
    const scope = (parent && kikori.flatClosest(parent, "section, article, figure, aside, li, form, [role='region'], [role='group']")) ?? (parent && kikori.flatParent(parent)) ?? parent ?? el;
    const controls = [
      ...new Set(
        kikori
          .flatQuery(scope, "button, [role='button']")
          .filter((b) => kikori.isVisible(b))
          .map((b) => kikori.nameOf(b))
          .filter((name) => name.length > 0),
      ),
    ].slice(0, 6);
    result.push({ selector, touchAction, controls });
  }
  return { gestures: result, unresolved };
}

/** ホバーで現れたのかを確かめるときに、見え方を確かめる間隔 (ミリ秒) */
const HOVER_POLL_MS = 50;
/** ポインタを外してから、内容が消えるのを待つ時間。消えるまでに少し間を置くツールチップがある。 */
const HOVER_LEAVE_MS = 1000;
/** ポインタを外したまま、内容が現れないことを見張る時間 */
const HOVER_AWAY_MS = 500;
/** ポインタを載せ直してから、内容が現れるのを待つ時間 */
const HOVER_SHOW_MS = 500;
/** 指摘にする前に、ポインタを外したまま、内容がひとりでに現れるかを見る時間 */
const HOVER_ALONE_MS = 1800;
/** ホバーで現れた内容を、ポインタを載せたまま見張る時間 */
const HOVER_PERSIST_MS = 3000;
const HOVER_PERSIST_STEP_MS = 500;

/**
 * ポインタを載せたまま待ち、内容が消えたら、消えるまでの時間を返す。最後まで見えていれば null を返す。
 * 消えたかどうかは、約 0.5 秒ごとに確かめる。消えた時点で待つのをやめる。
 */
async function waitWhileVisible(page: Page, selector: string, stillVisible: (selector: string) => Promise<boolean>): Promise<number | null> {
  for (let waited = HOVER_PERSIST_STEP_MS; waited <= HOVER_PERSIST_MS; waited += HOVER_PERSIST_STEP_MS) {
    await page.waitForTimeout(HOVER_PERSIST_STEP_MS);
    if (!(await stillVisible(selector))) return waited;
  }
  return null;
}

/**
 * ホバーで現れた内容が、きっかけの部品にキーボードでフォーカスしたときにも現れるかを確かめる。
 * 内容の中に、見えているリンクやボタンがないときは、確かめずに null を返す。
 * 押すと開く部品 (aria-expanded や aria-haspopup を持つもの、リンクでないボタン) も確かめない。キーで開けるかどうかは、フォーカスだけでは分からない。
 */
async function reachedByFocus(page: Page, index: number, contentSelector: string): Promise<{ shown: boolean; controls: number; examples: string[] } | null> {
  const CONTROLS = "a[href], button, input:not([type='hidden']), select, textarea, [role='link'], [role='button'], [role='menuitem'], [tabindex]:not([tabindex='-1'])";
  const inside = await page.evaluate(
    ([i, selector, controls]) => {
      const store = (window as unknown as { __kikoriHover: { targets: Element[] } }).__kikoriHover;
      const trigger = store.targets[i];
      const content = window.__kikoriFind!(selector);
      if (!trigger || !content) return null;
      if (trigger.hasAttribute("aria-expanded") || trigger.hasAttribute("aria-haspopup") || !trigger.matches("a[href], [tabindex]")) return null;
      const found = [...content.querySelectorAll(controls)].filter((el) => !trigger.contains(el) && window.__kikori.isVisible(el));
      if (found.length === 0) return null;
      return { controls: found.length, examples: found.slice(0, 4).map((el) => window.__kikori.describe(el).text || window.__kikori.selector(el)) };
    },
    [index, contentSelector, CONTROLS] as const,
  );
  if (!inside) return null;

  // ポインタを外して内容が消えるのを確かめてから、フォーカスだけを当てる。
  await page.mouse.move(0, 0);
  await page.waitForTimeout(150);
  const visible = (): Promise<boolean> =>
    page.evaluate((selector) => {
      const el = window.__kikoriFind!(selector);
      return el !== null && window.__kikori.isVisible(el);
    }, contentSelector);
  // ポインタを外しても残る内容は、ホバーだけで出ているのではない。
  if (await visible()) return null;
  await page.evaluate((i) => {
    const store = (window as unknown as { __kikoriHover: { targets: Element[] } }).__kikoriHover;
    (store.targets[i] as HTMLElement | undefined)?.focus({ preventScroll: true });
  }, index);
  await page.waitForTimeout(200);
  let shown = await visible();
  // 少し待ってから現れる作りもある。ホバーで現れるのを待つのと同じ長さまで待つ。
  for (let waited = 200; !shown && waited < HOVER_SHOW_MS; waited += 50) {
    await page.waitForTimeout(50);
    shown = await visible();
  }
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.waitForTimeout(60);
  return { shown, ...inside };
}

async function probeHover(page: Page): Promise<{ findings: Finding[]; found: number; skipped: number; notRestored: number; vanished: number; truncated: boolean; inShadowRoots: number }> {
  const findings: Finding[] = [];
  // 現れた内容は、セレクタで見つけ直す。shadow root の中の内容も見つけられるよう、先に置く。
  await installFinder(page);
  const total = await page.evaluate((max) => {
    const kikori = window.__kikori;
    const PRIORITY = "[aria-describedby], [aria-haspopup], [data-tooltip], [data-tip], [data-bs-toggle], [data-tippy-content]";
    const OTHERS = "a[href], button, [role='button'], [role='menuitem'], summary, [tabindex]:not([tabindex='-1'])";
    const targets = [...new Set([...document.querySelectorAll(PRIORITY), ...document.querySelectorAll(OTHERS)])].filter((el) => kikori.isVisible(el));
    const picked = targets.slice(0, max);
    // 開いた shadow root の中の部品は、ホバーを試さない。現れた内容を探すのが light DOM だけなので。数だけを返す。
    let inShadowRoots = 0;
    const walk = (root: ParentNode): void => {
      for (const el of root.querySelectorAll("*")) {
        if (!el.shadowRoot) continue;
        inShadowRoots += [...el.shadowRoot.querySelectorAll(`${PRIORITY}, ${OTHERS}`)].filter((each) => kikori.isVisible(each)).length;
        walk(el.shadowRoot);
      }
    };
    walk(document);
    const store = {
      targets: picked,
      baseline: new Set<Element>(),
      /** ポインタと関係なく見え方が変わると確かめた要素。ホバーで現れた内容の候補から外す。 */
      ignored: new Set<Element>(),
      visibleNow(): Set<Element> {
        const set = new Set<Element>();
        for (const el of (document.body ?? document.documentElement).querySelectorAll("*")) if (kikori.isVisible(el)) set.add(el);
        return set;
      },
      /**
       * 文字も、伝わる画像も、操作する部品も持たない飾りか (下線の棒、光沢の演出、隠したアイコン、「→」のような記号など)。1.4.13 は、現れる追加の内容についての基準なので、飾りは数えない。
       * 背景画像と、読めない閉じた shadow root の中には、内容があるかもしれないので、飾りとはみなさない。
       */
      decorative(root: Element): boolean {
        const words = kikori.squeeze(kikori.shownWords(root));
        if (/[\p{L}\p{N}]/u.test(words)) return false;
        for (const el of [root, ...kikori.queryAll("*", root), ...(root.shadowRoot ? kikori.queryAll("*", root.shadowRoot) : [])]) {
          if (window.__kikoriClosedRoots?.text.has(el) || el.matches("a[href], button, input, select, textarea, summary, video, audio, iframe, object, embed, [tabindex], [role='button'], [role='link']")) return false;
          const hidden = kikori.flatClosest(el, "[aria-hidden='true'], [role='presentation'], [role='none']") !== null || (el instanceof HTMLImageElement && el.getAttribute("alt") === "");
          // 名前の付いた記号は、意味を伝えている。
          if ((kikori.isImage(el) || (words !== "" && el.matches("[aria-label], [aria-labelledby], [title]"))) && !hidden) return false;
          for (const which of [null, "::before", "::after"]) {
            const style = getComputedStyle(el, which);
            if (/url\(/i.test(style.backgroundImage) || (which && (/url\(/i.test(style.content) || /[\p{L}\p{N}]/u.test(style.content.replace(/^(?:none|normal)$/, ""))))) return false;
          }
        }
        return true;
      },
      /**
       * 基準の時点から新しく見えるようになった要素のうち、部品に載せたことで現れたと思われるもの。
       * 新しく見えた部分ごとに、いちばん外側の要素を候補にする。部品と関係のない要素が同時に現れることがあるので、
       * 文書の順で最初のものではなく、部品が aria-describedby などで指すものを先に選ぶ。なければ、部品にいちばん近いものを選ぶ。
       */
      appeared(trigger: Element | undefined): Element | null {
        const candidates: Element[] = [];
        for (const el of store.visibleNow()) {
          if (store.baseline.has(el) || [...store.ignored].some((own) => own.contains(el)) || candidates.some((outer) => outer.contains(el))) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width >= 4 && rect.height >= 4 && !store.decorative(el)) candidates.push(el);
        }
        if (!trigger || candidates.length <= 1) return candidates[0] ?? null;
        const referenced = ["aria-describedby", "aria-controls", "aria-details", "aria-owns"]
          .flatMap((name) => kikori.referencedBy(trigger, name));
        const pointed = candidates.find((el) => referenced.some((ref) => el.contains(ref) || ref.contains(el)));
        if (pointed) return pointed;
        const own = trigger.getBoundingClientRect();
        const gap = (el: Element): number => {
          const rect = el.getBoundingClientRect();
          const dx = Math.max(0, rect.left - own.right, own.left - rect.right);
          const dy = Math.max(0, rect.top - own.bottom, own.top - rect.bottom);
          return Math.hypot(dx, dy);
        };
        return candidates.reduce((best, el) => (gap(el) < gap(best) ? el : best));
      },
      /** appeared で選んだ、いま試している内容 */
      content: null as Element | null,
      /** 開いた shadow root もたどって、node が el かその子孫か */
      within(node: Node | null, el: Element): boolean {
        for (let cur: Node | null = node; cur; cur = cur instanceof ShadowRoot ? cur.host : cur.parentNode) if (cur === el) return true;
        return false;
      },
      /** その点でいちばん上にある要素。開いた shadow root の中までたどる。 */
      hit(x: number, y: number): Element | null {
        let el = document.elementFromPoint(x, y);
        while (el?.shadowRoot) {
          const inner = el.shadowRoot.elementFromPoint(x, y);
          if (!inner || inner === el) break;
          el = inner;
        }
        return el;
      },
      /** 要素の矩形のうち、画面に入っている部分。入っていなければ null。 */
      onScreen(el: Element): { left: number; top: number; right: number; bottom: number } | null {
        const r = el.getBoundingClientRect();
        const box = { left: Math.max(r.left, 0), top: Math.max(r.top, 0), right: Math.min(r.right, window.innerWidth), bottom: Math.min(r.bottom, window.innerHeight) };
        return box.right - box.left >= 1 && box.bottom - box.top >= 1 ? box : null;
      },
      /**
       * 要素の画面に入っている部分から、ポインタを載せるとその要素か子孫に当たる点を探す。first を先に試し、
       * 残りは格子の点を first に近い順に試す。別の要素に覆われている点は使わない。見つからなければ null。
       */
      reach(el: Element, box: { left: number; top: number; right: number; bottom: number }, first: { x: number; y: number }): { x: number; y: number } | null {
        const fractions = [0.5, 0.3, 0.7, 0.1, 0.9];
        const grid = fractions.flatMap((fx) => fractions.map((fy) => ({ x: box.left + (box.right - box.left) * fx, y: box.top + (box.bottom - box.top) * fy })));
        grid.sort((a, b) => Math.hypot(a.x - first.x, a.y - first.y) - Math.hypot(b.x - first.x, b.y - first.y));
        return [first, ...grid].find((p) => store.within(store.hit(p.x, p.y), el)) ?? null;
      },
      /** 部品にポインタを載せる点。中心が覆われていれば、部品の見えている別の点を使う。 */
      triggerPoint(i: number): { x: number; y: number } | null {
        const el = store.targets[i];
        if (!el || !el.isConnected) return null;
        const box = store.onScreen(el);
        if (!box) return null;
        const center = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
        return store.reach(el, box, center) ?? center;
      },
      /**
       * start (部品の上の点) から、現れた内容へポインタを動かす経路を作る。行き先は、内容の画面に入っている部分のうち、
       * 部品にいちばん近い点を縁から少し内側へずらした点とする。そこが覆われていれば、内容に当たる別の点を探す。
       * 内容が pointer-events: none なら当たり判定では確かめられないので、その点をそのまま使い、declines を true にする。
       * 内容が描き直されて別の要素になっていれば (React の再描画など)、selector で探し直す。
       * 行き先が見つからなければ target は null。
       */
      plan(i: number, start: { x: number; y: number }, selector: string): { target: { x: number; y: number } | null; declines: boolean; gap: number; paths: { kind: string; points: { x: number; y: number }[] }[] } {
        const none = { target: null, declines: false, gap: 0, paths: [] };
        const trigger = store.targets[i];
        if (!store.content?.isConnected) store.content = window.__kikoriFind!(selector);
        const content = store.content;
        if (!trigger || !content || !content.isConnected) return none;
        const c = store.onScreen(content);
        if (!c) return none;
        const t = store.onScreen(trigger) ?? { left: start.x, top: start.y, right: start.x, bottom: start.y };
        // 部品と内容のあいだのすき間 (px)。接していれば 0。
        const tb = trigger.getBoundingClientRect();
        const cb = content.getBoundingClientRect();
        const gap = Math.hypot(Math.max(0, cb.left - tb.right, tb.left - cb.right), Math.max(0, cb.top - tb.bottom, tb.top - cb.bottom));
        const inset = (lo: number, hi: number, v: number, pad: number): number => (hi - lo < pad * 2 ? (lo + hi) / 2 : Math.min(Math.max(v, lo + pad), hi - pad));
        const pad = Math.min(8, (c.right - c.left) / 4, (c.bottom - c.top) / 4);
        const nearest = { x: inset(c.left, c.right, start.x, pad), y: inset(c.top, c.bottom, start.y, pad) };
        let target = store.reach(content, c, nearest);
        const declines = !target && getComputedStyle(content).pointerEvents === "none";
        if (declines) target = nearest;
        if (!target) return none;
        // 部品と内容の境目をはさむ 2 点。向かい合う辺のすぐ内側に置く。重なる範囲があれば、その中で start にいちばん近い位置を使う。
        const across = (aLo: number, aHi: number, bLo: number, bHi: number, v: number): [number, number] => {
          if (bLo >= aHi) return [aHi - 1, bLo + 1];
          if (bHi <= aLo) return [aLo + 1, bHi - 1];
          const mid = Math.min(Math.max(v, Math.max(aLo, bLo) + 1), Math.min(aHi, bHi) - 1);
          return [mid, mid];
        };
        const [x1, x2] = across(t.left, t.right, c.left, c.right, start.x);
        const [y1, y2] = across(t.top, t.bottom, c.top, c.bottom, start.y);
        const paths = [
          { kind: "edge", points: [start, { x: x1, y: y1 }, { x: x2, y: y2 }, target] },
          { kind: "horizontal", points: [start, { x: target.x, y: start.y }, target] },
          { kind: "vertical", points: [start, { x: start.x, y: target.y }, target] },
          { kind: "jump", points: [start, target] },
        ];
        // 同じ点をたどる経路は、一度だけ試す。
        const seen = new Set<string>();
        const unique = paths.filter((p) => {
          const key = p.kind === "jump" ? "jump" : JSON.stringify(p.points);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        return { target, declines, gap, paths: unique };
      },
    };
    (window as unknown as { __kikoriHover: typeof store }).__kikoriHover = store;
    return { picked: picked.length, all: targets.length, inShadowRoots };
  }, MAX_HOVER_TARGETS);

  type Point = { x: number; y: number };
  type Probe = { trigger: ElementInfo; content: ElementInfo } | null;
  const appeared = (index: number): Promise<Probe> =>
    page.evaluate((i) => {
      const store = (window as unknown as { __kikoriHover: { targets: Element[]; content: Element | null; appeared(trigger: Element | undefined): Element | null } }).__kikoriHover;
      const trigger = store.targets[i];
      const el = store.appeared(trigger);
      store.content = el;
      if (!el || !trigger) return null;
      return { trigger: window.__kikori.describe(trigger), content: window.__kikori.describe(el) };
    }, index);
  type Plan = { target: Point | null; declines: boolean; gap: number; paths: { kind: string; points: Point[] }[] };
  /** start から、いま試している内容へポインタを動かす経路を、いまの配置で作る。 */
  const hoverPlan = (index: number, start: Point, selector: string): Promise<Plan> =>
    page.evaluate(
      ([i, from, sel]) => (window as unknown as { __kikoriHover: { plan(i: number, start: Point, selector: string): Plan } }).__kikoriHover.plan(i, from, sel),
      [index, start, selector] as const,
    );
  /** 点を順にたどってポインタを動かす。途中は HOVER_STEP_PX ごとに踏む。jump なら、途中を通らずに最後の点へ移す。 */
  const follow = async (points: Point[], jump: boolean): Promise<void> => {
    if (jump) {
      const last = points[points.length - 1]!;
      await page.mouse.move(last.x, last.y);
      return;
    }
    for (let k = 1; k < points.length; k++) {
      const from = points[k - 1]!;
      const to = points[k]!;
      const steps = Math.min(60, Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / HOVER_STEP_PX)));
      await page.mouse.move(to.x, to.y, { steps });
    }
  };
  const stillVisible = (selector: string): Promise<boolean> =>
    page.evaluate((sel) => {
      const el = window.__kikoriFind!(sel);
      return el !== null && window.__kikori.isVisible(el);
    }, selector);

  /**
   * 部品にポインタを載せる点を返す。中心を使い、中心が別の要素に覆われていれば、部品の見えている別の点を使う。
   * setBaseline が true なら、その時点で見えている要素を基準として覚える。
   */
  const hoverTarget = (index: number, setBaseline: boolean): Promise<Point | null> =>
    page.evaluate(
      ([i, baseline]) => {
        const store = (window as unknown as { __kikoriHover: { baseline: Set<Element>; visibleNow(): Set<Element>; triggerPoint(i: number): { x: number; y: number } | null } }).__kikoriHover;
        if (baseline) store.baseline = store.visibleNow();
        return store.triggerPoint(i);
      },
      [index, setBaseline] as const,
    );

  /** 内容が見えているかを、消えるか現れるまで、または ms ミリ秒たつまで、短い間隔で確かめる。最後に見た状態を返す。 */
  const pollVisible = async (selector: string, want: boolean, ms: number): Promise<boolean> => {
    let seen = await stillVisible(selector);
    for (let waited = 0; seen !== want && waited < ms; waited += HOVER_POLL_MS) {
      await page.waitForTimeout(HOVER_POLL_MS);
      seen = await stillVisible(selector);
    }
    return seen;
  };
  /**
   * 部品にポインタを載せた直後に見えるようになった内容が、ホバーで現れたのかを確かめる。ポインタを外すと消え、外したままでは
   * 現れず、載せ直すと現れることを、2 回確かめる。外したまま現れれば、ポインタと関係なく見え方が変わる要素なので unrelated を返す。
   * 現れたあと消えて載せ直しても現れなければ、1 回限りの通知のようにもう試せないので、not-again を返す。
   * ポインタを外しても消えない内容は、ホバーで開いて残る内容かもしれないので、caused を返す。
   * caused のときは、ポインタを部品に載せ、内容が見えている状態で返る。
   */
  // ホバーで現れたのかを確かめた結果。not-again は、現れたあと消え、ポインタを載せ直しても現れなかったもの。
  // 1 回限りの通知のように、もう一度は試せない。ホバーと関係なく変わる内容とは分けて数える。
  type HoverCause = "caused" | "unrelated" | "not-again";
  const causedByHover = async (point: Point, selector: string): Promise<HoverCause> => {
    for (let round = 0; round < 2; round++) {
      await page.mouse.move(0, 0);
      if (await pollVisible(selector, false, HOVER_LEAVE_MS)) {
        if (round > 0) return "unrelated";
        await page.mouse.move(point.x, point.y);
        return (await pollVisible(selector, true, HOVER_SHOW_MS)) ? "caused" : "not-again";
      }
      if (await pollVisible(selector, true, HOVER_AWAY_MS)) return "unrelated";
      await page.mouse.move(point.x, point.y);
      // 外している間に消え、外したままでは現れず、載せ直しても現れない。1 回限りの通知のように、もう試せない。
      if (!(await pollVisible(selector, true, HOVER_SHOW_MS))) return "not-again";
    }
    return "caused";
  };

  /**
   * ポインタを外したままでも、内容がひとりでに現れるか。決まった間隔で見えたり消えたりする要素は、間隔しだいで causedByHover を通る。
   * 指摘にする前に確かめる。1 つの内容について 1 回だけ見る。
   */
  const appearsAlone = async (selector: string): Promise<boolean> => {
    await page.mouse.move(0, 0);
    let hidden = false;
    for (let waited = 0; waited < HOVER_ALONE_MS; waited += HOVER_POLL_MS) {
      const visible = await stillVisible(selector);
      if (visible && hidden) return true;
      hidden ||= !visible;
      await page.waitForTimeout(HOVER_POLL_MS);
    }
    return false;
  };

  let found = 0;
  /** 上限を超えたので、試さなかった内容の数 */
  let skipped = 0;
  /** キーボードで試したあと、載せ直しても戻らなかった内容の数 */
  let notRestored = 0;
  /** 一度現れたあと消え、載せ直しても現れなかったので、試せなかった内容の数 */
  let vanished = 0;
  for (let i = 0; i < total.picked; i++) {
    await page.mouse.move(0, 0);
    await page.waitForTimeout(60);
    const scrolled = await page.evaluate((index) => {
      const store = (window as unknown as { __kikoriHover: { targets: Element[] } }).__kikoriHover;
      const el = store.targets[index];
      if (!el || !el.isConnected) return false;
      el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      return true;
    }, i);
    if (!scrolled) continue;
    // スクロールで遅れて現れる内容 (画像の遅延読み込みなど) をホバーの内容と取り違えないよう、落ち着いてから基準を取る。
    await page.waitForTimeout(100);
    const box = await hoverTarget(i, true);
    if (!box) continue;
    await page.mouse.move(box.x, box.y);
    await page.waitForTimeout(250);
    const probe = await appeared(i);
    if (!probe) continue;
    // ホバーで現れたのかを確かめる。点滅するバッジのように、ポインタと関係なく見え方が変わる要素が、たまたま現れたのかもしれない。
    const cause = await causedByHover(box, probe.content.selector);
    if (cause !== "caused") {
      // 外すと消えたのに載せ直しても現れない内容は、1 回限りの通知のようにもう試せない。
      // 関係のない変化として捨てず、試せなかったものとして数える。
      if (cause === "not-again") vanished++;
      await page.evaluate(() => {
        const store = (window as unknown as { __kikoriHover: { content: Element | null; ignored: Set<Element> } }).__kikoriHover;
        if (store.content) store.ignored.add(store.content);
      });
      continue;
    }
    found++;
    const icon = await page.evaluate((selector) => {
      const kikori = window.__kikori;
      const content = window.__kikoriFind!(selector);
      if (!content) return null;
      const words = [kikori.shownWords(content)];
      for (const el of [content, ...kikori.queryAll("*", content)]) {
        let own = [...el.childNodes].some((node) => node instanceof Text && node.data.trim() !== "");
        // アイコンの書体は、疑似要素に書いた語も絵として描く。
        for (const which of ["::before", "::after"]) {
          const style = getComputedStyle(el, which);
          const drawn = style.display === "none" ? null : /^"((?:[^"\\]|\\.)*)"/.exec(style.content)?.[1];
          if (!drawn || !/[\p{L}\p{N}]/u.test(drawn)) continue;
          words.push(drawn);
          own = true;
        }
        if (own && kikori.flatClosest(el, "[aria-hidden='true']") === null) return null;
      }
      // アイコンの書体は、「arrow_forward」や「arrow-right」のような語を 1 つの絵として描く。支援技術から隠した 1 語は、語なのか絵なのかを決められない。
      const word = kikori.squeeze(words.join(" "));
      return /^[a-z0-9]+(?:[_-][a-z0-9]+)*$/.test(word) ? word : null;
    }, probe.content.selector);
    const iconMessage = (what: "moved" | "time"): string =>
      what === "moved"
        ? tr(`ホバーで現れる「${icon}」(${probe.content.selector}) が、ポインタを載せようとすると消えます。支援技術から隠した 1 語なので、アイコンの書体が描く飾りの絵かもしれません。飾りなら問題ありません。語として読める内容なら、ポインタを載せても表示が続くようにしてください。`, `"${icon}" shown on hover (${probe.content.selector}) disappears when the pointer moves onto it. It is one word hidden from assistive technology, so it may be a decorative picture drawn by an icon font. Decoration is fine. If it is read as a word, keep it visible while the pointer is over it.`)
        : tr(`ホバーで現れる「${icon}」(${probe.content.selector}) が、ポインタを載せたままでも消えます。支援技術から隠した 1 語なので、アイコンの書体が描く飾りの絵かもしれません。飾りなら問題ありません。語として読める内容なら、ポインタを外すまで表示が続くようにしてください。`, `"${icon}" shown on hover (${probe.content.selector}) disappears while the pointer is still over it. It is one word hidden from assistive technology, so it may be a decorative picture drawn by an icon font. Decoration is fine. If it is read as a word, keep it visible until the pointer leaves.`);
    /** ひとりでに現れるかを見た結果。まだ見ていなければ null。 */
    let alone: boolean | null = null;
    /** ひとりでに現れる内容なら、以後は候補から外す。指摘にする前に呼ぶ。ポインタは部品から外れる。 */
    const unrelated = async (): Promise<boolean> => {
      if (alone !== null) return alone;
      alone = await appearsAlone(probe.content.selector);
      if (alone) {
        found--;
        await page.evaluate(() => {
          const store = (window as unknown as { __kikoriHover: { content: Element | null; ignored: Set<Element> } }).__kikoriHover;
          if (store.content) store.ignored.add(store.content);
        });
      }
      return alone;
    };
    await snap(page, "hover", { description: `Pointer on ${probe.trigger.selector}, with the content that appeared (${probe.content.selector})`, selector: probe.trigger.selector, criteria: ["1.4.13"] });
    if (found > MAX_HOVER_CONTENTS) {
      skipped++;
      continue;
    }

    // 2.1.1: ホバーで現れた内容にリンクやボタンがあるのに、キーボードでフォーカスしても現れないなら、キーボードではそこへ届かない。
    const keyboard = await reachedByFocus(page, i, probe.content.selector).catch(() => null);
    if (keyboard && !keyboard.shown) {
      if (await unrelated()) continue;
      findings.push({
        sc: SC.keyboard,
        severity: "review",
        selector: probe.trigger.selector,
        message: tr(
          `ポインタを載せると現れる内容 (${probe.content.selector}) に、リンクやボタンが ${keyboard.controls} 個あります。この内容は、この部品にキーボードでフォーカスしても現れません。キーボードだけで同じリンクやボタンに届く手段がほかにあるか、確認してください。ほかになければ、不適合です。`,
          `Content shown on hover (${probe.content.selector}) holds ${keyboard.controls} links or buttons. It does not appear when this control receives keyboard focus. Check that the same links or buttons can be reached some other way with the keyboard alone. If not, this fails.`,
        ),
        details: { content: probe.content.selector, text: probe.content.text, controls: keyboard.controls, examples: keyboard.examples },
      });
    }
    if (keyboard) {
      // 確かめるためにポインタを外したので、載せ直して、もとの状態に戻す。
      await page.mouse.move(box.x, box.y);
      await page.waitForTimeout(250);
      if (!(await stillVisible(probe.content.selector))) {
        // キーボードで試したあと、ポインタを載せ直しても内容が戻らなかった。載せられるか、消せるかを試せていない。
        notRestored++;
        continue;
      }
    }

    // ポインタを現れた内容の上へ動かしても、消えずに残るか。
    // 部品の中心から内容の中心へ斜めに動かすと、横に開くサブメニューなどでは、途中で部品から外れて内容が閉じる。
    // 内容の中心が画面の外や別の要素の下にあることもある。そこで、内容の見えている点へ、部品か内容の上を通る経路で動かす。
    // 経路を変えて試し、どれかで残れば、載せられる内容とみなす。
    // 途中を通らずに一度に移しても消えるなら、不適合にする。
    // 一度に移したときだけ残るなら、要確認にする。試した経路のほかに、すき間を埋める部分などの通れる道があるかもしれないため。
    // https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html
    let held: Point[] | null = null;
    let jumpHeld = false;
    let gap = 0;
    let unsure: "no-point" | "not-shown-again" | null = null;
    let tried = false;
    for (const kind of HOVER_PATHS) {
      if (tried) {
        // ポインタを外して載せ直し、内容がまた現れてから、次の経路を試す。
        await page.mouse.move(0, 0);
        await page.waitForTimeout(60);
        await page.mouse.move(box.x, box.y);
        await page.waitForTimeout(250);
        if (!(await stillVisible(probe.content.selector))) {
          unsure = "not-shown-again";
          break;
        }
      }
      // 内容の位置は変わることがあるので、試すたびに測り直す。
      const plan = await hoverPlan(i, box, probe.content.selector);
      if (!plan.target) {
        unsure = "no-point";
        break;
      }
      gap = plan.gap;
      const path = plan.paths.find((p) => p.kind === kind);
      if (!path) continue;
      tried = true;
      await follow(path.points, kind === "jump");
      await page.waitForTimeout(250);
      if (await stillVisible(probe.content.selector)) {
        if (kind === "jump") jumpHeld = true;
        else held = path.points;
        break;
      }
    }
    if (!held) {
      if (await unrelated()) continue;
      const gapPx = Math.round(gap);
      const reason = jumpHeld ? (gapPx >= 1 ? "gap" : "jump-only") : (unsure ?? (icon ? "icon-name" : null));
      const sel = probe.content.selector;
      findings.push(failOrReview({ basis: "operated", confirmed: { triedPaths: tried, noOtherReason: reason === null } }, () => ({
        sc: SC.hoverContent,
        selector: probe.trigger.selector,
        message:
          reason === null
            ? tr(`ホバーで現れる内容 (${sel}) が、ポインタを載せようとすると消えます。内容の上にポインタを移しても表示が続くようにしてください。`, `Content shown on hover (${sel}) disappears when the pointer moves onto it. Keep it visible while the pointer is over the content.`)
            : reason === "icon-name"
              ? iconMessage("moved")
              : reason === "gap"
              ? tr(
                  `ホバーで現れる内容 (${sel}) と部品のあいだに約 ${gapPx}px のすき間があり、試した経路でポインタがそこを通ると、内容が消えました。一度に移すと残ります。ポインタを部品から内容の上へ動かしても表示が続くかを確認してください。`,
                  `There is a gap of about ${gapPx}px between the control and the content shown on hover (${sel}). The content disappeared when the pointer crossed it on the paths tried, but stays when the pointer jumps onto it. Check that the content stays visible while the pointer moves from the control onto it.`,
                )
              : reason === "jump-only"
              ? tr(
                  `ホバーで現れる内容 (${sel}) は、ポインタを一度に移すと残りますが、部品からたどって動かすと消えます。部品と内容のあいだにすき間や別の要素がないか、ポインタを内容の上へ移せるかを確認してください。`,
                  `Content shown on hover (${sel}) stays when the pointer jumps onto it, but disappears when the pointer moves there from the control. Check for a gap or another element between them, and that the pointer can be moved onto the content.`,
                )
              : reason === "no-point"
                ? tr(
                    `ホバーで現れる内容 (${sel}) の上に、ポインタを置ける点が見つかりません。内容が画面の外にあるか、別の要素に覆われています。ポインタを内容の上へ移しても表示が続くかを確認してください。`,
                    `No point was found where the pointer can rest on the content shown on hover (${sel}); it is off screen or covered by another element. Check that the content stays visible while the pointer moves onto it.`,
                  )
                : tr(
                    `ホバーで現れる内容 (${sel}) が、ポインタを載せようとすると消えました。部品に載せ直しても内容が現れなかったため、別の経路は試していません。ポインタを内容の上へ移しても表示が続くかを確認してください。`,
                    `Content shown on hover (${sel}) disappeared when the pointer moved toward it. It did not appear again when the pointer returned to the control, so no other path was tried. Check that the content stays visible while the pointer moves onto it.`,
                  ),
        details: { content: sel, text: reason === "icon-name" ? icon : probe.content.text, ...(reason === null ? {} : { reason }), ...(reason === "gap" ? { gapPx } : {}) },
      })));
      continue;
    }
    // ポインタを内容の上に置いたまま待っても、表示が続くか。時間がたつと消える内容は、ポインタを外すまで残る、という条件に合わない。
    const vanishedAfter = await waitWhileVisible(page, probe.content.selector, stillVisible);
    if (vanishedAfter !== null) {
      // ホバーと関係なく切り替わった内容 (カルーセルや 1 回限りの通知など) かもしれない。ポインタを外してから同じ部品にもう一度載せ、
      // 同じ内容がまた現れるときだけ、ホバーで現れて時間で消える内容とみなす。
      await page.mouse.move(0, 0);
      await page.waitForTimeout(60);
      const again = await hoverTarget(i, false);
      if (!again) {
        // 部品が見つからず、載せ直して確かめられなかった。試していないので数に入れる。
        vanished++;
        continue;
      }
      await page.mouse.move(again.x, again.y);
      await page.waitForTimeout(250);
      const shownAgain = await stillVisible(probe.content.selector);
      if (!shownAgain) {
        // 1 回限りの通知かもしれず、不適合にはしない。ただし、載せても消えないことと消せることは
        // 確かめられていないので、確かめたことにしないための数に入れる。
        vanished++;
        continue;
      }
      if (await unrelated()) continue;
      if (icon) {
        findings.push({
          sc: SC.hoverContent,
          severity: "review",
          selector: probe.trigger.selector,
          message: iconMessage("time"),
          details: { content: probe.content.selector, text: icon, vanishedAfterMs: vanishedAfter, reason: "icon-name" },
        });
        continue;
      }
      findings.push(failure({ basis: "operated", confirmed: { vanishedAfterMs: vanishedAfter, shownAgainOnHover: shownAgain } }, {
        sc: SC.hoverContent,
        selector: probe.trigger.selector,
        message: tr(
          `ホバーで現れる内容 (${probe.content.selector}) が、ポインタを載せたままでも約 ${(vanishedAfter / 1000).toFixed(1)} 秒で消えます。ポインタを外すか、利用者が閉じるまで、表示が続くようにしてください。`,
          `Content shown on hover (${probe.content.selector}) disappears after about ${(vanishedAfter / 1000).toFixed(1)} seconds while the pointer is still over it. Keep it visible until the pointer leaves or the user dismisses it.`,
        ),
        details: { content: probe.content.selector, text: probe.content.text, vanishedAfterMs: vanishedAfter },
      }));
      continue;
    }
    // Esc キーで、ポインタを動かさずに消せるか。来た経路を逆にたどって部品へ戻してから試す。
    // 戻る途中で内容が閉じたなら、Esc で消せるかは確かめられないので、何も報告しない。
    await follow([...held].reverse(), false);
    await page.waitForTimeout(150);
    if (!(await stillVisible(probe.content.selector))) continue;
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
    if ((await stillVisible(probe.content.selector)) && !(await unrelated())) {
      findings.push({
        sc: SC.hoverContent,
        severity: "review",
        selector: probe.trigger.selector,
        message: tr(`ホバーで現れる内容 (${probe.content.selector}) が、Esc キーで消えません。ほかの内容を隠す場合は、ポインタを動かさずに消す手段が必要です。`, `Content shown on hover (${probe.content.selector}) is not dismissed by Esc. If it covers other content, a way to dismiss it without moving the pointer is required.`),
        details: { content: probe.content.selector, text: probe.content.text },
      });
    }
  }
  await page.mouse.move(0, 0);
  return { findings, found, skipped, notRestored, vanished, truncated: total.all > total.picked, inShadowRoots: total.inShadowRoots };
}

/**
 * すべてのフレームで、recordSensors が記録した、作られたセンサーの名前を読んで合わせる。
 * 読めないフレーム (記録の仕掛けがない、途中で外れた) が 1 つでもあれば null を返す。
 */
async function readSensors(page: Page): Promise<string[] | null> {
  const found = new Set<string>();
  for (const frame of page.frames()) {
    const used = await frame
      .evaluate((key) => {
        const record = (window as unknown as Record<string, unknown>)[key];
        return Array.isArray(record) ? (record as string[]) : null;
      }, SENSORS_KEY)
      .catch(() => null);
    if (used === null) return null;
    for (const name of used) found.add(name);
  }
  return [...found];
}

/**
 * 押したときの処理を持つ要素を、実際に押したまま動かして、ポインタに付いて動くものを返す。
 * WCAG は、ドラッグ動作を次のように定義する。ポインタを押した時点で要素をつかみ、離すまで、要素かその位置を表すものがポインタに付いて動く操作。
 * この定義のとおりに動いたものだけを数える。まず斜めに動かし、何かが動いたときだけ 4 方向を試して、ポインタを戻すと要素も戻ることを確かめる。
 * ボタンを押さなくてもポインタに付いて動くものは、ドラッグではないので数えない。
 * 押すと、ページの mousedown や pointerdown の処理が動く。そのため、ボタンやリンクなど、押して実行する部品は試さない。
 * ただし、カーソルの形か touch-action の指定がドラッグを示していれば試す。
 * 何も動かなかったときは、要素の外でポインタを離す。離した時点で実行する処理を動かさないため。
 * 動いたときは、元の位置で離す。離した場所へ要素を置いてしまわないため。
 * 離したあとに起きるクリックは、ページに届く前に止める。
 * https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html
 */
async function probeDragging(page: Page, candidates: Map<string, string[]>): Promise<{ found: DragTarget[]; truncated: boolean; controls: number; unexamined: number }> {
  const found: DragTarget[] = [];
  await installFinder(page);
  let tried = 0;
  let truncated = false;
  /** 押して実行する部品なので、押さなかった数 */
  let controls = 0;
  /** 別の要素に隠れているなどで、押せなかった数 */
  let unexamined = 0;
  /** 見張っている要素の中心の位置。描画を待ってから測る。 */
  const measure = (): Promise<[number, number][]> =>
    page.evaluate(async () => {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 100);
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            clearTimeout(timer);
            resolve();
          }),
        );
      });
      const tracked = (window as unknown as { __kikoriDrag?: Element[] }).__kikoriDrag ?? [];
      return tracked.map((el): [number, number] => {
        const rect = el.getBoundingClientRect();
        return [rect.left + rect.width / 2, rect.top + rect.height / 2];
      });
    });
  /** ポインタを動かさなくても動き続ける要素の番号。動いたかを見るときに数えない。 */
  const restless = new Set<number>();
  const shiftedParts = (from: [number, number][], to: [number, number][]): number[] =>
    from.flatMap(([fx, fy], i) => (!restless.has(i) && (Math.abs((to[i]?.[0] ?? fx) - fx) > 3 || Math.abs((to[i]?.[1] ?? fy) - fy) > 3) ? [i] : []));
  const shifted = (from: [number, number][], to: [number, number][]): boolean => shiftedParts(from, to).length > 0;
  /** ポインタを止めたまま待ち、その間に動いた要素を restless に足す。 */
  const watchIdle = async (): Promise<void> => {
    let last = await measure();
    for (let i = 0; i < 4; i++) {
      await page.waitForTimeout(70);
      const now = await measure();
      for (const part of shiftedParts(last, now)) restless.add(part);
      last = now;
    }
  };
  const DIRECTIONS: [number, number][] = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  try {
    for (const [selector, events] of candidates) {
      if (tried >= MAX_DRAG_TARGETS) {
        truncated = true;
        break;
      }
      const state = await page.evaluate((sel) => {
        const kikori = window.__kikori;
        const el = window.__kikoriFind!(sel);
        // shadow root をまたぐセレクタで見つけ直せなかった要素は、押していないので、確かめていない数に入れる。
        if (!el && sel.includes(" >> ")) return "unresolved";
        // ブラウザが用意する部品の動きは、ブラウザが決めている。作成者が変えていない限り、達成基準の対象にならない。
        if (!el || el.matches("html, body, input, select, textarea, option, video, audio, iframe, object, embed") || !kikori.isVisible(el)) return "skip";
        // 押して実行する部品は、ドラッグを示す指定がなければ押さない。
        const ACTIVATED =
          "a[href], button, summary, label, [role='button'], [role='link'], [role='menuitem'], [role='menuitemcheckbox'], [role='menuitemradio'], [role='tab'], [role='option'], [role='checkbox'], [role='radio'], [role='switch'], [role='treeitem']";
        if (el.closest(ACTIVATED)) {
          const style = getComputedStyle(el);
          if (!/^(grab|grabbing|move|all-scroll)$|-resize$/.test(style.cursor) && style.touchAction !== "none") return "control";
        }
        // なめらかにスクロールする指定があっても、すぐに動かす。位置は、次の描画のあとで測る。
        el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        // 要素そのもの、中の要素、隣の要素を見張る。つまみの隣にある目盛りのように、位置を表すものが別の要素のこともある。
        const siblings = Array.from(el.parentElement?.children ?? []).filter((other) => other !== el);
        (window as unknown as { __kikoriDrag?: Element[] }).__kikoriDrag = [el, ...Array.from(el.querySelectorAll("*")).slice(0, 40), ...siblings.slice(0, 10)];
        return "ready";
      }, selector);
      if (state === "control") controls++;
      if (state === "unresolved") unexamined++;
      if (state !== "ready") continue;
      const start = await page.evaluate(async () => {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 100);
          requestAnimationFrame(() => {
            clearTimeout(timer);
            resolve();
          });
        });
        const el = (window as unknown as { __kikoriDrag?: Element[] }).__kikoriDrag?.[0];
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        // shadow root の中の要素は、その shadow root で当たる要素を調べる。文書で調べるとホストが返る。
        const root = el.getRootNode() as Document | ShadowRoot;
        const hit = root.elementFromPoint(x, y);
        if (!hit || !(hit === el || el.contains(hit))) return null;
        // 要素の外で、ポインタを離せる場所を探す。
        const spots: [number, number][] = [
          [rect.left - 8, y],
          [rect.right + 8, y],
          [x, rect.top - 8],
          [x, rect.bottom + 8],
        ];
        const outside = spots.find(([sx, sy]) => {
          if (sx < 1 || sy < 1 || sx > innerWidth - 1 || sy > innerHeight - 1) return false;
          const under = root.elementFromPoint(sx, sy);
          return under !== null && !el.contains(under);
        });
        return { x, y, outside: outside ?? null };
      });
      if (!start) {
        unexamined++;
        continue;
      }
      tried++;
      restless.clear();
      const { x, y } = start;
      await page.mouse.move(x, y);
      // ボタンを押さずに動かす。ここで動くものは、ポインタの位置を示す飾りなどで、ドラッグではない。
      const followsPointer = async (): Promise<boolean> => {
        const rest = await measure();
        await page.mouse.move(x + DRAG_PX, y + DRAG_PX, { steps: 2 });
        const hovered = await measure();
        await page.mouse.move(x, y, { steps: 2 });
        return shifted(rest, hovered);
      };
      if (await followsPointer()) {
        // 隣のスライドのように、ポインタと関係なく動く要素かもしれない。止めたまま動くものを除いて、もう一度確かめる。
        await watchIdle();
        if (restless.has(0)) {
          unexamined++;
          continue;
        }
        if (await followsPointer()) continue;
      }

      let moved = -1;
      let stirred = false;
      await page.mouse.down();
      try {
        let home = await measure();
        // 並べ替えの行のように、隣の要素の中ほどを越えるまで動かない作りがある。40 px で何も動かなければ、80 px でもう一度試す。
        let distance = DRAG_PX;
        for (const tryDistance of DRAG_DISTANCES) {
          distance = tryDistance;
          await page.mouse.move(x + distance, y + distance, { steps: 4 });
          stirred = shifted(home, await measure());
          if (stirred) break;
          await page.mouse.move(x, y, { steps: 4 });
          home = await measure();
        }
        if (stirred) {
          await page.mouse.move(x, y, { steps: 4 });
          home = await measure();
          for (const [dx, dy] of DIRECTIONS) {
            await page.mouse.move(x + dx * distance, y + dy * distance, { steps: 4 });
            const away = await measure();
            await page.mouse.move(x, y, { steps: 4 });
            const back = await measure();
            moved = home.findIndex(([hx, hy], i) => {
              if (restless.has(i)) return false;
              const a = away[i];
              const b = back[i];
              if (!a || !b) return false;
              const along = (a[0] - hx) * dx + (a[1] - hy) * dy;
              return along >= DRAG_PX / 2 && Math.abs(b[0] - hx) <= 8 && Math.abs(b[1] - hy) <= 8;
            });
            if (moved >= 0) break;
            home = back;
          }
        }
      } finally {
        // 離すとクリックになることがある。ページの処理に届く前に止める。
        await page.evaluate(() => {
          const stop = (event: Event): void => {
            event.stopImmediatePropagation();
            event.preventDefault();
          };
          window.addEventListener("click", stop, { capture: true, once: true });
          setTimeout(() => window.removeEventListener("click", stop, { capture: true }), 300);
        });
        if (!stirred && start.outside) await page.mouse.move(start.outside[0], start.outside[1]);
        await page.mouse.up();
      }
      if (moved < 0) continue;
      const movedSelector = await page.evaluate((index) => {
        const el = (window as unknown as { __kikoriDrag?: Element[] }).__kikoriDrag?.[index];
        return el ? window.__kikori.selector(el) : null;
      }, moved);
      found.push({ selector, events, moved: movedSelector ?? selector });
    }
  } finally {
    await page.mouse.move(0, 0).catch(() => undefined);
    await page.evaluate(() => delete (window as unknown as { __kikoriDrag?: Element[] }).__kikoriDrag).catch(() => undefined);
  }
  return { found, truncated, controls, unexamined };
}

/**
 * ドラッグで操作する要素を、2.5.7 の要確認にする。
 * 失敗例 F108 は、ドラッグでしか操作できない機能を、1 回のクリックやタップで操作する手段がないときに失敗とする。
 * その手段は、別の部品でもよい (達成方法 G219 の、並べ替えの矢印や、値を入れる入力欄)。クリックした位置へ動く作りのこともある。
 * ドラッグが不可欠な操作は、達成基準の例外にあたる。どれも機械的には確かめられないので、不適合にはしない。
 * そばにボタンや入力欄があれば、代わりの手段の候補として伝える。同じ操作になるかは、押して確かめていない。
 * そばのボタンが何をするかは分からず、押すと関係のない操作を実行するおそれがあるため。
 * https://www.w3.org/WAI/WCAG22/Techniques/failures/F108
 * https://www.w3.org/WAI/WCAG22/Techniques/general/G219
 */
async function draggingFindings(page: Page, targets: DragTarget[]): Promise<Finding[]> {
  if (targets.length === 0) return [];
  const alternatives = await installFinder(page)
    .then(() => page.evaluate(
      (list) => {
        const kikori = window.__kikori;
        const CONTROL = "button, [role='button'], input:not([type='hidden']), select, textarea, [role='spinbutton'], [role='textbox']";
        const clean = (value: string | null | undefined): string => (value ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
        return list.map(({ selector, moved }) => {
          const el = window.__kikoriFind!(selector);
          if (!el) return [];
          const own = [el, moved ? window.__kikoriFind!(moved) : null].filter((node): node is Element => node !== null);
          const usable = (control: Element): boolean => !own.some((node) => node === control || control.contains(node)) && !control.matches(":disabled") && kikori.isVisible(control);
          const ids = new Set(own.map((node) => node.id).filter(Boolean));
          // aria-controls の id は、要素と同じ木 (文書か shadow root) の中で探す。
          const controlling = Array.from((el.getRootNode() as Document | ShadowRoot).querySelectorAll("[aria-controls]")).filter((control) => (control.getAttribute("aria-controls") ?? "").split(/\s+/).some((id) => ids.has(id)));
          const siblingsOf = (node: Element | null): Element[] => (node?.parentElement && node.parentElement !== document.body ? Array.from(node.parentElement.children) : []);
          const nearby = [...el.querySelectorAll(CONTROL), ...[...siblingsOf(el), ...siblingsOf(el.parentElement)].filter((node) => node.matches(CONTROL))];
          const picked = new Map<Element, "aria-controls" | "nearby">();
          for (const control of controlling) if (usable(control)) picked.set(control, "aria-controls");
          for (const control of nearby) if (usable(control) && !picked.has(control)) picked.set(control, "nearby");
          return [...picked]
            .sort(([a], [b]) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
            .slice(0, 6)
            .map(([control, relation]) => ({
              selector: kikori.selector(control),
              text: clean(kikori.nameOf(control)),
              relation,
            }));
        });
      },
      targets.map(({ selector, moved }) => ({ selector, moved })),
    ))
    .catch((): DragAlternative[][] => targets.map(() => []));
  return targets.map((target, index): Finding => {
    const types = target.events;
    if (target.wholeDocument) {
      return {
        sc: SC.dragging,
        severity: "review",
        selector: target.selector,
        message: tr(
          "文書全体 (document か window) が dragstart のイベントを受け取っています。どの要素をドラッグで操作するのかは、分かりませんでした。ドラッグで操作する機能があれば、ドラッグせずに、1 回のクリックやタップでも同じ操作ができるか確認してください。ドラッグが不可欠な操作は、例外です。",
          "The whole document (document or window) listens for dragstart. Which elements are operated by dragging could not be found. If a function is operated by dragging, check that the same thing can be done without dragging, with a single click or tap. Dragging that is essential is an exception.",
        ),
        details: { events: types, wholeDocument: true },
      };
    }
    const found: DragAlternative[] = alternatives[index] ?? [];
    const names = found.map((a) => a.selector);
    const what =
      target.moved === null
        ? tr(`ドラッグで操作する要素です (${types.join("、")})。`, `This element is operated by dragging (${types.join(", ")}).`)
        : tr(
            `押したままポインタを動かすと、${target.moved === target.selector ? "この要素" : target.moved} がポインタに付いて動きました (${types.join("、")})。ドラッグで操作する部品です。`,
            `While the pointer was held down and moved, ${target.moved === target.selector ? "this element" : target.moved} followed it (${types.join(", ")}). It is operated by dragging.`,
          );
    const ask = tr("ドラッグせずに、1 回のクリックやタップでも同じ操作ができるか確認してください。", "Check that the same thing can be done without dragging, with a single click or tap.");
    const alternative =
      found.length > 0
        ? tr(
            `そばに、代わりになりそうな部品があります (${names.join("、")})。同じ操作がこれらでできれば、ドラッグの代わりになります (達成方法 G219)。同じ操作になるかは、確かめていません。`,
            `There are controls beside it that may be the alternative (${names.join(", ")}). If they do the same thing, they replace dragging (technique G219). Whether they do was not tested.`,
          )
        : tr(
            "そばに、代わりになりそうなボタンや入力欄は見つかりませんでした。クリックした位置へ動く作りや、離れた場所の部品が代わりになることもあります。",
            "No button or field that may be the alternative was found beside it. Moving to the clicked position, or a control elsewhere on the page, can also be the alternative.",
          );
    const exception = tr("ドラッグが不可欠な操作は、例外です。", "Dragging that is essential is an exception.");
    return {
      sc: SC.dragging,
      severity: "review",
      selector: target.selector,
      message: [what, ask, alternative, exception].join(tr("", " ")),
      details: { events: types, ...(target.moved ? { moved: target.moved } : {}), alternatives: found },
    };
  });
}

/** 新しいウィンドウを開いたこと、開くと示していないリンクを、3.2.5 と 2.2.4 の指摘にする。 */
export function newWindowFindings(openedOnLoad: { url: string }[], links: (ElementInfo & { warned: boolean })[]): Finding[] {
  const findings: Finding[] = [];
  if (openedOnLoad.length > 0) {
    const opened = openedOnLoad.map((w) => w.url);
    // ページを読み込んですぐに新しいウィンドウを開くことは、3.2.1 と 3.2.5 の失敗例 F52 にあたる。
    // 利用者が求めていないウィンドウを開くことは、3.2.5 の失敗例 F22 にもあたる。
    findings.push(failure({ basis: "operated", confirmed: { openedWithoutAction: opened } }, {
      sc: SC.onFocus,
      selector: "html",
      message: tr(
        `ページを読み込んですぐに、新しいウィンドウが ${opened.length} 個開きました (${opened.slice(0, 3).join("、")})。読み込んだだけで状況を変えず、利用者の操作を待ってください。`,
        `As soon as the page loaded, ${opened.length} new window(s) opened (${opened.slice(0, 3).join(", ")}). Do not change the context on load; wait for the user to act.`,
      ),
      details: { opened },
    }));
    findings.push(failure({ basis: "operated", confirmed: { openedWithoutAction: opened } }, {
      sc: SC.changeOnRequest,
      selector: "html",
      message: tr(
        `ページを読み込んだだけで、利用者の操作なしに新しいウィンドウが ${opened.length} 個開きました (${opened.slice(0, 3).join("、")})。ウィンドウは、利用者が求めたときだけ開いてください。`,
        `Loading the page opened ${opened.length} new window(s) without any user action (${opened.slice(0, 3).join(", ")}). Open new windows only when the user asks for them.`,
      ),
      details: { opened },
    }));
    findings.push({
      sc: SC.interruptions,
      severity: "review",
      selector: "html",
      message: tr(
        "ページを読み込んだだけで、新しいウィンドウが開きました。利用者の作業に割り込む内容であれば、利用者が後回しにしたり止めたりできるか確認してください。",
        "Loading the page opened a new window. If it interrupts what the user is doing, check that the user can postpone or suppress it.",
      ),
      details: { opened },
    });
  }
  for (const link of links.filter((l) => !l.warned).slice(0, MAX_REPORTED)) {
    findings.push({
      sc: SC.changeOnRequest,
      severity: "review",
      selector: link.selector,
      message: tr(
        "このリンクは新しいウィンドウで開きますが、リンクの名前や説明からはそのことが分かりません。新しいウィンドウで開くことを、リンクの文言かアイコンの代替テキストで事前に伝えているか確認してください。",
        "This link opens in a new window, but its name and description do not say so. Check that users are told beforehand, in the link text or the text alternative of an icon.",
      ),
      details: { text: link.text },
    });
  }
  return findings;
}

interface InputTarget {
  kind: string;
  info: ElementInfo;
  mark: string;
  /** 文字の欄に入れる値 */
  value: string;
  /** 欄を見分ける手がかり (種類、id、name、ラベル)。描き直された欄や、開き直したページの欄が、同じ欄かを確かめる。 */
  key: string;
  /** 値を変えると何が起きるかを事前に知らせる文章の候補 (達成方法 G13) */
  notice: FieldNotice;
}

/** 値を変える前と後で比べる、ページの様子 */
interface Scene {
  title: string;
  heading: string;
  controlPresent: boolean;
  /** フォーカスがある要素。操作した欄か、ページの本体なら null */
  focus: ElementInfo | null;
}

async function sceneOf(page: Page, mark: string): Promise<Scene> {
  return page.evaluate((mark) => {
    const control = document.querySelector(`[data-kikori-probe="${mark}"]`);
    const active = document.activeElement;
    const focusElsewhere = active && active !== document.body && active !== document.documentElement && active !== control && !(control?.contains(active) ?? false);
    return {
      title: document.title.trim(),
      heading: window.__kikori.squeeze(window.__kikori.wordsOf(window.__kikori.queryAll("h1")[0])),
      controlPresent: control !== null,
      focus: focusElsewhere ? window.__kikori.describe(active) : null,
    };
  }, mark);
}

/**
 * ページの内容が入れ替わったことを示す変化。タイトル、最初の h1、操作した欄があるか、のどれかが変わったときだけ返す。
 * フォーカスが動いただけの場合は返さない。次の欄へ自動で進む入力欄などで、要確認が増えすぎるため。
 */
function sceneChange(before: Scene, after: Scene): { ja: string; en: string; controlGone: boolean; details: Record<string, unknown> } | null {
  const ja: string[] = [];
  const en: string[] = [];
  if (before.title !== after.title) {
    ja.push(`ページのタイトルが「${before.title}」から「${after.title}」に変わりました`);
    en.push(`the page title changed from "${before.title}" to "${after.title}"`);
  }
  if (before.heading !== after.heading) {
    ja.push(after.heading ? `最初の見出しが「${before.heading}」から「${after.heading}」に変わりました` : `見出し「${before.heading}」がなくなりました`);
    en.push(after.heading ? `the first heading changed from "${before.heading}" to "${after.heading}"` : `the heading "${before.heading}" disappeared`);
  }
  const controlGone = before.controlPresent && !after.controlPresent;
  if (controlGone) {
    ja.push("操作した欄がページから消えました");
    en.push("the field that was changed disappeared from the page");
  }
  if (ja.length === 0) return null;
  const moved = after.focus && after.focus.selector !== before.focus?.selector ? after.focus : null;
  if (moved) {
    ja.push(`フォーカスが ${moved.selector} へ移されました`);
    en.push(`focus was moved to ${moved.selector}`);
  }
  return {
    ja: ja.join("。また、"),
    en: en.join("; "),
    controlGone,
    details: { titleBefore: before.title, titleAfter: after.title, headingBefore: before.heading, headingAfter: after.heading, controlGone, ...(moved ? { focusMovedTo: moved.selector } : {}) },
  };
}

/** 値を変えた処理が受けるイベント。チェックボックスは押して切り替えるので、click も含める。 */
const VALUE_EVENTS = new Set(["input", "change", "click", "keydown", "keypress", "keyup"]);
/** フォーカスを受けた処理が受けるイベント */
const FOCUS_EVENTS = new Set(["focus", "focusin"]);

/** ブラウザ側で実行する。ページのすべての入力欄の値、チェックの有無、選んだ項目を覚える。 */
function saveFieldStates(): void {
  const saved = Array.from(document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input, select, textarea"))
    .filter((el) => !(el instanceof HTMLInputElement && el.type === "file"))
    .map((el) => ({
      el,
      value: el.value,
      checked: el instanceof HTMLInputElement ? el.checked : false,
      selectedIndex: el instanceof HTMLSelectElement ? el.selectedIndex : -1,
    }));
  (window as unknown as { __kikoriFields?: typeof saved }).__kikoriFields = saved;
}

/**
 * ブラウザ側で実行する。saveFieldStates で覚えた状態に、欄を戻す。戻した欄には、利用者が戻したときと同じく input と change を送る。
 * ラジオボタンは、元のチェックを付け直す。同じ組の、いまチェックの付いたものは、それで外れる。
 * 何かを戻したときは true を返す。
 */
function restoreFieldStates(): boolean {
  const saved = (window as unknown as { __kikoriFields?: { el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement; value: string; checked: boolean; selectedIndex: number }[] }).__kikoriFields ?? [];
  const changed: Element[] = [];
  for (const { el, value, checked, selectedIndex } of saved) {
    if (!el.isConnected) continue;
    if (el instanceof HTMLSelectElement) {
      if (el.selectedIndex === selectedIndex) continue;
      el.selectedIndex = selectedIndex;
    } else if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
      if (el.checked === checked) continue;
      el.checked = checked;
    } else {
      if (el.value === value) continue;
      // フレームワークが値の変化を見張っていても気づけるよう、要素の種類の setter で値を入れる。
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
    }
    changed.push(el);
  }
  // 全部を戻してから知らせる。知らせを受けた処理が、まだ戻していない欄を見ないようにする。
  for (const el of changed) {
    // チェックが外れたラジオボタンには、ブラウザも知らせを送らない。
    if (el instanceof HTMLInputElement && el.type === "radio" && !el.checked) continue;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
  delete (window as unknown as { __kikoriFields?: unknown }).__kikoriFields;
  return changed.length > 0;
}

/**
 * closedShadow: 閉じた shadow root の中に、たどれない文章があるかもしれない。知らせの候補が 1 つもないときに、不適合ではなく要確認にする。
 */
async function probeInputs(page: Page, hold: NavigationHold, popupCount: () => number, closedShadow: boolean): Promise<{ findings: Finding[]; notes: string[]; complete: boolean }> {
  const navigations: NavigationAttempt[] = hold.attempts;
  const findings: Finding[] = [];
  const notes: string[] = [];
  type Marked = Omit<InputTarget, "notice">;
  const mark = (): Promise<{ marked: Marked[]; cut: number; untried: number }> =>
    page.evaluate((max) => {
      const kikori = window.__kikori;
      /**
       * 文字の欄に入れる値。欄の種類、inputmode、autocomplete、maxlength、pattern から、欄が受け付けそうな値を決める。
       * 受け付ける値でなければ、値が決まったときに動く処理 (最後の桁で送信するなど) が動かない。
       */
      const fit = (el: HTMLInputElement): string => {
        const type = (el.getAttribute("type") ?? "text").toLowerCase();
        const auto = (el.getAttribute("autocomplete") ?? "").toLowerCase();
        const mode = (el.getAttribute("inputmode") ?? "").toLowerCase();
        const pattern = el.getAttribute("pattern") ?? "";
        if (type === "email" || /\bemail\b/.test(auto)) return "name@example.com";
        if (type === "url" || /\burl\b/.test(auto)) return "https://example.com/";
        if (/\bcc-exp\b/.test(auto)) return "12/30";
        const counted = /^(?:\\d|\[0-9\])\{(\d+)(?:,(\d*))?\}$/.exec(pattern);
        const numeric = counted !== null || type === "number" || type === "tel" || ["numeric", "decimal", "tel"].includes(mode) || /\bcc-(?:number|csc)\b|\btel\b|postal-code|one-time-code/.test(auto);
        if (!numeric) return "a";
        const length = el.maxLength > 0 ? el.maxLength : counted ? Number(counted[1]) : /\bcc-number\b/.test(auto) ? 16 : /\bcc-csc\b/.test(auto) ? 3 : /\btel\b/.test(auto) || type === "tel" ? 10 : 4;
        return "1234567890".repeat(Math.ceil(length / 10)).slice(0, Math.min(length, 32));
      };
      /** 上限を超えたので、試さない欄の数 */
      let cut = 0;
      const pick = (selector: string, kind: string): Marked[] => {
        const usable = Array.from(document.querySelectorAll<HTMLInputElement>(selector)).filter((el) => !el.disabled && (kikori.isVisible(el) || (el.labels?.length ?? 0) > 0));
        cut += Math.max(0, usable.length - max);
        return usable.slice(0, max).map((el, i) => {
          const mark = `${kind}-${i}`;
          el.setAttribute("data-kikori-probe", mark);
          return { kind, info: kikori.describe(el), mark, value: kind === "text" ? fit(el) : "", key: kikori.fieldKey(el) };
        });
      };
      const marked = [
        ...pick("select", "select"),
        ...pick("input[type='checkbox'], input[type='radio']", "toggle"),
        ...pick("input:not([type]), input[type='text'], input[type='search'], input[type='email'], input[type='tel'], input[type='url'], input[type='number'], input[type='password'], textarea", "text"),
        // 文字を打ち込めない欄は、値を入れてから、利用者が選んだときと同じく input と change を送る。
        ...pick("input[type='date'], input[type='time'], input[type='month'], input[type='week'], input[type='datetime-local'], input[type='range'], input[type='color']", "value"),
      ];
      // 値を変えて試さない部品。contenteditable の領域と、role で作った値を入力または選択する部品。
      // どう操作すれば値が変わるかは、部品の作りによる。試していない部品が残るので、数える。
      const CUSTOM =
        "[contenteditable='true'], [contenteditable=''], [contenteditable='plaintext-only'], [role='textbox'], [role='searchbox'], [role='combobox'], [role='listbox'], [role='spinbutton'], [role='slider'], [role='checkbox'], [role='radio'], [role='switch'], [role='menuitemcheckbox'], [role='menuitemradio']";
      const untried = Array.from(document.querySelectorAll(CUSTOM)).filter(
        (el) => !el.matches("input, select, textarea, [aria-disabled='true']") && el.parentElement?.closest("[contenteditable='true'], [contenteditable='']") == null && kikori.isVisible(el),
      ).length;
      return { marked, cut, untried };
    }, MAX_INPUT_TARGETS);
  const notices = (marks: string[]): Promise<FieldNotice[]> => page.evaluate(collectNotices, { marks, closedShadow });
  const { marked, cut, untried } = await mark();
  const found = await notices(marked.map((each) => each.mark));
  const targets = marked.map((each, i): InputTarget => ({ ...each, notice: found[i]! }));
  /** 知らせの候補がまだない欄だけ、いまのページで集め直す。フォーカスを受けてから現れる説明があるため。 */
  const noNotice = (notice: FieldNotice): boolean => !notice.described && notice.nearby === "" && !notice.unread;
  const lookAgain = async (target: InputTarget): Promise<void> => {
    if (noNotice(target.notice)) target.notice = (await notices([target.mark]))[0]!;
  };
  // 新しいウィンドウ、題名、見出し、URL の変化を、原因のイベントと一緒に記録する。欄の処理が起こしたのかを見分けるため。
  await trackEffects(page);
  /** 上限で試さなかった欄や、値を変えて試さない部品が残るときは、確かめたことにしない。 */
  let complete = cut === 0 && untried === 0;
  if (untried > 0) {
    notes.push(
      tr(
        `contenteditable の領域と role で作った部品 ${untried} 個は、値を変えて試していないので、3.2.2 は確かめたことにしていません。値を変えただけで状況が変わらないか、確認してください。`,
        `${untried} contenteditable regions and controls built with a role were not tried by changing their value, so 3.2.2 is not counted as checked. Check that changing their value alone does not change the context.`,
      ),
    );
  }
  if (cut > 0) {
    notes.push(
      tr(
        `入力欄は、種類ごとに先頭の ${MAX_INPUT_TARGETS} 個だけを試しました。残りの ${cut} 個は、値を変えて状況が変わらないかを試していないので、3.2.2 は確かめたことにしていません。`,
        `Only the first ${MAX_INPUT_TARGETS} fields of each kind were tried. Whether changing the value of the other ${cut} changes the context was not tried, so 3.2.2 is not counted as checked.`,
      ),
    );
  }
  // 新しい文書を読み込んだ回数。history.pushState で URL だけが変わった場合は数えない。
  let documents = 0;
  page.on("domcontentloaded", () => documents++);
  /**
   * 印の付いた要素がない欄を、同じ場所から探して印を付け直す。欄を描き直すページと、開き直したページで使う。
   * 別の欄が同じ場所に来ていることもあるので、手がかりが同じ欄にだけ付ける。印の付いた要素がある欄の印を返す。
   * 手がかりのない欄と、同じ手がかりの欄がほかにもあるときは、どれがもとの欄か分からないので付けない。
   */
  const remark = (wanted: InputTarget[]): Promise<string[]> =>
    page.evaluate(
      (list) =>
        list
          .filter(({ mark, selector, key }) => {
            if (document.querySelector(`[data-kikori-probe="${mark}"]`)) return true;
            const again = document.querySelector(selector);
            if (!again?.matches("input, select, textarea") || again.hasAttribute("data-kikori-probe") || window.__kikori.fieldKey(again) !== key) return false;
            if (key === "" || Array.from(document.querySelectorAll("input, select, textarea")).some((el) => el !== again && window.__kikori.fieldKey(el) === key)) return false;
            again.setAttribute("data-kikori-probe", mark);
            return true;
          })
          .map((each) => each.mark),
      wanted.map(({ mark, key, info }) => ({ mark, key, selector: info.selector })),
    );
  /**
   * ページが別の文書へ移っていたら、元のページを開き直して印を付け直す。止められなかった移動で使う。
   * 開き直せなかったときは false を返す。
   */
  const recover = async (): Promise<boolean> => {
    if (!(await hold.reopen())) return false;
    try {
      await remark(targets);
      await trackEffects(page);
      // 開き直したページが読み込みの間にウィンドウを開くと、その知らせは遅れて届く。次の欄の結果に混ざらないよう待つ。
      await page.waitForTimeout(300);
      return true;
    } catch {
      return false;
    }
  };
  /** 操作の結果、ページが移動を始めたか、新しいウィンドウが開いたか、別の文書に移ってしまったか */
  const moved = (navBefore: number, popupBefore: number, documentsBefore: number): { navigated: boolean; opened: boolean; left: boolean } => ({
    navigated: navigations.length > navBefore,
    opened: popupCount() > popupBefore,
    left: documents > documentsBefore,
  });
  /** 何もしなくても変わり続けると確かめたもの */
  const restless = new Set<string>();
  /** 何もしないときの様子を見た回数。1 回に 1 秒あまりかかるので、上限を置く。 */
  let idleLooks = 0;
  /**
   * 操作のあとの変化が、操作と関係なく起きたものか。欄の処理が起こしたと記録から分かれば、違う。
   * 分からなければ、何もしないで待ち、同じものがひとりでに変わるかを見る。残り時間を題名や見出しに出すページなどがこれにあたる。
   */
  const changesAlone = async (kind: "title" | "heading" | "url", effects: EffectReport[]): Promise<boolean> => {
    if (effects.some((each) => each.kind === kind && each.from !== null)) return false;
    if (!restless.has(kind) && idleLooks < 3) {
      idleLooks++;
      for (const each of await changesWhenIdle(page, "title", "heading", "url")) restless.add(each);
    }
    return restless.has(kind);
  };
  /** フォーカスを移しただけで状況が変わり、値を変えずに終えた欄の数 */
  let focusStopped = 0;
  /** 欄の処理がタイマーで遅らせた仕事を待った時間の合計 */
  let waited = 0;
  const settle = async (): Promise<void> => {
    const began = Date.now();
    await waitForDelayedWork(page);
    waited += Date.now() - began;
  };
  /** ほかの欄を試したときや、フォーカスを受けたときになくなり、試せなかった欄の数 */
  let gone = 0;
  for (const [index, target] of targets.entries()) {
    // 入力のたびに 1 秒後の自動保存を予約するフォームでは、欄の数だけ待つことになる。
    // 待たずに続けると、遅れて起きたことが次の欄のせいに見えるので、上限を過ぎたら残りは試さない。
    if (waited >= DELAYED_WORK_BUDGET_MS) {
      const rest = targets.length - index;
      complete = false;
      notes.push(
        tr(
          `入力欄の処理がタイマーで遅らせた仕事を待つ時間が、合わせて ${DELAYED_WORK_BUDGET_MS / 1000} 秒を超えたので、残りの ${rest} 個の入力欄は、値を変えて試していません。そのため、3.2.2 は確かめたことにしていません。`,
          `Waiting for work that the handlers of the fields delayed with timers took more than ${DELAYED_WORK_BUDGET_MS / 1000} seconds in all, so the value of the other ${rest} field(s) was not changed and tried. So 3.2.2 is not counted as checked.`,
        ),
      );
      break;
    }
    // 前の欄を試したときになくなった欄は、試せない。ページを開き直すと、ほかの検査が見るページの様子も変わるので、開き直さない。
    if ((await remark([target]).catch(() => [target.mark])).length === 0) {
      complete = false;
      gone++;
      continue;
    }
    // 欄の状態を覚えておき、試したあとで元に戻す。前の欄に入れた値が、次の欄を試すときに残らないようにする。
    await page.evaluate(saveFieldStates).catch(() => undefined);
    await takeEffects(page, "window", "title", "heading", "url");
    const navBefore = navigations.length;
    const popupBefore = popupCount();
    const documentsBefore = documents;
    const urlBefore = page.url();
    let scene = await sceneOf(page, target.mark).catch(() => null);
    let destroyed = false;
    let acted = false;
    let focusMoved = { navigated: false, opened: false, left: false };
    /** フォーカスを移したあと、値を変える前の URL */
    let urlOnFocus = urlBefore;
    /** フォーカスを移したあと、値を変える前に、window.open で開いたウィンドウ */
    let openedOnFocus: EffectReport[] = [];
    /** フォーカスを移したあと、値を変える前に起きた URL の変化 */
    let urlEffects: EffectReport[] = [];
    const any = (change: { navigated: boolean; opened: boolean; left: boolean }): boolean => change.navigated || change.opened || change.left;
    try {
      // 文字の欄は、フォーカスを移してから打つ。ほかの欄も、知らせの候補がまだなければ、フォーカスを受けて現れる説明がないかを先に見る。
      const focusFirst = target.kind === "text" || noNotice(target.notice);
      if (focusFirst) {
        acted = await page.evaluate((mark) => {
          const el = document.querySelector<HTMLElement>(`[data-kikori-probe="${mark}"]`);
          el?.focus();
          return el !== null;
        }, target.mark);
        // フォーカスを移しただけで状況が変わるなら、値を変える前に分かる。
        await settle();
        await page.waitForTimeout(150);
        focusMoved = moved(navBefore, popupBefore, documentsBefore);
        urlOnFocus = page.url();
        openedOnFocus = await takeEffects(page, "window");
        urlEffects = await takeEffects(page, "url");
        await takeEffects(page, "title", "heading");
        if (!any(focusMoved)) {
          // フォーカスを受けた処理が、欄を描き直すか、別の欄に差し替えることがある。文字の欄は、フォーカスのある欄があれば、そこへ打って試せる。
          const found = (await remark([target])).length > 0;
          const replaced = (): boolean => {
            const active = document.activeElement;
            if (!active?.matches("input:not([data-kikori-probe]), textarea:not([data-kikori-probe])")) return false;
            (window as unknown as { __kikoriStandIn?: Element }).__kikoriStandIn = active;
            return true;
          };
          if (!found && !(target.kind === "text" && (await page.evaluate(replaced)))) {
            complete = false;
            gone++;
            continue;
          }
          await lookAgain(target);
          // フォーカスを移しただけで題名などが変わるページがある。値を変えた結果と混ざらないよう、ここからの変化を見る。
          scene = await sceneOf(page, target.mark).catch(() => null);
        }
      }
      if (any(focusMoved) || (focusFirst && !acted)) {
        // 値は変えない。フォーカスで状況が変わったあとでは、値を変えた結果と区別できない。欄がなくなっていれば、打つ先もない。
      } else if (target.kind === "text") await page.keyboard.type(target.value);
      // Playwright の操作は、始まったページ移動の完了を待つ。移動は止めているので、待たずに済むようページ内で値を変える。
      else acted = await page.evaluate(
        ({ mark, kind }) => {
          const el = document.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-kikori-probe="${mark}"]`);
          if (!el) return false;
          if (kind === "select") {
            const select = el as HTMLSelectElement;
            const index = Array.from(select.options).findIndex((o, i) => i !== select.selectedIndex && !o.disabled);
            if (index < 0) return false;
            select.selectedIndex = index;
            select.dispatchEvent(new Event("input", { bubbles: true }));
            select.dispatchEvent(new Event("change", { bubbles: true }));
          } else if (kind === "toggle") {
            el.click();
          } else if (kind === "value") {
            const input = el as HTMLInputElement;
            const before = input.value;
            // 値を 1 段階動かす。端で動かなければ、逆へ動かす。空の日付などで動かせなければ、決まった値を入れる。
            try {
              input.stepUp();
              if (input.value === before) input.stepDown();
            } catch {
              // 段階を持たない種類 (color) と、段階で動かせない値
            }
            let next = input.value;
            input.value = before;
            if (next === before || next === "") {
              const FIXED: Record<string, [string, string]> = {
                date: ["2030-01-15", "2030-01-16"],
                time: ["12:30", "13:30"],
                month: ["2030-01", "2030-02"],
                week: ["2030-W03", "2030-W04"],
                "datetime-local": ["2030-01-15T12:30", "2030-01-16T13:30"],
                color: ["#123456", "#654321"],
              };
              const pair = FIXED[input.type];
              if (!pair) return false;
              next = pair[0] === before ? pair[1] : pair[0];
            }
            // フレームワークが値の変化を見張っていても気づけるよう、要素の種類の setter で値を入れる。
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, next);
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.dispatchEvent(new Event("change", { bubbles: true }));
          }
          return true;
        },
        { mark: target.mark, kind: target.kind },
      );
      if (focusFirst && !any(focusMoved)) {
        // 多くの入力欄は、フォーカスが外れた時点で change イベントを出す。
        // 入力の処理がフォーカスを別の要素へ移していたら、その移動を残すため、外さない。
        await page.evaluate((mark) => {
          const active = document.activeElement as HTMLElement | null;
          const holder = window as unknown as { __kikoriStandIn?: Element };
          const standIn = holder.__kikoriStandIn;
          delete holder.__kikoriStandIn;
          if (active && (active.getAttribute("data-kikori-probe") === mark || active === standIn)) active.blur();
        }, target.mark);
      }
    } catch (error) {
      if (!isNavigationError(error)) throw error;
      destroyed = true;
      acted = true;
    }
    if (!acted) continue;
    // 処理が 1 秒以内のタイマーで遅らせた移動も、この欄の結果として読む。待たずに進むと、次に試す欄のせいに見える。
    await settle();
    await page.waitForTimeout(150).catch(() => undefined);
    // フォーカスを移しただけで状況が変わった欄は、値を変えていない。3.2.2 は、この欄では試していない。
    if (any(focusMoved)) {
      complete = false;
      focusStopped++;
    }

    const after = moved(navBefore, popupBefore, documentsBefore);
    const left = after.left || destroyed;
    // 移動の原因は、移動を始めた処理が受けていたイベントで決める。時間が近いだけでは、たまたま重なったタイマーの移動と区別できない。
    // イベントを受けたのがこの欄だったものだけを、この欄の指摘にする。
    const attempts = navigations.slice(navBefore);
    const own = attempts.filter((each) => each.mark === target.mark);
    const onFocus = own.find((each) => each.trigger === "focus");
    const onBlur = own.find((each) => each.trigger === "blur");
    const byValue = (each: NavigationAttempt): boolean => each.trigger !== null && VALUE_EVENTS.has(each.trigger);
    // 桁ごとに分けた欄のように、入力の途中で次の欄へフォーカスを移す作りでは、残りの文字は次の欄に入る。そこで始まった移動は、入った先の欄の指摘にする。
    // 透明な別の欄に入力させる作りや、打つたびに欄を描き直す作りでは、イベントを受けた欄に印がない。本物の入力を受けた欄なら、いま打っている文字が入った欄なので、試している欄の指摘にする。
    const onValue =
      own.find(byValue) ??
      attempts.find((each) => byValue(each) && targets.some((other) => other.mark === each.mark)) ??
      attempts.find((each) => target.kind === "text" && byValue(each) && each.mark === null && each.typed);
    const changed = (onValue && targets.find((other) => other.mark === onValue.mark)) ?? target;
    // 新しいウィンドウの原因も、開いたときに処理していたイベントで決める。開いた時刻が操作に近いだけでは、タイマーで開いたものと区別できない。
    const openedLater = after.opened && !focusMoved.opened ? await takeEffects(page, "window") : [];
    const ownWindow = (opened: EffectReport[], types: Set<string>): boolean => opened.some((each) => each.from !== null && each.from.mark === target.mark && types.has(each.from.type));
    const windowOnFocus = focusMoved.opened && ownWindow(openedOnFocus, FOCUS_EVENTS);
    if (windowOnFocus || onFocus) {
      const movedTo = onFocus?.url ?? page.url();
      findings.push(movedOnFieldFocus(target.info, windowOnFocus ? null : attemptedMove(movedTo, urlBefore)));
    }
    // フォーカスを外した処理が始めた移動。値を変えた処理 (change) が始めた移動とは、別に分かる。
    if (onBlur) findings.push(...movedOnBlur(target.info, onBlur.url, urlBefore));
    const openedOnValue = after.opened && !focusMoved.opened && ownWindow(openedLater, VALUE_EVENTS);
    // 前の欄に打った文字が入った先の欄として、すでに報告していれば、同じ欄をもう一度は挙げない。
    const repeated = findings.some((each) => each.sc.id === SC.onInput.id && each.selector === changed.info.selector && each.details?.["trigger"] !== "unknown");
    if ((onValue || openedOnValue) && !repeated) {
      if (changed !== target) await lookAgain(changed).catch(() => undefined);
      findings.push(movedOnValue(changed, openedOnValue ? null : onValue!, urlBefore));
    }
    const explained = windowOnFocus || onFocus !== undefined || onBlur !== undefined || onValue !== undefined || openedOnValue;
    if (!explained && (attempts.length > 0 || left || after.opened)) {
      // 欄の処理が始めたとは確かめられなかった移動や、新しいウィンドウ。原因を決められないので、要確認にする。
      const duringFocus = any(focusMoved);
      const last = attempts.at(-1);
      const moveJa = last ? pageAttemptedMove(last.url, urlBefore) : left ? `ページが別の文書へ移りました (いまの URL は ${page.url()})` : "新しいウィンドウが開きました";
      const moveEn = last ? pageAttemptedMove(last.url, urlBefore) : left ? `the page moved to another document (the URL is now ${page.url()})` : "a new window opened";
      findings.push({
        sc: duringFocus ? SC.onFocus : SC.onInput,
        severity: "review",
        selector: target.info.selector,
        message: tr(
          `この欄${duringFocus ? "にフォーカスを移した" : "の値を変えた"}直後に、${moveJa}。欄の処理の中で始まったとは確かめられなかったので、この操作が原因かどうかは分かりません。タイマーで始まったのかもしれません。${duringFocus ? "フォーカスを移した" : "値を変えた"}だけで状況が変わらないか、確認してください。`,
          `Right after ${duringFocus ? "focus moved to this field" : "the value of this field was changed"}, ${moveEn}. kikori could not confirm that this started inside a handler of the field, so it cannot tell whether this action caused it. It may have been started by a timer. Check that ${duringFocus ? "moving focus" : "changing the value"} alone does not change the context.`,
        ),
        details: { text: target.info.text, trigger: "unknown", ...(last || left ? { movedTo: last?.url ?? page.url() } : { opened: true }) },
      });
    } else if (!explained && urlOnFocus.split("#")[0] !== urlBefore.split("#")[0] && !(await changesAlone("url", urlEffects))) {
      // 文書は替わらずに、URL だけが変わった (history.pushState など)。値は、まだ変えていなかった。
      findings.push({
        sc: SC.onFocus,
        severity: "review",
        selector: target.info.selector,
        message: tr(
          `入力欄にフォーカスを移しただけで、文書は替わらないまま、URL が ${urlOnFocus} に変わりました。画面の内容が大きく入れ替わるなら、状況の変化にあたります。フォーカスを移しただけで内容が入れ替わっていないか、確認してください。`,
          `Merely moving focus to the field changed the URL to ${urlOnFocus} while the document stayed the same. If the content of the page changes substantially, that is a change of context. Check that moving focus alone does not replace the content.`,
        ),
        details: { text: target.info.text, trigger: "focus-url", url: urlOnFocus },
      });
    } else if (!explained && page.url().split("#")[0] !== urlOnFocus.split("#")[0] && !(await changesAlone("url", await takeEffects(page, "url")))) {
      findings.push({
        sc: SC.onInput,
        severity: "review",
        selector: target.info.selector,
        message: tr(`値を変えただけで、URL が ${page.url()} に変わりました。画面の内容が大きく入れ替わる場合は、事前に知らせているか確認してください。`, `Merely changing the value changed the URL to ${page.url()}. If the content of the page changes substantially, check that users are told beforehand.`),
        details: { text: target.info.text, url: page.url() },
      });
    }
    // ページを移らずに、内容だけを入れ替えた場合。段階を進める入力や、最後の桁での送信がこれにあたる。
    let replaced = false;
    if (!explained && attempts.length === 0 && !left && scene) {
      const now = await sceneOf(page, target.mark).catch(() => null);
      if (now) {
        const effects = await takeEffects(page, "title", "heading");
        if (now.title !== scene.title && (await changesAlone("title", effects))) now.title = scene.title;
        if (now.heading !== scene.heading && (await changesAlone("heading", effects))) now.heading = scene.heading;
      }
      const change = now ? sceneChange(scene, now) : null;
      if (change) {
        replaced = change.controlGone;
        findings.push({
          sc: SC.onInput,
          severity: "review",
          selector: target.info.selector,
          message: tr(
            `値を変えたあと、ページは移動しないまま、${change.ja}。画面の内容が入れ替わったなら、状況の変化にあたります。送信ボタンを押したときに実行するか、変化が起きることを事前に知らせてください。${target.notice.described ? `この欄には「${target.notice.described}」という説明が結び付いています。` : ""}`,
            `After the value was changed, the page stayed at the same address, but ${change.en}. If the content of the page was replaced, that is a change of context. Run this when a submit button is pressed, or tell users beforehand that the change will happen.${target.notice.described ? ` The field has this description tied to it: "${target.notice.described}".` : ""}`,
          ),
          details: { text: target.info.text, ...change.details, ...(target.notice.described ? { description: target.notice.described } : {}) },
        });
      }
    }
    // 値を元に戻す。戻したときの input と change の処理が別の文書へ移したら、開き直す。
    let restoredAway = false;
    if (!left && !replaced) {
      const documentsBeforeRestore = documents;
      if (await page.evaluate(restoreFieldStates).catch(() => false)) {
        await settle();
        await page.waitForTimeout(150).catch(() => undefined);
        restoredAway = documents > documentsBeforeRestore || (await documentReplaced(page).catch(() => true));
      }
    }
    // 止められずに別のページへ移ってしまったら、元のページを開き直して、残りの欄を続ける。
    // 内容が入れ替わって操作した欄が消えた場合も、残りの欄は消えているかもしれないので、開き直す。
    if (left || replaced || restoredAway) {
      if (!(await recover())) {
        notes.push(
          left || restoredAway
            ? tr("入力欄を試している間にページが移動し、元のページを開き直せなかったため、残りの欄は試していません。", "The page moved away while fields were being tried and could not be reopened, so the remaining fields were not tried.")
            : tr("入力欄を試している間にページの内容が入れ替わり、元のページを開き直せなかったため、残りの欄は試していません。", "The content of the page was replaced while fields were being tried and the page could not be reopened, so the remaining fields were not tried."),
        );
        complete &&= targets.indexOf(target) === targets.length - 1;
        break;
      }
    }
  }
  if (focusStopped > 0) {
    notes.push(
      tr(
        `${focusStopped} 個の入力欄は、フォーカスを移した直後に、ページの移動か新しいウィンドウが起きたので、値を変えて試していません。そのため、3.2.2 は確かめたことにしていません。`,
        `Right after focus moved to ${focusStopped} field(s), the page moved or a new window opened, so their value was not changed and tried. So 3.2.2 is not counted as checked.`,
      ),
    );
  }
  if (gone > 0) {
    notes.push(
      tr(
        `${gone} 個の入力欄は、ほかの欄を試したあとか、フォーカスを受けたあとに、ページから見つからなくなったので、値を変えて試していません。そのため、3.2.2 は確かめたことにしていません。`,
        `${gone} field(s) could no longer be found on the page after another field was tried or after they received focus, so their value was not changed and tried. So 3.2.2 is not counted as checked.`,
      ),
    );
  }
  return { findings, notes, complete };
}

/** 入力欄にフォーカスを移しただけで状況が変わったことの指摘。move は、始まった移動を書いた文。null なら、新しいウィンドウが開いた。 */
function movedOnFieldFocus(info: ElementInfo, move: string | null): Finding {
  return failure({ basis: "operated", confirmed: { changeInFocusHandler: move ?? "new window" } }, {
    sc: SC.onFocus,
    selector: info.selector,
    message: tr(
      `入力欄にフォーカスを移しただけで、${move ?? "新しいウィンドウが開きました"}。フォーカスだけでは状況を変えず、利用者の操作を待ってください。`,
      `Merely moving focus to the field ${move ?? "opened a new window"}. Focus alone must not change the context; wait for the user to act.`,
    ),
    details: { text: info.text, trigger: "focus" },
  });
}

/**
 * 欄の値を変えただけで状況が変わったことの指摘。move は、始まった移動。null なら、新しいウィンドウが開いた。
 */
function movedOnValue(changed: InputTarget, move: NavigationAttempt | null, urlBefore: string): Finding {
  const movedTo = move ? { movedTo: { url: move.url, method: move.method, trigger: move.trigger, target: move.target, held: move.held } } : {};
  // 行き先の分からない履歴の移動 (history.back()) と、読み込み直しも、URL のように書かない。
  // attemptedMove は、いまの言語の文を返す。tr はその言語の側だけを使うので、両方に同じものを入れてよい。
  const whatJa = move ? attemptedMove(move.url, urlBefore) : "新しいウィンドウが開きました";
  const whatEn = move ? attemptedMove(move.url, urlBefore) : "opened a new window";
  const notice = changed.notice;
  // 欄に説明が結び付いていれば、変化を事前に知らせているかもしれない (達成方法 G13)。説明の中身は機械では確かめられないので、要確認にする。
  return (
      notice.described
        ? {
            sc: SC.onInput,
            severity: "review",
            selector: changed.info.selector,
            message: tr(
              `値を変えただけで、${whatJa}。この欄には「${notice.described}」という説明が結び付いています。この説明が、値を変えると何が起きるかを事前に知らせていれば、適合します。知らせていなければ、送信ボタンを押したときに実行してください。`,
              `Merely changing the value ${whatEn}. The field has this description tied to it: "${notice.described}". If it tells users beforehand what changing the value does, this conforms. If not, run this when a submit button is pressed.`,
            ),
            details: { text: changed.info.text, description: notice.described, ...movedTo },
          }
        : notice.nearby === null
          ? // 欄が見えない (閉じたパネルの中など) ので、知らせの候補がないとは言えない。
            {
              sc: SC.onInput,
              severity: "review",
              selector: changed.info.selector,
              message: tr(
                `値を変えただけで、${whatJa}。この欄に結び付いた説明 (aria-describedby など) には、変化を事前に知らせる文章が見つかりませんでした。欄が見えないため、ほかに知らせがないかは確かめていません。欄の近くで、値を変えると何が起きるかを事前に知らせているか確認してください (達成方法 G13)。知らせていなければ、送信ボタンを押したときに実行するか、変化が起きることを事前に知らせてください。`,
                `Merely changing the value ${whatEn}. kikori found no advance notice tied to the field (such as aria-describedby). The field is not visible, so whether any other notice exists was not checked. Check whether text near the field tells users beforehand what changing the value does (technique G13). If there is no such notice, run this when a submit button is pressed, or tell users beforehand that the change will happen.`,
              ),
              details: { text: changed.info.text, ...movedTo },
            }
        : notice.nearby !== ""
          ? // 事前の知らせは、欄に結び付いていなくてもよい。欄の前に置いた文章でも、G13 と 3.2.2 の解説は認めている。
            // 近くの文章が知らせになっているかは機械では確かめられないので、要確認にする。その文章を添える。
            {
              sc: SC.onInput,
              severity: "review",
              selector: changed.info.selector,
              message: tr(
                `値を変えただけで、${whatJa}。この欄に結び付いた説明 (aria-describedby など) には、変化を事前に知らせる文章が見つかりませんでした。欄の前の文章などで、値を変えると何が起きるかを事前に知らせていれば、適合します (達成方法 G13)。欄の近くの文章 (nearbyText) を確認してください。知らせていなければ、送信ボタンを押したときに実行するか、変化が起きることを事前に知らせてください。`,
                `Merely changing the value ${whatEn}. kikori found no advance notice tied to the field (such as aria-describedby). If text before the field, or elsewhere near it, tells users beforehand what changing the value does, this conforms (technique G13). Check the text near the field (nearbyText). If there is no such notice, run this when a submit button is pressed, or tell users beforehand that the change will happen.`,
              ),
              details: { text: changed.info.text, nearbyText: notice.nearby, ...movedTo },
            }
        : notice.unread
          ? // 候補は 1 つもないが、画像、読み取り専用の欄、見えている iframe、閉じた shadow root の中の文章は読まない。読んでいないことを書く。
            {
              sc: SC.onInput,
              severity: "review",
              selector: changed.info.selector,
              message: tr(
                `値を変えただけで、${whatJa}。この欄に結び付いた説明 (aria-describedby など) にも、欄の近くにも、変化を事前に知らせる文章は見つかりませんでした。ただし、近くの画像、読み取り専用の欄、見えている iframe、閉じた shadow root の中の文章は読んでいないため、ほかに知らせがないかは確かめていません。欄の近くで、値を変えると何が起きるかを事前に知らせているか確認してください (達成方法 G13)。知らせていなければ、送信ボタンを押したときに実行するか、変化が起きることを事前に知らせてください。`,
                `Merely changing the value ${whatEn}. kikori found no advance notice tied to the field (such as aria-describedby) or near it. However, text in nearby images and read-only fields, visible iframes or closed shadow roots was not read, so whether any other notice exists was not checked. Check whether text near the field tells users beforehand what changing the value does (technique G13). If there is no such notice, run this when a submit button is pressed, or tell users beforehand that the change will happen.`,
              ),
              details: { text: changed.info.text, ...movedTo },
            }
          : // 知らせになりうる文章が見つからない。何を数えるかは、notice.ts の collectNotices にある。
            // 知らせの置き方 (ツールチップ、欄の下の補足、選択肢の文言など) は決まっておらず、集め漏らすことがあるので、不適合とは言い切らない。
            {
              sc: SC.onInput,
              severity: "review",
              selector: changed.info.selector,
              message: tr(
                `値を変えただけで、${whatJa}。欄の前にも近くにも、変化を事前に知らせていそうな文章は見つかりませんでした (欄の短いラベル、リンクやボタンの短い名前、ふつうの選択肢は数えていません)。ほかの場所にも知らせがないかを確かめてください (達成方法 G13)。なければ、送信ボタンを押したときに実行するか、変化が起きることを事前に知らせてください。`,
                `Merely changing the value ${whatEn}. kikori found no text before or near the field that could tell users about the change beforehand (the field's own short label, short names of links and buttons, and ordinary options are not counted). Check whether the page gives such a notice anywhere else (technique G13). If there is none, run this when a submit button is pressed, or tell users beforehand that the change will happen.`,
              ),
              details: { text: changed.info.text, noticeCandidates: 0, ...movedTo },
            }
  );
}

function boundaryDoubt(doubt: BoundaryDoubt): string {
  switch (doubt) {
    case "inactive":
      return tr("この欄は、aria-disabled や readonly によって操作できない状態かもしれません。操作できない部品は、1.4.11 の対象外です。", " The field may be inactive through aria-disabled or readonly. Inactive components are exempt from 1.4.11.");
    case "content":
      return tr("欄の中に、値、プレースホルダー、選択肢などの表示があります。それが欄の存在を示していれば、境界は必須ではありません。", " The field shows a value, a placeholder or options. If that content shows that the field is there, the boundary is not required.");
    case "label":
      return tr("欄には見えるラベルがあります。ラベルが欄の存在を示していれば、境界は必須ではありません。", " The field has a visible label. If the label shows that the field is there, the boundary is not required.");
    case "wrapper":
      return tr("欄を囲む要素が、枠線や影を持っています。それが欄の範囲を示しているかもしれません。", " An element enclosing the field has a border or a shadow, which may show the extent of the field.");
    case "ua-default":
      return tr("枠線と背景は、ブラウザの既定の見た目のままです。作成者が見た目を変えていない部品は、1.4.11 の対象外です。", " The border and background are the browser's default appearance. Components whose appearance the author has not modified are exempt from 1.4.11.");
    case "nearby":
      return tr("欄の近く (同じ行と、そのすぐ上と下) に、3:1 以上の差がある表示があります。ラベルなど、欄の位置を示すものかもしれません。", " Something near the field (in the same row, or just above or below it) differs by 3:1 or more. It may be a label or something else that shows where the field is.");
    case "unmeasured":
      return tr("欄の周りの画面を測れなかったため、近くに手がかりがないかを確かめられませんでした。", " The area around the field could not be measured, so whether something near it identifies it is unknown.");
  }
}

/**
 * 境界のコントラストが足りない入力欄について、不適合と言い切れない事情が残っていないかを確かめ、doubts に足す。
 *
 * 1.4.11 が求めるのは、部品を見分けるのに欠かせない視覚的な情報のコントラスト。
 * 操作できない部品と、作成者が見た目を変えていない部品は対象外になる。
 * https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html の図 45 は、不適合の例として次の欄を挙げる。
 * ラベルなどの手がかりがなく、薄い枠線だけが存在を示す欄である。
 * 同じ文書の「Boundaries」は、見える内容が部品の存在を示していれば、境界は必須ではないとする。
 * そこで、図 45 と同じ状況だと確かめられたときだけ、不適合にする。
 * 不適合と確かめた欄が enough 件に届いたら、そこで止めて、確かめていない欄を返す。
 */
async function confirmBoundaries(page: Page, controls: StaticReport["lowContrastControls"], enough: number): Promise<StaticReport["lowContrastControls"]> {
  const candidates = controls.filter((control) => control.doubts.length === 0);
  if (candidates.length === 0) return [];
  const authored = await authorStyledBoundaries(page, candidates.map((control) => control.selector)).catch(() => null);
  const scroll = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));
  /** 不適合と確かめた数。enough 件に届いたら、残りは確かめずに返す。 */
  let confirmed = 0;
  let index = 0;
  for (; index < candidates.length && confirmed < enough; index++) {
    const control = candidates[index]!;
    // 作成者の指定が見つからなければ、例外にあたるかもしれない。読み取れなかった場合も同じに扱う。
    if (authored?.[index] !== true) {
      control.doubts.push("ua-default");
      continue;
    }
    const spread = await contrastAround(page, control.selector).catch(() => null);
    if (spread === null) control.doubts.push("unmeasured");
    else if (spread >= 3) control.doubts.push("nearby");
    else confirmed++;
  }
  await page.evaluate(({ x, y }) => window.scrollTo({ left: x, top: y, behavior: "instant" }), scroll).catch(() => undefined);
  return candidates.slice(index);
}

/**
 * 作成者のスタイルが、要素の枠線、背景、appearance のどれかを指定しているかを、要素ごとに返す。
 * 算出された値は既定のスタイルと作成者のスタイルを区別しないので、適用された規則の出どころを読む。
 */
async function authorStyledBoundaries(page: Page, selectors: string[]): Promise<(boolean | null)[]> {
  const BOUNDARY = /^(border|background|appearance$|-webkit-appearance$|all$)/;
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
    const results: (boolean | null)[] = [];
    for (const selector of selectors) {
      const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector }).catch(() => ({ nodeId: 0 }));
      if (!nodeId) {
        results.push(null);
        continue;
      }
      const matched = await cdp.send("CSS.getMatchedStylesForNode", { nodeId });
      const authorStyles = [matched.inlineStyle, ...(matched.matchedCSSRules ?? []).filter((match) => match.rule.origin === "regular").map((match) => match.rule.style)];
      results.push(authorStyles.some((style) => style?.cssProperties.some((property) => BOUNDARY.test(property.name)) ?? false));
    }
    return results;
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}

/**
 * 入力欄とその周りの画面で、いちばん明るい色といちばん暗い色のコントラスト比を返す。測れなければ null を返す。
 * 3:1 に届かなければ、欄の境界も、ラベルやアイコンにあたるものも、はっきりとは見えていない。
 * ラベルは、欄に関連付けられていなくても、見えていれば欄の存在を示す。そこで、ラベルが置かれる場所を広く測る。
 * 横は、画面の幅いっぱい。同じ行の離れた位置にある項目名や説明が入る。
 * 上は、欄の高さの 3 倍 (72px を下限にする)。欄の上に置く項目名や見出しが入る。
 * 下は、欄の高さと同じ (24px を下限にする)。欄の下に置く説明が入る。
 * これらの広さは WCAG の値ではない。広げるほど、不適合と言う場面が減る。
 */
async function contrastAround(page: Page, selector: string): Promise<number | null> {
  const clip = await page.evaluate((target) => {
    const el = document.querySelector(target);
    if (!el) return null;
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    const rect = el.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    // 欄の全体が画面に入っていなければ、測らない。
    if (rect.width <= 0 || rect.height <= 0 || rect.left < 0 || rect.top < 0 || rect.right > vw || rect.bottom > vh) return null;
    // 欄が別の要素に覆われていれば、写るのは欄ではない。
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    if (hit !== el) return null;
    const top = rect.top - Math.max(72, rect.height * 3);
    const bottom = rect.bottom + Math.max(24, rect.height);
    // 測りたい範囲が画面からはみ出し、その先にもページが続いていれば、測らない。横にスクロールするページも同じ。
    const root = document.documentElement;
    if ((top < 0 && window.scrollY > 0) || (bottom > vh && window.scrollY + vh < root.scrollHeight - 1) || root.scrollWidth > vw + 1) return null;
    const y = Math.max(0, Math.floor(top));
    return { x: 0, y, width: vw, height: Math.min(vh, Math.ceil(bottom)) - y };
  }, selector);
  if (!clip) return null;
  const bitmap = decodePng(await page.screenshot({ clip, animations: "disabled", caret: "hide" }));
  const channel = (value: number): number => {
    const s = value / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  let darkest = 1;
  let lightest = 0;
  for (let i = 0; i < bitmap.data.length; i += 4) {
    const luminance = 0.2126 * channel(bitmap.data[i]!) + 0.7152 * channel(bitmap.data[i + 1]!) + 0.0722 * channel(bitmap.data[i + 2]!);
    if (luminance < darkest) darkest = luminance;
    if (luminance > lightest) lightest = luminance;
  }
  return (lightest + 0.05) / (darkest + 0.05);
}

/** ブラウザ側で実行する。外側の変数は参照できない。 */
function collectStatic(): StaticReport {
  const kikori = window.__kikori;

  const parse = (value: string): [number, number, number, number] | null => {
    const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(value);
    if (!m) return null;
    const alpha = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return [Number(m[1]), Number(m[2]), Number(m[3]), alpha];
  };
  const luminance = ([r, g, b]: [number, number, number, number]): number => {
    const channel = (v: number): number => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  };
  const ratio = (a: [number, number, number, number], b: [number, number, number, number]): number => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
    return (hi + 0.05) / (lo + 0.05);
  };
  /** 透明でない背景を持つ、いちばん近い祖先の色。半透明や画像の背景は判定できないので null を返す。 */
  const backgroundOf = (start: Element | null): [number, number, number, number] | null => {
    for (let cur = start; cur; cur = cur.parentElement) {
      const style = getComputedStyle(cur);
      if (style.backgroundImage !== "none") return null;
      const color = parse(style.backgroundColor);
      if (!color) return null;
      if (color[3] === 0) continue;
      return color[3] === 1 ? color : null;
    }
    return [255, 255, 255, 1];
  };

  const lowContrastControls: StaticReport["lowContrastControls"] = [];
  const TEXT_FIELDS = "input:not([type]), input[type='text'], input[type='search'], input[type='email'], input[type='tel'], input[type='url'], input[type='number'], input[type='password'], input[type='date'], select, textarea";
  for (const el of document.querySelectorAll<HTMLInputElement>(TEXT_FIELDS)) {
    if (el.disabled || !kikori.isVisible(el)) continue;
    const style = getComputedStyle(el);
    // 影や輪郭線で境界を示している場合は、ここでは判定しない。
    if (style.boxShadow !== "none" || style.outlineStyle !== "none") continue;
    const around = backgroundOf(el.parentElement);
    const own = backgroundOf(el);
    if (!around || !own) continue;
    const candidates: { color: [number, number, number, number]; label: string }[] = [{ color: own, label: style.backgroundColor }];
    for (const side of ["Top", "Right", "Bottom", "Left"] as const) {
      if (style[`border${side}Style`] === "none" || parseFloat(style[`border${side}Width`]) === 0) continue;
      const color = parse(style[`border${side}Color`]);
      if (color && color[3] === 1) candidates.push({ color, label: style[`border${side}Color`] });
    }
    const best = candidates.map((c) => ({ ...c, ratio: ratio(c.color, around) })).sort((a, b) => b.ratio - a.ratio)[0]!;
    if (best.ratio < 3) {
      const doubts: StaticReport["lowContrastControls"][number]["doubts"] = [];
      if (el.matches(":disabled, [aria-disabled='true'], [inert] *") || el.readOnly) doubts.push("inactive");
      // select と日付の欄は、空でも選択肢や書式を表示する。
      if (el.value !== "" || (el.placeholder ?? "").trim() !== "" || el.matches("select, input[type='date']")) doubts.push("content");
      const labels = [...Array.from(el.labels ?? []), ...kikori.referencedBy(el, "aria-labelledby")];
      if (labels.some((label) => kikori.isVisible(label) && kikori.wordsOf(label).trim() !== "")) doubts.push("label");
      // ほかの操作部品を含まない祖先は、この欄のための入れ物。その枠線や影は、欄の境界の役をしていることがある。
      const CONTROLS = "a[href], button, input:not([type='hidden']), select, textarea, summary, [role='button'], [tabindex]";
      for (let box = el.parentElement; box && box !== document.body && box.querySelectorAll(CONTROLS).length === 1; box = box.parentElement) {
        const boxStyle = getComputedStyle(box);
        const bordered = (["Top", "Right", "Bottom", "Left"] as const).some((side) => boxStyle[`border${side}Style`] !== "none" && parseFloat(boxStyle[`border${side}Width`]) > 0);
        if (bordered || boxStyle.boxShadow !== "none" || boxStyle.outlineStyle !== "none") {
          doubts.push("wrapper");
          break;
        }
      }
      lowContrastControls.push({ ...kikori.describe(el), ratio: best.ratio, boundary: best.label, background: `rgb(${around.slice(0, 3).join(", ")})`, doubts });
    }
  }

  // --- 3.3.8 / 3.3.9: 認知機能のテストの候補 ---
  // 認知機能のテストは、覚える、書き写す、計算する、パズルを解くといった作業を指す。
  // 氏名、メールアドレス、電話番号を入れることは、認知機能のテストに数えない。
  // https://www.w3.org/WAI/WCAG22/Understanding/accessible-authentication-minimum.html
  const collectCognitiveTests = (): CognitiveTest[] => {
    const CAPTCHA_MARKUP =
      "iframe[src*='recaptcha'], iframe[src*='hcaptcha'], iframe[src*='turnstile'], .g-recaptcha, .h-captcha, .cf-turnstile, [class*='captcha' i], [id*='captcha' i], img[alt*='captcha' i]";
    // 「キャプチャ」だけでは、画面の写し (スクリーンキャプチャ) と区別できないので、数えない。
    const CAPTCHA_NAME = [/画像認証|認証画像|キャプチャ認証/, /\bcaptcha\b/i];
    const CAPTCHA_WORDING = [
      ...CAPTCHA_NAME,
      /ロボットではありません|ロボットではない/,
      /画像(の中|内|の|に表示|に書かれ|に見え|で表示)[^。]{0,12}(文字|数字|英数字)/,
      /\bnot a robot\b|\b(prove|verify|confirm) (that )?you(['’]re| are) (a )?human\b|\bare you (a )?human\b/i,
      /\b(type|enter|input|write|copy|retype)\b[^.]{0,30}\b(characters?|letters?|text|numbers?|digits?|code|words?)\b[^.]{0,30}\b(in|from) the (image|picture)\b|\b(image|picture) verification\b|\b(security|verification) image\b/i,
    ];
    // 計算の問い。引き算と割り算の記号は、日付や番号の区切りにも使われるので、等号か疑問符が続くときだけ数える。
    const ARITHMETIC = [
      /\d+\s*[+＋×✕*＊÷]\s*\d+\s*(=|＝|は|の(答|こた)え|[?？])/,
      /\d+\s*[-−－/／xX]\s*\d+\s*(=|＝|[?？])/,
      /\d+\s*(足す|たす|引く|ひく|掛ける|かける|割る|わる)\s*\d+/,
      /\b(\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten)\s+(plus|minus|times|multiplied by|divided by)\s+(\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten)\b/i,
    ];
    // パスワードなどの一部の文字を入れさせる問い (F109)。
    // 「1 文字目は英字」「the first character must be a letter」のような入力の決まりは、問いではないので除く。
    // 英語の first、second、last は氏名や電話番号の欄にも出るので、文字の単位に直接かかるときだけ数える。
    const ORDINAL_EN = "(?:\\d+(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last)";
    const PARTIAL_JA = [/([0-9０-９]+|[一二三四五六七八九十]+)\s*(文字目|桁目|番目の(文字|数字|桁))(?!\s*(は(?!何|なん)|が|から|まで|以降))/];
    const PARTIAL_EN = [
      new RegExp(`\\b${ORDINAL_EN}(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s+or\\s+|\\s*&\\s*)${ORDINAL_EN})*\\s+(?:characters?|letters?|digits?)\\b(?!\\s+(?:must|should|has|have|needs?|cannot|can['’]?t|may|is|are)\\b)`, "i"),
      /\b(characters?|letters?|digits?)\s+\d+(\s*(,\s*(and\s+)?|\s+and\s+|\s*&\s*)\d+)+/i,
    ];
    const SECRET = /パスワード|暗証|合言葉|合い言葉|あいことば|秘密|パスフレーズ|\b(pin|password|passcode|passphrase|passnumber|secret|memorable|security (word|code|number|phrase))\b/i;
    // 「認証」だけでは、製品の認証や規格の認証の話と区別できないので、数えない。
    const AUTH_WORDING = /ログイン|ログオン|サインイン|本人確認|[2２二]\s*(段階|要素)認証|多要素認証|\b(log ?in|log ?on|sign ?in|authenticat\w*|two[- ]factor|2fa|verify your identity)\b/i;
    // 利用者を見分ける項目や、認証と関係のない項目。認知機能のテストに数えない。
    const IDENTIFIER = /user|login|mail|account|name|phone|tel|address|zip|postal|search|keyword|ユーザー|メール|アカウント|会員|番号|店番|名|電話|住所|郵便|検索|キーワード|\bid\b/i;
    // 画像の代替テキストが、コードや文字を表すと述べている。
    const CODE_ALT = /コード|文字|数字|\b(code|characters?|letters?|digits?|verif\w*)\b/i;

    const clean = (value: string | null | undefined): string => (value ?? "").replace(/\s+/g, " ").trim();
    const wordsBy = (el: Element, attribute: string): string => clean(kikori.referencedBy(el, attribute).map((each) => kikori.wordsOf(each)).join(" "));
    const match = (patterns: RegExp[], value: string): string => {
      for (const pattern of patterns) {
        const m = pattern.exec(value);
        if (m) return m[0].slice(0, 60);
      }
      return "";
    };

    const FIELDS = "input:not([type='hidden']):not([type='submit']):not([type='button']):not([type='reset']):not([type='image']):not([type='file']):not([type='radio']), select";
    type Field = HTMLInputElement | HTMLSelectElement;
    const fieldsIn = (root: ParentNode): Field[] => Array.from(root.querySelectorAll<Field>(FIELDS)).filter((el) => !el.disabled && kikori.isVisible(el));

    // 認証の文脈。同じフォームにパスワードなどの欄があれば "field"、ログインの文言だけがあれば "wording" を返す。
    // form 要素などで囲まれていない入力欄は、どこまでが同じフォームか分からないので、文脈なしとする。
    // フォームの外の見出しとタイトルは、フォームが 1 つだけのページで見る。
    type Context = "field" | "wording" | "";
    const pageWording = document.forms.length === 1 ? `${document.title} ${kikori.queryAll("h1").map((el) => kikori.wordsOf(el)).join(" ")}` : "";
    const contextCache = new Map<Element, Context>();
    const authContext = (el: Element): Context => {
      const scope = el.closest("form, [role='form'], dialog, [role='dialog']");
      if (scope === null) return "";
      const cached = contextCache.get(scope);
      if (cached !== undefined) return cached;
      const said = [
        scope.getAttribute("aria-label"),
        wordsBy(scope, "aria-labelledby"),
        ...kikori.flatQuery(scope, "button, input[type='submit'], input[type='button'], legend, h1, h2, h3, h4, h5, h6, [role='heading']").map(
          (item) => `${kikori.wordsOf(item)} ${item.getAttribute("value") ?? ""} ${item.getAttribute("aria-label") ?? ""}`,
        ),
        scope instanceof HTMLFormElement ? pageWording : "",
      ].join(" ");
      const hasField = Array.from(scope.querySelectorAll("input[type='password'], [autocomplete~='current-password'], [autocomplete~='one-time-code'], [autocomplete~='webauthn']")).some((item) =>
        kikori.isVisible(item),
      );
      const found: Context = hasField ? "field" : AUTH_WORDING.test(said) ? "wording" : "";
      contextCache.set(scope, found);
      return found;
    };

    // 入力欄と同じ行にあたる祖先。ほかの入力欄を含まない範囲で、いちばん外側のものを選ぶ。
    const rowOf = (field: Field): Element | null => {
      let row: Element | null = null;
      for (let cur = field.parentElement, depth = 0; cur && depth < 3; cur = cur.parentElement, depth++) {
        if (["FORM", "BODY", "MAIN", "FIELDSET", "SECTION", "ARTICLE", "TABLE", "TBODY"].includes(cur.tagName)) break;
        if (fieldsIn(cur).length !== 1 || cur.querySelector("textarea") !== null) break;
        if (clean(kikori.shownWords(cur)).length > 300) break;
        row = cur;
      }
      return row;
    };
    const altsIn = (root: Element): string =>
      kikori
        .flatQuery(root, "img[alt], [role='img'][aria-label], iframe[title]")
        // 空や空白だけの aria-label は、名前にならないので、title へ進む (accname 1.2)。
        .map((img) => img.getAttribute("alt") ?? (img.getAttribute("aria-label")?.trim() || img.getAttribute("title")) ?? "")
        .join(" ");
    // 入力欄の説明にあたる文言。ラベルが行に含まれるときのように、同じ文言が重なるものは 1 つにまとめる。
    const wordingOf = (field: Field, row: Element | null): string => {
      const parts = [
        ...Array.from(field.labels ?? []).map((label) => `${kikori.shownWords(label)} ${altsIn(label)}`),
        field.getAttribute("aria-label"),
        wordsBy(field, "aria-labelledby"),
        wordsBy(field, "aria-describedby"),
        field.getAttribute("placeholder"),
        field.getAttribute("title"),
        row ? `${kikori.shownWords(row)} ${altsIn(row)}` : "",
      ]
        .map(clean)
        .filter((part) => part !== "");
      return parts.filter((part, index) => !parts.some((other, at) => at !== index && (other.length > part.length || (other.length === part.length && at < index)) && other.includes(part))).join(" ");
    };
    // 文字を読ませる画像でありうる画像。小さなアイコンと、リンクやボタンの中の画像は除く。
    // 代替テキストが別の内容を説明している画像も除く。大きさのしきい値は目安で、WCAG の数値ではない。
    const pictureIn = (root: Element): Element | null =>
      Array.from(root.querySelectorAll("img, canvas")).find((img) => {
        const box = img.getBoundingClientRect();
        if (box.width < 48 || box.height < 16 || !kikori.isVisible(img) || img.closest("a, button") !== null) return false;
        const alt = clean(img.getAttribute("alt") ?? (img.getAttribute("aria-label")?.trim() || (img instanceof HTMLCanvasElement ? kikori.wordsOf(img) : "")));
        return alt === "" || CODE_ALT.test(alt);
      }) ?? null;
    // autocomplete で目的が示された入力欄。section-* などの修飾は除いて見る。
    const purposeOf = (field: Field): string =>
      (field.getAttribute("autocomplete") ?? "")
        .toLowerCase()
        .split(/\s+/)
        .filter((token) => token !== "" && token !== "on" && token !== "off" && !/^(section-.*|shipping|billing|home|work|mobile|fax|pager|webauthn)$/.test(token))
        .join(" ");

    // 一部の文字を求める文言。日本語は、秘密の語か認証の文脈があれば数える。英語は、秘密の語があるときだけ数える。
    const partialIn = (wording: string, context: Context): string => {
      const secret = SECRET.test(wording);
      return (secret || context !== "" ? match(PARTIAL_JA, wording) : "") || (secret ? match(PARTIAL_EN, wording) : "");
    };

    const LIMIT = 20;
    const found: CognitiveTest[] = [];
    const covered: Element[] = [];
    const isCovered = (el: Element): boolean => covered.some((item) => item === el || item.contains(el));
    const add = (el: Element, kind: CognitiveTest["kind"], matched: string, cover: Element | null = null): void => {
      found.push({ ...kikori.describe(el), kind, matched, authContext: authContext(el) !== "" });
      covered.push(el);
      if (cover) covered.push(cover);
    };

    for (const el of document.querySelectorAll(CAPTCHA_MARKUP)) {
      if (found.length >= LIMIT) break;
      if (!isCovered(el)) add(el, "captcha-markup", "");
    }
    // F109 の例のように、枠の説明で一部の文字を求め、文字ごとに入力欄を分けた形。枠をまとめて 1 件にする。
    for (const group of document.querySelectorAll("fieldset")) {
      if (found.length >= LIMIT) break;
      if (isCovered(group) || fieldsIn(group).length === 0) continue;
      const legend = clean(kikori.wordsOf(group.querySelector(":scope > legend")));
      const matched = partialIn(legend, authContext(group));
      if (matched !== "") add(group, "partial-secret", matched);
    }
    for (const field of fieldsIn(document)) {
      if (found.length >= LIMIT) break;
      if (isCovered(field)) continue;
      const row = rowOf(field);
      if (row && covered.some((item) => row.contains(item))) continue;
      const wording = wordingOf(field, row);
      const context = authContext(field);
      const purpose = purposeOf(field);

      // 新しいパスワードや氏名のように、目的が示された欄の説明は、入力の決まりを述べたものとみなす。
      if (purpose === "" || purpose === "current-password" || purpose === "one-time-code") {
        const partial = partialIn(wording, context);
        if (partial !== "") {
          add(field, "partial-secret", partial, row);
          continue;
        }
      }
      const captcha = match(CAPTCHA_WORDING, wording);
      if (captcha !== "") {
        add(field, "captcha-wording", captcha, row);
        continue;
      }
      // 計算の問いは、認証の文脈があるフォームでだけ数える。計算の練習のようなページを候補にしないため。
      const sum = match(ARITHMETIC, wording);
      if (sum !== "" && context !== "") {
        add(field, "arithmetic", sum, row);
        continue;
      }
      // パスワードなどの欄があるフォームで、目的の分からない文字の入力欄の隣に、説明のない画像がある形。
      const plain = field instanceof HTMLInputElement && field.type === "text" && purpose === "";
      if (plain && context === "field" && row && !IDENTIFIER.test(`${field.id} ${field.getAttribute("name") ?? ""} ${wording}`) && pictureIn(row)) {
        add(field, "image-beside-field", "", row);
      }
    }
    // 入力欄と離れた場所にあり、代替テキストなどが CAPTCHA を名乗る画像。
    for (const img of document.querySelectorAll("img[alt], [role='img'][aria-label], iframe[title]")) {
      if (found.length >= LIMIT) break;
      if (isCovered(img) || !kikori.isVisible(img)) continue;
      // 空や空白だけの aria-label は、名前にならないので、title へ進む (accname 1.2)。
      const matched = match(CAPTCHA_NAME, clean(img.getAttribute("alt") ?? (img.getAttribute("aria-label")?.trim() || img.getAttribute("title"))));
      if (matched !== "") add(img, "captcha-wording", matched);
    }
    return found;
  };

  // --- 3.2.2、3.3.8、3.3.9: 開いた shadow root の中の入力欄 ---
  // 入力欄を shadow root の中に置く部品 (デザインシステムの部品など) がある。document.querySelectorAll は shadow root に入らない。
  const FORM_CONTROLS = "select, input:not([type='hidden']):not([type='submit']):not([type='button']):not([type='reset']):not([type='image']):not([type='file']), textarea";
  const CUSTOM_CONTROLS =
    "[role='textbox'], [role='searchbox'], [role='combobox'], [role='listbox'], [role='spinbutton'], [role='slider'], [role='checkbox'], [role='radio'], [role='switch'], [role='menuitemcheckbox'], [role='menuitemradio'], [contenteditable='true'], [contenteditable='']";
  const shadowRoots: ShadowRoot[] = [];
  const collectRoots = (root: Document | ShadowRoot): void => {
    for (const el of root.querySelectorAll("*")) {
      if (!el.shadowRoot) continue;
      shadowRoots.push(el.shadowRoot);
      collectRoots(el.shadowRoot);
    }
  };
  collectRoots(document);
  const inShadowRoots = shadowRoots.flatMap((root) => Array.from(root.querySelectorAll(`${FORM_CONTROLS}, ${CUSTOM_CONTROLS}`)));

  const LIVE = "[role='status'], [role='alert'], [role='log'], [aria-live]:not([aria-live='off']), output";
  const STATUS_NAME = /(^|[-_\s])(toast|snackbar|alert|error|notification|notice|status|flash)([-_\s]|$)/i;
  const statusCandidates = Array.from((document.body ?? document.documentElement).querySelectorAll("*"))
    .filter((el) => STATUS_NAME.test(`${el.id} ${typeof el.className === "string" ? el.className : ""}`))
    .filter((el) => el.closest(LIVE) === null && el.querySelector(LIVE) === null && !["INPUT", "SELECT", "TEXTAREA", "LABEL", "SCRIPT", "STYLE"].includes(el.tagName))
    .slice(0, 30)
    .map(kikori.describe);

  return {
    lowContrastControls,
    // 動画、canvas、GIF は、開いた shadow root の中にあっても明滅しうる。
    hasFlashingMedia: [document, ...shadowRoots].some((root) => root.querySelector("video, canvas, img[src$='.gif' i], img[src*='.gif?' i]") !== null),
    liveRegions: document.querySelectorAll(LIVE).length,
    statusCandidates,
    hasScriptsOrForms: document.scripts.length > 0 || document.querySelector("form, input, select, textarea") !== null,
    hasScripts: document.scripts.length > 0 || Array.from(document.querySelectorAll("*")).some((el) => el.getAttributeNames().some((name) => name.startsWith("on"))),
    draggable: Array.from(document.querySelectorAll("[draggable='true']")).filter((el) => kikori.isVisible(el)).slice(0, 30).map((el) => kikori.selector(el)),
    passwordFields: [...document.querySelectorAll<HTMLInputElement>("input[type='password']"), ...inShadowRoots.filter((el): el is HTMLInputElement => el instanceof HTMLInputElement && el.type === "password")]
      .filter((el) => !el.disabled)
      // 貼り付けを取り消す処理があるかは、ページの処理を動かすので、ここでは調べない (probePaste)。
      .map((el) => ({ ...kikori.describe(el), text: kikori.squeeze(el.labels?.[0] ? kikori.shownWords(el.labels[0]) : el.getAttribute("aria-label"), 80), autocompleteOff: el.getAttribute("autocomplete") === "off", pasteBlocked: false })),
    cognitiveTests: collectCognitiveTests(),
    formControls: document.querySelectorAll(FORM_CONTROLS).length,
    customControls: document.querySelectorAll(CUSTOM_CONTROLS).length,
    shadowControls: inShadowRoots.length,
    frames: document.querySelectorAll("iframe, frame").length + shadowRoots.reduce((sum, root) => sum + root.querySelectorAll("iframe, frame").length, 0),
    newWindowLinks: kikori
      .queryAll<HTMLAnchorElement | HTMLAreaElement>("a[href][target], area[href][target]")
      .filter((el) => {
        // _self、_parent、_top と、同じ名前のフレームは、新しいウィンドウを開かない。名前つきのウィンドウは、最初の 1 回は新しく開く。
        const target = el.target.trim().toLowerCase();
        return target !== "" && target !== "_self" && target !== "_parent" && target !== "_top" && kikori.queryAll(`iframe[name="${CSS.escape(el.target)}"], frame[name="${CSS.escape(el.target)}"]`).length === 0;
      })
      .filter((el) => kikori.isVisible(el))
      // 上限を 1 個超えて集め、超えたかどうかを補足に書く。
      .slice(0, 51)
      .map((el) => {
        // 名前と説明に使われうる文字を、まとめて見る。アイコンの代替テキストも含める。
        const alts = kikori.flatQuery(el, "img[alt], [role='img'][aria-label], svg title").map((img) => img.getAttribute("alt") ?? (img.getAttribute("aria-label")?.trim() || kikori.wordsOf(img)));
        const said = [kikori.wordsOf(el), el.getAttribute("aria-label") ?? "", el.getAttribute("title") ?? "", ...["aria-describedby", "aria-labelledby"].flatMap((name) => kikori.referencedBy(el, name).map((each) => kikori.wordsOf(each))), ...alts].join(" ");
        const warned = /\b(new|separate)\s+(browser\s+)?(window|tab)\b|\bopens?\s+in\s+a\s+new\b|新(しい|規)\s*(ウィンドウ|ウインドウ|タブ|窓)|別(の)?\s*(ウィンドウ|ウインドウ|タブ|窓)|別窓/i.test(said);
        return { ...kikori.describe(el), warned };
      }),
  };
}
