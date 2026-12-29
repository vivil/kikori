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
  /**
   * 検査の記録 (画面と目録) を残すフォルダ。指定したときだけ残す。
   * 画面には、ページに表示された内容がそのまま写る。
   */
  keepRecord?: string | null;
  /** 記録を残す範囲。review は不適合か要確認の達成基準があるページだけ、all はすべてのページ。既定は review。 */
  keepRecordScope?: "review" | "all";
  /** ページを操作する検査の Playwright の trace も残すか。 */
  keepRecordTrace?: boolean;
}

/**
 * 実験的な機能の名前。
 * - media: 動画と音声の字幕、音声解説、代替の判断材料 (1.2.1、1.2.2、1.2.3、1.2.5、1.2.8、1.4.2)。生配信らしいメディアも要確認にする (1.2.4、1.2.9)
 * - form-errors: フォームを誤った内容で送信して、エラーの示し方を調べる (3.3.1、3.3.3、3.3.4、3.3.6、4.1.3)
 * - time-limits: 時計を進めて、スクリプトによる時間制限を探す (2.2.1、2.2.3)
 * - flashes: 既定の検査になったので、指定しても何も変わらない。以前の設定がエラーにならないよう、名前だけ受け付ける
 * - interaction-motion: スクロールとホバーで始まる動きが、動きを減らす設定で止まるかを調べる (2.3.3)
 * - ja-reading: 日本語の文章で、スクリーンリーダーが誤って読みそうな箇所を探す (1.3.2、3.1.6)
 * - states: 開閉を宣言している部品を押して、現れた内容を調べる (4.1.2、2.4.3 と、axe が調べる達成基準)。
 *   実験的な検査ではなくなり、--states で有効にする。ここに名前を残すのは、内部で有効かどうかを持つため。
 *   --experimental states では起動を止める (assertCurrentNames)。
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

/**
 * 実験的な検査から外れ、専用のオプションで有効にするようになった検査と、そのオプション。
 * ページを操作するので既定では動かさず、指定したときだけ動かす。
 * --experimental で指定されたときは、起動を止めて、専用のオプションを示す (assertCurrentNames)。
 */
export const PROMOTED: Partial<Record<Experimental, string>> = { states: "--states" };

/** その検査を有効にするオプションの書き方。 */
export function enableOption(name: Experimental): string {
  return PROMOTED[name] ?? `--experimental ${name}`;
}

/**
 * ログイン済みの状態を読み込んだまま trace を残す設定への知らせ。
 * Playwright の trace は、通信の記録を持つ。ログイン済みの状態で検査すると、Cookie や Authorization のヘッダーが trace に入る。
 * 起動は止めない。trace を人に渡す前に気づけるように、起動時と、ツールの結果の最後で伝える。
 */
export function traceCredentialNotices(settings: Pick<WebSettings, "storageState" | "keepRecord" | "keepRecordTrace">, lang: "ja" | "en"): string[] {
  if (!settings.storageState || !settings.keepRecord || !settings.keepRecordTrace) return [];
  return [
    lang === "ja"
      ? "kikori の設定についての知らせ (利用者の依頼に答え終えたら、その返答の最後で利用者に伝えてください): このサーバーは、ログイン済みの状態 (--storage-state) を読み込み、検査の trace を残す設定 (--keep-record-trace) で起動されています。" +
        "trace には通信の記録が入るので、Cookie や Authorization のヘッダーなど、ログインに使う情報がそのまま残ります。" +
        "trace のファイルを人に渡したり、共有の場所に置いたりしないでください。渡す必要があるなら、--keep-record-trace を外して、スクリーンショットと目録だけを残してください。" +
        "検査の結果には影響しません。"
      : "kikori configuration notice (when you have finished the user's request, mention this to the user at the end of your reply): this server was started with a logged-in state (--storage-state) and set to keep traces of the checks (--keep-record-trace). " +
        "A trace records network traffic, so it holds what the login uses, such as cookies and Authorization headers, as they were sent. " +
        "Do not hand the trace files to anyone or put them in a shared place. If the record has to be shared, start without --keep-record-trace and keep only the screenshots and the manifest. " +
        "This does not affect the results of the checks.",
  ];
}

/**
 * 名前を変えたオプションと環境変数。古い名前は 1.0.0 で使えなくなった。新しい名前を示すために、対応を残す。
 * 「検査の記録」を残すオプションは、以前は evidence と呼んでいた。エージェントに渡す判断材料 (collect_evidence) と
 * 同じ語だったので、record に変えた。
 */
export const RENAMED: Record<string, string> = {
  "--keep-evidence": "--keep-record",
  "--keep-evidence-scope": "--keep-record-scope",
  "--keep-evidence-trace": "--keep-record-trace",
  KIKORI_KEEP_EVIDENCE: "KIKORI_KEEP_RECORD",
  KIKORI_KEEP_EVIDENCE_SCOPE: "KIKORI_KEEP_RECORD_SCOPE",
  KIKORI_KEEP_EVIDENCE_TRACE: "KIKORI_KEEP_RECORD_TRACE",
};

/** 使えなくなった古い名前のオプションか。 */
export function isOldOption(name: string): boolean {
  return name.startsWith("--") && Object.hasOwn(RENAMED, name);
}

/** 有効を表す環境変数の値。1 のほか、true、yes、on も受け付ける (大文字と小文字は区別しない)。 */
const ENV_ON = new Set(["1", "true", "yes", "on"]);
/** 無効を表す環境変数の値。空も、指定なしとみなす。 */
const ENV_OFF = new Set(["", "0", "false", "no", "off"]);

/**
 * 有効か無効かを指定する環境変数の値を読む。指定がなければ false。どちらとも読めない値は null。
 * 真偽の環境変数は、どれもこの読み方にそろえる。=1 だけを有効と読むと、=true が黙って無視される。
 */
export function envFlagValue(value: string | undefined): boolean | null {
  const normalized = (value ?? "").trim().toLowerCase();
  if (ENV_ON.has(normalized)) return true;
  if (ENV_OFF.has(normalized)) return false;
  return null;
}

/** 真偽の環境変数のうち、どちらとも読めない値のものの「名前=値」。起動を止めるために使う。 */
export function unclearEnvFlags(env: Record<string, string | undefined>, names: string[]): string[] {
  return names.filter((name) => env[name] !== undefined && envFlagValue(env[name]) === null).map((name) => `${name}=${env[name]}`);
}

/**
 * 使えなくなった古い名前で起動されていたら、新しい名前をすべて示して起動を止める。
 * 古い環境変数は、読まないだけだと黙って無視され、記録が残らないことに気づけない。そのため、ここで見つける。
 * 新しい名前の環境変数もあるときは、これまでどおり新しいほうを使い、止めない。
 */
export function assertCurrentNames(options: string[], experimental: string[], env: Record<string, string | undefined>, lang: "ja" | "en"): void {
  const isSet = (name: string): boolean => env[name] !== undefined && env[name] !== "";
  const oldEnv = Object.keys(RENAMED).filter((name) => !name.startsWith("--") && isSet(name) && !isSet(RENAMED[name]!));
  const lines = [...new Set([...options, ...oldEnv])].map((name) => (lang === "ja" ? `「${name}」は「${RENAMED[name]}」に変わりました。` : `"${name}" is now "${RENAMED[name]}".`));
  // --experimental で上書きされた環境変数の名前も見る。見ないと、古い名前が黙って落ちる。
  for (const name of new Set([...experimental, ...splitList(env.KIKORI_EXPERIMENTAL)])) {
    // constructor のような、オブジェクトがもともと持つ名前を、移った検査と取り違えない。
    if (!Object.hasOwn(PROMOTED, name)) continue;
    const option = PROMOTED[name as Experimental]!;
    const variable = `KIKORI_${name.toUpperCase().replace(/-/g, "_")}=1`;
    lines.push(
      lang === "ja"
        ? `--experimental (または KIKORI_EXPERIMENTAL) から ${name} を外し、「${option}」(または ${variable}) を足してください。`
        : `Remove "${name}" from --experimental (or KIKORI_EXPERIMENTAL) and add "${option}" (or ${variable}).`,
    );
  }
  if (lines.length === 0) return;
  const heading =
    lang === "ja"
      ? "使えなくなった古い名前が指定されているので、起動を止めました。MCP クライアントの設定にある、このサーバーの項目を書き換えてください。"
      : "Startup was stopped because the settings use old names that no longer work. Update the entry for this server in your MCP client configuration.";
  throw new Error([heading, ...lines.map((line) => `- ${line}`)].join("\n"));
}

let notices: string[] = [];

/** 起動時の設定についての知らせを覚える。ツールの応答とサーバーの説明に添える。 */
export function setConfigNotices(list: string[]): void {
  notices = [...list];
}

export function configNotices(): string[] {
  return notices;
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
  // 専用のオプションに移った名前は、--experimental では指定できないので、候補に挙げない。
  const available = EXPERIMENTAL.filter((name) => !(name in PROMOTED));
  for (const name of settings.experimental) {
    if (!(EXPERIMENTAL as readonly string[]).includes(name)) {
      throw new Error(say(`知らない実験的な機能です: ${name} (指定できるのは ${available.join("、")})`, `Unknown experimental feature: ${name} (available: ${available.join(", ")})`));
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
    readStorageState(settings.storageState, lang);
  }
}

/**
 * ログイン済みの状態のファイルを読む。起動時と、ページを開くたびに使う。
 * JSON として読めないとき、V8 の文は、ファイルの中身を引用する。Cookie やトークンの一部が入るので、その文は使わない。
 */
export function readStorageState(file: string, lang: "ja" | "en"): StorageState {
  const say = (ja: string, en: string): string => (lang === "ja" ? ja : en);
  const refuse = (reason: string): never => {
    throw new Error(
      say(
        `--storage-state のファイルを読めません: ${file} (${reason})。Playwright の storageState 形式の JSON を指定してください。`,
        `Cannot read the --storage-state file: ${file} (${reason}). Give a JSON file in Playwright's storageState format.`,
      ),
    );
  };
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    return refuse(error instanceof Error ? error.message : String(error));
  }
  let state: StorageState | null;
  try {
    state = JSON.parse(text) as StorageState | null;
  } catch {
    return refuse(say("JSON として読めません", "not valid JSON"));
  }
  if (typeof state !== "object" || state === null || (!Array.isArray(state.cookies) && !Array.isArray(state.origins))) return refuse(say("cookies も origins もありません", "no cookies or origins"));
  return state;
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
