import { tr } from "../i18n.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync } from "node:fs";
import type { Browser, BrowserContext, BrowserContextOptions, Page, WebSocketRoute } from "playwright";
import { installHelpers } from "./helpers.js";
import { filterStorageState, getWebSettings, isFrameHostAllowed, isHostAllowed, type StorageState } from "./settings.js";

export interface PageOptions {
  url: string;
  viewport: { width: number; height: number };
  /** 読み込み後、この要素が現れるまで待つ */
  waitForSelector?: string;
  /** 読み込み後に追加で待つ時間 (ミリ秒) */
  waitMs?: number;
  timeoutMs?: number;
  /** ページを読み込む前に行う準備。時計の差し替えのように、ページのスクリプトより先に済ませるものに使う。 */
  beforeLoad?: (page: Page) => Promise<void>;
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
  open(request: { url: URL; viewport: { width: number; height: number } }): Promise<OpenedBrowser>;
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
  if (!platform) throw new Error("No platform has been set. Call setPlatform() before running a check.");
  return platform;
}

/** このプラットフォームで使えない検査なら、理由を添えて断る。 */
export function assertSupported(tool: string): void {
  const why = getPlatform().unsupported.get(tool);
  if (why) throw new Error(tr(`${tool} は、このブラウザでの検査には対応していません。${why()}`, `${tool} is not supported in this browser. ${why()}`));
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
    throw new Error(tr(`URL として解釈できません: ${raw}`, `Not a valid URL: ${raw}`));
  }
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
    throw new Error(tr(`対応していない URL スキームです: ${url.protocol} (http / https / file のみ)`, `Unsupported URL scheme: ${url.protocol} (only http, https and file)`));
  }
  if (url.protocol === "file:") return getPlatform().resolveFile(url);
  if (!isHostAllowed(url)) throw new Error(hostNotAllowed(url));
  return url;
}

/** 検査の間にページの URL が変わったかを、見張るかどうか。見張るのは、求められたときだけ。 */
const urlWatch = new AsyncLocalStorage<{ same: (before: string, after: string) => boolean }>();

/**
 * この中で行う検査について、検査の間にページの URL が変わったら、その検査の結果に urlChanged を付ける。
 * same は、2 つの URL を同じページとみなすかを決める。
 */
export function watchingUrlChanges<T>(same: (before: string, after: string) => boolean, run: () => Promise<T>): Promise<T> {
  return urlWatch.run({ same }, run);
}

const frozen = new WeakSet<Page>();
const socketsOf = new WeakMap<Page, WebSocketRoute[]>();

/**
 * このページからの通信を凍結する。以後、すべての要求が止まり、開いている WebSocket も閉じる。
 * ログイン済みの状態で操作を試すとき、本人の権限で何かが実行されるのを防ぐために使う。元には戻せない。
 */
/** このページの通信を凍結しているか */
export function isNetworkFrozen(page: Page): boolean {
  return frozen.has(page);
}

export function freezeNetwork(page: Page): void {
  frozen.add(page);
  for (const socket of socketsOf.get(page) ?? []) void socket.close({ code: 1001, reason: "frozen" }).catch(() => undefined);
}

/**
 * ページが落ち着くのを待ってから、共通の関数を登録する。
 * meta refresh などで読み込みの直後に別のページへ移るサイトでは、移った先を検査の対象にする。
 */
async function settle(page: Page, timeout: number): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await page.waitForLoadState("load", { timeout });
      // すぐに移動する指定があれば、移動が始まるのを少しだけ待つ。
      const delay = await page.evaluate(() => {
        const content = document.querySelector('meta[http-equiv="refresh" i]')?.getAttribute("content") ?? "";
        const match = /^\s*(\d+(?:\.\d+)?)\s*[;,]/.exec(content);
        return match ? Number(match[1]) : null;
      });
      if (delay !== null && delay <= 1 && attempt === 0) {
        await page.waitForEvent("framenavigated", { timeout: delay * 1000 + 1500 }).catch(() => undefined);
        continue;
      }
      await page.evaluate(installHelpers);
      return;
    } catch (error) {
      // 移動の途中で問い合わせると失敗する。移動が終わってからやり直す。
      const moving = error instanceof Error && /Execution context was destroyed|navigation|Cannot find context/i.test(error.message);
      if (!moving || attempt >= 4) throw error;
    }
  }
}

/**
 * 要求が、このページの最上位のフレームのものか。新しく開いたウィンドウや、できたばかりの iframe の最初の要求は、
 * フレームができる前に届き、frame() が例外を投げる。そうした要求は、このページの最上位のものではない。
 */
export function isMainFrameRequest(page: Page, request: { frame(): unknown }): boolean {
  try {
    return request.frame() === page.mainFrame();
  } catch {
    return false;
  }
}

const popupsOf = new WeakMap<Page, () => { url: string }[]>();

/**
 * このページから、これまでに開いた新しいウィンドウ。開いたウィンドウはすぐに閉じ、中身は検査しない。
 * ウィンドウが開いたという知らせは遅れて届くので、検査を始めた直後に呼ぶと、読み込みの間に開いたものが漏れることがある。
 */
export function openedWindows(page: Page): { url: string }[] {
  return popupsOf.get(page)?.() ?? [];
}

const homes = new WeakMap<Page, { url: string; timeout: number }>();

/**
 * 検査の途中でページが別の場所へ移ったときに、検査を始めたときのページを開き直す。
 * 開き直したページには、共通の関数をもう一度登録する。ページに付けた印などは消えている。
 */
export async function reopenPage(page: Page): Promise<void> {
  const home = homes.get(page);
  if (!home) throw new Error("reopenPage() can only be used on a page opened by withPage().");
  await page.goto(home.url, { waitUntil: "load", timeout: home.timeout });
  await settle(page, home.timeout);
}

/** 検査の結果に、利用者へ伝える補足を足す。 */
function addNote(result: unknown, note: string): void {
  if (typeof result !== "object" || result === null || Array.isArray(result)) return;
  const target = result as { notes?: string[] };
  target.notes = [...(target.notes ?? []), note];
}

/**
 * ページを開いて検査関数を実行する。呼び出しごとにブラウザを開いて閉じるので、
 * 検査どうしが Cookie やフォーカス状態を引き継ぐことはない。
 */
export async function withPage<T>(options: PageOptions, run: (page: Page) => Promise<T>): Promise<T> {
  const url = assertAllowedUrl(options.url);
  const timeout = options.timeoutMs ?? 30_000;
  let opened: OpenedBrowser | undefined;
  let context: BrowserContext | undefined;
  try {
    opened = await getPlatform().open({ url, viewport: options.viewport });
    const browser = opened.browser;
    const statePath = getWebSettings().storageState;
    const storageState = statePath
      ? (filterStorageState(JSON.parse(readFileSync(statePath, "utf8")) as StorageState) as NonNullable<BrowserContextOptions["storageState"]>)
      : undefined;
    context = await browser.newContext({
      ...opened.context,
      reducedMotion: "reduce",
      // Service Worker が出す要求は、下の確認を通らない。宛先の制限をすり抜けないよう、登録させない。
      serviceWorkers: "block",
      // ログイン済みの状態を読み込む。開いてよいホストに属さない Cookie は、持ち込まない。
      ...(storageState ? { storageState } : {}),
    });
    const allowsHere = opened.allows;
    const SAFE_SCHEMES = new Set(["about:", "data:", "blob:", "chrome-error:"]);
    /** iframe が読み込んでよい URL か。data: や about:blank は親のページ自身の内容なので止めない。 */
    const frameAllowed = (target: URL): boolean => {
      if (allowsHere && !allowsHere(target)) return false;
      if (/^https?:$/.test(target.protocol)) return isFrameHostAllowed(target, url);
      if (target.protocol !== "file:") return SAFE_SCHEMES.has(target.protocol);
      const frames = getWebSettings().allowedFrameHosts;
      if (url.protocol !== "file:" || !(frames.includes("self") || frames.includes("*"))) return false;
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
      if (/^(https?|wss?):$/.test(target.protocol)) return isHostAllowed(target);
      if (target.protocol === "file:") return url.protocol === "file:" && getPlatform().fileResourceAllowed(target);
      return SAFE_SCHEMES.has(target.protocol);
    };
    const blockedResources = new Set<string>();
    /** ページそのものの移動を止めたときの、移動しようとした先 */
    let blockedTop: URL | undefined;
    const sockets: WebSocketRoute[] = [];
    let page!: Page;
    /** 新しく開いたウィンドウ */
    const popups: { url: string; fromRequest: boolean }[] = [];
    /** ウィンドウより先に届いた、新しいウィンドウの最初の読み込みの URL */
    const earlyTargets: string[] = [];
    /** ウィンドウの最初の読み込みは、ウィンドウが知らされる前にも後にも届く。届いた順に、URL の分からないウィンドウへ割り当てる。 */
    const notePopupTarget = (target: string): void => {
      const waiting = popups.find((p) => !p.fromRequest);
      if (waiting) Object.assign(waiting, { url: target, fromRequest: true });
      else earlyTargets.push(target);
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
      if (!request.isNavigationRequest()) {
        if (resourceAllowed(target)) return route.fallback();
        blockedResources.add(target.protocol === "file:" ? target.pathname : target.host);
        return route.abort("blockedbyclient");
      }
      // 新しく開いたウィンドウの最初の読み込みは、ウィンドウのフレームができる前に届く。そのときは frame() が例外を投げる。
      // ウィンドウそのものの移動なので、ページの移動と同じ決まりで確かめる。
      let child = false;
      try {
        child = request.frame().parentFrame() !== null;
      } catch {
        notePopupTarget(request.url());
        // 開いたウィンドウの中身は検査しないので、読み込ませない。
        return route.abort("blockedbyclient");
      }
      if (child) {
        if (frameAllowed(target)) return route.fallback();
        blockedFrames.add(target.protocol === "file:" ? target.pathname : target.origin);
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
      if (allowed && !frozen.has(page)) {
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
    socketsOf.set(page, sockets);
    // 新しく開いたウィンドウは、検査しない。開いたことを記録して、すぐに閉じる。
    created.on("page", (opened) => {
      if (opened === page) return;
      const early = earlyTargets.shift();
      popups.push({ url: early ?? opened.url(), fromRequest: early !== undefined });
      void opened.close().catch(() => undefined);
    });
    popupsOf.set(page, () => popups.map(({ url }) => ({ url })));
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
        if (!frameAllowed(target)) violation ??= tr(`iframe が、読み込みを許可していない ${target.protocol === "file:" ? target.pathname : target.host} に着きました。iframe の読み込みを許可するには、起動時のオプション --allow-frame-host で指定してください。`, `An iframe reached ${target.protocol === "file:" ? target.pathname : target.host}, which it is not allowed to load. To allow iframe loads, start the server with --allow-frame-host.`);
      } else if (!topAllowed(target)) {
        violation ??= /^https?:$/.test(target.protocol)
          ? hostNotAllowed(target)
          : tr(`ページが、開くことを許可していない場所 (${target.protocol === "file:" ? target.pathname : target.protocol}) へ移動しました。`, `The page moved to a location it is not allowed to open (${target.protocol === "file:" ? target.pathname : target.protocol}).`);
      }
    };
    page.on("framenavigated", (frame) => watch(frame.url(), frame.parentFrame() !== null));
    // 読み込みの転送も、送る前の確認を通らない。許可したホストが一覧にないホストへ転送したら、
    // その中身が画面に写っているおそれがあるので、結果を返さない。
    page.on("request", (request) => {
      if (request.redirectedFrom() === null || request.isNavigationRequest()) return;
      let target: URL;
      try {
        target = new URL(request.url());
      } catch {
        return;
      }
      if (!resourceAllowed(target)) {
        violation ??= tr(
          `読み込みが、開いてよいホストに含まれない ${target.host} へ転送されました。読み込ませるには、起動時のオプション --allow-host で指定してください。`,
          `A load was redirected to ${target.host}, which is not among the allowed hosts. To let it load, start the server with --allow-host.`,
        );
      }
    });
    const assertStayed = (): void => {
      watch(page.url(), false);
      if (violation) throw new Error(violation);
    };
    if (options.beforeLoad) await options.beforeLoad(page);
    await page.goto(url.href, { waitUntil: "load", timeout });
    assertStayed();
    if (options.waitForSelector) {
      await page.waitForSelector(options.waitForSelector, { state: "attached", timeout });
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
          : tr("ページを読み込めませんでした。", "The page could not be loaded."),
      );
    }
    assertStayed();
    const startedAt = page.url();
    homes.set(page, { url: startedAt, timeout });
    const result = await run(page);
    assertStayed();
    // 検査の間に別の画面へ移っていたら、どちらの画面の結果かを決められない。そのことを結果に残す。
    const watching = urlWatch.getStore();
    if (watching && typeof result === "object" && result !== null && "check" in result && !watching.same(startedAt, page.url())) {
      (result as { urlChanged?: { from: string; to: string } }).urlChanged = { from: startedAt, to: page.url() };
    }
    // 結果の viewport は検査が求めた値なので、違う大きさで開いたときは実際の値に置き換える。
    if (opened.viewport && typeof result === "object" && result !== null && "viewport" in result) (result as { viewport: unknown }).viewport = opened.viewport;
    if (opened.note) addNote(result, opened.note);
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
      addNote(result, tr(`iframe の読み込みを ${blockedFrames.size} 件止めました (${[...blockedFrames].slice(0, 5).join("、")})。iframe の中身は検査にも画像にも含まれていません。含めるには、起動時のオプション --allow-frame-host で指定してください。`, `Blocked ${blockedFrames.size} iframe load(s) (${[...blockedFrames].slice(0, 5).join(", ")}). Iframe content is not included in the checks or the screenshots. To include it, start the server with --allow-frame-host.`));
    }
    return result;
  } finally {
    await context?.close().catch(() => undefined);
    await opened?.close();
  }
}
