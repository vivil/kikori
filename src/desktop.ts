import { tr } from "../packages/core/src/i18n.js";
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { getSettings } from "./config.js";
import { launchWithInstall, MissingBrowserError } from "./install.js";
import { setPlatform, type OpenedBrowser, type Platform } from "../packages/core/src/web/page.js";

const HTML_EXTENSIONS = new Set([".html", ".htm", ".xhtml"]);

/**
 * file: の URL で開いてよいディレクトリ。既定では、サーバーを起動したディレクトリ。
 * 起動したあとでディレクトリが消されたときは、生の ENOENT ではなく、何が見つからないのかを伝える。
 */
function fileRoot(): string {
  const configured = getSettings().fileRoot ?? process.cwd();
  try {
    return realpathSync(configured);
  } catch {
    throw new Error(
      tr(
        `file: の URL で開いてよいディレクトリ (${configured}) が見つかりません。消されたか、移されたのかもしれません。--file-root で、あるディレクトリを指定してください。`,
        `The directory that file: URLs may be opened from (${configured}) was not found. It may have been removed or moved. Specify an existing directory with --file-root.`,
      ),
    );
  }
}

/**
 * パスが、許可したディレクトリ root の外を指すか。resolveFile と fileResourceAllowed で、同じ確かめ方をする。
 * 名前が .. で始まるファイル (..notes.html) は範囲の中にある。外を指すのは、.. そのものか、../ で始まるときだけ。
 * ネットワーク上の共有フォルダ (\\server\share、//server/share) を指すパスは、範囲によらず外とする。開こうとするだけで、
 * 認証情報が外へ送られることがあるため。
 */
function outsideRoot(root: string, candidate: string): boolean {
  if (candidate.startsWith("\\\\") || candidate.startsWith("//")) return true;
  const relative = path.relative(root, candidate);
  return relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
}

/**
 * 検査結果には画面の画像や文章が含まれる。file: の URL を無制限に受け付けると、
 * 呼び出し側のモデルがだまされたときに、鍵や設定ファイルの中身を読み出す経路になる。
 * そのため、許可したディレクトリの中にある HTML ファイルだけを開く。
 */
function resolveFile(url: URL): URL {
  if (!getSettings().allowFile) {
    throw new Error(tr("このサーバーは、file: の URL を受け付けない設定で起動されています。", "This server was started with file: URLs disabled."));
  }
  // ホスト名つきの file: URL は、Windows ではネットワーク上の共有フォルダを指す。開こうとするだけで
  // 認証情報が外へ送られることがあるので、ファイルに触れる前に断る。
  if (url.hostname !== "" && url.hostname !== "localhost") {
    throw new Error(tr("ホスト名つきの file: URL は開けません。", "file: URLs with a host name cannot be opened."));
  }
  const root = fileRoot();
  const outside = (candidate: string): boolean => outsideRoot(root, candidate);
  const outsideError = (): Error =>
    new Error(
      tr(
        `file: の URL は ${root} の中だけを開けます。別の場所を検査するには、起動時のオプション --file-root で指定してください。`,
        `file: URLs may only be opened inside ${root}. To audit another location, start the server with --file-root.`,
      ),
    );
  // まず文字列の上で範囲を確かめ、範囲の外のパスにはファイルシステムの問い合わせをしない。
  const lexical = path.resolve(fileURLToPath(url));
  if (outside(lexical)) throw outsideError();
  let real: string;
  try {
    real = realpathSync(lexical);
  } catch {
    throw new Error(tr(`ファイルが見つかりません: ${url.pathname}`, `File not found: ${url.pathname}`));
  }
  // リンクをたどった先も、範囲の中にあることを確かめる。
  if (outside(real)) throw outsideError();
  if (!HTML_EXTENSIONS.has(path.extname(real).toLowerCase())) {
    throw new Error(tr("file: の URL で開けるのは、拡張子が .html、.htm、.xhtml のファイルだけです。", "Only .html, .htm and .xhtml files may be opened through file: URLs."));
  }
  // 確かめたあとでリンク先を差し替えられないよう、解決済みの実体のパスを開く。
  const resolved = pathToFileURL(real);
  resolved.search = url.search;
  resolved.hash = url.hash;
  return resolved;
}

/** file: の URL が、許可したディレクトリの中の実在するファイルを指しているか。拡張子は問わない。 */
function fileResourceAllowed(url: URL): boolean {
  if (!getSettings().allowFile || (url.hostname !== "" && url.hostname !== "localhost")) return false;
  try {
    const root = fileRoot();
    const lexical = path.resolve(fileURLToPath(url));
    // 範囲の外のパスには、ファイルシステムの問い合わせをしない (resolveFile と同じ順)。
    if (outsideRoot(root, lexical)) return false;
    return !outsideRoot(root, realpathSync(lexical));
  } catch {
    return false;
  }
}

/**
 * 検査用のブラウザの起動時の指定。
 * WebRTC の UDP は、Playwright の route を通らず、開いてよいホストの制限をすり抜ける。プロキシを通らない UDP を使わせない設定にする。
 * kikori はプロキシを使わないので、WebRTC は UDP を送れない。
 * 通常の読み込みでは、HTTP/3 (QUIC) も使わせない。ただし、この指定では WebTransport の QUIC は止まらない。
 * ページの WebTransport は取り除けるが、worker の最初のスクリプトより先には手を入れられない。
 */
export const LAUNCH_ARGS = ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--disable-quic"];

/** このコンピューターで、検査用のブラウザを起動する。 */
async function open({ viewport }: { viewport: { width: number; height: number } }): Promise<OpenedBrowser> {
  let browser;
  try {
    // ブラウザ本体がまだなければ、設定に応じて、ここで 1 度だけ取得する。
    browser = await launchWithInstall(() => chromium.launch({ args: LAUNCH_ARGS }), getSettings().autoInstall);
  } catch (error) {
    if (!(error instanceof MissingBrowserError)) throw error;
    throw new Error(
      error.downloadFailure
        ? tr(
            `検査に使うブラウザを自動で取得できませんでした (${error.downloadFailure})。ネットワークを確かめ、\`npx kikori install\` を実行してから、もう一度試してください。`,
            `The browser used for the checks could not be downloaded automatically (${error.downloadFailure}). Check the network, run \`npx kikori install\`, then try again.`,
          )
        : tr(
            "検査に使うブラウザが入っていません。`npx kikori install` を実行してから、もう一度試してください。",
            "The browser used for the checks is not installed. Run `npx kikori install`, then try again.",
          ),
    );
  }
  return {
    browser,
    // デスクトップで拡大したときの挙動を再現するため、モバイル扱いにはしない。
    context: { viewport, deviceScaleFactor: 1, isMobile: false },
    close: () => browser.close(),
  };
}

const desktop: Platform = { open, opensFiles: true, resolveFile, fileResourceAllowed, capturesBeyondViewport: true, unsupported: new Map() };

/** 検査を、このコンピューターのブラウザで行うようにする。 */
export function useDesktop(): void {
  setPlatform(desktop);
}
