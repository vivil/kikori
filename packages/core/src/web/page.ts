import { lang, tr } from "../i18n.js";
import { beginTrace, inCheck, snap } from "./record.js";
import { isRedacting, publishUrls, readPageSecrets, registerPageSecrets, registerStorageState } from "./redact.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import type {
  Browser,
  BrowserContext,
  BrowserContextOptions,
  Page,
  WebSocketRoute,
} from "playwright";
import { installHelpers, type ElementInfo } from "./helpers.js";
import { installReaders } from "./readers.js";
import {
  filterStorageState,
  readStorageState,
  getWebSettings,
  isFrameHostAllowed,
  isHostAllowed,
} from "./settings.js";

export interface PageOptions {
  /** 検査の名前 (結果の check と同じ)。記録を残しているとき、どの検査の画面や trace かを記録するのに使う。 */
  check?: string;
  url: string;
  viewport: { width: number; height: number };
  /** 読み込み後、この要素が現れるまで待つ */
  waitForSelector?: string;
  /** 読み込み後に追加で待つ時間 (ミリ秒) */
  waitMs?: number;
  timeoutMs?: number;
  /** ページを読み込む前に行う準備。時計の差し替えのように、ページのスクリプトより先に済ませるものに使う。 */
  beforeLoad?: (page: Page) => Promise<void>;
  /**
   * 検査を終えたときに、ページが検査を始めたときの文書のままであることを求める。
   * 文書が替わっていたら、結果のどこまでが元のページのものか分からないので、結果を返さずに PageMovedError を投げる。
   * ページを操作しない検査と、移動を止めている検査に指定する。送信やクリックで移動させる検査には指定しない。
   */
  mustStay?: boolean;
  /**
   * 検査を始める前から、ページが自分から別の文書へ移るのを止める。タイマーや画面の大きさの変化で移動するページでも、読み込んだ文書を最後まで調べられる。
   * note: 止めた移動を、結果の補足に書く。ページを操作しない検査に指定する。
   * quiet: 補足は書かない。ページを操作する検査に指定する。検査は holdNavigations() で同じ見張りを受け取り、止めた移動を指摘にする。
   */
  holdMoves?: "note" | "quiet";
  /**
   * ページを開いてから検査を終えるまでの時間の上限 (ミリ秒)。既定値は DEFAULT_DEADLINE_MS。
   * ページのスクリプトがメインスレッドを止め続けると、ページへの問い合わせは返ってこない。上限を過ぎたら、ブラウザの文脈を閉じて検査を打ち切る。
   */
  deadlineMs?: number;
}

/**
 * 1 つの検査に許す時間の既定値 (ミリ秒)。
 * 操作を試す検査は、部品ごとにページを開き直すので、大きなページでは数分かかることがある。それより十分に長くとり、止まったページだけを打ち切る。
 */
export const DEFAULT_DEADLINE_MS = 10 * 60_000;

/** 時間の長さを、分か秒で書く。1 分に満たない長さは秒で書く。 */
export function lengthOf(ms: number): { ja: string; en: string } {
  if (ms >= 60_000) {
    const minutes = Math.round(ms / 60_000);
    return { ja: `${minutes} 分`, en: `${minutes} min` };
  }
  const seconds = Math.max(1, Math.round(ms / 1000));
  return { ja: `${seconds} 秒`, en: `${seconds} s` };
}

/** 時間の上限を使い切ったあとで、ブラウザを閉じ終えるのを待つ長さ (ミリ秒)。閉じる処理が返らなくても、これより長くは待たない。 */
const CLOSE_GRACE_MS = 5_000;

/** 検査が、時間の上限までに終わらなかった。 */
export class CheckTimeoutError extends Error {
  constructor(
    readonly url: string,
    readonly check: string | undefined,
    readonly deadlineMs: number,
    cause?: unknown,
  ) {
    const seconds = Math.round(deadlineMs / 1000);
    super(
      tr(
        `${check ? `検査 ${check} は` : "この検査は"}、${seconds} 秒たっても終わらなかったため、打ち切りました (${url})。ページのスクリプトがメインスレッドを使い続けていて、ブラウザが応答しなくなった可能性があります。`,
        `${check ? `The ${check} check` : "The check"} did not finish within ${seconds} seconds and was stopped (${url}). The page's scripts may be keeping the main thread busy so that the browser no longer responds.`,
      ),
      cause === undefined ? undefined : { cause },
    );
    this.name = "CheckTimeoutError";
  }
}

/**
 * 1 回の呼び出しに許した時間を使い切った。ページやウィンドウを 1 つずつ開き直す検査は、残りの時間で終えられなかった分を打ち切る。
 * deadlineMs は、呼び出し全体に許した時間。
 */
export class TimeBudgetError extends CheckTimeoutError {
  constructor(url: string, check: string | undefined, deadlineMs: number, cause?: unknown) {
    super(url, check, deadlineMs, cause);
    const seconds = Math.round(deadlineMs / 1000);
    this.message = tr(
      `${check ? `検査 ${check} は` : "この検査は"}、全体に許した ${seconds} 秒を使い切ったため、打ち切りました (${url})。`,
      `${check ? `The ${check} check` : "The check"} used up the ${seconds} seconds allowed for it as a whole and was stopped (${url}).`,
    );
    this.name = "TimeBudgetError";
  }
}

/** いま実行している検査の全体に許した時間。endsAt はその終わりの時刻、ms は長さ。 */
interface Deadline {
  endsAt: number;
  ms: number;
  /** 外側の上限。内側の上限を早めたときは、外側も同じ時刻までに早める。 */
  outer?: Deadline;
}
const sharedDeadline = new AsyncLocalStorage<Deadline>();

/** 上限の終わりの時刻。外側の上限があとから早められていれば、その時刻。 */
function endOf(deadline: Deadline): number {
  let endsAt = deadline.endsAt;
  for (let each = deadline.outer; each; each = each.outer) endsAt = Math.min(endsAt, each.endsAt);
  return endsAt;
}

/**
 * この中で開くページすべてに、合わせて ms ミリ秒の上限を設ける。
 * ページを 1 つずつ開き直す検査が、ページごとの上限を何度も使って、1 回の呼び出しが何時間も続くのを防ぐ。
 * 外側にもっと早く終わる上限があれば、そちらを使う。
 */
export function withDeadline<T>(ms: number, run: () => Promise<T>): Promise<T> {
  const outer = sharedDeadline.getStore();
  const endsAt = Date.now() + ms;
  if (outer && endOf(outer) <= endsAt) return run();
  return sharedDeadline.run({ endsAt, ms, ...(outer ? { outer } : {}) }, run);
}

/**
 * いまの上限 (外側の上限も含む) を、あとから早めるための手がかり。上限がなければ null。
 * テストが、ページの読み込みの速さに頼らずに「ここで時間を使い切った」場面を作るために使う。
 * endIn(ms) は、いまから ms ミリ秒後に上限を早める。いまより遅くはしない。この中で作られた内側の上限も、同じ時刻に終わる。
 * すでに開いているページの見張りは、開いたときの上限のまま動く。
 */
export function currentDeadline(): { endIn(ms: number): void } | null {
  const store = sharedDeadline.getStore();
  if (!store) return null;
  return {
    endIn(ms: number): void {
      const endsAt = Date.now() + ms;
      for (let each: Deadline | undefined = store; each; each = each.outer) each.endsAt = Math.min(each.endsAt, endsAt);
    },
  };
}

/** 全体の上限までの残りの時間 (ミリ秒)。上限がなければ Infinity。 */
export function timeLeft(): number {
  const store = sharedDeadline.getStore();
  return store ? endOf(store) - Date.now() : Infinity;
}

/** 全体の上限に達したか。ページを次に開く前に確かめ、達していれば、残りを打ち切ったことを結果に書く。 */
export function outOfTime(): boolean {
  return timeLeft() <= 0;
}

/** 全体に許した時間の長さ (ミリ秒)。上限がなければ null。 */
export function deadlineLength(): number | null {
  return sharedDeadline.getStore()?.ms ?? null;
}

/** 検査のために開いたブラウザ。開き方と閉じ方は、プラットフォームが決める。 */
export interface OpenedBrowser {
  browser: Browser;
  /** ビューポートなど、ページを開く条件 */
  context: BrowserContextOptions;
  /** 検査が求めた大きさと違うビューポートで開いたときの、実際の大きさ */
  viewport?: { width: number; height: number };
  /** 結果に添える補足 */
  note?: string;
  /** ホストの制限に加えて、このブラウザで止める宛先があれば、ここで判定する。false を返した宛先には通信させない。 */
  allows?: (target: URL) => boolean;
  close(): Promise<void>;
}

/**
 * プラットフォームごとに違う部分。検査は、ここから受け取ったブラウザのページに対して行う。
 * ブラウザの起動や端末とのやりとりは、それぞれのパッケージが持つ。
 */
export interface Platform {
  /** 検査に使うブラウザを開く。url は検査するページ、viewport は検査が求める表示の大きさ。 */
  open(request: {
    url: URL;
    viewport: { width: number; height: number };
  }): Promise<OpenedBrowser>;
  /** file: の URL を開けるか */
  opensFiles: boolean;
  /** file: の URL を、開いてよい実体の URL に直す。開けないときは例外を投げる。 */
  resolveFile(url: URL): URL;
  /** file: のページが読み込むファイルが、開いてよい範囲にあるか。拡張子は問わない。 */
  fileResourceAllowed(url: URL): boolean;
  /** ビューポートの外 (ページ全体や、ビューポートより大きい要素) を撮れるか */
  capturesBeyondViewport: boolean;
  /** 使えないツールの名前と、その理由。ここにあるツールは登録せず、audit_page でも実行しない。 */
  unsupported: ReadonlyMap<string, () => string>;
}

let platform: Platform | undefined;

export function setPlatform(next: Platform): void {
  platform = next;
}

export function getPlatform(): Platform {
  if (!platform)
    throw new Error(
      "No platform has been set. Call setPlatform() before running a check.",
    );
  return platform;
}

/** このプラットフォームで使えない検査なら、理由を添えて断る。 */
export function assertSupported(tool: string): void {
  const why = getPlatform().unsupported.get(tool);
  if (why)
    throw new Error(
      tr(
        `${tool} は、このブラウザでの検査には対応していません。${why()}`,
        `${tool} is not supported in this browser. ${why()}`,
      ),
    );
}

const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "file:"]);

function hostNotAllowed(url: URL): string {
  const allowed = getWebSettings().allowedHosts ?? [];
  return tr(
    `${url.host} は、このサーバーが開いてよいホストに含まれていません (許可: ${allowed.join("、")})。対象を増やすには、起動時のオプション --allow-host で指定してください。`,
    `${url.host} is not among the hosts this server may open (allowed: ${allowed.join(", ")}). To add it, start the server with --allow-host.`,
  );
}

export function assertAllowedUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(
      tr(`URL として解釈できません: ${raw}`, `Not a valid URL: ${raw}`),
    );
  }
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
    throw new Error(
      tr(
        `対応していない URL スキームです: ${url.protocol} (http / https / file のみ)`,
        `Unsupported URL scheme: ${url.protocol} (only http, https and file)`,
      ),
    );
  }
  if (url.protocol === "file:") return getPlatform().resolveFile(url);
  if (!isHostAllowed(url)) throw new Error(hostNotAllowed(url));
  return url;
}

/** エラーの応答で返ってきたページを、検査してよいかどうか。よいのは、求められたときだけ。 */
const errorPages = new AsyncLocalStorage<boolean>();

/**
 * この中で開くページについて、HTTP の状態が 400 以上の応答でも検査するかどうかを決める。
 * 既定では検査しない。エラーのページを検査した結果を、目的のページの結果と取り違えないようにするため。
 * エラーのページそのものを検査したいときに、allow を true にする。
 */
export function allowingErrorPages<T>(
  allow: boolean,
  run: () => Promise<T>,
): Promise<T> {
  return errorPages.run(allow, run);
}

/** エラーのページを検査したときに、結果へ添える注記。 */
export function errorPageNote(status: number): string {
  return tr(
    `このページは HTTP ${status} で返されました。検査したのは、エラーのページです。URL が正しいかを確かめてください。`,
    `This page was answered with HTTP ${status}. What was audited is the error page. Check that the URL is right.`,
  );
}

/** 注記が、エラーのページを検査したことを伝えるものかどうか。 */
export function isErrorPageNote(note: string): boolean {
  const status = /HTTP (\d{3})/.exec(note)?.[1];
  return status !== undefined && errorPageNote(Number(status)) === note;
}

/**
 * 開いた文書が HTML ではなく (SVG など)、検査がその文書を扱えずに失敗した。
 * 検査の多くは、body のある HTML の文書を前提にしている。原因の分からない失敗の代わりに、このことを伝える。
 */
export class NotHtmlPageError extends Error {
  constructor(
    readonly url: string,
    readonly contentType: string,
    readonly check: string | undefined,
    cause: unknown,
  ) {
    super(
      tr(
        `${url} は HTML のページではなく、${contentType} の文書です。${check ? `検査 ${check} は` : "この検査は"}、HTML ではない文書を調べられません。`,
        `${url} is not an HTML page but a document of type ${contentType}. ${check ? `The ${check} check` : "This check"} cannot look at a document that is not HTML.`,
      ),
      { cause },
    );
    this.name = "NotHtmlPageError";
  }
}

/**
 * 検査の失敗が、ページの中で、ない要素 (null や undefined) を読もうとした TypeError かどうか。
 * body のない文書で HTML を前提にした検査が失敗すると、この形になる。時間切れや移動による失敗は、この形にならない。
 */
export function failedOnMissingElement(error: unknown): boolean {
  if (!(error instanceof Error) || error instanceof PageMovedError || error.name === "TimeoutError") return false;
  // body のない文書で、ない要素 (null) を DOM の操作に渡したときも、同じ失敗として扱う ("parameter 1 is not of type 'Node'")。
  return /TypeError: .*\b(null|undefined)\b/.test(error.message) || /TypeError: .*parameter \d+ is not of type 'Node'/.test(error.message);
}

/** ページがエラーの応答で返ってきたので、検査しなかった。 */
export class ErrorPageError extends Error {
  constructor(
    readonly url: string,
    readonly status: number,
  ) {
    super(
      tr(
        `${url} は HTTP ${status} で返されました。表示されているのはエラーのページなので、検査しませんでした。URL が正しいか、このコンピューターからのアクセスが断られていないかを確かめてください。エラーのページそのものを検査するには、allowErrorPage を true にしてください。`,
        `${url} was answered with HTTP ${status}. What is shown is an error page, so it was not checked. Check that the URL is right and that access from this computer is not refused. To check the error page itself, set allowErrorPage to true.`,
      ),
    );
    this.name = "ErrorPageError";
  }
}

/** 検査の間にページの URL が変わったかを、見張るかどうか。見張るのは、求められたときだけ。 */
const urlWatch = new AsyncLocalStorage<{
  same: (before: string, after: string) => boolean;
}>();

/**
 * この中で行う検査について、検査の間にページの URL が変わったら、その検査の結果に urlChanged を付ける。
 * same は、2 つの URL を同じページとみなすかを決める。
 */
export function watchingUrlChanges<T>(
  same: (before: string, after: string) => boolean,
  run: () => Promise<T>,
): Promise<T> {
  return urlWatch.run({ same }, run);
}

const frozen = new WeakSet<Page>();
const socketsOf = new WeakMap<Page, WebSocketRoute[]>();
/** WebSocket を閉じたページ。以後の接続も断る。 */
const socketsClosed = new WeakSet<Page>();

/** このページの通信を凍結しているか */
export function isNetworkFrozen(page: Page): boolean {
  return frozen.has(page);
}

/**
 * このページからの通信を凍結する。以後、すべての要求が止まり、開いている WebSocket も閉じる。
 * ログイン済みの状態で操作を試すとき、本人の権限で何かが実行されるのを防ぐために使う。元には戻せない。
 * 待ち終えたときには、WebSocket は閉じている。
 */
export async function freezeNetwork(page: Page): Promise<void> {
  frozen.add(page);
  await closeWebSockets(page, "frozen");
}

/**
 * このページの WebSocket を閉じ、以後の接続も断る。ほかの要求は止めない。元には戻せない。
 * WebSocket のメッセージは、GET 以外の要求と同じく、サーバー側のデータを変えうる。部品を押して試す前に使う。
 */
export async function closeWebSockets(page: Page, reason = "closed"): Promise<void> {
  const first = !socketsClosed.has(page);
  socketsClosed.add(page);
  // worker の中の WebSocket は、Playwright の routeWebSocket を通らない。WebTransport も route を通らない。
  // worker からは、どちらも新しく開けないようにする。
  // これから作られる worker では、その worker の最初のスクリプトが先に動くことがあり、そこで開いたものは止められない。
  if (first) page.on("worker", (worker) => void worker.evaluate(withoutSockets).catch(() => undefined));
  await Promise.all([
    ...(socketsOf.get(page) ?? []).map((socket) =>
      socket.close({ code: 1001, reason }).catch(() => undefined),
    ),
    ...page.workers().map((worker) => worker.evaluate(withoutSockets).catch(() => undefined)),
  ]);
}

/** worker の中で、WebSocket と WebTransport を使えなくする。すでに開いているものは、閉じられない。 */
function withoutSockets(): void {
  const scope = globalThis as unknown as Record<string, unknown>;
  for (const name of ["WebSocket", "WebTransport"]) {
    try {
      delete scope[name];
    } catch {
      // 消せないときは、下で上書きする。
    }
    if (typeof scope[name] === "function") scope[name] = undefined;
  }
}

/** 最上位のフレームの移動で、まだ応答が届いていないもの。ページごとに 1 つ覚える。 */
const pendingMoves = new WeakMap<Page, { request: unknown }>();

/**
 * 最上位のフレームに、応答を待っている移動があれば、その移動が終わるのを待つ。待ったときは true を返す。
 * ダウンロードのように文書が替わらない応答もあるので、待つ長さには上限を置く。
 */
async function awaitPendingMove(page: Page): Promise<boolean> {
  const pending = pendingMoves.get(page);
  if (!pending || pending.request === null) return false;
  const until = Date.now() + 5000;
  while (pending.request !== null && Date.now() < until)
    await page.waitForTimeout(25);
  // 待っても終わらない移動は、文書を替えないものとみなして、忘れる。
  pending.request = null;
  return true;
}

/**
 * ページが落ち着くのを待ってから、共通の関数を登録する。
 * meta refresh などで読み込みの直後に別のページへ移るサイトでは、移った先を検査の対象にする。
 */
async function settle(page: Page, timeout: number): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await page.waitForLoadState("load", { timeout });
      // スクリプトが読み込みの直後に始めた移動は、応答が届くまで、いまの文書が残っている。届くのを待ってから、移った先を調べる。
      if (attempt < 4 && (await awaitPendingMove(page))) continue;
      // すぐに移動する指定があれば、移動が始まるのを少しだけ待つ。
      const delay = await page.evaluate(() => {
        const content =
          document
            .querySelector('meta[http-equiv="refresh" i]')
            ?.getAttribute("content") ?? "";
        // HTML の読み方では、待ち時間の数字のあとは、「;」「,」空白のどれかで区切るか、そこで終わる (「1 /dest」も「1」も有効)。
        // https://html.spec.whatwg.org/multipage/semantics.html#shared-declarative-refresh-steps
        const match = /^\s*(\d+)[\d.]*(?:$|[;,\s])/.exec(content);
        return match ? Number(match[1]) : null;
      });
      if (delay !== null && delay <= 1 && attempt === 0) {
        await page
          .waitForEvent("framenavigated", { timeout: delay * 1000 + 1500 })
          .catch(() => undefined);
        continue;
      }
      await page.evaluate(installHelpers);
      await page.evaluate(installReaders);
      return;
    } catch (error) {
      // 移動の途中で問い合わせると失敗する。移動が終わってからやり直す。
      if (!isNavigationError(error)) throw error;
      if (attempt >= 4) {
        throw new Error(
          tr(
            "ページが、読み込むたびに自分から別の文書へ移り続けるため、検査を始められませんでした。読み込み直しも含みます。",
            "The page keeps moving to another document by itself every time it loads (a reload counts too), so the check could not start.",
          ),
          { cause: error },
        );
      }
    }
  }
}

/**
 * 要求が、このページの最上位のフレームのものか。新しく開いたウィンドウや、できたばかりの iframe の最初の要求は、
 * フレームができる前に届き、frame() が例外を投げる。そうした要求は、このページの最上位のものではない。
 */
export function isMainFrameRequest(
  page: Page,
  request: { frame(): unknown },
): boolean {
  try {
    return request.frame() === page.mainFrame();
  } catch {
    return false;
  }
}

const popupsOf = new WeakMap<
  Page,
  () => { url: string; method: string }[]
>();

/**
 * このページから、これまでに開いた新しいウィンドウ。開いたウィンドウはすぐに閉じ、中身は検査しない。
 * ウィンドウが開いたという知らせは遅れて届くので、検査を始めた直後に呼ぶと、読み込みの間に開いたものが漏れることがある。
 * method は、ウィンドウが最初に読み込もうとした要求のもの。フォームの送信で開いたウィンドウは、POST になることがある。
 * 空のまま開いて、あとからスクリプトで移動させたウィンドウは、url が空か about:blank のままになる。その移動の要求は、ここでは止められない。
 */
export function openedWindows(page: Page): { url: string; method: string }[] {
  return popupsOf.get(page)?.() ?? [];
}

const homes = new WeakMap<Page, { url: string; timeout: number }>();

/**
 * 検査の途中でページが別の場所へ移ったときに、検査を始めたときのページを開き直す。
 * 開き直したページには、共通の関数をもう一度登録する。ページに付けた印などは消えている。
 */
export async function reopenPage(page: Page): Promise<void> {
  const home = homes.get(page);
  if (!home)
    throw new Error(
      "reopenPage() can only be used on a page opened by withPage().",
    );
  await page.goto(home.url, { waitUntil: "load", timeout: home.timeout });
  await settle(page, home.timeout);
}

/** ページの移動で、問い合わせの相手がいなくなったときのエラーか。 */
const NAVIGATION_ERRORS =
  /Execution context was destroyed|because of a navigation|interrupted by another navigation|Cannot find context with specified id|Inspected target navigated or closed|Frame was detached|Target closed/i;

/**
 * ページの移動で、問い合わせの相手がいなくなったときのエラーか。
 * Playwright と Chromium が、移動の途中の問い合わせに返す文言だけを数える。navigator のような語を含むだけの失敗は、数えない。
 */
export const isNavigationError = (error: unknown): boolean =>
  error instanceof Error && NAVIGATION_ERRORS.test(error.message);

/**
 * 操作への反応を読む前に、イベントの処理が 1 秒以内のタイマーで遅らせた仕事が動き終えるのを待つ。
 * 待たずに次の操作へ進むと、遅れて始まった移動が、次に試すもののせいに見える。待つのは、残っているときだけ。
 */
export async function waitForDelayedWork(page: Page, limitMs = 1500): Promise<void> {
  const until = Date.now() + limitMs;
  for (let left = limitMs; left > 0; left = until - Date.now()) {
    const rest = await page.evaluate(() => window.__kikoriDelayedMs?.() ?? 0).catch(() => 0);
    if (rest <= 0) return;
    await page.waitForTimeout(Math.min(rest + 20, left)).catch(() => undefined);
  }
}

/**
 * いまの文書が、検査の準備をした文書と別のものに替わっているか。
 * 準備のときに登録した共通の関数は、文書が替わると消える。移動の途中で問い合わせられないときも、替わったとみなす。
 */
export async function documentReplaced(page: Page): Promise<boolean> {
  // ページやブラウザが閉じたのは、移動ではない。
  if (page.isClosed()) return false;
  try {
    return await page.evaluate(() => typeof window.__kikori === "undefined");
  } catch (error) {
    return !page.isClosed() && isNavigationError(error);
  }
}

const accepted = new WeakSet<object>();

/**
 * ページが別の文書へ移ったままでも、この結果を返してよいと知らせる。
 * 移る前に集めたものだけでできていて、移ったことを結果に書いてある場合に使う。mustStay は、この結果を断らない。
 */
export function acceptMove<T extends object>(result: T): T {
  accepted.add(result);
  return result;
}

/** 検査の途中で、ページが自分から別の文書へ移ったために、検査を終えられなかった。 */
export class PageMovedError extends Error {
  constructor(
    readonly from: string,
    readonly to: string,
    cause?: unknown,
  ) {
    // cause は、移動のせいで失敗した問い合わせ。失敗はしなかったが、終えたときに文書が替わっていた場合は、付かない。
    const detail =
      cause === undefined
        ? ""
        : ` (${cause instanceof Error ? cause.message.split("\n")[0] : String(cause)})`;
    super(
      tr(
        `検査の途中で、ページが自分から別の文書へ移りました (${from} から ${to})。読み込み直しも含みます。このため、検査を終えられませんでした${detail}。`,
        `The page moved to another document by itself during the check (from ${from} to ${to}); a reload counts too. The check could not be finished${detail}.`,
      ),
      cause === undefined ? undefined : { cause },
    );
    this.name = "PageMovedError";
  }
}

/** ページが自分から始めた、別の文書への移動。検査が止めたものと、止められなかったものがある。 */
export interface NavigationAttempt {
  url: string;
  method: string;
  /**
   * 移動を始めた処理が受けていたイベントの種類。focusin は focus に、focusout は blur にそろえる。
   * イベントの処理の中で始まった移動と、その処理が 1 秒以内のタイマーやフォームの送信で遅らせた移動に付く。
   * それ以外は null。ページを読み込んだときのタイマーで始まった移動と、要求の段階で止めた移動がこれにあたり、原因は分からない。
   */
  trigger: string | null;
  /** trigger のイベントを受けた要素 */
  target: ElementInfo | null;
  /** trigger のイベントを受けた要素に、検査が付けた印 (data-kikori-probe)。どの欄を試した結果かを見分けるために使う。結果には出さない。 */
  mark: string | null;
  /** trigger がキーのイベントのときの、押したキー。結果には出さない。 */
  key: string | null;
  /** trigger が、キーボードなどの操作で入力欄に届いたイベントか。ページのスクリプトが作ったイベントと、入力欄でない要素が受けたイベントは false。結果には出さない。 */
  typed: boolean;
  /**
   * page: ページの中で取り消した。request: 読み込みの要求に、中身のない応答を返した。
   * none: 取り消せない移動で、ページは移ってしまう。
   */
  held: "page" | "request" | "none";
}

export interface NavigationHold {
  /** ページが始めた移動。起きた順に増える。 */
  attempts: NavigationAttempt[];
  /**
   * 止められずに別の文書へ移ってしまったときに、検査を始めたときのページを開き直す。
   * 開き直せなかったときは false を返す。通信を凍結しているときは、読み込めないので開き直さない。
   */
  reopen(): Promise<boolean>;
}

declare global {
  interface Window {
    __kikoriHolding?: boolean;
    /** イベントの処理が 1 秒以内のタイマーで遅らせた仕事のうち、まだ動いていないものが、すべて動き終えるまでの時間 (ミリ秒)。なければ 0 */
    __kikoriDelayedMs?: () => number;
  }
}

/**
 * 移動の原因を知るためと、ほかのウィンドウへの送信を見張るために、検査が置くイベントの処理。ページに登録された処理を数えるときは、これを除く。
 * Chromium が返す処理の中身は、関数の定義で始まる。
 */
export const OWN_LISTENER = /^function kikori(HoldWatch|WindowGuard|WindowGuardLate)\(/;

type HeldInPage = Omit<NavigationAttempt, "held"> & { held: boolean };

/**
 * ブラウザ側で実行する。ページが自分から別の文書へ移ろうとしたら、取り消して、binding の名前の関数で知らせる。
 * 同じ文書の中の移動 (ページ内リンク、history.pushState) は取り消さない。文書が替わらないので、検査を続けられる。
 * ページのスクリプトが Navigation API で引き受けた移動 (intercept) も、文書が替わらないので取り消さない。
 *
 * 移動の原因は、移動が始まったときに処理の途中だったイベントで決める。処理が終わったイベントは原因にしない。
 * 時間が近いだけでは、たまたま重なったタイマーの移動と区別できないため。
 */
function holdInPage({ binding, token }: { binding: string; token: string }): void {
  if (window.__kikoriHolding || !("navigation" in window)) return;
  window.__kikoriHolding = true;
  // 知らせの関数は、ここで受け取って window から消す。ページのスクリプトが名前を数え上げて見つけ、呼べないようにするため。
  // 知らせには、この関数の引数でだけ渡した合言葉を付ける。Playwright の仕組みを通して関数を呼ばれても、合言葉のない知らせは捨てる。
  const globals = window as unknown as Record<string, ((attempt: HeldInPage & { token: string }) => Promise<void>) | undefined>;
  const report = globals[binding];
  delete globals[binding];
  /** at は、イベントが起きた時刻 (performance.now)。 */
  type Cause = { type: string; target: EventTarget | null; at: number; key: string | null; trusted: boolean };
  /** 処理が遅らせた移動を、元のイベントに結び付けてよい長さ。これより後の移動は、時間制限のように別の原因と区別できない。 */
  const DELAY_MS = 1000;
  const dispatching: (Cause & { event: Event })[] = [];
  const state: {
    inherited: Cause | null;
    deferred: (Cause & { path: string; calledAt: number }) | null;
  } = { inherited: null, deferred: null };
  const TYPES = [
    "focus",
    "focusin",
    "blur",
    "focusout",
    "input",
    "change",
    "click",
    "keydown",
    "keypress",
    "keyup",
    "pointerdown",
    "pointerup",
    "mousedown",
    "mouseup",
    "pointerover",
    "pointerenter",
    "pointermove",
    "mouseover",
    "mouseenter",
    "mousemove",
  ];
  // 関数の名前は、検査が自分で置いた処理を見分ける目印になる (OWN_LISTENER)。
  function kikoriHoldWatch(event: Event): void {
    dispatching.push({ type: event.type, target: event.target, at: performance.now(), key: event instanceof KeyboardEvent ? event.key : null, trusted: event.isTrusted, event });
  }
  for (const type of TYPES)
    window.addEventListener(type, kikoriHoldWatch, true);
  /** いま処理の途中にあるイベントのうち、いちばん外側のもの。利用者の操作にいちばん近い。 */
  const cause = (): Cause | null => {
    // 配り終えたイベントは、eventPhase が NONE に戻る。
    const live = dispatching.filter(
      (each) => each.event.eventPhase !== Event.NONE,
    );
    dispatching.splice(0, dispatching.length, ...live);
    return state.inherited ?? live[0] ?? null;
  };
  // イベントの処理がタイマーで少しだけ遅らせた移動は、そのイベントが原因。
  // 遅らせた仕事がまだ残っているかを、検査が待つために、動く予定の時刻を覚えておく。
  const pending = new Map<number, number>();
  window.__kikoriDelayedMs = () => {
    const now = performance.now();
    // ページが clearTimeout を先に取り出して持っていると、取り消したことが分からず、記録が残る。予定の時刻を過ぎたものは、待たない。
    for (const [id, due] of pending) if (due < now - 100) pending.delete(id);
    return pending.size === 0 ? 0 : Math.max(1, Math.ceil(Math.max(...pending.values()) - now));
  };
  for (const name of ["clearTimeout", "clearInterval"] as const) {
    const clear = window[name] as (id?: number) => void;
    window[name] = function (id?: number): void {
      if (id !== undefined) pending.delete(Number(id));
      clear.call(window, id);
    } as typeof window.clearTimeout;
  }
  const timeout = window.setTimeout as unknown as (
    this: Window,
    ...args: unknown[]
  ) => number;
  window.setTimeout = function (
    this: unknown,
    handler: TimerHandler,
    delay?: number,
    ...rest: unknown[]
  ): number {
    const from = cause();
    const wait = Math.max(0, Number(delay) || 0);
    // タイマーの中からさらにタイマーで遅らせたものは、合わせた長さで比べる。1 秒以内のタイマーをつないだだけの時間制限を、元のイベントのせいにしないため。
    const delayed = from && state.inherited ? performance.now() + wait - from.at : wait;
    if (!from || typeof handler !== "function" || delayed > DELAY_MS)
      return timeout.call(window, handler, delay, ...rest);
    const wrapped = function (this: unknown, ...args: unknown[]): unknown {
      pending.delete(id);
      const outer = state.inherited;
      state.inherited = from;
      try {
        return (handler as (...a: unknown[]) => unknown).apply(this, args);
      } finally {
        state.inherited = outer;
      }
    };
    const id = timeout.call(window, wrapped, delay, ...rest);
    pending.set(id, performance.now() + wait);
    return id;
  } as typeof window.setTimeout;
  const pathOf = (url: string): string => {
    try {
      const parsed = new URL(url, document.baseURI);
      return parsed.origin + parsed.pathname;
    } catch {
      return "";
    }
  };
  const tell = (
    from: Cause | null,
    url: string,
    method: string,
    held: boolean,
  ): void => {
    const el = from?.target instanceof Element ? from.target : null;
    const type =
      from?.type === "focusin"
        ? "focus"
        : from?.type === "focusout"
          ? "blur"
          : (from?.type ?? null);
    void report?.({
      url,
      method,
      trigger: el ? type : null,
      target: el ? window.__kikori.describe(el) : null,
      mark: el?.getAttribute("data-kikori-probe") ?? null,
      key: from?.key ?? null,
      typed: from?.trusted === true && el !== null && Element.prototype.matches.call(el, "input, select, textarea"),
      held,
      token,
    });
  };
  // フォームの送信は、呼び出しのあとで始まる。呼び出したときのイベントを覚えておく。
  for (const name of ["submit", "requestSubmit"] as const) {
    const original = HTMLFormElement.prototype[name] as (
      this: HTMLFormElement,
      ...args: unknown[]
    ) => void;
    HTMLFormElement.prototype[name] = function (
      this: HTMLFormElement,
      ...args: unknown[]
    ): void {
      const from = cause();
      const attribute = (el: Element, at: string): string | null => Element.prototype.getAttribute.call(el, at);
      // 別のウィンドウや iframe へ送る送信は、このページを移動させない。このあとの移動を、この送信のせいにしない。
      const submitter = args[0] instanceof Element ? args[0] : null;
      const to = ((submitter && attribute(submitter, "formtarget")) || attribute(this, "target") || "").toLowerCase();
      const here = to === "" || to === "_self" || to === window.name.toLowerCase() || (window.top === window && (to === "_top" || to === "_parent"));
      const before = state.deferred;
      state.deferred =
        from && here
          ? { ...from, path: pathOf(attribute(this, "action") ?? ""), calledAt: performance.now() }
          : null;
      const mine = state.deferred;
      // requestSubmit は、戻る前に submit イベントを配る。ページが取り消した送信も、入力の検証に止められてイベントを配らなかった送信も、このページを移動させない。
      // ただし、取り消した処理が submit() で送り直していれば、その送信の記録は残す。submit() はイベントを配らないので、配ったかどうかでは決めない。
      // submit イベントは shadow root の外へ出ないので、フォーム自身でも受ける。
      let sent: Event | null = null;
      const watch = (event: Event): void => {
        if (event.target === this) sent = event;
      };
      const places = [window, this];
      for (const place of places) EventTarget.prototype.addEventListener.call(place, "submit", watch, true);
      try {
        return original.apply(this, args);
      } finally {
        for (const place of places) EventTarget.prototype.removeEventListener.call(place, "submit", watch, true);
        // イベントを配らなかった呼び出しは、なかったことにする。submit の処理の中の requestSubmit も配らず、外側の送信はそのまま進む。
        if (state.deferred === mine) {
          if ((sent as Event | null)?.defaultPrevented) state.deferred = null;
          else if (sent === null && name === "requestSubmit") state.deferred = before;
        }
      }
    };
  }
  // 履歴を戻る移動は、取り消せない。別の文書へ戻る呼び出しは、実行しないで、移動として知らせる。
  // 同じ文書の中で戻る場合 (history.pushState で積んだ履歴) は、文書が替わらないので、そのまま実行する。
  const go = History.prototype.go;
  const back = (delta: number): boolean => {
    const entry =
      navigation.entries()[(navigation.currentEntry?.index ?? 0) + delta];
    if (entry?.sameDocument) return false;
    // 戻る先の履歴が見えない (別のオリジンの履歴や、開いたときより前の履歴) ときは、行き先は分からない。
    // about:blank と書くと、空のページへ移ろうとしたように読めるので、呼び出しそのものを書く。
    tell(cause(), entry?.url ?? (delta === -1 ? "history.back()" : `history.go(${delta})`), "GET", true);
    return true;
  };
  History.prototype.go = function (this: History, delta?: number): void {
    if (typeof delta === "number" && delta < 0 && back(delta)) return;
    return go.call(this, delta);
  };
  const goBack = History.prototype.back;
  History.prototype.back = function (this: History): void {
    if (!back(-1)) goBack.call(this);
  };
  const intercepted = new WeakSet<Event>();
  const intercept = NavigateEvent.prototype.intercept;
  NavigateEvent.prototype.intercept = function (
    this: NavigateEvent,
    ...args: Parameters<typeof intercept>
  ): void {
    intercepted.add(this);
    return intercept.apply(this, args);
  };
  // kikori の処理は、いつも最後に動かす。ページのルーター (Navigation API) が、見張りを始めたあとで navigate の処理を足すと、
  // kikori が先に取り消してしまい、ルーターが intercept で引き受ける移動を、別の文書への移動として止めて報告していた。
  // ページが処理を足すたびに、kikori の処理を外して、末尾に付け直す。ページが取り消した移動 (defaultPrevented) は、移動ではない。
  //
  // ただし、navigate を配っている途中では外さない。DOM は、配る前に処理の並びを写し取り、途中で外された処理を呼ばない。
  // 付け直した処理は写しにないので、その移動を kikori が見逃す。配っている途中に処理が足されたら、印だけ付けておき、
  // kikori の処理が動いた最後に付け直す。
  const decided = new WeakSet<Event>();
  /** いま配っている navigate のイベント。配り終えると、eventPhase が NONE に戻る。 */
  let current: Event | null = null;
  let moveLater = false;
  const inDispatch = (): boolean => {
    const now = (window as unknown as { event?: Event }).event;
    return (current !== null && current.eventPhase !== Event.NONE) || (now instanceof NavigateEvent && now.eventPhase !== Event.NONE);
  };
  const decide = (event: NavigateEvent): void => {
    if (decided.has(event)) return;
    decided.add(event);
    if (
      event.hashChange ||
      event.destination.sameDocument ||
      event.downloadRequest !== null ||
      event.defaultPrevented ||
      intercepted.has(event)
    )
      return;
    let from = cause();
    const waiting = state.deferred;
    if (
      !from &&
      waiting &&
      performance.now() - waiting.calledAt <= DELAY_MS &&
      event.navigationType !== "traverse" &&
      (event.formData !== null ||
        pathOf(event.destination.url) === waiting.path)
    ) {
      from = waiting;
      state.deferred = null;
    }
    if (event.cancelable) event.preventDefault();
    tell(
      from,
      event.destination.url,
      event.formData ? "POST" : "GET",
      event.cancelable,
    );
  };
  const addListener = EventTarget.prototype.addEventListener;
  const removeListener = EventTarget.prototype.removeEventListener;
  const moveToEnd = (): void => {
    removeListener.call(navigation, "navigate", onNavigate as EventListener);
    addListener.call(navigation, "navigate", onNavigate as EventListener);
  };
  const onNavigate = (event: NavigateEvent): void => {
    try {
      decide(event);
    } finally {
      // 動いている処理そのものを外して付け直しても、いまの配りには影響しない。
      if (moveLater) {
        moveLater = false;
        moveToEnd();
      }
    }
  };
  const toEnd = (): void => {
    if (inDispatch()) moveLater = true;
    else moveToEnd();
  };
  // 配り始めを知るための処理。キャプチャで最初に登録し、外さない。キャプチャの処理は、ふつうの処理より先に呼ばれる。
  addListener.call(navigation, "navigate", (event: Event) => {
    current = event;
  }, true);
  addListener.call(navigation, "navigate", onNavigate as EventListener);
  // ページの処理が stopImmediatePropagation を呼ぶと、末尾の kikori の処理は呼ばれない。見張りを始めたあとに足された処理は包んでおき、
  // その処理が止めたら、処理が終わったところで kikori が判断する。止めたあとに同じ処理で intercept を呼ぶルーターもあるので、
  // 止めた時点では判断しない。
  const stopped = new WeakSet<Event>();
  const stopImmediately = Event.prototype.stopImmediatePropagation;
  NavigateEvent.prototype.stopImmediatePropagation = function (this: NavigateEvent): void {
    stopped.add(this);
    return stopImmediately.call(this);
  };
  type Listener = EventListenerOrEventListenerObject;
  const wrappers = new WeakMap<object, EventListener>();
  const wrap = (listener: Listener): EventListener => {
    const known = wrappers.get(listener);
    if (known) return known;
    const wrapper = function (this: unknown, event: Event): unknown {
      try {
        return typeof listener === "function" ? (listener as (this: unknown, event: Event) => unknown).call(this, event) : listener.handleEvent(event);
      } finally {
        if (event instanceof NavigateEvent && stopped.has(event)) onNavigate(event);
      }
    };
    wrappers.set(listener, wrapper);
    return wrapper;
  };
  Object.defineProperty(navigation, "addEventListener", {
    configurable: true,
    writable: true,
    value: function (this: Navigation, type: string, listener: Listener | null, options?: boolean | AddEventListenerOptions): void {
      if (type !== "navigate" || listener === null || (typeof listener !== "function" && typeof listener !== "object")) {
        addListener.call(this, type, listener, options);
        return;
      }
      addListener.call(this, type, wrap(listener), options);
      toEnd();
    },
  });
  Object.defineProperty(navigation, "removeEventListener", {
    configurable: true,
    writable: true,
    value: function (this: Navigation, type: string, listener: Listener | null, options?: boolean | EventListenerOptions): void {
      const wrapper = type === "navigate" && listener !== null && (typeof listener === "object" || typeof listener === "function") ? wrappers.get(listener) : undefined;
      if (wrapper) removeListener.call(this, type, wrapper, options);
      // 見張りの前に登録された処理は、包んでいない。
      removeListener.call(this, type, listener, options);
    },
  });
  // onnavigate に入れた処理も、入れた時点で並びに加わる。入れたあとで、kikori の処理を末尾に付け直す。
  const handler = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(navigation) as object, "onnavigate");
  if (handler?.set && handler.get) {
    let given: unknown = null;
    Object.defineProperty(navigation, "onnavigate", {
      configurable: true,
      get(this: Navigation) {
        // 包んだ処理ではなく、ページが入れた処理を返す。
        const value: unknown = handler.get!.call(this);
        return given !== null && value === wrappers.get(given as object) ? given : value;
      },
      set(this: Navigation, value: unknown) {
        given = typeof value === "function" ? value : null;
        handler.set!.call(this, typeof value === "function" ? wrap(value as EventListener) : value);
        toEnd();
      },
    });
  }
}

interface HoldState {
  hold: NavigationHold;
  binding: string;
  /** 知らせに付く合言葉。ページのスクリプトには見えない */
  token: string;
  blockWrites: boolean;
  listeners: ((attempt: NavigationAttempt) => void)[];
}

const holds = new WeakMap<Page, HoldState>();

/**
 * 検査の間、ページが自分から別の文書へ移るのを止める。フォーカス、キー、ポインタの処理や、タイマーで始まる移動が対象。
 * 止め方は 2 つある。ページの中では、移動を取り消す。file: のページや読み込み直しも、これで止まる。
 * 取り消せなかった移動は、読み込みの要求に中身のない応答を返して止める。ブラウザは移動をやめて、いまのページを残す。
 * どちらでも止まらなかったときは、reopen() で元のページを開き直す。
 * blockWrites を指定すると、GET 以外の要求も止めて、サーバー側のデータを変えない。
 * 同じページに 2 回目を呼ぶと、同じ見張りを返す。そのときの blockWrites と onAttempt も、以後は効く。
 */
export async function holdNavigations(
  page: Page,
  options: {
    blockWrites?: boolean;
    onAttempt?: (attempt: NavigationAttempt) => void;
  } = {},
): Promise<NavigationHold> {
  const existing = holds.get(page);
  if (existing) {
    existing.blockWrites ||= options.blockWrites === true;
    if (options.onAttempt) existing.listeners.push(options.onAttempt);
    // 見張りを始めたあとに文書が替わっていたら、新しい文書でも取り消しを始める。
    await page.evaluate(holdInPage, { binding: existing.binding, token: existing.token });
    return existing.hold;
  }
  const attempts: NavigationAttempt[] = [];
  // ページのスクリプトが知らせを偽れないよう、知らせを受ける関数は、ページごとに違う名前で置く。
  // 名前には決まった接頭辞を付けない。合言葉は、ページの中では holdInPage の引数としてだけ渡す。
  const binding = `_${randomBytes(12).toString("hex")}`;
  const token = randomBytes(16).toString("hex");
  const state: HoldState = {
    hold: { attempts, reopen: async () => false },
    binding,
    token,
    blockWrites: options.blockWrites === true,
    listeners: options.onAttempt ? [options.onAttempt] : [],
  };
  const add = (attempt: NavigationAttempt): void => {
    attempts.push(attempt);
    for (const listener of state.listeners) listener(attempt);
  };
  await page.exposeFunction(binding, (attempt: HeldInPage & { token?: unknown }) => {
    // 合言葉のない知らせは、ページのスクリプトが偽ったものとみなして捨てる。
    if (attempt?.token !== token || typeof attempt.url !== "string") return;
    add({
      url: attempt.url,
      method: attempt.method === "POST" ? "POST" : "GET",
      trigger: typeof attempt.trigger === "string" ? attempt.trigger : null,
      target: attempt.target ?? null,
      mark: typeof attempt.mark === "string" ? attempt.mark : null,
      key: typeof attempt.key === "string" ? attempt.key : null,
      typed: attempt.typed === true,
      held: attempt.held === false ? "none" : "page",
    });
  });
  // ここで失敗するのは、ちょうど文書が替わる途中だったとき。要求の見張りを置く前なので、呼び直せる。
  await page.evaluate(holdInPage, { binding, token });
  // 元のページを開き直す間は、その移動を止めない。
  let reopening = false;
  await page.route("**/*", (route) => {
    const request = route.request();
    if (
      request.isNavigationRequest() &&
      isMainFrameRequest(page, request) &&
      !reopening
    ) {
      add({
        url: request.url(),
        method: request.method(),
        trigger: null,
        target: null,
        mark: null,
        key: null,
        typed: false,
        held: "request",
      });
      // 要求を捨てると、ブラウザのエラーの画面に置き換わる。
      return route.fulfill({ status: 204, body: "" });
    }
    if (
      state.blockWrites &&
      request.method() !== "GET" &&
      request.method() !== "HEAD"
    )
      return route.abort();
    // 起動時に決めた宛先の制限へ処理を引き継ぐ。
    return route.fallback();
  });
  state.hold.reopen = async (): Promise<boolean> => {
    if (isNetworkFrozen(page)) return false;
    reopening = true;
    try {
      await reopenPage(page);
      await page.evaluate(holdInPage, { binding, token });
      return true;
    } catch {
      return false;
    } finally {
      reopening = false;
    }
  };
  holds.set(page, state);
  return state.hold;
}

/** 検査の結果に、利用者へ伝える補足を足す。 */
function addNote(result: unknown, note: string): void {
  if (typeof result !== "object" || result === null || Array.isArray(result))
    return;
  const target = result as { notes?: string[] };
  target.notes = [...(target.notes ?? []), note];
}

/** ブラウザが、画面を撮れなかったときに返すエラー。ページの描画が切り替わる瞬間に重なると、まれに起きる。 */
const CAPTURE_FAILED = /Unable to capture screenshot/;
/** 撮り直す前に待つ時間 (ミリ秒) */
const CAPTURE_RETRY_WAIT_MS = 200;

/**
 * 画面を撮れなかったときに、少し待って 1 回だけ撮り直すようにする。
 * 多くの検査が画面を撮り比べるので、ブラウザの一時的な失敗 1 回で、検査の全体が失敗しないようにするためである。
 * 撮り直しても失敗したとき、ほかの理由で失敗したときは、そのままエラーにする。
 */
export function retryFailedCaptures(page: Pick<Page, "screenshot" | "waitForTimeout">): void {
  const capture = page.screenshot.bind(page);
  page.screenshot = (async (options?: Parameters<Page["screenshot"]>[0]) => {
    try {
      return await capture(options);
    } catch (error) {
      if (!CAPTURE_FAILED.test(error instanceof Error ? error.message : String(error))) throw error;
      await page.waitForTimeout(CAPTURE_RETRY_WAIT_MS);
      return capture(options);
    }
  }) as Page["screenshot"];
}

/**
 * route を通らずに通信を始める API を、ページから取り除く。
 * SharedWorker の要求は Playwright の route を通らず、RTCPeerConnection は STUN の要求を UDP で直接送る。
 * WebTransport は HTTP/3 (QUIC) で、やはり route を通らない。どれも、開いてよいホストの制限と通信の凍結をすり抜ける。
 * worker の中の WebTransport は、worker の最初のスクリプトより先には取り除けない。そこで開いたものは、開いてよいホストの制限をすり抜ける (README の限界に書いている)。
 */
function removeUnroutedApis(): void {
  for (const name of ["SharedWorker", "RTCPeerConnection", "webkitRTCPeerConnection", "WebTransport"]) {
    try {
      delete (window as unknown as Record<string, unknown>)[name];
    } catch {
      // 消せないときは、そのままにする。
    }
  }
}

/**
 * recordSensors が、作られたセンサーの名前を記録する window のプロパティの名前。
 * ページのスクリプトが記録を偽ったり消したりしにくいよう、起動ごとに変える。
 */
export const SENSORS_KEY = `_${randomBytes(12).toString("hex")}`;

/**
 * ページのスクリプトより先に動き、Generic Sensor API (Accelerometer など) のセンサーが作られたことを記録する。
 * これらは devicemotion のようなイベントの処理ではないので、イベントリスナーを読んでも見つからない (2.5.4)。
 * センサーの働きは変えない。名前を記録して、もとの構築子をそのまま呼ぶ。
 * https://www.w3.org/WAI/WCAG22/Understanding/motion-actuation.html
 * https://www.w3.org/TR/generic-sensor/
 */
function recordSensors(key: string): void {
  const used: string[] = [];
  Object.defineProperty(window, key, { value: used });
  const SENSORS = ["Accelerometer", "LinearAccelerationSensor", "GravitySensor", "Gyroscope", "AbsoluteOrientationSensor", "RelativeOrientationSensor", "Magnetometer", "UncalibratedMagnetometer"];
  for (const name of SENSORS) {
    const original = (window as unknown as Record<string, unknown>)[name];
    if (typeof original !== "function") continue;
    const wrapped = new Proxy(original, {
      construct(target, args, newTarget) {
        if (!used.includes(name)) used.push(name);
        return Reflect.construct(target, args, newTarget) as object;
      },
    });
    Object.defineProperty(window, name, { value: wrapped, configurable: true, writable: true, enumerable: false });
  }
}

/**
 * ほかのウィンドウへ、ページが書き込みの要求 (POST) を送れないようにする。すべてのフレームで、ページのスクリプトより先に動く。
 * 名前の付いたウィンドウがすでにあると、そこへ送ったフォームは、Playwright がそのウィンドウの要求を確かめ始める前に送られることがある。
 * その要求は、どの route も通らないので、holdNavigations の blockWrites と freezeNetwork をすり抜けてサーバーに届く。
 * そこで、window.open() (3 つの引数の document.open() も同じ) は、名前のない、開いた側から触れないウィンドウ (noopener) を開き、null を返す。
 * 開いたウィンドウは、これまでどおり新しいウィンドウとして記録される。この文書、祖先、iframe を指す呼び出しは、そのまま通す。
 * GET 以外のフォームの送信で、行き先がこの文書、祖先、iframe のどれでもないものは、新しいウィンドウ (_blank) へ送り直す。
 * 新しいウィンドウの最初の読み込みは、openAndRun の route で止まる。ただし、ページが window.open() でその名前のウィンドウを開いていたときは、
 * 本来はそのウィンドウへ送られる送信なので、新しいウィンドウは開かずに、送信をやめる。
 * ページのスクリプトが、あとから組み込みの関数を書き換えても効くよう、使う関数は、ここで先に取っておく。
 */
function guardOtherWindows(): void {
  const apply = Reflect.apply;
  const defineProperty = Object.defineProperty;
  const getter = (proto: object, name: string): ((this: unknown) => unknown) | undefined => Object.getOwnPropertyDescriptor(proto, name)?.get as ((this: unknown) => unknown) | undefined;
  const open = window.open;
  const documentOpen = Document.prototype.open;
  const submit = HTMLFormElement.prototype.submit;
  const preventDefault = Event.prototype.preventDefault;
  const getAttribute = Element.prototype.getAttribute;
  const hasAttribute = Element.prototype.hasAttribute;
  const setAttribute = Element.prototype.setAttribute;
  const removeAttribute = Element.prototype.removeAttribute;
  const querySelector = Document.prototype.querySelector;
  const querySelectorAll = Document.prototype.querySelectorAll;
  const localName = getter(Element.prototype, "localName")!;
  const ownerDocument = getter(Node.prototype, "ownerDocument")!;
  const windowName = getter(Window.prototype, "name") ?? getter(window, "name");
  const parentOf = getter(Window.prototype, "parent") ?? getter(window, "parent");
  const frameWindow = getter(HTMLIFrameElement.prototype, "contentWindow")!;
  const frameSetWindow = getter(HTMLFrameElement.prototype, "contentWindow")!;
  const objectWindow = getter(HTMLObjectElement.prototype, "contentWindow")!;
  const submitterOf = getter(SubmitEvent.prototype, "submitter")!;
  const cancelable = getter(Event.prototype, "cancelable")!;
  const later = window.setTimeout;
  const test = RegExp.prototype.test;
  const KEYWORD = /^_(self|parent|top)$/i;
  /** ページが window.open() で開こうとした、名前の付いたウィンドウ */
  const openedNames = new Set<string>();
  const READ = /^(get|dialog)$/i;
  /** ウィンドウの名前。読めない (別のオリジン) ときは null。 */
  const nameOf = (win: unknown): string | null => {
    try {
      return windowName ? String(apply(windowName, win, [])) : null;
    } catch {
      return null;
    }
  };
  /** この文書の中のフレーム (iframe、frame、object) のどれかの名前か。同じオリジンのものは、その中のフレームも見る。 */
  const inFrames = (doc: Document, name: string, depth: number): boolean => {
    if (depth > 10) return false;
    for (const el of Array.from(apply(querySelectorAll, doc, ["iframe, frame, object"]) as NodeListOf<Element>)) {
      const tag = apply(localName, el, []);
      let win: unknown = null;
      try {
        win = apply(tag === "iframe" ? frameWindow : tag === "frame" ? frameSetWindow : objectWindow, el, []);
      } catch {
        win = null;
      }
      if (!win) continue;
      // 名前は、要素の name 属性ではなく、そのウィンドウの名前で決まる。名前を読めない、別のオリジンのフレームは、数えない。
      if (nameOf(win) === name) return true;
      let inner: Document | null = null;
      try {
        inner = (win as Window).document;
      } catch {
        inner = null;
      }
      if (inner && inFrames(inner, name, depth + 1)) return true;
    }
    return false;
  };
  /** 行き先の名前が、この文書、その祖先、この文書の中のフレームを指すか (HTML の、閲覧の文脈を名前で選ぶ規則)。 */
  const isOwn = (name: string): boolean => {
    if (name === "" || apply(test, KEYWORD, [name])) return true;
    let win: unknown = window;
    for (let depth = 0; depth < 20 && win; depth++) {
      if (nameOf(win) === name) return true;
      let parent: unknown = null;
      try {
        parent = parentOf ? apply(parentOf, win, []) : null;
      } catch {
        parent = null;
      }
      if (parent === win) break;
      win = parent;
    }
    return inFrames(document, name, 0);
  };
  const attribute = (el: Element | null | undefined, name: string): string | null => (el && apply(hasAttribute, el, [name]) ? (apply(getAttribute, el, [name]) as string) : null);
  /** 送信の行き先の名前。送信ボタンの formtarget、フォームの target、文書の base の target の順に決まる。 */
  const targetOf = (form: HTMLFormElement, submitter: Element | null): string => {
    const own = attribute(submitter, "formtarget") ?? attribute(form, "target");
    if (own !== null) return own;
    const base = apply(querySelector, apply(ownerDocument, form, []), ["base[target]"]) as Element | null;
    return attribute(base, "target") ?? "";
  };
  /** 行き先を新しいウィンドウに替えるべき送信か。読むだけの送信 (GET) と、自分の文書の中への送信は替えない。 */
  const elsewhere = (form: HTMLFormElement, submitter: Element | null): boolean => {
    const method = attribute(submitter, "formmethod") ?? attribute(form, "method");
    if (method === null || apply(test, READ, [method])) return false;
    return !isOwn(targetOf(form, submitter));
  };
  /** フォームを、新しいウィンドウへ送る。送信ボタンの formaction などはフォームに移し、送ったあとで元に戻す。 */
  const sendToNewWindow = (form: HTMLFormElement, submitter: Element | null): void => {
    if (openedNames.has(targetOf(form, submitter))) return;
    const saved: [string, string | null][] = [];
    const put = (name: string, value: string | null): void => {
      if (value === null) return;
      saved.push([name, attribute(form, name)]);
      apply(setAttribute, form, [name, value]);
    };
    put("target", "_blank");
    put("action", attribute(submitter, "formaction"));
    put("method", attribute(submitter, "formmethod"));
    put("enctype", attribute(submitter, "formenctype"));
    try {
      apply(submit, form, []);
    } finally {
      for (const [name, value] of saved.reverse()) {
        if (value === null) apply(removeAttribute, form, [name]);
        else apply(setAttribute, form, [name, value]);
      }
    }
  };

  const guardedOpen = function (this: unknown, url?: string | URL, target?: string, features?: string): WindowProxy | null {
    const name = target === undefined ? "" : String(target);
    if (name !== "" && name.toLowerCase() !== "_blank" && isOwn(name)) return apply(open, this ?? window, [url, target, features]) as WindowProxy | null;
    if (name !== "" && name.toLowerCase() !== "_blank") openedNames.add(name);
    apply(open, window, [url === undefined ? "" : url, "_blank", "noopener"]);
    return null;
  };
  defineProperty(window, "open", { value: guardedOpen, writable: true, configurable: true, enumerable: true });
  // 引数が 3 つの document.open() は、window.open() と同じ働きをする (HTML の仕様)。
  Document.prototype.open = function (this: Document, ...args: unknown[]): Document | WindowProxy | null {
    if (args.length >= 3) return apply(guardedOpen, window, args);
    return apply(documentOpen, this, args) as Document;
  } as typeof Document.prototype.open;
  HTMLFormElement.prototype.submit = function (this: HTMLFormElement): void {
    if (elsewhere(this, null)) return sendToNewWindow(this, null);
    return apply(submit, this, []) as void;
  };
  // requestSubmit() と送信ボタンは、submit イベントを送る。ページの処理より先に、捕捉の段階で受け、ページの処理のあとの泡立ちの段階でも見直す。
  // 送信は取り消し、ページが自分で取り消さなかったときだけ、新しいウィンドウへ送り直す。
  // ページのスクリプトからは、ページが取り消したかどうかだけが見えるようにする。
  const handled = new WeakSet<Event>();
  const prevented = getter(Event.prototype, "defaultPrevented")!;
  /** late は、ページの処理のあと (泡立ちの段階) に見直すとき。ページが送信の処理の中で、行き先や method を書き換えることがあるため。 */
  const onSubmit = (event: Event, late = false): void => {
    if (handled.has(event)) return;
    // 見直すときは、ページが自分で取り消した送信には、手を出さない。
    if (late && apply(prevented, event, [])) return;
    const form = event.target as HTMLFormElement;
    let submitter: Element | null = null;
    try {
      if (apply(localName, form, []) !== "form") return;
      submitter = (apply(submitterOf, event, []) as Element | null) ?? null;
    } catch {
      return;
    }
    if (!elsewhere(form, submitter)) return;
    handled.add(event);
    apply(preventDefault, event, []);
    let cancelled = false;
    const cancel = (): void => {
      if (apply(cancelable, event, [])) cancelled = true;
    };
    defineProperty(event, "preventDefault", { value: cancel, configurable: true });
    defineProperty(event, "defaultPrevented", { get: () => cancelled, configurable: true });
    defineProperty(event, "returnValue", { get: () => !cancelled, set: (value: unknown) => (value === false ? cancel() : undefined), configurable: true });
    apply(later, window, [() => (cancelled ? undefined : sendToNewWindow(form, submitter)), 0]);
  };
  // 処理の名前は OWN_LISTENER に合わせる。ページの処理を読む検査 (listeners.ts) が、これらを除けるように。
  function kikoriWindowGuard(event: Event): void {
    onSubmit(event);
  }
  function kikoriWindowGuardLate(event: Event): void {
    onSubmit(event, true);
  }
  const addEventListener = EventTarget.prototype.addEventListener;
  const rootNode = Node.prototype.getRootNode;
  const hooked = new WeakSet<object>();
  /** submit イベントは shadow root の外へ出ない (composed でない) ので、shadow root にも同じ見張りを置く。 */
  const watch = (root: object): void => {
    if (hooked.has(root)) return;
    hooked.add(root);
    apply(addEventListener, root, ["submit", kikoriWindowGuard, true]);
    // 泡立ちの段階でも見直す。ページの処理が伝わりを止めると、ここには届かない。
    apply(addEventListener, root, ["submit", kikoriWindowGuardLate, false]);
  };
  watch(window);
  const attachShadow = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (this: Element, init: ShadowRootInit): ShadowRoot {
    const root = apply(attachShadow, this, [init]) as ShadowRoot;
    watch(root);
    return root;
  };
  // HTML に書いた shadow root (shadowrootmode) は attachShadow を通らない。requestSubmit() で送るときは、その場で見張りを置く。
  const requestSubmit = HTMLFormElement.prototype.requestSubmit;
  HTMLFormElement.prototype.requestSubmit = function (this: HTMLFormElement, submitter?: HTMLElement | null): void {
    watch(apply(rootNode, this, []) as object);
    return apply(requestSubmit, this, submitter === undefined ? [] : [submitter]) as void;
  };
}

/**
 * ページを開いて検査関数を実行する。呼び出しごとにブラウザを開いて閉じるので、
 * 検査どうしが Cookie やフォーカス状態を引き継ぐことはない。
 */
export async function withPage<T>(
  options: PageOptions,
  run: (page: Page) => Promise<T>,
): Promise<T> {
  const url = assertAllowedUrl(options.url);
  // kikori が開くのは、渡された URL か、ページに書かれた行き先だけ。結果をどのページのものか決められるよう、出口で値を残す。
  publishUrls(options.url);
  // 全体の上限があれば、その残りの時間も超えない。使い切っていれば、ページを開かない。
  const own = options.deadlineMs ?? DEFAULT_DEADLINE_MS;
  const left = timeLeft();
  const shared = deadlineLength();
  if (shared !== null && left <= 0) throw new TimeBudgetError(options.url, options.check, shared);
  const deadlineMs = Math.max(1, Math.min(own, left));
  const timeoutError = (cause?: unknown): CheckTimeoutError =>
    shared !== null && left < own ? new TimeBudgetError(options.url, options.check, shared, cause) : new CheckTimeoutError(options.url, options.check, deadlineMs, cause);
  // このページの中で開くページ (行き先を確かめるために開くページなど) も、このページの上限を超えない。
  return withDeadline(deadlineMs, () => openAndRun(options, url, deadlineMs, timeoutError, run));
}

async function openAndRun<T>(
  options: PageOptions,
  url: URL,
  deadlineMs: number,
  timeoutError: (cause?: unknown) => CheckTimeoutError,
  run: (page: Page) => Promise<T>,
): Promise<T> {
  const timeout = options.timeoutMs ?? 30_000;
  let opened: OpenedBrowser | undefined;
  let context: BrowserContext | undefined;
  let endTrace: (() => Promise<void>) | null = null;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  /** 返す結果。閉じる処理が失敗したときに、そのことを補足に足すために持っておく */
  let produced: unknown = undefined;
  try {
    // ブラウザを開くのも、時間の上限に含める。起動が返らないときは、上限で打ち切る。遅れて開いたブラウザは、そのまま閉じる。
    const opening = getPlatform().open({ url, viewport: options.viewport });
    const late = Symbol("late");
    let openTimer: ReturnType<typeof setTimeout> | undefined;
    const first = await Promise.race([
      opening,
      new Promise<typeof late>((resolve) => {
        openTimer = setTimeout(() => resolve(late), Math.max(1, Math.min(deadlineMs, timeLeft())));
      }),
    ]).finally(() => clearTimeout(openTimer));
    if (first === late) {
      timedOut = true;
      void opening.then((browser) => browser.close()).catch(() => undefined);
      throw timeoutError();
    }
    opened = first;
    const browser = opened.browser;
    const statePath = getWebSettings().storageState;
    const stored = statePath ? readStorageState(statePath, lang()) : null;
    if (stored) registerStorageState(stored);
    const storageState = stored
      ? (filterStorageState(
          stored,
        ) as NonNullable<BrowserContextOptions["storageState"]>)
      : undefined;
    context = await browser.newContext({
      ...opened.context,
      reducedMotion: "reduce",
      // Service Worker が出す要求は、下の確認を通らない。宛先の制限をすり抜けないよう、登録させない。
      serviceWorkers: "block",
      // ログイン済みの状態を読み込む。開いてよいホストに属さない Cookie は、持ち込まない。
      ...(storageState ? { storageState } : {}),
    });
    await context.addInitScript(removeUnroutedApis);
    await context.addInitScript(guardOtherWindows);
    await context.addInitScript(recordSensors, SENSORS_KEY);
    // 時間の上限を過ぎたら、ブラウザの文脈を閉じて、検査を止める。止まっていた問い合わせは、閉じたことで失敗して返る。
    // 上限は、ブラウザを開く前から数えている。この中で開くページと同じ時刻に終わるよう、残りの時間で見張る。
    const closing = context;
    watchdog = setTimeout(() => {
      timedOut = true;
      void closing.close().catch(() => undefined);
    }, Math.max(1, Math.min(deadlineMs, timeLeft())));
    // 記録として trace を残す設定のときは、ページを操作する検査の間、trace を取る。
    endTrace = await beginTrace(context, options.check, options.url);
    const allowsHere = opened.allows;
    const SAFE_SCHEMES = new Set(["about:", "data:", "blob:", "chrome-error:"]);
    /**
     * --allow-frame-host の self が指す、検査しているページの URL。転送されたときは、着いた先のページ。
     * iframe の読み込みは、最上位の文書が着いたあとに始まるので、そのときの最上位のフレームの URL を使う。
     * まだ http か https の文書に着いていないときは、求めた URL を使う。
     */
    const topUrl = (): URL => {
      try {
        const current = new URL(page.mainFrame().url());
        if (/^https?:$/.test(current.protocol)) return current;
      } catch {
        // ページを作る前と、URL として読めないときは、求めた URL を使う。
      }
      return url;
    };
    /** iframe が読み込んでよい URL か。data: や about:blank は親のページ自身の内容なので止めない。 */
    const frameAllowed = (target: URL): boolean => {
      if (allowsHere && !allowsHere(target)) return false;
      if (/^https?:$/.test(target.protocol))
        return isFrameHostAllowed(target, topUrl());
      if (target.protocol !== "file:") return SAFE_SCHEMES.has(target.protocol);
      const frames = getWebSettings().allowedFrameHosts;
      if (
        url.protocol !== "file:" ||
        !(frames.includes("self") || frames.includes("*"))
      )
        return false;
      try {
        getPlatform().resolveFile(target);
        return true;
      } catch {
        return false;
      }
    };
    /**
     * ページそのものが移動してよい URL か。file: は、file: のページから、許可したディレクトリの中の
     * HTML ファイルへ移る場合だけを認める。
     */
    const topAllowed = (target: URL): boolean => {
      if (allowsHere && !allowsHere(target)) return false;
      if (/^https?:$/.test(target.protocol)) return isHostAllowed(target);
      if (target.protocol === "file:") {
        if (url.protocol !== "file:") return false;
        try {
          getPlatform().resolveFile(target);
          return true;
        } catch {
          return false;
        }
      }
      return SAFE_SCHEMES.has(target.protocol);
    };
    const blockedFrames = new Set<string>();

    /**
     * 画像、スクリプト、通信などの読み込み先として使ってよい URL か。ページそのものと同じ一覧に従う。
     * file: は、許可したディレクトリの中であれば、HTML 以外のファイルも読み込める。
     */
    const resourceAllowed = (target: URL): boolean => {
      if (allowsHere && !allowsHere(target)) return false;
      if (/^(https?|wss?):$/.test(target.protocol))
        return isHostAllowed(target);
      if (target.protocol === "file:")
        return (
          url.protocol === "file:" && getPlatform().fileResourceAllowed(target)
        );
      return SAFE_SCHEMES.has(target.protocol);
    };
    const blockedResources = new Set<string>();
    /** ページそのものの移動を止めたときの、移動しようとした先 */
    let blockedTop: URL | undefined;
    const sockets: WebSocketRoute[] = [];
    let page!: Page;
    /**
     * 転送の傍受で、送る前に止めた読み込みの URL と、その回数。下の見張りが、送られた転送と取り違えないようにする。
     * 止めた回数だけ見逃す。同じ URL へのほかの転送が本当に送られたときは、見逃さない。
     */
    const stoppedHops = new Map<string, number>();
    /** 新しく開いたウィンドウ */
    const popups: { url: string; method: string; fromRequest: boolean }[] = [];
    /** ウィンドウより先に届いた、新しいウィンドウの最初の読み込みの URL */
    const earlyTargets: { url: string; method: string }[] = [];
    /** ウィンドウの最初の読み込みは、ウィンドウが知らされる前にも後にも届く。届いた順に、URL の分からないウィンドウへ割り当てる。 */
    const notePopupTarget = (target: string, method: string): void => {
      const waiting = popups.find((p) => !p.fromRequest);
      if (waiting)
        Object.assign(waiting, { url: target, method, fromRequest: true });
      else earlyTargets.push({ url: target, method });
    };

    // すべての要求を、送る前に確かめる。
    const created = context;
    await created.route("**/*", (route) => {
      const request = route.request();
      let target: URL;
      try {
        target = new URL(request.url());
      } catch {
        return route.abort("blockedbyclient");
      }
      // 通信を凍結している間は、ここに届いた要求をすべて止める。iframe の読み込みも、
      // 新しく開いたウィンドウからの要求も含む。
      if (frozen.has(page)) return route.abort("blockedbyclient");
      // 新しく開いたウィンドウの中身は検査しないので、そのウィンドウからの要求は、どれも送らない。
      // 検査しているページのものと分かる要求だけを、下で確かめて通す。frame() が例外を投げるものは、下で扱う。
      let owner: Page | null = null;
      try {
        owner = request.frame().page();
      } catch {
        owner = null;
      }
      if (owner !== null && owner !== page) return route.abort("blockedbyclient");
      if (!request.isNavigationRequest()) {
        if (resourceAllowed(target)) return route.fallback();
        blockedResources.add(
          target.protocol === "file:" ? target.pathname : target.host,
        );
        return route.abort("blockedbyclient");
      }
      // 新しく開いたウィンドウの最初の読み込みは、ウィンドウのフレームができる前に届く。そのときは frame() が例外を投げる。
      // ウィンドウそのものの移動なので、ページの移動と同じ決まりで確かめる。
      let child = false;
      try {
        child = request.frame().parentFrame() !== null;
      } catch {
        notePopupTarget(request.url(), request.method());
        // 開いたウィンドウの中身は検査しないので、読み込ませない。
        return route.abort("blockedbyclient");
      }
      if (child) {
        if (frameAllowed(target)) return route.fallback();
        blockedFrames.add(
          target.protocol === "file:" ? target.pathname : target.origin,
        );
        return route.abort("blockedbyclient");
      }
      if (topAllowed(target)) return route.fallback();
      blockedTop = target;
      return route.abort("blockedbyclient");
    });
    // WebSocket は上の仕組みを通らないので、別に確かめる。
    await created.routeWebSocket(/.*/, (ws) => {
      let allowed = false;
      try {
        allowed = resourceAllowed(new URL(ws.url()));
      } catch {
        allowed = false;
      }
      if (allowed && !frozen.has(page) && !socketsClosed.has(page)) {
        ws.connectToServer();
        sockets.push(ws);
      } else if (allowed) {
        void ws.close({ code: 1008, reason: "blocked" });
      } else {
        blockedResources.add(new URL(ws.url()).host);
        void ws.close({ code: 1008, reason: "blocked" });
      }
    });

    page = await created.newPage();
    page.setDefaultTimeout(timeout);
    retryFailedCaptures(page);
    socketsOf.set(page, sockets);
    // 新しく開いたウィンドウは、検査しない。開いたことを記録して、すぐに閉じる。
    created.on("page", (opened) => {
      if (opened === page) return;
      const early = earlyTargets.shift();
      popups.push({
        url: early?.url ?? opened.url(),
        method: early?.method ?? "GET",
        fromRequest: early !== undefined,
      });
      void opened.close().catch(() => undefined);
    });
    popupsOf.set(page, () =>
      popups.map(({ url, method }) => ({ url, method })),
    );
    homes.set(page, { url: url.href, timeout });

    // サーバー側の転送は上の仕組みを通らないので、どのフレームがどこへ着いたかを見張る。
    // 許可していない場所に一度でも着いたら、検査の結果は返さない。
    let violation: string | undefined;
    const watch = (raw: string, isChild: boolean): void => {
      let target: URL;
      try {
        target = new URL(raw);
      } catch {
        return;
      }
      if (isChild) {
        if (!frameAllowed(target))
          violation ??= tr(
            `iframe が、読み込みを許可していない ${target.protocol === "file:" ? target.pathname : target.host} に着きました。iframe の読み込みを許可するには、起動時のオプション --allow-frame-host で指定してください。`,
            `An iframe reached ${target.protocol === "file:" ? target.pathname : target.host}, which it is not allowed to load. To allow iframe loads, start the server with --allow-frame-host.`,
          );
      } else if (!topAllowed(target)) {
        violation ??= /^https?:$/.test(target.protocol)
          ? hostNotAllowed(target)
          : tr(
              `ページが、開くことを許可していない場所 (${target.protocol === "file:" ? target.pathname : target.protocol}) へ移動しました。`,
              `The page moved to a location it is not allowed to open (${target.protocol === "file:" ? target.pathname : target.protocol}).`,
            );
      }
    };
    page.on("framenavigated", (frame) =>
      watch(frame.url(), frame.parentFrame() !== null),
    );
    const redirectedLoad = (target: URL): string =>
      tr(
        `読み込みが、開いてよいホストに含まれない ${target.host} へ転送されました。読み込ませるには、起動時のオプション --allow-host で指定してください。`,
        `A load was redirected to ${target.host}, which is not among the allowed hosts. To let it load, start the server with --allow-host.`,
      );
    // 転送の 2 歩め以降の要求は、上の page.route の確認を通らない (Playwright は、転送を確かめずに続ける)。
    // 許可していない宛先へ要求を 1 つも送らないよう、ブラウザの通信の傍受 (CDP の Fetch) で、転送の 1 歩ずつを送る前に確かめる。
    // 止めた転送は、ページの移動でも読み込みでも、結果を返さない理由として残す。転送の前の応答が画面に写っているおそれがあるため。
    const interceptor = await created.newCDPSession(page);
    const mainFrameId = (await interceptor.send("Page.getFrameTree")).frameTree.frame.id;
    interceptor.on("Fetch.requestPaused", (event) => {
      const go = (): void =>
        void interceptor.send("Fetch.continueRequest", { requestId: event.requestId }).catch(() => undefined);
      const stop = (): void =>
        void interceptor.send("Fetch.failRequest", { requestId: event.requestId, errorReason: "BlockedByClient" }).catch(() => undefined);
      // 転送ではない要求は、page.route で確かめている。
      if (event.redirectedRequestId === undefined) return go();
      if (frozen.has(page)) return stop();
      let target: URL;
      try {
        target = new URL(event.request.url);
      } catch {
        return stop();
      }
      if (event.resourceType !== "Document") {
        if (resourceAllowed(target)) return go();
        // 転送の先へは送らずに止める。直接止めた読み込みと同じく、補足に書くだけにする。
        blockedResources.add(target.protocol === "file:" ? target.pathname : target.host);
        stoppedHops.set(event.request.url, (stoppedHops.get(event.request.url) ?? 0) + 1);
        return stop();
      }
      const child = event.frameId !== mainFrameId;
      if (child ? frameAllowed(target) : topAllowed(target)) return go();
      watch(target.href, child);
      return stop();
    });
    await interceptor.send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] });
    // 上の傍受が届かない要求 (別のプロセスの iframe の中など) のために、送られた転送も見張る。
    // 許可していない宛先へ転送されていたら、その中身が画面に写っているおそれがあるので、結果を返さない。
    page.on("request", (request) => {
      if (request.redirectedFrom() === null) return;
      let target: URL;
      try {
        target = new URL(request.url());
      } catch {
        return;
      }
      if (request.isNavigationRequest()) {
        // ページや iframe の移動の転送は、途中で許可していない場所を通っていないかを確かめる。行き着いた先は framenavigated で確かめる。
        let child: boolean;
        try {
          child = request.frame().parentFrame() !== null;
        } catch {
          return;
        }
        watch(target.href, child);
        return;
      }
      // 上の傍受で止めたものは、送られていない。それ以外は送られたので、結果を返さない。
      if (resourceAllowed(target)) return;
      const stopped = stoppedHops.get(request.url()) ?? 0;
      if (stopped > 0) {
        stoppedHops.set(request.url(), stopped - 1);
        return;
      }
      violation ??= redirectedLoad(target);
    });
    // 最上位のフレームが表示している文書の、HTTP の状態。読み込みのあとにページが自分から移ったときも、移った先の状態を覚える。
    // 転送と中身のない応答では、文書は替わらないので数えない。応答が届いたあと、文書が替わったところで、その応答の状態にする。
    let arriving: number | null = null;
    let documentStatus = 0;
    page.on("response", (response) => {
      const request = response.request();
      if (!request.isNavigationRequest() || !isMainFrameRequest(page, request)) return;
      const code = response.status();
      if (code === 204 || code === 205 || (code >= 300 && code < 400 && response.headers()["location"] !== undefined)) return;
      arriving = code;
    });
    page.on("framenavigated", (frame) => {
      if (frame !== page.mainFrame() || arriving === null) return;
      documentStatus = arriving;
      arriving = null;
    });
    // 最上位のフレームの移動は、応答が届いて文書が替わるか、文書を替えない応答で終わるまで、覚えておく。
    const pendingMove: { request: unknown } = { request: null };
    page.on("request", (request) => {
      if (request.isNavigationRequest() && isMainFrameRequest(page, request))
        pendingMove.request = request;
    });
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) pendingMove.request = null;
    });
    page.on("requestfailed", (request) => {
      if (pendingMove.request === request) pendingMove.request = null;
    });
    page.on("requestfinished", (request) => {
      if (pendingMove.request !== request) return;
      void request
        .response()
        .then((response) => {
          // 中身のない応答では、ブラウザは移動をやめる。
          if (
            pendingMove.request === request &&
            (response === null ||
              response.status() === 204 ||
              response.status() === 205)
          )
            pendingMove.request = null;
        })
        .catch(() => undefined);
    });
    pendingMoves.set(page, pendingMove);
    const assertStayed = (): void => {
      watch(page.url(), false);
      if (violation) throw new Error(violation);
    };
    if (options.beforeLoad) await options.beforeLoad(page);
    const response = await page.goto(url.href, { waitUntil: "load", timeout }).catch((error: unknown) => {
      // 転送を止めたために開けなかったときは、そのことを伝える。
      if (violation) throw new Error(violation, { cause: error });
      throw error;
    });
    assertStayed();
    // file: の URL には応答が無い。転送されたときは、最後の応答の状態を見る。
    const status = response?.status() ?? 0;
    if (status >= 400 && errorPages.getStore() !== true)
      throw new ErrorPageError(url.href, status);
    if (options.waitForSelector) {
      await page.waitForSelector(options.waitForSelector, {
        state: "attached",
        timeout,
      });
    }
    if (options.waitMs) {
      await page.waitForTimeout(options.waitMs);
    }
    assertStayed();
    await settle(page, timeout);
    // 移動を止めた結果、ブラウザのエラー画面が残っていることがある。その画面を検査しても意味がない。
    if (page.url().startsWith("chrome-error://")) {
      throw new Error(
        blockedTop
          ? tr(
              `ページが、開いてよいホストに含まれない ${blockedTop.host} へすぐに移動しようとしました。移動した先を検査するには、起動時のオプション --allow-host で指定してください。`,
              `The page immediately tried to move to ${blockedTop.host}, which is not among the allowed hosts. To audit the destination, start the server with --allow-host.`,
            )
          : tr(
              "ページを読み込めませんでした。",
              "The page could not be loaded.",
            ),
      );
    }
    assertStayed();
    let startedAt = page.url();
    homes.set(page, { url: startedAt, timeout });
    /** 検査した文書の、HTTP の状態 */
    let auditedStatus = status;
    let result: T;
    let held: NavigationHold | null = null;
    try {
      // 見張りを置く前に始まっていた移動は、止められない。その移動が終わるのを待ち、移った先の文書を、読み込んだページとして調べる。
      for (let attempt = 0; options.holdMoves && attempt < 3; attempt++) {
        try {
          held = await holdNavigations(page);
          if (
            !(await awaitPendingMove(page)) &&
            !(await documentReplaced(page))
          )
            break;
        } catch (error) {
          if (!isNavigationError(error)) throw error;
        }
        await settle(page, timeout);
        assertStayed();
        startedAt = page.url();
        homes.set(page, { url: startedAt, timeout });
      }
      // 読み込みのあとにページが自分から移った先 (スクリプトや meta refresh による移動) も、エラーの応答なら、最初からエラーだったときと同じく扱う。
      if (documentStatus >= 400 && errorPages.getStore() !== true)
        throw new ErrorPageError(page.url(), documentStatus);
      auditedStatus = documentStatus;
      // HTML ではない文書 (文字、JSON、画像など) は、ブラウザが表示のために HTML で包む。その包みを調べても、ページを検査したことにならない。
      // XML の文書 (SVG と XHTML を含む) は、これまでどおり開き、扱えない検査だけが NotHtmlPageError を返す。
      const contentType = await page.evaluate(() => document.contentType).catch(() => null);
      if (contentType !== null && !/^text\/html$/i.test(contentType) && !/[+/]xml$/i.test(contentType))
        throw new NotHtmlPageError(page.url(), contentType, options.check, undefined);
      // スタイルシートのない XML 文書は、ブラウザが自前の表示 (XML のツリーを描く HTML) に置き換える。その表示を調べると、
      // 文書の作者のページではなく、ブラウザの部品を調べて「問題なし」と言うことになる。axe は自分で見分けて伝えるので、ほかの検査だけを止める。
      if (contentType !== null && options.check !== "axe" && !/^(text\/html|application\/xhtml\+xml)$/i.test(contentType)) {
        const viewer = await page.evaluate(() => document.getElementById("webkit-xml-viewer-source-xml") !== null).catch(() => false);
        if (viewer) throw new NotHtmlPageError(page.url(), contentType, options.check, undefined);
      }
      // 出口で伏せるために、ページにある秘密の値を読んでおく。kikori が欄に値を入れる前に読む。
      if (isRedacting()) registerPageSecrets(await page.evaluate(readPageSecrets).catch(() => []));
      result = await inCheck(options.check, options.url, async () => {
        // 記録を残しているときは、検査が手を加える前の画面を残す。
        await snap(page, "loaded", { description: "The page as loaded, before the check changed anything", fullPage: getPlatform().capturesBeyondViewport });
        return run(page);
      });
    } catch (error) {
      // 開いてはいけない場所に着いていたら、そのことを先に伝える。
      assertStayed();
      // ページが自分から別の文書へ移ると、検査の問い合わせは、相手を失うか、準備のない文書に届いて失敗する。
      // 原因が分かるように、移動のせいで終えられなかったことを伝える。
      if (!(error instanceof PageMovedError) && (await documentReplaced(page)))
        throw new PageMovedError(startedAt, page.url(), error);
      // HTML ではない文書 (SVG など) には body がなく、HTML を前提にした検査は、ない要素を読もうとして失敗する。そのことを伝える。
      // 時間切れや、ほかの原因の失敗は、文書が HTML でなくても置き換えない。原因を隠さないためである。
      if (failedOnMissingElement(error)) {
        const contentType = await page
          .evaluate(() => {
            const root = document.documentElement;
            const html = root?.namespaceURI === "http://www.w3.org/1999/xhtml" && root.localName === "html";
            return html || document.body ? null : document.contentType;
          })
          .catch(() => null);
        if (contentType) throw new NotHtmlPageError(startedAt || options.url, contentType, options.check, error);
      }
      throw error;
    }
    assertStayed();
    const allowed =
      typeof result === "object" && result !== null && accepted.has(result);
    if (options.mustStay && !allowed && (await documentReplaced(page)))
      throw new PageMovedError(startedAt, page.url());
    // 検査の間に別の画面へ移っていたら、どちらの画面の結果かを決められない。そのことを結果に残す。
    const watching = urlWatch.getStore();
    if (
      watching &&
      typeof result === "object" &&
      result !== null &&
      "check" in result &&
      !watching.same(startedAt, page.url())
    ) {
      (result as { urlChanged?: { from: string; to: string } }).urlChanged = {
        from: startedAt,
        to: page.url(),
      };
    }
    // 結果の viewport は検査が求めた値なので、違う大きさで開いたときは実際の値に置き換える。
    if (
      opened.viewport &&
      typeof result === "object" &&
      result !== null &&
      "viewport" in result
    )
      (result as { viewport: unknown }).viewport = opened.viewport;
    if (opened.note) addNote(result, opened.note);
    if (auditedStatus >= 400) {
      addNote(result, errorPageNote(auditedStatus));
    }
    if (options.holdMoves === "note" && held && held.attempts.length > 0) {
      // 行き先は先頭の 3 件だけを書く。残りがあれば、その数と総数も書き、黙って切らない。
      const destinations = [
        ...new Set(held.attempts.map((attempt) => attempt.url)),
      ];
      const shown = destinations.slice(0, 3).join(tr("、", ", "));
      const rest = destinations.length - 3;
      const to =
        rest > 0
          ? tr(
              `${shown} ほか ${rest} 件、全 ${destinations.length} 件`,
              `${shown} and ${rest} more, ${destinations.length} in all`,
            )
          : shown;
      addNote(
        result,
        tr(
          `検査の間に、ページが自分から別の文書へ移ろうとしました (行き先: ${to})。移動は止めて、読み込んだときのページを調べました。タイマーや画面の大きさの変化で移動するページかもしれません。`,
          `During the check the page tried to move to another document by itself (to ${to}). kikori held the move back and checked the page as it was loaded. The page may move on a timer or when the viewport changes.`,
        ),
      );
    }
    if (blockedResources.size > 0) {
      const hosts = [...blockedResources].slice(0, 8).join(tr("、", ", "));
      addNote(
        result,
        tr(
          `開いてよいホストに含まれない ${blockedResources.size} 件の宛先 (${hosts}) からの読み込みを止めました。フォントやスタイルが読み込まれず、見た目が実際と違っている可能性があります。読み込ませるには、起動時のオプション --allow-host で指定してください。`,
          `Blocked loads from ${blockedResources.size} destination(s) outside the allowed hosts (${hosts}). Fonts or styles may be missing, so the page may look different from what users see. To let them load, start the server with --allow-host.`,
        ),
      );
    }
    if (blockedFrames.size > 0) {
      addNote(
        result,
        tr(
          `iframe の読み込みを ${blockedFrames.size} 件止めました (${[...blockedFrames].slice(0, 5).join("、")})。iframe の中身は検査にも画像にも含まれていません。含めるには、起動時のオプション --allow-frame-host で指定してください。`,
          `Blocked ${blockedFrames.size} iframe load(s) (${[...blockedFrames].slice(0, 5).join(", ")}). Iframe content is not included in the checks or the screenshots. To include it, start the server with --allow-frame-host.`,
        ),
      );
    }
    // 時間の上限で文脈を閉じたあと、失敗を受け止めて終わった検査の結果は、途中までのものなので返さない。
    if (timedOut) throw timeoutError();
    produced = result;
    return result;
  } catch (error) {
    if (timedOut && !(error instanceof CheckTimeoutError))
      throw timeoutError(error);
    throw error;
  } finally {
    clearTimeout(watchdog);
    // 閉じるのも、時間の上限に含める。閉じる処理が返らないときは、上限 (使い切っていれば CLOSE_GRACE_MS) まで待って、先へ進む。
    // 閉じる処理は裏で続く。検査の結果は、閉じ終わる前に返してよい。
    // 閉じる処理の失敗は、終わった検査の結果を置き換えない。結果があれば、補足に書き足す。
    const closing = (async () => {
      await endTrace?.();
      await context?.close().catch(() => undefined);
      await opened?.close();
    })().then(
      () => null,
      (error: unknown) => error,
    );
    let closeTimer: ReturnType<typeof setTimeout> | undefined;
    const closeFailure = await Promise.race([
      closing,
      new Promise<null>((resolve) => {
        closeTimer = setTimeout(() => resolve(null), Math.min(Math.max(CLOSE_GRACE_MS, timeLeft()), 2 ** 31 - 1));
      }),
    ]).finally(() => clearTimeout(closeTimer));
    if (closeFailure !== null && produced !== undefined) {
      const reason = closeFailure instanceof Error ? (closeFailure.message.split("\n")[0] ?? "").slice(0, 200) : String(closeFailure).slice(0, 200);
      addNote(
        produced,
        tr(
          `検査を終えたあと、ブラウザを閉じるときに失敗しました (${reason})。検査の結果は、閉じる前に得たものです。`,
          `Closing the browser after the check failed (${reason}). The result was obtained before closing.`,
        ),
      );
    }
  }
}
