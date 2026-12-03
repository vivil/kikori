import { chromium } from "playwright";
import { tr } from "../../core/src/i18n.js";
import { setPlatform, type OpenedBrowser, type Platform } from "../../core/src/web/page.js";
import { getSettings } from "./config.js";
import { openDeviceBrowser, realAdb, type DeviceBrowser } from "./device/android.js";

type DeviceOpener = (packageName: string, loopbackPorts: number[]) => Promise<DeviceBrowser>;
const openOnDevice: DeviceOpener = (packageName, loopbackPorts) => openDeviceBrowser(packageName, realAdb(getSettings().serial), loopbackPorts);
/** 端末のブラウザを開く処理。テストでは差し替える。 */
let deviceOpener = openOnDevice;

export function setDeviceOpenerForTest(opener: DeviceOpener | null): void {
  deviceOpener = opener ?? openOnDevice;
}

/**
 * ホスト名が、開いた端末自身を指すか。名前の一致ではなく、アドレスの範囲で判定する。
 * URL の hostname は、IPv4 を 4 つの 10 進数に、IPv6 を角括弧つきの正規の形に直してある。
 */
export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  // 127.0.0.0/8 と 0.0.0.0
  if (/^127(\.\d{1,3}){3}$/.test(host) || host === "0.0.0.0") return true;
  if (!host.startsWith("[")) return false;
  const v6 = host.slice(1, -1);
  if (v6 === "::1" || v6 === "::") return true;
  // IPv4 を埋め込んだ形 (::ffff:7f00:1、::7f00:1 など)
  const embedded = /^::(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(v6);
  if (!embedded) return false;
  const high = parseInt(embedded[1]!, 16);
  return high >> 8 === 127 || (high === 0 && parseInt(embedded[2]!, 16) === 0);
}

/** URL が端末自身を指していれば、そのポートを返す。 */
function loopbackPort(url: URL): number | null {
  if (!/^(https?|wss?):$/.test(url.protocol) || !isLoopbackHost(url.hostname)) return null;
  return Number(url.port || (/^(https|wss):$/.test(url.protocol) ? 443 : 80));
}

/** 端末のブラウザに、検査用のブラウザコンテキストを作れる状態でつなぐ。 */
async function open({ url }: { url: URL }): Promise<OpenedBrowser> {
  const settings = getSettings();
  if (!settings.browser) throw new Error(tr("検査に使うブラウザが指定されていません。起動時のオプション --browser で指定してください。", "No browser was chosen. Choose one with the --browser option."));
  // 端末の localhost はこのコンピューターを指さないので、検査の間だけ adb reverse でつなぐ。
  const port = loopbackPort(url);
  const device = await deviceOpener(settings.browser, port === null ? [] : [port]);
  try {
    const browser = await chromium.connectOverCDP(device.endpoint);
    return {
      browser,
      // 検査が指定したビューポートではなく、端末の画面に合わせる。
      context: { viewport: device.viewport, deviceScaleFactor: device.deviceScaleFactor, isMobile: true, hasTouch: true },
      viewport: device.viewport,
      // 端末の localhost は端末自身を指す。このコンピューターにつないだポート以外は、端末の上のサービスに届くので止める。
      allows: (target) => {
        const targetPort = loopbackPort(target);
        return targetPort === null || device.loopbackPorts.includes(targetPort);
      },
      note: tr(
        `端末 (${device.model}) の ${device.packageName} (${device.version}) で検査しました。ビューポートは ${device.viewport.width}×${device.viewport.height} CSS px (高さは概算)、デバイスピクセル比は ${device.deviceScaleFactor} です。検査に使ったタブは端末の画面に表示されません。`,
        `Checked in ${device.packageName} (${device.version}) on the device (${device.model}). The viewport was ${device.viewport.width}×${device.viewport.height} CSS px (the height is an estimate) at a device pixel ratio of ${device.deviceScaleFactor}. The tab used for the check is not shown on the device screen.`,
      ),
      // 端末のブラウザは閉じない。接続を切り、プロキシとポートのフォワードを片付ける。
      close: async () => {
        await browser.close().catch(() => undefined);
        await device.close();
      },
    };
  } catch (error) {
    await device.close();
    throw error;
  }
}

const UNSUPPORTED = new Map<string, () => string>([
  [
    "check_reflow",
    () =>
      tr(
        "この検査は、PC の画面を 400% に拡大した状態を、表示幅を 320px に狭めて再現します。モバイルのブラウザは、viewport の指定がないページを広い幅のまま縮小して表示するので、同じ方法では確かめられません。",
        "This check reproduces a desktop screen zoomed to 400% by narrowing the viewport to 320px. A mobile browser shows a page without a viewport declaration at a wide width, scaled down, so the same method does not apply.",
      ),
  ],
  [
    "check_keyboard_focus",
    () => tr("フォーカスの表示を画像で比べる処理が、端末の画面の条件ではまだ動きません。", "The step that compares focus indicators in screenshots does not work under the screen conditions of a device yet."),
  ],
  ["list_site_urls", () => tr("検査する URL の候補を集めるしくみは、端末のブラウザではまだ確かめていません。", "Collecting candidate URLs has not been verified in a browser on a device yet.")],
  ["audit_urls", () => tr("複数の URL の検査は、端末のブラウザではまだ確かめていません。ページごとに audit_page を使ってください。", "Auditing several URLs has not been verified in a browser on a device yet. Use audit_page for each page.")],
  ["audit_site", () => tr("複数のページをたどる監査は、端末のブラウザではまだ確かめていません。ページごとに audit_page を使ってください。", "Auditing several pages has not been verified in a browser on a device yet. Use audit_page for each page.")],
]);

const device: Platform = {
  open,
  opensFiles: false,
  resolveFile: () => {
    throw new Error(tr("端末のブラウザでは、file: の URL は開けません。http か https の URL を指定してください。", "file: URLs cannot be opened in a browser on a device. Give an http or https URL."));
  },
  fileResourceAllowed: () => false,
  // 画面に表示されないタブでは、ビューポートの外を撮ると、同じ画面がタイル状に並んだ画像になる。
  capturesBeyondViewport: false,
  unsupported: UNSUPPORTED,
};

/** 検査を、端末のブラウザで行うようにする。 */
export function useDevice(): void {
  setPlatform(device);
}
