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
 *   実験的な検査ではなくなり、--states で有効にする。ここに名前を残すのは、内部で有効かどうかを持つためと、
 *   --experimental states を次のメジャーバージョンまで受け付けるため。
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
 * --experimental でも受け付けるが、次のメジャーバージョン (1.0.0) で受け付けなくなる。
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
 * --experimental で指定された名前のうち、専用のオプションに移ったものについての知らせ。
 * ほかの起動時の文面と同じく、--lang の言語で書く。
 * 標準エラーは MCP クライアントの AI からは見えないことが多いので、同じ文をツールの応答にも添える。
 * AI が利用者に設定の変え方を伝えられるよう、何をどう書き換えるかまで書く。
 * 作業の途中で割り込まないよう、利用者の依頼に答え終えたところで伝えるよう頼む。
 */
export function promotedNotices(names: string[], lang: "ja" | "en"): string[] {
  return names
    .filter((name) => name in PROMOTED)
    .map((name) => {
      const option = PROMOTED[name as Experimental]!;
      const env = `KIKORI_${name.toUpperCase().replace(/-/g, "_")}=1`;
      return lang === "ja"
        ? `kikori の設定についての知らせ (利用者の依頼に答え終えたら、その返答の最後で利用者に伝えてください): このサーバーは「--experimental ${name}」(または ${name} を含む KIKORI_EXPERIMENTAL) で起動されています。` +
            `${name} は実験的な検査ではなくなり、「${option}」(または ${env}) で有効にするようになりました。` +
            `「--experimental ${name}」はまだ動きますが、kikori 1.0.0 で使えなくなります。` +
            `MCP クライアントの設定にある kikori の項目で、--experimental (または KIKORI_EXPERIMENTAL) から ${name} を外し、「${option}」(または ${env}) を足すよう伝えてください。` +
            `この検査の結果には影響しません。`
        : `kikori configuration notice (when you have finished the user's request, mention this to the user at the end of your reply): this server was started with "--experimental ${name}" (or KIKORI_EXPERIMENTAL containing "${name}"). ` +
            `"${name}" is no longer experimental and is now turned on with "${option}" (or ${env}). ` +
            `"--experimental ${name}" still works for now, but it will stop working in kikori 1.0.0. ` +
            `Tell the user to update the kikori server entry in their MCP client configuration: remove "${name}" from --experimental (or KIKORI_EXPERIMENTAL) and add "${option}" (or ${env}). ` +
            `The results of this audit are not affected.`;
    });
}

/**
 * 名前を変えたオプションと環境変数。古い名前は次のメジャーバージョン (1.0.0) まで受け付け、知らせを返す。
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

/** 環境変数を読む。新しい名前がなければ、古い名前の値を使い、使ったことを used に書く。 */
export function renamedEnv(env: Record<string, string | undefined>, name: string, used: string[]): string | undefined {
  if (env[name] !== undefined && env[name] !== "") return env[name];
  const old = Object.keys(RENAMED).find((key) => RENAMED[key] === name);
  if (old && env[old] !== undefined && env[old] !== "") {
    used.push(old);
    return env[old];
  }
  return undefined;
}

/**
 * 古い名前のオプションや環境変数で起動されたときの知らせ。1 つにまとめて返す。
 * 書き方は、専用のオプションに移った検査の知らせ (promotedNotices) にそろえる。
 */
export function renamedNotices(used: string[], lang: "ja" | "en"): string[] {
  const names = [...new Set(used)].filter((name) => name in RENAMED);
  if (names.length === 0) return [];
  const pairs = names.map((name) => (lang === "ja" ? `「${name}」は「${RENAMED[name]}」` : `"${name}" is now "${RENAMED[name]}"`));
  return [
    lang === "ja"
      ? `kikori の設定についての知らせ (利用者の依頼に答え終えたら、その返答の最後で利用者に伝えてください): このサーバーは、名前が変わったオプションまたは環境変数で起動されています。` +
        `${pairs.join("、")} に変わりました。` +
        `古い名前はまだ動きますが、kikori 1.0.0 で使えなくなります。` +
        `MCP クライアントの設定にある kikori の項目で、新しい名前に書き換えるよう伝えてください。` +
        `結果では、保存先を入れる項目の名前も evidence から record に変わっています。` +
        `検査の結果には影響しません。`
      : `kikori configuration notice (when you have finished the user's request, mention this to the user at the end of your reply): this server was started with an option or environment variable that has been renamed. ` +
        `${pairs.join(", ")}. ` +
        `The old names still work for now, but they will stop working in kikori 1.0.0. ` +
        `Tell the user to update the kikori server entry in their MCP client configuration to the new names. ` +
        `In the results, the field that names where the record was saved has changed from evidence to record as well. ` +
        `The results of the checks are not affected.`,
  ];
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
