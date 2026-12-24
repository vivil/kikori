import { statSync } from "node:fs";
import { detectLang, setLang } from "../packages/core/src/i18n.js";
import { assertWebSettings, envFlagValue, hostList, promotedNotices, renamedEnv, renamedNotices, traceCredentialNotices, setWebSettings, splitList, unclearEnvFlags, type Experimental, type WebSettings } from "../packages/core/src/web/settings.js";

export { filterStorageState, isFrameHostAllowed, isHostAllowed, LOOPBACK_HOSTS, type StorageState } from "../packages/core/src/web/settings.js";

/**
 * サーバーの起動時に決める設定。検査対象の範囲は人が決めるもので、
 * ツールの引数からは変えられないようにしている。
 */
export interface Settings extends WebSettings {
  /** 検査結果やエラーの文面に使う言語 */
  lang: "ja" | "en";
  /** file: の URL で開いてよいディレクトリ。null のときは、サーバーを起動したディレクトリ。 */
  fileRoot: string | null;
  /** file: の URL を受け付けるか */
  allowFile: boolean;
  /** ブラウザ本体がないとき、最初の検査の前に自動で取得するか */
  autoInstall: boolean;
}

/** 有効か無効かを指定する環境変数を読む。どちらとも読めない値は、引数を読み終えたところで止める。 */
function envFlag(env: NodeJS.ProcessEnv, name: string): boolean {
  return envFlagValue(env[name]) === true;
}

/** 真偽を指定する環境変数。どれも envFlagValue の読み方で読む。 */
const FLAG_ENV = ["KIKORI_NO_FILE", "KIKORI_NO_AUTO_INSTALL", "KIKORI_STATES", "KIKORI_KEEP_RECORD_TRACE", "KIKORI_KEEP_EVIDENCE_TRACE"];

function fromEnvironment(env: NodeJS.ProcessEnv, renamed: string[] = []): Settings {
  const hosts = splitList(env.KIKORI_ALLOWED_HOSTS);
  return {
    lang: detectLang(env),
    allowedHosts: hostList(hosts),
    allowedFrameHosts: splitList(env.KIKORI_ALLOWED_FRAME_HOSTS),
    // 空の値は、指定なしとみなす。空のパスは、どのディレクトリも指さない。
    fileRoot: env.KIKORI_FILE_ROOT || null,
    allowFile: !envFlag(env, "KIKORI_NO_FILE"),
    autoInstall: !envFlag(env, "KIKORI_NO_AUTO_INSTALL"),
    storageState: env.KIKORI_STORAGE_STATE || null,
    keepRecord: renamedEnv(env, "KIKORI_KEEP_RECORD", renamed) || null,
    // 値の確かめは、引数を読み終えたところで行う。
    keepRecordScope: (renamedEnv(env, "KIKORI_KEEP_RECORD_SCOPE", renamed) || "review") as "review" | "all",
    keepRecordTrace: envFlagValue(renamedEnv(env, "KIKORI_KEEP_RECORD_TRACE", renamed)) === true,
    // 名前の確かめは、起動時の設定をまとめて確かめるところで行う。
    experimental: splitList(env.KIKORI_EXPERIMENTAL) as Experimental[],
  };
}

let current: Settings = fromEnvironment(process.env);
setWebSettings(current);

export function getSettings(): Settings {
  return current;
}

export function configure(settings: Settings): void {
  current = settings;
  setWebSettings(settings);
  // 文面の言語は核が持つ。設定を変えたら、そちらにも伝える。
  setLang(settings.lang);
}

const USAGE_JA = `使い方: kikori [オプション]
        kikori install [--with-deps]   検査に使うブラウザを、前もって入れる。
                                       --with-deps は、Linux で必要なライブラリも入れる。

  --lang <ja|en>          検査結果やエラーの文面に使う言語。
                          指定しないときは、環境の言語設定が日本語なら ja、それ以外は en。
  --allow-host <ホスト>   開いてよいホスト。複数回の指定と、カンマ区切りができる。
                          指定しないときは、localhost、*.localhost、127.0.0.1、[::1] だけを開く。
                          * を指定すると、すべてのホストを開く。
                          例: localhost:3000  example.com  *.example.com
  --allow-frame-host <ホスト>
                          ページの中の iframe が読み込んでよいホスト。書き方は --allow-host と同じ。
                          self は検査しているページと同じホスト、* はすべてのホストを表す。
                          指定しないときは、iframe の読み込みをすべて止める。
  --file-root <パス>      file: の URL で開いてよいディレクトリ。
                          既定では、サーバーを起動したディレクトリ。
  --no-file               file: の URL を受け付けない。
  --storage-state <パス>  ログイン済みの状態を保存したファイル (Playwright の storageState 形式)。
                          指定すると、その Cookie とローカルストレージを持った状態でページを開く。
  --keep-record <フォルダ>
                          検査の記録を、このフォルダに残す。検査したページごとにフォルダを作り、
                          検査の途中の画面と目録 (manifest.json) を置く。
                          画面には、ページに表示された内容がそのまま写る。どこにも送らない。
  --keep-record-scope <review|all>
                          記録を残す範囲。review は不適合か要確認の達成基準があるページだけ、all はすべてのページ。
                          既定は review。
  --keep-record-trace   ページを操作する検査 (キーボード、ホバー、開閉など) の Playwright の trace も残す。
                          trace には、入力した値と通信の内容も入る。
  --no-auto-install       ブラウザがないとき、自動では取得しない。
                          指定しないときは、最初の検査の前にダウンロードする (ディスク上で約 300 MB)。
  --states                開閉を宣言している部品を押して、現れた内容を調べる (4.1.2、2.4.3 など)。
                          ページを操作するので、指定したときだけ動く。
  --experimental <名前>   まだ既定では動かない、実験的な検査を有効にする。複数回の指定と、カンマ区切りができる。
                          media: 動画と音声の字幕、音声解説、代替の判断材料 (1.2.1、1.2.2、1.2.3、1.2.4、1.2.5、1.2.8、1.2.9、1.4.2)
                          form-errors: フォームを誤った内容で送信して、エラーの示し方を調べる (3.3.1、3.3.3、3.3.4、3.3.6、4.1.3)
                          time-limits: 時計を進めて、スクリプトによる時間制限を探す (2.2.1、2.2.3)
                          interaction-motion: スクロールとホバーで始まる動きが、動きを減らす設定で止まるかを調べる (2.3.3)
                          ja-reading: 日本語の文章で、読み上げで誤って読まれそうな箇所を探す (1.3.2、3.1.6)
                          site-scope: 検査する URL の候補を集め、決まった URL だけを検査して、URL ごとの結果を返す
                          extra-reviews: 既定の検査が見ていない形を調べて、要確認として返す (4.1.2、2.1.1、1.3.1、2.2.2、2.1.4)
  --help                  この説明を表示する。

環境変数 KIKORI_LANG、KIKORI_ALLOWED_HOSTS、KIKORI_ALLOWED_FRAME_HOSTS、KIKORI_FILE_ROOT、
KIKORI_STORAGE_STATE、KIKORI_KEEP_RECORD、KIKORI_KEEP_RECORD_SCOPE、KIKORI_KEEP_RECORD_TRACE=1、KIKORI_EXPERIMENTAL、KIKORI_STATES=1、KIKORI_NO_FILE=1、KIKORI_NO_AUTO_INSTALL=1 でも指定できる。オプションと環境変数の両方があるときは、オプションを使う。`;

const USAGE_EN = `Usage: kikori [options]
       kikori install [--with-deps]   Install the browser used for the checks ahead of time.
                                      --with-deps also installs the libraries needed on Linux.

  --lang <ja|en>          Language for results and errors.
                          Defaults to ja when the system locale is Japanese, otherwise en.
  --allow-host <host>     Host that may be opened. Repeatable, or comma-separated.
                          When omitted, only localhost, *.localhost, 127.0.0.1 and [::1] may be opened.
                          "*" allows every host.
                          Examples: localhost:3000  example.com  *.example.com
  --allow-frame-host <host>
                          Host that iframes in the page may load. Same syntax as --allow-host.
                          "self" means the host of the audited page, "*" means any host.
                          When omitted, every iframe load is blocked.
  --file-root <path>      Directory that file: URLs may be opened from.
                          Defaults to the directory the server was started in.
  --no-file               Refuse file: URLs.
  --storage-state <path>  File holding a logged-in state (Playwright storageState format).
                          Pages are opened with its cookies and local storage.
  --keep-record <directory>
                          Keep a record of the checks in this directory. Each page checked gets a folder
                          with the screens the checks looked at and a manifest (manifest.json).
                          The screens show the page as it was displayed. Nothing is sent anywhere.
  --keep-record-scope <review|all>
                          Which pages to keep: review keeps pages with a failed or to-review criterion, all keeps every page.
                          The default is review.
  --keep-record-trace   Also keep a Playwright trace of the checks that operate the page (keyboard, hover, opening controls).
                          A trace also holds typed values and network traffic.
  --no-auto-install       Do not download the browser automatically when it is missing.
                          By default it is downloaded before the first check (about 300 MB on disk).
  --states                Press controls that declare they open something and check what appears (4.1.2, 2.4.3 and others).
                          It operates the page, so it runs only when this is given.
  --experimental <name>   Turn on an experimental check that does not run by default yet. Repeatable, or comma-separated.
                          media: evidence for captions, audio description and alternatives (1.2.1, 1.2.2, 1.2.3, 1.2.4, 1.2.5, 1.2.8, 1.2.9, 1.4.2)
                          form-errors: submit forms with wrong input and record how errors are shown (3.3.1, 3.3.3, 3.3.4, 3.3.6, 4.1.3)
                          time-limits: advance the clock and look for script-driven time limits (2.2.1, 2.2.3)
                          interaction-motion: check that motion started by scrolling and hovering stops under the reduced motion preference (2.3.3)
                          ja-reading: find Japanese text that a screen reader is likely to misread (1.3.2, 3.1.6)
                          site-scope: collect candidate URLs, audit only the ones decided on, and report per URL
                          extra-reviews: look at patterns the default checks leave out and flag them for review (4.1.2, 2.1.1, 1.3.1, 2.2.2, 2.1.4)
  --help                  Show this help.

The same settings can be given with the environment variables KIKORI_LANG, KIKORI_ALLOWED_HOSTS,
KIKORI_ALLOWED_FRAME_HOSTS, KIKORI_FILE_ROOT, KIKORI_STORAGE_STATE, KIKORI_KEEP_RECORD, KIKORI_KEEP_RECORD_SCOPE, KIKORI_KEEP_RECORD_TRACE=1, KIKORI_EXPERIMENTAL, KIKORI_STATES=1, KIKORI_NO_FILE=1 and
KIKORI_NO_AUTO_INSTALL=1.
Options take precedence.`;

export function usage(language: "ja" | "en"): string {
  return language === "ja" ? USAGE_JA : USAGE_EN;
}

function say(language: "ja" | "en", ja: string, en: string): string {
  return language === "ja" ? ja : en;
}

/** 起動時の引数を読む。環境変数の設定を、引数で上書きする。 */
export function parseArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): { settings: Settings; help: boolean; warnings: string[] } {
  // 古い名前で指定されたオプションと環境変数。起動は続け、知らせを返す。
  const renamed: string[] = [];
  const settings = fromEnvironment(env, renamed);
  const hosts: string[] = [];
  const frameHosts: string[] = [];
  const experimental: Experimental[] = [];
  let states = envFlag(env, "KIKORI_STATES");
  let help = false;
  /** 記録の範囲を指定したオプションの名前。誤った値を知らせるときに、値をくれた側を名指すため。 */
  let scopeFrom: string | null = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const [name, inline] = arg.includes("=") ? (arg.split(/=(.*)/s, 2) as [string, string]) : [arg, undefined];
    // 次の引数が -- で始まるとき、または -h のときは、値ではなく次のオプションとみなす。--allow-host --no-file の --no-file を、ホストとして取り込まないため。
    // 値が -- で始まるときは、--allow-host=値 のように = で続けて書く。
    const value = (): string => {
      const next = inline ?? (argv[i + 1]?.startsWith("--") || argv[i + 1] === "-h" ? undefined : argv[++i]);
      if (next === undefined || next === "") throw new Error(say(settings.lang, `${name} には値が必要です。`, `${name} requires a value.`));
      return next;
    };
    // 値を取らないオプションに =値 が付いていたら止める。--no-file=false のように、意図と逆の設定になるのを防ぐ。
    const flag = (): void => {
      if (inline !== undefined) throw new Error(say(settings.lang, `${name} には値を指定できません: ${arg}`, `${name} does not take a value: ${arg}`));
    };
    switch (name) {
      case "--lang": {
        const chosen = value().toLowerCase();
        if (chosen !== "ja" && chosen !== "en") throw new Error(say(settings.lang, `--lang には ja か en を指定してください。`, `--lang must be ja or en.`));
        settings.lang = chosen;
        break;
      }
      case "--allow-host":
        hosts.push(...splitList(value()));
        break;
      case "--allow-frame-host":
        frameHosts.push(...splitList(value()));
        break;
      case "--file-root":
        settings.fileRoot = value();
        break;
      case "--no-file":
        flag();
        settings.allowFile = false;
        break;
      case "--no-auto-install":
        flag();
        settings.autoInstall = false;
        break;
      case "--states":
        flag();
        states = true;
        break;
      case "--experimental":
        experimental.push(...(splitList(value()) as Experimental[]));
        break;
      case "--storage-state":
        settings.storageState = value();
        break;
      case "--keep-evidence":
        renamed.push(name);
      // fallthrough
      case "--keep-record":
        settings.keepRecord = value();
        break;
      case "--keep-evidence-scope":
        renamed.push(name);
      // fallthrough
      case "--keep-record-scope":
        settings.keepRecordScope = value() as "review" | "all";
        scopeFrom = name;
        break;
      case "--keep-evidence-trace":
        renamed.push(name);
      // fallthrough
      case "--keep-record-trace":
        flag();
        settings.keepRecordTrace = true;
        break;
      case "--help":
      case "-h":
        flag();
        help = true;
        break;
      default:
        throw new Error(say(settings.lang, `知らないオプションです: ${arg}`, `Unknown option: ${arg}`));
    }
  }
  // 真偽の環境変数が、どちらとも読めない値のときは、黙って既定のまま動かずに起動を止める。
  const unclear = unclearEnvFlags(env, FLAG_ENV);
  if (unclear.length > 0)
    throw new Error(say(settings.lang, `次の環境変数には 1 か 0 (true か false、yes か no、on か off) を指定してください: ${unclear.join("、")}`, `These environment variables take 1 or 0 (true or false, yes or no, on or off): ${unclear.join(", ")}`));
  if (hosts.length > 0) settings.allowedHosts = hostList(hosts);
  if (frameHosts.length > 0) settings.allowedFrameHosts = frameHosts;
  if (experimental.length > 0) settings.experimental = [...new Set(experimental)];
  // states は --states に移った。--experimental states は次のメジャーバージョンまで受け付け、知らせを返す。
  // ログイン済みの状態で trace を残す設定には、trace にログインの情報が入ることを知らせる。起動は続ける。
  const warnings = [...promotedNotices(settings.experimental, settings.lang), ...renamedNotices(renamed, settings.lang), ...traceCredentialNotices(settings, settings.lang)];
  if (states && !settings.experimental.includes("states")) settings.experimental = [...settings.experimental, "states"];
  if (settings.keepRecordScope !== "review" && settings.keepRecordScope !== "all") {
    const source = scopeFrom ?? (env.KIKORI_KEEP_RECORD_SCOPE ? "KIKORI_KEEP_RECORD_SCOPE" : "KIKORI_KEEP_EVIDENCE_SCOPE");
    throw new Error(say(settings.lang, `${source} には review か all を指定してください: ${String(settings.keepRecordScope)}`, `${source} takes review or all: ${String(settings.keepRecordScope)}`));
  }
  assertWebSettings(settings, settings.lang);
  return { settings, help, warnings };
}

/**
 * file: の URL で開いてよいディレクトリが、実在するディレクトリかを、起動の時点で確かめる。
 * 確かめないと、指定の誤りは、最初に file: の URL を検査するまで分からない。
 * file: の URL を受け付けない設定 (--no-file) では、使わないので確かめない。
 */
export function assertFileRoot(settings: Settings): void {
  if (!settings.allowFile || settings.fileRoot === null) return;
  let directory = false;
  try {
    directory = statSync(settings.fileRoot).isDirectory();
  } catch {
    directory = false;
  }
  if (!directory)
    throw new Error(
      say(
        settings.lang,
        `--file-root (KIKORI_FILE_ROOT) に指定したパスは、存在しないか、ディレクトリではありません: ${settings.fileRoot}`,
        `The directory given to --file-root (KIKORI_FILE_ROOT) does not exist or is not a directory: ${settings.fileRoot}`,
      ),
    );
}
