import { execFile } from "node:child_process";
import { tr } from "../../../core/src/i18n.js";
import { startProxy, type CdpProxy } from "./proxy.js";

/** adb を実行して標準出力を返す。テストでは差し替える。 */
export type Adb = (args: string[]) => Promise<string>;

/** フォワードしたポートの先のブラウザに、パッケージ名、バージョン、CDP の URL を問い合わせる。 */
export type Probe = (port: number) => Promise<{ packageName: string; version: string; endpoint: string } | null>;

export interface DeviceBrowser {
  /** Playwright の connectOverCDP に渡す、プロキシの URL */
  endpoint: string;
  /** 端末の画面から求めたビューポート (CSS px)。高さは概算。 */
  viewport: { width: number; height: number };
  deviceScaleFactor: number;
  /** 検査の間、端末の localhost からこのコンピューターにつないでいるポート */
  loopbackPorts: number[];
  model: string;
  packageName: string;
  version: string;
  close(): Promise<void>;
}

const SERIAL = /^[A-Za-z0-9._:-]{1,64}$/;
const PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
/** ブラウザのツールバーの高さ (dp) の概算。ブラウザから取得する方法がない。 */
const TOOLBAR_DP = 56;
/** 検査の間、画面が消えないようにキーイベントを送る間隔 */
const KEEP_AWAKE_MS = 10_000;

export function assertSerial(serial: string): void {
  if (!SERIAL.test(serial)) throw new Error(tr(`端末のシリアル番号として解釈できません: ${serial}`, `Not a valid device serial: ${serial}`));
}

export function assertPackageName(name: string): void {
  if (!PACKAGE.test(name)) {
    throw new Error(tr(`ブラウザのパッケージ名として解釈できません: ${name} (例: com.android.chrome、com.chrome.beta)`, `Not a valid browser package name: ${name} (examples: com.android.chrome, com.chrome.beta)`));
  }
}

/** adb を呼ぶ。シェルは通さない。 */
export function realAdb(serial: string | null): Adb {
  if (serial !== null) assertSerial(serial);
  return (args) =>
    new Promise((resolve, reject) => {
      execFile("adb", [...(serial ? ["-s", serial] : []), ...args], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 20_000 }, (error, stdout, stderr) => {
        if (!error) return resolve(stdout);
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          return reject(new Error(tr("adb が見つかりません。Android SDK の Platform-Tools を入れ、adb に PATH を通してください。", "adb was not found. Install the Android SDK Platform-Tools and put adb on the PATH.")));
        }
        const detail = String(stderr).trim().split("\n")[0] || error.message;
        if (/more than one device/.test(detail)) {
          return reject(new Error(tr("端末が複数つながっています。起動時のオプション --serial で、使う端末を指定してください。", "More than one device is connected. Choose one with the --serial option.")));
        }
        if (/no devices|device offline|unauthorized|not found/.test(detail)) {
          return reject(new Error(tr(`端末につながりません (${detail})。adb devices で、端末が device と表示されるか確かめてください。`, `Cannot reach the device (${detail}). Check that adb devices lists it as "device".`)));
        }
        reject(new Error(tr(`adb が失敗しました: ${detail}`, `adb failed: ${detail}`)));
      });
    });
}

export const realProbe: Probe = async (port) => {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(3000) });
    const body = (await response.json()) as Record<string, unknown>;
    const packageName = body["Android-Package"];
    if (typeof packageName !== "string") return null;
    // ブラウザが返す URL のホストとポートを、フォワードしたものに置き換える。
    const endpoint = new URL(typeof body.webSocketDebuggerUrl === "string" ? body.webSocketDebuggerUrl : "ws://localhost/devtools/browser");
    endpoint.protocol = "ws:";
    endpoint.host = `127.0.0.1:${port}`;
    return { packageName, version: String(body.Browser ?? ""), endpoint: endpoint.href };
  } catch {
    return null;
  }
};

/** wm size と wm density の出力を読む。Override の値があればそちらを使う。 */
export function parseDisplay(size: string, density: string): { width: number; height: number; scale: number } {
  const dimensions = /Override size:\s*(\d+)x(\d+)/.exec(size) ?? /Physical size:\s*(\d+)x(\d+)/.exec(size);
  const dpi = /Override density:\s*(\d+)/.exec(density) ?? /Physical density:\s*(\d+)/.exec(density);
  if (!dimensions || !dpi) throw new Error(tr("端末の画面の大きさを取得できませんでした。", "Could not read the size of the device screen."));
  return { width: Number(dimensions[1]), height: Number(dimensions[2]), scale: Number(dpi[1]) / 160 };
}

/**
 * dumpsys window の出力から、ステータスバーとナビゲーションバーの高さの合計 (px) を求める。
 * 読み取れないときは 24dp と 48dp とみなす。
 */
export function parseBars(windowDump: string, display: { width: number; height: number; scale: number }): number {
  let top = 0;
  let bottom = 0;
  let found = false;
  for (const match of windowDump.matchAll(/type=(statusBars|navigationBars) frame=\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\] visible=true/g)) {
    const [left, y1, right, y2] = [Number(match[2]), Number(match[3]), Number(match[4]), Number(match[5])];
    // 幅が画面と同じバーだけを数える。折りたたみの端末では、別の画面のバーも出力に混じる。
    if (left !== 0 || right !== display.width || y2 <= y1 || y2 > display.height) continue;
    found = true;
    if (y1 === 0) top = Math.max(top, y2);
    else if (y2 === display.height) bottom = Math.max(bottom, y2 - y1);
  }
  return found ? top + bottom : Math.round((24 + 48) * display.scale);
}

/** ビューポートを求める。高さは、画面からシステムのバーとツールバーの概算を引く。 */
export function viewportOf(display: { width: number; height: number; scale: number }, bars: number): { width: number; height: number } {
  const width = Math.round(display.width / display.scale);
  const height = Math.round((display.height - bars) / display.scale) - TOOLBAR_DP;
  return { width, height: Math.max(height, 200) };
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** 検査が使っている端末のポート。count は使っている検査の数、ours は検査がつないだものか。 */
const reversedInUse = new Map<number, { count: number; ours: boolean }>();

/** adb reverse --list の出力から、すでにつながれている端末のポートを読む。行は「接続の種類 端末側 コンピューター側」の形。 */
export function parseReverseList(list: string): Set<number> {
  return new Set([...list.matchAll(/^\S+\s+tcp:(\d+)\s+\S+\s*$/gm)].map((match) => Number(match[1])));
}

/** ポートごとの、つなぐ処理と外す処理の並び。同じポートの処理は、前の処理が終わってから始める。 */
const portQueues = new Map<number, Promise<void>>();

/**
 * 同じポートの処理を、1 つずつ順に動かす。並行する検査が、外している途中のポートを「利用者がつないでいたもの」と読み違えたり、
 * つないだ直後に別の検査に外されたりしないようにする。
 */
async function onPort<T>(port: number, run: () => Promise<T>): Promise<T> {
  const previous = portQueues.get(port) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => (release = resolve));
  const queued = previous.then(() => current);
  portQueues.set(port, queued);
  await previous;
  try {
    return await run();
  } finally {
    release();
    if (portQueues.get(port) === queued) portQueues.delete(port);
  }
}

/**
 * 端末の localhost のポートを、このコンピューターの同じポートにつなぐ。
 * 検査は並行して走るので、最後の検査が終わったときだけ外す。
 * 検査の前から利用者がつないでいたポートは、そのまま使い、つなぎ直しも外しもしない。
 * 同じポートの処理は onPort で 1 つずつ動かす。
 */
export async function reversePorts(adb: Adb, ports: number[]): Promise<number[]> {
  const done: number[] = [];
  for (const port of ports) {
    await onPort(port, async () => {
      const used = reversedInUse.get(port);
      if (used) {
        used.count++;
        return;
      }
      const existing = parseReverseList(await adb(["reverse", "--list"]).catch(() => ""));
      // 失敗したポートを使用中として残さないよう、つないでから数える。
      if (!existing.has(port)) await adb(["reverse", `tcp:${port}`, `tcp:${port}`]);
      reversedInUse.set(port, { count: 1, ours: !existing.has(port) });
    });
    done.push(port);
  }
  return done;
}

/** 最後の検査が終わったポートを外す。外し終わるまで、使用中の記録を残す。外している間に来た検査は、外し終わってからつなぎ直す。 */
export async function unreversePorts(adb: Adb, ports: number[]): Promise<void> {
  for (const port of ports) {
    await onPort(port, async () => {
      const used = reversedInUse.get(port);
      if (!used) return;
      if (--used.count > 0) return;
      if (used.ours) await adb(["reverse", "--remove", `tcp:${port}`]).catch(() => undefined);
      reversedInUse.delete(port);
    });
  }
}

/**
 * 端末のブラウザを前面に起動し、プロキシを通した接続先を返す。
 * 画面が消えているときとロック中は、何もせずにエラーにする。
 * loopbackPorts は、検査する URL が localhost のときのポート。
 */
export async function openDeviceBrowser(packageName: string, adb: Adb, loopbackPorts: number[] = [], probe: Probe = realProbe): Promise<DeviceBrowser> {
  assertPackageName(packageName);
  const state = (await adb(["get-state"])).trim();
  if (state !== "device") throw new Error(tr(`端末を使える状態ではありません (${state})。`, `The device is not ready (${state}).`));

  const power = /mWakefulness=(\w+)/.exec(await adb(["shell", "dumpsys", "power"]))?.[1];
  if (power !== undefined && power !== "Awake") {
    throw new Error(tr("端末の画面が消えています。画面を点灯させ、ロックを解除してから、もう一度試してください。", "The device screen is off. Turn it on, unlock the device, then try again."));
  }
  if (/\(current\).*deviceLocked=1/.test(await adb(["shell", "dumpsys", "trust"]).catch(() => ""))) {
    throw new Error(tr("端末がロックされています。ロックを解除してから、もう一度試してください。", "The device is locked. Unlock it, then try again."));
  }
  if (!/^package:/m.test(await adb(["shell", "pm", "path", packageName]).catch(() => ""))) {
    throw new Error(tr(`端末に ${packageName} が入っていません。`, `${packageName} is not installed on the device.`));
  }

  // ブラウザが前面にないと、CDP のソケットがない。
  const launcher = (await adb(["shell", "cmd", "package", "resolve-activity", "--brief", "-c", "android.intent.category.LAUNCHER", packageName]))
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.startsWith(`${packageName}/`));
  if (!launcher) throw new Error(tr(`${packageName} を起動する方法が分かりません。`, `Do not know how to start ${packageName}.`));
  await adb(["shell", "am", "start", "-W", "-n", launcher]);

  const forwarded: number[] = [];
  const reversed: number[] = [];
  const cleanUp = async (): Promise<void> => {
    for (const port of forwarded.splice(0)) await adb(["forward", "--remove", `tcp:${port}`]).catch(() => undefined);
    await unreversePorts(adb, reversed.splice(0));
  };
  let proxy: CdpProxy | undefined;
  try {
    // フォワードを張っている時間を短くするため、端末の画面の情報は先に読んでおく。
    const display = parseDisplay(await adb(["shell", "wm", "size"]), await adb(["shell", "wm", "density"]));
    const bars = parseBars(await adb(["shell", "dumpsys", "window"]).catch(() => ""), display);
    const model = (await adb(["shell", "getprop", "ro.product.model"]).catch(() => "")).trim() || "Android";
    // ソケットの名前はブラウザによって違うので、1 つずつ問い合わせて、指定したブラウザのものを探す。
    // 端末のほかのアプリも、似た名前のソケットを作って、指定したブラウザだと答えられる。
    // 名前の末尾に pid があるものは、指定したブラウザのプロセスのものだけを相手にし、名乗るものが複数あればつながない。
    const pids = new Set((await adb(["shell", "pidof", packageName]).catch(() => "")).trim().split(/\s+/).filter(Boolean));
    let found: { port: number; version: string; endpoint: string } | undefined;
    for (let attempt = 0; attempt < 12 && !found; attempt++) {
      if (attempt > 0) await sleep(500);
      // ほかのアプリのソケット (stetho_、webview_) には問い合わせない。
      const sockets = [...new Set([...(await adb(["shell", "cat", "/proc/net/unix"])).matchAll(/@([\w.]*devtools_remote(?:_\d+)?)\s*$/gm)].map((match) => match[1]!))].filter((name) => !/^(stetho_|webview_)/.test(name));
      for (const socket of sockets) {
        const pid = /_devtools_remote_(\d+)$/.exec(socket)?.[1];
        if (pid !== undefined && !pids.has(pid)) continue;
        const port = Number((await adb(["forward", "tcp:0", `localabstract:${socket}`])).trim());
        if (!Number.isInteger(port) || port <= 0) continue;
        const answer = await probe(port);
        if (answer?.packageName !== packageName) {
          await adb(["forward", "--remove", `tcp:${port}`]).catch(() => undefined);
          continue;
        }
        forwarded.push(port);
        if (found) {
          throw new Error(tr(`${packageName} を名乗るリモートデバッグのソケットが複数あります。どれが本物か確かめられないので、接続しません。`, `More than one remote debugging socket claims to be ${packageName}. Which one is genuine cannot be verified, so no connection is made.`));
        }
        found = { port, version: answer.version, endpoint: answer.endpoint };
      }
    }
    if (!found) {
      throw new Error(
        tr(
          `${packageName} のリモートデバッグの接続が見つかりません。使えるのは Chromium 系のブラウザ (Chrome、Chrome Beta、Brave、Edge など) で、Firefox は使えません。`,
          `Could not find a remote debugging connection for ${packageName}. Chromium-based browsers (Chrome, Chrome Beta, Brave, Edge and the like) work; Firefox does not.`,
        ),
      );
    }
    // フォワードしたポートには認証がなく、プロキシを通さずにブラウザを操作できる。
    // ブラウザが見つかったら、ほかのことより先にプロキシをつなぎ、フォワードを外す。張った接続は残る。
    proxy = await startProxy(found.endpoint);
    for (const port of forwarded.splice(0)) await adb(["forward", "--remove", `tcp:${port}`]).catch(() => undefined);
    reversed.push(...(await reversePorts(adb, loopbackPorts)));
    // 検査は、画面のタイムアウトより長くかかることがある。画面が消えるとブラウザが止まるので、検査の間だけ消えないようにする。
    const opened = proxy;
    const awake = setInterval(() => void adb(["shell", "input", "keyevent", "KEYCODE_WAKEUP"]).catch(() => undefined), KEEP_AWAKE_MS);
    awake.unref();
    return {
      endpoint: opened.url,
      viewport: viewportOf(display, bars),
      deviceScaleFactor: display.scale,
      loopbackPorts: [...reversed],
      model,
      packageName,
      version: found.version,
      close: async () => {
        clearInterval(awake);
        await opened.close();
        await cleanUp();
      },
    };
  } catch (error) {
    await proxy?.close().catch(() => undefined);
    await cleanUp();
    throw error;
  }
}
