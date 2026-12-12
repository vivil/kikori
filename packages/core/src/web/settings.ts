import { readFileSync } from "node:fs";

/**
 * ブラウザでページを開くときの制限。どのプラットフォームでも同じ意味を持つ。
 * 検査対象の範囲は人が決めるもので、ツールの引数からは変えられないようにしている。
 */
export interface WebSettings {
  /**
   * 開いてよいホストの一覧。null のときは制限しない。
   * 何も指定しなければ、自分のコンピューターで動くサーバー (LOOPBACK_HOSTS) だけになる。
   */
  allowedHosts: string[] | null;
  /**
   * ページの中の iframe が読み込んでよいホスト。空のときは、iframe の読み込みをすべて止める。
   * self は検査しているページと同じホスト、* はすべてのホストを表す。
   */
  allowedFrameHosts: string[];
  /**
   * ログイン済みの状態を保存したファイルのパス (Playwright の storageState 形式)。
   * 指定すると、その Cookie とローカルストレージを持った状態でページを開く。
   */
  storageState: string | null;
  /**
   * 有効にする実験的な機能。ここにない機能は、検査も材料の収集もしない。
   * 既定の結果を変えないために、新しい検査はまずここに置き、確かめてから既定に上げる。
   */
  experimental: Experimental[];
}

/**
 * 実験的な機能の名前。
 * - media: 動画と音声の字幕、音声解説、代替の判断材料 (1.2.1、1.2.2、1.2.3、1.2.5、1.4.2)
 * - form-errors: フォームを誤った内容で送信して、エラーの示し方を調べる (3.3.1、3.3.3、3.3.4、4.1.3)
 * - time-limits: 時計を進めて、スクリプトによる時間制限を探す (2.2.1)
 * - flashes: 既定の検査になったので、指定しても何も変わらない。以前の設定がエラーにならないよう、名前だけ受け付ける
 * - interaction-motion: スクロールとホバーで始まる動きが、動きを減らす設定で止まるかを調べる (2.3.3)
 * - ja-reading: 日本語の文章で、スクリーンリーダーが誤って読みそうな箇所を探す (1.3.2、3.1.6)
 * - states: 開閉を宣言している部品を押して、現れた内容を調べる (4.1.2、2.4.3 と、axe が調べる達成基準)
 * - extra-reviews: 既定の検査が見ていない形を調べて、要確認として返す (4.1.2、2.1.1、1.3.1、2.2.2、2.1.4)
 * - site-scope: 検査する URL の候補を集め、決まった URL だけを 1 つずつ検査して、URL ごとの結果を返す
 */
export const EXPERIMENTAL = ["media", "form-errors", "time-limits", "flashes", "interaction-motion", "ja-reading", "states", "site-scope", "extra-reviews"] as const;
export type Experimental = (typeof EXPERIMENTAL)[number];

/** 既定で開いてよいホスト。開発サーバーの検査は、設定なしでできるようにする。 */
export const LOOPBACK_HOSTS = ["localhost", "*.localhost", "127.0.0.1", "[::1]"];

let current: WebSettings = { allowedHosts: [...LOOPBACK_HOSTS], allowedFrameHosts: [], storageState: null, experimental: [] };

export function getWebSettings(): WebSettings {
  return current;
}

export function setWebSettings(settings: WebSettings): void {
  current = settings;
}

/** 実験的な機能が、起動時に有効にされているか。 */
export function isExperimental(name: Experimental): boolean {
  return current.experimental.includes(name);
}

/** ホストの一覧を解釈する。* が含まれていれば、すべてのホストを許可する。 */
export function hostList(hosts: string[]): string[] | null {
  if (hosts.length === 0) return [...LOOPBACK_HOSTS];
  return hosts.includes("*") ? null : hosts;
}

export function splitList(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item !== "");
}

/** 起動時の設定の書式を確かめる。検査のたびに失敗するより、原因が分かりやすい。 */
export function assertWebSettings(settings: WebSettings, lang: "ja" | "en"): void {
  const say = (ja: string, en: string): string => (lang === "ja" ? ja : en);
  for (const name of settings.experimental) {
    if (!(EXPERIMENTAL as readonly string[]).includes(name)) {
      throw new Error(say(`知らない実験的な機能です: ${name} (指定できるのは ${EXPERIMENTAL.join("、")})`, `Unknown experimental feature: ${name} (available: ${EXPERIMENTAL.join(", ")})`));
    }
  }
  const HOST = /^(\*\.)?[a-z0-9.-]+(:\d+)?$|^\[[0-9a-f:]+\](:\d+)?$/;
  for (const pattern of settings.allowedHosts ?? []) {
    if (!HOST.test(pattern) && !LOOPBACK_HOSTS.includes(pattern)) {
      throw new Error(
        say(
          `ホストの指定として解釈できません: ${pattern} (例: localhost:3000、example.com、*.example.com)`,
          `Not a valid host: ${pattern} (examples: localhost:3000, example.com, *.example.com)`,
        ),
      );
    }
  }
  for (const pattern of settings.allowedFrameHosts) {
    if (pattern !== "*" && !HOST.test(pattern)) {
      throw new Error(
        say(
          `ホストの指定として解釈できません: ${pattern} (例: self、*、player.example.com、*.example.com)`,
          `Not a valid host: ${pattern} (examples: self, *, player.example.com, *.example.com)`,
        ),
      );
    }
  }
  if (settings.storageState !== null) {
    try {
      const state = JSON.parse(readFileSync(settings.storageState, "utf8")) as { cookies?: unknown; origins?: unknown };
      if (typeof state !== "object" || state === null || (!Array.isArray(state.cookies) && !Array.isArray(state.origins))) throw new Error("no cookies or origins");
    } catch (error) {
      throw new Error(
        say(
          `--storage-state のファイルを読めません: ${settings.storageState} (${error instanceof Error ? error.message : String(error)})。Playwright の storageState 形式の JSON を指定してください。`,
          `Cannot read the --storage-state file: ${settings.storageState} (${error instanceof Error ? error.message : String(error)}). Give a JSON file in Playwright's storageState format.`,
        ),
      );
    }
  }
}

/**
 * http / https の URL が、開いてよいホストに含まれるか。
 * ポートを書いた指定はそのポートだけに、書かない指定はすべてのポートに一致する。
 */
export function isHostAllowed(url: URL, settings: WebSettings = current): boolean {
  if (!settings.allowedHosts) return true;
  return matchesAny(url, settings.allowedHosts);
}

/**
 * iframe が http / https の URL を読み込んでよいか。top は検査しているページの URL。
 * 一覧が空のときは、どの iframe も読み込ませない。
 */
export function isFrameHostAllowed(url: URL, top: URL, settings: WebSettings = current): boolean {
  return settings.allowedFrameHosts.some((pattern) => {
    if (pattern === "*") return true;
    if (pattern === "self") return url.protocol === top.protocol && url.host === top.host;
    return matchesAny(url, [pattern]);
  });
}

function matchesAny(url: URL, patterns: string[]): boolean {
  const hostname = url.hostname.toLowerCase();
  const port = url.port || (url.protocol === "https:" || url.protocol === "wss:" ? "443" : "80");
  return patterns.some((pattern) => {
    // IPv6 のアドレスは [::1] のように角括弧で囲んで書く。URL の hostname も同じ形になる。
    const match = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(pattern);
    if (!match) return false;
    const [, patternHost = "", patternPort] = match;
    if (patternPort && patternPort !== port) return false;
    if (patternHost.startsWith("*.")) return hostname.endsWith(patternHost.slice(1));
    return hostname === patternHost;
  });
}

interface StoredCookie {
  domain?: string;
  secure?: boolean;
}

export interface StorageState {
  cookies?: StoredCookie[];
  origins?: { origin?: string }[];
}

/**
 * 保存された状態から、開いてよいホストに属さない Cookie とローカルストレージを取り除く。
 * ログイン済みの状態は、検査の対象にしたホストにだけ持ち込む。
 */
export function filterStorageState<T extends StorageState>(state: T, settings: WebSettings = current): T {
  if (!settings.allowedHosts) return state;
  // Cookie はポートを区別しないので、ホスト名だけで照合する。
  const hosts = settings.allowedHosts.map((pattern) => /^(\[[^\]]+\]|[^:]+)/.exec(pattern)?.[1] ?? pattern);
  /** 開いてよいホストのどれかが、その Cookie を受け取るか */
  const cookieAllowed = (cookie: StoredCookie): boolean => {
    const raw = (cookie.domain ?? "").toLowerCase();
    // 先頭に . の付いた Cookie は、サブドメインにも送られる。
    const shared = raw.startsWith(".");
    const domain = shared ? raw.slice(1) : raw;
    if (domain === "") return false;
    return hosts.some((host) => {
      if (host.startsWith("*.")) {
        const parent = host.slice(2);
        if (domain.endsWith(`.${parent}`)) return true;
        return shared && (domain === parent || parent.endsWith(`.${domain}`));
      }
      return domain === host || (shared && host.endsWith(`.${domain}`));
    });
  };
  const originAllowed = (origin: string | undefined): boolean => {
    try {
      return origin !== undefined && isHostAllowed(new URL(origin), settings);
    } catch {
      return false;
    }
  };
  return {
    ...state,
    cookies: (state.cookies ?? []).filter(cookieAllowed),
    origins: (state.origins ?? []).filter((entry) => originAllowed(entry.origin)),
  };
}
