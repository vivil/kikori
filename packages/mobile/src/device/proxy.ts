import { randomBytes } from "node:crypto";
import type { IncomingMessage } from "node:http";
import WebSocket, { WebSocketServer } from "ws";

/**
 * Playwright と端末のブラウザの CDP の間に入るプロキシ。
 *
 * Playwright を CDP にそのままつなぐと、開いているすべてのタブにアタッチし、既定のブラウザコンテキストの
 * ダウンロードの設定を書き換える。フリーズしたタブがあると接続が完了しない。
 *
 * このプロキシは、検査が作ったブラウザコンテキストに属するものだけを通す。ほかのタブ、コンテキスト、Cookie は
 * Playwright から見えず、コマンドも届かない。許可リストにないコマンドは断る。
 */

interface Message {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  sessionId?: string;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

interface TargetInfo {
  targetId?: string;
  browserContextId?: string;
}

/** ブラウザ全体へのコマンドの許可リスト */
const BROWSER_COMMANDS = new Set([
  "Browser.getVersion",
  "Browser.setDownloadBehavior",
  "Browser.grantPermissions",
  "Browser.resetPermissions",
  "Storage.getCookies",
  "Storage.setCookies",
  "Storage.clearCookies",
  "Target.setAutoAttach",
  "Target.createBrowserContext",
  "Target.disposeBrowserContext",
  "Target.getBrowserContexts",
  "Target.createTarget",
  "Target.closeTarget",
  "Target.attachToTarget",
  "Target.attachToBrowserTarget",
  "Target.detachFromTarget",
  "Target.getTargetInfo",
  "Target.activateTarget",
]);
/** browserContextId を省くと既定のコンテキストが対象になるコマンド。検査が作ったコンテキストの指定を必須にする。 */
const NEEDS_OWN_CONTEXT = new Set([
  "Browser.setDownloadBehavior",
  "Browser.grantPermissions",
  "Browser.resetPermissions",
  "Storage.getCookies",
  "Storage.setCookies",
  "Storage.clearCookies",
  "Target.disposeBrowserContext",
  "Target.createTarget",
]);
const NEEDS_OWN_TARGET = new Set(["Target.closeTarget", "Target.attachToTarget", "Target.activateTarget"]);
/**
 * ページのセッションから送ってよい Target と Browser のコマンド。この 2 つのドメインは、ページのセッションからでも
 * ブラウザ全体のタブを一覧したり、既定のコンテキストにタブを作ったりできる。ほかのドメインはページの中だけで働くので通す。
 */
const SESSION_TARGET_COMMANDS = new Set(["Target.setAutoAttach", "Target.detachFromTarget"]);
/** ページのセッションから送っても、browserContextId を省くと既定のコンテキストが対象になるコマンド。 */
const SESSION_NEEDS_OWN_CONTEXT = new Set(["Storage.getCookies", "Storage.setCookies", "Storage.clearCookies"]);
/** プロキシ自身が送るコマンドの id。Playwright の id と重ならない値から始める。 */
const INTERNAL_ID = 1_000_000_000;
const MAX_PAYLOAD = 256 * 1024 * 1024;

export interface CdpProxy {
  /** Playwright の connectOverCDP に渡す接続先 */
  url: string;
  close(): Promise<void>;
}

/** プロキシを 127.0.0.1 の空きポートで起動する。upstream はブラウザの CDP の WebSocket の URL。 */
export async function startProxy(upstream: string): Promise<CdpProxy> {
  // このポートには、同じコンピューターのほかのプログラムや、ブラウザで開いたページからもつなげる。
  // URL に推測できないトークンを入れ、トークンのない接続、ブラウザからの接続 (Origin 付き)、2 本目の接続を断る。
  const path = `/devtools/browser/${randomBytes(16).toString("hex")}`;
  let connected = false;
  const server: WebSocketServer = new WebSocketServer({
    host: "127.0.0.1",
    port: 0,
    maxPayload: MAX_PAYLOAD,
    verifyClient: ({ req }: { req: IncomingMessage }) => {
      const address = server.address();
      const host = typeof address === "object" && address !== null ? `127.0.0.1:${address.port}` : "";
      if (connected || req.url !== path || req.headers.origin !== undefined || req.headers.host !== host) return false;
      connected = true;
      return true;
    },
  });
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });

  // ブラウザへの接続は、ここで先に張る。呼び出し側は、張れたあとでポートのフォワードを外せる。
  const browser = new WebSocket(upstream, { maxPayload: MAX_PAYLOAD, perMessageDeflate: false });
  try {
    await new Promise<void>((resolve, reject) => {
      browser.once("open", resolve);
      browser.once("error", reject);
    });
  } catch (error) {
    server.close();
    throw error;
  }

  server.on("connection", (client) => {
    const contexts = new Set<string>();
    const targets = new Set<string>();
    const sessions = new Set<string>();
    /** Playwright が newCDPSession のために作る、ブラウザ全体のセッション。ブラウザ全体へのコマンドと同じ制限をかける。 */
    const roots = new Set<string>();
    /** 応答待ちのコマンド。応答から、作ったコンテキストとセッションを記録する。 */
    const pending = new Map<number, string>();
    const queue: Message[] = [];
    let internal = INTERNAL_ID;

    const toBrowser = (message: Message): void => {
      if (browser.readyState === WebSocket.OPEN) browser.send(JSON.stringify(message));
      else if (browser.readyState === WebSocket.CONNECTING) queue.push(message);
    };
    const toClient = (message: Message): void => {
      if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(message));
    };
    const succeed = (message: Message, result: Record<string, unknown> = {}): void => toClient({ id: message.id!, ...(message.sessionId ? { sessionId: message.sessionId } : {}), result });
    const deny = (message: Message, why: string): void => {
      toClient({
        id: message.id!,
        ...(message.sessionId ? { sessionId: message.sessionId } : {}),
        error: { code: -32000, message: `Not allowed by the kikori proxy: ${message.method} (${why})` },
      });
    };

    browser.on("open", () => {
      for (const message of queue.splice(0)) browser.send(JSON.stringify(message));
    });

    client.on("message", (raw) => {
      let message: Message;
      try {
        message = JSON.parse(String(raw)) as Message;
      } catch {
        return;
      }
      if (typeof message.id !== "number" || typeof message.method !== "string" || message.id >= INTERNAL_ID) return;
      const params = message.params ?? {};
      if (message.sessionId !== undefined && !roots.has(message.sessionId)) {
        if (!sessions.has(message.sessionId)) return deny(message, "the session does not belong to this check");
        // Android ではウィンドウの大きさを変えられず、コマンドが失敗する。ビューポートは Emulation で決まるので、成功だけを返す。
        if (message.method === "Browser.getWindowForTarget") return succeed(message, { windowId: 1, bounds: { left: 0, top: 0, width: 0, height: 0, windowState: "normal" } });
        if (message.method === "Browser.setWindowBounds") return succeed(message);
        if (/^(Target|Browser)\./.test(message.method) && !SESSION_TARGET_COMMANDS.has(message.method)) return deny(message, "not on the list of commands allowed from a session");
        if (message.method === "Target.detachFromTarget" && !(typeof params.sessionId === "string" && sessions.has(params.sessionId))) return deny(message, "the session does not belong to this check");
        // Storage の Cookie のコマンドは、ページのセッションからでも、browserContextId を省くと既定のコンテキストが対象になる。
        // ほかのドメインでも、検査のものでないコンテキストは指定させない。
        if ((SESSION_NEEDS_OWN_CONTEXT.has(message.method) || params.browserContextId !== undefined) && !(typeof params.browserContextId === "string" && contexts.has(params.browserContextId))) {
          return deny(message, "browserContextId is missing or does not belong to this check");
        }
        return toBrowser(message);
      }
      // ブラウザは閉じない。
      if (message.method === "Browser.close") return succeed(message);
      if (!BROWSER_COMMANDS.has(message.method)) return deny(message, "not on the list of allowed browser commands");
      const contextId = params.browserContextId;
      // Playwright は接続の直後に、既定のコンテキストのダウンロードの設定を変えようとする。変えずに成功を返す。
      if (message.method === "Browser.setDownloadBehavior" && contextId === undefined) return succeed(message);
      if (NEEDS_OWN_CONTEXT.has(message.method) && !(typeof contextId === "string" && contexts.has(contextId))) {
        return deny(message, "browserContextId is missing or does not belong to this check");
      }
      if (NEEDS_OWN_TARGET.has(message.method) && !(typeof params.targetId === "string" && targets.has(params.targetId))) {
        return deny(message, "the target does not belong to this check");
      }
      if (message.method === "Target.detachFromTarget" && !(typeof params.sessionId === "string" && (sessions.has(params.sessionId) || roots.has(params.sessionId)))) {
        return deny(message, "the session does not belong to this check");
      }
      if (message.method === "Target.getTargetInfo" && params.targetId !== undefined && !(typeof params.targetId === "string" && targets.has(params.targetId))) {
        return deny(message, "the target does not belong to this check");
      }
      // ブラウザに問い合わせると既定のコンテキストも返るので、検査が作ったものだけを答える。
      if (message.method === "Target.getBrowserContexts") return succeed(message, { browserContextIds: [...contexts] });
      // 引数でほかのターゲットを指定させない。
      if (message.method === "Target.attachToBrowserTarget" && Object.keys(params).length > 0) return deny(message, "parameters are not allowed");
      pending.set(message.id, message.method);
      toBrowser(message);
    });

    browser.on("message", (raw) => {
      let message: Message;
      try {
        message = JSON.parse(String(raw)) as Message;
      } catch {
        return;
      }
      if (message.id !== undefined) {
        if (message.id >= INTERNAL_ID) return;
        const method = pending.get(message.id);
        pending.delete(message.id);
        if ((message.sessionId === undefined || roots.has(message.sessionId)) && message.result) {
          const result = message.result;
          if (method === "Target.attachToBrowserTarget" && typeof result.sessionId === "string") roots.add(result.sessionId);
          if (method === "Target.createBrowserContext" && typeof result.browserContextId === "string") contexts.add(result.browserContextId);
          if (method === "Target.createTarget" && typeof result.targetId === "string") targets.add(result.targetId);
          if (method === "Target.attachToTarget" && typeof result.sessionId === "string") sessions.add(result.sessionId);
        }
        return toClient(message);
      }
      const params = message.params ?? {};
      const info = (params.targetInfo ?? {}) as TargetInfo;
      if (message.sessionId !== undefined && !roots.has(message.sessionId)) {
        if (!sessions.has(message.sessionId)) return;
        // 検査のページの中の iframe とワーカー。
        if (message.method === "Target.attachedToTarget" && typeof params.sessionId === "string") {
          sessions.add(params.sessionId);
          if (info.targetId) targets.add(info.targetId);
        }
        return toClient(message);
      }
      switch (message.method) {
        case "Target.attachedToTarget": {
          const sessionId = String(params.sessionId);
          // attachToBrowserTarget で作ったセッション。応答より先にこのイベントが届く。
          if ((info as { type?: string }).type === "browser") {
            roots.add(sessionId);
            return toClient(message);
          }
          if (info.browserContextId !== undefined && contexts.has(info.browserContextId)) {
            sessions.add(sessionId);
            if (info.targetId) targets.add(info.targetId);
            return toClient(message);
          }
          // 検査のものでないタブ。Playwright には渡さず、デバッガー待ちなら再開させてからデタッチする。
          if (params.waitingForDebugger === true) toBrowser({ id: internal++, sessionId, method: "Runtime.runIfWaitingForDebugger" });
          return toBrowser({ id: internal++, method: "Target.detachFromTarget", params: { sessionId } });
        }
        case "Target.detachedFromTarget":
          return typeof params.sessionId === "string" && (sessions.has(params.sessionId) || roots.has(params.sessionId)) ? toClient(message) : undefined;
        case "Target.targetCreated":
        case "Target.targetInfoChanged":
          // ほかのコンテキストのイベントには、タブの URL とタイトルが入っている。
          return info.browserContextId !== undefined && contexts.has(info.browserContextId) ? toClient(message) : undefined;
        case "Target.targetDestroyed":
        case "Target.targetCrashed":
          return typeof params.targetId === "string" && targets.has(params.targetId) ? toClient(message) : undefined;
        default:
          return undefined;
      }
    });

    client.on("close", () => {
      if (browser.readyState !== WebSocket.OPEN) return browser.terminate();
      // 作ったコンテキストを破棄し、自動アタッチを切ってから切断する。
      for (const browserContextId of contexts) browser.send(JSON.stringify({ id: internal++, method: "Target.disposeBrowserContext", params: { browserContextId } }));
      browser.send(JSON.stringify({ id: internal++, method: "Target.setAutoAttach", params: { autoAttach: false, waitForDebuggerOnStart: false, flatten: true } }));
      setTimeout(() => browser.close(), 300);
    });
    client.on("error", () => client.terminate());
    browser.on("close", () => client.close());
    browser.on("error", () => client.close());
  });

  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return {
    url: `ws://127.0.0.1:${port}${path}`,
    close: () =>
      new Promise<void>((resolve) => {
        // 検査がつながないまま終わったときは、ここでブラウザへの接続を切る。
        if (server.clients.size === 0) browser.close();
        for (const socket of server.clients) socket.close();
        // 後片付けのコマンドが届くのを待ってから閉じる。
        setTimeout(() => {
          for (const socket of server.clients) socket.terminate();
          server.close(() => resolve());
        }, 500);
      }),
  };
}
