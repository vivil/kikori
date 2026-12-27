import { pageSettled } from "./settle.js";
import { sameDocument } from "./pageUrls.js";
import type { Page, Request } from "playwright";
import { snap } from "./record.js";
import { criterion, type Level, type WcagVersion } from "../criteria.js";
import { tr } from "../i18n.js";
import { lowerToReview } from "../findings.js";
import { SC, type Finding } from "../types.js";
import { runAxe } from "./checks/axe.js";
import { regionOf, setRegion } from "./regions.js";
import { findRolelessControls } from "./roleless.js";
import { RISKY_ACTION_NAME, STATE_TOGGLE_NAME } from "./riskyLinks.js";
import { takeEffects, trackCauses, trackEffects, type ChangeLog } from "./causes.js";
import { CheckTimeoutError, closeWebSockets, DEFAULT_DEADLINE_MS, deadlineLength, freezeNetwork, getPlatform, holdNavigations, lengthOf, outOfTime, withDeadline, withPage, type NavigationHold, type PageOptions } from "./page.js";
import { getWebSettings } from "./settings.js";

/**
 * 操作のあとで現れる内容を調べる。ダイアログ、メニュー、タブ、アコーディオンの中身は、
 * ページを開いただけでは見えないので、ほかの検査は調べていない。
 *
 * ページを操作する検査なので、次の決まりを守る。
 * - 押すのは、開閉することをマークアップが宣言している部品。名前から推し量って押すことはしない。
 * - 例外として、ページに隠れたダイアログかメニューがあるときだけ、宣言のないボタンも押す。
 *   送信ボタンと、取り消せないことを思わせる名前のボタンは押さない。押したボタンは、結果に kind: "undeclared" として残る。
 * - 開いた中に切り替えスイッチ (role="switch" など) があれば、1 つずつ押して、状態の宣言が見た目と一緒に変わるかを見る。
 * - 押す部品は、ここで決める。呼び出し側は指定できない。
 * - 部品ごとに、専用のページを開き直して 1 つだけ押す。入れ子は開かない。
 * - 押す前に、GET 以外の通信を止める。ログイン状態を読み込んでいるときは、通信をすべて止める。
 * - 押してページが移動したら、その部品は対象から外して記録する。
 */

/**
 * 部品の種類。
 * - disclosure: aria-expanded="false" を持つ
 * - popup: aria-haspopup を持ち、aria-expanded を持たない
 * - tab: role="tab" で、選ばれていない
 * - details: 閉じている details の summary
 * - popover: popovertarget か commandfor で、ポップオーバーや dialog を開く
 * - undeclared: 開閉の宣言がないボタン。ページに隠れたダイアログかメニューがあるときだけ押す
 */
export type WidgetKind = "disclosure" | "popup" | "tab" | "details" | "popover" | "undeclared";

/**
 * 押した結果。
 * - opened: 状態が変わった、または内容が現れた
 * - no-change: 押しても、状態も内容も変わらなかった
 * - navigated: ページが移動した、または移動しようとした
 * - could-not-press: 押せなかった
 */
export type StateOutcome = "opened" | "no-change" | "navigated" | "could-not-press";

export interface Widget {
  selector: string;
  name: string;
  kind: WidgetKind;
}

export interface DialogReport {
  selector: string;
  /** aria-modal="true" か、showModal() で開いたものか */
  modal: boolean;
  /** showModal() で開いたものか。このときは、ブラウザが外の内容を操作できなくする */
  native: boolean;
  /** 開いた直後に、フォーカスが中にあったか */
  focusInside: boolean;
  /** Tab を押し続けて、フォーカスが中にとどまったか。確かめられなかったときは null */
  tabStaysInside: boolean | null;
  /** Escape で閉じたか。確かめなかったときは null */
  closesOnEscape: boolean | null;
  /** 閉じたあと、フォーカスが押した部品に戻ったか。確かめられなかったときは null */
  focusReturns: boolean | null;
}

export interface StateReport extends Widget {
  outcome: StateOutcome;
  /** 宣言された状態 (aria-expanded など) が、押したあとで変わったか。宣言を持たない種類では null */
  stateChanged: boolean | null;
  /** 押したあとに現れた内容の、いちばん外側の要素 */
  revealed: { selector: string; role: string; text: string }[];
  /** 押したあとに出た GET の要求の宛先。クエリは落とす。通信をすべて止めているときは空 */
  requests: string[];
  dialog?: DialogReport;
  /** 現れた内容に axe をかけて見つかった指摘 */
  findings: Finding[];
  /** 現れた内容の中で押した切り替えスイッチ */
  switches?: SwitchReport[];
  /** 現れた内容の、いちばん外側の要素の数。revealed は MAX_REVEALED 件までなので、これより少ないことがある */
  revealedTotal?: number;
  /** 開いた状態で調べた検査 (axe、役割のない部品、切り替えスイッチ) の補足と、失敗して調べられなかったこと */
  checkNotes?: string[];
}

export interface SwitchReport {
  selector: string;
  name: string;
  /** 状態を伝える属性 (aria-checked か aria-pressed)。ネイティブのチェックボックスとラジオボタンでは checked */
  attribute: string;
  before: string | null;
  after: string | null;
  /** class、style 属性、文字のどれかが変わったか */
  lookChanged: boolean;
}

export interface StatesReport {
  states: StateReport[];
  /** 押さなかった部品の数と、その理由 */
  skipped: Record<SkipReason, number>;
  /** メニューらしい名前を持つのに、開閉を宣言していないボタン。pressed は、押して中身を確かめたか */
  undeclared: { selector: string; name: string; pressed?: boolean }[];
  frozen: boolean;
  /** キーボードの操作を試したか。試せないブラウザでは false */
  keyboard: boolean;
  /** 検査の全体に許した時間を使い切ったため、押さなかった部品と、その時間 (ミリ秒)。使い切らなければ付かない */
  outOfTime?: { widgets: Widget[]; deadlineMs: number };
  /** ページを開いたときに withPage が付けた補足 (止めた読み込み、iframe、エラーの応答など)。同じものは 1 回だけ */
  notes?: string[];
}

/**
 * 押さなかった理由。
 * - risky-name: 削除、購入、送信、ログアウトなどを思わせる名前
 * - toggle: 開閉ではなく、状態を変えるためのトグル
 * - link: ページを移動するリンク
 * - submit: フォームの送信ボタン
 * - not-a-button: ボタンとして押す部品ではない (入力欄など)
 * - disabled: 無効になっている
 * - hidden: 見えていない
 * - same-group: 同じ並びの部品を、すでに試した
 * - over-limit: 1 ページで試す数の上限を超えた
 */
export type SkipReason = "risky-name" | "toggle" | "link" | "submit" | "not-a-button" | "disabled" | "hidden" | "same-group" | "over-limit";

/** 1 ページで押す部品の数の上限 */
export const MAX_WIDGETS = 10;
/** 同じ並びの部品 (アコーディオンの項目など) のうち、押す数 */
const PER_GROUP = 2;
/** 開いたあと、表示が落ち着くのを待つ時間の上限 (ミリ秒) */
const STABLE_TIMEOUT_MS = 1500;
/** モーダルの中で Tab を押す回数の上限 */
const MAX_TABS = 25;
/** 1 つの部品について報告する、現れた内容の数の上限 */
const MAX_REVEALED = 5;
/** 何も押さずに開いたページで、ひとりでに出たり消えたりする内容を見張る時間 (ミリ秒) */
const UNPRESSED_WATCH_MS = 2500;
const MAX_UNDECLARED = 5;
/** 宣言のないボタンを押す数の上限 */
const MAX_UNDECLARED_PRESS = 3;
/** 開いた中で押す切り替えスイッチの数の上限 */
const MAX_SWITCHES = 3;
/** 1 つの部品について残す、押したあとの要求の宛先の数の上限 */
const MAX_REQUESTS = 10;

interface Plan {
  widgets: Widget[];
  skipped: Record<SkipReason, number>;
  undeclared: { selector: string; name: string }[];
}

export interface StatesOptions extends Omit<PageOptions, "viewport"> {
  viewport?: PageOptions["viewport"];
  level: Level;
  wcag: WcagVersion;
}

/**
 * 開閉を宣言している部品を集め、1 つずつ、開き直したページで押して調べる。
 * 部品ごとにページを開き直すが、時間の上限 (deadlineMs、既定は DEFAULT_DEADLINE_MS) は、検査の全体で 1 つにする。
 * 使い切ったら残りの部品は押さず、押さなかった部品を outOfTime に返す。
 */
export function probeStates(options: StatesOptions): Promise<StatesReport> {
  return withDeadline(options.deadlineMs ?? DEFAULT_DEADLINE_MS, () => probeWithin(options));
}

async function probeWithin(options: StatesOptions): Promise<StatesReport> {
  const viewport = options.viewport ?? { width: 1280, height: 720 };
  const pageOptions = { ...options, viewport, check: "states" };
  // ログイン状態のまま操作すると、本人の権限で何かが実行されかねない。通信をすべて止める。
  const frozen = getWebSettings().storageState !== null;
  // キーボードの検査ができないブラウザでは、Tab と Escape を試さない。
  const keyboard = !getPlatform().unsupported.has("check_keyboard_focus");

  const plan = await withPage(pageOptions, (page) => page.evaluate(planStates, { max: MAX_WIDGETS, perGroup: PER_GROUP, maxUndeclared: MAX_UNDECLARED, maxUndeclaredPress: MAX_UNDECLARED_PRESS, risky: RISKY_ACTION_NAME.source, toggle: STATE_TOGGLE_NAME.source }));
  /** 押した結果と、その中の、押したこととのつながりが見えない内容 */
  const tries: { state: StateReport; doubts: Doubts }[] = [];
  // ページを開くたびに withPage が付ける補足は、結果の notes に移す。部品ごとの結果には残さない。
  const pageNotes = new Set<string>((plan as { notes?: string[] }).notes ?? []);
  /** 時間を使い切ったため、押さなかった部品。押している途中で打ち切った部品も含める */
  const cut: Widget[] = [];
  for (const widget of plan.widgets) {
    if (outOfTime()) {
      cut.push(widget);
      continue;
    }
    const doubts: Doubts = { shown: [], dialog: null, movedElsewhere: false };
    const state = await withPage(pageOptions, (page) => openOne(page, widget, { frozen, keyboard, level: options.level, wcag: options.wcag, doubts })).catch(
      (error: unknown): StateReport | null =>
        error instanceof CheckTimeoutError && outOfTime() ? null : { ...widget, outcome: "could-not-press", stateChanged: null, revealed: [], requests: [], findings: [] },
    );
    if (!state) {
      cut.push(widget);
      continue;
    }
    const carried = state as StateReport & { notes?: string[] };
    for (const note of carried.notes ?? []) pageNotes.add(note);
    delete carried.notes;
    tries.push({ state, doubts });
  }
  // タイマーで出たり消えたりする広告などが、たまたま押した直後に現れることがある。つながりが見えないだけでは、押した結果ではないと決めない。
  // 何も押さないページを 1 回だけ開き、そこでも出たり消えたりした内容を、押した結果から除く。押し直しはしない。始めに見つけたほかの内容と指摘は、そのまま残る。
  const asked = tries.flatMap((each) => each.doubts.shown);
  if (asked.length > 0 && !outOfTime()) {
    const own = await withPage(pageOptions, async (page) => {
      // 見張る間もページの処理は動く。押すときと同じように、サーバーのデータを変えさせない。
      await protect(page, frozen);
      return { found: await page.evaluate(watchUnpressed, { shown: asked, ms: UNPRESSED_WATCH_MS }) };
    }).catch(() => ({ found: [] as boolean[] }));
    let at = 0;
    for (const each of tries) {
      const dropped = new Set(each.doubts.shown.filter(() => own.found[at++] === true).map((one) => one.index));
      if (dropped.size > 0) each.state = withoutRegions(each.state, dropped, each.doubts);
    }
  }
  const states = tries.map((each) => each.state);
  const pressed = new Set(states.filter((state) => state.kind === "undeclared" && state.outcome !== "could-not-press").map((state) => state.selector));
  const undeclared = plan.undeclared.map((button) => ({ ...button, pressed: pressed.has(button.selector) }));
  return {
    states,
    skipped: plan.skipped,
    undeclared,
    frozen,
    keyboard,
    ...(cut.length > 0 ? { outOfTime: { widgets: cut, deadlineMs: deadlineLength() ?? DEFAULT_DEADLINE_MS } } : {}),
    ...(pageNotes.size > 0 ? { notes: [...pageNotes] } : {}),
  };
}

/** 押した結果のうち、押したこととは別に現れたかもしれないもの */
interface Doubts {
  shown: Shown[];
  /** 調べたダイアログが、revealed の何番めの中にあるか */
  dialog: number | null;
  /** 原因の分からない移動が始まったか。何も開いていなければ、押した結果の移動とみなす */
  movedElsewhere: boolean;
}

/**
 * 押した結果から、revealed の dropped 番めの内容と、その中の指摘、スイッチ、ダイアログを除く。
 * どの内容のものか分からない指摘が 1 つでもあれば、何も除かない。持ち主のいない指摘を残すことも、開いた内容の指摘を消すこともしないため。
 */
export function withoutRegions(state: StateReport, dropped: ReadonlySet<number>, doubts: Pick<Doubts, "dialog" | "movedElsewhere">): StateReport {
  const found = [...state.findings, ...(state.switches ?? [])];
  if (found.some((each) => regionOf(each) === null)) return state;
  const kept = (each: object): boolean => !dropped.has(regionOf(each)!);
  const revealed = state.revealed.filter((_, index) => !dropped.has(index));
  const { switches, dialog, revealedTotal, ...rest } = state;
  const total = (revealedTotal ?? state.revealed.length) - dropped.size;
  // 部品の状態が変わったのに、開いた内容が 1 つも残らないなら、除こうとした内容が、開いた内容だったのかもしれない。
  if (total === 0 && state.stateChanged === true) return state;
  if (total === 0) {
    const { checkNotes: _notes, ...bare } = rest;
    return { ...bare, outcome: doubts.movedElsewhere ? "navigated" : "no-change", revealed: [], findings: [] };
  }
  const keptSwitches = switches?.filter(kept) ?? [];
  return {
    ...rest,
    revealed,
    findings: state.findings.filter(kept),
    ...(keptSwitches.length > 0 ? { switches: keptSwitches } : {}),
    ...(dialog && (doubts.dialog === null || !dropped.has(doubts.dialog)) ? { dialog } : {}),
    ...(total > revealed.length ? { revealedTotal: total } : {}),
  };
}

/**
 * 部品を押す前や、押さずに見張る前に、ページがサーバーのデータを変えたり、別の場所へ移ったりしないようにする。
 * GET 以外の要求、移動、新しいウィンドウの読み込み、WebSocket を止める。frozen なら、通信をすべて止める。
 * onRequest には、通した要求を渡す。onMove は、移動か新しいウィンドウを止めたときに呼ぶ。
 */
async function protect(page: Page, frozen: boolean, on: { request?: (request: Request) => void; move?: () => void } = {}): Promise<NavigationHold> {
  // 要求は、ページごとではなく、ブラウザの文脈ごとに確かめる。新しく開いたウィンドウの読み込みも、同じ決まりで止まる。
  await page.context().route("**/*", (route) => {
    const request = route.request();
    let own = false;
    let top = false;
    try {
      const frame = request.frame();
      own = frame.page() === page;
      top = frame.parentFrame() === null;
    } catch {
      // どのページの要求か分からないものは、通さない。開いたばかりのウィンドウの最初の読み込みが、これにあたる。
      if (request.isNavigationRequest()) on.move?.();
      return route.abort("blockedbyclient");
    }
    // 新しく開いたウィンドウには、何も読み込ませない。
    if (!own) {
      if (request.isNavigationRequest() && top) on.move?.();
      return route.abort("blockedbyclient");
    }
    if (request.isNavigationRequest() && top) {
      on.move?.();
      // 中身のない応答を返すと、ブラウザは移動をやめて、いまのページを残す。
      return route.fulfill({ status: 204, body: "" });
    }
    // GET 以外の要求を止めて、サーバー側のデータを変えない。
    if (request.method() !== "GET" && request.method() !== "HEAD") return route.abort("blockedbyclient");
    on.request?.(request);
    return route.fallback();
  });
  // 移動は、原因のイベントと一緒に記録して止める。押したことと関係のないタイマーが始めた移動を、見分けるため。
  const hold = await holdNavigations(page);
  if (frozen) await freezeNetwork(page);
  // ログイン状態がなくても、開いている WebSocket は、押した操作をサーバーへ伝えうる。GET 以外の要求と同じく、押す前に閉じる。
  // 通信の全体は止めない。開いたときに GET で読み込む内容は、現れるようにする。
  else await closeWebSockets(page);
  // 新しく開いたウィンドウは、すぐに閉じる。
  page.on("popup", (popup) => {
    on.move?.();
    void popup.close().catch(() => undefined);
  });
  return hold;
}

async function openOne(page: Page, widget: Widget, options: { frozen: boolean; keyboard: boolean; level: Level; wcag: WcagVersion; doubts: Doubts }): Promise<StateReport> {
  const base: StateReport = { ...widget, outcome: "could-not-press", stateChanged: null, revealed: [], requests: [], findings: [] };
  const startUrl = page.url();
  let navigated = false;
  let pressedAt = false;
  const requests = new Set<string>();
  /** 一覧に入れた要求と、その宛先。止めた要求を一覧から除くために使う。 */
  const listed = new Map<Request, string>();
  // ほかの決まり (許していないホストなど) で kikori が止めた要求は、ブラウザの外に出ていないので、一覧から除く。
  // 応答が来なかった要求や、遅い要求は、サーバーに着いたかもしれないので残す。
  page.on("requestfailed", (request) => {
    const key = listed.get(request);
    if (key === undefined || !/ERR_BLOCKED_BY_CLIENT/i.test(request.failure()?.errorText ?? "")) return;
    listed.delete(request);
    if (![...listed.values()].includes(key)) requests.delete(key);
  });
  const hold = await protect(page, options.frozen, {
    move: () => {
      navigated = true;
    },
    request: (request) => {
      // 押したあとに出た要求の宛先は、あとで確かめられるように残す。通信をすべて止めているときは、外に出ないので残さない。
      if (!pressedAt || options.frozen) return;
      try {
        const target = new URL(request.url());
        if (!/^https?:$/.test(target.protocol)) return;
        const key = target.origin + target.pathname;
        if (!requests.has(key) && requests.size >= MAX_REQUESTS) return;
        requests.add(key);
        listed.set(request, key);
      } catch {
        // URL として読めない宛先は、残さない。
      }
    },
  });

  await trackCauses(page);
  const marked = await page.evaluate(markBefore, { selector: widget.selector, name: widget.name });
  if (marked === "missing") return base;
  if (marked === "different") {
    // 開き直したページでは、同じセレクタが名前の違う要素を指していた。別の部品を押さないよう、押さずに記録する。
    return {
      ...base,
      checkNotes: [
        tr(
          `「${widget.name || widget.selector}」は、ページを開き直すと、同じセレクタ (${widget.selector}) が名前の違う要素を指していたので、押していません。`,
          `"${widget.name || widget.selector}" was not pressed, because after the page was opened again the same selector (${widget.selector}) pointed to an element with another name.`,
        ),
      ],
    };
  }
  pressedAt = true;
  await trackEffects(page).catch(() => undefined);
  await takeEffects(page, "url");
  const movesBefore = hold.attempts.length;
  const pressed = await page
    .locator(widget.selector)
    .first()
    .click({ timeout: 2000 })
    .then(() => true)
    .catch(() => false);
  if (!pressed) return base;

  let settled = await pageSettled(page, STABLE_TIMEOUT_MS);
  const read = (): Promise<AfterState | null> => page.evaluate(readAfter, { selector: widget.selector, maxRevealed: MAX_REVEALED }).catch(() => null);
  // 押したときの処理が、タイマーや読み込みで内容を遅らせていれば、現れるまで待つ。
  if (settled && !navigated && hold.attempts.length === movesBefore && (await awaitLateContent(page, read, () => requests.size > 0))) settled = await pageSettled(page, STABLE_TIMEOUT_MS);
  // 待っても落ち着かなかったときは、残りのアニメーションを終わりまで進める。それでも動くものが残れば、色の指摘を要確認に下げる。
  const stillMoving = settled ? false : await finishAnimations(page);
  if (!settled) await page.waitForTimeout(120);
  const sent = [...requests];
  const moves = hold.attempts.slice(movesBefore);
  const byPress = (await takeEffects(page, "url")).some((each) => each.from !== null);
  const urlChanged = !sameDocument(startUrl, page.url());
  if (navigated || moves.some((each) => each.trigger !== null) || (urlChanged && byPress)) return { ...base, outcome: "navigated", requests: sent };
  const after = await read();
  // 読み取れないのは、ページが入れ替わったとき。
  if (!after) return { ...base, outcome: "navigated", requests: sent };
  // 原因の分からない移動は、内容が開いていれば、押したこととは別にページが始めたものとみなす。何も開いていなければ、押した結果とみなす。
  const opened = after.stateChanged === true || after.revealed.length > 0;
  if (!opened && (moves.length > 0 || urlChanged)) return { ...base, outcome: "navigated", requests: sent };
  if (!opened) return { ...base, outcome: "no-change", stateChanged: after.stateChanged, requests: sent };
  Object.assign(options.doubts, { shown: after.doubtful, dialog: after.dialogRoot, movedElsewhere: moves.length > 0 || urlChanged } satisfies Doubts);

  // 見分けに使う書き換えの記録は、ここまで。このあとの検査が起こす変化は、見なくてよい。
  await page.evaluate(() => (window as unknown as { __kikoriState?: BeforeState }).__kikoriState?.log.stop()).catch(() => undefined);
  await snap(page, "opened", { description: `After pressing ${widget.selector} (${widget.name})`, selector: widget.selector });
  const report: StateReport = { ...base, outcome: "opened", stateChanged: after.stateChanged, revealed: after.revealed, requests: sent };
  // 開いた状態で調べた検査の補足と、失敗して調べられなかったこと。黙って捨てない。
  const checkNotes: string[] = [];
  const who = widget.name || widget.selector;
  if (moves.length > 0 || urlChanged) {
    checkNotes.push(
      tr(
        `「${who}」を押したあとに、ページが別の場所へ移ろうとしました。押した処理の中で始まったとは確かめられず、内容は開いたので、開いた内容を調べました。`,
        `After "${who}" was pressed, the page tried to move elsewhere. kikori could not confirm that pressing started it, and content did open, so the opened content was checked.`,
      ),
    );
  }
  if (after.revealedTotal > after.revealed.length) {
    report.revealedTotal = after.revealedTotal;
    checkNotes.push(
      tr(
        `「${who}」を押して現れた内容は ${after.revealedTotal} 個あり、先頭の ${after.revealed.length} 個だけを調べました。残りには axe、役割のない部品、切り替えスイッチの確認をかけていません。`,
        `Pressing "${who}" revealed ${after.revealedTotal} pieces of content, and only the first ${after.revealed.length} were checked. axe, the check for controls without a role and the switch check were not run on the rest.`,
      ),
    );
  }
  if (after.revealed.length > 0) {
    const failed: string[] = [];
    // 落ち着くのを待つときは、終わりのないアニメーション (点滅するバッジなど) を数えない。現れた内容やその祖先で動いているものがあれば、色は動いている途中で測ることになる。
    const moving = stillMoving || (await animatedAround(page, after.revealed.map((root) => root.selector)));
    // 現れた内容の中だけに axe をかける。もともと見えていた部分の指摘を、重ねて出さない。
    const axe = await runAxe(page, { level: options.level, wcag: options.wcag, include: after.revealed.map((root) => root.selector) }).catch(() => null);
    if (axe) {
      // 動いている途中の色で測った不適合は、確かとは言えない。1.4.3 と 1.4.6 と 1.4.11 の不適合を要確認にする。
      const COLOUR = ["1.4.3", "1.4.6", "1.4.11"];
      report.findings = moving ? axe.findings.map((finding) => (COLOUR.includes(finding.sc.id) && finding.severity === "fail" ? setRegion(lowerToReview(finding), regionOf(finding)) : finding)) : axe.findings;
      if (moving && axe.findings.some((finding) => COLOUR.includes(finding.sc.id) && finding.severity === "fail")) {
        checkNotes.push(
          tr(
            `「${who}」を押したあと、アニメーションが終わらないまま色を測りました。色の不適合は、要確認にしています。`,
            `After pressing "${who}", the colours were measured while animations were still running, so colour failures are reported for review.`,
          ),
        );
      }
      checkNotes.push(...axe.notes);
    } else failed.push("axe");
    // axe の WCAG のルールは、役割のない操作部品 (失敗例 F59) を見つけない。
    const roleless = await findRolelessControls(page, after.revealed.map((root) => root.selector)).catch(() => null);
    if (roleless) {
      report.findings.push(...roleless.findings);
      checkNotes.push(...roleless.notes);
    } else failed.push(tr("役割のない部品の確認", "the check for controls without a role"));
    const pressedSwitches = await pressSwitches(page, after.revealed.map((root) => root.selector)).catch(() => null);
    if (pressedSwitches === null) failed.push(tr("切り替えスイッチの確認", "the switch check"));
    else {
      if (pressedSwitches.reports.length > 0) report.switches = pressedSwitches.reports;
      if (pressedSwitches.notPressed.length > 0) {
        const shownNames = pressedSwitches.notPressed.slice(0, 5).map((name) => tr(`「${name}」`, `"${name}"`));
        const names = shownNames.join(tr("、", ", ")) + (pressedSwitches.notPressed.length > shownNames.length ? tr(" ほか", " and others") : "");
        checkNotes.push(
          tr(
            `「${who}」を押して現れた内容の切り替えスイッチのうち、${pressedSwitches.notPressed.length} 個 (${names}) は、押すとデータや保存された設定が変わったり、取り消せないことが起きたりしそうな名前なので、押していません。オンとオフが支援技術に伝わるかは確かめていません。`,
            `Of the switches in the content revealed by "${who}", ${pressedSwitches.notPressed.length} (${names}) were not pressed, because their names suggest that pressing them may change data or a saved setting, or cannot be undone. Whether they tell assistive technology that they are on or off was not checked.`,
          ),
        );
      }
    }
    if (failed.length > 0) {
      checkNotes.push(
        tr(
          `「${who}」を押して現れた内容に、${failed.join("、")}をかける途中で失敗しました。その内容は、それらの検査では調べていません。`,
          `Running ${failed.join(", ")} on the content revealed by "${who}" failed, so that content was not checked by them.`,
        ),
      );
    }
  }
  if (checkNotes.length > 0) report.checkNotes = checkNotes;
  if (after.dialog) {
    const dialog: DialogReport = { ...after.dialog, tabStaysInside: null, closesOnEscape: null, focusReturns: null };
    if (options.keyboard) {
      // ブラウザ標準のモーダルは、外の内容を操作できなくするので、押して確かめるまでもない。
      if (dialog.native) dialog.tabStaysInside = true;
      else if (dialog.modal && dialog.focusInside) dialog.tabStaysInside = await tabThrough(page, dialog.selector);
      await page.keyboard.press("Escape").catch(() => undefined);
      await page.waitForTimeout(300);
      const closed = await page.evaluate(readClosed, { dialog: dialog.selector, trigger: widget.selector }).catch(() => null);
      if (closed) {
        dialog.closesOnEscape = closed.closed;
        if (closed.closed) dialog.focusReturns = closed.focusOnTrigger;
      }
    }
    report.dialog = dialog;
  }
  return report;
}

/**
 * 押さない切り替えスイッチの名前。取り消せないことが起きそうな名前 (開閉の部品と同じ語) と、フォロー、いいね、購読のように、
 * 押すとサーバー側の状態を変えるトグルの名前。見た目と状態の食い違いを調べるためだけに、利用者のデータを変えない。
 */
// スイッチの「公開」は、ページや投稿を公開する切り替えなので、語の一部でも押さない (これまでどおり)。
const RISKY_SWITCH = new RegExp(`${RISKY_ACTION_NAME.source}|${STATE_TOGGLE_NAME.source}|公開`, "i");

interface SwitchLook {
  selector: string;
  name: string;
  attribute: string;
  value: string | null;
  look: string;
  /** 渡した範囲の何番めの中にあるか */
  region: number;
}

/**
 * 開いた内容の中の切り替えスイッチを、上限の数まで 1 つずつ押す。
 * 見た目 (class、style 属性、文字) が変わったのに、aria-checked や aria-pressed が変わらないものを見つけるための記録を返す。
 */
async function pressSwitches(page: Page, roots: string[]): Promise<{ reports: SwitchReport[]; notPressed: string[] }> {
  const read = (input: { roots: string[]; only: string | null }): SwitchLook[] => {
    const kikori = window.__kikori;
    const SWITCH = '[role="switch"], [role="checkbox"]:not(input), [role="menuitemcheckbox"], button[aria-pressed], [role="button"][aria-pressed]';
    // 名前は、描かれる文字を含めて読む。shadow root の中の危ない名前のスイッチを押さないため。
    const nameOf = (el: Element): string => kikori.callName(el, 80);
    /** ネイティブのチェックボックスとラジオボタンは、状態を checked で伝える。aria-checked は使わない (ARIA in HTML)。 */
    const native = (el: Element): el is HTMLInputElement => el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio");
    const lookOf = (el: Element): string => {
      // 計算後のスタイルは見ない。押すとフォーカスが当たり、:focus の見た目だけが変わることがある。
      const parts: string[] = [];
      for (const node of [el, ...el.querySelectorAll("*")].slice(0, 6)) {
        parts.push(typeof node.className === "string" ? node.className : (node.getAttribute("class") ?? ""), node.getAttribute("style") ?? "");
      }
      return `${parts.join("|")}|${kikori.shownWords(el).trim()}`;
    };
    const found: SwitchLook[] = [];
    const seen = new Set<Element>();
    for (const [region, selector] of input.roots.entries()) {
      // 開いた内容が shadow root の中にあると、セレクタは " >> " で木をつなぐ。document.querySelector では例外になる。
      const root = kikori.find(selector);
      if (!root) continue;
      for (const el of kikori.flatQuery(root, SWITCH)) {
        if (seen.has(el) || !kikori.isVisible(el)) continue;
        seen.add(el);
        const own = kikori.selector(el);
        if (input.only !== null && own !== input.only) continue;
        if (native(el)) {
          found.push({ selector: own, name: nameOf(el), attribute: "checked", value: String(el.checked), look: lookOf(el), region });
          continue;
        }
        const attribute = el.hasAttribute("aria-pressed") && !el.hasAttribute("aria-checked") ? "aria-pressed" : "aria-checked";
        found.push({ selector: own, name: nameOf(el), attribute, value: el.getAttribute(attribute), look: lookOf(el), region });
      }
    }
    return found;
  };
  const all = await page.evaluate(read, { roots, only: null });
  // 押さなかったスイッチの名前。黙って除かず、補足に書く。
  const notPressed = all.filter((one) => RISKY_SWITCH.test(one.name)).map((one) => one.name || one.selector);
  const candidates = all.filter((one) => !RISKY_SWITCH.test(one.name)).slice(0, MAX_SWITCHES);
  const reports: SwitchReport[] = [];
  for (const before of candidates) {
    const pressed = await page
      .locator(before.selector)
      .first()
      .click({ timeout: 2000 })
      .then(() => true)
      .catch(() => false);
    if (!pressed) continue;
    await page.waitForTimeout(250);
    const [again] = await page.evaluate(read, { roots, only: before.selector }).catch((): SwitchLook[] => []);
    if (!again) continue;
    reports.push(setRegion({ selector: before.selector, name: before.name, attribute: before.attribute, before: before.value, after: again.value, lookChanged: again.look !== before.look }, before.region));
  }
  return { reports, notPressed };
}

/** 押したあと、遅れて現れる内容を待つ時間の上限 (ミリ秒) */
const LATE_CONTENT_MS = 1000;

/**
 * 押しても、まだ何も現れていないとき、処理が遅らせた内容が現れるのを待つ。現れたら true を返す。
 * 待つのは、押した処理がタイマーで仕事を遅らせているか、押したあとに読み込みが始まったときだけ。何も起きない部品では待たない。
 */
async function awaitLateContent(page: Page, read: () => Promise<AfterState | null>, loading: () => boolean): Promise<boolean> {
  const until = Date.now() + LATE_CONTENT_MS;
  while (Date.now() < until) {
    if (!loading() && (await page.evaluate(() => window.__kikoriCauses?.delayedMs() ?? 0).catch(() => 0)) <= 0) return false;
    const now = await read();
    if (now === null || now.revealed.length > 0) return false;
    await page.waitForTimeout(100);
    if (((await read())?.revealed.length ?? 0) > 0) return true;
  }
  return false;
}

/**
 * 現れた内容の中か、その祖先 (shadow root のホストを越えた先を含む) で、まだ動いているアニメーションがあるか。終わりのないものも数える。
 * 読み取れなければ、動いているものとして扱う。
 */
async function animatedAround(page: Page, roots: string[]): Promise<boolean> {
  return page
    .evaluate((selectors) => {
      const kikori = window.__kikori;
      const els = selectors.map((selector) => kikori.find(selector)).filter((el): el is Element => el !== null);
      const containsDeep = kikori.flatContains;
      return window.__kikoriSettle.running("any").some((animation) => {
        const target = (animation.effect as KeyframeEffect | null)?.target;
        return target instanceof Element && els.some((root) => containsDeep(root, target) || containsDeep(target, root));
      });
    }, roots)
    .catch(() => true);
}

/**
 * 待っても終わらなかった、回数の決まったアニメーションを、終わりの状態まで進める。フェードの途中の色で axe が測ると、色の不適合を誤って出す。
 * 進めたあとも動いているものが残れば true を返す。
 */
async function finishAnimations(page: Page): Promise<boolean> {
  return page
    .evaluate(() => {
      for (const animation of window.__kikoriSettle.running("ending")) {
        try {
          animation.finish();
        } catch {
          // 終わりのないものなどは、進められない。
        }
      }
      return window.__kikoriSettle.running("ending").length > 0;
    })
    .catch(() => true);
}

/**
 * モーダルの中で Tab を押し続け、フォーカスが中にとどまるかを見る。外へ出たら false、確かめきれなければ null。
 * 鍵は、shadow root と iframe の奥の activeElement。ホストや iframe 要素だけを見ると、中を移る 2 回めで
 * 同じ要素に戻ったとみなし、そのあと外へ出るモーダルを見逃す。
 */
async function tabThrough(page: Page, dialog: string): Promise<boolean | null> {
  const seen = new Set<string>();
  for (let index = 0; index < MAX_TABS; index++) {
    await page.keyboard.press("Tab").catch(() => undefined);
    const where = await page
      .evaluate((selector) => {
        const kikori = window.__kikori;
        const root = kikori.find(selector);
        const up = window.__kikori.pageParent;
        const inside = (el: Element): boolean => {
          if (!root) return false;
          for (let cur: Node | null = el; cur; cur = up(cur)) if (cur === root) return true;
          return false;
        };
        let active: Element | null = document.activeElement;
        const followed = new Set<Element>();
        let opaque = false;
        while (active && !followed.has(active)) {
          followed.add(active);
          if (active.shadowRoot?.activeElement) {
            active = active.shadowRoot.activeElement;
            continue;
          }
          // iframe の中の iframe も、別の realm の要素なので、タグの名前で見る。
          if (active.tagName === "IFRAME") {
            let doc: Document | null = null;
            try {
              doc = (active as HTMLIFrameElement).contentDocument;
            } catch {
              doc = null;
            }
            // 別オリジンや sandbox の iframe では、contentDocument が null になる (例外にはならない)。中のどこにフォーカスがあるかは見えない。
            if (!doc) {
              opaque = true;
              break;
            }
            const inner = doc.activeElement;
            if (inner && inner !== doc.body && inner !== doc.documentElement) {
              active = inner;
              continue;
            }
          }
          break;
        }
        if (!root) return "gone";
        if (!active || active === document.body || active === document.documentElement) return "nowhere";
        if (!inside(active)) return "out";
        return opaque ? "opaque" : `in:${kikori.selector(active)}`;
      }, dialog)
      .catch(() => "gone");
    if (where === "out") return false;
    // フォーカスがどこにもないのは、ブラウザの枠へ出たときにも起きる。どちらとも言えない。
    if (where === "gone" || where === "nowhere") return null;
    // 中を読めない iframe の中では、Tab のたびに同じ iframe 要素が返る。それを、ひと回りしたとはみなさない。
    // 押し続けて、外へ出るか、見えている要素に戻るかを見る。上限まで iframe の中にとどまれば、どちらとも言えない。
    if (where === "opaque") continue;
    // 同じ要素に戻ってきたら、ひと回りした。
    if (seen.has(where)) return true;
    seen.add(where);
  }
  return null;
}

/** 記録から、機械的に言えることを決める。ここで足すのは要確認までで、不適合は axe が見つけたものだけ。 */
export function judgeStates(report: StatesReport): { findings: Finding[]; notes: string[] } {
  const findings: Finding[] = [];
  // 開いた状態で調べた検査の補足 (axe、役割のない部品の注記、失敗、上限で調べなかった内容) を、同じ文は 1 回だけ引き継ぐ。
  const notes: string[] = [...new Set(report.states.flatMap((state) => state.checkNotes ?? []))];
  const nameValueRole = criterion("4.1.2");
  const label = (state: Widget): string => state.name || state.selector;

  for (const state of report.states) {
    const context = { state: { trigger: state.selector, name: state.name, kind: state.kind } };
    for (const finding of state.findings) {
      findings.push({
        ...finding,
        message: tr(`「${label(state)}」を開いた状態: ${finding.message}`, `With "${label(state)}" opened: ${finding.message}`),
        details: { ...finding.details, ...context },
      });
    }
    if (state.outcome !== "opened") continue;
    if (state.stateChanged === false && state.revealed.length > 0) {
      const attribute = state.kind === "tab" ? "aria-selected" : "aria-expanded";
      findings.push({
        sc: nameValueRole,
        severity: "review",
        selector: state.selector,
        message: tr(
          `「${label(state)}」を押すと内容が現れましたが、${attribute} は変わりませんでした。開いているかどうかが、支援技術に伝わっているか確認してください。`,
          `Pressing "${label(state)}" revealed content, but ${attribute} did not change. Check that assistive technology is told whether it is open.`,
        ),
        details: { ...context, revealed: state.revealed.map((root) => root.selector) },
      });
    }
    // aria-haspopup だけで aria-expanded のない部品は、押したあとも、開いているかどうかを伝える状態を持たない。
    // 内容が現れたのに状態を読めなかったときは、伝わっているかを要確認にする (WAI-ARIA 1.2 の aria-expanded、APG の menu button)。
    // ダイアログを開く部品は除く。フォーカスがダイアログへ移るので、APG のダイアログの例も aria-expanded を使わない。
    if (state.kind === "popup" && state.stateChanged === null && state.revealed.length > 0 && !state.dialog) {
      findings.push({
        sc: nameValueRole,
        severity: "review",
        selector: state.selector,
        message: tr(
          `「${label(state)}」を押すと内容が現れましたが、この部品には aria-haspopup だけがあり、aria-expanded がありません。開いているかどうかが、支援技術に伝わっているか確認してください。`,
          `Pressing "${label(state)}" revealed content, but the control has only aria-haspopup and no aria-expanded. Check that assistive technology is told whether it is open.`,
        ),
        details: { ...context, revealed: state.revealed.map((root) => root.selector) },
      });
    }
    if (state.stateChanged === true && state.revealed.length === 0) {
      const attribute = state.kind === "tab" ? "aria-selected" : state.kind === "details" ? "open" : "aria-expanded";
      findings.push({
        sc: nameValueRole,
        severity: "review",
        selector: state.selector,
        message: tr(
          `「${label(state)}」を押すと ${attribute} などの状態は変わりましたが、現れた内容を特定できませんでした。内容が実際に現れているか、状態と合っているか確認してください。`,
          `Pressing "${label(state)}" changed its state (${attribute} or the like), but the content that appeared could not be identified. Check that content does appear and that the state matches it.`,
        ),
        details: { ...context },
      });
    }
    for (const one of state.switches ?? []) {
      if (!one.lookChanged || one.before !== one.after) continue;
      findings.push({
        sc: nameValueRole,
        severity: "review",
        selector: one.selector,
        message: tr(
          `「${label(state)}」で開いた中の「${one.name || one.selector}」を押すと、見た目は変わりましたが、${one.attribute} は ${one.before ?? "なし"} のままでした。オンとオフが支援技術に伝わっているか確認してください。`,
          `In what "${label(state)}" opened, pressing "${one.name || one.selector}" changed how it looks, but ${one.attribute} stayed ${one.before ?? "absent"}. Check that assistive technology is told whether it is on or off.`,
        ),
        details: { ...context, switch: one },
      });
    }
    const dialog = state.dialog;
    if (!dialog) continue;
    if (!dialog.focusInside) {
      findings.push({
        sc: SC.focusOrder,
        severity: "review",
        selector: dialog.selector,
        message: tr(
          `「${label(state)}」でダイアログが開きましたが、フォーカスが中へ移りませんでした。キーボードで、続けて中を操作できるか確認してください。`,
          `"${label(state)}" opened a dialog, but focus did not move into it. Check that a keyboard user can go on to operate it.`,
        ),
        details: { ...context },
      });
    }
    if (dialog.tabStaysInside === false) {
      findings.push({
        sc: SC.focusOrder,
        severity: "review",
        selector: dialog.selector,
        message: tr(
          `「${label(state)}」で開いたモーダルのダイアログから、Tab でフォーカスが外へ出ました。背後の内容を操作できてしまわないか確認してください。`,
          `Tab moved focus out of the modal dialog opened by "${label(state)}". Check that the content behind it cannot be operated.`,
        ),
        details: { ...context },
      });
    }
    if (dialog.closesOnEscape && dialog.focusReturns === false) {
      findings.push({
        sc: SC.focusOrder,
        severity: "review",
        selector: state.selector,
        message: tr(
          `「${label(state)}」で開いたダイアログを Escape で閉じたあと、フォーカスが押した部品に戻りませんでした。閉じたあとの位置が、操作の流れに合っているか確認してください。`,
          `After the dialog opened by "${label(state)}" was closed with Escape, focus did not return to the control that opened it. Check that where focus lands fits the flow.`,
        ),
        details: { ...context },
      });
    }
  }

  const cutSelectors = new Set((report.outOfTime?.widgets ?? []).map((widget) => widget.selector));
  for (const button of report.undeclared) {
    // 押したときは、押した結果に合わせて書く。押していないときは、押さなかったことだけを書く (理由は、宣言がないこと、上限、名前などさまざま)。
    const pressedState = report.states.find((state) => state.kind === "undeclared" && state.selector === button.selector);
    const name = button.name || button.selector;
    const lead = tr(`「${name}」は、名前か id、class からメニューなどを開く部品に見えますが、aria-expanded も aria-haspopup もありません。`, `"${name}" looks by its name, id or class like it opens a menu or the like, but has neither aria-expanded nor aria-haspopup.`);
    const rest = cutSelectors.has(button.selector)
      ? tr("時間の上限に達したため押しておらず、中身は確かめていません。", " The time limit was reached before it was pressed, so what it opens was not checked.")
      : button.pressed && pressedState?.outcome === "opened"
        ? tr("押すと内容が現れました。開いているかどうかが、支援技術に伝わっているか確認してください。", " Pressing it revealed content. Check that assistive technology is told whether it is open.")
        : button.pressed && pressedState?.outcome === "no-change"
          ? tr("押しても、内容は現れませんでした。何かを開く部品なら、開いているかどうかが支援技術に伝わっているか確認してください。", " Pressing it revealed nothing. If it does open something, check that assistive technology is told whether it is open.")
          : button.pressed
            ? tr("押しましたが、何が開くかは確かめられませんでした。何かを開く部品なら、開いているかどうかが支援技術に伝わっているか確認してください。", " It was pressed, but what it opens could not be checked. If it does open something, check that assistive technology is told whether it is open.")
            : tr("このボタンは押しておらず、中身は確かめていません。何かを開く部品なら、開いているかどうかが支援技術に伝わっているか確認してください。", " This button was not pressed, so what it opens was not checked. If it does open something, check that assistive technology is told whether it is open.");
    findings.push({
      sc: nameValueRole,
      severity: "review",
      selector: button.selector,
      message: lead + rest,
      details: { undeclared: true, pressed: button.pressed === true },
    });
  }

  const count = (outcome: StateOutcome): number => report.states.filter((state) => state.outcome === outcome).length;
  if (report.states.length === 0 && !report.outOfTime) {
    notes.push(tr("開閉を宣言している部品が見つからなかったので、何も押していません。", "No control that declares it opens something was found, so nothing was pressed."));
  } else {
    notes.push(
      tr(
        `${report.states.length} 個の部品を押しました。開いたものが ${count("opened")}、変化がなかったものが ${count("no-change")}、ページが移動しようとしたものが ${count("navigated")}、押せなかったものが ${count("could-not-press")} です。開いた状態で調べたのは、現れた内容への axe と、ダイアログのフォーカスだけです。開いた中身については、内容を見て判断するための材料を集めていません。リンクの文言や代替テキストが適切かどうかは、この結果からは判断できません。`,
        `${report.states.length} control(s) were pressed: ${count("opened")} opened, ${count("no-change")} did not change anything, ${count("navigated")} tried to move to another page, and ${count("could-not-press")} could not be pressed. In the opened state, only axe on the revealed content and focus in dialogs were checked. No material was gathered for judging what the opened content means, so whether its link text or text alternatives fit cannot be judged from this result.`,
      ),
    );
  }
  const undeclaredPressed = report.states.filter((state) => state.kind === "undeclared");
  if (undeclaredPressed.length > 0) {
    notes.push(
      tr(
        `ページに隠れたダイアログかメニューがあったので、開閉の宣言がないボタンも ${undeclaredPressed.length} 個押しました (${undeclaredPressed.map(label).join("、")})。送信ボタンと、削除や購入などを思わせる名前のボタンは押していません。`,
        `The page has a hidden dialog or menu, so ${undeclaredPressed.length} button(s) without an open/close declaration were pressed too (${undeclaredPressed.map(label).join(", ")}). Submit buttons and buttons whose names suggest deleting, buying and the like were not pressed.`,
      ),
    );
  }
  if (report.outOfTime) {
    const limit = lengthOf(report.outOfTime.deadlineMs);
    const names = report.outOfTime.widgets.slice(0, 5).map(label);
    notes.push(
      tr(
        `検査の全体に許した時間 (${limit.ja}) を使い切ったため、${report.outOfTime.widgets.length} 個の部品は押していません (${names.join("、")}${report.outOfTime.widgets.length > names.length ? " ほか" : ""})。その中身は調べていません。`,
        `The time allowed for the whole check (${limit.en}) ran out, so ${report.outOfTime.widgets.length} control(s) were not pressed (${names.join(", ")}${report.outOfTime.widgets.length > names.length ? " and others" : ""}). What they open was not checked.`,
      ),
    );
  }
  const reasons = (Object.entries(report.skipped) as [SkipReason, number][]).filter(([, n]) => n > 0);
  if (reasons.length > 0) {
    notes.push(
      tr(
        `押さなかった部品があります (${reasons.map(([reason, n]) => `${reason}: ${n}`).join("、")})。その中身は調べていません。`,
        `Some controls were not pressed (${reasons.map(([reason, n]) => `${reason}: ${n}`).join(", ")}). What they open was not checked.`,
      ),
    );
  }
  if (report.skipped["over-limit"] > 0 || report.skipped["same-group"] > 0) {
    notes.push(
      tr(
        `1 ページで押すのは ${MAX_WIDGETS} 個まで、同じ並びの部品は先頭の ${PER_GROUP} 個までです。`,
        `At most ${MAX_WIDGETS} controls are pressed per page, and the first ${PER_GROUP} of each run of similar controls.`,
      ),
    );
  }
  if (report.frozen && report.states.length > 0) {
    notes.push(
      tr(
        "ログイン状態を読み込んでいるため、押す前に通信をすべて止めました。開いたときに通信で読み込む内容は、現れていません。",
        "A login state is loaded, so every request was blocked before pressing. Content that is fetched when a control opens did not appear.",
      ),
    );
  }
  if (!report.keyboard && report.states.some((state) => state.dialog)) {
    notes.push(tr("このブラウザではキーボードの操作を試せないので、Tab と Escape の確認はしていません。", "Keyboard operation cannot be tried in this browser, so Tab and Escape were not checked."));
  }
  return { findings, notes };
}

/** ブラウザ側で実行する。外側の変数は参照できない。押す部品を選ぶ。 */
function planStates(limits: { max: number; perGroup: number; maxUndeclared: number; maxUndeclaredPress: number; risky: string; toggle: string }): Plan {
  const kikori = window.__kikori;
  // 押すと取り消せないことが起きそうな名前。宣言があっても押さない。
  // 「登録」「保存」は、それをする部品の言い方だけを拾う。「登録情報」「並び順」のような、開いて確かめたい部品を巻き込まない。
  // 語の一覧は riskyLinks.ts の RISKY_ACTION_NAME と、STATE_TOGGLE_NAME。ブラウザ側では外の変数を使えないので、文字列で受け取る。
  const RISKY = new RegExp(limits.risky, "i");
  // 開閉ではなく、状態を変えるためのトグルを思わせる名前。
  const TOGGLE = new RegExp(limits.toggle, "i");
  const MENU = /メニュー|ナビゲーション|ナビ|menu|navigation|hamburger|drawer/i;
  // 閉じるためのボタン (「Close menu」「メニューを閉じる」) は、何かを開く部品ではない。
  const CLOSE = /閉じる|とじる|\b(close|dismiss)\b/i;
  // 「メニューを開く/閉じる」「Open/close menu」のように、開くことも名前にあるものは、開閉の部品として扱う。
  const OPEN = /開く|ひらく|\b(open|show|expand)\b/i;
  const skipped: Plan["skipped"] = { "risky-name": 0, toggle: 0, link: 0, submit: 0, "not-a-button": 0, disabled: 0, hidden: 0, "same-group": 0, "over-limit": 0 };

  // 入力のボタンの value も名前に入る。名前が空になると、危ない名前でも押してしまう。
  const nameOf = (el: Element): string => kikori.callName(el, 80);

  const found: { el: Element; kind: WidgetKind }[] = [];
  const seen = new Set<Element>();
  const add = (el: Element, kind: WidgetKind): void => {
    if (seen.has(el)) return;
    seen.add(el);
    found.push({ el, kind });
  };
  // 開いた shadow root の中の部品も探す。document.querySelectorAll は shadow root をまたがない。
  const queryAll = <T extends Element>(selector: string): T[] => kikori.queryAll<T>(selector);
  for (const el of queryAll("details:not([open]) > summary")) add(el, "details");
  for (const el of queryAll('[role="tab"]')) if (el.getAttribute("aria-selected") !== "true") add(el, "tab");
  for (const el of queryAll("button[popovertarget], input[popovertarget], button[commandfor]")) {
    // commandfor は、開く指定のものだけ。閉じる指定や、独自の指定は押さない。
    const command = el.getAttribute("command");
    if (el.hasAttribute("commandfor") && !el.hasAttribute("popovertarget") && !["show-modal", "show-popover", "toggle-popover"].includes(command ?? "")) continue;
    if (el.getAttribute("popovertargetaction") === "hide") continue;
    add(el, "popover");
  }
  for (const el of queryAll('[aria-expanded="false"]')) add(el, "disclosure");
  for (const el of queryAll("[aria-haspopup]")) {
    if (el.getAttribute("aria-haspopup") !== "false" && !el.hasAttribute("aria-expanded")) add(el, "popup");
  }

  const reasonToSkip = (el: Element, kind: WidgetKind): SkipReason | null => {
    if (!kikori.isVisible(el)) return "hidden";
    if ((el as HTMLButtonElement).disabled === true || el.getAttribute("aria-disabled") === "true") return "disabled";
    const role = el.getAttribute("role") ?? "";
    const tag = el.tagName;
    if (tag === "A" && el.hasAttribute("href")) {
      // ページの中の位置を指すだけのリンクと、javascript: のリンクは、それだけではページを移動しない。
      // javascript: のリンクがスクリプトで移動しようとしたときは、ほかの部品と同じく止めて、移動しようとしたものとして記録する。
      const href = (el.getAttribute("href") ?? "").trim();
      if (!href.startsWith("#") && !/^javascript:/i.test(href)) return "link";
    } else if (role === "link") {
      return "link";
    }
    // 種類は、属性ではなく type のプロパティで読む。button の不正な type や、type のない button は、送信ボタンになる (HTML の button 要素)。
    const type = tag === "BUTTON" || tag === "INPUT" ? (el as HTMLButtonElement | HTMLInputElement).type : (el.getAttribute("type") ?? "").toLowerCase();
    // 送信先のフォームは、form 属性で外から結び付けることもできる。祖先ではなく、要素が属するフォームを見る。
    if ((tag === "BUTTON" || tag === "INPUT") && (el as HTMLButtonElement).form && (type === "submit" || type === "image")) return "submit";
    const pressable =
      tag === "BUTTON" ||
      tag === "SUMMARY" ||
      tag === "A" ||
      (tag === "INPUT" && type === "button") ||
      ["button", "tab", "menuitem"].includes(role) ||
      (role === "" && el.hasAttribute("tabindex") && !["INPUT", "SELECT", "TEXTAREA"].includes(tag));
    if (!pressable) return "not-a-button";
    if (el.hasAttribute("aria-pressed") || el.hasAttribute("aria-checked") || ["switch", "checkbox", "radio", "menuitemcheckbox", "menuitemradio"].includes(role)) return "toggle";
    const name = nameOf(el);
    if (RISKY.test(name)) return "risky-name";
    if (kind !== "tab" && kind !== "details" && TOGGLE.test(name)) return "toggle";
    return null;
  };

  // 同じ並びの部品は、先頭のいくつかだけを試す。
  const groupOf = (el: Element, kind: WidgetKind): string => {
    if (kind === "tab") {
      const list = el.closest('[role="tablist"]');
      return `tab|${list ? kikori.selector(list) : ""}`;
    }
    const parent = el.parentElement;
    const grand = parent?.parentElement;
    const className = typeof el.className === "string" ? el.className : "";
    // 項目ごとの入れ物に 1 つずつ入っている部品は、入れ物が同じ形なら、同じ並びとみなす。
    const wrapped = parent !== null && found.filter((other) => other.el !== el && parent.contains(other.el)).length === 0;
    if (wrapped) return [kind, el.tagName, className, parent.tagName, parent.className, grand ? kikori.selector(grand) : ""].join("|");
    // 同じ親にじかに並ぶ部品は、同じクラスを持つときだけ、同じ並びとみなす。
    return className ? [kind, el.tagName, className, parent ? kikori.selector(parent) : ""].join("|") : kikori.selector(el);
  };
  const perGroup = new Map<string, number>();
  const widgets: Widget[] = [];
  for (const { el, kind } of found) {
    const reason = reasonToSkip(el, kind);
    if (reason) {
      skipped[reason]++;
      continue;
    }
    const group = groupOf(el, kind);
    const used = perGroup.get(group) ?? 0;
    if (used >= limits.perGroup) {
      skipped["same-group"]++;
      continue;
    }
    if (widgets.length >= limits.max) {
      skipped["over-limit"]++;
      continue;
    }
    perGroup.set(group, used + 1);
    widgets.push({ selector: kikori.selector(el), name: nameOf(el), kind });
  }

  // ページに隠れたダイアログかメニューがあるときだけ、開閉の宣言がないボタンも押す。
  // 宣言がなくても、押すとダイアログが開くページは多く、押さないとフォーカスの移り方を確かめられない。
  const declared = new Set(seen);
  const hiddenTarget = queryAll('dialog:not([open]), [role="dialog"], [role="alertdialog"], [role="menu"]').some((el) => !kikori.isVisible(el));
  if (hiddenTarget) {
    let pressedUndeclared = 0;
    for (const el of queryAll('button, [role="button"], input[type="button"]')) {
      if (pressedUndeclared >= limits.maxUndeclaredPress) break;
      if (seen.has(el)) continue;
      if (["aria-expanded", "aria-haspopup", "popovertarget", "commandfor", "aria-pressed", "aria-checked"].some((attribute) => el.hasAttribute(attribute))) continue;
      seen.add(el);
      const reason = reasonToSkip(el, "undeclared");
      if (reason) {
        skipped[reason]++;
        continue;
      }
      const group = groupOf(el, "undeclared");
      const used = perGroup.get(group) ?? 0;
      if (used >= limits.perGroup) {
        skipped["same-group"]++;
        continue;
      }
      if (widgets.length >= limits.max) {
        skipped["over-limit"]++;
        break;
      }
      perGroup.set(group, used + 1);
      widgets.push({ selector: kikori.selector(el), name: nameOf(el), kind: "undeclared" });
      pressedUndeclared++;
    }
  }

  // メニューらしい名前なのに開閉を宣言していないボタンを伝える。上で押したものも含める。
  const undeclared: Plan["undeclared"] = [];
  for (const el of queryAll('button, [role="button"]')) {
    if (undeclared.length >= limits.maxUndeclared) break;
    if (declared.has(el) || el.hasAttribute("aria-expanded") || el.hasAttribute("aria-haspopup") || el.hasAttribute("popovertarget") || el.hasAttribute("commandfor")) continue;
    if (!kikori.isVisible(el)) continue;
    const name = nameOf(el);
    if (!MENU.test(`${name} ${el.id} ${typeof el.className === "string" ? el.className : ""}`) || (CLOSE.test(name) && !OPEN.test(name))) continue;
    undeclared.push({ selector: kikori.selector(el), name });
  }
  return { widgets, skipped, undeclared };
}

interface BeforeState {
  visible: WeakSet<Element>;
  expanded: string | null;
  selected: string | null;
  detailsOpen: boolean | null;
  targetOpen: boolean | null;
  /** 押す前に印を付けたあとの、書き換えの記録 */
  log: ChangeLog;
  /** 押した処理が変えたか加えた要素。背景を隠すための変更 (aria-hidden="true" と inert) だけの要素は、内容を現すことがないので、入れない */
  changed: WeakSet<Node>;
}

/** 押したこととのつながりが見えない内容の見分け方。words は、見えている文字から数を除いたもの。文字のない内容は見分けられないので、入れない */
interface Shown {
  /** revealed の何番めか */
  index: number;
  /** 押した部品のセレクタ */
  trigger: string;
  selector: string;
  words: string;
}

/** ブラウザ側で実行する。押す前に、見えている要素と、部品の状態を覚える。 */
/**
 * ブラウザ側で実行する。押す前の状態を記録する。
 * セレクタは、計画を立てたときの別の読み込みで作ったもの。同じ位置に別の要素が来ていることがあるので、名前が計画のときと同じかを確かめる。
 * 名前の求め方は planStates の nameOf と同じ (外の関数は呼べないので、同じものをここにも置く)。
 */
function markBefore(input: { selector: string; name: string }): "marked" | "missing" | "different" {
  const kikori = window.__kikori;
  const trigger = kikori.find(input.selector);
  if (!trigger) return "missing";
  // id の参照は、要素がある木 (文書か shadow root) の中で解決する。文書だけを探すと、
  // shadow root の中の名前や開閉先を取りこぼす。
  const nameOf = (el: Element): string => kikori.callName(el, 80);
  // 数だけが変わる名前 (「通知 (3)」など) は、読み込みごとに違うことがある。数を除いて比べる。
  if (kikori.gist(nameOf(trigger)) !== kikori.gist(input.name)) return "different";
  const visible = new WeakSet<Element>();
  for (const el of kikori.queryAll("*", document.body ?? document.documentElement)) if (kikori.isVisible(el)) visible.add(el);
  const targetId = trigger.getAttribute("popovertarget") ?? trigger.getAttribute("commandfor");
  const target = targetId ? kikori.byId(trigger, targetId) : null;
  const details = trigger.tagName === "SUMMARY" ? (trigger.parentElement as HTMLDetailsElement | null) : null;
  const HIDES = ["aria-hidden", "data-aria-hidden", "inert"];
  const changed = new WeakSet<Node>();
  const state: BeforeState = {
    visible,
    changed,
    expanded: trigger.getAttribute("aria-expanded"),
    selected: trigger.getAttribute("aria-selected"),
    detailsOpen: details ? details.open : null,
    targetOpen: target ? kikori.isVisible(target) : null,
    log: window.__kikoriCauses!.watchChanges(document, { childList: true, attributes: true }, (records, from) => {
      if (!from) return;
      for (const { target, addedNodes, attributeName } of records) {
        const value = attributeName !== null && HIDES.includes(attributeName) ? (target as Element).getAttribute(attributeName) : null;
        if (value === null || value === "false") changed.add(target);
        for (const node of addedNodes) changed.add(node);
      }
    }),
  };
  (window as unknown as { __kikoriState: BeforeState }).__kikoriState = state;
  return "marked";
}

interface AfterState {
  stateChanged: boolean | null;
  revealed: { selector: string; role: string; text: string }[];
  /** 現れた内容の、いちばん外側の要素の数 (上限で切る前) */
  revealedTotal: number;
  dialog: { selector: string; modal: boolean; native: boolean; focusInside: boolean } | null;
  /** dialog が、現れた内容の何番めの中にあるか */
  dialogRoot: number | null;
  /** revealed のうち、押したこととのつながりが見えず、ひとりでに現れたかもしれないもの */
  doubtful: Shown[];
}

/**
 * ブラウザ側で実行する。何も押していないページを ms ミリ秒の間見て、shown のそれぞれが、消えてから同じ文字でまた現れたかを返す。
 * 1 回現れただけのもの (読み込みの表示など) は、押して現れる内容と同じものかもしれないので、数えない。
 * 押した部品の状態 (aria-selected など) もひとりでに変わるなら、自動で切り替わるタブのように、その部品が見せる内容なので、数えない。
 */
async function watchUnpressed(input: { shown: Shown[]; ms: number }): Promise<boolean[]> {
  const kikori = window.__kikori;
  const stateOf = (selector: string): string | null => {
    const trigger = kikori.find(selector);
    return trigger && JSON.stringify([...["aria-expanded", "aria-selected", "aria-pressed"].map((name) => trigger.getAttribute(name)), (trigger.parentElement as HTMLDetailsElement | null)?.open ?? null]);
  };
  const triggers = new Map(input.shown.map((each) => [each.trigger, stateOf(each.trigger)]));
  const switching = new Set([...triggers].filter(([, state]) => state === null).map(([trigger]) => trigger));
  const seen = input.shown.map((each) => ({ each, state: "waiting" as "waiting" | "shown" | "gone" | "back" }));
  for (const until = performance.now() + input.ms; performance.now() < until && seen.some((one) => one.state !== "back"); ) {
    for (const [trigger, state] of triggers) if (stateOf(trigger) !== state) switching.add(trigger);
    for (const one of seen) {
      if (one.state === "back") continue;
      const el = kikori.find(one.each.selector);
      const now = el !== null && kikori.isVisible(el) && kikori.gist(kikori.shownWords(el)).trim() === one.each.words;
      if (now) one.state = one.state === "gone" ? "back" : "shown";
      else if (one.state === "shown") one.state = "gone";
    }
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  return seen.map((one) => one.state === "back" && !switching.has(one.each.trigger));
}

/** ブラウザ側で実行する。押したあとに、状態の変化と、現れた内容を読む。 */
function readAfter(input: { selector: string; maxRevealed: number }): AfterState | null {
  const kikori = window.__kikori;
  const before = (window as unknown as { __kikoriState?: BeforeState }).__kikoriState;
  const trigger = kikori.find(input.selector);
  if (!before) return null;

  // markBefore と同じく、id の参照は、要素がある木 (文書か shadow root) の中で解決する。
  const byId = kikori.byId;
  const containsDeep = kikori.flatContains;

  let stateChanged: boolean | null = null;
  if (trigger) {
    const targetId = trigger.getAttribute("popovertarget") ?? trigger.getAttribute("commandfor");
    const target = targetId ? byId(trigger, targetId) : null;
    const details = trigger.tagName === "SUMMARY" ? (trigger.parentElement as HTMLDetailsElement | null) : null;
    if (before.detailsOpen !== null && details) stateChanged = details.open !== before.detailsOpen;
    else if (before.expanded !== null) stateChanged = trigger.getAttribute("aria-expanded") !== before.expanded;
    // タブを選んだことは aria-selected で伝える。aria-expanded だけを付けるタブは、選んだことが伝わらない。
    else if (trigger.getAttribute("role") === "tab") stateChanged = trigger.getAttribute("aria-selected") !== before.selected;
    // 閉じている間は aria-expanded を付けず、開いたときに "true" を付ける作りがある (APG の menu button)。
    // 開いたあとに "false" を付けたなら、開いたことが伝わっていない。
    else if (trigger.hasAttribute("aria-expanded")) stateChanged = trigger.getAttribute("aria-expanded") === "true";
    else if (before.targetOpen !== null && target) stateChanged = kikori.isVisible(target) !== before.targetOpen;
  }

  // 押す前には見えておらず、いま見えている要素のうち、いちばん外側のものを集める。
  const roots: Element[] = [];
  const fresh = new Set<Element>();
  for (const el of kikori.queryAll("*", document.body ?? document.documentElement)) {
    if (before.visible.has(el) || !kikori.isVisible(el)) continue;
    fresh.add(el);
    // 押した部品の中 (その shadow root の中を含む) で入れ替わったアイコンなどは、現れた内容として数えない。
    if (trigger && containsDeep(trigger, el)) continue;
    // 新しく現れた要素の中にあるものは、外側の要素に含める。現れたカスタム要素の shadow root の中身も、ホストの側で数える。
    const parent = kikori.flatParent(el);
    if (parent && fresh.has(parent)) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width * rect.height < 64) continue;
    roots.push(el);
  }
  const revealedTotal = roots.length;
  const revealed = roots.slice(0, input.maxRevealed).map((el) => ({
    selector: kikori.selector(el),
    role: el.getAttribute("role") ?? el.tagName.toLowerCase(),
    text: kikori.squeeze(kikori.shownWords(el), 120),
  }));

  // 押したこととのつながりが見えない内容。迷うものは入れず、押した結果に数える。
  // つながりとみなすのは、押した処理がその要素か、それを包む要素を変えたこと、部品がその要素を開閉先と宣言していること、タブとタブパネルの組であること。
  // body と html は、メニューを開いたときの背景の固定などでも変わり、ページの全体を包むので、つながりとみなさない。
  const targets = trigger
    ? ["aria-controls", "aria-owns", "popovertarget", "commandfor"].flatMap((name) => (trigger.getAttribute(name) ?? "").split(/\s+/)).flatMap((id) => (id && byId(trigger, id)) || [])
    : [];
  const linked = (el: Element): boolean => {
    if (targets.some((target) => containsDeep(target, el) || containsDeep(el, target))) return true;
    // aria-controls のないタブでも、現れたタブパネルは、押したタブのものかもしれない。
    if (trigger?.getAttribute("role") === "tab" && (el.matches('[role="tabpanel"]') || kikori.flatQuery(el, '[role="tabpanel"]').length > 0)) return true;
    for (let cur: Element | null = el; cur && cur !== document.body && cur !== document.documentElement; cur = kikori.flatParent(cur)) if (before.changed.has(cur)) return true;
    return false;
  };
  // 原因の分からない書き換えが 1 つもないページでは、ひとりでに現れるものはない。
  const doubtful = before.log.uncaused.size === 0 ? [] : roots.slice(0, input.maxRevealed).flatMap((el, index) => {
    const words = kikori.gist(kikori.shownWords(el)).trim();
    return words === "" || linked(el) ? [] : [{ index, trigger: input.selector, selector: kikori.selector(el), words }];
  });

  // 現れた内容がダイアログか、ダイアログを含むか。
  const DIALOG = 'dialog[open], [role="dialog"], [role="alertdialog"]';
  let dialogEl: Element | null = null;
  let dialogRoot: number | null = null;
  for (const [index, root] of roots.entries()) {
    const inside = root.matches(DIALOG) ? root : root.querySelector(DIALOG);
    if (!inside || !kikori.isVisible(inside)) continue;
    // つながりの見えないダイアログ (広告など) より、押した結果と分かるダイアログを選ぶ。
    if (dialogEl && doubtful.some((each) => each.index === index)) continue;
    dialogEl = inside;
    dialogRoot = index;
    if (!doubtful.some((each) => each.index === index)) break;
  }
  let dialog: AfterState["dialog"] = null;
  if (dialogEl) {
    let native = false;
    try {
      native = dialogEl.matches(":modal");
    } catch {
      // :modal を知らないブラウザでは、aria-modal だけで決める。
    }
    const modal = native || dialogEl.getAttribute("aria-modal") === "true";
    // フォーカスは、開いた shadow root や iframe の奥にあることがある。document.activeElement は
    // ホストや iframe 要素を返すので、tabThrough と同じように奥までたどり、包含も木をたどって見る。
    let active: Element | null = document.activeElement;
    const followed = new Set<Element>();
    while (active && !followed.has(active)) {
      followed.add(active);
      if (active.shadowRoot?.activeElement) {
        active = active.shadowRoot.activeElement;
        continue;
      }
      // iframe の中の iframe も、別の realm の要素なので、タグの名前で見る。
      if (active.tagName === "IFRAME") {
        let doc: Document | null = null;
        try {
          doc = (active as HTMLIFrameElement).contentDocument;
        } catch {
          doc = null;
        }
        // 別オリジンや sandbox の iframe の中は見えない (contentDocument が null)。iframe 要素のまま測る。
        const inner = doc?.activeElement ?? null;
        if (doc && inner && inner !== doc.body && inner !== doc.documentElement) {
          active = inner;
          continue;
        }
      }
      break;
    }
    const up = window.__kikori.pageParent;
    let focusInside = false;
    if (active && active !== document.body) {
      for (let cur: Node | null = active; cur; cur = up(cur)) {
        if (cur === dialogEl) {
          focusInside = true;
          break;
        }
      }
    }
    dialog = { selector: kikori.selector(dialogEl), modal, native, focusInside };
  }
  return { stateChanged, revealed, revealedTotal, dialog, dialogRoot, doubtful };
}

/** ブラウザ側で実行する。Escape のあとに、ダイアログが閉じたかと、フォーカスの位置を読む。 */
function readClosed(input: { dialog: string; trigger: string }): { closed: boolean; focusOnTrigger: boolean } {
  const dialog = window.__kikori.find(input.dialog);
  const trigger = window.__kikori.find(input.trigger);
  // readAfter と同じように、フォーカスを shadow root と iframe の奥までたどり、包含も木をたどって見る。
  let active: Element | null = document.activeElement;
  const followed = new Set<Element>();
  while (active && !followed.has(active)) {
    followed.add(active);
    if (active.shadowRoot?.activeElement) {
      active = active.shadowRoot.activeElement;
      continue;
    }
    // iframe の中の iframe も、別の realm の要素なので、タグの名前で見る。
    if (active.tagName === "IFRAME") {
      let doc: Document | null = null;
      try {
        doc = (active as HTMLIFrameElement).contentDocument;
      } catch {
        doc = null;
      }
      // 別オリジンや sandbox の iframe の中は見えない (contentDocument が null)。iframe 要素のまま測る。
      const inner = doc?.activeElement ?? null;
      if (doc && inner && inner !== doc.body && inner !== doc.documentElement) {
        active = inner;
        continue;
      }
    }
    break;
  }
  const up = window.__kikori.pageParent;
  let focusOnTrigger = false;
  if (trigger && active) {
    for (let cur: Node | null = active; cur; cur = up(cur)) {
      if (cur === trigger) {
        focusOnTrigger = true;
        break;
      }
    }
  }
  return {
    closed: !dialog || !window.__kikori.isVisible(dialog),
    focusOnTrigger,
  };
}
