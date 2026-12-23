import type { Page } from "playwright";
import { criterion } from "../criteria.js";
import { tr } from "../i18n.js";
import type { Finding } from "../types.js";
import { closeWebSockets, holdNavigations, withPage, type PageOptions } from "./page.js";

/**
 * ページの時計を進めて、スクリプトによる時間制限を探す。
 *
 * meta refresh のような宣言は、ほかの検査が見ている。ここで探すのは、setTimeout や setInterval で仕掛けられた、
 * 別のページへの移動、時間切れの通知、確認のダイアログ。サーバー側で切れるセッションは、ページからは見えない。
 */

/**
 * - navigation: スクリプトがページを移動させようとした
 * - dialog: alert、confirm、prompt が開いた
 * - notice: ダイアログや、時間切れを知らせる文章が現れた
 */
export type TimeEventKind = "navigation" | "dialog" | "notice";

export interface TimeEvent {
  kind: TimeEventKind;
  /** 読み込みからこの時間までの間に起きた (秒) */
  withinSeconds: number;
  /** 移動先の URL、またはダイアログや通知の文面 */
  detail: string;
  selector?: string;
}

export interface TimeReport {
  events: TimeEvent[];
  /** 時計を進めた時間の合計 (秒) */
  advancedSeconds: number;
  /** ページを開いたときに withPage が付けた補足 (止めた読み込み、iframe、エラーの応答など) */
  notes?: string[];
  /** 種類ごとの上限 (MAX_EVENTS) を超えたため、記録しなかった出来事の数。なければ付かない */
  dropped?: number;
  /** 変わった要素の下を探す数の上限 (SCAN_LIMIT) に達して、探しきれなかったことがあれば true */
  scanCut?: boolean;
}

/**
 * 時計を進める刻み (読み込みからの秒数)。5 秒から 2 時間まで。細かく刻むほど、起きた時刻が正確に分かる。
 * 最初の 2 分は、その間のタイマーをすべて順に動かす (runFor)。1 秒ごとに数を減らすカウントダウンも、最後まで進む。
 * それより後は、時計を一気に進める (fastForward)。その間に予約されたタイマーは、1 回ずつしか動かない。
 */
const JUMPS = [5, 10, 20, 30, 45, 60, 90, 120, 300, 600, 900, 1200, 1800, 2700, 3600, 5400, 7200];
/** この秒数までは、タイマーをすべて動かしながら進める */
const RUN_UNTIL = 120;
/** 進めたあと、ページの処理が終わるのを待つ時間 (ミリ秒) */
const SETTLE_MS = 200;
/** 種類 (移動、ダイアログ、通知) ごとに記録する数の上限 */
const MAX_EVENTS = 10;
/** 1 回の変化で、変わった要素の下を探す要素の数の上限 */
const SCAN_LIMIT = 400;

declare global {
  interface Window {
    __kikoriNotices?: { found: { detail: string; selector: string }[]; seen: { el: Element; text: string }[]; cut: boolean };
  }
}

export async function probeTimeLimits(options: Omit<PageOptions, "viewport" | "beforeLoad"> & { viewport?: PageOptions["viewport"] }): Promise<TimeReport> {
  const viewport = options.viewport ?? { width: 1280, height: 720 };
  return withPage(
    {
      ...options,
      check: "time_limits",
      viewport,
      mustStay: true,
      holdMoves: "quiet",
      // ページのスクリプトが動く前に、時計を差し替える。差し替えたあとも、時間はふつうに流れる。
      beforeLoad: (page) => page.clock.install(),
    },
    async (page) => {
      const events: TimeEvent[] = [];
      let dropped = 0;
      let scanCut = false;
      let now = 0;
      /** 時計を進めている途中なら、進める先の時刻。進め終えたあとは now と同じ。 */
      let reaching = 0;
      // 上限は種類ごとに数える。通知で上限が埋まっても、そのあとの移動やダイアログは記録する。
      const add = (event: Omit<TimeEvent, "withinSeconds">, withinSeconds = now): void => {
        if (events.some((each) => each.kind === event.kind && each.detail === event.detail)) return;
        if (events.filter((each) => each.kind === event.kind).length >= MAX_EVENTS) {
          dropped++;
          return;
        }
        events.push({ ...event, withinSeconds });
      };
      page.on("dialog", (dialog) => {
        // 時計を進めている間に開く。進め終えた時刻 (now) ではなく、進める先の時刻までに開いたものとして記録する。
        add({ kind: "dialog", detail: dialog.message().slice(0, 200) }, reaching);
        void dialog.dismiss().catch(() => undefined);
      });
      // meta refresh は、ページの時計ではなく、実際の時間で動く。秒数の短いものは、時計を進めている間に届き、
      // そのときの進める先の時刻 (600 秒など) で記録されてしまう。宣言の行き先への移動は、宣言の秒数で記録する。
      const refreshes = await page.evaluate(readMetaRefreshes).catch(() => [] as { seconds: number; url: string }[]);
      // 移動は記録して止める。GET 以外の要求も止めて、サーバー側のデータを変えない。
      // ページの中で取り消した移動は、時計を進めている間に届く。進める先の時刻までに起きたものとして記録する。
      await holdNavigations(page, {
        blockWrites: true,
        onAttempt: (attempt) => {
          const declared = refreshes.find((each) => sameUrl(each.url, attempt.url));
          add({ kind: "navigation", detail: attempt.url }, declared && declared.seconds <= reaching ? declared.seconds : reaching);
        },
      });
      // 開いている WebSocket は、時計を進めて動いたタイマーの処理を、サーバーへ伝えうる。GET 以外の要求と同じく、進める前に閉じる。
      await closeWebSockets(page);
      await page.evaluate(watchNotices, SCAN_LIMIT);

      for (const jump of JUMPS) {
        reaching = jump;
        if (jump <= RUN_UNTIL) await page.clock.runFor((jump - now) * 1000);
        else await page.clock.fastForward((jump - now) * 1000);
        now = jump;
        await page.waitForTimeout(SETTLE_MS);
        const drained = await drain(page);
        for (const notice of drained.found) add({ kind: "notice", ...notice });
        if (drained.cut) scanCut = true;
        // 上限に達しても、時計は最後まで進める。あとで起きる移動 (時間切れのログアウトなど) を見落とさないため。
      }
      events.sort((a, b) => a.withinSeconds - b.withinSeconds);
      return { events, advancedSeconds: now, ...(dropped > 0 ? { dropped } : {}), ...(scanCut ? { scanCut } : {}) };
    },
  );
}

/** フラグメントを除いて、2 つの URL が同じかを比べる。 */
function sameUrl(a: string, b: string): boolean {
  try {
    const left = new URL(a);
    const right = new URL(b);
    left.hash = "";
    right.hash = "";
    return left.href === right.href;
  } catch {
    return a === b;
  }
}

/** ブラウザ側で実行する。meta refresh の秒数と行き先を読む。行き先がなければ、いまの文書を読み込み直す (HTML の shared declarative refresh steps)。 */
function readMetaRefreshes(): { seconds: number; url: string }[] {
  const found: { seconds: number; url: string }[] = [];
  for (const meta of document.querySelectorAll("meta[http-equiv]")) {
    if ((meta.getAttribute("http-equiv") ?? "").trim().toLowerCase() !== "refresh") continue;
    const match = /^\s*(\d+)(?:\.[\d.]*)?\s*(?:[;,]\s*(?:url\s*=\s*)?(?:(["'])(.*?)\2|(.*)))?\s*$/i.exec(meta.getAttribute("content") ?? "");
    if (!match) continue;
    const target = (match[3] ?? match[4] ?? "").trim();
    try {
      found.push({ seconds: Number(match[1]), url: new URL(target || location.href, document.baseURI).href });
    } catch {
      // 読めない行き先は、記録に使わない。
    }
  }
  return found;
}

async function drain(page: Page): Promise<{ found: { detail: string; selector: string }[]; cut: boolean }> {
  return page
    .evaluate(() => {
      const state = window.__kikoriNotices;
      if (!state) return { found: [], cut: false };
      const cut = state.cut;
      state.cut = false;
      return { found: state.found.splice(0), cut };
    })
    .catch(() => ({ found: [], cut: false }));
}

export interface TimeVerdict {
  findings: Finding[];
  needsJudgment: string[];
  notes: string[];
}

/**
 * 記録から、機械的に言えることを決める。出すのは要確認までで、不適合は出さない。
 * 時間制限にあたるか、延長や解除の手段があるかは、呼び出し側が判断する。
 */
export function judgeTimeLimits(report: TimeReport): TimeVerdict {
  const minutes = (seconds: number): string => (seconds < 120 ? tr(`${seconds} 秒`, `${seconds} seconds`) : tr(`${Math.round(seconds / 60)} 分`, `${Math.round(seconds / 60)} minutes`));
  const findings: Finding[] = report.events.map((event) => ({
    sc: criterion("2.2.1"),
    severity: "review",
    selector: event.selector ?? "html",
    message:
      event.kind === "navigation"
        ? tr(
            `読み込みから ${minutes(event.withinSeconds)}以内に、スクリプトがページを ${event.detail} へ移動させます。時間制限にあたるなら、解除、調整、延長のいずれかの手段が必要です。`,
            `Within ${minutes(event.withinSeconds)} of loading, a script moves the page to ${event.detail}. If this is a time limit, a way to turn it off, adjust it or extend it is required.`,
          )
        : event.kind === "dialog"
          ? tr(
              `読み込みから ${minutes(event.withinSeconds)}以内に、ダイアログが開きます (${event.detail})。時間制限の知らせなら、延長できるか確認してください。`,
              `Within ${minutes(event.withinSeconds)} of loading, a dialog opens (${event.detail}). If it announces a time limit, check that it can be extended.`,
            )
          : tr(
              `読み込みから ${minutes(event.withinSeconds)}以内に、通知が現れます (${event.detail})。時間制限の知らせなら、延長できるか確認してください。`,
              `Within ${minutes(event.withinSeconds)} of loading, a notice appears (${event.detail}). If it announces a time limit, check that it can be extended.`,
            ),
    details: { kind: event.kind, withinSeconds: event.withinSeconds },
  }));
  // 何も見つからなくても、見ていない範囲がある。空の記録を、時間制限がないことの確認にしない。
  const notes = [
    tr(
      "時間制限は、ページの時計を進めて探しました。サーバー側で切れるセッションは、この方法では見つかりません。閉じた shadow root の中と、時計を進めても DOM が変わらない知らせは、記録していません。時計を進める前から見えていて、文が変わらなかった文章も、知らせとして記録していません。",
      "Time limits were looked for by advancing the page's clock. A session that expires on the server cannot be found this way. Notices inside a closed shadow root, and notices that do not change the DOM when the clock advances, were not recorded. Text that was already shown before the clock was advanced and did not change was not recorded as a notice either.",
    ),
  ];
  if (report.scanCut) {
    notes.push(
      tr(
        `1 回の変化につき、変わった要素の下は ${SCAN_LIMIT} 個の要素までしか調べていません。それより先 (開いた shadow root の中を含む) に現れた知らせは、記録していないことがあります。`,
        `For each change, at most ${SCAN_LIMIT} elements under the changed element were examined. Notices that appeared beyond that (including inside open shadow roots) may not have been recorded.`,
      ),
    );
  }
  if (report.dropped) {
    notes.push(
      tr(
        `記録は種類ごとに ${MAX_EVENTS} 件までにしたので、${report.dropped} 件の出来事は記録していません。`,
        `At most ${MAX_EVENTS} events of each kind were recorded, so ${report.dropped} event(s) were not recorded.`,
      ),
    );
  }
  // 2.2.3 は、同じ記録を材料にして判断させる。延長や調整の手段があっても満たせないので、2.2.1 とは別に問う。
  // https://www.w3.org/WAI/WCAG22/Understanding/no-timing.html
  return { findings, needsJudgment: report.events.length > 0 ? ["2.2.1", "2.2.3"] : [], notes };
}

/** ブラウザ側で実行する。現れたダイアログと、時間切れを知らせる文章を記録しはじめる。 */
function watchNotices(limit: number): void {
  const kikori = window.__kikori;
  const TIMEOUT =
    /time(d)?\s?out|session|expire|inactiv|logged out|log you out|ran out|run(s)? out|time('s| is) up|time left|time remaining|\d+\s*(seconds?|minutes?|secs?|mins?)\s*(left|remaining)|will be released|be released in|extend (my |your )?(time|session)|タイムアウト|セッション|有効期限|時間切れ|一定時間|自動的にログアウト|操作がない|残り時間|残り\s*\d+\s*(秒|分)|解放されます|時間を延長/i;
  // 知らせとして現れる要素。文面を問わず記録する。
  const NOTICE = 'dialog[open], [role="dialog"], [role="alertdialog"], [role="alert"]';
  const state: NonNullable<Window["__kikoriNotices"]> = { found: [], seen: [], cut: false };
  const textOf = (el: Element): string => kikori.wordsOf(el).replace(/\s+/g, " ").trim();
  // 監視を始めた時点で見えていた要素と、その文 (見えていなければ null)。見えたまま文が変わらない要素は、知らせとして記録しない。
  // 祖先の class が切り替わっただけで、最初から見えていた「Session 1」のような文を、現れた知らせと取り違えないため。
  // 調べるたびに、いまの状態で書き換える。記録がない要素は、監視を始めたあとに現れたか、文が変わって候補になった要素。
  const shown = new WeakMap<Element, string | null>();
  const candidate = (el: Element): boolean => {
    if (el.matches(NOTICE)) return true;
    const raw = kikori.wordsOf(el);
    if (raw.length > 3000) return false;
    const text = raw.replace(/\s+/g, " ").trim();
    return text.length > 0 && text.length <= 300 && TIMEOUT.test(text);
  };
  for (const el of kikori.queryAll("*", document.documentElement)) {
    if (candidate(el)) shown.set(el, kikori.isVisible(el) ? textOf(el) : null);
  }
  const consider = (el: Element): void => {
    if (!el.isConnected) return;
    const visible = kikori.isVisible(el);
    const text = visible ? textOf(el) : "";
    const before = shown.get(el);
    shown.set(el, visible ? text : null);
    if (!visible || text.length === 0) return;
    // 見えていて、文も同じなら、新しく現れたものはない。カウントダウンのように文が変われば、知らせとして読む。
    if (before === text) return;
    // 監視を始めたときと同じ決まりで、候補かを決める。決まりが違うと、始めに覚えなかった要素を、現れた知らせと取り違える。
    if (!candidate(el)) return;
    // 同じ知らせを、外側と内側の要素で二重に数えない。同じ要素でも、文面が変われば別の知らせとして記録する。
    // ライブリージョンは、同じ要素に予告と時間切れを続けて出すことがある。カウントダウンのように数だけが変わるものは、同じ知らせとする。
    const gist = text.replace(/\d+/g, "#");
    for (const seen of state.seen) if ((seen.el.contains(el) || el.contains(seen.el)) && (seen.text.includes(gist) || gist.includes(seen.text))) return;
    state.seen.push({ el, text: gist });
    state.found.push({ detail: text.slice(0, 200), selector: kikori.selector(el) });
  };
  // 囲んでいるダイアログや role="alert" を、shadow root のホストを越えて探す。
  const closestNotice = (el: Element): Element | null => {
    for (let cur: Element | null = el; cur; ) {
      const hit = cur.closest(NOTICE);
      if (hit) return hit;
      const root = cur.getRootNode();
      cur = root instanceof ShadowRoot ? root.host : null;
    }
    return null;
  };
  // 変わった要素と、それを囲む知らせの要素を読み、変わった要素の下 (開いた shadow root の中を含む) を探し直す。
  // 大きな祖先の class が切り替わって、中の知らせが見えるようになる作りがある。
  // 既存の role="alert" に子要素として入った文は、囲む要素の文の変化として、文面を問わず記録する。
  const considerTree = (start: Element): void => {
    const notice = closestNotice(start);
    if (notice && notice !== start) consider(notice);
    let budget = limit;
    const stack: Element[] = [start];
    while (stack.length > 0) {
      if (budget-- <= 0) {
        state.cut = true;
        return;
      }
      const el = stack.pop()!;
      consider(el);
      const children = Array.from(el.children);
      // 差し込まれたときに中身を作るカスタム要素は、ホストしか記録に現れない。shadow root の中も読む。
      if (el.shadowRoot) {
        observe(el.shadowRoot);
        children.unshift(...Array.from(el.shadowRoot.children));
      }
      for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]!);
    }
  };
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      const target = record.target instanceof Element ? record.target : record.target.parentElement;
      if (record.type === "childList") {
        record.addedNodes.forEach((node) => {
          const el = node instanceof Element ? node : node.parentElement;
          if (el) considerTree(el);
        });
      } else if (target) {
        // 祖先の class や style が変わったときも、その下の知らせを読む。変わった要素自身だけを見ると、中の文を落とす。
        considerTree(target);
      }
    }
  });
  // 監視を始めた根。同じ shadow root が何度も現れても、toggle リスナーは 1 度だけ付ける。
  const observedRoots = new WeakSet<ParentNode>();
  const observe = (root: ParentNode): void => {
    if (observedRoots.has(root)) return;
    observedRoots.add(root);
    observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["open", "hidden", "class", "style", "aria-hidden", "popover"] });
    // Popover API は、表示の切替で class や hidden を変えないことがある。toggle を聞く。
    root.addEventListener(
      "toggle",
      (event) => {
        const el = event.target;
        if (el instanceof Element) considerTree(el);
      },
      true,
    );
    for (const el of root.querySelectorAll("*")) if (el.shadowRoot) observe(el.shadowRoot);
  };
  observe(document.documentElement);
  window.__kikoriNotices = state;
}
