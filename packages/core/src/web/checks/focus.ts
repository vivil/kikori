import { tr } from "../../i18n.js";
import { saveImage } from "../record.js";
import type { Page } from "playwright";
import { assertSupported, closeWebSockets, documentReplaced, holdNavigations, isNavigationError, openedWindows, waitForDelayedWork, withPage } from "../page.js";
import { changedOutsideMotion, decodePng, measureChange, type Bitmap, type ChangeMeasure } from "../pixels.js";
import { failOrReview, failure } from "../../findings.js";
import { SC, summarize, type CheckResult, type Finding, type Unexamined } from "../../types.js";
import type { ElementInfo } from "../helpers.js";
import { collectListeners, collectListenerTypes } from "../listeners.js";
import { findRolelessControls } from "../roleless.js";
import { findPointerOnlyControls } from "../pointerOnly.js";
import { cleanUrl } from "../siteScope.js";
import { changesWhenIdle, takeEffects, trackEffects, type EffectReport } from "../causes.js";
import { movedOnBlur, movedOnFocus, pageAttemptedMove } from "./focusMoves.js";

export interface FocusOptions {
  url: string;
  width?: number;
  height?: number;
  /** Tab キーを押す回数の上限 */
  maxSteps?: number;
  waitForSelector?: string;
  waitMs?: number;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

type FocusState =
  | { kind: "none" }
  | {
      kind: "element";
      /** ページ内で記憶している要素の番号。同じ要素なら同じ番号になる。 */
      index: number;
      revisit: boolean;
      info: ElementInfo;
      isFrame: boolean;
      /** 日付の欄や、操作部品を表示した動画のように、ブラウザが中に複数の Tab の停止位置を作る要素か */
      innerStops: boolean;
      /** 文字入力ができる要素か。キャレットがフォーカスの手がかりになりうる。 */
      editable: boolean;
      /** 要素自体が極小または透明で、見た目は別の要素が担っている */
      visuallyHidden: boolean;
      /** fixed / sticky の中にあり、文書上の位置を比べられない */
      pinned: boolean;
      tabindex: string | null;
      docTop: number;
      docBottom: number;
      /** フォーカス表示を撮影する範囲。画面内に入っていなければ null。 */
      clip: Box | null;
      obscured: "none" | "partial" | "full";
      obscuredBy: string | null;
      /** 重なっている要素が、どの点でも下の要素を塗りつぶしているか。false なら、透けて見えている可能性がある。 */
      obscuredSolid: boolean;
      /** 重なっている要素が、重なった点のどこかで何かを描いているか (半透明の背景も含む)。false なら、何も描かない要素に当たっただけ。 */
      obscuredPaints: boolean;
      /** 重なりのうち、行の高さからはみ出した部分だけに、隣の行の箱がかかっている所があるか */
      obscuredFringe: boolean;
      /** 描いている重なりが、どれも欄と一体の部品と読めるもののとき、その種類。label は欄に結び付いたラベル、padding は欄の余白に収まる部品 */
      obscuredByPart: "label" | "padding" | null;
      outline: string;
      /** outline-offset の値 (px)。負なら、枠が要素の内側に入る。 */
      outlineOffset: number;
      appearance: Appearance;
    };

/** 2.4.13 の判定に使う、フォーカスのない状態の部品の大きさ。面積の単位は CSS ピクセルの 2 乗。 */
interface Appearance {
  /** 太さ 2px の外周の面積。要素のボーダーの外側までを部品の形とみなし、その縁のすぐ内側に引いた線の面積を使う。 */
  required: number;
  /** 部品の見た目が要素の箱より小さい場合の、外周の面積。中身 (文字や画像) の範囲などから求める。required を超えない。 */
  minimum: number;
  /** 面積が足りなくても不適合と言い切れない事情。なければ null。 */
  doubt: "shape" | "not-component" | "sub-component" | "edge" | null;
}

type AppearanceDoubt = NonNullable<Appearance["doubt"]> | "ua-default" | "proxy" | "obscured" | "unconfirmed" | "fringe" | "extent" | "overlap";

interface StaticReport {
  positiveTabindex: ElementInfo[];
  /**
   * doubt があるものは、不適合とは言い切れない。
   * focusable-ancestor: Tab で届く祖先の中にある。negative-tabindex: tabindex が負で、Tab では届かない。
   * owner-not-tabbable: aria-activedescendant で項目を示す入れ物の中にあるが、その入れ物に Tab では届かない。
   */
  unreachableRoles: (ElementInfo & { doubt?: "focusable-ancestor" | "focusable-descendant" | "labelled-control" | "disabled-ancestor" | "negative-tabindex" | "owner-not-tabbable"; ancestor?: string; descendant?: string })[];
  clickOnly: ElementInfo[];
}

interface SequenceEntry {
  step: number;
  selector: string;
  tag: string;
  role: string | null;
  text: string;
}

const MAX_REPORTED = 20;
/** Shift+Tab で戻りながら 2.4.11 を調べる回数の上限 */
const MAX_BACKWARD_STEPS = 60;
const MAX_FRAME_STEPS = 50;
/** ブラウザが中に Tab の停止位置を作る要素 (日付の欄など) で、同じ要素にとどまることを許す回数 */
const MAX_INNER_STEPS = 12;
/** 閉じた Shadow DOM を持つ要素で、同じ要素にとどまることを許す回数。中の部品は外から数えられない。 */
const MAX_CLOSED_STEPS = 50;
/** 検査がキーでモーダルを閉じて、走査を続ける回数の上限。閉じても開き直すページで、走査が長引かないようにする。 */
const MAX_MODAL_CLOSES = 3;

/** 上限で切った指摘についての補足。kind を渡すと、不適合と要確認を別々に切ったことを述べる。 */
function cutNote(sc: string, what: readonly [string, string], count: number, kind?: "fail" | "review"): string {
  const [ja, en] = what;
  if (!kind) return tr(`${sc}: ${ja}は ${count} 件あり、最初の ${MAX_REPORTED} 件だけを報告しています。`, `${sc}: There are ${count} ${en}; only the first ${MAX_REPORTED} are reported.`);
  const [kindJa, kindEn] = kind === "fail" ? ["不適合", "failures"] : ["要確認", "review items"];
  return tr(`${sc}: ${ja}のうち、${kindJa}は ${count} 件あり、最初の ${MAX_REPORTED} 件だけを報告しています。`, `${sc}: Of the ${en}, ${count} are ${kindEn}; only the first ${MAX_REPORTED} are reported.`);
}

export async function checkKeyboardFocus(options: FocusOptions): Promise<CheckResult> {
  assertSupported("check_keyboard_focus");
  const viewport = { width: options.width ?? 1280, height: options.height ?? 720 };
  const maxSteps = options.maxSteps ?? 150;

  return withPage({ ...options, check: "keyboard_focus", viewport, holdMoves: "quiet" }, async (page) => {
    const findings: Finding[] = [];
    const notes: string[] = [];
    const sequence: SequenceEntry[] = [];
    /** sequence の各要素の、ページ内で記憶している番号 */
    const indexes: number[] = [];
    // 照合はセレクターではなく、ページ内で記憶した要素の番号で行う。Shadow DOM の中では、別の要素が同じセレクターになることがある。
    // 結果に出す文字列は、これまでどおりセレクターにする。フォーカスを手放した要素の番号は、順序の番号とは別に数える (describeDroppedFocus)。
    const dropped = new Map<number, string>();
    /** フォーカスを一度手放したが、確かめ直すと手放す作りとは言えなかった要素 (フォーカスが戻った、当て直すと留まった、取り除かれた、無効になった)。不適合にしない。 */
    const notRepeated = new Map<number, string>();
    /** 前へ進んだときに、2.4.11 の隠れを報告した要素の番号 (sequence と同じ番号) */
    const obscuredForward = new Set<number>();
    const startUrl = withoutHash(page.url());
    // フォーカスの処理でページが別の文書へ移ると、移った先では検査を続けられない。移動は止めて、あとで指摘にする。
    // キーを押すとページのスクリプトがサーバーへ書き込むことがあるので、ほかの操作の検査と同じく、GET 以外の要求も止める。
    const hold = await holdNavigations(page, { blockWrites: true });
    // Tab、Esc、矢印などのキーを押す。ページがキー入力を WebSocket でサーバーへ送る作りなら、押したキーが外へ届く。先に閉じておく。
    await closeWebSockets(page);
    const reportedMoves = new Set<string>();
    /**
     * 止めた移動を指摘にする。同じ要素の同じ処理による移動は、何度起きても 1 回だけ報告する。
     * 不適合を含むものと要確認だけのものは、別々に上限で切る。要確認が上限を埋めて、不適合が報告から落ちないようにする。
     */
    const reportMoves = (): void => {
      const counts = { fail: 0, review: 0 };
      for (const attempt of hold.attempts) {
        const key = `${attempt.trigger}|${attempt.target?.selector ?? ""}`;
        if (reportedMoves.has(key)) continue;
        reportedMoves.add(key);
        const moved =
          attempt.trigger === "focus" && attempt.target
            ? [movedOnFocus(attempt.target, attempt.url, startUrl)]
            : attempt.trigger === "blur" && attempt.target
              ? movedOnBlur(attempt.target, attempt.url, startUrl)
              : null;
        const kind = moved?.some((f) => f.severity === "fail") ? "fail" : "review";
        if (++counts[kind] > MAX_REPORTED) continue;
        if (moved) {
          findings.push(...moved);
        } else {
          // フォーカスの処理の外で始まった移動。読み込みのときのタイマーによる移動や、キーの処理による移動がこれにあたる。
          findings.push({
            sc: SC.onFocus,
            severity: "review",
            selector: "html",
            message: tr(
              `キーボードでフォーカスを移している間に、${pageAttemptedMove(attempt.url, startUrl)}。フォーカスの処理の中で始まった移動とは確かめられなかったので、フォーカスが原因かどうかは分かりません。タイマーで始まる移動かもしれません。フォーカスを移しただけで状況が変わらないか、確認してください。`,
              `While focus was being moved with the keyboard, ${pageAttemptedMove(attempt.url, startUrl)}. kikori could not confirm that the move started inside a focus handler, so it cannot tell whether focus caused it. It may be a move started by a timer. Check that moving focus alone does not change the context.`,
            ),
            details: { movedTo: attempt.url, trigger: "unknown" },
          });
        }
      }
      for (const kind of ["fail", "review"] as const) {
        if (counts[kind] > MAX_REPORTED) notes.push(cutNote("3.2.1", ["止めたページの移動", "page moves that were stopped"], counts[kind], kind));
      }
    };
    /**
     * 止められずに別の文書へ移ったあとの結果。移る前に集めた指摘は残す。
     * gaps は、移る前に分かっていた、調べていない範囲 (一巡しなかったときの、届かなかった要素など)。移ったことで捨てない。
     */
    const cutShort = (checked: string[], gaps: Unexamined[] = []): CheckResult => {
      reportMoves();
      const gapIds = new Set(gaps.map((gap) => gap.id));
      return {
        check: "keyboard_focus",
        url: options.url,
        viewport,
        summary: summarize(findings),
        findings,
        checked: checked.filter((id) => !gapIds.has(id)),
        ...(gaps.length > 0 ? { unexamined: gaps } : {}),
        data: {
          completedCycle: false,
          focusableCount: sequence.length,
          sequence,
          ...(initialFocus ? { initialFocus } : {}),
          droppedFocus: [...dropped.values()],
          ...(notRepeated.size > 0 ? { droppedFocusNotRepeated: [...notRepeated.values()] } : {}),
        },
        notes,
      };
    };
    /** 読み込んだときにフォーカスがあった要素のセレクター。なければ null。 */
    let initialFocus: string | null = null;
    /** 失敗の原因が、ページが別の文書へ移ったことか。そうでない失敗は、そのまま投げ直す。 */
    const becauseMoved = async (error: unknown): Promise<void> => {
      if (!(await documentReplaced(page)) && !isNavigationError(error)) throw error;
    };

    const scan = async (): Promise<CheckResult> => {
      let previous: Extract<FocusState, { kind: "element" }> | undefined;
      let frameSteps = 0;
      let innerSteps = 0;
      // スクリプト、動画、GIF などで動き続ける部分があると、フォーカスの有無と関係なく画面が変わる。
      // そうしたページかどうかを、先に 2 枚撮り比べて確かめておく。
      const still = { animations: "disabled", caret: "hide" } as const;
      const before = await page.screenshot(still);
      await page.waitForTimeout(250);
      const ambientMotion = !before.equals(await page.screenshot(still));
      // フォーカスのない画面全体の画像。2.4.13 で撮り直すときに使い回す。
      const wideCache: WideCache = { blurred: null };
      // フォーカスの表示を撮るために、検査は自分でフォーカスを外して戻す。ページがフォーカスの出入りに反応する作りなら、
      // その反応が次の Tab と重ならないよう、戻したあとに落ち着くのを待つ。読み取れなかったときも待つ。
      const focusTypes = await collectListenerTypes(page).catch(() => null);
      const reactsToFocus = !focusTypes || focusTypes.delegated || focusTypes.types.some((type) => FOCUS_EVENTS.test(type));
      let completed = false;
      let backwardJumps = 0;
      let contextChanged = false;
      let popups = 0;
      let handledPopups = 0;
      page.on("popup", () => popups++);
      let lastUrl = startUrl;
      let urlChanges = 0;
      /** フォーカスの移動 (focus-jump) の指摘の数。不適合と要確認を別々に数え、別々に上限で切る。 */
      const jumpCounts = { fail: 0, review: 0 };
      let titleChanges = 0;
      /** フォーカスを受けた要素が、そのまま取り除かれた回数 */
      let removals = 0;
      /** 報告したフォーカスの移動の、元の要素 */
      const jumped = new Set<string>();
      /** 状況の変化にあたるが、原因を記録から決められなかったフォーカスの移動。走査のあとで、もう一度試して確かめる。 */
      const unproven: { jump: FocusJump; step: number; titleBefore: string; titleAfter: string }[] = [];
      /** 原因を記録から決められなかった、URL とタイトルの変化。ひとりでに変わり続けるページかを、走査のあとで確かめる。 */
      const unexplained: { kind: "url" | "title"; finding: Finding }[] = [];
      const addJump = (jump: FocusJump, step: number, titleBefore: string, titleAfter: string): void => {
        if (jumped.has(jump.from.selector)) return;
        jumped.add(jump.from.selector);
        // 不適合と要確認は、別々に上限で切る。タイトルの変化などの要確認が上限を埋めて、不適合が報告から落ちないようにする。
        const finding = focusJumpFinding(jump, step, titleBefore, titleAfter);
        if (++jumpCounts[finding.severity === "fail" ? "fail" : "review"] <= MAX_REPORTED) findings.push(finding);
      };
      const changed = new Set<string>();
      /** 文書は替わらずに、URL かタイトルだけが変わったことの指摘を足す。同じ要素の同じ変化は、何度起きても 1 回だけ報告する。 */
      const addChange = (kind: "url" | "title", finding: Finding): void => {
        const key = `${kind}|${finding.selector}`;
        if (changed.has(key)) return;
        changed.add(key);
        if ((kind === "url" ? ++urlChanges : ++titleChanges) <= MAX_REPORTED) findings.push(finding);
      };
      /**
       * 直前の Tab から起きた変化 (URL、タイトル、フォーカスの移動) を、起こした処理の元のイベントで、どの要素のせいかを決めて指摘にする。
       * フォーカスを受けた処理が起こしたと分かれば、いま着いた要素ではなく、その要素を挙げる。
       * at は、いま着いた要素。arrived は、どれかの要素に着いたか。
       */
      const noteChanges = async (at: string, step: number, titleBefore: string, arrived: boolean): Promise<void> => {
        const effects = await takeEffects(page, "url", "title");
        const byFocus = (each: EffectReport): string | null => (each.from && /^focus(in)?$/.test(each.from.type) ? (each.from.target?.selector ?? null) : null);
        let urlExplained = false;
        for (const each of effects.filter((e) => e.kind === "url")) {
          const next = withoutHash(each.url);
          if (next === lastUrl) continue;
          lastUrl = next;
          const finding = urlFinding(byFocus(each) ?? at, step, each.url);
          if (each.from) {
            urlExplained = true;
            addChange("url", finding);
          } else if (unexplained.length < 100) unexplained.push({ kind: "url", finding });
        }
        // 変化の記録が使えないブラウザでは、URL を比べて見つける。
        const urlNow = withoutHash(page.url());
        if (urlNow !== lastUrl) {
          lastUrl = urlNow;
          unexplained.push({ kind: "url", finding: urlFinding(at, step, page.url()) });
        }
        const { own, current } = await page.evaluate(() => ({ own: window.__kikoriFocusJumps?.take() ?? [], current: window.__kikoriFocusJumps?.current() ?? null })).catch(() => ({ own: [] as FocusJump[], current: null }));
        const titleAfter = await page.title().then((t) => t.trim()).catch(() => titleBefore);
        const jumps = [...own, ...(arrived && current ? [current] : [])].filter((jump) => !urlExplained || movedContext(jump));
        for (const jump of jumps) {
          if (jump.cause === "unknown" && movedContext(jump)) unproven.push({ jump, step, titleBefore, titleAfter });
          else addJump(jump, step, titleBefore, titleAfter);
        }
        const from = new Set(jumps.map((jump) => jump.from.selector));
        for (const each of effects.filter((e) => e.kind === "title")) {
          const cause = byFocus(each);
          if (from.has(cause ?? at)) continue;
          // フォーカスを外した処理などが、タイトルを元に戻しただけなら、変化に数えない。
          if (cause === null && each.title === titleBefore) continue;
          const finding = titleFinding(cause ?? at, step, each.before, each.title);
          if (each.from) addChange("title", finding);
          else if (unexplained.length < 100) unexplained.push({ kind: "title", finding });
        }
      };
      /** 直前の Tab でも、フォーカスを受けた要素が取り除かれた */
      let removedInRow = false;
      let closedSteps = 0;
      /** 閉じた Shadow DOM を持つと分かった要素の番号 */
      const closedHosts = new Set<number>();
      /** 閉じ込めの疑いで走査を止めたことを補足する。 */
      let stopped = false;
      /**
       * 検査がキーでモーダルを閉じた回数が上限に達し、閉じたところで走査を止めた。モーダルは閉じているので、裏のページの要素はまだ調べていない。
       * 「モーダルの中を巡った」とは扱わない。一巡もしていないので、届いていない要素を補足に残す。
       */
      const stoppedAfterClosing = (selector: string): void => {
        stopped = true;
        notes.push(
          tr(
            `2.1.2: 検査がキーでモーダルダイアログを閉じた回数が上限 (${MAX_MODAL_CLOSES} 回) に達したため、${selector} を含むモーダルを閉じたところで Tab キーでの走査を止めました。ダイアログを閉じた後のページの要素は調べていません。`,
            `2.1.2: The check had already closed modal dialogs with a key ${MAX_MODAL_CLOSES} times, so the walk with the Tab key ended when it closed the modal around ${selector}. The elements of the page after the dialog closed were not checked.`,
          ),
        );
      };
      /** 開いているモーダルの中を巡って走査を終えた。モーダルの外に届かないのは意図された動きなので、閉じ込めとはしない。裏のページを見ていないことは、あとで補足する。 */
      let inModal = false;
      /** 検査がキーでモーダルを閉じて、ページの走査を続けた回数 */
      let modalsClosed = 0;
      const stoppedAt = (selector: string): void => {
        stopped = true;
        notes.push(
          tr(
            `2.1.2: ${selector} でフォーカスが先へ進まなくなったので、Tab キーでの走査をそこで止めました。それより後の要素は調べていません。`,
            `2.1.2: Focus stopped moving on at ${selector}, so the walk with the Tab key ended there. Elements after it were not checked.`,
          ),
        );
      };
      /** 調べている間に、止められずに別の文書へ移った。原因を確かめられないので、要確認にする。 */
      const movedAway = (): Finding => ({
        sc: SC.onFocus,
        severity: "review",
        selector: previous?.info.selector ?? "html",
        message: tr(
          `${previous ? `${previous.info.selector} の次の要素` : "最初の要素"}を調べている間に、ページが別の文書へ移りました (いまの URL は ${page.url()})。フォーカスを移したことか、外したことが原因かもしれません。フォーカスだけで状況が変わらないか、確認してください。`,
          `While ${previous ? `the element after ${previous.info.selector}` : "the first element"} was being examined, the page moved to another document (the URL is now ${page.url()}). Moving focus to it or away from it may have caused this. Check that focus alone does not change the context.`,
        ),
        details: { movedTo: page.url(), trigger: "unknown" },
      });
      /** いまの手順で始まった移動のうち、フォーカスの処理が原因と分かっているものがあるか。あれば、その要素を名指しで報告できる。 */
      let attemptsBefore = hold.attempts.length;
      const attributed = (): boolean => hold.attempts.slice(attemptsBefore).some((attempt) => (attempt.trigger === "focus" || attempt.trigger === "blur") && attempt.target !== null);
      // フォーカスを受けた直後に自ら外す要素 (onfocus="blur()" など) は、Tab を押した後に調べてもフォーカスが残っていない。
      // その要素を見落とさないよう、フォーカスを受けた要素を記録し、Tab を押すたびに見る。
      await page.evaluate(recordFocusin);
      // Tab によるスクロールは、scroll-behavior: smooth に従う。30ms 後に測ると、スクロールの途中になり、
      // 2.4.7 の要確認が増え、後ろ向きの 2.4.11 の不適合を見逃す。prefers-reduced-motion は、作者が無条件に指定した smooth を止めない。
      // style 要素は、ページの Content Security Policy (style-src) に止められることがある。スクリプトから作るスタイルシートは対象外なので、そちらを使う (textSpacing.ts と同じ)。
      // 作者が html { scroll-behavior: smooth !important } と書いても負けないよう、:root (html より詳細度が高い) に書き、
      // さらに html 要素の style 属性にも !important で入れる。style 属性の !important は、作者のどの規則の !important にも勝つ。
      await page.evaluate(() => {
        try {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(":root, :root *, :root *::before, :root *::after { scroll-behavior: auto !important; }");
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        } catch {
          // 作れないときも、html 要素の分は下で止める。
        }
        document.documentElement.style.setProperty("scroll-behavior", "auto", "important");
      });
      // 新しいウィンドウ、URL、題名、フォーカスの移動を、原因のイベントと一緒に記録する。フォーカスの処理が起こしたのかを見分けるため。
      await trackEffects(page);
      await page.evaluate(installFocusJump);

      // 読み込んだときにフォーカスがある要素 (autofocus、スクリプトの focus()、showModal() が移した先)。最初の Tab を押す直前に記録する。少し遅れてフォーカスを移すページもあるので、待ったあとで見る。
      // Tab キーはこの要素の次から進むので、文書の終わりのあとで先頭へ戻らないと、この要素とそれより前の要素に届かない。
      initialFocus = await page.evaluate(describeInitialFocus).catch(() => null);
      /** Tab を押した回数。日付の欄の中、閉じた Shadow DOM の中、すぐ外れたフォーカスで押した分は、順序の一覧に入らないので、別に数える。 */
      let presses = 0;
      /**
       * 読み込んだときにフォーカスがあったため、文書の終わりのあとで先頭へ戻って走査を続けたときの、戻る前に調べた要素の数。
       * 戻ったあとで、戻る前に調べた要素に着けば一巡したとみなす。
       */
      let wrapAt: number | undefined;
      /** 先頭へ戻るまでに押した Tab の回数 */
      let wrapPresses = 0;
      /** 先頭へ戻ったあと、戻る前に調べた要素に着いて一巡を終えた。フォーカスは文書の外ではなく、その要素にある。 */
      let endedOnRevisit = false;
      try {
        for (let step = 1; step <= maxSteps; step++) {
          presses = step;
          const titleBefore = await page.evaluate(() => {
            window.__kikoriFocusin?.splice(0);
            window.__kikoriBeforeTab = document.activeElement;
            // Tab を押す前から開いていたダイアログ。フォーカスがその中へ移されても、ダイアログを開いたことにはならない。
            window.__kikoriOpenDialogs = Array.from(document.querySelectorAll("dialog[open], [role='dialog'], [role='alertdialog'], [aria-modal='true']")).filter((dialog) => window.__kikori.isVisible(dialog));
            return document.title.trim();
          });
          await page.keyboard.press("Tab");
          // フォーカスを受け取っただけでページが移動したり、新しいウィンドウが開いたりしないかを見る。
          await page.waitForTimeout(30);
          // 移動は止めているので、ここで文書が替わっているのは、止められなかったとき。
          if (popups > handledPopups) {
            // 新しいウィンドウは、検査がすぐに閉じる。ページそのものは替わらないので、走査は続ける。
            handledPopups = popups;
            const opened = await takeEffects(page, "window");
            const fallback = openedWindows(page).at(-1)?.url ?? "";
            for (const each of opened.length > 0 ? opened : [null]) findings.push(popupFinding(each?.url || fallback, each?.from?.type ?? null, each?.from?.target ?? null, step));
          }
          if (await documentReplaced(page)) {
            contextChanged = true;
            if (!attributed()) findings.push(movedAway());
            break;
          }
          attemptsBefore = hold.attempts.length;
          // 文書は替わらずに、URL だけが変わることがある (history.pushState など)。内容が入れ替わったかは分からないので、走査を続ける。
          const state = await page.evaluate(inspectFocus);
          await noteChanges(state.kind === "element" ? state.info.selector : "html", step, titleBefore, state.kind === "element");

          if (state.kind === "none") {
            const lost = await page.evaluate(describeDroppedFocus);
            // フォーカスを受けた要素が、そのまま文書から取り除かれた (部品の作り直し、タイマーでの描き直しなど)。文書の終わりではない。
            // ブラウザは、取り除かれた位置から次の Tab を続けるので、走査も続ける。続けて起きるときは、どこまで進んだか分からないので止める。
            const removed = lost ? null : await page.evaluate(describeRemovedFocus).catch(() => null);
            if (removed) {
              if (removedInRow) {
                notes.push(
                  tr(
                    `Tab キーを押すたびに、フォーカスを受けた要素が取り除かれたため、走査を ${removed.selector} で止めました。それより後の要素は調べていません。`,
                    `Each Tab press removed the element that had just received focus, so the walk stopped at ${removed.selector}. Elements after it were not checked.`,
                  ),
                );
                stopped = true;
                break;
              }
              removedInRow = true;
              if (++removals <= MAX_REPORTED) findings.push(removedFocusFinding(removed, step));
              continue;
            }
            removedInRow = false;
            if (!lost) {
              // どの要素もフォーカスを受けなかった。最後の要素を過ぎて、文書の外に出たとみなす。
              if (initialFocus && wrapAt === undefined) {
                // 走査は、読み込んだときにフォーカスがあった要素の次から始まった。その要素と、それより前の要素にはまだ届いていない。
                // 次の Tab は文書の先頭から進むので、走査を続ける。見た目の上で上に戻るのは、先頭へ戻ったからなので、前の要素とは比べない。
                wrapAt = sequence.length;
                wrapPresses = step;
                previous = undefined;
                continue;
              }
              completed = true;
              break;
            }
            // 要素がフォーカスを受けた直後に外した。ブラウザは外れた位置から次の Tab を続けるので、走査は止めない。
            // 1 回見ただけでは、部品の作り直しなどで一瞬外れただけのこともある。もう一度フォーカスを当てて、また外れるときだけ不適合にする。
            if (!dropped.has(lost.index) && !notRepeated.has(lost.index)) {
              const verdict = await page.evaluate(confirmDroppedFocus, DROP_CONFIRM_MS).catch(() => "unclear" as const);
              if (verdict === "repeated") {
                dropped.set(lost.index, lost.selector);
                if (dropped.size <= MAX_REPORTED) findings.push(...droppedFocusFindings(lost, verdict === "repeated"));
              } else {
                notRepeated.set(lost.index, lost.selector);
              }
            }
            continue;
          }
          removedInRow = false;
          if (state.isFrame && previous?.index === state.index) {
            // iframe の中を移動している間は、外側からは同じ要素に見える。
            if (++frameSteps > MAX_FRAME_STEPS) {
              notes.push(tr(`${state.info.selector} の中で ${MAX_FRAME_STEPS} 回 Tab を押しても外に出なかったため、検査を打ち切りました。`, `Pressing Tab ${MAX_FRAME_STEPS} times inside ${state.info.selector} did not leave it, so the check was stopped.`));
              stopped = true;
              break;
            }
            continue;
          }
          frameSteps = 0;
          if (previous && previous.index === state.index) {
            if (state.innerStops) {
              // 日付の欄などは、中の部品を Tab で移る間、外側からは同じ要素に見える。中を通り抜けるまで押し続ける。
              if (++innerSteps <= MAX_INNER_STEPS) continue;
              notes.push(
                tr(
                  `${state.info.selector} の中で Tab キーを ${MAX_INNER_STEPS} 回押しても、外に出ませんでした。中の停止位置がそれより多いだけかもしれませんが、閉じ込めの疑いとして調べました。`,
                  `Pressing Tab ${MAX_INNER_STEPS} times inside ${state.info.selector} did not leave it. It may just have more stops inside, but it was checked as a possible trap.`,
                ),
              );
            } else if (closedHosts.has(state.index) || (await hasClosedShadowRoot(page, state.index))) {
              // 閉じた Shadow DOM の中では、フォーカスがどの要素にあっても、外からは持ち主の要素に見える。中を通り抜けるまで押し続ける。
              if (!closedHosts.has(state.index)) {
                closedHosts.add(state.index);
                notes.push(
                  tr(
                    `${state.info.selector} は、閉じた Shadow DOM を持ちます。中の要素は外から見えないので、順序の一覧には含めておらず、フォーカス表示も一つずつは検査していません。`,
                    `${state.info.selector} has a closed Shadow DOM. The elements inside cannot be seen from outside, so they are not listed in the sequence and their focus indicators were not checked one by one.`,
                  ),
                );
              }
              if (++closedSteps <= MAX_CLOSED_STEPS) continue;
              findings.push(closedTrapFinding(state.info.selector));
              stoppedAt(state.info.selector);
              break;
            }
          }
          innerSteps = 0;
          closedSteps = 0;

          if (previous && previous.index === state.index) {
            // Tab を押しても、同じ要素にフォーカスが戻ってくる。
            findings.push(await trapFinding(page, state.info.selector, [state.index], [state.info.selector]));
            stoppedAt(state.info.selector);
            break;
          }

          if (state.revisit && wrapAt !== undefined && indexes.slice(0, wrapAt).includes(state.index)) {
            // 文書の外を通って先頭へ戻り、走査を始めた所まで来た。ブラウザの順序どおりの一巡なので、閉じ込めとは調べない。
            completed = true;
            endedOnRevisit = true;
            break;
          }

          // 前に見たが順序の一覧には入れなかった要素に来ても、輪の始まりが一覧にないので閉じ込めとは言えない。初めての訪問として扱う。
          if (state.revisit && indexes.includes(state.index)) {
            /** モーダルの中を巡っていて、検査が押したキーでモーダルが閉じたか。閉じたなら、ページの残りの走査を続ける。 */
            let closed = false;
            const canClose = modalsClosed < MAX_MODAL_CLOSES;
            // 要素は、セレクターではなく番号で見分ける。Shadow DOM の中の要素は、別の要素でも同じセレクターになることがある。
            if (indexes[0] === state.index) {
              // ブラウザは、最後の要素の次で一度フォーカスを文書の外へ出す (上の kind: "none")。そこを通らずに最初の要素へ戻ったのは、ページが戻したからである。
              // Tab で止まるはずの要素がまだ残っていれば、一巡ではなく、最初の要素を含む領域にフォーカスが閉じ込められている。
              const unreached = await page.evaluate(unreachedTabStops).catch(() => [] as string[]);
              const modal = unreached.length === 0 ? null : await modalFinding(page, state.info.selector, indexes.slice(), sequence.map((s) => s.selector));
              if (modal === "closed" && !canClose) {
                stoppedAfterClosing(state.info.selector);
                break;
              }
              if (modal === "closed") {
                closed = true;
              } else if (unreached.length === 0 || modal === "leaves") {
                // 開いているモーダルの中を巡っていて、閉じる手段もある。モーダルの外に届かないのは、意図された動きである。
                completed = true;
              } else if (modal) {
                findings.push(modal);
                stoppedAt(state.info.selector);
              } else {
                const finding = await trapFinding(page, state.info.selector, indexes.slice(), sequence.map((s) => s.selector), indexes.some((i) => closedHosts.has(i)));
                findings.push({ ...finding, details: { ...finding.details, unreached } });
                stoppedAt(state.info.selector);
              }
            } else {
              const loopStart = indexes.indexOf(state.index);
              const loop = indexes.slice(loopStart);
              const modal = await modalFinding(page, state.info.selector, loop, sequence.slice(loopStart).map((s) => s.selector));
              if (modal === "closed" && !canClose) {
                stoppedAfterClosing(state.info.selector);
                break;
              }
              if (modal === "closed") closed = true;
              else if (modal === null) findings.push(await trapFinding(page, state.info.selector, loop, sequence.slice(loopStart).map((s) => s.selector), loop.some((i) => closedHosts.has(i))));
              else if (modal !== "leaves") findings.push(modal);
              if (modal === "leaves") inModal = true;
              else if (modal !== "closed") stoppedAt(state.info.selector);
            }
            if (!closed) break;
            // 検査が Esc キーなどでモーダルを閉じた。モーダルから離れられるので、閉じ込めとはしない。
            // モーダルの裏にあったページの要素を調べるため、閉じたところから Tab キーでの走査を続ける。
            modalsClosed++;
            previous = undefined;
            continue;
          }

          indexes.push(state.index);
          sequence.push({ step: sequence.length + 1, selector: state.info.selector, tag: state.info.tag, role: state.info.role, text: state.info.text });

          if (state.isFrame) {
            notes.push(tr(`${state.info.selector} は iframe です。中の要素は順序の一覧に含めておらず、フォーカス表示も検査していません。`, `${state.info.selector} is an iframe. Elements inside it are not listed in the sequence and their focus indicators were not checked.`));
          } else {
            const indicator = await inspectIndicator(page, state, ambientMotion, wideCache);
            // 隠れを報告した要素は、戻る向きで重ねて報告しない。番号は内部のものなので、指摘の details には入れず、ここで覚えておく。
            if (indicator.some((f) => f.sc.id === SC.focusNotObscured.id)) obscuredForward.add(state.index);
            findings.push(...indicator);
            if (reactsToFocus) await settleAfterProbe(page, state.index);
          }

          if (previous && !previous.pinned && !state.pinned && !previous.visuallyHidden && !state.visuallyHidden) {
            if (state.docBottom <= previous.docTop - 8 && ++backwardJumps <= MAX_REPORTED) {
              findings.push({
                sc: SC.focusOrder,
                severity: "review",
                selector: state.info.selector,
                message: tr(`フォーカスが見た目の上で前の要素 (${previous.info.selector}) より上に戻ります。意味の通る順序になっているか確認してください。`, `Focus jumps visually back above the previous element (${previous.info.selector}). Check that the order makes sense.`),
                details: { previous: previous.info.selector, text: state.info.text },
              });
            }
          }
          previous = state;
        }

      } catch (error) {
        // フォーカスの表示を調べるために、フォーカスを外したり戻したりする。その間に文書が替わると、問い合わせが失敗する。
        await becauseMoved(error);
        contextChanged = true;
        if (!attributed()) findings.push(movedAway());
      }

      // 上限で切った指摘の数を補足する。
      if (backwardJumps > MAX_REPORTED) notes.push(cutNote("2.4.3", ["フォーカスが見た目の上で前の要素より上に戻る所", "places where focus jumps back above the previous element"], backwardJumps));
      if (removals > MAX_REPORTED) notes.push(cutNote("2.4.3", ["フォーカスを受けてすぐ取り除かれた要素", "elements removed right after they received focus"], removals));

      // 走査が上限まで続いたかは、順序の一覧の長さではなく、Tab を押した回数で決める。
      const exhausted = !completed && !contextChanged && presses >= maxSteps && !stopped && !inModal;
      if (exhausted) {
        notes.push(tr(`Tab キーを ${maxSteps} 回押してもフォーカスが一巡しなかったため、途中で打ち切りました。maxSteps を増やすと続きを検査できます。`, `Focus did not complete a cycle within ${maxSteps} Tab presses, so the check was cut short. Raise maxSteps to continue.`));
      }
      // 一巡しなかったときは、最後に調べた要素より後の要素を見ていない。達成基準の補足に残す。
      const UNEXAMINED_BY_WALK = ["2.1.1", "2.1.2", "2.4.3", "2.4.7", "2.4.11", "2.4.12", "2.4.13", "3.2.1"] as const;
      const gaps: Unexamined[] = [];
      // 開いたままのモーダルの中だけを巡ったときは、その裏のページの要素に Tab キーで届いていない。
      // 裏のページのフォーカス表示、隠れ、順序、キーボードでの操作、閉じ込め、フォーカスを受けたときの状況の変化は、どれも調べていない。モーダルを閉じたあとの状態は、別に確かめる必要がある。
      const behind = contextChanged ? null : await page.evaluate(modalBehind, { walked: indexes.slice() }).catch(() => null);
      if (behind) {
        const what = tr(
          `開いているモーダルダイアログ (${behind}) の中だけを Tab キーで巡ったため、その裏にあるページの要素は調べていません。ダイアログを閉じた状態のページを、別に確かめてください。`,
          `Tab moved only inside the open modal dialog (${behind}), so the elements of the page behind it were not checked. Check the page with the dialog closed separately.`,
        );
        notes.push(what);
        for (const id of UNEXAMINED_BY_WALK) gaps.push({ id, feature: "keyboard_focus", what });
      } else if (!completed && !contextChanged && !inModal && (sequence.length > 0 || exhausted || stopped)) {
        const after = sequence.at(-1)?.selector;
        const base = exhausted
          ? after
            ? tr(
                `Tab キーでの走査を ${maxSteps} 回で打ち切ったため、${after} より後の要素は調べていません。maxSteps を増やすと調べます。`,
                `The walk with the Tab key stopped after ${maxSteps} presses, so elements after ${after} were not checked. Raise maxSteps to check them.`,
              )
            : tr(
                `Tab キーでの走査を ${maxSteps} 回で打ち切ったため、残りの要素は調べていません。maxSteps を増やすと調べます。`,
                `The walk with the Tab key stopped after ${maxSteps} presses, so the remaining elements were not checked. Raise maxSteps to check them.`,
              )
          : after
            ? tr(`Tab キーでの走査が途中で止まったため、${after} より後の要素は調べていません。`, `The walk with the Tab key stopped early, so elements after ${after} were not checked.`)
            : tr("Tab キーでの走査が途中で止まったため、残りの要素は調べていません。", "The walk with the Tab key stopped early, so the remaining elements were not checked.");
        // 走査を読み込んだときのフォーカスの位置から始めたときは、文書の先頭からその要素までにも、届いていない要素が残りうる。
        const what = initialFocus
          ? `${base}${tr(
              `走査は、読み込んだときにフォーカスがあった ${initialFocus} から始めたので、文書の先頭から ${initialFocus} までの要素のうち、まだ届いていないものも調べていません。`,
              ` The walk started from ${initialFocus}, which had focus at load, so the elements from the top of the document up to ${initialFocus} that it had not reached were not checked either.`,
            )}`
          : base;
        // 届いていない要素は、フォーカス表示と隠れ (2.4.7、2.4.11、2.4.12、2.4.13) のほか、順序の飛び (2.4.3)、
        // キーボードでの操作と閉じ込め (2.1.1、2.1.2)、フォーカスを受けたときに状況が変わるか (3.2.1) も調べていない。モーダルの裏の要素と同じ達成基準を挙げる。
        for (const id of UNEXAMINED_BY_WALK) gaps.push({ id, feature: "keyboard_focus", what });
      }
      if (sequence.length === 0 && dropped.size === 0) {
        notes.push(tr("Tab キーでフォーカスできる要素が見つかりませんでした。", "No element could be focused with the Tab key."));
      }
      if (initialFocus) {
        notes.push(
          wrapAt !== undefined
            ? tr(
                `読み込んだときに ${initialFocus} にフォーカスがあったので、Tab キーでの走査はその次の要素から始め、最後の要素のあとは先頭へ戻って続けました。順序の一覧は、着いた順に並んでいます。`,
                `${initialFocus} had focus at load, so the walk with the Tab key started from the element after it and went back to the start after the last element. The sequence lists elements in the order they were reached.`,
              )
            : tr(
                `読み込んだときに ${initialFocus} にフォーカスがあったので、Tab キーでの走査はその次の要素から始めました。`,
                `${initialFocus} had focus at load, so the walk with the Tab key started from the element after it.`,
              ),
        );
      }
      if (dropped.size > 0) {
        notes.push(
          tr(
            `${dropped.size} 個の要素が、フォーカスを受けた直後にそれを外しました。これらは順序の一覧に含めていません。${dropped.size > MAX_REPORTED ? `指摘は最初の ${MAX_REPORTED} 個だけです。` : ""}`,
            `${dropped.size} elements gave up focus as soon as they received it. They are not listed in the sequence.${dropped.size > MAX_REPORTED ? ` Only the first ${MAX_REPORTED} are reported.` : ""}`,
          ),
        );
      }

      if (contextChanged) {
        // 移動した先のページでは検査を続けられない。原因を確かめられなかった変化は、要確認として残す。
        for (const { kind, finding } of unexplained) addChange(kind, finding);
        for (const { jump, step, titleBefore, titleAfter } of unproven) addJump(jump, step, titleBefore, titleAfter);
        notes.push(tr("フォーカスによってページの状況が変わったため、以降の検査を打ち切りました。", "Focus changed the context of the page, so the rest of the check was skipped."));
        return cutShort(["3.2.1"]);
      }

      // 2.4.11: 前へ進む Tab では、要素は画面の下から現れるので、上に固定した要素には隠れない。
      // 上に固定した要素があるページだけ、Shift+Tab で戻りながら、全体が隠れる要素がないかを調べる。
      // 戻る向きの走査は、一巡したあとの、フォーカスが文書の外にある状態から始める。一巡しなかったときは行えない。
      if (!completed && !inModal && sequence.length > 0 && (await hasPinnedOnTop(page).catch(() => false))) {
        notes.push(
          tr(
            "2.4.11 と 2.4.12: Tab キーでフォーカスが一巡しなかったため、Shift+Tab で戻りながら、上に固定した要素に隠れる要素を探す検査は行っていません。",
            "2.4.11 and 2.4.12: Focus did not complete a cycle with the Tab key, so the check that moves back with Shift+Tab to find elements hidden under elements pinned to the top was not run.",
          ),
        );
      }
      /**
       * 戻る向きの走査を途中で終えた。上に固定した要素に隠れるかは、2.4.11 (全体が隠れる) も 2.4.12 (一部でも隠れる) も、戻る向きで調べきっていない。
       * 要素が見つからなくても、確かめたことにしない。
       */
      const backwardCut = (what: string): void => {
        notes.push(what);
        for (const id of ["2.4.11", "2.4.12"]) if (!gaps.some((gap) => gap.id === id)) gaps.push({ id, feature: "keyboard_focus", what });
      };
      if (completed) {
        try {
          // 前へ進んだときに報告した要素は、重ねて報告しない。上限は、戻る向きの指摘だけで、不適合と要確認を別々に数える。
          // 前へ進んだときに報告した要素は、セレクターではなく番号で照合する。同じ id を付け替える部品は、別の要素でも同じセレクターになる。
          const already = new Set<number>(obscuredForward);
          const counts = { fail: 0, review: 0 };
          // 戻る向きの走査は、フォーカスが文書の外にある状態から始める。先頭へ戻ったあとに一巡を終えたときは、フォーカスはまだ要素にある。
          // 上に固定した要素があって戻る向きを調べるときだけ、文書の外に出るまで Tab キーを押し進める。要素はもう調べてあるので、調べ直さない。
          const atRest = !endedOnRevisit || !(await hasPinnedOnTop(page)) || (await tabOutOfDocument(page, wrapPresses + 2));
          if (!atRest) {
            backwardCut(
              tr(
                "2.4.11 と 2.4.12: 一巡を終えたあと、Tab キーでフォーカスを文書の外へ出せなかったため、Shift+Tab で戻りながら、上に固定した要素に隠れる要素を探す検査は行っていません。",
                "2.4.11 and 2.4.12: After the cycle, the Tab key did not move focus out of the document, so the check that moves back with Shift+Tab to find elements hidden under elements pinned to the top was not run.",
              ),
            );
          }
          const backward = atRest ? await walkBackward(page, Math.min(sequence.length, MAX_BACKWARD_STEPS)) : { walked: false, hidden: [] };
          if (backward.walked && sequence.length > MAX_BACKWARD_STEPS) {
            backwardCut(
              tr(
                `2.4.11 と 2.4.12: Shift+Tab で戻りながら隠れを調べたのは、最後の ${MAX_BACKWARD_STEPS} 個の要素だけです。残りの ${sequence.length - MAX_BACKWARD_STEPS} 個は、戻る向きでは調べていません。`,
                `2.4.11 and 2.4.12: Hiding while moving back with Shift+Tab was checked for the last ${MAX_BACKWARD_STEPS} elements only. The other ${sequence.length - MAX_BACKWARD_STEPS} were not checked in that direction.`,
              ),
            );
          }
          for (const hidden of backward.hidden) {
            if (hidden.index >= 0 && already.has(hidden.index)) continue;
            if (hidden.index >= 0) already.add(hidden.index);
            if (++counts[hidden.doubt ? "review" : "fail"] > MAX_REPORTED) continue;
            if (hidden.doubt) {
              findings.push({
                sc: SC.focusNotObscured,
                severity: "review",
                selector: hidden.selector,
                message: obscuredDoubt(hidden.by, hidden.doubt === "focus-change-visible", true),
                details: { text: hidden.text, obscuredBy: hidden.by, direction: "backward", doubt: hidden.doubt },
              });
              continue;
            }
            findings.push(failure({ basis: "operated", confirmed: { hiddenBy: hidden.by, noDoubt: !hidden.doubt } }, {
              sc: SC.focusNotObscured,
              selector: hidden.selector,
              message: tr(
                `Shift+Tab で戻ってこの要素にフォーカスしたとき、要素の全体が別の要素 (${hidden.by}) に隠れています。固定ヘッダーなどの裏に入らないよう、scroll-padding-top などで調整してください。`,
                `When focus moves back to this element with Shift+Tab, the element is entirely hidden behind another element (${hidden.by}). Adjust with scroll-padding-top or similar so it does not go under a fixed header.`,
              ),
              details: { text: hidden.text, obscuredBy: hidden.by, direction: "backward" },
            }));
          }
          for (const kind of ["fail", "review"] as const) {
            if (counts[kind] > MAX_REPORTED) notes.push(cutNote("2.4.11", ["Shift+Tab で戻ったときに全体が隠れる要素", "elements hidden entirely when focus moves back with Shift+Tab"], counts[kind], kind));
          }
        } catch (error) {
          await becauseMoved(error);
          backwardCut(tr("Shift+Tab で戻る間にページが別の文書へ移ったため、戻る向きでの隠れは調べていません。", "The page moved to another document while focus was moved back with Shift+Tab, so hiding in that direction was not checked."));
        }
      }

      // 前へ進む Tab の直後でなく開いたウィンドウ (最後の Tab のあと、モーダルを閉じるキー、Shift+Tab で戻る走査の間など) も、黙って捨てずに報告する。
      // どの Tab で開いたのかは確かめられないので、フォーカスの処理の中で開いた記録があっても不適合にはせず、要確認にする。
      if (popups > handledPopups) {
        handledPopups = popups;
        const opened = await takeEffects(page, "window");
        const fallback = openedWindows(page).at(-1)?.url ?? "";
        for (const each of opened.length > 0 ? opened : [null]) {
          const type = each?.from?.type;
          const finding = popupFinding(each?.url || fallback, null, each?.from?.target ?? null, presses);
          findings.push({ ...finding, details: { ...finding.details, afterWalk: true, ...(type ? { event: type } : {}) } });
        }
      }

      // addEventListener やフレームワーク経由で付けたクリックの処理も、onclick 属性と同じように扱う。
      const clicks = await collectListeners(page, ["click"]).catch(() => null);
      /** 2.1.1 で探しきれなかった部分がある。何も見つからなくても、確かめたことにしない。 */
      const keyboardCut = (what: string): void => {
        if (!gaps.some((gap) => gap.id === "2.1.1")) gaps.push({ id: "2.1.1", feature: "keyboard_focus", what });
      };
      if (!clicks || clicks.truncated) {
        const what = clicks
          ? tr(
              "2.1.1: ページにはクリックの処理が多く、すべては読んでいません。キーボードでフォーカスできない、クリックの処理を持つ要素を見落としているかもしれません。",
              "2.1.1: The page has too many click handlers for all of them to be read. Elements that have a click handler but cannot be focused with the keyboard may have been missed.",
            )
          : tr("イベントリスナーを取得できなかったため、クリックの処理は onclick 属性だけを調べました。", "Event listeners could not be read, so click handlers were checked through the onclick attribute only.");
        notes.push(what);
        keyboardCut(what);
      }
      let report: StaticReport;
      try {
        report = await page.evaluate(collectStatic, [...new Set((clicks?.listeners ?? []).map((l) => l.selector))]);
      } catch (error) {
        await becauseMoved(error);
        notes.push(
          tr(
            "Tab キーでの一巡を終えたあとに、ページが自分から別の文書へ移りました。キーボードで届かない操作部品と、1 以上の tabindex は調べていません。",
            "After the Tab cycle was finished, the page moved to another document by itself. Controls that the keyboard cannot reach and positive tabindex values were not checked.",
          ),
        );
        // 1 以上の tabindex (2.4.3 の順序の飛び) は、ここで集める情報から調べる。集められなかったので、2.4.3 は確かめたことにしない。
        return cutShort(["2.1.2", "2.4.7", "2.4.11", "2.4.12", "2.4.13", "3.2.1"], gaps);
      }
      if (report.positiveTabindex.length > MAX_REPORTED) notes.push(cutNote("2.4.3", ["tabindex に 1 以上の値を持つ要素", "elements with a tabindex of 1 or more"], report.positiveTabindex.length));
      for (const info of report.positiveTabindex.slice(0, MAX_REPORTED)) {
        findings.push({
          sc: SC.focusOrder,
          severity: "review",
          selector: info.selector,
          message: tr("tabindex に 1 以上の値が指定されています。文書の順序より先にフォーカスが移るため、意図した順序か確認してください。", "tabindex has a value of 1 or more. Focus reaches it before document order; check that this order is intended."),
          details: { text: info.text },
        });
      }
      // 不適合と要確認は、別々に上限で切る。負の tabindex などの要確認が上限を埋めて、不適合が報告から落ちないようにする。
      const unreachableFails = report.unreachableRoles.filter((info) => !info.doubt);
      const unreachableReviews = report.unreachableRoles.filter((info) => info.doubt);
      for (const [kind, count] of [
        [tr("不適合", "failures"), unreachableFails.length],
        [tr("要確認", "review items"), unreachableReviews.length],
      ] as const) {
        if (count > MAX_REPORTED) {
          notes.push(
            tr(
              `2.1.1: 部品の role があるのに Tab キーで届かない要素のうち、${kind}は ${count} 件あり、文書の順に最初の ${MAX_REPORTED} 件だけを報告しています。`,
              `2.1.1: Of the elements with a widget role that the Tab key does not reach, ${count} are ${kind}; only the first ${MAX_REPORTED} in document order are reported.`,
            ),
          );
        }
      }
      for (const info of [...unreachableFails.slice(0, MAX_REPORTED), ...unreachableReviews.slice(0, MAX_REPORTED)]) {
        if (info.doubt === "owner-not-tabbable") {
          findings.push({
            sc: SC.keyboard,
            severity: "review",
            selector: info.selector,
            message: tr(
              `role="${info.role}" が付いていて、この要素にはフォーカスできません。aria-activedescendant でこの項目を示す入れ物 (${info.ancestor ?? "不明"}) は、フォーカスはできますが、Tab キーでは届きません。キーボードだけで入れ物に届き、この部品を操作できるか確認してください。`,
              `Has role="${info.role}" and cannot take focus itself. The container that points to it with aria-activedescendant (${info.ancestor ?? "unknown"}) can take focus, but the Tab key does not reach it. Check that the container can be reached with the keyboard alone and that this control can be operated from there.`,
            ),
            details: { text: info.text, doubt: info.doubt, ...(info.ancestor ? { ancestor: info.ancestor } : {}) },
          });
          continue;
        }
        if (info.doubt === "focusable-descendant") {
          findings.push({
            sc: SC.keyboard,
            severity: "review",
            selector: info.selector,
            message: tr(
              `role="${info.role}" が付いていて、この要素には Tab キーで届きませんが、中にある部品 (${info.descendant ?? "不明"}) には届きます。中の部品にフォーカスした状態で、この部品をキーボードだけで操作できるか確認してください。`,
              `Has role="${info.role}" and the Tab key does not reach it, but it does reach a control inside it (${info.descendant ?? "unknown"}). Check that this control can be operated with the keyboard alone while the inner control has focus.`,
            ),
            details: { text: info.text, doubt: info.doubt, ...(info.descendant ? { descendant: info.descendant } : {}) },
          });
          continue;
        }
        if (info.doubt === "labelled-control") {
          findings.push({
            sc: SC.keyboard,
            severity: "review",
            selector: info.selector,
            message: tr(
              `role="${info.role}" が付いた label で、この要素には Tab キーで届きませんが、結び付いた欄 (${info.descendant ?? "不明"}) には届きます。欄にフォーカスした状態で、同じ操作をキーボードだけでできるか確認してください。`,
              `A label with role="${info.role}". The Tab key does not reach it, but it does reach the field it belongs to (${info.descendant ?? "unknown"}). Check that the same action works with the keyboard alone while the field has focus.`,
            ),
            details: { text: info.text, doubt: info.doubt, ...(info.descendant ? { descendant: info.descendant } : {}) },
          });
          continue;
        }
        if (info.doubt === "disabled-ancestor") {
          findings.push({
            sc: SC.keyboard,
            severity: "review",
            selector: info.selector,
            message: tr(
              `role="${info.role}" が付いていて、Tab キーでは届きませんが、aria-disabled="true" の祖先 (${info.ancestor ?? "不明"}) の中にあります。この部品がいま使えないものなら問題ありません。ポインタで操作できるなら、キーボードでも操作できるようにしてください。`,
              `Has role="${info.role}" and the Tab key does not reach it, but it is inside an ancestor with aria-disabled="true" (${info.ancestor ?? "unknown"}). That is fine when the control is unavailable for now. If it works with a pointer, make it work with the keyboard too.`,
            ),
            details: { text: info.text, doubt: info.doubt, ...(info.ancestor ? { ancestor: info.ancestor } : {}) },
          });
          continue;
        }
        if (info.doubt === "focusable-ancestor") {
          findings.push({
            sc: SC.keyboard,
            severity: "review",
            selector: info.selector,
            message: tr(
              `role="${info.role}" が付いていて、この要素にはフォーカスできませんが、フォーカスできる祖先 (${info.ancestor ?? "不明"}) の中にあります。祖先にフォーカスした状態で、この部品をキーボードだけで操作できるか確認してください。`,
              `Has role="${info.role}" and cannot take focus itself, but it is inside an ancestor that can (${info.ancestor ?? "unknown"}). Check that this control can be operated with the keyboard alone while the ancestor has focus.`,
            ),
            details: { text: info.text, doubt: info.doubt, ...(info.ancestor ? { ancestor: info.ancestor } : {}) },
          });
          continue;
        }
        if (info.doubt === "negative-tabindex") {
          findings.push({
            sc: SC.keyboard,
            severity: "review",
            selector: info.selector,
            message: tr(
              `role="${info.role}" と負の tabindex が付いていて、Tab キーでは届きません。スクリプトがフォーカスを移す作りなら問題ありません。キーボードだけでこの部品に届き、操作できるか確認してください。`,
              `Has role="${info.role}" and a negative tabindex, so the Tab key does not reach it. That is fine when a script moves focus to it. Check that this control can be reached and operated with the keyboard alone.`,
            ),
            details: { text: info.text, doubt: info.doubt },
          });
          continue;
        }
        findings.push(failure({ basis: "read", confirmed: { role: info.role, noDoubt: !info.doubt } }, {
          sc: SC.keyboard,
          selector: info.selector,
          message: tr(`role="${info.role}" が付いていますが、Tab キーでフォーカスできません。ネイティブの要素に置き換えるか、tabindex="0" とキー操作を追加してください。`, `Has role="${info.role}" but cannot be focused with the Tab key. Use a native element, or add tabindex="0" and key handling.`),
          details: { text: info.text },
        }));
      }
      if (report.clickOnly.length > MAX_REPORTED) notes.push(cutNote("2.1.1", ["クリックの処理があるのにキーボードでフォーカスできない要素", "elements with a click handler that the keyboard cannot focus"], report.clickOnly.length));
      for (const info of report.clickOnly.slice(0, MAX_REPORTED)) {
        findings.push({
          sc: SC.keyboard,
          severity: "review",
          selector: info.selector,
          message: tr("クリックの処理が付いていますが、キーボードでフォーカスできない要素です。同じ操作をキーボードでも行えるか確認してください。", "Has a click handler but cannot be focused with the keyboard. Check that the same action is available from the keyboard."),
          details: { text: info.text },
        });
      }

      // 4.1.2: tabindex と操作の処理だけで作った、役割のない部品 (失敗例 F59)。
      const roleless = await findRolelessControls(page).catch(() => null);
      if (roleless) {
        findings.push(...roleless.findings);
        notes.push(...roleless.notes);
      }
      // 2.1.1: フォーカスはできるのに、ポインタ専用のイベントの処理しか持たない部品 (失敗例 F54)。
      const pointerOnly = await findPointerOnlyControls(page).catch(() => null);
      if (pointerOnly) {
        findings.push(...pointerOnly.findings);
        notes.push(...pointerOnly.notes);
      }
      const coverage = pointerSearchCoverage(roleless, pointerOnly);
      notes.push(...coverage.notes);
      if (!coverage.keyboardChecked) keyboardCut(coverage.notes.at(-1) ?? "");

      // 走査の終わりに近い所でフォーカスを受けた処理が、タイマーで遅らせた移動も数える。
      await waitForDelayedWork(page);
      const titleNow = await page.title().then((t) => t.trim()).catch(() => "");
      await noteChanges("html", presses, titleNow, false);
      for (const lost of await dropsLater(page)) {
        if ([...dropped.values()].includes(lost.selector)) continue;
        dropped.set(-1 - dropped.size, lost.selector);
        if (dropped.size <= MAX_REPORTED) findings.push(...droppedFocusFindings(lost, true));
      }
      await noteChanges("html", presses, titleNow, false);
      if (unexplained.length > 0) {
        // 原因の分からない変化は、何もしなくても変わり続けるページなら、フォーカスのせいとは言えない。1 回きりなら、確認を求める。
        const idle = await changesWhenIdle(page, "url", "title");
        for (const { kind, finding } of unexplained) if (!idle.has(kind)) addChange(kind, finding);
        for (const kind of idle) {
          const what = kind === "url" ? tr("URL", "URL") : tr("タイトル", "title");
          notes.push(
            tr(
              `3.2.1: このページの${what}は、何も操作しなくても変わり続けます。Tab で進んでいる間の${what}の変化のうち、フォーカスの処理が起こしたと分かるもの以外は、報告していません。`,
              `3.2.1: The ${what} of this page keeps changing without any action. Changes of the ${what} during the walk with Tab are not reported unless a focus handler is known to have made them.`,
            ),
          );
        }
      }
      reportMoves();
      for (const [i, { jump, step, titleBefore, titleAfter }] of unproven.entries()) {
        if (jumped.has(jump.from.selector)) continue;
        const again = i < MAX_JUMP_CONFIRMS && (await confirmJump(page, hold, jump).catch(() => false));
        addJump(again ? { ...jump, cause: "own" } : jump, step, titleBefore, titleAfter);
      }
      for (const kind of ["fail", "review"] as const) {
        if (jumpCounts[kind] > MAX_REPORTED) notes.push(cutNote("3.2.1", ["フォーカスを受けた要素がフォーカスを別の要素へ移したもの", "elements that moved focus on when they received it"], jumpCounts[kind], kind));
      }
      if (urlChanges > MAX_REPORTED) notes.push(cutNote("3.2.1", ["Tab で進んだときの URL の変化", "URL changes on Tab"], urlChanges));
      if (titleChanges > MAX_REPORTED) notes.push(cutNote("3.2.1", ["Tab で進んだときのタイトルの変化", "title changes on Tab"], titleChanges));
      const gapIds = new Set(gaps.map((gap) => gap.id));
      const checked = ["2.1.1", "2.1.2", "2.4.3", "2.4.7", "2.4.11", "2.4.12", "2.4.13", "3.2.1"].filter((id) => !gapIds.has(id));
      return {
        check: "keyboard_focus",
        url: options.url,
        viewport,
        summary: summarize(findings),
        findings,
        checked,
        ...(gaps.length > 0 ? { unexamined: gaps } : {}),
        data: {
          completedCycle: completed,
          focusableCount: sequence.length,
          sequence,
          ...(initialFocus ? { initialFocus } : {}),
          droppedFocus: [...dropped.values()],
          ...(notRepeated.size > 0 ? { droppedFocusNotRepeated: [...notRepeated.values()] } : {}),
        },
        ...(notes.length > 0 ? { notes } : {}),
      };
    };

    try {
      return await scan();
    } catch (error) {
      // ここまでで受け止めていない失敗。Tab キーを押す前に、タイマーなどでページが移った場合がこれにあたる。
      await becauseMoved(error);
      notes.push(
        tr(
          "検査の途中で、ページが自分から別の文書へ移りました。移る前に集めた指摘だけを返します。この検査が調べる達成基準は、確かめていません。",
          "The page moved to another document by itself during the check. Only the findings gathered before the move are returned, and the criteria this check covers were not checked.",
        ),
      );
      return cutShort([]);
    }
  });
}

/** フォーカスを受けた直後に外した要素について、2.1.1、2.4.7、3.2.1 の不適合を作る (WCAG の失敗例 F55)。repeated は、もう一度フォーカスを当てても、また外れたか。 */
function droppedFocusFindings(lost: ElementInfo, repeated: boolean): Finding[] {
  const details = { text: lost.text, technique: "F55" };
  return [
    failure({ basis: "operated", confirmed: { repeated } }, {
      sc: SC.keyboard,
      selector: lost.selector,
      message: tr(
        "Tab キーでフォーカスが来た直後に、フォーカスが外れます (onfocus で blur() を呼ぶなど)。キーボードではこの要素を操作できません。フォーカスを外す処理を取り除いてください。",
        "Focus leaves this element as soon as Tab moves it there, for example because blur() is called on focus. It cannot be operated from the keyboard. Remove the code that takes focus away.",
      ),
      details,
    }),
    failure({ basis: "operated", confirmed: { repeated } }, {
      sc: SC.focusVisible,
      selector: lost.selector,
      message: tr(
        "フォーカスがすぐに外れるため、この要素にフォーカス表示が現れません。",
        "Focus leaves this element at once, so no focus indicator can appear on it.",
      ),
      details,
    }),
    failure({ basis: "operated", confirmed: { repeated } }, {
      sc: SC.onFocus,
      selector: lost.selector,
      message: tr(
        "この要素はフォーカスを受け取っただけで、フォーカスを手放します。利用者が Tab キーのほかに何も操作していないのに、フォーカスの位置が変わります。フォーカスを外す処理を取り除いてください。",
        "Merely receiving focus makes this element give focus up, so the focus position changes with no user action beyond Tab. Remove the code that takes focus away.",
      ),
      details,
    }),
  ];
}

/** 抜け出す方法を試す領域の、要素の数の上限。これより大きい領域では試さない。 */
const MAX_TRAP_SIZE = 10;
/** キーを押してから、フォーカスの位置を読むまでに待つ時間 (ミリ秒)。スクリプトがフォーカスを引き戻すのを待つ。 */
const EXIT_WAIT_MS = 100;
/** End キーを押してから、スクロールが終わるのを待つ時間 (ミリ秒)。なめらかに動くページでも足りる長さにする。 */
const SCROLL_WAIT_MS = 600;
/**
 * キーボードの操作では発生しないイベントと、フォーカスの移動そのもののイベント。
 * ページにある処理がこれらだけなら、スクリプトは押されたキーを知ることができない。
 */
const NOT_FROM_KEYS = /^(focus|blur|focusin|focusout|load|DOMContentLoaded|readystatechange|pageshow|error|resize|wheel|message)$|^(mouse|pointer|touch|animation|transition|device)/;

/**
 * Tab キーで出られない領域について、2.1.2 の指摘を作る。
 *
 * 2.1.2 は、矢印キー、Tab キー、そのほかの標準的な方法で抜けられれば満たされる。
 * それ以外の方法が要るときは、その方法が利用者に知らされていなければならない。
 * https://www.w3.org/WAI/WCAG22/Understanding/no-keyboard-trap.html は、標準的な方法の例に Esc キーを挙げている。
 * そこで、Shift+Tab、Esc、矢印キー、End キーを実際に押して確かめる。
 * どれでも抜けられず、ほかの抜け方が存在しえないときだけ、不適合にする。その場合、知らせるべき方法がそもそもない。
 * ほかの抜け方が存在しえないと言えるのは、次のすべてにあたるとき。
 * ページに、キー入力やクリックを受け取る処理がない。
 * 領域の要素が、キーで変わる値を持たない。値があれば、処理がなくても、スクリプトはフォーカスが離れるときに値を読める。
 * 領域の要素が、押すと別の動きをする要素 (リンクなど) でない。
 */
/**
 * フォーカスが巡っている要素が、開いているモーダルダイアログの中だけにあるときの扱いを決める。
 *
 * モーダルダイアログ (aria-modal="true" のダイアログ、showModal() で開いた dialog) が開いている間、Tab がその中を巡るのは、意図された動きである。
 * 2.1.2 が求めるのは、キーボードでそこから離れられることで、モーダルでは、閉じることがそれにあたる。
 * 部品は押さない。押すと送信や確定が起きうるので、名前と、押しても安全なキーの結果だけで決める。
 * - モーダルの中でなければ null を返す。ふつうの閉じ込めとして調べる。
 * - 閉じられると言えるときは "leaves" を返す。指摘しない。閉じるための部品だと名前から言い切れるとき。モーダルは開いたままである。
 * - Esc などのキーでモーダルが実際に閉じたときは "closed" を返す。指摘しない。
 * - それ以外は、要確認の指摘を返す。「閉じる手段がない」とは、機械的には言い切れない。別のキーや部品で閉じる作りを否定できないからである。
 *   名前が「OK」「完了」のように、閉じるとも進むとも取れる部品しかないときは、その部品を名指しする。
 *   キーでフォーカスが外へ出ても、モーダルが開いたままなら、閉じたとはみなさない。
 */
async function modalFinding(page: Page, selector: string, loop: number[], selectors: string[]): Promise<Finding | "leaves" | "closed" | null> {
  const modal = await page.evaluate(modalAround, loop).catch(() => null);
  if (!modal) return null;
  if (modal.closer?.certain) return "leaves";
  let leftOpenBy: string | null = null;
  // 要素が多すぎるときは、キーを試さない。
  const triedKeys = loop.length <= MAX_TRAP_SIZE;
  if (triedKeys) {
    const probe = await tryStandardExits(page, loop).catch(() => ({ exit: "unknown" as string | null, tried: [] as string[] }));
    if (probe.exit !== null && probe.exit !== "unknown") {
      // フォーカスが外へ出ただけでは足りない。モーダルが閉じたことまで確かめる。
      if (await page.evaluate(modalClosed).catch(() => false)) return "closed";
      leftOpenBy = probe.exit;
    }
  }
  const subject = tr(
    `Tab キーでフォーカスが、開いているモーダルダイアログ (${modal.dialog}) の中を巡っています。モーダルの中を巡ること自体は問題ありません。`,
    `Tab cycles focus inside an open modal dialog (${modal.dialog}). Cycling inside a modal is not a problem in itself.`,
  );
  const about = modal.closer
    ? tr(
        `閉じるための部品だと言い切れるものは見つかりませんでした。「${modal.closer.name}」(${modal.closer.selector}) は、閉じるとも、次へ進むとも取れる名前です。この部品でモーダルを閉じてページに戻れるか、確認してください。`,
        ` No control was found that certainly closes it. "${modal.closer.name}" (${modal.closer.selector}) has a name that may close the dialog or may move on. Check that this control closes the modal and returns to the page.`,
      )
    : tr("閉じるための部品が見つかりませんでした。キーボードで閉じてページに戻れるか、確認してください。", " No control that closes it was found. Check that it can be closed with the keyboard to return to the page.");
  const keys = leftOpenBy
    ? tr(`${leftOpenBy} を押すとフォーカスは外へ出ましたが、モーダルは開いたままでした。`, ` Pressing ${leftOpenBy} moved focus out, but the modal stayed open.`)
    : triedKeys
      ? tr("Esc キーなどを押しても、閉じませんでした。", " Pressing Esc and the other standard keys did not close it either.")
      : "";
  return {
    sc: SC.noKeyboardTrap,
    severity: "review",
    selector,
    message: `${subject}${about}${keys}`,
    details: { loop: selectors, dialog: modal.dialog, ...(modal.closer ? { closer: modal.closer.selector, closerName: modal.closer.name } : {}), ...(leftOpenBy ? { focusLeftBy: leftOpenBy } : {}) },
  };
}

/**
 * ブラウザ側で実行する。巡っている要素がすべて、開いている 1 つのモーダルダイアログの中にあれば、そのダイアログと、閉じるための部品を返す。
 *
 * 閉じるための部品は、名前で 2 つに分ける。
 * - certain: 閉じるための部品だと言い切れる。method="dialog" のフォームを送るボタン。名前が「閉じる」で終わる (「メニューを閉じる」)、
 *   Close か Dismiss だけ、またはそれに閉じる相手が続く (Close dialog)、「キャンセル」や Cancel だけ、「×」だけ、のどれか。「× 閉じる」のように、記号に文字が続く名前は、記号を除いて見る。
 * - certain でない: 閉じるとも、進むとも取れる。「OK」「完了」「戻る」「いいえ」「あとで」と、「注文をキャンセル」や Close account のように、別の操作かもしれない名前。
 * 見つけたダイアログは、キーを押したあとで閉じたかを確かめるために覚えておく (modalClosed)。
 */
function modalAround(loop: number[]): { dialog: string; closer: { selector: string; name: string; certain: boolean } | null } | null {
  const kikori = window.__kikori;
  const seen = window.__kikoriFocus?.seen ?? [];
  const members = loop.map((index) => seen[index]).filter((el): el is Element => el instanceof Element);
  if (members.length === 0) return null;
  const isModal = (el: Element): boolean => {
    if (el instanceof HTMLDialogElement) return el.open && el.matches(":modal");
    const role = (el.getAttribute("role") ?? "").trim().toLowerCase();
    return (role === "dialog" || role === "alertdialog") && el.getAttribute("aria-modal") === "true";
  };
  const around = (el: Element): Element | null => {
    for (let cur: Element | null = el; cur; cur = kikori.flatParent(cur)) if (isModal(cur)) return cur;
    return null;
  };
  const dialog = around(members[0]!);
  if (!dialog || !kikori.isVisible(dialog) || members.some((el) => around(el) !== dialog)) return null;
  (window as unknown as { __kikoriModal?: Element | null }).__kikoriModal = dialog;

  const SYMBOL = /[×✕✖✗╳]/g;
  // 閉じることだけを表す言葉。英語は先頭に、日本語は動詞が後ろに来るので末尾に置かれる。
  // Close は、あとに続く語がないか、閉じる相手 (dialog、menu など) が続くときだけ。「Close account」のような、別の操作の名前は入れない。
  const CERTAIN = /^(close|dismiss)( (this |the )?(dialog|window|modal|menu|panel|pop-?up|message|notification|banner|overlay|drawer|sidebar))?$|^(cancel|キャンセル|取り消し|取り消す|やめる|x)$|(閉じる|とじる)$/i;
  // 閉じるとも、次へ進むとも、何かを取り消すとも取れる言葉。
  const AMBIGUOUS = /^(ok|okay|done|back|got it|no|no thanks|not now|later|cancel|close|dismiss)\b|^(完了|戻る|もどる|いいえ|あとで|了解|わかりました|キャンセル|取り消)|(キャンセル|キャンセルする|取り消す|取り消し|戻る|完了)$/i;
  let ambiguous: { selector: string; name: string; certain: boolean } | null = null;
  for (const el of kikori.flatQuery<HTMLElement>(dialog, "button, [role='button'], a[href], input[type='button'], input[type='submit'], input[type='reset']")) {
    if (el.tabIndex < 0 || el.matches(":disabled") || !kikori.isVisible(el)) continue;
    const name = kikori.nameOf(el);
    const dialogForm = el instanceof HTMLButtonElement || el instanceof HTMLInputElement ? el.getAttribute("formmethod") === "dialog" || (el.form?.getAttribute("method") ?? "").toLowerCase() === "dialog" : false;
    // 記号だけの名前は「閉じる」の記号として読む。記号に文字が続く名前は、文字のほうで決める。
    const words = name.replace(SYMBOL, " ").replace(/\s+/g, " ").trim();
    const symbolOnly = words === "" && name !== "";
    if (dialogForm || symbolOnly || CERTAIN.test(words)) return { dialog: kikori.selector(dialog), closer: { selector: kikori.selector(el), name: name.slice(0, 60), certain: true } };
    if (!ambiguous && AMBIGUOUS.test(words)) ambiguous = { selector: kikori.selector(el), name: name.slice(0, 60), certain: false };
  }
  return { dialog: kikori.selector(dialog), closer: ambiguous };
}

/**
 * ブラウザ側で実行する。走査を終えたときに、開いたままのモーダルダイアログがあり、その外に Tab キーで届いていない要素が残っていれば、そのダイアログを返す。
 * showModal() で開いた dialog は、外の要素をブラウザが操作できなくする。aria-modal="true" のダイアログは、最後に調べた要素を含むものだけを見る。
 * スクリプトが Tab をその中に留めているときにあたる。
 * フォーカスが文書の外へ出たかどうかでは決めない。ダイアログが文書の最後にあると、裏の要素に 1 つも触れないまま、外へ出る。
 */
function modalBehind({ walked }: { walked: number[] }): string | null {
  const kikori = window.__kikori;
  const seenList = window.__kikoriFocus?.seen ?? [];
  const last = walked.length > 0 ? seenList[walked[walked.length - 1]!] : undefined;
  let dialog: Element | null = Array.from(document.querySelectorAll("dialog")).filter((el) => el.open && el.matches(":modal")).at(-1) ?? null;
  if (!dialog && last instanceof Element) {
    for (let cur: Element | null = last; cur; cur = cur.parentElement) {
      const role = (cur.getAttribute("role") ?? "").trim().toLowerCase();
      if ((role === "dialog" || role === "alertdialog") && cur.getAttribute("aria-modal") === "true") {
        dialog = cur;
        break;
      }
    }
  }
  if (!dialog || !kikori.isVisible(dialog)) return null;
  const box = dialog;
  const left = kikori.tabStopsLeft([...seenList, ...(window.__kikoriDropped ?? [])]);
  return left.some((el) => !box.contains(el)) ? kikori.selector(box) : null;
}

/** ブラウザ側で実行する。modalAround が覚えたダイアログが、閉じたか。取り除かれたか、見えなくなったか、dialog の open が外れたとき。 */
function modalClosed(): boolean {
  const dialog = (window as unknown as { __kikoriModal?: Element | null }).__kikoriModal;
  if (!dialog) return false;
  if (!dialog.isConnected) return true;
  if (dialog instanceof HTMLDialogElement && !dialog.open) return true;
  return !window.__kikori.isVisible(dialog);
}

async function trapFinding(page: Page, selector: string, loop: number[], selectors: string[], closedShadow = false): Promise<Finding> {
  const single = loop.length === 1;
  const subject = single
    ? tr("Tab キーを押しても、フォーカスがこの要素から動きません。", "Pressing Tab does not move focus away from this element.")
    : tr(`Tab キーでフォーカスが ${loop.length} 個の要素の間を巡り、ページの残りへ進めません。`, `Tab cycles focus among ${loop.length} elements and cannot reach the rest of the page.`);
  if (loop.length > MAX_TRAP_SIZE) {
    return {
      sc: SC.noKeyboardTrap,
      severity: "review",
      selector,
      message: `${subject}${tr("モーダルダイアログのように意図した挙動であれば、Esc キーなどで抜けられるか確認してください。", " If this is intended, as in a modal dialog, check that Esc or another key leaves it.")}`,
      details: { loop: selectors },
    };
  }

  const probe = await tryStandardExits(page, loop).catch(() => ({ exit: "unknown", tried: [] as string[] }));
  const details = { loop: selectors, exit: probe.exit, tried: probe.tried };
  if (probe.exit !== null) {
    return {
      sc: SC.noKeyboardTrap,
      severity: "review",
      selector,
      message:
        probe.exit === "unknown"
          ? `${subject}${tr("抜け出す方法を試している間にページが変わったため、確かめられませんでした。別のキーで抜けられるか、その方法が利用者に伝わっているか確認してください。", " The page changed while ways out were being tried, so this could not be confirmed. Check that another key lets users leave, and that they are told how.")}`
          : `${subject}${tr(`${probe.exit} を押すと、フォーカスは外へ移りました。この方法で利用者がページの残りへ進めるか確認してください。`, ` Pressing ${probe.exit} moved focus out. Check that this lets users reach the rest of the page.`)}`,
      details,
    };
  }

  const tried = probe.tried.join(tr("、", ", "));
  const doubts: string[] = [];
  // 閉じた Shadow DOM の中は外から見えない。中の要素の数も、中でフォーカスがどこにあるかも分からないので、試した回数が足りないかもしれない。
  if (closedShadow) doubts.push(tr("この中には、閉じた Shadow DOM を持つ要素があります。その中の要素は外から見えないので、中を進んでいるだけかもしれません。", "Some of these elements have a closed Shadow DOM. The elements inside cannot be seen from outside, so focus may just be moving through them."));
  const nature = await page.evaluate(describeTrap, loop).catch(() => null);
  const listeners = await collectListenerTypes(page).catch(() => null);
  if (!nature || !listeners) {
    doubts.push(tr("ページにあるイベントの処理を読み取れませんでした。", "The event handlers on the page could not be read."));
  } else {
    if (listeners.delegated || listeners.types.some((type) => !NOT_FROM_KEYS.test(type))) doubts.push(tr("ページは、キー入力やクリックを受け取る処理を持っています。", "The page has handlers that receive key presses or clicks."));
    if (nature.stateful) doubts.push(tr("この中には、入力欄、チェックボックス、スクロールする領域のように、キーで値や位置が変わる要素があります。値や位置によってフォーカスを放す作りかもしれません。", "Some of these elements, such as fields, checkboxes or scrolling areas, hold a value or a position that keys change. Focus may be released depending on it."));
    if (nature.activatable) doubts.push(tr("この中には、リンクやフォームの部品のように、押すと別の動きをする要素があります。", "Some of these elements, such as links or form controls, do something else when activated."));
    if (nature.accesskey) doubts.push(tr("ページには accesskey 属性があります。", "The page uses the accesskey attribute."));
  }
  if (doubts.length > 0) {
    return {
      sc: SC.noKeyboardTrap,
      severity: "review",
      selector,
      message: `${subject}${tr(
        `${tried} を試しても、フォーカスは外へ出ませんでした。${doubts.join("")}このため、ほかの操作で抜けられる可能性が残ります。その方法があり、利用者に知らされているかを確認してください。どちらかが欠けていれば不適合です。`,
        ` Trying ${tried} did not move focus out. ${doubts.join(" ")} So another way out may exist. Check that there is one and that users are told about it; if either is missing, this fails.`,
      )}`,
      details: closedShadow ? { ...details, doubt: "closed-shadow-root" } : details,
    };
  }
  return failure({ basis: "operated", confirmed: { triedWaysOut: probe.tried, noOtherWay: doubts.length === 0 } }, {
    sc: SC.noKeyboardTrap,
    selector,
    message: `${subject}${tr(
      `${tried} を試しても、フォーカスは外へ出ませんでした。ページにはキー入力やクリックを受け取る処理がなく、${single ? "この要素" : "これらの要素"}はキーで変わる値も持ちません。このため、ほかのキーで抜ける方法もありません。フォーカスを引き戻す処理を取り除いてください。時間がたつと引き戻しが止まるかどうかは、確かめていません。`,
      ` Trying ${tried} did not move focus out. The page has no handler that receives key presses or clicks, and ${single ? "this element holds" : "these elements hold"} no value that a key changes, so no other key can free focus either. Remove the code that pulls focus back. Whether the pulling back stops by itself after a while was not checked.`,
    )}`,
    details,
  });
}

/**
 * 閉じた Shadow DOM を持つ要素の中で、上限まで Tab を押してもフォーカスが外へ出ないときの、2.1.2 の要確認。
 * 中の要素は外から見えないので、中を進んでいるのか、同じ所に閉じ込められているのかを決められない。
 */
function closedTrapFinding(selector: string): Finding {
  return {
    sc: SC.noKeyboardTrap,
    severity: "review",
    selector,
    message: tr(
      `Tab キーを ${MAX_CLOSED_STEPS} 回押しても、フォーカスは、閉じた Shadow DOM を持つこの要素の中にとどまっています。中の要素は外から見えないので、中を進んでいるのか、閉じ込められているのかを決められません。Tab キーなどの標準的な方法で、この要素の外へ出られるか確認してください。`,
      `After ${MAX_CLOSED_STEPS} presses of Tab, focus is still inside this element, which has a closed Shadow DOM. The elements inside cannot be seen from outside, so it cannot be told whether focus is moving through them or is trapped. Check that Tab or another standard way leaves the element.`,
    ),
    details: { loop: [selector], doubt: "closed-shadow-root" },
  };
}

/**
 * 記憶した番号の要素が、閉じた Shadow DOM を持つかを返す。ページの中からは shadowRoot が null に見えるので、
 * Chromium のデバッグ用プロトコルで、要素の Shadow DOM の種類を読む。
 */
async function hasClosedShadowRoot(page: Page, index: number): Promise<boolean> {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { result } = await cdp.send("Runtime.evaluate", { expression: `window.__kikoriFocus?.seen[${index}] ?? null` });
    if (!result.objectId) return false;
    const { node } = await cdp.send("DOM.describeNode", { objectId: result.objectId, depth: 1, pierce: false });
    return (node.shadowRoots ?? []).some((root) => root.shadowRootType === "closed");
  } catch {
    return false;
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}

/**
 * 新しいウィンドウが開いたことを、3.2.1 の指摘にする。
 * フォーカスを受けた処理の中で開いたときだけ、不適合にする。フォーカスを外した処理の中で開いたときは、
 * 止めた移動と同じく (movedOnBlur)、3.2.1 にあたるかの確認を求める。それ以外 (タイマーなど) は、原因が分からないので要確認にする。
 */
function popupFinding(url: string, type: string | null, target: ElementInfo | null, step: number): Finding {
  const trigger = type === "focus" || type === "focusin" ? "focus" : type === "blur" || type === "focusout" ? "blur" : "unknown";
  const where = url || tr("URL 不明", "unknown URL");
  if (trigger === "focus" && target) {
    return failure({ basis: "operated", confirmed: { openedInHandler: trigger === "focus", target: target.selector } }, {
      sc: SC.onFocus,
      selector: target.selector,
      message: tr(
        `この要素にフォーカスを移しただけで、新しいウィンドウ (${where}) が開きました。フォーカスだけでは状況を変えず、利用者の操作を待ってください。`,
        `Merely moving focus to this element opened a new window (${where}). Focus alone must not change the context; wait for the user to act.`,
      ),
      details: { text: target.text, tabCount: step, trigger, movedTo: url },
    });
  }
  if (trigger === "blur" && target) {
    return {
      sc: SC.onFocus,
      severity: "review",
      selector: target.selector,
      message: tr(
        `この要素からフォーカスを外すと、新しいウィンドウ (${where}) が開きました。3.2.1 が対象にするのは、要素がフォーカスを受け取ったときの変化です。次の要素がフォーカスを受け取ったときの変化として 3.2.1 にあたるかを、確認してください。`,
        `Moving focus away from this element opened a new window (${where}). 3.2.1 is about a change when a component receives focus. Check whether this counts as one, since the next element receives focus at that moment.`,
      ),
      details: { text: target.text, tabCount: step, trigger, movedTo: url },
    };
  }
  return {
    sc: SC.onFocus,
    severity: "review",
    selector: target?.selector ?? "html",
    message: tr(
      `キーボードでフォーカスを移している間に、新しいウィンドウ (${where}) が開きました。フォーカスの処理の中で開いたとは確かめられなかったので、フォーカスが原因かどうかは分かりません。タイマーで開いたのかもしれません。フォーカスを移しただけで新しいウィンドウが開かないか、確認してください。`,
      `While focus was being moved with the keyboard, a new window opened (${where}). kikori could not confirm that it was opened inside a focus handler, so it cannot tell whether focus caused it. A timer may have opened it. Check that moving focus alone does not open a new window.`,
    ),
    details: { tabCount: step, trigger: "unknown", movedTo: url, ...(type ? { event: type } : {}) },
  };
}

/**
 * 標準的な方法で領域から抜けられるかを、実際にキーを押して確かめる。抜けられたら、そのキーを返す。
 * フォーカスがブラウザの側 (アドレスバーなど) へ出た場合も、抜けられたとみなす。ページはそこからフォーカスを引き戻せない。
 */
async function tryStandardExits(page: Page, loop: number[]): Promise<{ exit: string | null; tried: string[] }> {
  const tried: string[] = [];
  const press = async (key: string, label = key): Promise<boolean> => {
    if (!tried.includes(label)) tried.push(label);
    await page.keyboard.press(key);
    await page.waitForTimeout(EXIT_WAIT_MS);
    return page.evaluate(leftTrap, loop);
  };
  await page.evaluate(() => window.__kikoriBlurOut?.splice(0));
  // 領域のどの要素から押しても出られないことを確かめるため、要素の数より 1 回多く押す。
  const rounds = loop.length + 1;
  for (let i = 0; i < rounds; i++) if (await press("Tab")) return { exit: "Tab", tried };
  for (let i = 0; i < rounds; i++) if (await press("Shift+Tab")) return { exit: "Shift+Tab", tried };
  if (await press("Escape")) return { exit: "Escape", tried };
  // Esc を押したあとの Tab でだけ抜けられる作りもある (コードエディターなど)。
  for (let i = 0; i < rounds; i++) if (await press("Tab", "Escape → Tab")) return { exit: "Escape → Tab", tried };
  await page.keyboard.press("Escape");
  for (let i = 0; i < rounds; i++) if (await press("Shift+Tab", "Escape → Shift+Tab")) return { exit: "Escape → Shift+Tab", tried };
  for (let i = 0; i < loop.length; i++) {
    for (const arrow of ["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"]) if (await press(arrow)) return { exit: arrow, tried };
    // 領域の次の要素へ移って、そこでも矢印キーを試す。
    if (loop.length > 1 && (await press("Tab"))) return { exit: "Tab", tried };
  }
  // スクリプトは、キーの処理がなくても、フォーカスが離れるときにページのスクロール位置を読める。
  // 末尾まで読むと放す作りを見落とさないよう、End キーで末尾へ送ってから、もう一度試す。
  if (await page.evaluate(() => (document.scrollingElement?.scrollHeight ?? 0) > (document.scrollingElement?.clientHeight ?? 0) + 1)) {
    await page.keyboard.press("End");
    await page.waitForTimeout(SCROLL_WAIT_MS);
    for (let i = 0; i < rounds; i++) if (await press("Tab", "End → Tab")) return { exit: "End → Tab", tried };
    for (let i = 0; i < rounds; i++) if (await press("Shift+Tab", "End → Shift+Tab")) return { exit: "End → Shift+Tab", tried };
  }
  return { exit: null, tried };
}

/**
 * ブラウザ側で実行する。Tab で止まるはずなのに、まだ一度もフォーカスを受けていない要素を返す。数え方は helpers.ts の tabStopsLeft で決める。
 */
function unreachedTabStops(): string[] {
  const kikori = window.__kikori;
  // すぐにフォーカスを手放した要素も、フォーカスは受けているので、届いた要素に数える。
  return kikori
    .tabStopsLeft([...(window.__kikoriFocus?.seen ?? []), ...(window.__kikoriDropped ?? [])])
    .slice(0, 6)
    .map((el) => kikori.selector(el));
}

/** ブラウザ側で実行する。直前のキーで、フォーカスが領域の外へ出たかを返す。 */
function leftTrap(loop: number[]): boolean {
  const seen = window.__kikoriFocus?.seen ?? [];
  const members = loop.map((index) => seen[index]);
  // 移る先の要素がないままフォーカスを失ったのなら、フォーカスは文書の外へ出ている。
  const out = window.__kikoriBlurOut?.splice(0) ?? [];
  if (out.some((el) => members.includes(el))) return true;
  let active: Element | null = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return !active || !members.includes(active);
}

/** ブラウザ側で実行する。領域の要素と、ページの作りのうち、キーの処理がなくても抜け道になりうるものを調べる。 */
function describeTrap(loop: number[]): { activatable: boolean; stateful: boolean; accesskey: boolean } {
  const seen = window.__kikoriFocus?.seen ?? [];
  // 押すとページを移る要素、中に別の文書や部品を持つ要素、フォームを送信しうる要素。
  const ACTIVE = "a[href], area[href], summary, iframe, frame, object, embed, audio, video, input[type='file'], [popovertarget], [commandfor]";
  const activatable = loop.some((index) => {
    const el = seen[index];
    if (!el) return true;
    return el.matches(ACTIVE) || el.shadowRoot !== null || el.tagName.includes("-") || (el as HTMLInputElement).form != null;
  });
  // キーで値が変わる要素と、キーでスクロールする領域。フォーカスが離れるときの処理は、キーの処理がなくても、その値や位置を読める。
  const scrolls = (box: Element): boolean => {
    const style = getComputedStyle(box);
    const can = (overflow: string): boolean => overflow === "auto" || overflow === "scroll";
    return (can(style.overflowY) && box.scrollHeight > box.clientHeight) || (can(style.overflowX) && box.scrollWidth > box.clientWidth);
  };
  const stateful = loop.some((index) => {
    const el = seen[index];
    if (!el) return true;
    if (el instanceof HTMLInputElement) return !["button", "submit", "reset", "image"].includes(el.type);
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el as HTMLElement).isContentEditable) return true;
    // ページ全体のスクロールは、End キーを押して確かめている。ここでは、その内側の領域を見る。
    for (let box: Element | null = el; box && box !== document.documentElement; box = box.parentElement) if (scrolls(box)) return true;
    return false;
  });
  return { activatable, stateful, accesskey: document.querySelector("[accesskey]") !== null };
}

declare global {
  interface Window {
    /** Tab を押してからフォーカスを受けた要素 */
    __kikoriFocusin?: Element[];
    /**
     * __kikoriFocusin の要素から、実際にフォーカスを受けた一番内側の要素へ。shadow root の中の要素がフォーカスを受けると、
     * 文書で聞いた focus の target は host に付け替えられる。host にフォーカスを当て直しても、中の要素には戻らない。
     */
    __kikoriFocusDeep?: WeakMap<Element, Element>;
    /** フォーカスを受けてすぐ手放した要素。番号は、dropped と notRepeated の照合に使う。 */
    __kikoriDropped?: Element[];
    /** 移る先の要素がないままフォーカスを失った要素。フォーカスが文書の外へ出たときに増える。 */
    __kikoriBlurOut?: Element[];
    /** Tab を押す直前にフォーカスがあった要素 */
    __kikoriBeforeTab?: Element | null;
    /** Tab を押す直前に開いていた (表示されていた) ダイアログ */
    __kikoriOpenDialogs?: Element[];
    /** フォーカスを受けたときの、要素の位置と大きさ。要素が取り除かれたあとも、描き直した複製と比べられるよう残す。 */
    __kikoriFocusBoxes?: WeakMap<Element, { x: number; y: number; width: number; height: number }>;
    /** フォーカスを受けたときに、aria-labelledby が参照していた文字。描き直しで参照先が取り除かれたあとも比べられるよう残す。 */
    __kikoriFocusLabels?: WeakMap<Element, string>;
    __kikoriFocusJumps?: { take(): FocusJump[]; current(): FocusJump | null; /** 自分がフォーカスを受けた処理で、フォーカスを手放した要素 */ drops: Set<Element> };
    /** 検査が自分でフォーカスを当て直した時間の範囲 (performance.now) */
    __kikoriProbeFocus?: [number, number][];
    /** フォーカスを受けた処理が、タイマーで仕事を遅らせた要素 (dropsLater) */
    __kikoriLate?: Element[];
  }
}

/** ブラウザ側で実行する。フォーカスを受けた要素を記録し始める。 */
function recordFocusin(): void {
  if (window.__kikoriFocusin) return;
  const log: Element[] = [];
  window.__kikoriFocusin = log;
  // focusin は、要素が focus の処理の中でフォーカスを外すと発生しないことがある。
  // focus を捕捉の段階で聞けば、要素自身の処理より先に記録できる。
  const boxes = new WeakMap<Element, { x: number; y: number; width: number; height: number }>();
  window.__kikoriFocusBoxes = boxes;
  const labels = new WeakMap<Element, string>();
  window.__kikoriFocusLabels = labels;
  const deep = new WeakMap<Element, Element>();
  window.__kikoriFocusDeep = deep;
  document.addEventListener(
    "focus",
    (event) => {
      const target = event.target as Element;
      log.push(target);
      const inner = event.composedPath()[0];
      if (target instanceof Element && inner instanceof Element && inner !== target) deep.set(target, inner);
      else if (target instanceof Element) deep.delete(target);
      if (target instanceof Element) {
        // 参照先の文字を、いま読んでおく。wordsOf は文字のノードを読むだけで、配置の計算は起こさない。
        if (target.hasAttribute("aria-labelledby")) {
          const { referencedBy, squeeze, wordsOf } = window.__kikori;
          labels.set(target, squeeze(referencedBy(target, "aria-labelledby").map((each) => wordsOf(each)).join(" ")));
        }
        // getBoundingClientRect は、ページが位置を測られたことに反応する作り (測られると動くスライドなど) で置き換えていることがある。
        // フォーカスを受けた瞬間に測ってページの動きを変えないよう、getClientRects の箱を合わせて求める。
        const rects = Array.from(target.getClientRects());
        if (rects.length > 0) {
          const left = Math.min(...rects.map((r) => r.left));
          const top = Math.min(...rects.map((r) => r.top));
          const width = Math.max(...rects.map((r) => r.right)) - left;
          const height = Math.max(...rects.map((r) => r.bottom)) - top;
          boxes.set(target, { x: left + window.scrollX, y: top + window.scrollY, width, height });
        }
      }
    },
    true,
  );
  const out: Element[] = [];
  window.__kikoriBlurOut = out;
  document.addEventListener(
    "blur",
    (event) => {
      if (!event.relatedTarget) out.push(event.target as Element);
    },
    true,
  );
}

/**
 * 上に固定した要素 (position: fixed か sticky で、画面の上半分にあり、幅が画面の半分以上のもの) があるか。
 * 開いた shadow root の中も見る。document.querySelectorAll は shadow root をまたがない。
 */
async function hasPinnedOnTop(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const pinned = (el: Element): boolean => {
      const style = getComputedStyle(el);
      // display: contents の要素は箱を持たないので、position の指定があっても固定した箱にならない。
      if (style.display === "contents") return false;
      if (style.position !== "fixed" && style.position !== "sticky") return false;
      const rect = el.getBoundingClientRect();
      return rect.width >= vw * 0.5 && rect.height > 0 && rect.height < vh * 0.6 && rect.top < vh * 0.5;
    };
    const scopes: ParentNode[] = [document.body ?? document.documentElement];
    for (let i = 0; i < scopes.length; i++) {
      for (const el of scopes[i]!.querySelectorAll("*")) {
        if (el.shadowRoot) scopes.push(el.shadowRoot);
        if (pinned(el)) return true;
      }
    }
    return false;
  });
}

/** ブラウザ側で実行する。いまフォーカスがある要素を覚えて、フォーカスを外す。 */
function blurToRestore(): void {
  let el = document.activeElement as HTMLElement | null;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement as HTMLElement;
  (window as unknown as { __kikoriRefocus?: HTMLElement | null }).__kikoriRefocus = el;
  el?.blur();
}

/** ブラウザ側で実行する。blurToRestore が外したフォーカスを戻す。 */
function restoreBlurred(): void {
  const holder = window as unknown as { __kikoriRefocus?: HTMLElement | null };
  const el = holder.__kikoriRefocus;
  holder.__kikoriRefocus = null;
  if (el?.isConnected) el.focus({ preventScroll: true });
}

/**
 * 上に固定した要素 (position: fixed か sticky で、画面の上半分にあるもの) があれば、Shift+Tab で戻りながら、
 * フォーカスした要素の全体が別の要素に隠れていないかを調べる。前へ進んだ一巡のあと、フォーカスは文書の外にある。
 */
async function walkBackward(page: Page, steps: number): Promise<{ walked: boolean; hidden: { selector: string; text: string; by: string; index: number; doubt: "focus-change-visible" | "cover-not-solid" | null }[] }> {
  if (!(await hasPinnedOnTop(page))) return { walked: false, hidden: [] };
  const hidden: { selector: string; text: string; by: string; index: number; doubt: "focus-change-visible" | "cover-not-solid" | null }[] = [];
  for (let step = 0; step < steps; step++) {
    await page.keyboard.press("Shift+Tab");
    await page.waitForTimeout(30);
    const state = await page.evaluate(() => {
      // 開いた shadow root と、同じオリジンの iframe の奥まで、いまフォーカスがある要素をたどる。
      // 通過した iframe は覚えておき、あとで位置をしまう側の文書の座標へ直すのに使う。
      let el: Element | null = document.activeElement;
      const frames: HTMLIFrameElement[] = [];
      const seenActive = new Set<Element>();
      while (el && !seenActive.has(el)) {
        seenActive.add(el);
        if (el.shadowRoot?.activeElement) {
          el = el.shadowRoot.activeElement;
          continue;
        }
        if (el instanceof HTMLIFrameElement) {
          try {
            const inner = el.contentDocument?.activeElement ?? null;
            const doc = el.contentDocument;
            if (inner && doc && inner !== doc.body && inner !== doc.documentElement) {
              frames.push(el);
              el = inner;
              continue;
            }
          } catch {
            // 別オリジンの iframe の中は見えない。ホストのまま測る。
          }
        }
        break;
      }
      if (!el || el === document.body || el === document.documentElement) return { done: true as const };
      const up = (node: Element): Element | null => {
        if (node.parentElement) return node.parentElement;
        const parent = node.parentNode;
        if (parent instanceof ShadowRoot) return parent.host;
        // iframe の中の文書のてっぺんからは、しまう側の iframe 要素へ出る。
        const doc = node.ownerDocument;
        return doc && doc !== document ? (doc.defaultView?.frameElement ?? null) : null;
      };
      const own = (hit: Element): boolean => {
        if (hit === el || el!.contains(hit) || hit.contains(el!)) return true;
        for (let cur: Element | null = el; cur; cur = up(cur)) if (cur === hit) return true;
        for (let cur: Element | null = hit; cur; cur = up(cur)) if (cur === el) return true;
        return false;
      };
      // 固定した要素そのものの中にある部品は、隠れる側ではない。shadow root の境界も越える。
      for (let cur: Element | null = el; cur; cur = up(cur)) {
        const style = getComputedStyle(cur);
        if (style.display === "contents") continue;
        if (style.position === "fixed" || style.position === "sticky") return { done: false as const, hidden: null };
      }
      // iframe の中の要素の矩形は、その iframe の中の座標なので、しまう側の文書の座標へ直す。
      // 通過した iframe ごとに、箱の位置と、境界 (clientLeft) と padding の分を足す。
      const ownRect = el.getBoundingClientRect();
      let rx = ownRect.left;
      let ry = ownRect.top;
      for (let i = frames.length - 1; i >= 0; i--) {
        const frame = frames[i]!;
        const box = frame.getBoundingClientRect();
        // 拡大、縮小、回転 (transform や zoom) のかかった iframe では、中の座標を足し算だけでは直せない。そうした iframe の中の要素は調べない。
        if (Math.abs(box.width - frame.offsetWidth) > 1 || Math.abs(box.height - frame.offsetHeight) > 1) return { done: false as const, hidden: null };
        const frameStyle = getComputedStyle(frame);
        rx += box.left + frame.clientLeft + parseFloat(frameStyle.paddingLeft);
        ry += box.top + frame.clientTop + parseFloat(frameStyle.paddingTop);
      }
      const rect: DOMRect = new DOMRect(rx, ry, ownRect.width, ownRect.height);
      const vw = document.documentElement.clientWidth;
      const vh = document.documentElement.clientHeight;
      if (rect.width < 1 || rect.height < 1 || rect.bottom <= 0 || rect.top >= vh) return { done: false as const, hidden: null };
      // 前へ進む走査 (inspectFocus) と同じく、見た目を持たない要素 (幅か高さが 4px 未満、または透明) の隠れは調べない。
      // 独自のチェックボックスでは、本物の入力欄を 1px にして、隣の見た目の箱で表す。当たり判定はその箱に当たるが、隠れてはいない。
      if (rect.width < 4 || rect.height < 4 || Number(getComputedStyle(el).opacity) === 0) return { done: false as const, hidden: null };
      // この走査は、上に固定した要素の裏に入った要素を探すためのもの。固定 (fixed か sticky) の要素とその中身による隠れだけを数える。
      // ほかの要素との重なりは、前へ進む走査が調べている。
      const pinned = (node: Element): boolean => {
        for (let cur: Element | null = node; cur; cur = up(cur)) {
          const position = getComputedStyle(cur).position;
          if (position === "fixed" || position === "sticky") return true;
        }
        return false;
      };
      const deepest = (x: number, y: number): Element | null => {
        let hit = document.elementFromPoint(x, y);
        while (hit?.shadowRoot) {
          const inner = hit.shadowRoot.elementFromPoint(x, y);
          if (!inner || inner === hit) break;
          hit = inner;
        }
        return hit;
      };
      let by: Element | null = null;
      let solid = true;
      for (const fx of [0.1, 0.5, 0.9]) {
        for (const fy of [0.1, 0.5, 0.9]) {
          const x = rect.left + rect.width * fx;
          const y = rect.top + rect.height * fy;
          if (x < 0 || y < 0 || x >= vw || y >= vh) continue;
          const hit = deepest(x, y);
          if (!hit || own(hit) || !pinned(hit)) return { done: false as const, hidden: null };
          by ??= hit;
          if (!window.__kikori.paintsOver(hit, el)) solid = false;
        }
      }
      if (!by) return { done: false as const, hidden: null };
      const info = window.__kikori.describe(el);
      const index = window.__kikoriFocus?.seen.indexOf(el) ?? -1;
      const margin = 6;
      const left = Math.max(0, Math.floor(rect.left - margin));
      const top = Math.max(0, Math.floor(rect.top - margin));
      const clip = { x: left, y: top, width: Math.min(vw, Math.ceil(rect.right + margin)) - left, height: Math.min(vh, Math.ceil(rect.bottom + margin)) - top };
      return { done: false as const, hidden: { selector: info.selector, text: info.text, by: window.__kikori.selector(by), solid, clip, index } };
    });
    if (state.done) break;
    if (!state.hidden) continue;
    const { solid, clip, ...found } = state.hidden;
    // 当たり判定だけでは、隠れているとは言い切れない。フォーカスを外して撮り比べ、画面が変わるなら、要素かその表示が見えている。
    let changes = false;
    if (clip.width > 0 && clip.height > 0) {
      const shot = { clip, animations: "disabled", caret: "hide" } as const;
      const focused = await page.screenshot(shot);
      // フォーカスを戻す相手は、要素そのものを覚えておく。セレクターで探し直すと、同じセレクターに当たる別の要素や、
      // シャドウ DOM の中にあって文書からは探せない要素で、戻す先を誤る。
      await page.evaluate(blurToRestore);
      const blurred = await page.screenshot(shot);
      await page.evaluate(restoreBlurred);
      await page.waitForTimeout(30);
      changes = !focused.equals(blurred);
      if (changes) {
        // 上に固定した要素の中が動き続けていても、2 枚は変わる。もう 1 組撮り、どちらの組でも同じように変わった所だけを、フォーカスによる変化とみなす。
        const second = await page.screenshot(shot);
        await page.evaluate(blurToRestore);
        const without = await page.screenshot(shot);
        await page.evaluate(restoreBlurred);
        await page.waitForTimeout(30);
        changes = changedEveryTime([decodePng(focused), decodePng(second)], [decodePng(blurred), decodePng(without)]);
      }
    }
    hidden.push({ ...found, doubt: changes ? "focus-change-visible" : solid ? null : "cover-not-solid" });
  }
  return { walked: true, hidden };
}

interface FocusJump {
  /** Tab で最初にフォーカスを受けた要素 */
  from: ElementInfo;
  /** いまフォーカスがある要素 */
  to: ElementInfo;
  /** 最初の要素が、文書から取り除かれた */
  removed: boolean;
  /**
   * 取り除かれた要素と、移った先の要素の似かた。same は、要素名、ロール、文字、位置と大きさがそろう (描き直した複製とみなす)。
   * similar は、位置と大きさを確かめられないが、ほかはそろう。different は、それ以外。
   */
  replacement?: "same" | "similar" | "different";
  /** 移った先が、最初の要素を含まず、Tab の前には開いていなかったダイアログの中にある。フォーカスを受けたことでダイアログが開いたとみなす。 */
  intoDialog: boolean;
  /**
   * フォーカスを移した処理の元になったイベント。
   * own は、from がフォーカスを受けた処理。other は、別のイベントの処理 (前の要素の blur など)。
   * unknown は、記録から分からないもの。タイマーが重なったのか、フォーカスの処理が読み込みを待って移したのかは、もう一度試して確かめる。
   */
  cause: "own" | "other" | "unknown";
}

/**
 * ブラウザ側で実行する。フォーカスを受けた要素から、その子孫でない別の要素へ、フォーカスが移されたことを記録し始める。
 * take は、フォーカスを受けた処理が移した記録を返して、空にする。current は、直前の Tab で最初にフォーカスを受けた要素から、いまの要素への移動を返す。
 * 開いているダイアログの中で、端の要素がダイアログの先頭へフォーカスを戻す作り (フォーカスを閉じ込める番兵) は、Tab の前からダイアログの中にいたので、対象にしない。
 */
function installFocusJump(): void {
  if (window.__kikoriFocusJumps) return;
  const describe = (first: Element | undefined, cause: FocusJump["cause"]): FocusJump | null => {
    const active = document.activeElement;
    if (!first || !active || active === document.body || active === document.documentElement || active.tagName === "IFRAME" || first.tagName === "IFRAME") return null;
    if (first === active || first.contains(active) || active.contains(first)) return null;
    const before = window.__kikoriBeforeTab ?? null;
    const found = active.closest("dialog[open], [role='dialog'], [role='alertdialog'], [aria-modal='true']");
    if (found && before && found.contains(before)) return null;
    // Tab を押す前から開いていたダイアログは、フォーカスを受けたことで開いたのではない。
    // 開いているモーダルダイアログが、外へ出たフォーカスを自分の中へ戻すのは、モーダルの決まった動きである (APG の Dialog (Modal) Pattern)。
    // モーダルでないダイアログへ戻されたときは、ほかの要素へ移されたときと同じく、要確認にする。
    const wasOpen = found !== null && (window.__kikoriOpenDialogs ?? []).includes(found);
    if (wasOpen && first.isConnected && (found.getAttribute("aria-modal") === "true" || found.matches(":modal"))) return null;
    const dialog = wasOpen ? null : found;
    const removed = !first.isConnected;
    const kikori = window.__kikori;
    const from = removed
      ? { selector: first.id ? `#${CSS.escape(first.id)}` : first.tagName.toLowerCase(), tag: first.tagName.toLowerCase(), role: first.getAttribute("role"), text: kikori.squeeze(kikori.wordsOf(first), 80) }
      : kikori.describe(first);
    const intoDialog = dialog !== null && !dialog.contains(first);
    let replacement: FocusJump["replacement"];
    if (removed && !intoDialog) {
      // フレームワークが描き直すと、フォーカスのある要素が同じ内容の複製に置き換わり、複製へフォーカスが当て直される。
      // 利用者から見れば、同じ部品にフォーカスが留まっているだけなので、状況の変化ではない。
      // 要素名、ロール、文字、主な属性、位置と大きさがそろうときは、描き直しとみなす。
      const text = (el: Element): string => kikori.squeeze(kikori.wordsOf(el));
      const ATTRIBUTES = ["role", "type", "name", "href", "aria-label", "value"];
      // aria-labelledby は、id の文字列ではなく、参照先の文字で比べる。React の useId のように、描き直すたびに id を作り直す作りがあるため。
      // 取り除かれた要素の参照先は、もう文書にないことが多いので、フォーカスを受けたときに読んだ文字を使う。
      const referenced = (el: Element): string => kikori.squeeze(kikori.referencedBy(el, "aria-labelledby").map((each) => kikori.wordsOf(each)).join(" "));
      // 読んだ文字がないとき (aria-labelledby を持たない要素など) は、これまでどおり属性の値で比べる。
      const labelBefore = window.__kikoriFocusLabels?.get(first);
      const sameLabel =
        labelBefore === undefined
          ? first.getAttribute("aria-labelledby") === active.getAttribute("aria-labelledby")
          : active.hasAttribute("aria-labelledby") && labelBefore === referenced(active);
      const alike = first.tagName === active.tagName && text(first) === text(active) && sameLabel && ATTRIBUTES.every((name) => first.getAttribute(name) === active.getAttribute(name));
      const before = window.__kikoriFocusBoxes?.get(first);
      // 記録した箱と同じく、getClientRects の箱を合わせて比べる。
      const rects = Array.from(active.getClientRects());
      const left = rects.length > 0 ? Math.min(...rects.map((r) => r.left)) : 0;
      const top = rects.length > 0 ? Math.min(...rects.map((r) => r.top)) : 0;
      const rect = { x: left, y: top, width: rects.length > 0 ? Math.max(...rects.map((r) => r.right)) - left : 0, height: rects.length > 0 ? Math.max(...rects.map((r) => r.bottom)) - top : 0 };
      const near = before !== undefined && rects.length > 0 && Math.abs(before.x - (rect.x + window.scrollX)) <= 2 && Math.abs(before.y - (rect.y + window.scrollY)) <= 2 && Math.abs(before.width - rect.width) <= 2 && Math.abs(before.height - rect.height) <= 2;
      replacement = !alike ? "different" : near ? "same" : "similar";
      if (replacement === "same") return null;
    }
    return { from, to: kikori.describe(active), removed, intoDialog, cause, ...(replacement ? { replacement } : {}) };
  };
  /** first は、フォーカスを受けた処理が移動を起こした要素。seen は、起きたときに読んだ内容。 */
  const jumps: { first: Element; to: Element; seen: FocusJump }[] = [];
  /** 記録した移動のうち、いちばん新しいもの。いまのフォーカスがその移動によるものかを見るために使う。 */
  let latest: { to: Element; own: boolean } | null = null;
  const active = (): Element | null => {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el;
  };
  // 検査がフォーカスを外して戻したことへの反応では、外から来たフォーカスを先頭へ送る作りなどが、Tab のときと違う動きをする。
  // それでも、要素が消えたり、開いていなかったダイアログへ移ったりしたことは、フォーカスを受けた処理が起こしたと言える。
  const probed = (at: number): boolean => (window.__kikoriProbeFocus ?? []).some(([from, to]) => at >= from && at <= to);
  // 時間の近さではなく、移した処理の元のイベントで、どの要素のせいかを決める。
  // 前の要素の処理がタイマーで遅らせた移動は、いま着いた要素ではなく、前の要素の指摘になる。
  window.__kikoriOnEffect = (effect) => {
    if (effect.kind !== "focus") return;
    const { from } = effect;
    const own = (from?.type === "focus" || from?.type === "focusin") && from.target instanceof Element;
    latest = from ? { to: effect.to, own } : null;
    if (!own) return;
    const first = from.target as Element;
    const seen = describe(first, "own");
    if (seen && jumps.length < 100 && (!probed(from.at) || seen.intoDialog || seen.removed)) jumps.push({ first, to: effect.to, seen });
  };
  const drops = new Set<Element>();
  window.addEventListener(
    "blur",
    function kikoriHoldWatch(event) {
      const from = window.__kikoriCauses?.current();
      if (event.target instanceof Element && from && (from.type === "focus" || from.type === "focusin") && from.target === event.target) drops.add(event.target);
    },
    true,
  );
  window.__kikoriFocusJumps = {
    drops,
    // 移したあとで元の要素を取り除く作りもあるので、フォーカスがまだ移った先にあれば、いまの状態で読み直す。
    take: () => jumps.splice(0).flatMap(({ first, to, seen }) => (active() === to ? (describe(first, "own") ?? []) : seen)),
    current() {
      const first = (window.__kikoriFocusin ?? []).find((el) => el !== document.body && el !== document.documentElement);
      const explained = latest !== null && latest.to === active() ? latest : null;
      // フォーカスを受けた処理が移したものは、take が返す。
      return explained?.own ? null : describe(first, explained ? "other" : "unknown");
    },
  };
}

/** フォーカスの移動が、状況の変化にあたるか。元の要素がほかのものに置き換わったか、開いていなかったダイアログへ移ったとき。 */
const movedContext = (jump: FocusJump): boolean => (jump.removed && jump.replacement !== "similar") || jump.intoDialog;

function focusJumpFinding(jump: FocusJump, step: number, titleBefore: string, titleAfter: string): Finding {
  // 取り除かれた要素とそろう複製へ移ったが、位置と大きさまでは確かめられないときは、描き直しかもしれないので要確認にする。
  // 不適合にするのは、フォーカスを受けた処理が移したと記録で分かったときと、もう一度試して同じことが起きたときだけにする。
  const fail = movedContext(jump) && jump.cause === "own";
  const titleJa = titleAfter !== titleBefore ? `ページのタイトルも「${titleBefore}」から「${titleAfter}」に変わりました。` : "";
  const titleEn = titleAfter !== titleBefore ? ` The page title also changed from "${titleBefore}" to "${titleAfter}".` : "";
  const why = jump.removed
    ? jump.replacement === "similar"
      ? tr(
          `${jump.from.selector} はページから取り除かれ、要素名、ロール、文字が同じ要素へフォーカスが移りました。描き直しで同じ部品を置き換えただけかもしれませんが、位置と大きさを確かめられませんでした。`,
          `${jump.from.selector} was removed from the page, and focus went to an element with the same tag, role and text. It may be the same control replaced by a re-render, but its position and size could not be confirmed.`,
        )
      : tr(`${jump.from.selector} は、そのままページから取り除かれました。`, `${jump.from.selector} was then removed from the page.`)
    : jump.intoDialog
      ? tr(`移った先は、フォーカスを受ける前には開いていなかったダイアログの中です。`, `Focus went into a dialog that was not open before.`)
      : "";
  return failOrReview({ basis: "operated", confirmed: { movedByFocus: fail } }, (proven) => ({
    sc: SC.onFocus,
    selector: jump.from.selector,
    message: proven
      ? tr(
          `Tab キーで ${jump.from.selector} にフォーカスを移しただけで、フォーカスが ${jump.to.selector} へ移されました。${why}${titleJa}フォーカスだけでは状況を変えず、利用者の操作を待ってください。`,
          `Merely moving focus to ${jump.from.selector} with Tab moved focus on to ${jump.to.selector}. ${why}${titleEn} Focus alone must not change the context; wait for the user to act.`,
        )
      : tr(
          `Tab キーで ${jump.from.selector} にフォーカスを移すと、フォーカスが ${jump.to.selector} へ移されました。${jump.replacement === "similar" ? why : ""}${titleJa}画面の内容が入れ替わったり、別の場所へ連れて行かれたりするなら、状況の変化にあたります。フォーカスを移しただけで状況が変わっていないか、確認してください。`,
          `Moving focus to ${jump.from.selector} with Tab moved focus on to ${jump.to.selector}.${jump.replacement === "similar" ? ` ${why}` : ""}${titleEn} If the content of the page was replaced or the user was taken somewhere else, that is a change of context. Check that moving focus alone does not change the context.`,
        ),
    details: { tabCount: step, trigger: "focus-jump", from: jump.from.selector, to: jump.to.selector, removed: jump.removed, intoDialog: jump.intoDialog, ...(jump.cause === "own" ? {} : { cause: jump.cause }), ...(jump.replacement === "similar" ? { doubt: "replaced-by-similar" } : {}), ...(titleAfter !== titleBefore ? { titleBefore, titleAfter } : {}) },
  }));
}

const urlFinding = (selector: string, step: number, url: string): Finding => ({
  sc: SC.onFocus,
  severity: "review",
  selector,
  message: tr(
    `Tab キーでここへ進んだときに、文書は替わらないまま、URL が ${url} に変わりました。画面の内容が大きく入れ替わるなら、状況の変化にあたります。フォーカスを移しただけで内容が入れ替わっていないか、確認してください。`,
    `When Tab moved focus here, the URL changed to ${url} while the document stayed the same. If the content of the page changes substantially, that is a change of context. Check that moving focus alone does not replace the content.`,
  ),
  details: { tabCount: step, trigger: "focus-url", url },
});

const titleFinding = (selector: string, step: number, before: string, after: string): Finding => ({
  sc: SC.onFocus,
  severity: "review",
  selector,
  message: tr(
    `Tab キーでここへ進んだときに、ページのタイトルが「${before}」から「${after}」に変わりました。画面の内容が入れ替わったなら、状況の変化にあたります。フォーカスを移しただけで内容が入れ替わっていないか、確認してください。`,
    `When Tab moved focus here, the page title changed from "${before}" to "${after}". If the content of the page was replaced, that is a change of context. Check that moving focus alone does not replace the content.`,
  ),
  details: { tabCount: step, trigger: "focus-title", titleBefore: before, titleAfter: after },
});

/** 原因の分からないフォーカスの移動を、ページを開き直して確かめる件数の上限 */
const MAX_JUMP_CONFIRMS = 3;
/** 開き直したページで、フォーカスを当ててから移動が起きるまでを待つ時間 (ミリ秒) */
const JUMP_WINDOW_MS = 300;

/**
 * 原因を記録から決められなかったフォーカスの移動が、フォーカスを受けたことで起きるのかを、ページを開き直して確かめる。
 * 読み込みを待ってからダイアログを開く作りと、読み込みのときに始まったタイマーが重なっただけのものを、見分けるため。
 * フォーカスを当てる時刻を変えて 2 回試し、どちらでも、当てる前には起きず、当てた直後に起きたときだけ true を返す。
 * 決まった時刻に起きるものは、待つ範囲が重ならないので、2 回とも当てた直後になることはない。
 */
async function confirmJump(page: Page, hold: { reopen(): Promise<boolean> }, jump: FocusJump): Promise<boolean> {
  let earliest = 0;
  for (let round = 0; round < 2; round++) {
    if (!(await hold.reopen())) return false;
    await closeWebSockets(page);
    await page.evaluate(recordFocusin);
    await trackEffects(page);
    await page.evaluate(installFocusJump);
    const at = await page.evaluate(jumpsAgain, { selector: jump.from.selector, intoDialog: jump.intoDialog, earliest, quietMs: 400, windowMs: JUMP_WINDOW_MS });
    if (at === null) return false;
    earliest = at + JUMP_WINDOW_MS * 2;
  }
  return true;
}

/** ブラウザ側で実行する。待ってからフォーカスを当て、同じ移動が起きれば、当てた時刻を返す。起きないか、当てる前から起きれば null。 */
async function jumpsAgain(options: { selector: string; intoDialog: boolean; earliest: number; quietMs: number; windowMs: number }): Promise<number | null> {
  const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
  const el = document.querySelector<HTMLElement>(options.selector);
  if (!el) return null;
  const dialogs = (): Element[] => Array.from(document.querySelectorAll("dialog[open], [role='dialog'], [role='alertdialog'], [aria-modal='true']")).filter((each) => window.__kikori.isVisible(each));
  const focused = document.activeElement;
  const open = dialogs();
  window.__kikoriOpenDialogs = open;
  await pause(Math.max(options.quietMs, options.earliest - performance.now()));
  if (!el.isConnected || document.activeElement !== focused || dialogs().some((each) => !open.includes(each))) return null;
  window.__kikoriBeforeTab = document.activeElement;
  window.__kikoriFocusin?.splice(0);
  const at = performance.now();
  el.focus();
  while (performance.now() - at < options.windowMs) {
    const jump = window.__kikoriFocusJumps!.take()[0] ?? window.__kikoriFocusJumps!.current();
    if (jump && (options.intoDialog ? jump.intoDialog : jump.removed && jump.replacement !== "similar")) return at;
    await pause(20);
  }
  return null;
}

/** フォーカスを受けた処理が仕事を遅らせた要素に、フォーカスを当て直して待つ時間の合計の上限 (ミリ秒) */
const LATE_BUDGET_MS = 3000;

/**
 * フォーカスを受けた処理が、タイマーで少し遅らせてフォーカスを手放す要素を返す。Tab で進む間は次の要素へ移ってしまうので、
 * タイマーを使った要素だけに、もう一度フォーカスを当てて、遅らせた仕事が終わるまで待つ。待つ間に起きたフォーカスの移動は、installFocusJump が記録する。
 */
async function dropsLater(page: Page): Promise<ElementInfo[]> {
  const until = Date.now() + LATE_BUDGET_MS;
  const count = await page.evaluate(() => (window.__kikoriLate = [...(window.__kikoriCauses?.delayedOnFocus ?? [])]).length).catch(() => 0);
  const lost: ElementInfo[] = [];
  for (let i = 0; i < count && Date.now() < until; i++) {
    const landed = await page
      .evaluate((index) => {
        const el = window.__kikoriLate![index] as HTMLElement;
        (document.activeElement as HTMLElement | null)?.blur?.();
        window.__kikoriFocusJumps?.drops.delete(el);
        window.__kikoriBeforeTab = null;
        window.__kikoriOpenDialogs = Array.from(document.querySelectorAll("dialog[open], [role='dialog'], [role='alertdialog'], [aria-modal='true']")).filter((dialog) => window.__kikori.isVisible(dialog));
        const from = performance.now();
        if (el.isConnected) el.focus({ preventScroll: true });
        (window.__kikoriProbeFocus ??= []).push([from, performance.now()]);
        return el.isConnected && el.matches(":focus");
      }, i)
      .catch(() => false);
    if (!landed) continue;
    await waitForDelayedWork(page, 1100);
    const info = await page
      .evaluate((index) => {
        const el = window.__kikoriLate![index]!;
        const outside = document.activeElement === null || document.activeElement === document.body || document.activeElement === document.documentElement;
        if (!outside || !el.isConnected || !window.__kikoriFocusJumps?.drops.has(el) || !window.__kikori.isVisible(el) || el.matches(":disabled")) return null;
        // 背後が操作できなくなったためにフォーカスを失ったのなら、手放したのではない。もう一度受けられるかで確かめる。
        (el as HTMLElement).focus({ preventScroll: true });
        return el.matches(":focus") ? window.__kikori.describe(el) : null;
      }, i)
      .catch(() => null);
    if (info) lost.push(info);
  }
  return lost;
}

/** フォーカスが外れたあと、戻ってこないかを待つ時間と、当て直したあとに外れるかを待つ時間 */
const DROP_CONFIRM_MS = 80;

/**
 * ブラウザ側で実行する。フォーカスを受けてすぐ手放した要素が、本当にフォーカスを手放す作りかを確かめる。
 * - 少し待つ間にフォーカスが戻れば、一瞬外れただけとみなす ("returned")。
 * - 要素が取り除かれた、見えなくなった、無効になった、背後が操作できなくなって (inert、モーダル) フォーカスを受けられないときは、
 *   フォーカスを保てなくて当然なので、決めない ("unclear")。
 * - もう一度フォーカスを当てて、また外れたら "repeated"。留まったら "stayed"。
 */
async function confirmDroppedFocus(waitMs: number): Promise<"repeated" | "stayed" | "returned" | "unclear"> {
  const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, waitMs));
  const log = window.__kikoriFocusin ?? [];
  let el: Element | null = null;
  for (let i = log.length - 1; i >= 0; i--) {
    const candidate = log[i];
    if (candidate && candidate.isConnected && candidate !== document.body && candidate !== document.documentElement && candidate !== document.activeElement) {
      el = candidate;
      break;
    }
  }
  if (!el) return "unclear";
  // shadow root の中の要素なら、記録は host に付け替えられている。フォーカスは、実際に受けた中の要素へ当て直す。
  const inner = window.__kikoriFocusDeep?.get(el);
  if (inner?.isConnected) el = inner;
  await pause();
  const now = document.activeElement;
  if (now && now !== document.body && now !== document.documentElement) return "returned";
  if (!el.isConnected || !window.__kikori.isVisible(el) || el.matches(":disabled")) return "unclear";
  let received = false;
  const target = el;
  target.addEventListener("focus", () => (received = true), { once: true, capture: true });
  (el as HTMLElement).focus();
  await pause();
  if (!received) return "unclear";
  // 開いた shadow root の中までたどって、いまフォーカスがある一番内側の要素と比べる。
  let active: Element | null = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active === el ? "stayed" : "repeated";
}

/** ブラウザ側で実行する。いまフォーカスがある要素のセレクターを返す。開いた Shadow DOM の中まで見る。どの要素にもなければ null。 */
function describeInitialFocus(): string | null {
  let active: Element | null = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  if (!active || active === document.body || active === document.documentElement) return null;
  return window.__kikori.selector(active);
}

/** フォーカスが文書の外へ出るまで Tab キーを押す。押す回数は limit まで。出られたら true を返す。 */
async function tabOutOfDocument(page: Page, limit: number): Promise<boolean> {
  const outside = (): Promise<boolean> =>
    page.evaluate(() => {
      const el = document.activeElement;
      return !el || el === document.body || el === document.documentElement;
    });
  for (let i = 0; i < limit; i++) {
    await page.keyboard.press("Tab");
    await page.waitForTimeout(30);
    if (await outside()) return true;
  }
  return false;
}

/** ブラウザ側で実行する。直前の Tab でフォーカスを受け、もう手放している要素があれば、その情報を返す。 */
function describeDroppedFocus(): (ElementInfo & { index: number }) | null {
  const log = window.__kikoriFocusin ?? [];
  for (let i = log.length - 1; i >= 0; i--) {
    const el = log[i];
    if (!el || !el.isConnected || el === document.body || el === document.documentElement || el === document.activeElement) continue;
    // 順序の一覧 (__kikoriFocus.seen) には入れない。入れると、あとでこの要素が本当にフォーカスを受けたときに、二度目の訪問に見えてしまう。
    const store = (window.__kikoriDropped ??= []);
    let index = store.indexOf(el);
    if (index === -1) index = store.push(el) - 1;
    return { ...window.__kikori.describe(el), index };
  }
  return null;
}

/** ブラウザ側で実行する。直前の Tab でフォーカスを受け、そのまま文書から取り除かれた要素があれば、その情報を返す。 */
function describeRemovedFocus(): ElementInfo | null {
  const log = window.__kikoriFocusin ?? [];
  for (let i = log.length - 1; i >= 0; i--) {
    const el = log[i];
    if (!el || el.isConnected || el === document.body || el === document.documentElement) continue;
    // 取り除かれた要素は、文書の中の位置でセレクターを作れない。id があれば id で、なければ要素名で示す。
    return {
      selector: el.id ? `#${CSS.escape(el.id)}` : el.tagName.toLowerCase(),
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute("role"),
      text: window.__kikori.squeeze(el.getAttribute("aria-label")?.trim() || window.__kikori.wordsOf(el), 80),
    };
  }
  return null;
}

/** フォーカスを受けた要素が、そのまま取り除かれたことの指摘。フォーカスは文書に戻り、利用者は今いる場所を見失う。 */
function removedFocusFinding(removed: ElementInfo, step: number): Finding {
  return {
    sc: SC.focusOrder,
    severity: "review",
    selector: removed.selector,
    message: tr(
      `Tab キーで ${removed.selector} にフォーカスを移すと、この要素はページから取り除かれ、フォーカスはどの要素にもなくなりました。ブラウザは取り除かれた位置から次の Tab を続けますが、スクリーンリーダーの利用者は今いる場所を見失います。作り直した要素へフォーカスを移しているか確認してください。この要素のフォーカス表示は調べていません。`,
      `When Tab moved focus to ${removed.selector}, the element was removed from the page and no element had focus any more. The browser continues the next Tab from where it was, but screen reader users lose their place. Check that focus is moved to the element that replaces it. The focus indicator of this element was not checked.`,
    ),
    details: { tabCount: step, trigger: "focus-removed", text: removed.text },
  };
}

/**
 * URL の変化を比べるために、画面の指定でないフラグメント (ページ内の位置) を落とす。
 * SPA のハッシュのルート (#/ や #!) は画面の指定なので、残す。フォーカスでルートが変われば、URL の変化として数える。
 */
function withoutHash(url: string): string {
  const cleaned = cleanUrl(url);
  if (cleaned !== null) return cleaned;
  const hash = url.indexOf("#");
  return hash === -1 ? url : url.slice(0, hash);
}

interface WideCache {
  blurred: Bitmap | null;
}

/** 大きい画像の一部が、小さい画像と画素まで同じかを返す。left と top は、大きい画像の中での位置。 */
function sameRegion(whole: Bitmap, part: Bitmap, left: number, top: number): boolean {
  if (left < 0 || top < 0 || left + part.width > whole.width || top + part.height > whole.height) return false;
  for (let y = 0; y < part.height; y++) {
    const from = ((top + y) * whole.width + left) * 4;
    const row = whole.data.subarray(from, from + part.width * 4);
    const other = part.data.subarray(y * part.width * 4, (y + 1) * part.width * 4);
    for (let i = 0; i < row.length; i++) if (row[i] !== other[i]) return false;
  }
  return true;
}

/**
 * outline の色を返す。実線で太さが 2px 以上あり、要素の縁より内側に離れていない場合に限る。
 * この枠は、それだけで太さ 2px の外周の面積を持つ。色が透けている場合は、画面の色が指定と違うので使わない。
 */
function outlineInk(state: Extract<FocusState, { kind: "element" }>): [number, number, number] | undefined {
  const [, style, width, color] = /^(\S+) (\S+) (.*)$/.exec(state.outline) ?? [];
  const thickness = parseFloat(width ?? "0");
  if (style !== "solid" || thickness < 2 || state.outlineOffset < -thickness) return undefined;
  const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color ?? "");
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : undefined;
}

/** 当たり判定では全体が隠れているが、隠れているとは言い切れないときの、2.4.11 の要確認の文言。 */
function obscuredDoubt(by: string | null, seenThrough: boolean, backward = false): string {
  const when = backward ? tr("Shift+Tab で戻ってこの要素にフォーカスしたとき、", "When focus moves back to this element with Shift+Tab, ") : "";
  return seenThrough
    ? tr(
        `${when}要素の全体に、別の要素 (${by ?? "不明"}) が重なっています。ただし、フォーカスの有無で画面の見た目が変わるので、全体が隠れているとは言い切れません。フォーカスした要素が見えているか、確認してください。`,
        `${when}${when ? "another" : "Another"} element (${by ?? "unknown"}) lies over the whole of ${when ? "it" : "the focused element"}. The screen changes with focus, though, so it cannot be said to be entirely hidden. Check that the focused element can be seen.`,
      )
    : tr(
        `${when}要素の全体に、別の要素 (${by ?? "不明"}) が重なっています。ただし、重なっている要素には透けない背景がなく、下の要素が透けて見えている可能性があります。フォーカスした要素が見えているか、確認してください。`,
        `${when}${when ? "another" : "Another"} element (${by ?? "unknown"}) lies over the whole of ${when ? "it" : "the focused element"}. That element has no opaque background, though, so the element under it may show through. Check that the focused element can be seen.`,
      );
}

/** フォーカス中の要素について、表示の有無と隠れ具合を調べる。 */
/** フォーカスの出入りで発生するイベント。 */
const FOCUS_EVENTS = /^(blur|focus|focusin|focusout)$/;
/** フォーカスを戻したあと、ページの反応が終わるのを待つ時間 (ミリ秒)。Tab を押したあとに待つ時間と同じ。 */
const PROBE_SETTLE_MS = 30;

/**
 * 検査がフォーカスを外して戻したことへの、ページの反応が終わるのを待つ。
 * 反応でフォーカスがほかの要素へ移っていたら、元の要素へ戻して、もう一度待つ。
 * 待たずに次の Tab を押すと、ページが遅らせて実行する処理と Tab が重なり、利用者の操作では起きない動きになる。
 */
async function settleAfterProbe(page: Page, index: number): Promise<void> {
  await page.waitForTimeout(PROBE_SETTLE_MS);
  const moved = await page.evaluate((i) => {
    let active: Element | null = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    if (active === window.__kikoriFocus.seen[i]) return false;
    window.__kikoriFocus.refocus(i);
    return true;
  }, index);
  if (moved) await page.waitForTimeout(PROBE_SETTLE_MS);
}

/**
 * フォーカスの有無で見た目が変わらなかった要素を、位置を測り直してもう一度比べる。
 * same: 動いておらず、2 回目も変わらない。moved: 測った位置から動いた。changed: 2 回目は変わった。lost: 撮る前に、フォーカスがなくなっていた。
 * 呼ばれたとき、要素にはフォーカスがある。戻るときも、フォーカスを戻してある。
 */
async function lookAgain(page: Page, state: Extract<FocusState, { kind: "element" }>): Promise<"same" | "moved" | "changed" | "lost"> {
  if (!state.clip || state.visuallyHidden) return "same";
  const first = state.clip;
  // ブラウザ側で実行する。inspectFocus が範囲を決めるのと同じ計算で、今の範囲を返す。
  const measure = (): Promise<Box | null> =>
    page.evaluate((index) => {
      const el = window.__kikoriFocus.seen[index];
      if (!el?.isConnected) return null;
      const rect = el.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const vh = document.documentElement.clientHeight;
      const margin = 6;
      const left = Math.max(0, Math.floor(rect.left - margin));
      const top = Math.max(0, Math.floor(rect.top - margin));
      const right = Math.min(vw, Math.ceil(rect.right + margin));
      const bottom = Math.min(vh, Math.ceil(rect.bottom + margin));
      const inViewport = rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0 && rect.left < vw && rect.top < vh;
      return inViewport && right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null;
    }, state.index);
  const same = (a: Box | null, b: Box | null): boolean => a !== null && b !== null && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
  await page.waitForTimeout(PROBE_SETTLE_MS);
  const now = await measure();
  if (!same(now, first) || !now) return "moved";
  const shot = { clip: now, animations: "disabled", caret: "hide" } as const;
  const focused = await page.screenshot(shot);
  const kept = await page.evaluate((index) => window.__kikoriFocus.blur(index), state.index);
  const blurred = await page.screenshot(shot);
  await page.evaluate((index) => window.__kikoriFocus.refocus(index), state.index);
  await settleAfterProbe(page, state.index);
  if (!kept) return "lost";
  // 撮っている間に動いていたら、2 枚は同じ場所を写していない。
  if (!same(await measure(), now)) return "moved";
  return focused.equals(blurred) ? "same" : "changed";
}

/** 動きを見るために、フォーカスを外したまま撮り足す枚数と、その間隔 (ミリ秒) */
const MOTION_SAMPLES = 3;
const MOTION_SAMPLE_MS = 60;

/**
 * 2 枚の画像の違いのうち、動き続けている部分の近くにないものが残るかを返す。changedOutsideMotion と同じ考え方で、
 * 動きは、同じ状態で続けて撮った何枚かの、隣り合う 2 枚の違いを合わせて求める。1 組だけでは、数字が繰り上がるときのように、
 * 動きの一部しか写らないことがある。升目の大きさは cell、動きの周りに広げる升目の数は reach。色の差は 1 でも数える。
 */
function changedOutsideSamples(a: Bitmap, b: Bitmap, samples: Bitmap[], cell = 8, reach = 2): boolean {
  if (a.width !== b.width || a.height !== b.height || samples.some((m) => m.width !== a.width || m.height !== a.height)) return true;
  const columns = Math.ceil(a.width / cell);
  const rows = Math.ceil(a.height / cell);
  const cellsChanged = (x: Bitmap, y: Bitmap): Uint8Array => {
    const changed = new Uint8Array(columns * rows);
    for (let i = 0; i < x.data.length; i += 4) {
      if (x.data[i] === y.data[i] && x.data[i + 1] === y.data[i + 1] && x.data[i + 2] === y.data[i + 2]) continue;
      const pixel = i / 4;
      changed[Math.floor(Math.floor(pixel / a.width) / cell) * columns + Math.floor((pixel % a.width) / cell)] = 1;
    }
    return changed;
  };
  const noise = new Uint8Array(columns * rows);
  for (let k = 1; k < samples.length; k++) {
    const moved = cellsChanged(samples[k - 1]!, samples[k]!);
    for (let i = 0; i < moved.length; i++) if (moved[i]) noise[i] = 1;
  }
  const difference = cellsChanged(a, b);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      if (!difference[y * columns + x]) continue;
      let nearNoise = false;
      for (let dy = -reach; dy <= reach && !nearNoise; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < columns && ny < rows && noise[ny * columns + nx]) {
            nearNoise = true;
            break;
          }
        }
      }
      if (!nearNoise) return true;
    }
  }
  return false;
}

/**
 * フォーカスの有無で撮り比べた 2 組で、同じように変わった所があるかを返す。フォーカスのある 2 枚どうし、ない 2 枚どうしは同じで、
 * あるとないでは違う升目を探す。動き続ける部分は、組どうしでも変わるので当たらない。
 */
function changedEveryTime(focused: [Bitmap, Bitmap], blurred: [Bitmap, Bitmap], cell = 8): boolean {
  const [a, c] = focused;
  const [b, d] = blurred;
  if ([b, c, d].some((m) => m.width !== a.width || m.height !== a.height)) return true;
  const columns = Math.ceil(a.width / cell);
  const cells = columns * Math.ceil(a.height / cell);
  const differs = new Uint8Array(cells);
  const unsteady = new Uint8Array(cells);
  const x = [a, b, c, d].map((m) => new Uint32Array(m.data.buffer.slice(m.data.byteOffset, m.data.byteOffset + m.data.byteLength)));
  for (let i = 0; i < x[0]!.length; i++) {
    const at = Math.floor(Math.floor(i / a.width) / cell) * columns + Math.floor((i % a.width) / cell);
    if (x[0]![i] !== x[2]![i] || x[1]![i] !== x[3]![i]) unsteady[at] = 1;
    else if (x[0]![i] !== x[1]![i]) differs[at] = 1;
  }
  return differs.some((value, i) => value === 1 && !unsteady[i]);
}

/**
 * 要素の周りでは見た目が変わらなかった要素について、画面全体をフォーカスの有無で撮り比べ、ほかの場所が変わったかを返す。
 * 動き続ける部分があるページでは、フォーカスを外したまま何枚か撮り足し、その動きで変わる所を除いて比べる。
 * 動きのすぐ隣だけが変わったときは、もう 1 組撮り、どちらの組でも同じように変わった所があれば、変わったとみなす。
 * lost は、撮る前にフォーカスがなくなっていて、比べられなかったとき。
 * 呼ばれたとき、要素にはフォーカスがある。戻るときも、フォーカスを戻してある。
 */
async function changedElsewhere(page: Page, state: Extract<FocusState, { kind: "element" }>, ambientMotion: boolean, wideCache: WideCache): Promise<"changed" | "same" | "lost"> {
  const view = { animations: "disabled", caret: "hide" } as const;
  const focused = await page.screenshot(view);
  const kept = await page.evaluate((index) => window.__kikoriFocus.blur(index), state.index);
  const blurred = await page.screenshot(view);
  const samples: Buffer[] = [blurred];
  for (let i = 0; ambientMotion && i < MOTION_SAMPLES; i++) {
    await page.waitForTimeout(MOTION_SAMPLE_MS);
    samples.push(await page.screenshot(view));
  }
  await page.evaluate((index) => window.__kikoriFocus.refocus(index), state.index);
  await settleAfterProbe(page, state.index);
  const blurredBitmap = decodePng(blurred);
  // フォーカスのない画面全体の画像として、2.4.13 でも使い回せる。
  wideCache.blurred = blurredBitmap;
  if (!kept) return "lost";
  if (focused.equals(blurred)) return "same";
  if (samples.every((sample) => sample.equals(blurred))) return "changed";
  const focusedBitmap = decodePng(focused);
  if (changedOutsideSamples(focusedBitmap, blurredBitmap, samples.map((sample) => decodePng(sample)))) return "changed";
  const second = await page.screenshot(view);
  const keptAgain = await page.evaluate((index) => window.__kikoriFocus.blur(index), state.index);
  const without = await page.screenshot(view);
  await page.evaluate((index) => window.__kikoriFocus.refocus(index), state.index);
  await settleAfterProbe(page, state.index);
  if (!keptAgain) return "lost";
  return changedEveryTime([focusedBitmap, decodePng(second)], [blurredBitmap, decodePng(without)]) ? "changed" : "same";
}

/** 撮り比べる間に、ページがフォーカスを外したか、要素がフォーカスを受けられなくなったときの、2.4.7 の要確認。 */
const lostWhileMeasured = (info: ElementInfo, outline: string): Finding => ({
  sc: SC.focusVisible,
  severity: "review",
  selector: info.selector,
  message: tr(
    "フォーカス表示を撮り比べている間に、この要素からフォーカスが外れました (ダイアログが開いて背後が操作できなくなったときなど)。フォーカス表示があるかどうかを確かめられなかったので、フォーカスしたときに見た目が変わるか確認してください。",
    "Focus left this element while its focus indicator was being compared, for example because a dialog opened and made the page behind it inert. Whether it has a focus indicator could not be confirmed, so check that its appearance changes on focus.",
  ),
  details: { text: info.text, outline, doubt: "focus-lost" },
});

/**
 * ブラウザ側で実行する。フォーカスがある間だけ動く、終わりのないアニメーションがあるかを返す。
 * 画面は、アニメーションを止めて撮る。終わりのないものは始まる前の見た目に戻るので、それで示すフォーカス表示は写らない。
 */
function endlessOnFocus(index: number): boolean {
  const endless = (): Animation[] => document.getAnimations().filter((each) => each.playState === "running" && each.effect?.getComputedTiming().iterations === Infinity);
  const target = (each: Animation): Element | null => (each.effect instanceof KeyframeEffect ? each.effect.target : null);
  const name = (each: Animation): string => (each instanceof CSSAnimation ? each.animationName : each.id);
  const focused = endless();
  window.__kikoriFocus.blur(index);
  const blurred = endless();
  window.__kikoriFocus.refocus(index);
  return focused.some((each) => !blurred.some((other) => target(other) === target(each) && name(other) === name(each)));
}

async function inspectIndicator(page: Page, state: Extract<FocusState, { kind: "element" }>, ambientMotion: boolean, wideCache: WideCache): Promise<Finding[]> {
  const findings: Finding[] = [];
  const { info } = state;

  if (!state.clip) {
    // 要素は画面の外にあるか大きさを持たないが、フォーカスで画面のほかの場所が変わることはある (兄弟の要素に付けた表示など)。
    // 画面全体をフォーカスの有無で撮り比べ、何か変われば要確認にする。何も変わらないときだけ、不適合にする。
    const compared = await changedElsewhere(page, state, ambientMotion, wideCache);
    if (compared === "lost") return [lostWhileMeasured(info, state.outline)];
    const elsewhere = compared === "changed";
    if (elsewhere) {
      findings.push({
        sc: SC.focusVisible,
        severity: "review",
        selector: info.selector,
        message: tr(
          "フォーカスを受け取る要素は画面の外にあるか大きさを持ちませんが、フォーカスの有無で画面のほかの場所が変わりました。その変化で、フォーカスがこの要素にあると分かるか確認してください。",
          "The element that receives focus is off-screen or has no size, but another part of the screen changes on focus. Check that the change shows that focus is on this element.",
        ),
        details: { text: info.text, doubt: "changed-elsewhere" },
      });
      return findings;
    }
    findings.push(failure({ basis: "measured", confirmed: { nothingChangedOnWholeScreen: !elsewhere } }, {
      sc: SC.focusVisible,
      selector: info.selector,
      message: tr("フォーカスを受け取りますが、要素が画面の外にあるか大きさを持たず、フォーカスの有無で画面のどこも変わらないため、どこにフォーカスがあるのか見えません。", "Receives focus, but it is off-screen or has no size, and nothing on the screen changes on focus, so the focus location cannot be seen."),
      details: { text: info.text },
    }));
    return findings;
  }

  const shot = { clip: state.clip, animations: "disabled", caret: "hide" } as const;
  const focused = await page.screenshot(shot);
  // フォーカスを受けた要素ごとに、そのときの見た目を残す。
  saveImage(focused, "png", "focused", { description: `Keyboard focus on ${info.selector}`, selector: info.selector, criteria: ["2.4.7", "2.4.11", "2.4.13"], url: page.url(), viewport: page.viewportSize() });
  const kept = await page.evaluate((index) => window.__kikoriFocus.blur(index), state.index);
  const blurred = await page.screenshot(shot);
  // 動き続ける部分があるページでは、フォーカスを外したままもう 1 枚撮り、その動きを差し引いて比べる。
  let indicatorShown = !focused.equals(blurred);
  let unsettled = false;
  let moving = false;
  if (indicatorShown && ambientMotion) {
    const again = await page.screenshot(shot);
    if (!again.equals(blurred)) {
      moving = true;
      indicatorShown = changedOutsideMotion(decodePng(focused), decodePng(blurred), [decodePng(blurred), decodePng(again)]);
      unsettled = !indicatorShown;
    }
  }
  await page.evaluate((index) => window.__kikoriFocus.refocus(index), state.index);

  // フォーカスの有無で変わった画素を数える。要素の中が動き続けているときは、動きと表示を分けられないので測らない。
  let measure: ChangeMeasure | null = null;
  let scale = 1;
  // 要素の周りだけでなく、画面全体でも測れたか。
  let confirmed = false;
  const ink = outlineInk(state);
  // 面積に数える画素の数。指定された色が 3:1 以上の差を持つ枠では、その輪郭をなめらかにする画素も数える。
  const solid = (m: ChangeMeasure): number => (m.strong + m.inked) / scale ** 2;
  if (indicatorShown && !moving && state.obscured !== "full") {
    const focusedBitmap = decodePng(focused);
    const blurredBitmap = decodePng(blurred);
    scale = focusedBitmap.width / state.clip.width;
    measure = measureChange(focusedBitmap, blurredBitmap, 3, ink);
    // 要素の周りで面積が足りないときは、離れた場所に出る表示を見落とさないよう、画面全体を撮って測る。
    // ページのどこかが動き続けているときは、その動きまで数えてしまうので撮らない。
    // 撮っても不適合とは言い切れない要素でも撮らない。既定の表示のままのページで、要素ごとに撮ることになるからである。
    const settled = state.outline.startsWith("auto ") || state.visuallyHidden || state.appearance.doubt !== null || state.obscured === "partial";
    if (measure && solid(measure) < state.appearance.required && !ambientMotion && !settled) {
      const view = { animations: "disabled", caret: "hide" } as const;
      const wideFocused = decodePng(await page.screenshot(view));
      // フォーカスのない画面は、前に撮ったものが今の要素の周りと同じなら使い回す。
      // ほかの場所が前と変わっていても、変わった画素が増えるだけなので、足りないという結果は変わらない。
      // 足りるという結果になったときは、撮り直して確かめる。
      const left = Math.round(state.clip.x * scale);
      const top = Math.round(state.clip.y * scale);
      let wide = wideCache.blurred && sameRegion(wideCache.blurred, blurredBitmap, left, top) ? measureChange(wideFocused, wideCache.blurred, 3, ink) : null;
      if (!wide || solid(wide) >= state.appearance.required) {
        await page.evaluate((index) => window.__kikoriFocus.blur(index), state.index);
        wideCache.blurred = decodePng(await page.screenshot(view));
        await page.evaluate((index) => window.__kikoriFocus.refocus(index), state.index);
        wide = measureChange(wideFocused, wideCache.blurred, 3, ink);
      }
      // フォーカスを戻したときに同じ表示が出ていなければ、画面全体の結果は使わない。
      if (wide && wide.strong >= measure.strong && wide.changed >= measure.changed) {
        measure = wide;
        confirmed = true;
      }
    }
  }

  if (unsettled && state.obscured !== "full") {
    findings.push({
      sc: SC.focusVisible,
      severity: "review",
      selector: info.selector,
      message: tr(
        "この要素の表示が動き続けているため、フォーカス表示があるかどうかを画像から判断できませんでした。フォーカスしたときに見た目が変わるか、確認してください。",
        "This element keeps changing on screen, so the screenshots could not show whether it has a focus indicator. Check that its appearance changes on focus.",
      ),
      details: { text: info.text, outline: state.outline },
    });
  }

  // 全体が隠れている要素は、表示の有無を見分けられないので 2.4.11 だけを報告する。
  if (state.obscured !== "full" && focused.equals(blurred)) {
    // 位置を測ってから撮るまでの間に要素が動くと (自動で切り替わるスライドなど)、撮った範囲に要素がなく、
    // 表示があっても 2 枚が同じになる。不適合にする前に、位置を測り直してもう一度比べる。
    const second = !kept ? "lost" : state.editable ? "same" : await lookAgain(page, state);
    if (second === "lost") return [...findings, lostWhileMeasured(info, state.outline)];
    if (second !== "same") {
      findings.push({
        sc: SC.focusVisible,
        severity: "review",
        selector: info.selector,
        message:
          second === "moved"
            ? tr(
                "この要素は、検査の間に画面の上で動きました (自動で切り替わるスライドなど)。フォーカス表示があるかどうかを画像から判断できなかったので、フォーカスしたときに見た目が変わるか確認してください。",
                "This element moved on screen during the check (a slide that changes by itself, for example). The screenshots could not show whether it has a focus indicator, so check that its appearance changes on focus.",
              )
            : tr(
                "1 回目の比較では、フォーカスの有無で見た目が変わりませんでしたが、撮り直すと変わりました。表示が安定していないので、フォーカスしたときに見た目が変わるか確認してください。",
                "The first comparison showed no change with focus, and a second one did. The display is not stable, so check that the element's appearance changes on focus.",
              ),
        details: { text: info.text, outline: state.outline },
      });
      return findings;
    }
    // 要素の周りだけを撮った 2 枚では、離れた場所に出る表示を写せない。outline-offset で離して描いた枠や、
    // :focus-within で外側の要素に付けた表示がこれにあたる。不適合にする前に、画面全体を撮り比べる。
    // 画面のほかの場所が変わっていれば、それがフォーカス表示かもしれないので、要確認にする。
    const compared = state.editable ? "same" : await changedElsewhere(page, state, ambientMotion, wideCache);
    if (compared === "lost") return [...findings, lostWhileMeasured(info, state.outline)];
    const elsewhere = compared === "changed";
    if (elsewhere) {
      findings.push({
        sc: SC.focusVisible,
        severity: "review",
        selector: info.selector,
        message: tr(
          "フォーカスの有無で、要素のすぐ周りの見た目は変わりませんが、画面のほかの場所が変わりました。outline-offset で要素から離して描いた枠や、:focus-within で外側の要素に付けた表示かもしれません。その変化で、フォーカスがこの要素にあると分かるか確認してください。",
          "Nothing changes right around the element on focus, but another part of the screen changes. It may be an outline drawn away from the element with outline-offset, or an indicator on an outer element through :focus-within. Check that the change shows that focus is on this element.",
        ),
        details: { text: info.text, outline: state.outline, doubt: "changed-elsewhere" },
      });
      return findings;
    }
    if (!state.editable && (await page.evaluate(endlessOnFocus, state.index))) {
      findings.push({
        sc: SC.focusVisible,
        severity: "review",
        selector: info.selector,
        message: tr(
          "フォーカスがある間だけ、くり返し動き続けるアニメーションがあります。画面はアニメーションを止めて撮るので、これがフォーカス表示として見えるかは確かめていません。フォーカスしたときに見た目が変わるか、確認してください。",
          "An animation that repeats without end runs only while this element has focus. Screenshots are taken with animations stopped, so whether it can be seen as a focus indicator was not checked. Check that the element's appearance changes on focus.",
        ),
        details: { text: info.text, outline: state.outline, doubt: "endless-animation" },
      });
      return findings;
    }
    findings.push(
      state.editable
        ? {
            sc: SC.focusVisible,
            severity: "review",
            selector: info.selector,
            message: tr("フォーカスしても、キャレット以外に見た目の変化がありません。キャレットだけで十分に見分けられるか確認してください。", "Nothing changes on focus other than the caret. Check that the caret alone is enough to tell where focus is."),
            details: { text: info.text, outline: state.outline },
          }
        : failure({ basis: "measured", confirmed: { nothingChangedOnWholeScreen: !elsewhere, notACaret: !state.editable } }, {
            sc: SC.focusVisible,
            selector: info.selector,
            message: tr("フォーカスしても見た目が変わりません。outline などでフォーカス表示を付けてください。", "Nothing changes visually on focus. Add a focus indicator, for example with outline."),
            details: { text: info.text, outline: state.outline },
          }),
    );
  }

  if (state.obscured === "full") {
    // 当たり判定だけでは、隠れているとは言い切れない。重なっている要素が透けていることも、要素が重なりの上に描かれていることもある。
    // 重なっている要素が下を塗りつぶしていて、フォーカスの有無で画面が変わらないときだけ、不適合にする。
    const seenThrough = indicatorShown && !moving;
    if (state.obscuredSolid && !seenThrough) {
      findings.push(failure({ basis: "measured", confirmed: { coverIsSolid: state.obscuredSolid, notSeenThrough: !seenThrough } }, {
        sc: SC.focusNotObscured,
        selector: info.selector,
        message: tr(`フォーカス中の要素が、別の要素 (${state.obscuredBy ?? "不明"}) に全体が隠れています。固定ヘッダーなどの裏に入らないよう、scroll-padding などで調整してください。`, `The focused element is entirely hidden behind another element (${state.obscuredBy ?? "unknown"}). Adjust with scroll-padding or similar so it does not go under a fixed header.`),
        details: { text: info.text, obscuredBy: state.obscuredBy },
      }));
    } else {
      findings.push({
        sc: SC.focusNotObscured,
        severity: "review",
        selector: info.selector,
        message: obscuredDoubt(state.obscuredBy, seenThrough),
        details: { text: info.text, obscuredBy: state.obscuredBy, doubt: seenThrough ? "focus-change-visible" : "cover-not-solid" },
      });
    }
  } else if (state.obscured === "partial" && !state.obscuredPaints && state.obscuredFringe) {
    // 行間を詰めた隣の行の箱が、文字の上下の端にだけかかっている。字が欠けるかは書体と文字によるので、見て確かめてもらう。
    findings.push({
      sc: SC.focusNotObscuredEnhanced,
      severity: "review",
      selector: info.selector,
      message: tr(
        `フォーカス中の要素の上か下の端に、行間の詰まった隣の行の要素 (${state.obscuredBy ?? "不明"}) の箱が重なっています。重なっているのは行の高さからはみ出した部分だけなので、文字は欠けていないかもしれません。フォーカスした要素の全体が見えているか、確認してください。`,
        `The box of an element on a tightly spaced neighbouring line (${state.obscuredBy ?? "unknown"}) lies over the top or bottom edge of the focused element. It only covers the part that extends beyond the line height, so the text may be intact. Check that the whole focused element can be seen.`,
      ),
      details: { text: info.text, obscuredBy: state.obscuredBy, doubt: "line-overlap" },
    });
  } else if (state.obscured === "partial" && !state.obscuredPaints) {
    // 当たり判定は、何も描かない透明な要素にも当たる。重なった点のどこにも何も描いていなければ、要素は見えている。
    findings.push({
      sc: SC.focusNotObscuredEnhanced,
      severity: "review",
      selector: info.selector,
      message: tr(
        `フォーカス中の要素の一部に、別の要素 (${state.obscuredBy ?? "不明"}) が重なっています。ただし、重なった所に、その要素は背景も枠も文字も画像も描いていないので、要素は隠れずに見えているかもしれません。フォーカスした要素の全体が見えているか、確認してください。`,
        `Another element (${state.obscuredBy ?? "unknown"}) lies over part of the focused element. Where it overlaps, though, it paints no background, border, text or image, so the focused element may be fully visible. Check that the whole focused element can be seen.`,
      ),
      details: { text: info.text, obscuredBy: state.obscuredBy, doubt: "cover-paints-nothing" },
    });
  } else if (state.obscured === "partial" && state.obscuredByPart) {
    // 欄に結び付いたラベルや、欄が空けた余白に置いたボタンとアイコンは、欄と合わせて 1 つの部品とも読める (用語集の user interface component)。
    // 別の内容に隠されたとは言い切れないので、見て確かめてもらう。
    const label = state.obscuredByPart === "label";
    findings.push({
      sc: SC.focusNotObscuredEnhanced,
      severity: "review",
      selector: info.selector,
      message: label
        ? tr(
            `フォーカス中の欄の一部に、その欄のラベル (${state.obscuredBy ?? "不明"}) が重なっています。欄と一体の見た目なら問題ありません。入力した文字や欄の内容が、ラベルに隠れていないか確認してください。`,
            `The label of the focused field (${state.obscuredBy ?? "unknown"}) lies over part of the field. This is fine when the two are designed as one control. Check that the label does not hide what is typed or shown in the field.`,
          )
        : tr(
            `フォーカス中の欄の余白に、別の要素 (${state.obscuredBy ?? "不明"}) が重なっています。欄の中のボタンやアイコンのように、欄と一体の見た目なら問題ありません。欄の内容が隠れていないか確認してください。`,
            `Another element (${state.obscuredBy ?? "unknown"}) lies over the padding of the focused field. This is fine when it is designed as part of the field, such as a button or an icon inside it. Check that it does not hide the content of the field.`,
          ),
      details: { text: info.text, obscuredBy: state.obscuredBy, doubt: label ? "own-label" : "field-padding" },
    });
  } else if (state.obscured === "partial") {
    // 一部が隠れているだけなら 2.4.11 (AA) は満たす。どこも隠れないことを求めるのは 2.4.12 (AAA)。
    // 半透明の背景で暗くする重なりも、隠れにあたる (Understanding 2.4.12)。
    findings.push(failure({ basis: "measured", confirmed: { coverPaints: state.obscuredPaints, separateFromField: state.obscuredByPart === null } }, {
      sc: SC.focusNotObscuredEnhanced,
      selector: info.selector,
      message: tr(
        `フォーカス中の要素の一部が、別の要素 (${state.obscuredBy ?? "不明"}) に隠れています。固定ヘッダーなどの裏に入らないよう、scroll-padding などで調整してください。`,
        `Part of the focused element is hidden behind another element (${state.obscuredBy ?? "unknown"}). Adjust with scroll-padding or similar so it does not go under a fixed header.`,
      ),
      details: { text: info.text, obscuredBy: state.obscuredBy },
    }));
  }

  // 2.4.7 は、フォーカス表示の濃さや大きさを定めていない。見た目が変わっていれば、淡くても不適合にはしない。
  // ただし、どの画素も 3:1 に届かない変化は見落とされやすいので、見分けられるかの確認を求める。
  // 3:1 は 2.4.13 が同じ画素の変化に求める値で、2.4.7 の基準ではない。
  // https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html
  if (measure && measure.strong === 0) {
    const max = Math.floor(measure.maxContrast * 10) / 10;
    findings.push({
      sc: SC.focusVisible,
      severity: "review",
      selector: info.selector,
      message: tr(
        `フォーカスすると見た目は変わりますが、変化が淡く、同じ画素の色の差は最大でも ${max}:1 です。フォーカスの位置を見分けられるか確認してください。`,
        `The appearance changes on focus, but the change is faint: the same pixels differ by ${max}:1 at most. Check that users can tell where focus is.`,
      ),
      details: { text: info.text, outline: state.outline, maxContrast: max },
    });
  }

  // 2.4.13 (AAA): フォーカス表示が見えるとき、その一部が次の 2 つを満たすことを求める。
  // 面積が、フォーカスのない部品の太さ 2px の外周以上であること。同じ画素がフォーカスの有無で 3:1 以上変わること。
  // 面積には、3:1 以上変わる部分だけを数える。
  // https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html
  if (indicatorShown && state.obscured !== "full") {
    const [style, width] = state.outline.split(" ");
    if (!measure) {
      // 要素の中が動き続けていて画素を測れない。outline の指定が基準に届かないときだけ、確認を求める。
      if (style === "none" || parseFloat(width ?? "0") < 2) {
        findings.push({
          sc: SC.focusAppearance,
          severity: "review",
          selector: info.selector,
          message: tr(
            `フォーカス表示はありますが、outline は ${style === "none" ? "指定されていません" : `${width} です`}。太さ 2px の外周に相当する面積があり、フォーカスの有無で 3:1 以上の差が出ているか確認してください。`,
            `There is a focus indicator, but the outline is ${style === "none" ? "not set" : width}. Check that the indicator is at least as large as a 2px perimeter and changes contrast by at least 3:1 between the focused and unfocused states.`,
          ),
          details: { text: info.text, outline: state.outline },
        });
      }
    } else {
      const { required, minimum } = state.appearance;
      const area = measure.strong / scale ** 2;
      // 輪郭をなめらかにする画素は無視してよい (2.4.13 の注記 3)。
      // 指定された色から輪郭の画素と分かるものは、solid が数に入れている。
      // 淡い線と見分けられない画素は、数に入れた場合の上限を出しておき、それで足りるなら確認を求める。
      const upper = (measure.strong + measure.fringe) / scale ** 2;
      // 一部が隠れた要素と画面の端にある要素では、表示の全体が写らない。
      // 隠れは 2.4.11 と 2.4.12 で報告するので、outline の指定が太さ 2px 以上なら、ここでは報告しない。
      const truncated = state.obscured === "partial" || state.appearance.doubt === "edge";
      const outlined = style !== "none" && style !== "auto" && parseFloat(width ?? "0") >= 2;
      if (solid(measure) < required && !(truncated && outlined)) {
        // 不適合と言い切れるのは、例外にあたらず、部品の形と表示の全体を測れた場合に限る。
        const doubt: AppearanceDoubt | null =
          style === "auto"
            ? "ua-default"
            : state.visuallyHidden
              ? "proxy"
              : (state.appearance.doubt ??
                (state.obscured === "partial"
                  ? "obscured"
                  : !confirmed
                    ? "unconfirmed"
                    : upper >= required
                      ? "fringe"
                      : upper >= minimum
                        ? "extent"
                        : // 枠の指定だけで面積が足りるのに、濃く変わる画素が一部にとどまる。枠が隣の行の文字などに重なっているか、切れている。
                          ink && measure.strong > 0
                          ? "overlap"
                          : null));
        const max = Math.floor(measure.maxContrast * 10) / 10;
        const lead = tr(
          `フォーカスの有無で 3:1 以上変わる部分は約 ${Math.round(area)} 平方ピクセルで、太さ 2px の外周に相当する ${Math.round(required)} 平方ピクセルに届きません (変化は最大で ${max}:1)。`,
          `The part that changes by at least 3:1 between the focused and unfocused states covers about ${Math.round(area)} CSS px², less than the ${Math.round(required)} CSS px² of a 2px thick perimeter (the largest change is ${max}:1).`,
        );
        findings.push(failOrReview({ basis: "measured", confirmed: { indicatorArea: area, noDoubt: doubt === null } }, () => ({
          sc: SC.focusAppearance,
          selector: info.selector,
          message: doubt
            ? `${lead}${tr("", " ")}${appearanceDoubt(doubt, minimum)}${tr("基準を満たすか確認してください。", " Check whether the indicator meets the criterion.")}`
            : `${lead}${tr("変化の大きい部分を広げるか、色の差を大きくしてください。", " Make the strongly changing part larger, or increase the colour difference.")}`,
          details: {
            text: info.text,
            outline: state.outline,
            indicatorArea: Math.round(area),
            requiredArea: Math.round(required),
            maxContrast: max,
            ...(doubt ? { doubt } : {}),
          },
        })));
      }
    }
  }
  return findings;
}

/** 2.4.13 で面積が足りなくても、不適合と言い切れない理由を文にする。 */
function appearanceDoubt(doubt: AppearanceDoubt, minimum: number): string {
  switch (doubt) {
    case "ua-default":
      return tr(
        "outline はブラウザ既定の auto です。作成者が表示とその背景色を変えていなければ、2.4.13 の例外にあたります。",
        "The outline is the browser's default style (auto). The exception of 2.4.13 applies if the author changed neither the indicator nor its background colour.",
      );
    case "proxy":
      return tr("要素そのものは見えないので、近くの要素の範囲で測りました。", "The element itself is not visible, so a nearby element was measured in its place.");
    case "shape":
      return tr("要素の形が長方形ではないか、回転しているので、外周の面積を正確には求められません。", "The element is not a plain rectangle or is rotated, so the perimeter area could not be worked out exactly.");
    case "not-component":
      return tr(
        "この要素が操作する部品かどうかを判別できません。操作できない要素と広い編集領域は、この基準の対象外です。",
        "kikori cannot tell whether this element is an operable component. Elements that cannot be operated and large editing regions are outside this criterion.",
      );
    case "sub-component":
      return tr(
        "aria-activedescendant があるので、中の項目に表示が出ているかもしれません。その場合は項目の外周と比べます。",
        "It has aria-activedescendant, so the indicator may be on an item inside it. In that case the perimeter of the item is what counts.",
      );
    case "edge":
      return tr("要素が画面の端にあり、表示の一部が画面の外に出ているかもしれません。", "The element is at the edge of the viewport, so part of the indicator may be outside it.");
    case "obscured":
      return tr("要素の一部が別の要素に隠れていて、表示の全体を測れません。", "Part of the element is hidden behind another element, so the whole indicator could not be measured.");
    case "unconfirmed":
      return tr("要素から離れた場所に表示が出ていないかを、確かめられませんでした。", "kikori could not confirm that no part of the indicator appears away from the element.");
    case "fringe":
      return tr(
        "足りない分は、濃い部分に隣り合う、変化の小さい画素です。輪郭をなめらかにする画素なら数に入れられますが、淡い線なら入れられません。",
        "The shortfall is made up of weakly changing pixels next to the strong part. They count if they come from anti-aliasing, but not if they are a faint line.",
      );
    case "overlap":
      return tr(
        "outline の指定は太さ 2px の外周を満たしますが、その一部で画素が 3:1 以上変わっていません。枠が文字や濃い色に重なっているか、途中で切れている可能性があります。",
        "The declared outline is enough for a 2px thick perimeter, but part of it does not change the pixels by 3:1. It may overlap text or a dark colour, or be cut off.",
      );
    case "extent":
      return tr(
        `部品の見た目が要素の箱より小さいなら、必要な面積は約 ${Math.round(minimum)} 平方ピクセルまで減り、表示はそれに届きます。`,
        `If the component looks smaller than the element's box, the required area goes down to about ${Math.round(minimum)} CSS px², which the indicator reaches.`,
      );
  }
}

declare global {
  interface Window {
    __kikoriFocus: {
      seen: Element[];
      /** フォーカスを外す。外す直前まで、その要素にフォーカスがあったかを返す。 */
      blur(index: number): boolean;
      refocus(index: number): void;
    };
  }
}

/** ブラウザ側で実行する。外側の変数は参照できない。 */
function inspectFocus(): FocusState {
  const kikori = window.__kikori;
  window.__kikoriFocus ??= {
    seen: [],
    blur(index) {
      const target = this.seen[index] as HTMLElement | undefined;
      let now: Element | null = document.activeElement;
      while (now?.shadowRoot?.activeElement) now = now.shadowRoot.activeElement;
      target?.blur();
      return now === target;
    },
    refocus(index) {
      const from = performance.now();
      (this.seen[index] as HTMLElement | undefined)?.focus({ preventScroll: true });
      (window.__kikoriProbeFocus ??= []).push([from, performance.now()]);
    },
  };
  const store = window.__kikoriFocus;

  let active: Element | null = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  if (!active || active === document.body || active === document.documentElement) return { kind: "none" };
  const el = active as HTMLElement;

  let index = store.seen.indexOf(el);
  const revisit = index !== -1;
  if (!revisit) index = store.seen.push(el) - 1;

  const style = getComputedStyle(el);
  let rect = el.getBoundingClientRect();
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;
  let visuallyHidden = rect.width < 4 || rect.height < 4 || Number(style.opacity) === 0;
  // 独自のチェックボックスなどでは、本物の入力欄を画面の外 (left: -9999px など) へ出し、ラベルの見た目でフォーカスを表す。
  const offScreen = !visuallyHidden && (rect.right <= 0 || rect.bottom <= 0 || rect.left >= vw || rect.top >= vh);
  if (visuallyHidden || offScreen) {
    // 見た目を担っている要素 (ラベルや親) の範囲で、フォーカス表示の有無を確かめる。画面の外にある要素は、ラベルだけを使う。
    // 親は、要素を画面の外へ出しただけのものを含むことが多く、見た目を担うとは言えない。
    const label = (el as HTMLInputElement).labels?.[0] ?? el.closest("label");
    const proxy = label ?? (visuallyHidden ? el.parentElement : null);
    if (proxy) {
      rect = proxy.getBoundingClientRect();
      visuallyHidden = true;
    }
  }

  let pinned = false;
  let rotated = false;
  // 祖先は平らな木でたどる。slot に差し込まれた要素は slot へ、Shadow DOM の最上位の要素は host へ進む。
  // host が固定 (fixed か sticky) なら、shadow root の中の要素も画面に固定される。
  const flatParent = (node: Element): Element | null =>
    node.assignedSlot ?? node.parentElement ?? (node.parentNode instanceof ShadowRoot ? node.parentNode.host : null);
  for (let cur: Element | null = el; cur; cur = flatParent(cur)) {
    const cs = getComputedStyle(cur);
    if (cs.position === "fixed" || cs.position === "sticky") pinned = true;
    // 回転や傾きがあると、getBoundingClientRect は要素より大きい長方形を返す。
    const matrix = /^matrix\(([^)]+)\)/.exec(cs.transform)?.[1]?.split(",").map(Number);
    if (cs.rotate !== "none" || cs.transform.startsWith("matrix3d") || (matrix && (matrix[1] !== 0 || matrix[2] !== 0))) rotated = true;
  }

  const margin = 6;
  const left = Math.max(0, Math.floor(rect.left - margin));
  const top = Math.max(0, Math.floor(rect.top - margin));
  const right = Math.min(vw, Math.ceil(rect.right + margin));
  const bottom = Math.min(vh, Math.ceil(rect.bottom + margin));
  const inViewport = rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0 && rect.left < vw && rect.top < vh;
  const clip = inViewport && right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null;

  let obscured: "none" | "partial" | "full" = "none";
  let obscuredBy: string | null = null;
  let obscuredSolid = true;
  let obscuredPaints = false;
  let obscuredFringe = false;
  /**
   * 重なっている要素 hit が、点 (x, y) で何かを描いているか。hit から、フォーカス中の要素を含む祖先の手前までをたどる。
   * 背景色 (半透明も含む)、背景画像、画像などの置換要素、フォームの部品、SVG、枠、影、フィルター、::before と ::after の内容、
   * 点の上にある文字のどれかがあれば、描いているとみなす。全体の不透明度が 0 なら、何も描かない。
   */
  /**
   * フォーカス中の要素と、その祖先 (平らな木でたどる。上の flatParent を使う)。
   * 部品が入れ子になると、document.elementFromPoint は一番外側の host を返す。祖先をすべて持っておけば、自分の祖先に当たったと分かる。
   */
  const flatUp = flatParent;
  const ownAncestors = new Set<Element>();
  for (let cur = flatUp(el); cur; cur = flatUp(cur)) ownAncestors.add(cur);
  /** 当たった要素が、フォーカス中の要素そのものか、その祖先か子孫か。Shadow DOM と slot の境界を越えて見る。 */
  const isOwn = (hit: Element): boolean => {
    if (hit === el || ownAncestors.has(hit)) return true;
    for (let cur = flatUp(hit); cur; cur = flatUp(cur)) if (cur === el) return true;
    return false;
  };
  /** 点の上にある、一番内側の要素。開いた Shadow DOM の中まで入る。 */
  const deepestAt = (x: number, y: number): Element | null => {
    let hit = document.elementFromPoint(x, y);
    while (hit?.shadowRoot) {
      const inner = hit.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === hit || !(hit.shadowRoot.contains(inner) || hit.contains(inner))) break;
      hit = inner;
    }
    return hit;
  };
  /**
   * 重なっている要素の祖先をたどるときに、止まる所の目印。フォーカス中の要素とその祖先のうち、重なっている要素と同じ木にある、一番内側のもの。
   * 同じ木になければ、フォーカス中の要素を返す (祖先は、その木の最上位で止まる)。
   */
  const anchorFor = (hit: Element): Element => {
    const root = hit.getRootNode();
    if (el.getRootNode() === root) return el;
    for (const cur of ownAncestors) if (cur.getRootNode() === root) return cur;
    return el;
  };
  /**
   * 文字の矩形は、行の高さではなく、フォントの高さで決まる。行の高さのほうが小さいと、上下の行の矩形が、はみ出した分だけ重なる。
   * 字の形は、そこにはほとんど描かれない。隣の行が並んでいるだけの重なりを、隠れているとは数えないため、矩形を行の高さに縮めて返す。
   */
  const lineBand = (top: number, bottom: number, lineHeight: string): [number, number] => {
    const over = Math.max(0, (bottom - top - (parseFloat(lineHeight) || Infinity)) / 2);
    return [top + over, bottom - over];
  };
  /** フォーカス中の要素の、文字の上下に、行の高さからはみ出した部分か */
  const outsideOwnLine = (piece: DOMRect, y: number): boolean => {
    if (style.display !== "inline") return false;
    const top = piece.top + parseFloat(style.paddingTop) + parseFloat(style.borderTopWidth);
    const bottom = piece.bottom - parseFloat(style.paddingBottom) - parseFloat(style.borderBottomWidth);
    const [from, to] = lineBand(top, bottom, style.lineHeight);
    return (y >= top && y < from) || (y > to && y <= bottom);
  };
  const alpha = (color: string): number => (color === "transparent" ? 0 : Number(/^rgba\(.*,\s*([\d.]+)\)$/.exec(color)?.[1] ?? /\/\s*([\d.]+)\)$/.exec(color)?.[1] ?? 1));
  /**
   * cur の箱が、点 (x, y) で、フォーカス中の要素より手前に出ているか。elementsFromPoint は、手前から順に要素を返す。
   * above: 手前にある。below: 後ろにある。absent: 点の上に箱も内容もない (子だけが、はみ出して重なっている)。
   * unknown: 当たり判定を受けないなどの理由で、順番が分からない。
   */
  const layerAt = (cur: Element, anchor: Element, x: number, y: number): "above" | "below" | "absent" | "unknown" => {
    const root = cur.getRootNode();
    if (anchor !== el || el.getRootNode() !== root || !(root instanceof Document || root instanceof ShadowRoot)) return "unknown";
    const stack = root.elementsFromPoint(x, y);
    const own = stack.indexOf(el);
    if (own < 0) return "unknown";
    const at = stack.indexOf(cur);
    if (at >= 0) return at < own ? "above" : "below";
    const receives = [getComputedStyle(cur), getComputedStyle(cur, "::before"), getComputedStyle(cur, "::after")].every((each) => each.pointerEvents !== "none");
    return receives ? "absent" : "unknown";
  };
  /**
   * cur の背景と枠が、行の中に並ぶフォーカス中の要素より、必ず後ろに描かれるか。
   * 位置を指定していないブロックの背景は、同じ重なりの文脈にある行の中身より先に描かれる (CSS 2.2 の Appendix E)。
   * 重なりの文脈を作るものや、まとめて描かれるもの (浮動、inline-block、flex や grid の子) が間にあれば、そうとは言えない。
   */
  const backgroundBehind = (cur: Element, anchor: Element): boolean => {
    if (anchor !== el || !style.display.startsWith("inline")) return false;
    let common: Element | null = cur;
    for (; common && !common.contains(el); common = common.parentElement) {
      const cs = getComputedStyle(common);
      const parent = common.parentElement ? getComputedStyle(common.parentElement).display : "";
      if (!["block", "list-item", "flow-root", "flex", "grid"].includes(cs.display) || /flex|grid/.test(parent)) return false;
      if (cs.position !== "static" || cs.float !== "none" || cs.opacity !== "1" || cs.isolation !== "auto" || cs.mixBlendMode !== "normal" || cs.willChange !== "auto") return false;
      if ([cs.transform, cs.translate, cs.rotate, cs.scale, cs.perspective, cs.filter, cs.backdropFilter || "none", cs.clipPath, cs.maskImage || "none"].some((value) => value !== "none")) return false;
      if (cs.contain !== "none" || cs.containerType !== "normal" || cs.getPropertyValue("view-transition-name") === "auto") return false;
    }
    for (let up: Element | null = el; up && up !== common; up = up.parentElement) if (parseInt(getComputedStyle(up).zIndex, 10) < 0) return false;
    return common !== null;
  };
  /** 描かれている矩形。行の中の要素は、文字の上下の、行の高さからはみ出した部分を除く。padding と枠は残す。 */
  const lineBoxes = (cur: Element): DOMRect[] => {
    const cs = getComputedStyle(cur);
    return Array.from(cur.getClientRects()).map((r) => {
      if (cs.display !== "inline" || cur.matches("img, picture, video, canvas, svg, iframe, object, embed, input, select, textarea, button, meter, progress")) return r;
      const above = parseFloat(cs.paddingTop) + parseFloat(cs.borderTopWidth);
      const below = parseFloat(cs.paddingBottom) + parseFloat(cs.borderBottomWidth);
      const [from, to] = lineBand(r.top + above, r.bottom - below, cs.lineHeight);
      return new DOMRect(r.left, from - above, r.width, to + below - (from - above));
    });
  };
  /**
   * cur の箱がかかっているのは、行の高さからはみ出した部分だけか。どちらかの行そのものに食い込んでいれば false。
   * 字の下端が欠けることも、字のない余白だけが隠れることもある (書体による) ので、隠れているとも、いないとも言い切れない。
   * 画面に固定した要素は、並んだ行ではなく、上に重なるものなので、少しでもかかっていれば隠れとして数える。
   */
  const fringeOnly = (cur: Element, piece: DOMRect): boolean => {
    if (style.display !== "inline") return false;
    for (let up: Element | null = cur; up && !ownAncestors.has(up); up = flatUp(up)) if (/fixed|sticky/.test(getComputedStyle(up).position)) return false;
    const above = parseFloat(style.paddingTop) + parseFloat(style.borderTopWidth);
    const below = parseFloat(style.paddingBottom) + parseFloat(style.borderBottomWidth);
    const [from, to] = lineBand(piece.top + above, piece.bottom - below, style.lineHeight);
    return lineBoxes(cur).every((r) => Math.min(r.right, piece.right) <= Math.max(r.left, piece.left) || Math.min(r.bottom, to + below) - Math.max(r.top, from - above) <= 0.5);
  };
  /**
   * ::before か ::after が、点 (x, y) に描いているもの。擬似要素の矩形を返す API はないので、計算できるときだけ位置を求める。
   * text: 行の中の文字だけ。box: 箱や画像、または位置が分からないもの。unsure: 箱はこの点にないが、中の文字がはみ出しているかもしれない。
   */
  const pseudoAt = (cur: Element, pseudo: "::before" | "::after", x: number, y: number): "box" | "text" | "unsure" | null => {
    const cs = getComputedStyle(cur, pseudo);
    if (cs.content === "none" || cs.content === "normal" || cs.display === "none") return null;
    const plain = alpha(cs.backgroundColor) === 0 && cs.backgroundImage === "none" && cs.boxShadow === "none" && cs.filter === "none" && (cs.backdropFilter || "none") === "none" && ["top", "right", "bottom", "left"].every((side) => parseFloat(cs.getPropertyValue(`border-${side}-width`)) === 0);
    if (plain && cs.display === "inline" && cs.position === "static" && !/url\(|gradient\(|image/.test(cs.content)) return "text";
    const owner = getComputedStyle(cur);
    // cur を基準に置いた箱は、使われた値から矩形を求められる。移動だけの transform は足し、ほかの変形があれば、位置は分からないとする。
    if (cs.position === "absolute" && owner.position !== "static" && owner.display !== "inline" && owner.transform === "none" && cs.boxShadow === "none" && cs.filter === "none" && cs.translate === "none" && cs.rotate === "none" && cs.scale === "none") {
      const matrix = new DOMMatrix(cs.transform === "none" ? "" : cs.transform);
      const box = cur.getBoundingClientRect();
      const px = (name: string): number => parseFloat(cs.getPropertyValue(name));
      const extra = (a: string, b: string): number => (cs.boxSizing === "border-box" ? 0 : px(`padding-${a}`) + px(`padding-${b}`) + px(`border-${a}-width`) + px(`border-${b}-width`));
      const left = box.left + cur.clientLeft - cur.scrollLeft + px("left") + px("margin-left") + matrix.e;
      const top = box.top + cur.clientTop - cur.scrollTop + px("top") + px("margin-top") + matrix.f;
      const right = left + px("width") + extra("left", "right");
      const bottom = top + px("height") + extra("top", "bottom");
      const scaled = Math.abs(box.width - (cur as HTMLElement).offsetWidth) > 1 || Math.abs(box.height - (cur as HTMLElement).offsetHeight) > 1;
      if (!scaled && matrix.is2D && matrix.a === 1 && matrix.b === 0 && matrix.c === 0 && matrix.d === 1 && [left, top, right, bottom].every(Number.isFinite)) {
        if (x >= left - 1 && x <= right + 1 && y >= top - 1 && y <= bottom + 1) return "box";
        // 中の文字が、幅を指定した箱からはみ出していなければ、この点には何も描いていない。カウンターなど、測れない内容もある。
        if (cs.content === '""' || cs.overflow !== "visible") return null;
        const words = /^"([^"\\]*)"$/.exec(cs.content)?.[1];
        const pen = document.createElement("canvas").getContext("2d");
        if (words === undefined || !pen) return "unsure";
        pen.font = cs.font;
        return pen.measureText(words).width <= right - left + 1 && cs.letterSpacing === "normal" ? null : "unsure";
      }
    }
    return "box";
  };
  /**
   * 重なっている要素が、その点に何を描いているか。何も描いていなければ null。
   * box: 背景、枠、画像、部品など。text: 文字。overhang: 文字の矩形の、行の高さからはみ出した部分だけ。
   * fringe: 箱が、行の高さからはみ出した部分だけにかかっている。
   */
  const paintsAt = (hit: Element, piece: DOMRect, x: number, y: number): "box" | "text" | "fringe" | "overhang" | null => {
    const range = document.createRange();
    let opacity = 1;
    let box = false;
    let fringe = false;
    let text: "text" | "overhang" | null = null;
    const anchor = anchorFor(hit);
    for (let cur: Element | null = hit; cur && !cur.contains(anchor); cur = cur.parentElement) {
      const cs = getComputedStyle(cur);
      opacity *= Number(cs.opacity);
      if (box) continue;
      const layer = layerAt(cur, anchor, x, y);
      // フォーカス中の要素より後ろにあるものは、何を描いていても、隠さない。
      if (layer === "below") continue;
      const paintsBox = (): void => {
        if (fringeOnly(cur!, piece)) fringe = true;
        else box = true;
      };
      const effects = cs.boxShadow !== "none" || cs.filter !== "none";
      if (layer === "absent") {
        // 箱の外まで描くのは、影とフィルターだけ。届いているかは分からない。
        if (effects) paintsBox();
      } else {
        const background = alpha(cs.backgroundColor) > 0 || cs.backgroundImage !== "none" || cs.boxShadow !== "none";
        const rect = cur.getBoundingClientRect();
        const sides = [
          ["top", y - rect.top],
          ["bottom", rect.bottom - y],
          ["left", x - rect.left],
          ["right", rect.right - x],
        ] as const;
        const border = sides.some(([side, distance]) => cs.getPropertyValue(`border-${side}-style`) !== "none" && parseFloat(cs.getPropertyValue(`border-${side}-width`)) > distance && alpha(cs.getPropertyValue(`border-${side}-color`)) > 0);
        if (cur instanceof SVGElement || cur.matches("img, picture, video, canvas, iframe, object, embed, input, select, textarea, button, meter, progress")) paintsBox();
        else if (cs.filter !== "none" || (cs.backdropFilter || "none") !== "none") paintsBox();
        else if ((background || border) && !backgroundBehind(cur, anchor)) paintsBox();
        for (const pseudo of ["::before", "::after"] as const) {
          const drawn = pseudoAt(cur, pseudo, x, y);
          if (drawn === "box") {
            if (getComputedStyle(cur, pseudo).position === "static") paintsBox();
            else box = true;
          } else if (drawn === "unsure") {
            paintsBox();
          } else if (drawn === "text") {
            // 行の中の文字は、その要素の箱の高さの中に並ぶ。箱の外に出ているのは、行の高さからはみ出した部分だけ。
            if (y >= rect.top && y <= rect.bottom) text = "text";
            else text ??= "overhang";
          }
        }
      }
      for (const node of cur.childNodes) {
        if (!(node instanceof Text) || node.data.trim() === "") continue;
        range.selectNodeContents(node);
        for (const r of range.getClientRects()) {
          if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
          const [top, bottom] = lineBand(r.top, r.bottom, cs.lineHeight);
          if (y >= top && y <= bottom) text = "text";
          else text ??= "overhang";
        }
      }
    }
    if (opacity === 0) return null;
    if (box) return "box";
    if (text === "text" && !outsideOwnLine(piece, y)) return "text";
    return fringe ? "fringe" : text;
  };
  const ownLabels: Element[] = [...((el as HTMLInputElement).labels ?? []), ...kikori.referencedBy(el, "aria-labelledby")];
  const isField = el.matches("input, textarea, select, [role='textbox'], [role='searchbox'], [role='combobox'], [contenteditable]:not([contenteditable='false'])");
  /** 重なっている要素 hit が、フォーカス中の欄と一体の部品と読めるか。画面に固定したものは、欄とは別に動くので、数えない。 */
  const partOfField = (hit: Element): "label" | "padding" | null => {
    if (!isField) return null;
    const chain: Element[] = [];
    for (let cur: Element | null = hit; cur && !ownAncestors.has(cur); cur = flatUp(cur)) chain.push(cur);
    if (chain.some((cur) => /fixed|sticky/.test(getComputedStyle(cur).position))) return null;
    if (chain.some((cur) => ownLabels.includes(cur))) return "label";
    // 欄を囲むラベルは、欄の祖先なので chain に入らない。その中の文字は、ラベルの文字として読む。中のボタンやリンクは、ラベルとは別の部品なので、下の余白の条件で見る。
    if (ownLabels.some((label) => ownAncestors.has(label) && kikori.flatContains(label, hit)) && !chain.some((cur) => cur.matches("a[href], button, input, select, textarea, [role='button'], [role='link'], [tabindex]"))) return "label";
    const from = rect.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
    const to = rect.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
    const fits = (cur: Element): boolean => {
      const box = cur.getBoundingClientRect();
      return box.top >= rect.top - 1 && box.bottom <= rect.bottom + 1 && box.left >= rect.left - 1 && box.right <= rect.right + 1 && (box.right <= from + 1 || box.left >= to - 1);
    };
    // 中の小さいアイコンに当たっても、それを包む箱が欄の内容まで塗っていれば、余白に収まっているとは言えない。
    const draws = (cur: Element): boolean => {
      const cs = getComputedStyle(cur);
      return alpha(cs.backgroundColor) > 0 || cs.backgroundImage !== "none" || cs.boxShadow !== "none" || cs.filter !== "none" || (cs.backdropFilter || "none") !== "none" || ["top", "right", "bottom", "left"].some((side) => parseFloat(cs.getPropertyValue(`border-${side}-width`)) > 0);
    };
    return chain.every((cur, i) => (i > 0 && !draws(cur)) || fits(cur)) ? "padding" : null;
  };
  let obscuredByPart: "label" | "padding" | null = null;
  let obscuredByOther = false;
  if (clip && !visuallyHidden) {
    let covered = 0;
    let total = 0;
    let fringeBy: string | null = null;
    // 折り返したリンクや、段組みで分かれた要素は、いくつもの矩形に分かれて描かれる。全体を囲む長方形の中には、
    // 隣の文章やリンクが入る。囲みの中の点で見ると、隣にあるだけの要素に隠されたと取り違えるので、描かれている矩形ごとに見る。
    const pieces = Array.from(el.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
    for (const piece of pieces.length > 1 ? pieces : [rect]) {
      for (const fx of [0.1, 0.5, 0.9]) {
        for (const fy of [0.1, 0.5, 0.9]) {
          const x = piece.left + piece.width * fx;
          const y = piece.top + piece.height * fy;
          total++;
          if (x < 0 || y < 0 || x >= vw || y >= vh) {
            covered++;
            continue;
          }
          const hit = deepestAt(x, y);
          if (!hit || isOwn(hit)) continue;
          const paints = paintsAt(hit, piece, x, y);
          // 行の高さが小さいために、隣の行の文字の矩形が重なっただけの点は、隠れているとは数えない。
          if (paints === "overhang" || (paints === "text" && outsideOwnLine(piece, y))) continue;
          covered++;
          if (paints === "fringe") {
            obscuredFringe = true;
            fringeBy ??= kikori.selector(hit);
          } else obscuredBy ??= kikori.selector(hit);
          if (!kikori.paintsOver(hit, anchorFor(hit))) obscuredSolid = false;
          if (paints && paints !== "fringe") {
            obscuredPaints = true;
            const part = partOfField(hit);
            if (part) obscuredByPart ??= part;
            else obscuredByOther = true;
          }
        }
      }
    }
    obscuredBy ??= fringeBy;
    if (covered === total) obscured = obscuredBy ? "full" : "none";
    else if (covered > 0 && obscuredBy) obscured = "partial";
  }

  // 2.4.13: フォーカスのない部品の、太さ 2px の外周の面積を求める。
  // Understanding は、長方形を 4h + 4w、角の丸い長方形を 4h + 4w - (16 - 4π)r としている。
  // 一方で、外周と呼べる最も小さい表示は、部品の縁のすぐ内側に引いた太さ 2px の実線だとも述べている。
  // その線の面積は、長方形なら 4h + 4w - 16 で、上の式より小さい。この線を不足と報告しないよう、こちらを基準にする。
  // 縁からさらに内側へ離れた太さ 2px の線は、これに届かない (Understanding の Figure 4)。
  // https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html
  const band = (w: number, h: number, radii: number[]): number => {
    if (w <= 4 || h <= 4) return w * h;
    // 角 1 つにつき、外側の丸みで欠ける面積から、内側の丸みで欠ける面積を引く。
    return 4 * w + 4 * h - 16 - (1 - Math.PI / 4) * radii.reduce((sum, r) => sum + r ** 2 - Math.max(r - 2, 0) ** 2, 0);
  };
  // ブラウザは要素の縁を画素の境目に合わせて描くので、描かれた幅と高さは端数の分だけ小さくなることがある。
  // 不足と報告しないよう、幅と高さは切り捨てて使う。
  let boxWidth = Math.floor(rect.width);
  let boxHeight = Math.floor(rect.height);
  const fragments = Array.from(el.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
  // 段組みの段をまたいだ要素も、行をまたいだリンクと同じく、いくつかの箱に分かれる。
  const wrapped = fragments.length > 1;
  if (wrapped) {
    // 行をまたいで折り返すリンクは、1 行に並べた形で測ってよい (minimum bounding box の定義)。
    boxWidth = fragments.reduce((sum, r) => sum + Math.floor(r.width), 0);
    boxHeight = Math.floor(Math.max(...fragments.map((r) => r.height)));
  }
  const radius = (value: string): number => {
    const [first = "0", second = first] = value.split(" ");
    const px = (part: string, base: number): number => (part.endsWith("%") ? (parseFloat(part) / 100) * base : parseFloat(part)) || 0;
    // 楕円の角は、大きいほうの半径で丸い角とみなす。必要な面積を小さめに見積もることになる。
    return Math.min(Math.max(px(first, boxWidth), px(second, boxHeight)), Math.min(boxWidth, boxHeight) / 2);
  };
  let required = band(boxWidth, boxHeight, [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius].map(radius));
  if (wrapped) {
    // 外周 (perimeter) の定義は、形の境界線と、1 行に並べた形を囲む長方形のうち、短いほうである。
    // 境界線には、行と行が接して共有する部分を含めない。そこで、各行の長方形を合わせた形の境界線の長さも求める。
    // https://www.w3.org/TR/WCAG22/#dfn-perimeter
    // 何を部品の形と見るかは、見た目による (2.4.13 の注記 1)。行の間に隙間があっても、続く行はひとまとまりの形に見える。
    // ブラウザも、行ごとの枠が触れ合うと、まとめて外側の輪郭だけを描く。そこで、各行を次の行の上端まで伸ばして合わせる。
    const tops = [...new Set(fragments.map((r) => r.top))].sort((a, b) => a - b);
    const lines = fragments.map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: Math.max(r.bottom, tops.find((t) => t > r.top) ?? r.bottom) }));
    const xs = [...new Set(lines.flatMap((r) => [r.left, r.right]))].sort((a, b) => a - b);
    const ys = [...new Set(lines.flatMap((r) => [r.top, r.bottom]))].sort((a, b) => a - b);
    const filled = (i: number, j: number): boolean =>
      i >= 0 && j >= 0 && i < xs.length - 1 && j < ys.length - 1 && lines.some((r) => r.left <= xs[i]! && r.right >= xs[i + 1]! && r.top <= ys[j]! && r.bottom >= ys[j + 1]!);
    let boundary = 0;
    for (let i = 0; i < xs.length - 1; i++) {
      for (let j = 0; j < ys.length - 1; j++) {
        if (!filled(i, j)) continue;
        if (!filled(i - 1, j)) boundary += ys[j + 1]! - ys[j]!;
        if (!filled(i + 1, j)) boundary += ys[j + 1]! - ys[j]!;
        if (!filled(i, j - 1)) boundary += xs[i + 1]! - xs[i]!;
        if (!filled(i, j + 1)) boundary += xs[i + 1]! - xs[i]!;
      }
    }
    // 境界線のすぐ内側に引いた太さ 2px の線の面積は、つながった形 1 つにつき、長さの 2 倍より 16 小さい。
    // 形の数は行の数を超えないので、行の数で引いておく。画素の境目に合わせる端数の分として、1 行につき長さ 2px も引く。
    required = Math.min(required, Math.max(0, 2 * (boundary - 2 * lines.length) - 16 * lines.length));
  }
  // 枠も背景もない要素では、文字や画像の範囲だけが部品に見えることがある。その場合の面積も出しておく。
  // 段で分かれたブロックも同じ。段ごとに中身の範囲を求め、分かれる前の 1 つの箱に戻した大きさを使う。行で折り返したリンクは、行の形そのものが文字の範囲である。
  let minimum = required;
  if (wrapped && style.display !== "inline") {
    // 段で分かれたブロックは、行の折り返しではないので、部品の形をどう見るかが定まらない。分かれる前の 1 つの箱に戻した大きさも、下限に入れる。
    minimum = Math.min(minimum, band(Math.floor(Math.max(...fragments.map((r) => r.width))), Math.floor(fragments.reduce((sum, r) => sum + r.height, 0)), []));
  }
  if (!wrapped || style.display !== "inline") {
    const range = document.createRange();
    range.selectNodeContents(el);
    const contents = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
    const spans = (wrapped ? fragments : [null]).flatMap((piece) => {
      const inside = contents.filter((r) => !piece || (r.left + r.width / 2 >= piece.left && r.left + r.width / 2 <= piece.right && r.top + r.height / 2 >= piece.top && r.top + r.height / 2 <= piece.bottom));
      return inside.length > 0 ? [{ width: Math.max(...inside.map((r) => r.right)) - Math.min(...inside.map((r) => r.left)), height: Math.max(...inside.map((r) => r.bottom)) - Math.min(...inside.map((r) => r.top)) }] : [];
    });
    if (spans.length > 0) minimum = Math.min(minimum, band(Math.floor(Math.max(...spans.map((each) => each.width))), Math.floor(spans.reduce((sum, each) => sum + each.height, 0)), []));
  }
  // ブラウザが自前で描くフォーム部品は、角の丸みが border-radius に現れない。最も丸い形の面積も下限に入れる。
  if (style.appearance !== "none") {
    const round = Math.min(boxWidth, boxHeight) / 2;
    minimum = Math.min(minimum, band(boxWidth, boxHeight, [round, round, round, round]));
  }
  const WIDGET_ROLES = ["button", "link", "checkbox", "radio", "switch", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "slider", "spinbutton", "textbox", "searchbox", "combobox", "treeitem", "gridcell"];
  const operable = el.matches("a[href], button, input, select, textarea, summary") || WIDGET_ROLES.includes(el.getAttribute("role") ?? "");
  const irregular = rotated || el instanceof SVGElement || el.tagName === "AREA" || style.clipPath !== "none" || (style.maskImage || "none") !== "none";
  const nearEdge = rect.left < margin || rect.top < margin || rect.right > vw - margin || rect.bottom > vh - margin;
  const doubt = irregular ? "shape" : !operable ? "not-component" : el.hasAttribute("aria-activedescendant") ? "sub-component" : nearEdge ? "edge" : null;

  const editable =
    el.isContentEditable ||
    el.tagName === "TEXTAREA" ||
    (el.tagName === "INPUT" && !["button", "submit", "reset", "checkbox", "radio", "range", "color", "file", "image"].includes((el as HTMLInputElement).type));

  return {
    kind: "element",
    index,
    revisit,
    info: kikori.describe(el),
    isFrame: el.tagName === "IFRAME" || el.tagName === "FRAME",
    innerStops: el.matches("input[type='date'], input[type='time'], input[type='datetime-local'], input[type='month'], input[type='week'], video[controls], audio[controls]"),
    editable,
    visuallyHidden,
    pinned,
    tabindex: el.getAttribute("tabindex"),
    docTop: rect.top + window.scrollY,
    docBottom: rect.bottom + window.scrollY,
    clip,
    obscured,
    obscuredBy,
    obscuredSolid,
    obscuredPaints,
    obscuredFringe,
    obscuredByPart: obscuredByOther ? null : obscuredByPart,
    outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`,
    outlineOffset: parseFloat(style.outlineOffset) || 0,
    appearance: { required, minimum, doubt },
  };
}

/** ブラウザ側で実行する。外側の変数は参照できない。 */
function collectStatic(clickSelectors: string[]): StaticReport {
  const kikori = window.__kikori;
  // 複合ウィジェットの中で tabindex="-1" を使い分ける役割 (tab, menuitem, option など) は含めない。
  const STANDALONE_ROLES = ["button", "link", "checkbox", "switch", "textbox", "searchbox", "combobox", "slider", "spinbutton"];
  // contenteditable="false" は編集できず、フォーカスもできない。
  // SVG のリンクは、xlink:href でもフォーカスを受ける。
  const NATIVE = 'a[*|href], button, input, select, textarea, summary, [contenteditable]:not([contenteditable="false" i])';

  const usable = (el: Element): boolean =>
    kikori.isVisible(el) && el.getAttribute("aria-disabled") !== "true" && kikori.flatClosest(el, "[inert], [aria-hidden='true']") === null;
  /**
   * tabindex の値。HTML の整数の読み取りと同じく、先頭の空白と符号のあとの数字だけを読む ("0abc" は 0、"+1" と "1.5" は 1)。
   * 数字で始まらない値 (""、"abc") は、属性がないのと同じで null。
   */
  const tabindexOf = (el: Element): number | null => {
    const match = /^\s*([+-]?\d+)/.exec(el.getAttribute("tabindex") ?? "");
    return match ? Number(match[1]) : null;
  };
  const focusable = (el: Element): boolean => tabindexOf(el) !== null || el.matches(NATIVE);
  /** Tab キーで届くか。tabindex が負の要素は、スクリプトからフォーカスできるだけで、Tab では届かない。 */
  const tabbable = (el: Element): boolean => {
    const value = tabindexOf(el);
    return value === null ? el.matches(NATIVE) : value >= 0;
  };

  const positiveTabindex = Array.from(document.querySelectorAll("[tabindex]"))
    .filter((el) => (tabindexOf(el) ?? 0) > 0 && kikori.isVisible(el))
    .map(kikori.describe);

  // aria-activedescendant で項目を示すウィジェットでは、フォーカスは入れ物に置いたままにする。中の項目にフォーカスが
  // 来ないのが正しい作りである (WAI-ARIA の aria-activedescendant、APG の "Managing Focus in Composites")。
  // 数えるのは、表示されていて、フォーカスできる入れ物だけ。Tab で届かない入れ物の中の項目は、キーボードで届くとは言い切れない。
  const owners = Array.from(document.querySelectorAll("[aria-activedescendant]")).filter((owner) => focusable(owner) && kikori.isVisible(owner));
  const idList = (el: Element, name: string): Element[] =>
    (el.getAttribute(name) ?? "")
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => window.__kikori.byId(el, id))
      .filter((node): node is HTMLElement => node !== null);
  // 矢印キーで項目を移るウィジェット。項目の 1 つだけを Tab で届くようにし、ほかは tabindex="-1" にする作り (roving tabindex) が
  // 正しい。メニューは、開いたときにスクリプトが項目へフォーカスを移すので、Tab で届く項目がなくてもよい。メニューバーには、
  // Tab で届く項目が 1 つ要る (APG の Menu and Menubar Pattern)。
  const COMPOSITE = '[role="toolbar"], [role="tablist"], [role="menu"], [role="menubar"], [role="listbox"], [role="tree"], [role="treegrid"], [role="grid"], [role="radiogroup"]';
  /** el が、入れ物 owner の aria-activedescendant が示す項目か、そのウィジェットの中の項目か。 */
  const managedBy = (owner: Element, el: Element): boolean => {
    // いま示されている項目と、その中の要素。
    if (idList(owner, "aria-activedescendant").some((active) => active === el || active.contains(el))) return true;
    // 入れ物の子孫。
    if (owner.contains(el)) return true;
    // 入れ物が aria-controls や aria-owns で結び付けた要素 (コンボボックスの一覧など) の中では、composite の role の中の項目だけ。
    // aria-owns で結び付けた要素は入れ物の子になるので、入れ物が composite の role を持てば、その中の項目も composite の中にある。
    const composite = el.parentElement?.closest(COMPOSITE);
    const inComposite = (part: Element): boolean => composite != null && part.contains(composite);
    if (idList(owner, "aria-controls").some((part) => part.contains(el) && inComposite(part))) return true;
    return idList(owner, "aria-owns").some((part) => part.contains(el) && (owner.matches(COMPOSITE) || inComposite(part)));
  };
  const inManagedGroup = (el: Element): boolean => {
    const group = el.parentElement?.closest(COMPOSITE);
    if (!group) return false;
    if (group.getAttribute("role") === "menu") return true;
    return tabbable(group) || Array.from(group.querySelectorAll(`[tabindex], ${NATIVE}`)).some((other) => other !== el && tabbable(other) && usable(other));
  };
  /** 祖先へたどる。slot に差し込まれた要素は slot へ、Shadow DOM の最上位の要素は、その host へ進む。 */
  const up = (node: Element): Element | null => {
    if (node.assignedSlot) return node.assignedSlot;
    if (node.parentElement) return node.parentElement;
    const parent = node.parentNode;
    return parent instanceof ShadowRoot ? parent.host : null;
  };
  const candidates = Array.from(document.querySelectorAll(STANDALONE_ROLES.map((r) => `[role="${r}"]`).join(",")))
    // roving tabindex の項目として認めるのは、負の tabindex が付いたものだけ。tabindex のない項目は、スクリプトからもフォーカスできない。
    .filter((el) => usable(el) && !tabbable(el) && !(focusable(el) && inManagedGroup(el)));
  /** el の子孫のうち、Tab キーで届き、使える最初の要素。開いた Shadow DOM の中も探す。 */
  const tabbableInside = (el: Element): Element | null => {
    const roots: (Element | ShadowRoot)[] = [el];
    if (el.shadowRoot) roots.push(el.shadowRoot);
    for (let i = 0; i < roots.length; i++) {
      for (const node of roots[i]!.querySelectorAll("*")) {
        if (node.shadowRoot) roots.push(node.shadowRoot);
        if (node.matches(`[tabindex], ${NATIVE}`) && !node.matches(":disabled") && tabbable(node) && usable(node)) return node;
      }
    }
    return null;
  };
  /** 文字を入力する欄か。WAI-ARIA 1.1 の combobox は、中のこの欄がフォーカスを受ける。 */
  const TEXT_ENTRY = 'input:not([type]), input[type="text" i], input[type="search" i], input[type="email" i], input[type="tel" i], input[type="url" i], [role="textbox"], [role="searchbox"]';
  const unreachableRoles: StaticReport["unreachableRoles"] = [];
  // Tab キーでの一巡で、実際にフォーカスを受けた要素。中が見えない閉じた shadow root の部品も、ここで届いたと分かる。
  const reached = new Set<unknown>(window.__kikoriFocus?.seen ?? []);
  for (const el of candidates) {
    if (reached.has(el)) continue;
    const managing = owners.filter((owner) => managedBy(owner, el));
    if (managing.some(tabbable)) continue;
    // 役割を付けた外枠の中に、Tab キーで届く部品がある。キーボードのフォーカスは中の部品が受ける作りで、外枠に届かなくてもよい。
    // WAI-ARIA 1.1 の combobox は、外枠が combobox の役割を持ち、中のテキストボックスがフォーカスを受ける形と定めていたので、報告しない。
    // それ以外 (label に付けた switch など) は、中の部品で外枠の部品を操作できるかが分からないので、要確認にする。
    const inner = tabbableInside(el);
    if (inner) {
      if (el.getAttribute("role") === "combobox" && inner.matches(TEXT_ENTRY)) continue;
      unreachableRoles.push({ ...kikori.describe(el), doubt: "focusable-descendant", descendant: kikori.selector(inner) });
      continue;
    }
    // 役割を付けた label が指す欄に、Tab キーで届く。画面から隠した欄を label で見せる作り (ファイルの選択、切り替えスイッチなど) では、欄がフォーカスを受ける。
    // 欄は 1px に縮めて隠すことが多いので、見えているかは問わず、描かれているかだけを見る。
    const control = el instanceof HTMLLabelElement ? el.control : null;
    if (control && tabbable(control) && !control.matches(":disabled") && control.checkVisibility({ visibilityProperty: true }) && kikori.flatClosest(control, "[inert]") === null) {
      unreachableRoles.push({ ...kikori.describe(el), doubt: "labelled-control", descendant: kikori.selector(control) });
      continue;
    }
    // aria-disabled は、フォーカスできる子孫にも及ぶ (WAI-ARIA 1.2)。フォーカスできない部品まで無効と言えるかは決めきれない。
    const disabled = kikori.flatClosest(el, "[aria-disabled='true']");
    if (disabled) {
      unreachableRoles.push({ ...kikori.describe(el), doubt: "disabled-ancestor", ancestor: kikori.selector(disabled) });
      continue;
    }
    // フォーカスはできても Tab で届かない入れ物の中の項目。入れ物にスクリプトがフォーカスを移すのかどうかは、分からない。
    if (managing.length > 0) {
      unreachableRoles.push({ ...kikori.describe(el), doubt: "owner-not-tabbable", ancestor: kikori.selector(managing[0]!) });
      continue;
    }
    // 負の tabindex が付いた部品は、スクリプトがフォーカスを移せば使える。Tab では届かないので、問題がないとも言い切れない。
    if (focusable(el)) {
      unreachableRoles.push({ ...kikori.describe(el), doubt: "negative-tabindex" });
      continue;
    }
    // Tab で届く祖先の中にあるときは、祖先がキー操作を受けて中の部品を動かしているかもしれない。
    // 中の部品だけを単独で操作できないこともあるので、問題がないとも言い切れない。
    // tabindex が負の祖先 (ダイアログの入れ物など) は、中の部品を操作する場所とは言えないので、数えない。
    // body と html も数えない。ページ全体に tabindex="0" が付いていても、中の部品を操作する場所にはならない。
    let ancestor = up(el);
    while (ancestor && ancestor !== document.body && ancestor !== document.documentElement && !tabbable(ancestor)) ancestor = up(ancestor);
    if (ancestor === document.body || ancestor === document.documentElement) ancestor = null;
    unreachableRoles.push(ancestor ? { ...kikori.describe(el), doubt: "focusable-ancestor", ancestor: kikori.selector(ancestor) } : kikori.describe(el));
  }

  const withClick = new Set<Element>(document.querySelectorAll("[onclick]"));
  for (const selector of clickSelectors) {
    try {
      const el = document.querySelector(selector);
      if (el && el !== document.body && el !== document.documentElement) withClick.add(el);
    } catch {
      // セレクタとして使えない文字列 (document、window など) は対象外。
    }
  }
  const clickOnly = Array.from(withClick)
    .filter((el) => usable(el) && !focusable(el) && !el.hasAttribute("role") && el.closest(NATIVE) === null && el.querySelector(NATIVE) === null)
    .map(kikori.describe);

  return { positiveTabindex, unreachableRoles, clickOnly };
}

/**
 * 役割のない部品 (F59) と、ポインタ専用の処理しか持たない部品 (F54) を探した結果から、2.1.1 を確かめたと言えるかと、補足を決める。
 * 探す途中で失敗したときは、黙って何もなかったことにせず、補足に書く。
 * F54 の部品を探せなかったか、イベントの処理を読めなかった (complete が false) ときは、キーボードで操作できない部品が残りうるので、
 * 2.1.1 を確かめたことにしない。F59 は 4.1.2 の失敗例で、この検査は 4.1.2 を確かめたとは言わないので、補足だけを書く。
 */
export function pointerSearchCoverage(roleless: object | null, pointerOnly: { complete: boolean } | null): { keyboardChecked: boolean; notes: string[] } {
  const notes: string[] = [];
  if (roleless === null) {
    notes.push(
      tr(
        "4.1.2 (F59): 役割のない部品を探す途中で失敗したため、tabindex と操作の処理だけで作った部品は探していません。",
        "4.1.2 (F59): Looking for controls without a role failed, so controls built only from tabindex and handlers were not looked for.",
      ),
    );
  }
  if (pointerOnly === null) {
    notes.push(
      tr(
        "2.1.1 (F54): ポインタ専用の処理しか持たない部品を探す途中で失敗したため、探していません。そのため、2.1.1 は確かめたことにしていません。",
        "2.1.1 (F54): Looking for controls with only pointer handlers failed, so they were not looked for. So 2.1.1 is not counted as checked.",
      ),
    );
  } else if (!pointerOnly.complete) {
    notes.push(
      tr(
        "2.1.1 (F54): ポインタ専用の処理しか持たない部品を探し切れなかったため、2.1.1 は確かめたことにしていません。",
        "2.1.1 (F54): Controls with only pointer handlers could not all be looked for, so 2.1.1 is not counted as checked.",
      ),
    );
  }
  return { keyboardChecked: pointerOnly?.complete === true, notes };
}
