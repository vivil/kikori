import { tr } from "../../i18n.js";
import type { Page } from "playwright";
import { measureAllFlashes, SAFE_AREA_PX } from "../flashes.js";
import { findInteractionMotion, type InteractionMotion } from "../interaction-motion.js";
import { freezeNetwork, isMainFrameRequest, isNetworkFrozen, openedWindows, reopenPage, withPage } from "../page.js";
import { isExperimental } from "../settings.js";
import { getWebSettings } from "../settings.js";
import { SC, summarize, type CheckResult, type Finding } from "../../types.js";
import type { ElementInfo } from "../helpers.js";
import { collectListeners } from "../listeners.js";

export interface InteractionOptions {
  url: string;
  width?: number;
  height?: number;
  waitForSelector?: string;
  waitMs?: number;
  /** false を指定すると、操作で始まる動き (2.3.3) を調べない。達成基準がレベル AAA なので、目標がそれより低い検査では省く。 */
  interactionMotion?: boolean;
}

const POINTER_EVENTS = ["dragstart", "touchmove", "gesturestart", "gesturechange", "gestureend", "mousedown", "pointerdown", "touchstart", "devicemotion", "deviceorientation"];

interface StaticReport {
  lowContrastControls: (ElementInfo & { ratio: number; boundary: string; background: string })[];
  fastAnimations: (ElementInfo & { periodMs: number })[];
  hasFlashingMedia: boolean;
  liveRegions: number;
  statusCandidates: ElementInfo[];
  hasScriptsOrForms: boolean;
  formControls: number;
  /** role で作った、値を入力または選択する部品の数 (role="combobox" など) */
  customControls: number;
  /** draggable 属性が付いた要素のセレクタ */
  draggable: string[];
  /** パスワードの入力欄と、その入力を妨げる指定 */
  passwordFields: (ElementInfo & { autocompleteOff: boolean; pasteBlocked: boolean })[];
  /** 画像の文字を読ませるなど、認知機能のテストを課していそうな要素 */
  captchas: ElementInfo[];
  /** target="_blank" などで新しいウィンドウを開くリンク。warned は、名前や説明に新しいウィンドウで開くことが書かれているか */
  newWindowLinks: (ElementInfo & { warned: boolean })[];
}

const MAX_REPORTED = 15;
const PROBE_KEYS = [..."abcdefghijklmnopqrstuvwxyz0123456789", "?", "/"];
const MAX_HOVER_TARGETS = 40;
const MAX_INPUT_TARGETS = 10;

/**
 * 実際に操作して確かめる検査。ホバー、文字キー、入力欄の変更を試す。
 * ページを移動する要求と、GET 以外の要求は止めるので、サーバー側のデータは変えない。
 */
export async function checkInteraction(options: InteractionOptions): Promise<CheckResult> {
  const viewport = { width: options.width ?? 1280, height: options.height ?? 720 };

  const result = await withPage({ ...options, viewport }, async (page): Promise<CheckResult> => {
    const findings: Finding[] = [];
    const notes: string[] = [];
    const checked: string[] = [];
    const inapplicable: string[] = [];
    const needsJudgment: string[] = [];

    const navigations: { url: string; method: string }[] = [];
    let popups = 0;
    page.on("popup", (popup) => {
      popups++;
      void popup.close().catch(() => undefined);
    });
    // 検査の途中で別の場所へ移ったページを開き直す間は、その移動を止めない。
    const recovery = { reopening: false };
    await page.route("**/*", (route) => {
      const request = route.request();
      if (request.isNavigationRequest() && isMainFrameRequest(page, request) && !recovery.reopening) {
        navigations.push({ url: request.url(), method: request.method() });
        // 中身のない応答を返すと、ブラウザは移動をやめて、いまのページを残す。要求を捨てると、エラーの画面に置き換わる。
        return route.fulfill({ status: 204, body: "" });
      }
      if (request.method() !== "GET" && request.method() !== "HEAD") return route.abort();
      // 起動時に決めた宛先の制限へ処理を引き継ぐ。
      return route.fallback();
    });

    // --- 静的に分かること: コントラスト、速い点滅、ステータスメッセージ ---
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.waitForTimeout(100);
    const report = await page.evaluate(collectStatic);
    // ここまでは、ページに何も操作していない。この時点までに開いたウィンドウは、利用者が求めずに開いたもの。
    findings.push(...newWindowFindings(openedWindows(page), report.newWindowLinks));
    // 速い明滅は、アニメーションを 1 周期ぶん刻んで撮り、回数、面積、明るさの差を測る。
    // そのあと、描かれたコマを数秒ぶん受け取って、スクリプトによる明滅のように宣言のないものを測る。
    const measuredFlashes = isExperimental("flashes") ? await measureAllFlashes(page).catch(() => null) : null;
    const flashes = measuredFlashes?.declared ?? [];
    const sampledFlash = measuredFlashes?.sampled ?? null;
    await page.emulateMedia({ reducedMotion: "reduce" });

    for (const control of report.lowContrastControls.slice(0, MAX_REPORTED)) {
      findings.push({
        sc: SC.nonTextContrast,
        severity: "review",
        selector: control.selector,
        message: tr(`入力欄の境界 (${control.boundary}) と周りの背景 (${control.background}) のコントラスト比が ${control.ratio.toFixed(2)}:1 で、3:1 に届きません。枠線や背景の色を濃くしてください。`, `The contrast between the field boundary (${control.boundary}) and the surrounding background (${control.background}) is ${control.ratio.toFixed(2)}:1, below 3:1. Darken the border or the background.`),
        details: { ratio: Number(control.ratio.toFixed(2)), boundary: control.boundary, background: control.background },
      });
    }
    checked.push("1.4.11");
    // アイコンや図のコントラストは、画面を見て判断する必要がある。
    needsJudgment.push("1.4.11");

    for (const flash of flashes) {
      if (flash.verdict === "below") continue;
      const measured = { cycleMs: Math.round(flash.cycleMs), flashesPerSecond: flash.flashesPerSecond, areaPx: flash.areaPx, safeAreaPx: SAFE_AREA_PX, luminanceSwing: flash.luminanceSwing, saturatedRed: flash.saturatedRed };
      findings.push({
        sc: SC.threeFlashes,
        severity: flash.verdict === "fail" ? "fail" : "review",
        selector: flash.selector,
        message:
          flash.verdict === "fail"
            ? tr(
                `1 秒に ${flash.flashesPerSecond} 回の明滅が、${flash.areaPx} 平方ピクセルの範囲で起きています。1 秒に 3 回を超え、面積も閾値 (${SAFE_AREA_PX} 平方ピクセル) を大きく超えています。回数を 3 回以下にするか、範囲を小さくしてください。`,
                `An area of ${flash.areaPx} square pixels flashes ${flash.flashesPerSecond} times a second. That is more than three times a second, over an area well above the threshold (${SAFE_AREA_PX} square pixels). Reduce it to three flashes or fewer, or make the area smaller.`,
              )
            : flash.verdict === "review"
              ? tr(
                  `1 秒に ${flash.flashesPerSecond} 回の明滅が、${flash.areaPx} 平方ピクセルの範囲で起きています。閾値のあたりなので、面積と明るさの差を確認してください。`,
                  `An area of ${flash.areaPx} square pixels flashes ${flash.flashesPerSecond} times a second. This is near the threshold, so check the area and the difference in brightness.`,
                )
              : tr(
                  `色や透明度が ${Math.round(flash.cycleMs)} ミリ秒の周期で繰り返し変わりますが、測れませんでした (${flash.reason})。1 秒に 3 回を超える閃光にあたらないか確認してください。`,
                  `Color or opacity changes repeatedly every ${Math.round(flash.cycleMs)} ms, but it could not be measured (${flash.reason}). Check that it does not flash more than three times a second.`,
                ),
        details: measured,
      });
    }
    // 測った要素は、上の結果に従う。数の上限で測らなかったものは、これまでどおり要確認にする。
    const measuredSelectors = new Set(flashes.map((flash) => flash.selector));
    for (const animation of report.fastAnimations.filter((each) => !measuredSelectors.has(each.selector)).slice(0, MAX_REPORTED)) {
      findings.push({
        sc: SC.threeFlashes,
        severity: "review",
        selector: animation.selector,
        message: tr(`色や透明度が ${Math.round(animation.periodMs)} ミリ秒の周期で繰り返し変わります。1 秒に 3 回を超える閃光にあたらないか、面積と明るさの差を確認してください。`, `Color or opacity changes repeatedly every ${Math.round(animation.periodMs)} ms. Check its area and brightness difference to make sure it is not a flash occurring more than three times a second.`),
        details: { periodMs: Math.round(animation.periodMs) },
      });
    }
    if (sampledFlash && sampledFlash.verdict !== "below") {
      const failed = sampledFlash.verdict === "fail";
      findings.push({
        sc: SC.threeFlashes,
        severity: failed ? "fail" : "review",
        selector: sampledFlash.selector ?? "html",
        message: failed
          ? tr(
              `画面に描かれたコマを調べたところ、1 秒の間に ${sampledFlash.flashesPerSecond} 回の明滅が、${sampledFlash.areaPx} 平方ピクセルの範囲で起きていました。1 秒に 3 回を超え、面積も閾値 (${SAFE_AREA_PX} 平方ピクセル) を大きく超えています。回数を 3 回以下にするか、範囲を小さくしてください。`,
              `The frames drawn on screen show an area of ${sampledFlash.areaPx} square pixels flashing ${sampledFlash.flashesPerSecond} times within one second. That is more than three times a second, over an area well above the threshold (${SAFE_AREA_PX} square pixels). Reduce it to three flashes or fewer, or make the area smaller.`,
            )
          : tr(
              `画面に描かれたコマを調べたところ、1 秒の間に ${sampledFlash.flashesPerSecond} 回の明滅が、${sampledFlash.areaPx} 平方ピクセルの範囲で起きていました。閾値のあたりなので、面積と明るさの差を確認してください。`,
              `The frames drawn on screen show an area of ${sampledFlash.areaPx} square pixels flashing ${sampledFlash.flashesPerSecond} times within one second. This is near the threshold, so check the area and the difference in brightness.`,
            ),
        details: { method: "frames", flashesPerSecond: sampledFlash.flashesPerSecond, areaPx: sampledFlash.areaPx, safeAreaPx: SAFE_AREA_PX, luminanceSwing: sampledFlash.luminanceSwing, saturatedRed: sampledFlash.saturatedRed, region: sampledFlash.region, frames: sampledFlash.frames },
      });
    }
    if (isExperimental("flashes") && sampledFlash === null) {
      notes.push(tr("画面に描かれたコマを受け取れなかったため、スクリプトによる明滅は測っていません。", "The frames drawn on screen could not be received, so flashing made by scripts was not measured."));
    }
    if (report.hasFlashingMedia) needsJudgment.push("2.3.1");
    else checked.push("2.3.1");

    if (!report.hasScriptsOrForms) {
      inapplicable.push("4.1.3");
    } else {
      for (const candidate of report.statusCandidates.slice(0, MAX_REPORTED)) {
        findings.push({
          sc: SC.statusMessages,
          severity: "review",
          selector: candidate.selector,
          message: tr('ステータスメッセージを表示する領域に見えますが、role="status" や aria-live の指定がありません。フォーカスを移さずに表示する通知であれば、指定を追加してください。', 'Looks like a region for status messages but has no role="status" or aria-live. If it shows notifications without moving focus, add one.'),
          details: { text: candidate.text },
        });
      }
      needsJudgment.push("4.1.3");
    }

    // --- イベントリスナーから分かること: ジェスチャ、押した時点での実行、動きによる起動 ---
    const listenerReport = await collectListeners(page, POINTER_EVENTS).catch(() => null);
    if (!listenerReport) {
      notes.push(tr("イベントリスナーを取得できなかったため、2.5.1、2.5.2、2.5.4 は検査していません。", "Event listeners could not be read, so 2.5.1, 2.5.2 and 2.5.4 were not checked."));
    } else {
      const direct = listenerReport.listeners;
      const group = (types: string[]): Map<string, string[]> => {
        const bySelector = new Map<string, string[]>();
        for (const l of direct) {
          if (types.includes(l.type)) bySelector.set(l.selector, [...new Set([...(bySelector.get(l.selector) ?? []), l.type])]);
        }
        return bySelector;
      };
      const report251 = group(["touchmove", "gesturestart", "gesturechange", "gestureend"]);
      for (const [selector, types] of [...report251].slice(0, MAX_REPORTED)) {
        findings.push({
          sc: SC.pointerGestures,
          severity: "review",
          selector,
          message: tr(`${types.join("、")} のイベントを受け取っています。スワイプやピンチのような操作を使う場合は、1 回のタップやボタンでも同じことができるか確認してください。`, `Listens for ${types.join(", ")}. If gestures such as swipe or pinch are used, check that a single tap or a button can do the same.`),
          details: { events: types },
        });
      }
      const report252 = group(["mousedown", "pointerdown", "touchstart"]);
      for (const [selector, types] of [...report252].slice(0, MAX_REPORTED)) {
        findings.push({
          sc: SC.pointerCancellation,
          severity: "review",
          selector,
          message: tr(`${types.join("、")} のイベントを受け取っています。押した時点で機能を実行している場合は、離した時点で実行するように変えるか、取り消せるようにしてください。`, `Listens for ${types.join(", ")}. If the function runs on the down event, run it on the up event instead or make it possible to cancel.`),
          details: { events: types },
        });
      }
      const draggable = new Map([...group(["dragstart"])]);
      for (const selector of report.draggable) if (!draggable.has(selector)) draggable.set(selector, ["draggable"]);
      for (const [selector, types] of [...draggable].slice(0, MAX_REPORTED)) {
        findings.push({
          sc: SC.dragging,
          severity: "review",
          selector,
          message: tr(
            `ドラッグで操作する要素です (${types.join("、")})。ドラッグせずに、1 回のクリックやボタンでも同じ操作ができるか確認してください。`,
            `This element is operated by dragging (${types.join(", ")}). Check that the same thing can be done without dragging, with a single click or a button.`,
          ),
          details: { events: types },
        });
      }
      checked.push("2.5.7");
      const report254 = group(["devicemotion", "deviceorientation"]);
      for (const [selector, types] of report254) {
        findings.push({
          sc: SC.motionActuation,
          severity: "review",
          selector,
          message: tr(`${types.join("、")} のイベントを受け取っています。端末を動かして操作する機能がある場合は、画面上の部品でも操作でき、動きによる起動を無効にできるか確認してください。`, `Listens for ${types.join(", ")}. If a function is operated by moving the device, check that on-screen controls can do the same and that motion actuation can be turned off.`),
          details: { events: types },
        });
      }
      checked.push("2.5.4");
      if (listenerReport.delegated && !listenerReport.resolved) {
        // 全種類のイベントを 1 か所で受ける作りで、個々の要素の処理も読み取れなかった。
        needsJudgment.push("2.5.1", "2.5.2");
        notes.push(tr("フレームワークがイベントをまとめて受け取っているため、2.5.1 と 2.5.2 はリスナーの有無から判断できません。ソースコードで touchmove や pointerdown の扱いを確認してください。", "A framework receives events in one place, so 2.5.1 and 2.5.2 cannot be decided from the listeners. Check how touchmove and pointerdown are handled in the source code."));
      } else {
        checked.push("2.5.1", "2.5.2");
      }
    }

    // --- 3.3.8 / 3.3.9: 認証で、覚える・書き写す・解くことを強いていないか ---
    // パスワードの欄も CAPTCHA も、入力を受け付ける部品もなければ、認証の手順はない。
    // 部品があれば、確認コードや秘密の質問のように、パスワードを使わない認証がありうるので、該当しないとは言わない。
    if (report.passwordFields.length === 0 && report.captchas.length === 0) {
      if (report.formControls === 0 && report.customControls === 0) inapplicable.push("3.3.8", "3.3.9");
    } else {
      for (const field of report.passwordFields) {
        if (field.pasteBlocked) {
          findings.push({
            sc: SC.accessibleAuthentication,
            severity: "fail",
            selector: field.selector,
            message: tr(
              "パスワードの欄が貼り付けを拒否しています。パスワード管理ツールや貼り付けで入力できないと、覚えるか書き写すしかなくなります。貼り付けを許可してください。",
              "The password field rejects paste. Without paste or a password manager, users have to memorise or transcribe the password. Allow pasting.",
            ),
            details: { text: field.text },
          });
        } else if (field.autocompleteOff) {
          findings.push({
            sc: SC.accessibleAuthentication,
            severity: "review",
            selector: field.selector,
            message: tr(
              'パスワードの欄に autocomplete="off" が指定されています。パスワード管理ツールで入力できるか確認し、current-password か new-password を指定してください。',
              'The password field has autocomplete="off". Check that a password manager can fill it, and set current-password or new-password.',
            ),
            details: { text: field.text },
          });
        }
      }
      for (const captcha of report.captchas.slice(0, MAX_REPORTED)) {
        // 物体の認識による認証は、最低限の基準 (AA) では例外として認められるが、高度な基準 (AAA) では認められない。
        for (const sc of [SC.accessibleAuthentication, SC.accessibleAuthenticationEnhanced]) {
          findings.push({
            sc,
            severity: "review",
            selector: captcha.selector,
            message: tr(
              "CAPTCHA のような、認知機能のテストに見える要素があります。文字の読み取りやパズルを課す場合は、それに頼らない認証の手段があるか確認してください。",
              "This looks like a cognitive function test, such as a CAPTCHA. If it asks users to read characters or solve a puzzle, check that there is a way to authenticate that does not depend on it.",
            ),
            details: { text: captcha.text },
          });
        }
      }
      checked.push("3.3.8", "3.3.9");
    }

    // --- 2.1.4: 文字キーだけで動くショートカットがないか ---
    // ログイン済みの状態で操作を試す間は、通信をすべて止める。画像の読み込みや送信用の API を使っても、
    // 本人の権限で設定の切り替えなどを実行できないようにする。
    if (getWebSettings().storageState !== null) {
      freezeNetwork(page);
      notes.push(
        tr(
          "ログイン済みの状態を読み込んでいるため、操作を試す間は通信をすべて止めました。ホバーで現れる内容のうち、通信して取得するものは検出できていません。",
          "A login state is loaded, so all requests were blocked while trying interactions. Hover content that is fetched over the network was not detected.",
        ),
      );
    }
    const reacted = await probeCharacterKeys(page, navigations);
    if (reacted.length > 0) {
      findings.push({
        sc: SC.characterKeyShortcuts,
        severity: "review",
        selector: "html",
        message: tr(`文字キー (${reacted.slice(0, 12).join(" ")}) を押しただけで画面が変化しました。1 文字のショートカットがある場合は、無効にするか、修飾キーつきに変える手段が必要です。`, `Pressing a character key alone (${reacted.slice(0, 12).join(" ")}) changed the page. If there are single-character shortcuts, a way to turn them off or remap them to include a modifier key is required.`),
        details: { keys: reacted },
      });
    }
    checked.push("2.1.4");

    // --- 1.4.13: ホバーで現れる内容が、消せて、ポインタを載せられるか ---
    const hover = await probeHover(page);
    findings.push(...hover.findings);
    checked.push("1.4.13");
    if (hover.truncated) notes.push(tr(`ホバーを試したのは先頭の ${MAX_HOVER_TARGETS} 個の要素だけです。`, `Hover was tried on the first ${MAX_HOVER_TARGETS} elements only.`));

    // --- 3.2.2: 入力欄の値を変えただけで、画面が移動しないか ---
    if (report.formControls === 0) {
      // role で作った部品は値を変えて試していないので、該当しないとは言わず、確かめていないままにする。
      if (report.customControls === 0) inapplicable.push("3.2.2");
    } else {
      const probed = await probeInputs(page, navigations, () => popups, recovery);
      findings.push(...probed.findings);
      notes.push(...probed.notes);
      // 途中で打ち切ったときは、試していない欄が残るので、確かめたことにしない。
      if (probed.complete) checked.push("3.2.2");
    }

    return {
      check: "interaction",
      url: options.url,
      viewport,
      summary: summarize(findings),
      findings,
      checked,
      inapplicable,
      needsJudgment,
      data: { hoverContentFound: hover.found, formControls: report.formControls, liveRegions: report.liveRegions },
      ...(notes.length > 0 ? { notes } : {}),
    };
  });
  if (!isExperimental("interaction-motion") || options.interactionMotion === false) return result;

  // --- 2.3.3: 操作で始まる動きが、動きを減らす設定で止まるか ---
  // 設定を変えてページを開き直すので、上の検査とは別に行う。
  const { interactionMotion: _unused, ...pageOptions } = options;
  const motions = await findInteractionMotion({ ...pageOptions, viewport }).catch(() => null);
  if (motions === null) {
    const note = tr("操作で始まる動きを調べる途中で失敗したため、2.3.3 は検査していません。", "Looking for motion started by interaction failed partway, so 2.3.3 was not checked.");
    return { ...result, notes: [...(result.notes ?? []), note] };
  }
  // 見つけられるのは宣言された動きだけなので、何も見つからなくても、調べたとは言わない。
  const findings = [...result.findings, ...motions.slice(0, MAX_REPORTED).map(motionFinding)];
  return { ...result, findings, summary: summarize(findings) };
}

/** 動きを減らす設定でも止まらなかった動きを、要確認として伝える。欠かせない動きかどうかは、機械的には決められない。 */
function motionFinding(motion: InteractionMotion): Finding {
  const properties = motion.properties.join(", ");
  const length = motion.durationMs === null ? tr("スクロールに連動", "tied to scrolling") : tr(`${motion.durationMs} ミリ秒`, `${motion.durationMs} ms`);
  const advice = tr(
    "機能や情報に欠かせない動きでなければ、この設定のときは動かさないでください。ページに動きを止める設定がある場合は、その設定で止まるか確認してください。",
    "Unless the motion is essential to the functionality or the information, do not animate when this preference is set. If the page has its own setting that turns motion off, check that it stops this one.",
  );
  return {
    sc: SC.animationFromInteractions,
    severity: "review",
    selector: motion.selector,
    message:
      motion.trigger === "scroll"
        ? tr(
            `スクロールすると、この要素が動きます (${properties}、${length})。動きを減らす設定 (prefers-reduced-motion: reduce) でも、同じように動きました。${advice}`,
            `Scrolling animates this element (${properties}, ${length}). It moved the same way with the reduced motion preference (prefers-reduced-motion: reduce). ${advice}`,
          )
        : tr(
            `${motion.hovered ?? motion.selector} にポインタを載せると、この要素が動きます (${properties}、${length})。動きを減らす設定 (prefers-reduced-motion: reduce) でも、同じように動きました。${advice}`,
            `Hovering over ${motion.hovered ?? motion.selector} animates this element (${properties}, ${length}). It moved the same way with the reduced motion preference (prefers-reduced-motion: reduce). ${advice}`,
          ),
    details: { trigger: motion.trigger, ...(motion.hovered ? { hovered: motion.hovered } : {}), kind: motion.kind, properties: motion.properties, durationMs: motion.durationMs, durationWithoutPreferenceMs: motion.durationWithoutPreferenceMs },
  };
}

export async function probeCharacterKeys(page: Page, navigations: unknown[], keys: readonly string[] = PROBE_KEYS): Promise<string[]> {
  // タイマーなどで勝手に書き換わるページでは、DOM の変化をキーの影響と区別できない。
  const idle = await page.evaluate(async () => {
    (document.activeElement as HTMLElement | null)?.blur();
    let count = 0;
    const observer = new MutationObserver((records) => (count += records.length));
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    await new Promise((resolve) => setTimeout(resolve, 300));
    observer.disconnect();
    return count;
  });
  await page.evaluate((watchDom) => {
    const state = { mutations: 0 };
    if (watchDom) {
      new MutationObserver((records) => (state.mutations += records.length)).observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
    }
    (window as unknown as { __kikoriKeys: typeof state }).__kikoriKeys = state;
  }, idle === 0);

  const snapshot = (): Promise<string> =>
    page.evaluate(() => {
      const state = (window as unknown as { __kikoriKeys: { mutations: number } }).__kikoriKeys;
      const active = document.activeElement;
      return [state.mutations, location.href, window.scrollX, window.scrollY, active ? window.__kikori.selector(active) : ""].join("|");
    });

  const reacted: string[] = [];
  let before = `${await snapshot()}|${navigations.length}`;
  for (const key of keys) {
    await page.keyboard.press(key);
    await page.waitForTimeout(25);
    const after = `${await snapshot()}|${navigations.length}`;
    if (after !== before) {
      reacted.push(key);
      // 開いたダイアログなどを閉じ、次のキーを同じ条件で試す。
      await page.keyboard.press("Escape");
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.waitForTimeout(25);
      before = `${await snapshot()}|${navigations.length}`;
    }
  }
  return reacted;
}

async function probeHover(page: Page): Promise<{ findings: Finding[]; found: number; truncated: boolean }> {
  const findings: Finding[] = [];
  const total = await page.evaluate((max) => {
    const kikori = window.__kikori;
    const PRIORITY = "[aria-describedby], [aria-haspopup], [data-tooltip], [data-tip], [data-bs-toggle], [data-tippy-content]";
    const OTHERS = "a[href], button, [role='button'], [role='menuitem'], summary, [tabindex]:not([tabindex='-1'])";
    const targets = [...new Set([...document.querySelectorAll(PRIORITY), ...document.querySelectorAll(OTHERS)])].filter((el) => kikori.isVisible(el));
    const picked = targets.slice(0, max);
    const store = {
      targets: picked,
      baseline: new Set<Element>(),
      visibleNow(): Set<Element> {
        const set = new Set<Element>();
        for (const el of document.body.querySelectorAll("*")) if (kikori.isVisible(el)) set.add(el);
        return set;
      },
      /** 基準の時点から新しく見えるようになった要素のうち、いちばん外側のもの */
      appeared(): Element | null {
        for (const el of store.visibleNow()) {
          if (store.baseline.has(el)) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width >= 4 && rect.height >= 4) return el;
        }
        return null;
      },
    };
    (window as unknown as { __kikoriHover: typeof store }).__kikoriHover = store;
    return { picked: picked.length, all: targets.length };
  }, MAX_HOVER_TARGETS);

  type Probe = { trigger: ElementInfo; triggerBox: { x: number; y: number }; content: ElementInfo; contentBox: { x: number; y: number } } | null;
  const appeared = (index: number): Promise<Probe> =>
    page.evaluate((i) => {
      const store = (window as unknown as { __kikoriHover: { targets: Element[]; appeared(): Element | null } }).__kikoriHover;
      const el = store.appeared();
      const trigger = store.targets[i];
      if (!el || !trigger) return null;
      const center = (e: Element): { x: number; y: number } => {
        const r = e.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      };
      return { trigger: window.__kikori.describe(trigger), triggerBox: center(trigger), content: window.__kikori.describe(el), contentBox: center(el) };
    }, index);
  const stillVisible = (selector: string): Promise<boolean> =>
    page.evaluate((sel) => {
      try {
        const el = document.querySelector(sel);
        return el !== null && window.__kikori.isVisible(el);
      } catch {
        return false;
      }
    }, selector);

  let found = 0;
  for (let i = 0; i < total.picked; i++) {
    await page.mouse.move(0, 0);
    await page.waitForTimeout(60);
    const box = await page.evaluate((index) => {
      const store = (window as unknown as { __kikoriHover: { targets: Element[]; baseline: Set<Element>; visibleNow(): Set<Element> } }).__kikoriHover;
      store.baseline = store.visibleNow();
      const el = store.targets[index];
      if (!el || !el.isConnected) return null;
      el.scrollIntoView({ block: "center", inline: "center" });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, i);
    if (!box) continue;
    await page.mouse.move(box.x, box.y);
    await page.waitForTimeout(250);
    const probe = await appeared(i);
    if (!probe) continue;
    found++;
    if (found > 8) continue;

    // ポインタを現れた内容の上へ動かしても、消えずに残るか。
    await page.mouse.move(probe.contentBox.x, probe.contentBox.y, { steps: 8 });
    await page.waitForTimeout(250);
    if (!(await stillVisible(probe.content.selector))) {
      findings.push({
        sc: SC.hoverContent,
        severity: "fail",
        selector: probe.trigger.selector,
        message: tr(`ホバーで現れる内容 (${probe.content.selector}) が、ポインタを載せようとすると消えます。内容の上にポインタを移しても表示が続くようにしてください。`, `Content shown on hover (${probe.content.selector}) disappears when the pointer moves onto it. Keep it visible while the pointer is over the content.`),
        details: { content: probe.content.selector, text: probe.content.text },
      });
      continue;
    }
    // Esc キーで、ポインタを動かさずに消せるか。
    await page.mouse.move(probe.triggerBox.x, probe.triggerBox.y, { steps: 4 });
    await page.waitForTimeout(150);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
    if (await stillVisible(probe.content.selector)) {
      findings.push({
        sc: SC.hoverContent,
        severity: "review",
        selector: probe.trigger.selector,
        message: tr(`ホバーで現れる内容 (${probe.content.selector}) が、Esc キーで消えません。ほかの内容を隠す場合は、ポインタを動かさずに消す手段が必要です。`, `Content shown on hover (${probe.content.selector}) is not dismissed by Esc. If it covers other content, a way to dismiss it without moving the pointer is required.`),
        details: { content: probe.content.selector, text: probe.content.text },
      });
    }
  }
  await page.mouse.move(0, 0);
  return { findings, found, truncated: total.all > total.picked };
}

/** 新しいウィンドウを開いたこと、開くと示していないリンクを、3.2.5 と 2.2.4 の指摘にする。 */
export function newWindowFindings(openedOnLoad: { url: string }[], links: (ElementInfo & { warned: boolean })[]): Finding[] {
  const findings: Finding[] = [];
  if (openedOnLoad.length > 0) {
    const opened = openedOnLoad.map((w) => w.url);
    // ページを読み込んですぐに新しいウィンドウを開くことは、3.2.1 と 3.2.5 の失敗例 F52 にあたる。
    // 利用者が求めていないウィンドウを開くことは、3.2.5 の失敗例 F22 にもあたる。
    findings.push({
      sc: SC.onFocus,
      severity: "fail",
      selector: "html",
      message: tr(
        `ページを読み込んですぐに、新しいウィンドウが ${opened.length} 個開きました (${opened.slice(0, 3).join("、")})。読み込んだだけで状況を変えず、利用者の操作を待ってください。`,
        `As soon as the page loaded, ${opened.length} new window(s) opened (${opened.slice(0, 3).join(", ")}). Do not change the context on load; wait for the user to act.`,
      ),
      details: { opened },
    });
    findings.push({
      sc: SC.changeOnRequest,
      severity: "fail",
      selector: "html",
      message: tr(
        `ページを読み込んだだけで、利用者の操作なしに新しいウィンドウが ${opened.length} 個開きました (${opened.slice(0, 3).join("、")})。ウィンドウは、利用者が求めたときだけ開いてください。`,
        `Loading the page opened ${opened.length} new window(s) without any user action (${opened.slice(0, 3).join(", ")}). Open new windows only when the user asks for them.`,
      ),
      details: { opened },
    });
    findings.push({
      sc: SC.interruptions,
      severity: "review",
      selector: "html",
      message: tr(
        "ページを読み込んだだけで、新しいウィンドウが開きました。利用者の作業に割り込む内容であれば、利用者が後回しにしたり止めたりできるか確認してください。",
        "Loading the page opened a new window. If it interrupts what the user is doing, check that the user can postpone or suppress it.",
      ),
      details: { opened },
    });
  }
  for (const link of links.filter((l) => !l.warned).slice(0, MAX_REPORTED)) {
    findings.push({
      sc: SC.changeOnRequest,
      severity: "review",
      selector: link.selector,
      message: tr(
        "このリンクは新しいウィンドウで開きますが、リンクの名前や説明からはそのことが分かりません。新しいウィンドウで開くことを、リンクの文言かアイコンの代替テキストで事前に伝えているか確認してください。",
        "This link opens in a new window, but its name and description do not say so. Check that users are told beforehand, in the link text or the text alternative of an icon.",
      ),
      details: { text: link.text },
    });
  }
  return findings;
}

const isNavigationError = (error: unknown): boolean => error instanceof Error && /Execution context was destroyed|navigat|Cannot find context|Target closed/i.test(error.message);

async function probeInputs(
  page: Page,
  navigations: { url: string; method: string }[],
  popupCount: () => number,
  recovery: { reopening: boolean },
): Promise<{ findings: Finding[]; notes: string[]; complete: boolean }> {
  const findings: Finding[] = [];
  const notes: string[] = [];
  const mark = (): Promise<{ kind: string; info: ElementInfo; mark: string }[]> =>
    page.evaluate((max) => {
      const kikori = window.__kikori;
      const pick = (selector: string, kind: string): { kind: string; info: ElementInfo; mark: string }[] =>
        Array.from(document.querySelectorAll<HTMLInputElement>(selector))
          .filter((el) => !el.disabled && (kikori.isVisible(el) || (el.labels?.length ?? 0) > 0))
          .slice(0, max)
          .map((el, i) => {
            const mark = `${kind}-${i}`;
            el.setAttribute("data-kikori-probe", mark);
            return { kind, info: kikori.describe(el), mark };
          });
      return [
        ...pick("select", "select"),
        ...pick("input[type='checkbox'], input[type='radio']", "toggle"),
        ...pick("input:not([type]), input[type='text'], input[type='search'], input[type='email'], input[type='tel'], input[type='url'], input[type='number'], textarea", "text"),
      ];
    }, MAX_INPUT_TARGETS);
  const targets = await mark();
  // 新しい文書を読み込んだ回数。history.pushState で URL だけが変わった場合は数えない。
  let documents = 0;
  page.on("domcontentloaded", () => documents++);
  /**
   * ページが別の文書へ移っていたら、元のページを開き直して印を付け直す。止められない移動 (file: のページなど) で使う。
   * 開き直せなかったときは false を返す。通信を凍結しているときは、読み込めないので開き直さない。
   */
  const recover = async (): Promise<boolean> => {
    if (isNetworkFrozen(page)) return false;
    recovery.reopening = true;
    try {
      await reopenPage(page);
      await mark();
      // 開き直したページが読み込みの間にウィンドウを開くと、その知らせは遅れて届く。次の欄の結果に混ざらないよう待つ。
      await page.waitForTimeout(300);
      return true;
    } catch {
      return false;
    } finally {
      recovery.reopening = false;
    }
  };
  /** 操作の結果、ページが移動を始めたか、新しいウィンドウが開いたか、別の文書に移ってしまったか */
  const moved = (navBefore: number, popupBefore: number, documentsBefore: number): { navigated: boolean; opened: boolean; left: boolean } => ({
    navigated: navigations.length > navBefore,
    opened: popupCount() > popupBefore,
    left: documents > documentsBefore,
  });
  let complete = true;

  for (const target of targets) {
    const navBefore = navigations.length;
    const popupBefore = popupCount();
    const documentsBefore = documents;
    const urlBefore = page.url();
    let destroyed = false;
    let acted = false;
    let focusMoved = { navigated: false, opened: false, left: false };
    try {
      // Playwright の操作は、始まったページ移動の完了を待つ。移動は止めているので、待たずに済むようページ内で値を変える。
      acted = await page.evaluate(
        ({ mark, kind }) => {
          const el = document.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-kikori-probe="${mark}"]`);
          if (!el) return false;
          if (kind === "select") {
            const select = el as HTMLSelectElement;
            const index = Array.from(select.options).findIndex((o, i) => i !== select.selectedIndex && !o.disabled);
            if (index < 0) return false;
            select.selectedIndex = index;
            select.dispatchEvent(new Event("input", { bubbles: true }));
            select.dispatchEvent(new Event("change", { bubbles: true }));
          } else if (kind === "toggle") {
            el.click();
          } else {
            el.focus();
          }
          return true;
        },
        { mark: target.mark, kind: target.kind },
      );
      if (acted && target.kind === "text") {
        // フォーカスを移しただけで状況が変わるなら、値を変える前に分かる。
        await page.waitForTimeout(150);
        focusMoved = moved(navBefore, popupBefore, documentsBefore);
        if (!focusMoved.navigated && !focusMoved.opened && !focusMoved.left) {
          await page.keyboard.type("a");
          // 多くの入力欄は、フォーカスが外れた時点で change イベントを出す。
          await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        }
      }
    } catch (error) {
      if (!isNavigationError(error)) throw error;
      destroyed = true;
      acted = true;
    }
    if (!acted) continue;
    await page.waitForTimeout(150).catch(() => undefined);

    const after = moved(navBefore, popupBefore, documentsBefore);
    const changedOnFocus = focusMoved.navigated || focusMoved.opened || focusMoved.left;
    const navigated = after.navigated || after.left || destroyed;
    if (changedOnFocus) {
      findings.push({
        sc: SC.onFocus,
        severity: "fail",
        selector: target.info.selector,
        message: tr(
          `入力欄にフォーカスを移しただけで、${focusMoved.opened ? "新しいウィンドウが開きました" : `ページが ${navigations.at(-1)?.url ?? page.url()} へ移動しようとしました`}。フォーカスだけでは状況を変えず、利用者の操作を待ってください。`,
          `Merely moving focus to the field ${focusMoved.opened ? "opened a new window" : `tried to move the page to ${navigations.at(-1)?.url ?? page.url()}`}. Focus alone must not change the context; wait for the user to act.`,
        ),
        details: { text: target.info.text },
      });
    } else if (navigated || after.opened) {
      findings.push({
        sc: SC.onInput,
        severity: "fail",
        selector: target.info.selector,
        message: tr(`値を変えただけで、${after.opened ? "新しいウィンドウが開きました" : `ページが ${navigations.at(-1)?.url ?? page.url()} へ移動しようとしました`}。送信ボタンを押したときに実行するか、変化が起きることを事前に知らせてください。`, `Merely changing the value ${after.opened ? "opened a new window" : `tried to move the page to ${navigations.at(-1)?.url ?? page.url()}`}. Run this when a submit button is pressed, or tell users beforehand that the change will happen.`),
        details: { text: target.info.text, ...(after.navigated ? { movedTo: navigations.at(-1) } : {}) },
      });
    } else if (page.url().split("#")[0] !== urlBefore.split("#")[0]) {
      findings.push({
        sc: SC.onInput,
        severity: "review",
        selector: target.info.selector,
        message: tr(`値を変えただけで、URL が ${page.url()} に変わりました。画面の内容が大きく入れ替わる場合は、事前に知らせているか確認してください。`, `Merely changing the value changed the URL to ${page.url()}. If the content of the page changes substantially, check that users are told beforehand.`),
        details: { text: target.info.text, url: page.url() },
      });
    }
    // 止められずに別のページへ移ってしまったら、元のページを開き直して、残りの欄を続ける。
    if (destroyed || after.left) {
      if (!(await recover())) {
        notes.push(tr("入力欄を試している間にページが移動し、元のページを開き直せなかったため、残りの欄は試していません。", "The page moved away while fields were being tried and could not be reopened, so the remaining fields were not tried."));
        complete = targets.indexOf(target) === targets.length - 1;
        break;
      }
    }
  }
  return { findings, notes, complete };
}

/** ブラウザ側で実行する。外側の変数は参照できない。 */
function collectStatic(): StaticReport {
  const kikori = window.__kikori;

  const parse = (value: string): [number, number, number, number] | null => {
    const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(value);
    if (!m) return null;
    const alpha = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return [Number(m[1]), Number(m[2]), Number(m[3]), alpha];
  };
  const luminance = ([r, g, b]: [number, number, number, number]): number => {
    const channel = (v: number): number => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  };
  const ratio = (a: [number, number, number, number], b: [number, number, number, number]): number => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
    return (hi + 0.05) / (lo + 0.05);
  };
  /** 透明でない背景を持つ、いちばん近い祖先の色。半透明や画像の背景は判定できないので null を返す。 */
  const backgroundOf = (start: Element | null): [number, number, number, number] | null => {
    for (let cur = start; cur; cur = cur.parentElement) {
      const style = getComputedStyle(cur);
      if (style.backgroundImage !== "none") return null;
      const color = parse(style.backgroundColor);
      if (!color) return null;
      if (color[3] === 0) continue;
      return color[3] === 1 ? color : null;
    }
    return [255, 255, 255, 1];
  };

  const lowContrastControls: StaticReport["lowContrastControls"] = [];
  const TEXT_FIELDS = "input:not([type]), input[type='text'], input[type='search'], input[type='email'], input[type='tel'], input[type='url'], input[type='number'], input[type='password'], input[type='date'], select, textarea";
  for (const el of document.querySelectorAll<HTMLInputElement>(TEXT_FIELDS)) {
    if (el.disabled || !kikori.isVisible(el)) continue;
    const style = getComputedStyle(el);
    // 影や輪郭線で境界を示している場合は、ここでは判定しない。
    if (style.boxShadow !== "none" || style.outlineStyle !== "none") continue;
    const around = backgroundOf(el.parentElement);
    const own = backgroundOf(el);
    if (!around || !own) continue;
    const candidates: { color: [number, number, number, number]; label: string }[] = [{ color: own, label: style.backgroundColor }];
    for (const side of ["Top", "Right", "Bottom", "Left"] as const) {
      if (style[`border${side}Style`] === "none" || parseFloat(style[`border${side}Width`]) === 0) continue;
      const color = parse(style[`border${side}Color`]);
      if (color && color[3] === 1) candidates.push({ color, label: style[`border${side}Color`] });
    }
    const best = candidates.map((c) => ({ ...c, ratio: ratio(c.color, around) })).sort((a, b) => b.ratio - a.ratio)[0]!;
    if (best.ratio < 3) {
      lowContrastControls.push({ ...kikori.describe(el), ratio: best.ratio, boundary: best.label, background: `rgb(${around.slice(0, 3).join(", ")})` });
    }
  }

  const fastAnimations: StaticReport["fastAnimations"] = [];
  const FLASHING = ["opacity", "visibility", "backgroundColor", "color", "filter"];
  for (const animation of document.getAnimations()) {
    const effect = animation.effect;
    if (animation.playState !== "running" || !(effect instanceof KeyframeEffect) || !effect.target) continue;
    const timing = effect.getComputedTiming();
    const period = Number(timing.duration);
    const repeats = timing.iterations === Infinity || Number(timing.iterations) >= 3;
    if (!repeats || !(period > 0) || period >= 334) continue;
    if (!effect.getKeyframes().some((frame) => FLASHING.some((prop) => prop in frame))) continue;
    // 明滅する要素は、調べた瞬間に透明なことがある。透明かどうかではなく、場所を占めているかで決める。
    const box = effect.target.getBoundingClientRect();
    if (box.width > 0 && box.height > 0 && getComputedStyle(effect.target).display !== "none") fastAnimations.push({ ...kikori.describe(effect.target), periodMs: period });
  }

  const LIVE = "[role='status'], [role='alert'], [role='log'], [aria-live]:not([aria-live='off']), output";
  const STATUS_NAME = /(^|[-_\s])(toast|snackbar|alert|error|notification|notice|status|flash)([-_\s]|$)/i;
  const statusCandidates = Array.from(document.body.querySelectorAll("*"))
    .filter((el) => STATUS_NAME.test(`${el.id} ${typeof el.className === "string" ? el.className : ""}`))
    .filter((el) => el.closest(LIVE) === null && el.querySelector(LIVE) === null && !["INPUT", "SELECT", "TEXTAREA", "LABEL", "SCRIPT", "STYLE"].includes(el.tagName))
    .slice(0, 30)
    .map(kikori.describe);

  return {
    lowContrastControls,
    fastAnimations,
    hasFlashingMedia: document.querySelector("video, canvas, img[src$='.gif' i], img[src*='.gif?' i]") !== null,
    liveRegions: document.querySelectorAll(LIVE).length,
    statusCandidates,
    hasScriptsOrForms: document.scripts.length > 0 || document.querySelector("form, input, select, textarea") !== null,
    draggable: Array.from(document.querySelectorAll("[draggable='true']")).filter((el) => kikori.isVisible(el)).slice(0, 30).map((el) => kikori.selector(el)),
    passwordFields: Array.from(document.querySelectorAll<HTMLInputElement>("input[type='password']"))
      .filter((el) => !el.disabled)
      .map((el) => {
        // 貼り付けを取り消す処理があるかを、取り消せる paste イベントを送って確かめる。値は変わらない。
        const probe = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
        const pasteBlocked = !el.dispatchEvent(probe);
        return { ...kikori.describe(el), text: (el.labels?.[0]?.innerText ?? el.getAttribute("aria-label") ?? "").trim().slice(0, 80), autocompleteOff: el.getAttribute("autocomplete") === "off", pasteBlocked };
      }),
    captchas: Array.from(document.querySelectorAll("iframe[src*='recaptcha'], iframe[src*='hcaptcha'], iframe[src*='turnstile'], .g-recaptcha, .h-captcha, .cf-turnstile, [class*='captcha' i], [id*='captcha' i], img[alt*='captcha' i]"))
      .slice(0, 10)
      .map(kikori.describe),
    formControls: document.querySelectorAll("select, input:not([type='hidden']):not([type='submit']):not([type='button']):not([type='reset']):not([type='image']):not([type='file']), textarea").length,
    customControls: document.querySelectorAll("[role='textbox'], [role='searchbox'], [role='combobox'], [role='listbox'], [role='spinbutton'], [role='slider'], [role='checkbox'], [role='radio'], [role='switch'], [role='menuitemcheckbox'], [role='menuitemradio'], [contenteditable='true'], [contenteditable='']").length,
    newWindowLinks: Array.from(document.querySelectorAll<HTMLAnchorElement | HTMLAreaElement>("a[href][target], area[href][target]"))
      .filter((el) => {
        // _self、_parent、_top と、同じ名前のフレームは、新しいウィンドウを開かない。名前つきのウィンドウは、最初の 1 回は新しく開く。
        const target = el.target.trim().toLowerCase();
        return target !== "" && target !== "_self" && target !== "_parent" && target !== "_top" && !document.querySelector(`iframe[name="${CSS.escape(el.target)}"], frame[name="${CSS.escape(el.target)}"]`);
      })
      .filter((el) => kikori.isVisible(el))
      .slice(0, 50)
      .map((el) => {
        // 名前と説明に使われうる文字を、まとめて見る。アイコンの代替テキストも含める。
        const described = (el.getAttribute("aria-describedby") ?? "")
          .split(/\s+/)
          .map((id) => (id ? (document.getElementById(id)?.textContent ?? "") : ""))
          .join(" ");
        const labelled = (el.getAttribute("aria-labelledby") ?? "")
          .split(/\s+/)
          .map((id) => (id ? (document.getElementById(id)?.textContent ?? "") : ""))
          .join(" ");
        const alts = Array.from(el.querySelectorAll("img[alt], [role='img'][aria-label], svg title")).map((img) => img.getAttribute("alt") ?? img.getAttribute("aria-label") ?? img.textContent ?? "");
        const said = [el.textContent ?? "", el.getAttribute("aria-label") ?? "", el.getAttribute("title") ?? "", described, labelled, ...alts].join(" ");
        const warned = /\b(new|separate)\s+(browser\s+)?(window|tab)\b|\bopens?\s+in\s+a\s+new\b|新(しい|規)\s*(ウィンドウ|ウインドウ|タブ|窓)|別(の)?\s*(ウィンドウ|ウインドウ|タブ|窓)|別窓/i.test(said);
        return { ...kikori.describe(el), warned };
      }),
  };
}
