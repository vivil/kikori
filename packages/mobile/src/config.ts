import { detectLang, setLang, type Lang } from "../../core/src/i18n.js";
import { assertWebSettings, envFlagValue, hostList, promotedNotices, renamedEnv, renamedNotices, traceCredentialNotices, setWebSettings, splitList, unclearEnvFlags, type Experimental, type WebSettings } from "../../core/src/web/settings.js";
import { assertPackageName, assertSerial } from "./device/android.js";

/**
 * サーバーの起動時に決める設定。どの端末のどのブラウザで、どのホストを検査するかは人が決めるもので、
 * ツールの引数からは変えられない。
 */
export interface Settings extends WebSettings {
  lang: Lang;
  /** 検査に使うブラウザのパッケージ名。端末のブラウザには利用者のタブと Cookie があるので、必ず人が選ぶ。 */
  browser: string | null;
  /** adb に渡す端末のシリアル番号。null のときは、つながっている 1 台を使う。 */
  serial: string | null;
}

function fromEnvironment(env: NodeJS.ProcessEnv, renamed: string[] = []): Settings {
  return {
    lang: detectLang(env),
    allowedHosts: hostList(splitList(env.KIKORI_ALLOWED_HOSTS)),
    allowedFrameHosts: splitList(env.KIKORI_ALLOWED_FRAME_HOSTS),
    storageState: env.KIKORI_STORAGE_STATE || null,
    keepRecord: renamedEnv(env, "KIKORI_KEEP_RECORD", renamed) || null,
    // 値の確かめは、引数を読み終えたところで行う。
    keepRecordScope: (renamedEnv(env, "KIKORI_KEEP_RECORD_SCOPE", renamed) || "review") as "review" | "all",
    keepRecordTrace: envFlagValue(renamedEnv(env, "KIKORI_KEEP_RECORD_TRACE", renamed)) === true,
    experimental: splitList(env.KIKORI_EXPERIMENTAL) as Experimental[],
    browser: env.KIKORI_ANDROID_BROWSER || null,
    serial: env.KIKORI_ANDROID_SERIAL || null,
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
  setLang(settings.lang);
}

const USAGE_JA = `使い方: kikori-mobile --browser <パッケージ名> [オプション]

  --browser <パッケージ名>
                          検査に使う、Android の端末のブラウザ。Chromium 系のブラウザをパッケージ名で指定する。
                          例: com.android.chrome  com.chrome.beta  com.brave.browser
  --serial <番号>         端末のシリアル番号 (adb devices で確かめる)。
                          指定しないときは、つながっている 1 台を使う。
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
  --storage-state <パス>  ログイン済みの状態を保存したファイル (Playwright の storageState 形式)。
  --keep-record <フォルダ>
                          検査の記録を、このフォルダに残す。検査したページごとにフォルダを作り、
                          検査の途中の画面と目録 (manifest.json) を置く。
                          画面には、ページに表示された内容がそのまま写る。どこにも送らない。
  --keep-record-scope <review|all>
                          記録を残す範囲。review は不適合か要確認の達成基準があるページだけ、all はすべてのページ。
                          既定は review。
  --keep-record-trace   ページを操作する検査 (キーボード、ホバー、開閉など) の Playwright の trace も残す。
                          trace には、入力した値と通信の内容も入る。
  --states                開閉を宣言している部品を押して、現れた内容を調べる (4.1.2、2.4.3 など)。
                          ページを操作するので、指定したときだけ動く。
  --experimental <名前>   まだ既定では動かない、実験的な検査を有効にする。複数回の指定と、カンマ区切りができる。
                          media: 動画と音声の字幕、音声解説、代替の判断材料 (1.2.1、1.2.2、1.2.3、1.2.4、1.2.5、1.2.8、1.2.9、1.4.2)
                          form-errors: フォームを誤った内容で送信して、エラーの示し方を調べる (3.3.1、3.3.3、3.3.4、3.3.6、4.1.3)
                          time-limits: 時計を進めて、スクリプトによる時間制限を探す (2.2.1、2.2.3)
                          interaction-motion: スクロールとホバーで始まる動きが、動きを減らす設定で止まるかを調べる (2.3.3)
                          ja-reading: 日本語の文章で、読み上げで誤って読まれそうな箇所を探す (1.3.2、3.1.6)
                          site-scope: 検査する URL の候補を集め、決まった URL だけを検査して、URL ごとの結果を返す (端末では使えない)
                          extra-reviews: 既定の検査が見ていない形を調べて、要確認として返す (4.1.2、2.1.1、1.3.1、2.2.2、2.1.4)
  --help                  この説明を表示する。

環境変数 KIKORI_ANDROID_BROWSER、KIKORI_ANDROID_SERIAL、KIKORI_LANG、KIKORI_ALLOWED_HOSTS、
KIKORI_ALLOWED_FRAME_HOSTS、KIKORI_STORAGE_STATE、KIKORI_KEEP_RECORD、KIKORI_KEEP_RECORD_SCOPE、KIKORI_KEEP_RECORD_TRACE=1、KIKORI_EXPERIMENTAL、KIKORI_STATES=1 でも指定できる。オプションと環境変数の両方があるときは、オプションを使う。
Android SDK の Platform-Tools に含まれる adb が必要。`;

const USAGE_EN = `Usage: kikori-mobile --browser <package> [options]

  --browser <package>     Browser on the Android device to run the checks in.
                          Give the package name of a Chromium-based browser.
                          Examples: com.android.chrome  com.chrome.beta  com.brave.browser
  --serial <id>           Serial of the device (see adb devices).
                          When omitted, the only connected device is used.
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
  --storage-state <path>  File holding a logged-in state (Playwright storageState format).
  --keep-record <directory>
                          Keep a record of the checks in this directory. Each page checked gets a folder
                          with the screens the checks looked at and a manifest (manifest.json).
                          The screens show the page as it was displayed. Nothing is sent anywhere.
  --keep-record-scope <review|all>
                          Which pages to keep: review keeps pages with a failed or to-review criterion, all keeps every page.
                          The default is review.
  --keep-record-trace   Also keep a Playwright trace of the checks that operate the page (keyboard, hover, opening controls).
                          A trace also holds typed values and network traffic.
  --states                Press controls that declare they open something and check what appears (4.1.2, 2.4.3 and others).
                          It operates the page, so it runs only when this is given.
  --experimental <name>   Turn on an experimental check that does not run by default yet. Repeatable, or comma-separated.
                          media: evidence for captions, audio description and alternatives (1.2.1, 1.2.2, 1.2.3, 1.2.4, 1.2.5, 1.2.8, 1.2.9, 1.4.2)
                          form-errors: submit forms with wrong input and record how errors are shown (3.3.1, 3.3.3, 3.3.4, 3.3.6, 4.1.3)
                          time-limits: advance the clock and look for script-driven time limits (2.2.1, 2.2.3)
                          interaction-motion: check that motion started by scrolling and hovering stops under the reduced motion preference (2.3.3)
                          ja-reading: find Japanese text that a screen reader is likely to misread (1.3.2, 3.1.6)
                          site-scope: collect candidate URLs, audit only the ones decided on, and report per URL (not available on a device)
                          extra-reviews: look at patterns the default checks leave out and flag them for review (4.1.2, 2.1.1, 1.3.1, 2.2.2, 2.1.4)
  --help                  Show this help.

The same settings can be given with the environment variables KIKORI_ANDROID_BROWSER,
KIKORI_ANDROID_SERIAL, KIKORI_LANG, KIKORI_ALLOWED_HOSTS, KIKORI_ALLOWED_FRAME_HOSTS,
KIKORI_STORAGE_STATE, KIKORI_KEEP_RECORD, KIKORI_KEEP_RECORD_SCOPE, KIKORI_KEEP_RECORD_TRACE=1, KIKORI_EXPERIMENTAL and KIKORI_STATES=1. Options take precedence.
adb from the Android SDK Platform-Tools is required.`;

export function usage(language: Lang): string {
  return language === "ja" ? USAGE_JA : USAGE_EN;
}

/** 起動時の引数を読む。環境変数の設定を、引数で上書きする。 */
export function parseArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): { settings: Settings; help: boolean; warnings: string[] } {
  // 古い名前で指定されたオプションと環境変数。起動は続け、知らせを返す。
  const renamed: string[] = [];
  const settings = fromEnvironment(env, renamed);
  const say = (ja: string, en: string): string => (settings.lang === "ja" ? ja : en);
  const hosts: string[] = [];
  const frameHosts: string[] = [];
  const experimental: Experimental[] = [];
  let states = envFlagValue(env.KIKORI_STATES) === true;
  let help = false;
  /** 記録の範囲を指定したオプションの名前。誤った値を知らせるときに、値をくれた側を名指すため。 */
  let scopeFrom: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const [name, inline] = arg.includes("=") ? (arg.split(/=(.*)/s, 2) as [string, string]) : [arg, undefined];
    // 次の引数が -- で始まるとき、または -h のときは、値ではなく次のオプションとみなす (デスクトップの kikori と同じ)。
    // --allow-host --states の --states を、ホストとして取り込まないため。値が -- で始まるときは、--allow-host=値 のように = で続けて書く。
    const value = (): string => {
      const next = inline ?? (argv[i + 1]?.startsWith("--") || argv[i + 1] === "-h" ? undefined : argv[++i]);
      if (next === undefined || next === "") throw new Error(say(`${name} には値が必要です。`, `${name} requires a value.`));
      return next;
    };
    // 値を取らないオプションに =値 が付いていたら止める。--states=false のように、意図と逆の設定になるのを防ぐ。
    const flag = (): void => {
      if (inline !== undefined) throw new Error(say(`${name} には値を指定できません: ${arg}`, `${name} does not take a value: ${arg}`));
    };
    switch (name) {
      case "--lang": {
        const chosen = value().toLowerCase();
        if (chosen !== "ja" && chosen !== "en") throw new Error(say("--lang には ja か en を指定してください。", "--lang must be ja or en."));
        settings.lang = chosen;
        break;
      }
      case "--browser":
        settings.browser = value();
        break;
      case "--serial":
        settings.serial = value();
        break;
      case "--allow-host":
        hosts.push(...splitList(value()));
        break;
      case "--allow-frame-host":
        frameHosts.push(...splitList(value()));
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
        throw new Error(say(`知らないオプションです: ${arg}`, `Unknown option: ${arg}`));
    }
  }
  // 真偽の環境変数が、どちらとも読めない値のときは、黙って既定のまま動かずに起動を止める (デスクトップの kikori と同じ読み方)。
  // 引数を読み終えてから確かめるので、--lang の言語で知らせる。
  const unclear = unclearEnvFlags(env, ["KIKORI_STATES", "KIKORI_KEEP_RECORD_TRACE", "KIKORI_KEEP_EVIDENCE_TRACE"]);
  if (unclear.length > 0)
    throw new Error(say(`次の環境変数には 1 か 0 (true か false、yes か no、on か off) を指定してください: ${unclear.join("、")}`, `These environment variables take 1 or 0 (true or false, yes or no, on or off): ${unclear.join(", ")}`));
  if (hosts.length > 0) settings.allowedHosts = hostList(hosts);
  if (frameHosts.length > 0) settings.allowedFrameHosts = frameHosts;
  if (experimental.length > 0) settings.experimental = [...new Set(experimental)];
  // states は --states に移った。--experimental states は次のメジャーバージョンまで受け付け、知らせを返す。
  // ログイン済みの状態で trace を残す設定には、trace にログインの情報が入ることを知らせる。起動は続ける。
  const warnings = [...promotedNotices(settings.experimental, settings.lang), ...renamedNotices(renamed, settings.lang), ...traceCredentialNotices(settings, settings.lang)];
  if (states && !settings.experimental.includes("states")) settings.experimental = [...settings.experimental, "states"];
  // adb の引数になる値なので、起動時に書式を確かめる。
  if (settings.browser !== null) assertPackageName(settings.browser);
  if (settings.serial !== null) assertSerial(settings.serial);
  if (settings.keepRecordScope !== "review" && settings.keepRecordScope !== "all") {
    const source = scopeFrom ?? (env.KIKORI_KEEP_RECORD_SCOPE ? "KIKORI_KEEP_RECORD_SCOPE" : "KIKORI_KEEP_EVIDENCE_SCOPE");
    throw new Error(say(`${source} には review か all を指定してください: ${String(settings.keepRecordScope)}`, `${source} takes review or all: ${String(settings.keepRecordScope)}`));
  }
  assertWebSettings(settings, settings.lang);
  if (!help && settings.browser === null) {
    throw new Error(say("検査に使うブラウザを --browser で指定してください (例: --browser com.android.chrome)。", "Choose the browser to run the checks in with --browser (for example --browser com.android.chrome)."));
  }
  return { settings, help, warnings };
}
