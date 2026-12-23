import type { Page } from "playwright";
import { tr } from "../../i18n.js";
import { rereadWithClosedRoots } from "../closedRoots.js";
import { judgeLanguage, probeLanguage } from "../language.js";
import { judgeMedia, probeMedia, type MediaInfo } from "../media.js";
import { holdNavigations, withPage } from "../page.js";
import { probePseudoHeadings } from "../pseudoHeadings.js";
import { hasPurposeTargets, probePurpose } from "../purpose.js";
import { isExperimental } from "../settings.js";
import { unexamined } from "../unexamined.js";
import { watchStreams } from "../streams.js";
import { probeSensory, sensoryCutNote, sensoryFindings } from "../sensory.js";
import { probeWriting, writingCriteria } from "../writing.js";
import { changedRegions, decodePng, type Bitmap, type Region } from "../pixels.js";
import { failOrReview, failure } from "../../findings.js";
import { SC, summarize, type CheckResult, type Finding } from "../../types.js";
import type { ElementInfo } from "../helpers.js";
import { findConsequentialActions, type ConsequentialAction } from "../consequential.js";

export interface PresentationOptions {
  url: string;
  width?: number;
  height?: number;
  waitForSelector?: string;
  waitMs?: number;
  /** 画面を撮り比べて、宣言のない動きを探すか。5 秒待つので、省くと速くなる。既定値は true。 */
  motion?: boolean;
  /** 動画と音声を調べるか。実験的な機能 media を有効にしているときだけ意味がある。既定値は true。 */
  media?: boolean;
}

interface SmallTarget extends ElementInfo {
  width: number;
  height: number;
  /**
   * 達成基準の例外にあたるかもしれない理由。あれば、不適合ではなく要確認にする。
   * user-agent-control: 作成者が大きさを変えていない、ブラウザ標準の部品。
   * equivalent: 同じ機能とみられる、大きさを満たす部品がページの別の場所にある。
   * inline-neighbour: 2.5.8 で、間隔が足りない相手が、文章の中のリンクだけ。
   * clipped: 要素の箱は基準を満たすが、祖先の overflow: hidden か clip、または contain: paint に切り取られて、見えている部分が足りない。
   * pseudo-element: 疑似要素で広げた範囲は基準を満たすが、その範囲のすべてが押せると確かめられなかった。
   */
  doubt?: "user-agent-control" | "equivalent" | "inline-neighbour" | "clipped" | "pseudo-element" | "inline" | "inactive";
  /** doubt が equivalent のとき、同じ機能とみられる部品のセレクタ */
  equivalent?: string;
  /** doubt が inline-neighbour のとき、近くにある文章の中のリンクのセレクタ */
  neighbour?: string;
}

interface TextBlock extends ElementInfo {
  justified: boolean;
  /** 行の高さを文字サイズで割った値 */
  lineHeightRatio: number;
  /** 1 行に入るおよその文字数 */
  charsPerLine: number;
  charLimit: number;
  /** 文の数。many は 2 文以上、one は 1 文、unknown は文の区切りを見分けられない言語 */
  sentences: "many" | "one" | "unknown";
}

interface StaticReport {
  smallTargets: SmallTarget[];
  /** 24 × 24px に届かず、周りとの間隔も足りないターゲット */
  crowdedTargets: SmallTarget[];
  textBlocks: TextBlock[];
  autoplay: AutoplayMedia[];
  hasMedia: boolean;
  /** この文書の video か audio。iframe の中は含めない。1.4.2 を調べたと言えるのは、これがあるときだけ。 */
  hasTopLevelMedia: boolean;
  /** iframe か frame があるか。中のフォームは、この文書からは見えない。 */
  hasFrame: boolean;
  hasFormControls: boolean;
  /** input、select、textarea か、contenteditable の要素があるか。autocomplete を調べられるのは、これらだけ。 */
  hasNativeFields: boolean;
  /** 見えている入力欄があるか。見えない欄は 1.3.5 で調べないので、これがないと 1.3.5 は確かめたことにしない。 */
  hasVisibleNativeFields: boolean;
  /** 利用者が値を入力または選択する、見えていて操作できる欄があるか。ボタンだけのフォームは含めない。 */
  hasInputFields: boolean;
  /** 見えていて操作できる欄と、見えている送信ボタンのある form 要素があるか。実験的な検査 form-errors が送信してみるのは、そのフォームだけ。 */
  hasSubmittableForms: boolean;
  /** video 要素か audio 要素があるか。実験的な検査 media が調べるのは、この 2 つだけ。iframe の中は調べない。 */
  hasMediaElements: boolean;
  /** script 要素か、on で始まる属性があるか */
  hasScripts: boolean;
  /** lang が ja の部分に、文章があるか。実験的な検査 ja-reading が調べるのは、その部分だけ。 */
  hasJapanese: boolean;
  /** 個人の情報を集めていそうなのに、autocomplete の指定がない入力欄 */
  missingAutocomplete: (ElementInfo & { hint: string })[];
  /**
   * 利用者の情報を入力する欄に見えて、autocomplete のない欄のうち、読み込んだときに見えていなかったものの数。
   * 閉じたダイアログ、アコーディオン、あとの段階にある欄がこれにあたる。
   */
  hiddenPurposeFields: number;
  /** autocomplete の値が、type の表す目的と合わない入力欄 (type が email か url の欄) */
  mismatchedAutocomplete: (ElementInfo & { type: string; autocomplete: string })[];
  /** 欄を示す、画面に見える手がかりが、プレースホルダーだけの入力欄 */
  placeholderOnly: (ElementInfo & { placeholder: string })[];
  /** プレースホルダーのある欄のうち、周りを調べきれなかった数 */
  placeholderUnexamined: number;
}

/** autoplay 属性があり、ミュートされていない動画と音声 */
interface AutoplayMedia extends ElementInfo {
  hasControls: boolean;
  /** 再生が続く長さ (秒)。繰り返し再生は Infinity。読めないときは null。 */
  seconds: number | null;
  /** リンク、フォームの部品、埋め込みなど、音を止める手段になりうる要素がページにあるか */
  pageHasButtons: boolean;
  /** ページにスクリプトがあるか。on で始まる属性の処理も含む。 */
  pageHasScripts: boolean;
  /** メディアを読み込めなかったか (読み込みに失敗した、または使える読み込み先がない)。読めなければ、鳴るかも長さも分からない */
  unloaded?: boolean;
  /** 待っても、長さなどの情報がまだ届いていないか。読み込み中なので、鳴るかも長さもまだ分からない */
  loading?: boolean;
}

/**
 * 自動で再生され、controls 属性のないメディアについて、1.4.2 の指摘を作る。
 *
 * 1.4.2 は、3 秒を超えて自動で鳴る音に、止める手段か音量を変える手段を求める。
 * 失敗例 F93 (https://www.w3.org/WAI/WCAG22/Techniques/failures/F93) は、次のすべてにあたるものを不適合とする。
 * 音声トラックがある。3 秒を超える。autoplay 属性がある。muted 属性がない。止める操作部品も命令もない。
 * このすべてを機械的に確かめられたときだけ、不適合にする。1 つでも確かめられなければ、その理由を添えて確認を求める。
 * 3 秒以内に終わる音は、達成方法 G60 にあたるので指摘しない。
 */
function audioControlFindings(autoplay: AutoplayMedia[], probed: MediaInfo[]): Finding[] {
  const findings: Finding[] = [];
  for (const media of autoplay) {
    const track = probed.find((item) => item.selector === media.selector);
    // 音声トラックがない動画と、無音と確かめられた動画からは、音が出ない。
    if (media.tag === "video" && (track?.hasAudioTrack === false || track?.audioSilent === true)) continue;
    // スクリプトがなければ、終わった音がもう一度鳴ることはない。
    if (media.seconds !== null && media.seconds <= 3 && !media.pageHasScripts) continue;

    const doubts: string[] = [];
    if (media.tag === "video" && !(track?.hasAudioTrack === true && track.audioSilent === false)) doubts.push(tr("動画に聞こえる音が入っているかを、確かめられませんでした。", "Whether the video has audible sound could not be confirmed."));
    if (media.unloaded) doubts.push(tr("メディアのファイルを読み込めていません。鳴るかどうかも、鳴る長さも分かりません。", "The media file has not loaded, so whether it sounds, and for how long, is not known."));
    else if (media.loading) doubts.push(tr(`メディアのファイルは、${MEDIA_WAIT_MS / 1000} 秒待っても読み込みが終わっていません。読み込めたあとに鳴るか、鳴る長さはどれだけかは、確かめていません。`, `The media file was still loading after waiting ${MEDIA_WAIT_MS / 1000} seconds. Whether it sounds once loaded, and for how long, was not checked.`));
    else if (media.seconds === null) doubts.push(tr("再生が続く長さを読み取れませんでした。", "How long it plays could not be read."));
    else if (media.seconds <= 3) doubts.push(tr(`メディアの長さは ${media.seconds.toFixed(1)} 秒ですが、スクリプトが繰り返し再生するかもしれません。`, `The media lasts ${media.seconds.toFixed(1)} seconds, but a script may play it again.`));
    if (media.pageHasButtons) doubts.push(tr("ページにリンクや操作部品があり、その中に音を止める手段があるかもしれません。", "The page has links or controls, and one of them may be a way to stop the sound."));
    if (media.pageHasScripts) doubts.push(tr("ページにスクリプトがあり、音を 3 秒以内に止めたり、止める手段を用意したりしているかもしれません。", "The page has scripts, which may stop the sound within 3 seconds or provide a way to stop it."));
    findings.push(failOrReview({ basis: "read", confirmed: { noDoubt: doubts.length === 0 } }, (certain) => ({
      sc: SC.audioControl,
      selector: media.selector,
      message: certain
        ? tr(
            "音が自動で再生され、3 秒を超えて続きます。controls 属性がなく、ページには止めるための操作部品もスクリプトもありません。停止や音量調整の手段を用意してください。",
            "Sound plays automatically for more than 3 seconds. There is no controls attribute, and the page has neither a control nor a script that could stop it. Provide a way to stop it or adjust its volume.",
          )
        : tr(
            `音声つきのメディアが自動で再生され、controls 属性もありません。${doubts.join("")}3 秒を超えて鳴り、止める手段も音量を変える手段もなければ、不適合です。`,
            `Media with sound plays automatically and has no controls attribute. ${doubts.join(" ")} If it sounds for more than 3 seconds with no way to stop it or change its volume, this fails.`,
          ),
      details: { seconds: media.seconds !== null && Number.isFinite(media.seconds) ? Math.round(media.seconds) : null, pageHasButtons: media.pageHasButtons, pageHasScripts: media.pageHasScripts },
    })));
  }
  return findings;
}

interface MovingElement extends ElementInfo {
  durationMs: number | null;
}

const MAX_REPORTED = 15;
/** 自動で再生するメディアの読み込みを待つ上限 (ミリ秒) */
const MEDIA_WAIT_MS = 5000;

/**
 * ブラウザ側で実行する。外側の変数は参照できない。
 * 自動で再生し、音を消していないメディアのうち、失敗も終わりもしていない読み込みの途中のものを、長さなどの情報が届くか失敗するまで待つ。上限は limit ミリ秒。
 */
async function waitForAutoplayMedia(limit: number): Promise<void> {
  const roots: (Document | ShadowRoot)[] = [document];
  for (let i = 0; i < roots.length; i++) {
    for (const el of roots[i]!.querySelectorAll("*")) if (el.shadowRoot) roots.push(el.shadowRoot);
  }
  const pending = roots
    .flatMap((root) => Array.from(root.querySelectorAll<HTMLMediaElement>("video[autoplay], audio[autoplay]")))
    .filter((m) => !m.muted && m.error === null && m.networkState !== HTMLMediaElement.NETWORK_NO_SOURCE && m.readyState < HTMLMediaElement.HAVE_METADATA);
  if (pending.length === 0) return;
  const settled = (m: HTMLMediaElement): Promise<void> =>
    new Promise((resolve) => {
      const done = (): void => resolve();
      m.addEventListener("loadedmetadata", done, { once: true });
      m.addEventListener("error", done, { once: true });
      // <source> の読み込み先がすべて失敗したときは、最後の source 要素に error が届く。
      const sources = m.querySelectorAll("source");
      sources[sources.length - 1]?.addEventListener("error", done, { once: true });
      if (m.readyState >= HTMLMediaElement.HAVE_METADATA || m.error !== null) resolve();
    });
  await Promise.race([Promise.all(pending.map(settled)), new Promise((resolve) => setTimeout(resolve, limit))]);
}
/** 撮り比べで変わった範囲のうち、要素に結び付けて調べる数の上限 */
const MAX_REGIONS = 60;
const MIN_TARGET = 44;
/** 読み込みからこの時間が過ぎたあとの動きを調べる (ミリ秒) */
const MOTION_AFTER_MS = 5000;
/**
 * 1 枚めを撮り始めてから、2 枚め以降を撮り始めるまでの時間 (ミリ秒)。
 * 秒を刻む時計やカウントダウンは、1 秒に 1 回しか書き換わらない。最初と最後の間が 1 秒より短いと、書き換わりがその外に落ちて、見つかるかどうかが運で決まる。
 * そこで、最後の 1 枚を 1 秒より後に撮る。撮影にかかる時間とタイマーの遅れを見込んで、0.3 秒の余裕を置く。
 * 点滅は、撮る時刻がそろって同じ状態にあたると見逃す。ページのタイマーも撮る時刻も読み込みから数えるので、あたり方は毎回同じになる。
 * 0、300、700、1300 では、間隔がすべて 100 の倍数になり、50 ミリ秒ごとに白と黒が入れ替わる点滅を、どの 1 枚でも同じ色で撮っていた。
 * そこで枚数を増やし、時刻をふぞろいにする。1 枚めの 0 と下の 6 つの時刻 (合わせて 7 枚) は、50 ミリ秒から 650 ミリ秒までのどの間隔で入れ替わる点滅でも、
 * 入れ替わりの位相がどこにあっても、少なくとも 1 枚が別の状態にあたる (どの 1 枚も、撮るのが 12 ミリ秒まで遅れても成り立つ組を、計算で選んだ)。
 * これより速い点滅と、一瞬だけ変わってすぐ戻る表示は、それでも撮り逃すことがある。
 */
const MOTION_SHOTS_AT_MS = [367, 793, 1057, 1132, 1213, 1300];
/**
 * 変化を見つけてから、もう一度見始めるまでに置く時間 (ミリ秒)。
 * 遅れて滑り込む通知のように、短いトランジションで 1 回だけ変わる表示は、最初の撮り比べの終わりをまたぐことがある。
 * 続けてすぐ撮ると、その残りを 2 回めの変化に数えてしまう。よく使われる 0.3 秒のトランジションが終わるまで待つ。
 */
const MOTION_SETTLE_MS = 350;

/**
 * 画面を続けて撮り、隣り合う 2 枚の間で変わった範囲を返す。
 * 撮る時刻は、1 枚めを撮り始めた時刻から数える。撮影にかかった時間で、間隔が延びたり縮んだりしないようにする。
 */
async function watchMotion(page: Page): Promise<Region[]> {
  const shoot = async (): Promise<{ at: number; frame: Bitmap }> => {
    const at = Date.now();
    return { at, frame: decodePng(await page.screenshot({ type: "png", caret: "hide" })) };
  };
  const first = await shoot();
  const regions: Region[] = [];
  let last = first;
  for (const at of MOTION_SHOTS_AT_MS) {
    await page.waitForTimeout(Math.max(0, first.at + at - Date.now()));
    const next = await shoot();
    regions.push(...changedRegions(last.frame, next.frame));
    last = next;
  }
  return regions;
}

/** 間隔の長い切り替わりを、読み込みからこの時間まで待って探す (ミリ秒) */
const SWITCH_WAIT_UNTIL_MS = 10_000;

/**
 * 要素の表示を切り替える書き換え (hidden、class、style、aria-hidden、子要素の入れ替え) を、時刻とともに記録し始める。
 * 記録するのは、書き換えられた要素の親。カルーセルでは、切り替わるのは個々のスライドで、親は同じになる。
 */
function watchSwitches(): void {
  // 親ごとに、0.5 秒以上離れた切り替わりの時刻だけを残す。続けて書き換わる部分で、記録が膨らまないようにする。
  const log = new Map<Element, number[]>();
  const state = { log, paused: false };
  const started = Date.now();
  const observer = new MutationObserver((records) => {
    if (state.paused) return;
    const at = Date.now() - started;
    for (const record of records) {
      // 同じ値を書き直しただけの書き換えは、切り替わりに数えない。1 秒ごとに同じ数字を書き直す表示がある。
      if (record.type === "characterData" && record.oldValue === (record.target as CharacterData).data) continue;
      if (record.type === "attributes" && record.target instanceof Element && record.oldValue === record.target.getAttribute(record.attributeName ?? "")) continue;
      if (record.type === "childList") {
        const text = (nodes: NodeList): string => [...nodes].map((n) => (n instanceof Element ? window.__kikori.wordsOf(n) : n instanceof Text ? n.data : "")).join("");
        if (text(record.addedNodes) === text(record.removedNodes)) continue;
      }
      const target = record.target instanceof Element ? record.target : record.target.parentElement;
      const parent = record.type === "childList" ? target : target?.parentElement;
      if (!parent || parent === document.body || parent === document.documentElement) continue;
      const times = log.get(parent);
      if (!times) {
        if (log.size < 500) log.set(parent, [at]);
      } else if (at - times[times.length - 1]! >= 500 && times.length < 20) {
        times.push(at);
      }
    }
  });
  // body のない HTML の文書では、html の下を見る。
  observer.observe((document.body ?? (document.documentElement.localName === "html" ? document.documentElement : null)) as Node, { subtree: true, childList: true, characterData: true, characterDataOldValue: true, attributes: true, attributeOldValue: true, attributeFilter: ["hidden", "class", "style", "aria-hidden"] });
  (window as unknown as { __kikoriSwitches: typeof state }).__kikoriSwitches = state;
}

async function pauseSwitches(page: Page, paused: boolean): Promise<void> {
  await page
    .evaluate((value) => {
      const state = (window as unknown as { __kikoriSwitches?: { paused: boolean } }).__kikoriSwitches;
      if (state) state.paused = value;
    }, paused)
    .catch(() => undefined);
}

interface SwitchGroup {
  selector: string;
  text: string;
  times: number[];
  intervalMs: number;
  controls: string[];
}

/**
 * 記録した書き換えから、5 秒を過ぎても繰り返し切り替わる部分を返す。
 * 1.5 秒より後に切り替わった部分があり、5 秒より後の切り替わりがまだ見えていなければ、読み込みから 10 秒まで待つ。
 * 同じ親で、0.5 秒以上離れた 2 回以上の切り替わりがあり、そのうち 1 回が 5 秒より後のものだけを数える。
 * 撮り比べですでに報告した部分と重なるものは除く。見えていない部分も除く。
 */
async function findSwitching(page: Page, loadedAt: number, offset: number, reported: string[]): Promise<{ groups: SwitchGroup[]; total: number }> {
  const collect = (): Promise<{ candidates: boolean; groups: SwitchGroup[] }> =>
    page.evaluate(
      ({ offset, reported }) => {
        const state = (window as unknown as { __kikoriSwitches?: { log: Map<Element, number[]> } }).__kikoriSwitches;
        if (!state) return { candidates: false, groups: [] };
        const kikori = window.__kikori;
        const byParent = new Map<Element, number[]>();
        for (const [el, raw] of state.log) {
          const times = raw.map((t) => t + offset).filter((t) => t >= 1500);
          if (times.length > 0) byParent.set(el, times);
        }
        const reportedEls = reported.flatMap((sel) => {
          try {
            const el = document.querySelector(sel);
            return el ? [el] : [];
          } catch {
            return [];
          }
        });
        let candidates = false;
        const groups: SwitchGroup[] = [];
        const seen = new Set<Element>();
        for (const [el, times] of byParent) {
          if (!el.isConnected || !kikori.isVisible(el)) continue;
          if (reportedEls.some((r) => r.contains(el) || el.contains(r))) continue;
          const late = times.filter((t) => t >= 5000);
          if (times.length >= 2 && late.length >= 1) {
            if ([...seen].some((other) => other.contains(el) || el.contains(other))) continue;
            seen.add(el);
            const gaps = times.slice(1).map((t, i) => t - times[i]!);
            const region = kikori.flatClosest(el, "section, [role='region'], [aria-roledescription], aside, figure") ?? el;
            const controls = kikori
              .flatQuery(region, "button, [role='button']")
              .filter((b) => kikori.isVisible(b))
              .map((b) => kikori.nameOf(b))
              .filter((name) => name.length > 0)
              .slice(0, 6);
            groups.push({
              selector: kikori.describe(el).selector,
              text: kikori.squeeze(kikori.wordsOf(el), 80),
              times: times.slice(0, 6).map((t) => Math.round(t)),
              intervalMs: Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length),
              controls,
            });
          } else if (times.length >= 1) {
            candidates = true;
          }
        }
        return { candidates, groups };
      },
      { offset, reported },
    );
  let result = await collect().catch(() => ({ candidates: false, groups: [] as SwitchGroup[] }));
  // まだ 1 回しか切り替わっていない部分があれば、もう 1 回切り替わるかを待つ。
  while (result.candidates && Date.now() - loadedAt < SWITCH_WAIT_UNTIL_MS) {
    await page.waitForTimeout(Math.min(1000, SWITCH_WAIT_UNTIL_MS - (Date.now() - loadedAt)));
    result = await collect().catch(() => ({ candidates: false, groups: [] as SwitchGroup[] }));
  }
  return { groups: result.groups.slice(0, MAX_REPORTED), total: result.groups.length };
}

/** 2 つの範囲が重なるか、升目 1 つ分より近くにあるか。同じ内容でも、書き換わるたびに変わる範囲は少しずれる。 */
function sameSpot(a: Region, b: Region, margin = 16): boolean {
  return a.x < b.x + b.width + margin && b.x < a.x + a.width + margin && a.y < b.y + b.height + margin && b.y < a.y + a.height + margin;
}

export async function checkPresentation(options: PresentationOptions): Promise<CheckResult> {
  const viewport = { width: options.width ?? 1280, height: options.height ?? 720 };

  const looksAtMedia = isExperimental("media") && options.media !== false;
  // ストリーミング配信の一覧ファイルは、読み込みの途中で流れてくる。ページを読み込む前から見ておく。
  const beforeLoad = looksAtMedia ? async (page: Page): Promise<void> => watchStreams(page) : undefined;

  return withPage({ ...options, check: "presentation", viewport, mustStay: true, holdMoves: "note", ...(beforeLoad ? { beforeLoad } : {}) }, async (page) => {
    const loadedAt = Date.now();
    // 画面の撮り比べは 5 秒から 6.3 秒の間しか見ない。数秒おきに切り替わるカルーセルは、その間に変わらないことがある。
    // そこで、読み込みの直後から、要素の表示を切り替える書き換えを記録しておく。
    const switchesFrom = Date.now() - loadedAt;
    if (options.motion !== false) await page.evaluate(watchSwitches).catch(() => undefined);
    const findings: Finding[] = [];
    const notes: string[] = [];
    // 自動で再生するメディアの長さは、読み込みが進むまで分からない。読み込み中のものがあれば、少しだけ待つ。
    await page.evaluate(waitForAutoplayMedia, MEDIA_WAIT_MS).catch(() => undefined);
    // 画面の外の content-visibility: auto の区分は、中身の配置が仮の高さに押し込められている。測る間だけ描かせて、着いたときの配置で測る。
    // この書き換えは kikori のものなので、要素の切り替わりには記録しない。
    await pauseSwitches(page, true);
    await page.evaluate(renderSkippedContent).catch(() => undefined);
    const collect = (): Promise<StaticReport> => page.evaluate(collectStatic, MIN_TARGET);
    // 大きさの足りないターゲットを不適合にするときだけ、同じ行に読めない文字 (閉じた shadow root の中の文字) がないかを調べる。
    const readStatic = async (): Promise<StaticReport> => {
      const first = await collect();
      return [...first.smallTargets, ...first.crowdedTargets].some((target) => !target.doubt) ? rereadWithClosedRoots(page, first, collect) : first;
    };
    const report = await readStatic().finally(async () => {
      await page.evaluate(restoreSkippedContent).catch(() => undefined);
      await pauseSwitches(page, false);
    });
    // 3.3.4: 入力欄がなくても、保存したデータの削除や、支払いや注文を確定する操作は対象になる。
    const consequential = await page.evaluate(findConsequentialActions).catch(() => [] as ConsequentialAction[]);
    // 1.3.1: 見出しのように目立たせてあるのに、見出しとしてマークアップされていない文字の候補。
    // 見出しかどうかは見た目だけでは決められないので、候補があるときだけ判断待ちにする。指摘にはしない。
    const pseudoHeadings = await probePseudoHeadings(page);
    // レベル AAA の達成基準のうち、内容を読まないと決められないもの。対象になる内容があるときだけ判断待ちにする。指摘にはしない。
    // 文章の段落があれば 3.1.3 と 3.1.5、段落が続けば 2.4.10、略語の候補があれば 3.1.4、領域やアイコンや操作部品があれば 1.3.6。
    const fromContent = [...writingCriteria(await probeWriting(page)), ...(hasPurposeTargets(await probePurpose(page)) ? ["1.3.6"] : [])];
    // 3.1.1、3.1.2: lang 属性の言語と、文章の文字の種類が合わない箇所。決められないときは何も出さず、判断に任せる。
    const language = judgeLanguage(await probeLanguage(page));
    findings.push(...language.findings);
    notes.push(...language.notes);
    // 1.3.3: 形、色、大きさ、位置、音に触れている文章。感覚的な特徴だけで対象を示しているかは、文章を見ないと決められないので、要確認にする。
    const sensory = await page.evaluate(probeSensory);
    findings.push(...sensoryFindings(sensory.review));
    const sensoryCut = sensoryCutNote(sensory);
    if (sensoryCut) notes.push(sensoryCut);

    // 不適合と要確認は、別々に上限で切る。小さい順に並べたまま切ると、標準の部品の要確認が上限を埋めて、不適合が報告から落ちる。
    const smallFails = report.smallTargets.filter((target) => !target.doubt);
    const smallReviews = report.smallTargets.filter((target) => target.doubt);
    for (const target of smallFails.slice(0, MAX_REPORTED)) {
      findings.push(failure({ basis: "measured", confirmed: { size: [target.width, target.height], noException: !target.doubt } }, {
        sc: SC.targetSize,
        selector: target.selector,
        message: tr(`押せる範囲が ${target.width} × ${target.height}px で、${MIN_TARGET} × ${MIN_TARGET}px に届きません。padding や min-height で広げてください。`, `The target is ${target.width} × ${target.height}px, smaller than ${MIN_TARGET} × ${MIN_TARGET}px. Enlarge it with padding or min-height.`),
        details: { width: target.width, height: target.height, text: target.text },
      }));
    }
    for (const target of smallReviews.slice(0, MAX_REPORTED)) findings.push(targetException(SC.targetSize, target, MIN_TARGET));
    notes.push(...cutTargets(tr(`${MIN_TARGET}px に届かないターゲット`, `targets below ${MIN_TARGET}px`), smallFails.length, smallReviews.length));

    const crowdedFails = report.crowdedTargets.filter((target) => !target.doubt);
    const crowdedReviews = report.crowdedTargets.filter((target) => target.doubt);
    for (const target of crowdedFails.slice(0, MAX_REPORTED)) {
      findings.push(failure({ basis: "measured", confirmed: { size: [target.width, target.height], noException: !target.doubt } }, {
        sc: SC.targetSizeMinimum,
        selector: target.selector,
        message: tr(
          `押せる範囲が ${target.width} × ${target.height}px で、24 × 24px に届きません。隣の操作部品との間隔も足りないため、押し間違えやすくなっています。大きさか間隔を広げてください。`,
          `The target is ${target.width} × ${target.height}px, smaller than 24 × 24px, and it is too close to a neighbouring control for the spacing exception to apply. Enlarge it or add spacing.`,
        ),
        details: { width: target.width, height: target.height, text: target.text },
      }));
    }
    for (const target of crowdedReviews.slice(0, MAX_REPORTED)) findings.push(targetException(SC.targetSizeMinimum, target, 24));
    notes.push(...cutTargets(tr("24px に届かず間隔も足りないターゲット", "targets below 24px without enough spacing"), crowdedFails.length, crowdedReviews.length));

    const justified = report.textBlocks.filter((b) => b.justified);
    const tight = report.textBlocks.filter((b) => b.lineHeightRatio < 1.5);
    const long = report.textBlocks.filter((b) => b.charsPerLine > b.charLimit);
    // 両端揃えと行の高さは、要確認にする。1.4.8 が求めるのは、利用者が変えられる仕組みがあることで、
    // Understanding 1.4.8 によれば、その仕組みはブラウザが用意してもよい (G172)。両端揃えの失敗例 F88 も、仕組みがないときだけ不適合にする。
    // 仕組みの有無は、ページを見ただけでは決められない。ACT Rules などの公開されたテストスイートにも、これを不適合とするものはない。
    // 文の区切りを見分けられない言語では、文章の塊 (1 文より多い文章) かどうかも決められないので、そのことを書き添える。
    const unsure = (block: TextBlock): { note: string; doubt?: { doubt: "sentences" } } =>
      block.sentences === "unknown"
        ? {
            note: tr(
              "この言語では文の区切りを見分けられないため、文章の塊 (1 文より多い文章) かどうかを確かめていません。1 文だけなら、対象外です。",
              " Sentence boundaries cannot be told apart in this language, so whether this is a block of text (more than one sentence) was not confirmed. A single sentence is out of scope.",
            ),
            doubt: { doubt: "sentences" },
          }
        : { note: "" };
    for (const block of justified.slice(0, MAX_REPORTED)) {
      const { note, doubt } = unsure(block);
      findings.push({
        sc: SC.visualPresentation,
        severity: "review",
        selector: block.selector,
        message:
          tr(
            "文章が両端揃えになっています。単語や文字の間隔が不ぞろいになります。ページかブラウザに、利用者が左揃えに変えられる仕組みがあるか確認してください。仕組みがなければ不適合です (F88)。",
            "The text is justified, which makes the spacing between words and characters uneven. Check that users have a mechanism, in the page or in the browser, to change it to left alignment. Without one, this fails (F88).",
          ) + note,
        details: { text: block.text, ...doubt },
      });
    }
    for (const block of tight.slice(0, MAX_REPORTED)) {
      const { note, doubt } = unsure(block);
      findings.push({
        sc: SC.visualPresentation,
        severity: "review",
        selector: block.selector,
        message:
          tr(
            `行の高さが文字サイズの ${block.lineHeightRatio.toFixed(2)} 倍で、1.5 倍に届きません。ページかブラウザに、利用者が行の高さを 1.5 倍以上に変えられる仕組みがあるか確認してください。`,
            `Line height is ${block.lineHeightRatio.toFixed(2)} times the font size, below 1.5. Check that users have a mechanism, in the page or in the browser, to set it to at least 1.5.`,
          ) + note,
        details: { lineHeightRatio: Number(block.lineHeightRatio.toFixed(2)), text: block.text, ...doubt },
      });
    }
    for (const block of long.slice(0, MAX_REPORTED)) {
      findings.push({
        sc: SC.visualPresentation,
        severity: "review",
        selector: block.selector,
        message: tr(`1 行がおよそ ${Math.round(block.charsPerLine)} 文字で、目安の ${block.charLimit} 文字を超えています。利用者が幅を狭められるか、max-width の指定を確認してください。`, `A line holds roughly ${Math.round(block.charsPerLine)} characters, above the guideline of ${block.charLimit}. Check that users can narrow the text, or set a max-width.`),
        details: { charsPerLine: Math.round(block.charsPerLine), charLimit: block.charLimit, text: block.text },
      });
    }
    const groups = [
      [tr("両端揃え", "justified text"), justified],
      [tr("行の高さ", "line height"), tight],
      [tr("行の長さ", "line length"), long],
    ] as const;
    for (const [label, list] of groups) {
      if (list.length > MAX_REPORTED) {
        notes.push(tr(`${label}の指摘は ${list.length} 件あり、先頭の ${MAX_REPORTED} 件だけを報告しています。`, `${list.length} findings for ${label}; only the first ${MAX_REPORTED} are reported.`));
      }
    }

    notes.push(...cutNote("autocomplete 属性がない欄", "fields have no autocomplete attribute", report.missingAutocomplete.length));
    for (const input of report.missingAutocomplete.slice(0, MAX_REPORTED)) {
      findings.push({
        sc: SC.inputPurpose,
        severity: "review",
        selector: input.selector,
        message: tr(`利用者自身の情報 (${input.hint}) を入力する欄に見えますが、autocomplete 属性がありません。該当する場合は、対応する値を指定してください。`, `Looks like a field for the user's own information (${input.hint}) but has no autocomplete attribute. If so, set the matching value.`),
        details: { hint: input.hint, text: input.text },
      });
    }

    // 1.3.5: type と合わない autocomplete の値。
    // HTML は、autocomplete の値ごとに、使える欄の種類を決めている (HTML 5.2 の 4.10.18.7.1、表の Control group の列)。
    // たとえば tel は、type が text、search、tel の欄にだけ使える。type が email の欄に tel を指定すると、どちらかが欄の目的と合っていない。
    // 比べるのは、type そのものが目的を表す email と url の欄だけ。number や date の欄では、合わなくても値の形式の問題にとどまり、目的は伝わる。
    // 失敗例 F107 は、利用者自身の情報を入力する欄で、autocomplete の値が欄の目的と合わないことを、1.3.5 の失敗に挙げる。
    // ただし、不適合とは言い切れない。達成基準の対象は利用者自身の情報を入力する欄だけで、対象かどうかは機械的に分からない。
    // ACT ルール 73f2c2 も、値が欄の種類に合わなくても、ブラウザは自動入力をするとして、不適合にしない。そのため要確認にする。
    // https://www.w3.org/TR/2017/REC-html52-20171214/sec-forms.html#autofilling-form-controls-the-autocomplete-attribute
    // https://www.w3.org/WAI/WCAG22/Techniques/failures/F107
    // https://www.w3.org/WAI/standards-guidelines/act/rules/73f2c2/
    notes.push(...cutNote("autocomplete の値が type と合わない欄", "fields have an autocomplete value that does not match their type", report.mismatchedAutocomplete.length));
    for (const input of report.mismatchedAutocomplete.slice(0, MAX_REPORTED)) {
      findings.push({
        sc: SC.inputPurpose,
        severity: "review",
        selector: input.selector,
        message: tr(
          `type="${input.type}" の欄に、autocomplete="${input.autocomplete}" が指定されています。HTML の仕様では、${input.autocomplete} はこの種類の欄に使えません。type と autocomplete のどちらかが、欄の目的と合っていないようです。利用者自身の情報を入力する欄であれば、目的に合う値に直してください (失敗例 F107)。ほかの人の情報を入力する欄は、1.3.5 の対象になりません。`,
          `A field with type="${input.type}" has autocomplete="${input.autocomplete}". The HTML specification does not allow ${input.autocomplete} on this kind of control, so either the type or the autocomplete value does not seem to match what the field is for. If the field collects information about the user, set the value that matches its purpose (failure F107). A field for information about someone else is outside 1.3.5.`,
        ),
        details: { type: input.type, autocomplete: input.autocomplete, text: input.text },
      });
    }

    // 3.3.2: 欄を示す、画面に見える手がかりが、プレースホルダーだけの欄。
    // 3.3.2 の解説は、ラベルや説明を、利用者がいつでも見られるようにすることを求める (persistently available)。
    // プレースホルダーは、入力を始めると消える。axe が欄の名前を合格にしていても、それは支援技術に伝わる名前の話で、画面に見えるラベルとは別である。
    // ただし、不適合とは言い切れない。解説は、求めに応じて示すラベルや説明も認めている。離れた場所の文章が欄を示していることもある。そのため要確認にする。
    // https://www.w3.org/WAI/WCAG22/Understanding/labels-or-instructions.html
    notes.push(...cutNote("見える手がかりがプレースホルダーだけの欄", "fields have a placeholder as their only visible cue", report.placeholderOnly.length));
    for (const input of report.placeholderOnly.slice(0, MAX_REPORTED)) {
      findings.push({
        sc: SC.labelsOrInstructions,
        severity: "review",
        selector: input.selector,
        message: tr(
          `この欄を示す、画面に見える手がかりは、プレースホルダー (${input.placeholder}) だけのようです。プレースホルダーは、入力を始めると消えます。入力の途中でも見えるラベルか説明があるか、確認してください。axe が欄の名前を合格にしていても、それは支援技術に伝わる名前のことで、画面に見えるラベルがあることは示しません。`,
          `The only visible cue for this field seems to be its placeholder (${input.placeholder}). A placeholder disappears once the user starts typing. Check that a label or instruction stays visible while the field is being filled in. A pass from axe for the field's name is about the name given to assistive technology and does not show that a visible label exists.`,
        ),
        details: { placeholder: input.placeholder },
      });
    }
    if (report.placeholderUnexamined > 0) {
      notes.push(
        tr(
          `プレースホルダーのある欄のうち ${report.placeholderUnexamined} 個は、周りの文章を調べきれなかったので、見える手がかりがあるかを確かめていません。`,
          `For ${report.placeholderUnexamined} fields with a placeholder, the surrounding text could not be examined in full, so whether they have another visible cue was not checked.`,
        ),
      );
    }

    // 動きの検査では、利用者が動きを減らす設定にしていない状態を基準にする。
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.waitForTimeout(100);
    const moving = await page.evaluate(collectMoving);

    // 宣言のない動き (スクリプトによる書き換え、動画、GIF、canvas) は、画面を撮り比べて見つける。
    // 2.2.2 が問題にするのは 5 秒を超えて続く動きなので、読み込みから 5 秒が過ぎるのを待つ。
    // 変わった範囲と、続けて見たときにもう一度変わったかどうか。
    const regions: { region: Region; repeated: boolean }[] = [];
    const declared = moving.map((m) => m.selector);
    /** 撮り比べの間に、止めた文書とは別のものを利用者が見ることになっていたか */
    let heldWhileWatching = false;
    if (options.motion === false) {
      notes.push(
        tr(
          "motion に false が指定されたため、画面の撮り比べは行っていません。スクリプト、動画、GIF、canvas による動きは、2.2.2 の検査に含まれていません。そのため、2.2.2 は確かめたことにしていません。",
          "motion was set to false, so screenshots were not compared. Motion made by scripts, videos, GIFs and canvas is not covered by the 2.2.2 check, so 2.2.2 is not counted as checked.",
        ),
      );
    } else {
      await page.waitForTimeout(Math.max(0, MOTION_AFTER_MS - (Date.now() - loadedAt)));
      // 画面を撮る間は、撮影のためにページへ加える書き換えが混ざるので、切り替わりの記録を止める。この間の切り替わりは、撮り比べが見る。
      await pauseSwitches(page, true);
      const first = { regions: await watchMotion(page) };
      // 1 回変わっただけでは、動き続けているとは言えない。遅れて出る通知や、遅れて読み込まれる書体は、1 回変わって止まる。
      // 変わった範囲があるときだけ、同じ長さでもう一度見て、同じ場所がまた変わるかを確かめる。変わらないページでは、時間は延びない。
      // 宣言から見つけたアニメーションだけが動いているページでも、延びない。
      const unexplained = first.regions.length > 0 && (await page.evaluate(locateMotion, { regions: first.regions.slice(0, MAX_REGIONS), declared })).length > 0;
      let again: Region[] = [];
      if (unexplained) {
        await page.waitForTimeout(MOTION_SETTLE_MS);
        again = await watchMotion(page);
      }
      for (const region of first.regions) regions.push({ region, repeated: again.some((later) => sameSpot(region, later)) });
      // 同じ要素に両方の範囲があるときは、繰り返し変わったほうを報告する。
      regions.sort((a, b) => Number(b.repeated) - Number(a.repeated));
      await pauseSwitches(page, false);
      // 時間切れで読み込み直すページのように、ここまでに移動を止めていたら、利用者が見る動きとは違うものを撮っている。
      // 止めた文書で動きが止まっていれば、指摘は出ない。それを「問題なし」とは言えないので、2.2.2 を調べた達成基準に数えず、補足に残す。
      heldWhileWatching = (await holdNavigations(page)).attempts.length > 0;
      if (heldWhileWatching) {
        notes.push(
          tr(
            "画面を撮り終える前に、ページが自分から別の文書へ移ろうとしました。移動は止めたので、移った先の動きと、読み込み直したあとに続く動きは、2.2.2 の検査に含まれていません。指摘がなくても、2.2.2 は調べた達成基準に数えていません。",
            "Before the last screenshot was taken, the page tried to move to another document by itself. The move was held back, so motion on the destination, and motion that goes on after a reload, are not covered by the 2.2.2 check. Even with no finding, 2.2.2 is not counted as checked.",
          ),
        );
      }
    }
    const watched = regions.slice(0, MAX_REGIONS);
    if (regions.length > MAX_REGIONS) {
      notes.push(
        tr(
          `画面の撮り比べで変わった範囲は ${regions.length} 個あり、繰り返し変わったものを先にして、${MAX_REGIONS} 個だけを要素に結び付けて調べています。`,
          `Comparing screenshots found ${regions.length} changed areas; only ${MAX_REGIONS} of them, repeated changes first, were traced to elements.`,
        ),
      );
    }
    const undeclared = await page.evaluate(locateMotion, { regions: watched.map((item) => item.region), declared });
    notes.push(...cutNote("宣言のない動きのある部分", "parts move without a declared animation", undeclared.length));
    for (const el of undeclared.slice(0, MAX_REPORTED)) {
      const repeated = watched[el.index]?.repeated === true;
      findings.push({
        sc: SC.pauseStopHide,
        severity: "review",
        selector: el.selector,
        message: repeated
          ? tr(
              "読み込みから 5 秒を過ぎても、この部分の表示が変わり続けています。ほかの内容と並んで表示される場合は、一時停止、停止、非表示のいずれかの手段があるか確認してください。",
              "This part of the page is still changing more than 5 seconds after load. If it is shown alongside other content, check that it can be paused, stopped or hidden.",
            )
          : tr(
              "読み込みから 5 秒を過ぎたあとに、この部分の表示が 1 回変わりました。続けて 1.3 秒見た間は、変わっていません。遅れて出る通知のように、1 回変わって止まる表示は、2.2.2 の対象になりません。数秒おきに切り替わる内容であれば、一時停止、停止、非表示のいずれかの手段があるか確認してください。",
              "This part of the page changed once more than 5 seconds after load, and did not change again during the 1.3 seconds that followed. A display that changes once and then stays, such as a notice that appears late, is outside 2.2.2. If the content switches every few seconds, check that it can be paused, stopped or hidden.",
            ),
        details: { detectedBy: "frames", repeated, tag: el.tag, region: el.region, text: el.text },
      });
    }

    // 撮り比べで見つからなかった、間隔の長い切り替わり。
    if (options.motion !== false && !heldWhileWatching) {
      const reported = findings.filter((f) => f.sc.id === "2.2.2").map((f) => f.selector);
      const switching = await findSwitching(page, loadedAt, switchesFrom, reported);
      notes.push(...cutNote("切り替わり続ける部分", "parts keep switching", switching.total));
      for (const group of switching.groups) {
        findings.push({
          sc: SC.pauseStopHide,
          severity: "review",
          selector: group.selector,
          message: tr(
            `この部分の中身が、読み込みから 5 秒を過ぎても、約 ${(group.intervalMs / 1000).toFixed(1)} 秒ごとに切り替わっています。ほかの内容と並んで表示される場合は、一時停止、停止、非表示のいずれかの手段があるか確認してください。${group.controls.length > 0 ? `近くにある操作: ${group.controls.join("、")}` : ""}`,
            `The content of this part is still switching about every ${(group.intervalMs / 1000).toFixed(1)} seconds more than 5 seconds after load. If it is shown alongside other content, check that it can be paused, stopped or hidden.${group.controls.length > 0 ? ` Controls nearby: ${group.controls.join(", ")}` : ""}`,
          ),
          details: { detectedBy: "switches", switchesAtMs: group.times, intervalMs: group.intervalMs, controls: group.controls, text: group.text },
        });
      }
    }

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForTimeout(100);
    const stillMoving = new Set((await page.evaluate(collectMoving)).map((m) => m.selector));
    notes.push(...cutNote("自動で動くアニメーション", "animations start automatically", moving.length));
    for (const el of moving.slice(0, MAX_REPORTED)) {
      const respects = !stillMoving.has(el.selector);
      findings.push({
        sc: SC.pauseStopHide,
        severity: "review",
        selector: el.selector,
        message: tr(`${el.durationMs === null ? "終わりのない" : `${Math.round(el.durationMs / 1000)} 秒続く`}アニメーションが自動で動いています。ほかの内容と並んで表示される場合は、一時停止、停止、非表示のいずれかの手段が必要です。`, `${el.durationMs === null ? "An endless animation" : `An animation lasting ${Math.round(el.durationMs / 1000)} seconds`} starts automatically. If it is shown alongside other content, a way to pause, stop or hide it is required.`),
        details: { detectedBy: "declared", durationMs: el.durationMs, stopsWithReducedMotion: respects, text: el.text },
      });
    }

    // 動画と音声は、動きを撮り比べたあとで調べる。位置を動かすので、先に行うと動きとして写る。
    // 1.4.2: 自動で再生される音。controls 属性があれば、利用者は止められるので指摘しない。
    const unstoppable = report.autoplay.filter((item) => !item.hasControls);
    // 動画は音を含まないことがある。音声トラックの有無と、無音かどうかを確かめる。
    // メディアの検査を有効にしていなければ、自動で再生される動画だけを調べる。ほかの動画と音声には触れない。
    const loud = unstoppable.filter((item) => item.tag === "video").map((item) => item.selector);
    const mediaReport = looksAtMedia ? await probeMedia(page) : loud.length > 0 ? await probeMedia(page, loud) : null;
    findings.push(...audioControlFindings(unstoppable, mediaReport?.media ?? []));

    const media = looksAtMedia && mediaReport ? judgeMedia(mediaReport) : null;
    const mediaInShadow = (mediaReport?.inShadowRoots ?? 0) > 0 || mediaReport?.shadowUnknown === true;
    if (media) {
      findings.push(...media.findings);
      notes.push(...media.notes);
    } else if (isExperimental("media") && report.hasMedia) {
      notes.push(tr("media に false が指定されたため、動画と音声の字幕や代替は調べていません。", "media was set to false, so captions and alternatives for video and audio were not checked."));
    }

    // 3.3.2: 欄に見えるラベルや説明があるか、それが何を入力するかを示しているかは、見た目と文脈で決まる。
    // 値を入力する欄があるときは判断待ちにする。指摘にはしない。
    // 有効にしていない実験的な検査だけが調べる範囲のうち、このページにあるもの。達成基準の一覧で、補足になる。
    const gaps = [
      // 1.4.8 の 5 つの条件のうち、機械で見ているのは、両端揃え、行の高さ、行の長さだけ。残りは補足に残す。
      {
        id: "1.4.8",
        feature: "presentation",
        what: tr(
          "1.4.8 のうち、両端揃え、行の高さ、行の長さだけを調べました。前景と背景の色を利用者が選べるか、段落の間隔が行の間隔の 1.5 倍以上にできるか、200% に拡大したときに横へスクロールせずに読めるかは、調べていません。",
          "For 1.4.8, only justified text, line height and line length were looked at. Whether users can select the foreground and background colors, whether paragraph spacing can be at least 1.5 times the line spacing, and whether text resized to 200% can be read without scrolling horizontally were not looked at.",
        ),
      },
      // media は、収録済みの動画と音声では字幕などを調べ、生配信かどうかも確かめる。1.2.4 と 1.2.9 は、生配信だけが対象になる。
      ...(report.hasMediaElements
        ? [
            ...unexamined("media", ["1.2.1", "1.2.2", "1.2.3", "1.2.5", "1.2.8"], "動画と音声の字幕、音声解説、代替は、調べていません。", "Captions, audio description and alternatives for video and audio were not looked at."),
            ...unexamined("media", ["1.2.4", "1.2.9"], "動画と音声が生配信かどうかは、調べていません。", "Whether video and audio are live streams was not looked at."),
          ]
        : []),
      // media を有効にしていても、この呼び出しで media に false が渡されたときは、調べていない。そのことを補足に残す。
      ...(report.hasMediaElements && isExperimental("media") && !looksAtMedia
        ? ["1.2.1", "1.2.2", "1.2.3", "1.2.4", "1.2.5", "1.2.8", "1.2.9"].map((id) => ({
            id,
            feature: "media",
            what: tr("media に false が指定されたため、動画と音声は調べていません。", "media was set to false, so video and audio were not looked at."),
          }))
        : []),
      // 1.4.2 は、この文書の video と audio で調べる。iframe の中の自動再生は、どの検査も見ていないので、補足に残す。
      ...(report.hasTopLevelMedia && report.hasFrame
        ? [
            {
              id: "1.4.2",
              feature: "presentation",
              what: tr("iframe の中で自動で再生される音は、調べていません。", "Sound that plays automatically inside iframes was not looked at."),
            },
          ]
        : []),
      ...(report.hiddenPurposeFields > 0
        ? [
            {
              id: "1.3.5",
              feature: "presentation",
              what: tr(
                `利用者自身の情報を入力する欄に見えて autocomplete 属性のない欄が、ほかに ${report.hiddenPurposeFields} 個あります。読み込んだときに見えていなかったので、指摘にはしていません。閉じたダイアログや、あとの段階で現れる欄なら、表示した状態で確かめてください。`,
                `${report.hiddenPurposeFields} more fields look like fields for the user's own information and have no autocomplete attribute. They were not visible at load, so they are not reported. If they appear later, in a dialog or a further step, check them once they are shown.`,
              ),
            },
          ]
        : []),
      ...(report.hasSubmittableForms
        ? unexamined("form-errors", ["3.3.1", "3.3.3", "3.3.4", "3.3.6", "4.1.3"], "フォームを送信したときのエラーの示し方は、調べていません。", "How errors are shown when a form is submitted was not looked at.")
        : []),
      ...(report.hasScripts
        ? [
            ...unexamined("time-limits", ["2.2.1", "2.2.3"], "スクリプトによる時間制限は、探していません。", "Time limits set by scripts were not looked for."),
            // 画面の撮り比べは、間隔の長い書き換わりを見逃すことがある。
            ...unexamined("extra-reviews", ["2.2.2"], "5 秒を過ぎても続く文字の書き換わりは、数えていません。", "Text that is still being rewritten after 5 seconds was not counted."),
          ]
        : []),
      ...(report.hasJapanese
        ? [
            ...unexamined("ja-reading", ["1.3.2"], "日本語の文章の、読み上げで崩れやすい書き方は、探していません。", "Ways of writing Japanese text that break when read aloud were not looked for."),
            ...unexamined("ja-reading", ["3.1.6"], "読みが複数ある日本語の語は、探していません。", "Japanese words with more than one reading were not looked for."),
          ]
        : []),
    ];
    // 3.3.5: ラベルだけで入力のしかたが分かるか、ヘルプが足りているかも、内容を見て決める。値を入力する欄があるときに判断待ちにする。
    const needsJudgment = [...(pseudoHeadings.total > 0 ? ["1.3.1"] : []), ...(report.hasInputFields ? ["3.3.2", "3.3.5"] : []), ...(consequential.length > 0 ? ["3.3.4"] : []), ...(media?.needsJudgment ?? []), ...fromContent];
    return {
      check: "presentation",
      url: options.url,
      viewport,
      summary: summarize(findings),
      findings,
      // 画面を撮り比べなかったとき (motion: false) は、宣言のない動きを見ていないので、2.2.2 を確かめたことにしない。
      checked: ["1.4.8", ...(heldWhileWatching || options.motion === false ? [] : ["2.2.2"]), "2.5.5", "2.5.8", ...(report.hasTopLevelMedia ? ["1.4.2"] : []), ...(report.hasVisibleNativeFields && report.hiddenPurposeFields === 0 ? ["1.3.5"] : [])],
      // 音声や映像を埋め込む要素、入力欄がなければ、それぞれに関する達成基準は該当しないと推定する。
      // 1.4.2 は除く。スクリプトは、要素を置かずに音を鳴らせる (new Audio() や Web Audio API)。
      inapplicable: [
        // media の検査が、閉じた shadow root の中にメディアを数えたか、中を確かめられなかったときも、該当しないとは推定しない。
        ...(report.hasMedia ? (media?.inapplicable ?? []) : mediaInShadow ? [] : ["1.2.1", "1.2.2", "1.2.3", "1.2.4", "1.2.5", "1.2.6", "1.2.7", "1.2.8", "1.2.9", "1.4.7"]),
        ...(report.hasFormControls || report.hasFrame ? [] : ["1.3.5", "3.3.1", "3.3.3", "3.3.5", ...(consequential.length > 0 ? [] : ["3.3.4", "3.3.6"])]),
        // 送信ボタンだけのように、値を入力する欄がなければ、ラベルや説明を求める欄もない。iframe の中の欄は見えないので、該当なしにしない。
        ...(report.hasInputFields || report.hasFrame ? [] : ["3.3.2"]),
      ],
      ...(needsJudgment.length > 0 ? { needsJudgment } : {}),
      ...(gaps.length > 0 ? { unexamined: gaps } : {}),
      data: {
        hasMedia: report.hasMedia,
        hasFormControls: report.hasFormControls,
        hasInputFields: report.hasInputFields,
        ...(consequential.length > 0 ? { consequentialActions: consequential } : {}),
        ...(pseudoHeadings.total > 0 ? { headingCandidates: pseudoHeadings.candidates, headingCandidatesTotal: pseudoHeadings.total, bodyText: pseudoHeadings.baseline } : {}),
      },
      ...(notes.length > 0 ? { notes } : {}),
    };
  });
}

/** 指摘を上限で切ったときの注記。切っていなければ、何も返さない。 */
function cutNote(ja: string, en: string, total: number): string[] {
  return total > MAX_REPORTED ? [tr(`${ja}は ${total} 件あり、先頭の ${MAX_REPORTED} 件だけを報告しています。`, `${total} ${en}; only the first ${MAX_REPORTED} are reported.`)] : [];
}

/** ターゲットの指摘を上限で切ったときの注記。不適合と要確認は、別々に小さい順で上限まで報告する。 */
function cutTargets(what: string, fails: number, reviews: number): string[] {
  const notes: string[] = [];
  if (fails > MAX_REPORTED) notes.push(tr(`${what}のうち、不適合は ${fails} 件あり、小さい順に ${MAX_REPORTED} 件だけを報告しています。`, `Of the ${what}, ${fails} are failures; only the ${MAX_REPORTED} smallest are reported.`));
  if (reviews > MAX_REPORTED) notes.push(tr(`${what}のうち、要確認は ${reviews} 件あり、小さい順に ${MAX_REPORTED} 件だけを報告しています。`, `Of the ${what}, ${reviews} are review items; only the ${MAX_REPORTED} smallest are reported.`));
  return notes;
}

/**
 * 大きさが足りないが、達成基準の例外にあたるかもしれないターゲットの指摘。2.5.5 と 2.5.8 には同じ例外がある。
 * User Agent Control: ターゲットの大きさをブラウザが決めていて、作成者が変えていない。
 * Equivalent: 同じ機能を、大きさを満たす別の部品でも使える。同じ機能かどうかは機械では決められないので、人が確かめる。
 */
function targetException(sc: Finding["sc"], target: SmallTarget, need: number): Finding {
  const size = `${target.width} × ${target.height}px`;
  const message =
    target.doubt === "user-agent-control"
      ? tr(
          `押せる範囲が ${size} で、${need} × ${need}px に届きません。ただし、ブラウザ標準の部品で、作成者が大きさを変えた形跡がありません。この場合は達成基準の例外 (ユーザーエージェントによる制御) にあたるので、大きさを変えていないことを確認してください。`,
          `The target is ${size}, smaller than ${need} × ${need}px. It is a control of the browser, though, and nothing shows that the author changed its size. That is an exception of the criterion (user agent control), so check that its size is not modified.`,
        )
      : target.doubt === "clipped"
        ? tr(
            `見えている押せる範囲が ${size} で、${need} × ${need}px に届きません。要素の箱は届いていますが、祖先の overflow: hidden か clip、または contain: paint に切り取られています。隠れた部分は押せません。隠れた部分がスクロールや操作で見えるようになるか、見えている部分だけで押すことになるかを確認してください。`,
            `The visible part of the target is ${size}, smaller than ${need} × ${need}px. Its box is large enough, but an ancestor with overflow: hidden or clip, or with contain: paint, cuts it off, and the hidden part cannot be pointed at. Check whether the hidden part comes into view by scrolling or another action, or whether users have only the visible part to press.`,
          )
        : target.doubt === "pseudo-element"
        ? tr(
            `押せる範囲が ${size} で、${need} × ${need}px に届きません。ただし、絶対配置の疑似要素 (::before か ::after) が、押せる範囲を広げているとみられます。広げた範囲が ${need} × ${need}px に届き、そのすべてが押せるかを確かめられませんでした (画面の外にある、ほかの要素に覆われている、transform がかかっている、位置を読めないなど)。広げた範囲を押して、この部品が動くか確認してください。`,
            `The target is ${size}, smaller than ${need} × ${need}px. An absolutely positioned pseudo-element (::before or ::after) seems to enlarge the area that can be pressed, though. Whether the enlarged area reaches ${need} × ${need}px and all of it can be pressed could not be confirmed (it is off screen, covered by another element, transformed, or its position could not be read). Press the enlarged area and check that it activates this control.`,
          )
        : target.doubt === "inline"
        ? tr(
            `押せる範囲が ${size} で、${need} × ${need}px に届きません。ただし、文章と同じ行の並びに置かれています。文や文章の塊の中にあれば、達成基準の例外 (Inline) にあたります。項目の隣のボタンのように、文の中とは言えない置き方かもしれないので、確認してください。`,
            `The target is ${size}, smaller than ${need} × ${need}px. It sits in the same line as text, though. If it is in a sentence or block of text, that is an exception of the criterion (inline). It may instead sit next to text without being part of a sentence, like a button beside a list item, so check it.`,
          )
        : target.doubt === "inline-neighbour"
        ? tr(
            `押せる範囲が ${size} で、${need} × ${need}px に届きません。中心に置いた直径 ${need}px の円が、文章の中のリンク (${target.neighbour ?? "不明"}) に重なります。ほかのターゲットとの間隔は足りています。文章の中のリンクを、間隔を測る相手に数えるかは、達成基準の書き方から決めきれません。押し間違えのおそれがないか確認してください。`,
            `The target is ${size}, smaller than ${need} × ${need}px. A circle of ${need}px diameter centred on it overlaps a link inside a sentence (${target.neighbour ?? "unknown"}). It is spaced well enough from other targets. Whether a link inside a sentence counts as a neighbour for the spacing exception cannot be settled from the wording of the criterion, so check that the two are not easily mistaken for each other.`,
          )
        : target.doubt === "inactive"
        ? tr(
            `押せる範囲が ${size} で、${need} × ${need}px に届きません。ただし、aria-disabled が付いています。操作を受け付けない部品は、2.5.8 と 2.5.5 の対象になるとは言い切れません。まだ押せるなら、大きさが足りているか確認してください。`,
            `The target is ${size}, smaller than ${need} × ${need}px. It has aria-disabled, though. A component that does not accept input cannot be said to be a target of 2.5.8 or 2.5.5. If it can still be pressed, check that it is large enough.`,
          )
        : tr(
            `押せる範囲が ${size} で、${need} × ${need}px に届きません。ただし、同じ機能とみられる、大きさを満たす部品 (${target.equivalent ?? "不明"}) がページにあります。同じ機能なら達成基準の例外 (同等のもの) にあたるので、2 つが同じ機能かどうかを確認してください。`,
            `The target is ${size}, smaller than ${need} × ${need}px. The page has another control that seems to do the same and is large enough, though (${target.equivalent ?? "unknown"}). If the two do the same, that is an exception of the criterion (equivalent), so check that they do.`,
          );
  return {
    sc,
    severity: "review",
    selector: target.selector,
    message,
    details: {
      width: target.width,
      height: target.height,
      text: target.text,
      doubt: target.doubt,
      ...(target.equivalent ? { equivalent: target.equivalent } : {}),
      ...(target.neighbour ? { neighbour: target.neighbour } : {}),
    },
  };
}

/**
 * 疑似要素で広げた押せる範囲。rect は要素の箱と疑似要素を合わせた範囲。sure は、そのすべてが押せると確かめられたか。
 * unknown は、疑似要素の位置か大きさを読めなかったか。
 */
type PseudoHit = { rect: DOMRect; sure: boolean; unknown: boolean };

/** renderSkippedContent が変えたもの。元に戻すときに使う。 */
interface RenderedContent {
  /** 目印の属性を付けた要素 */
  marked: Element[];
  /** スタイルシートを足した文書と shadow root */
  roots: (Document | ShadowRoot)[];
  sheet: CSSStyleSheet;
  /** style 属性を書き換えた要素、もとの属性の文字 (属性がなければ null)、もとの指定 */
  inline: { el: Element; before: string | null; style: CSSStyleDeclaration; own: [name: string, value: string, priority: string][] }[];
}

/**
 * ブラウザ側で実行する。content-visibility: auto の要素の中身を描かせる。restoreSkippedContent で元に戻す。
 *
 * 画面から離れた content-visibility: auto の要素は、中身を描かず、contain-intrinsic-size の仮の大きさになる。中の要素の位置は本来の配置のままなので、
 * 仮の箱の外へはみ出し、切り取られて押せないものや、次の区分の部品に重なるものに見える。利用者がそこへ着いたときには描かれるので、その配置で測る。
 * content-visibility: hidden は、着いても描かれないので変えない。
 *
 * style 属性は、なるべく書き換えない。ブラウザが属性の文字を書き直すので、[style*="..."] のようにその文字を選ぶスタイルが外れ、ページの見た目が変わる。
 */
export function renderSkippedContent(): void {
  const MARK = "data-kikori-render";
  const sheet = new CSSStyleSheet();
  const changed: RenderedContent = { marked: [], roots: [], sheet, inline: [] };
  // 途中で失敗しても戻せるように、変える前に置いておく。
  (window as unknown as { __kikoriRendered?: RenderedContent }).__kikoriRendered = changed;
  // フォームに style や setAttribute という名前の欄があると、同じ名前のメソッドが隠れる。プロトタイプから呼ぶ。
  const set = (el: Element, name: string, value: string): void => Element.prototype.setAttribute.call(el, name, value);
  const skipped = window.__kikori.queryAll("*").filter((el) => getComputedStyle(el).contentVisibility === "auto");
  /** 描いている間の contain ごとの、目印の番号 */
  const kinds: string[] = [];
  for (const el of skipped) {
    // 描いている間の content-visibility: auto は、layout、style、paint の containment をかける。中身をその箱で切り取る働きは残す。
    const own = getComputedStyle(el).contain;
    const contain = new Set([...(own === "none" ? [] : own.split(/\s+/)), "layout", "style", "paint"]);
    if (contain.delete("strict")) contain.add("size");
    contain.delete("content");
    const value = [...contain].join(" ");
    if (!kinds.includes(value)) kinds.push(value);
    set(el, MARK, String(kinds.indexOf(value)));
    changed.marked.push(el);
    const root = el.getRootNode();
    if ((root instanceof Document || root instanceof ShadowRoot) && !changed.roots.includes(root)) changed.roots.push(root);
  }
  // 層の中の !important は、層の外の !important より優先される。ページのスタイルの詳細度に負けない。
  // ページが先に宣言した層の !important には負ける。その区分は描かれないまま残り、切り取られたターゲットは要確認になる (doubt: "clipped")。
  sheet.replaceSync(`@layer kikori-render { ${kinds.map((value, i) => `[${MARK}="${i}"] { content-visibility: visible !important; contain: ${value} !important }`).join(" ")} }`);
  for (const root of changed.roots) root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
  // style 属性の !important には、スタイルシートでは勝てない。属性がそう指定している要素だけは属性を書き換え、もとの文字をそのまま戻す。
  for (const el of skipped) {
    // 属性の文字を書き換える方法は、インラインのスタイルを禁じる Content-Security-Policy に止められるので、スタイルの指定から変える。
    const proto = el instanceof SVGElement ? SVGElement.prototype : HTMLElement.prototype;
    const style = Object.getOwnPropertyDescriptor(proto, "style")?.get?.call(el) as CSSStyleDeclaration;
    if (style.getPropertyPriority("content-visibility") !== "important") continue;
    const names = ["content-visibility", "contain"];
    changed.inline.push({ el, before: Element.prototype.getAttribute.call(el, "style"), style, own: names.map((name) => [name, style.getPropertyValue(name), style.getPropertyPriority(name)]) });
    style.setProperty("content-visibility", "visible", "important");
    style.setProperty("contain", kinds[Number(Element.prototype.getAttribute.call(el, MARK))] ?? "none", "important");
  }
}

/** ブラウザ側で実行する。renderSkippedContent が変えた指定を、元に戻す。 */
export function restoreSkippedContent(): void {
  const holder = window as unknown as { __kikoriRendered?: RenderedContent };
  const changed = holder.__kikoriRendered;
  if (!changed) return;
  for (const { el, before, style, own } of changed.inline) {
    for (const [name, value, priority] of own) style.setProperty(name, value, priority);
    // ブラウザが書き直した属性の文字も、もとに戻す。同じなら触らない。禁じられたページで書き直すと、スクリプトが付けた指定が外れるため。
    if (before === null) Element.prototype.removeAttribute.call(el, "style");
    else if (Element.prototype.getAttribute.call(el, "style") !== before) Element.prototype.setAttribute.call(el, "style", before);
  }
  for (const root of changed.roots) root.adoptedStyleSheets = root.adoptedStyleSheets.filter((sheet) => sheet !== changed.sheet);
  for (const el of changed.marked) Element.prototype.removeAttribute.call(el, "data-kikori-render");
  delete holder.__kikoriRendered;
}

/** 同じ行に並ぶ文章の文字の有無。"unread" は、読めない文字 (閉じた shadow root の中の文字) だけがあり、文章かどうかを決められないこと。 */
type LooseText = "text" | "unread" | false;

/** ブラウザ側で実行する。外側の変数は参照できない。 */
function collectStatic(minTarget: number): StaticReport {
  const kikori = window.__kikori;
  const INTERACTIVE =
    'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [role="menuitem"], [tabindex]:not([tabindex="-1"])';

  /** 行の中に並ぶ要素か。display が inline のものは、祖先の行に並ぶ。display: contents のものは箱を持たず、中身が祖先の行に並ぶ。 */
  const flowsInLine = (node: Element): boolean => ["inline", "contents"].includes(getComputedStyle(node).display);
  /** 行を作る、最も近い祖先。inline の祖先 (em、span など) は通り抜ける。 */
  const lineBox = (node: Element): Element | null => {
    let cur = kikori.flatParent(node);
    while (cur && flowsInLine(cur)) cur = kikori.flatParent(cur);
    return cur;
  };
  /**
   * 文章の中に置かれているか (Inline の例外)。行を作る祖先の中に、この要素の外の文字があり、その文字が同じ行の並びに入っているかで決める。
   * <p>文 <em><a>リンク</a></em> 文</p> のように、リンクを em などで包んでも、文章の中にある。
   * ほかの操作部品の中の文字は、文章に数えない。ボタンが並ぶだけの場所のリンクを、文章の中とみなさないため。
   * 部品 (カスタム要素) が開いた shadow root に描く文字も、同じ行に並べば文章に数える。閉じた shadow root の文字は読めないので、"unread" にする。
   * この要素自身の文字も操作部品の中の文字なので、答えは行を作る祖先ごとに決まる。祖先ごとに 1 度だけ調べる。
   */
  const looseText = new Map<Element, LooseText>();
  /** 行を作る祖先ごとに、見つけた文章の文字。行の高さを測るのに使う。 */
  const looseNodes = new Map<Element, Node>();
  /** 行を作る祖先の中で、同じ行の並びに入る文章の文字を 1 つ探す。skip の要素の中の文字は数えない。読めない文字しかなければ "unread" を返す。 */
  const looseTextIn = (box: Element, skip: readonly Element[]): Text | "unread" | null => {
    if (skip.some((each) => kikori.flatContains(each, box))) return null;
    const closed = window.__kikoriClosedRoots?.text;
    let unread = closed?.has(box) === true;
    const visit = (parent: Element): Text | null => {
      for (const node of kikori.flatChildren(parent)) {
        if (node instanceof Text && node.data.trim() !== "") return node;
        // 操作部品の中の文字と、入れ子のブロック (別の段落など) の中の文字は、同じ行の並びの文章に入らない。
        if (!(node instanceof Element) || node.matches(INTERACTIVE) || skip.includes(node) || !flowsInLine(node)) continue;
        if (closed?.has(node)) unread = true;
        const found = visit(node);
        if (found) return found;
      }
      return null;
    };
    return visit(box) ?? (unread ? "unread" : null);
  };
  const inSentence = (el: Element): LooseText => {
    const box = lineBox(el);
    if (!box) return false;
    let known = looseText.get(box);
    if (known === undefined) {
      const found = looseTextIn(box, []);
      if (found instanceof Text) looseNodes.set(box, found);
      known = found instanceof Text ? "text" : found === "unread" && "unread";
      looseText.set(box, known);
    }
    return known;
  };

  // --- 2.5.5 と 2.5.8 の例外 (User Agent Control、Equivalent) ---
  // 作成者のスタイルシートが届かない場所。ブラウザ標準の部品の、もとの大きさを知るのに使う。
  // Shadow DOM の中には、ページのスタイルシートの規則が届かない。入れ物の指定を all: initial で戻すので、
  // 継承される指定も届かない。入れ物は独自の要素名にし、指定に !important を付ける。そのため、div { zoom: 1.5 !important } や
  // html > div { display: none !important } のようなページの規則も、入れ物には届かない。html の子に置くので、html の拡大率はページと同じになる。
  // HTML の文字列を渡さずに DOM の操作だけで作るので、Trusted Types を強制するページでも作れる。
  // undefined はまだ作っていない、null は作れなかった。
  let reference: ShadowRoot | null | undefined;
  let referenceHost: HTMLElement | null = null;
  const referenceRoot = (): ShadowRoot | null => {
    if (reference !== undefined) return reference;
    reference = null;
    try {
      const host = document.createElement("kikori-size-reference");
      host.setAttribute("aria-hidden", "true");
      host.style.cssText = ["all:initial", "display:block", "position:fixed", "left:-10000px", "top:0", "visibility:hidden", "zoom:1", "transform:none"]
        .map((declaration) => `${declaration} !important`)
        .join(";");
      document.documentElement.append(host);
      referenceHost = host;
      reference = host.attachShadow({ mode: "closed" });
    } catch {
      reference = null;
    }
    return reference;
  };
  /** 大きさに関わる属性。もとの大きさを比べる部品に、これだけを写す。 */
  const SIZE_ATTRIBUTES = ["type", "size", "multiple", "rows", "cols", "min", "max", "step", "value", "checked"];
  /** 書字の向き。縦書きでは標準の部品も幅と高さが入れ替わるので、比べる部品に写す。 */
  const WRITING = ["writing-mode", "direction", "text-orientation"];
  /**
   * 作成者の指定なしに描いたときの大きさ。layout は拡大や変形の前の大きさ (offsetWidth と offsetHeight)、
   * rendered は描かれた大きさ。sameStyle は、appearance と、要素自身の zoom、transform、scale が標準と同じか。
   */
  interface Standard {
    layout: { width: number; height: number };
    rendered: { width: number; height: number };
    sameStyle: boolean;
  }
  /** 標準と比べる指定。appearance と、要素自身に付けた拡大や変形。 */
  const OWN_STYLES = ["appearance", "zoom", "transform", "scale"];
  /** 要素ごとの結果。false は対象外の部品、null は比べられなかった。2.5.5 と 2.5.8 で同じ要素を 2 度描かないように覚えておく。 */
  const standards = new Map<Element, Standard | false | null>();
  const standardOf = (el: Element): Standard | false | null => {
    const known = standards.get(el);
    if (known !== undefined) return known;
    let value: Standard | false | null = false;
    // 入力欄、選択欄、テキストエリアだけを対象にする。ボタンやリンクの大きさは、
    // 作成者が書いた中身で決まるので、ブラウザが決めた大きさとは言えない。
    const native =
      (el instanceof HTMLInputElement && !["submit", "button", "reset", "image"].includes(el.type)) || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement;
    if (native) {
      const root = referenceRoot();
      value = null;
      let twin: HTMLElement | null = null;
      if (root) {
        try {
          // 選択欄の幅は選択肢の文字で決まるので、選択肢ごと写す。
          twin = el.cloneNode(el instanceof HTMLSelectElement) as HTMLElement;
          for (const name of twin.getAttributeNames()) if (!SIZE_ATTRIBUTES.includes(name)) twin.removeAttribute(name);
          const actual = getComputedStyle(el);
          for (const name of WRITING) twin.style.setProperty(name, actual.getPropertyValue(name));
          root.append(twin);
          const rect = twin.getBoundingClientRect();
          // 比べる部品を描けなかったときは、比べられなかったことにする。
          if (rect.width > 0 && rect.height > 0) {
            const standard = getComputedStyle(twin);
            value = {
              layout: { width: twin.offsetWidth, height: twin.offsetHeight },
              rendered: { width: rect.width, height: rect.height },
              sameStyle: OWN_STYLES.every((name) => standard.getPropertyValue(name) === actual.getPropertyValue(name)),
            };
          }
        } catch {
          value = null;
        } finally {
          twin?.remove();
        }
      }
    }
    standards.set(el, value);
    return value;
  };
  /**
   * ブラウザ標準の部品で、作成者が大きさを変えていないか。true は変えていない、false は変えている、null は比べられなかった。
   * 変えたとみなすのは、次のときだけ。appearance か、要素自身の zoom、transform、scale が標準と違う。基準に届かない辺の、
   * 拡大や変形の前の長さが標準と違う。祖先の拡大や変形で、基準に届かない辺が標準より短く描かれている。
   * box-sizing や padding のリセットがあっても、大きさが標準と同じなら変えていない。基準に届いている辺 (width: 100% にした幅など) は問わない。
   * 拡大や変形の前の長さで比べるので、祖先を拡大して、小さくした部品を標準の大きさに近づけても、変えていないことにはならない。
   */
  const sizedByBrowser = (el: Element, target: DOMRect, need: number): boolean | null => {
    const standard = standardOf(el);
    if (standard === false || standard === null) return standard === null ? null : false;
    if (!standard.sameStyle) return false;
    const html = el as HTMLElement;
    const own = el.getBoundingClientRect();
    const sides = [
      [target.width < need, html.offsetWidth, standard.layout.width, own.width, standard.rendered.width],
      [target.height < need, html.offsetHeight, standard.layout.height, own.height, standard.rendered.height],
    ] as const;
    for (const [short, layout, standardLayout, rendered, standardRendered] of sides) {
      if (!short) continue;
      if (Math.abs(layout - standardLayout) >= 1) return false;
      if (rendered <= standardRendered - 1) return false;
    }
    return true;
  };
  /** 同じ機能の候補を探すための名前。支援技術に伝わる名前がなければ、画面に描かれる文字で比べる。 */
  const nameOf = (el: Element): string => kikori.nameOf(el) || kikori.callName(el);
  /** ページ内のどこかへ行くリンクかどうかを決める href。"#" だけ、javascript: は、行き先を表さない。 */
  const destination = (el: Element): string | null => {
    if (!(el instanceof HTMLAnchorElement) && !(el instanceof SVGAElement)) return null;
    const raw = (el.getAttribute("href") ?? "").trim();
    if (raw === "" || raw === "#" || /^javascript:/i.test(raw)) return null;
    if (el instanceof HTMLAnchorElement) return el.href;
    // SVG の a の href は SVGAnimatedString なので、文書の基準 URL で解決する。
    try {
      return new URL(el.href.baseVal, document.baseURI).href;
    } catch {
      return null;
    }
  };

  /**
   * 押せる範囲として数える、要素の矩形。場所を占めていなければ null。
   * hidden の入力欄は (0, 0) に幅 0 の矩形を返し、画面の外に出した入力欄や、1px に縮めて切り取った入力欄は、遠く離れた矩形を返す。
   * これをラベルの矩形とまとめると、間にある広い範囲を押せる範囲と見誤る。
   * 透明にした入力欄は、押せるので含める (見た目を作り変えたチェックボックスなど)。
   */
  const isClippingValue = (value: string): boolean => value === "hidden" || value === "clip";
  /**
   * 見えないように切り取った要素か。スクリーンリーダー向けに隠したスキップリンク (Bootstrap の .sr-only など) は、
   * 画面に押せる範囲がないので、ターゲットにも、隣の部品にも数えない。フォーカスを受けると見えるものは、見えている間だけが対象になる。
   * 次のどれかにあたれば、切り取ったとみなす。
   * - 要素の箱が、どちらかの向きで 1px 以下 (helpers.ts の isClipped が除く、1px の箱と同じ考え方)
   * - 要素か祖先の clip (絶対配置の要素に効く) が、1px 以下の範囲しか残さない
   * - 要素か祖先の clip-path: inset() が、1px 以下の範囲しか残さない
   * - 祖先が overflow: hidden か clip で、その箱が 1px 以下
   */
  const clippedAway = (node: Element): boolean => {
    const own = node.getBoundingClientRect();
    if (own.width <= 1 || own.height <= 1) return true;
    /** 長さの指定を px に直す。% は基準の長さに対する割合。読めなければ null。 */
    const length = (value: string, base: number): number | null => {
      const number = parseFloat(value);
      if (Number.isNaN(number)) return null;
      return value.trim().endsWith("%") ? (number / 100) * base : number;
    };
    for (let cur: Element | null = node; cur; cur = cur.parentElement) {
      const style = getComputedStyle(cur);
      // display: contents の要素は箱を持たない。overflow、clip、clip-path は効かないので、切り取りに数えない (CSS Display)。
      if (style.display === "contents") continue;
      const box = cur.getBoundingClientRect();
      if (cur !== node && style.display !== "inline" && ((isClippingValue(style.overflowX) && box.width <= 1) || (isClippingValue(style.overflowY) && box.height <= 1))) return true;
      // clip: rect(上, 右, 下, 左)。右と下は左上からの位置で、auto は箱の端を表す。
      const rect = /^rect\((.*)\)$/.exec(style.clip);
      if (rect && (style.position === "absolute" || style.position === "fixed")) {
        const [top, right, bottom, left] = rect[1]!.split(/\s*,\s*|\s+/).map((part) => (part === "auto" ? null : parseFloat(part)));
        const width = (right ?? box.width) - (left ?? 0);
        const height = (bottom ?? box.height) - (top ?? 0);
        if (width <= 1 || height <= 1) return true;
      }
      // clip-path: inset(上 右 下 左 round ...)。値の数が少ないときは、margin と同じ規則で補う。
      const inset = /^inset\(([^)]*)\)$/.exec(style.clipPath);
      if (inset) {
        const parts = inset[1]!.split(/\s+round\s+/)[0]!.trim().split(/\s+/);
        const [top = "0", right = top, bottom = top, left = right] = parts;
        const t = length(top, box.height);
        const r = length(right, box.width);
        const b = length(bottom, box.height);
        const l = length(left, box.width);
        if (t !== null && r !== null && b !== null && l !== null && (box.width - l - r <= 1 || box.height - t - b <= 1)) return true;
      }
    }
    return false;
  };

  /**
   * 文書の左端または上端より外に出ているか。スクロールしても届かないので、押せる範囲がない。
   * スキップリンクを left: -9999px で外に出す書き方 (WebAIM など) は、フォーカスを受けて戻るまで、ターゲットにも隣の部品にも数えない。
   * 右から左に書くページと、右から左へ行を進める縦書きのページは、左へスクロールするので、左端の外にも届く。
   * 縦書きで下から上に書くページ (sideways-lr か、direction: rtl) は、上へスクロールするので、上端の外にも届く。
   */
  const flow = getComputedStyle(document.body ?? document.documentElement);
  const verticalFlow = /^(vertical|sideways)/.test(flow.writingMode);
  const leftReachable = verticalFlow ? /-rl$/.test(flow.writingMode) : flow.direction === "rtl";
  const topReachable = verticalFlow && (flow.writingMode === "sideways-lr") !== (flow.direction === "rtl");
  const offDocument = (rect: DOMRect): boolean => (!leftReachable && rect.right + window.scrollX <= 0) || (!topReachable && rect.bottom + window.scrollY <= 0);

  /** 包含ブロックを作るか。transform などを持つ要素は、絶対配置と固定配置の両方の包含ブロックになる。 */
  const holdsFixed = (style: CSSStyleDeclaration): boolean =>
    style.transform !== "none" ||
    style.perspective !== "none" ||
    style.filter !== "none" ||
    (style.backdropFilter ?? "none") !== "none" ||
    /paint|layout|strict|content/.test(style.contain) ||
    /^(auto|hidden)$/.test(style.contentVisibility ?? "") ||
    /transform|perspective|filter/.test(style.willChange);
  /**
   * 祖先の overflow: hidden か clip、または contain: paint に切り取られずに残る部分。1px 以下しか残らなければ null。
   * 祖先の外にはみ出した部分は描かれず、ポインターも届かないので、押せる範囲に入らない (Understanding 2.5.8 は、押せる範囲を測る)。
   * スライドを overflow: hidden のトラックに並べるカルーセルで、見えていないスライドのリンクがこれにあたる。
   * - 切り取るのは、その向きの overflow が hidden か clip の祖先と、その向きの overflow が visible で contain: paint の祖先の、padding の箱。
   * - 絶対配置の要素は、包含ブロックの外側の祖先にだけ切り取られる。固定配置の要素も同じで、transform などがなければビューポートが包含ブロックになる。
   * - auto か scroll の祖先の中は、スクロールすれば届くので、その向きでは、そこから外側の祖先で切り取らない。
   * - html の overflow は、ビューポートに移る。html が visible なら、body の overflow もビューポートに移るので、どちらでも切り取らない。
   * 見落とした包含ブロックがあれば、切り取らずに数える。これは変更の前と同じ扱いになる。
   */
  /**
   * contain: paint (strict と content も paint を含む) の箱か。この箱は、中身を両方の向きで、overflow: clip と同じく padding の箱で切り取る。
   * inline の要素、セル以外の表の内部の要素、ルビの要素には効かない (CSS Containment の paint containment)。
   * https://www.w3.org/TR/css-contain-2/#paint-containment
   */
  const paintContains = (style: CSSStyleDeclaration): boolean =>
    // content-visibility の auto と hidden も、paint containment をかける (CSS Containment の content-visibility)。計算値の contain には現れない。
    (/\b(paint|strict|content)\b/.test(style.contain) || /^(auto|hidden)$/.test(style.contentVisibility ?? "")) &&
    !/^(inline|contents|none|ruby|ruby-base|ruby-text|ruby-base-container|ruby-text-container)$|^table-(row|row-group|header-group|footer-group|column|column-group)$/.test(style.display);
  const rootOverflowVisible = (() => {
    const root = getComputedStyle(document.documentElement);
    return root.overflowX === "visible" && root.overflowY === "visible";
  })();
  const visiblePart = (node: Element, rect: DOMRect, from?: { position: string; start: Element }): DOMRect | null => {
    let { left, top, right, bottom } = rect;
    let clipX = true;
    let clipY = true;
    // 疑似要素の範囲は、疑似要素の position で、その要素自身から切り取りを調べる。
    let position = from?.position ?? getComputedStyle(node).position;
    for (let cur = from ? from.start : node.parentElement; cur && (clipX || clipY); cur = cur.parentElement) {
      if (cur === document.documentElement || (cur === document.body && rootOverflowVisible)) break;
      const style = getComputedStyle(cur);
      // display: contents の要素は箱を持たないので、包含ブロックにも、切り取る箱にもならない。position も効かない。
      if (style.display === "contents") continue;
      // 絶対配置と固定配置の要素は、包含ブロックに着くまで、間の祖先に切り取られない。
      if (position === "absolute" && style.position === "static" && !holdsFixed(style)) continue;
      if (position === "fixed" && !holdsFixed(style)) continue;
      position = style.position;
      if (style.display === "inline") continue;
      const box = cur.getBoundingClientRect();
      // padding の箱は、枠の内側。拡大や縮小のかかった祖先では、枠の太さも同じ割合で変わる。
      // offsetWidth と offsetHeight は整数に丸めた値なので、端数のある大きさの箱では比が 1 から少しずれる。そのずれは拡大とみなさない。
      const html = cur instanceof HTMLElement ? cur : null;
      const scaleOf = (rendered: number, layout: number | undefined): number => {
        const scale = layout ? rendered / layout : 1;
        return Math.abs(scale - 1) < 0.02 ? 1 : scale;
      };
      const scaleX = scaleOf(box.width, html?.offsetWidth);
      const scaleY = scaleOf(box.height, html?.offsetHeight);
      // contain: paint の箱は、overflow が visible の向きでも、中身を padding の箱で切り取る。auto か scroll の向きでは、スクロールで届く。
      const paint = paintContains(style);
      if (clipX && (isClippingValue(style.overflowX) || (paint && style.overflowX === "visible"))) {
        left = Math.max(left, box.left + parseFloat(style.borderLeftWidth) * scaleX);
        right = Math.min(right, box.right - parseFloat(style.borderRightWidth) * scaleX);
      } else if (style.overflowX === "auto" || style.overflowX === "scroll") clipX = false;
      if (clipY && (isClippingValue(style.overflowY) || (paint && style.overflowY === "visible"))) {
        top = Math.max(top, box.top + parseFloat(style.borderTopWidth) * scaleY);
        bottom = Math.min(bottom, box.bottom - parseFloat(style.borderBottomWidth) * scaleY);
      } else if (style.overflowY === "auto" || style.overflowY === "scroll") clipY = false;
      if (right - left <= 1 || bottom - top <= 1) return null;
    }
    return left === rect.left && top === rect.top && right === rect.right && bottom === rect.bottom ? rect : new DOMRect(left, top, right - left, bottom - top);
  };

  const occupied = (node: Element): DOMRect | null => {
    const rect = node.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return null;
    if (clippedAway(node)) return null;
    if (getComputedStyle(node).visibility !== "visible") return null;
    if (typeof node.checkVisibility === "function" && !node.checkVisibility({ visibilityProperty: true })) return null;
    if (offDocument(rect)) return null;
    return visiblePart(node, rect);
  };

  /**
   * Inline の例外にあたるか。Understanding 2.5.8 は、文章の中にあるか、大きさが文章の行の高さで決まるものを Inline とし、display の値は問わない。
   * そこで、文章の中のリンクは、inline に加えて、inline-block、inline-flex、inline-grid のものも例外にあたる (脚注の参照番号、アイコンを添えたリンクなど)。
   * リンクに限るのは、標準のボタンや入力欄がもとから inline-block で、ラベルの文字の隣に置いたチェックボックスや、項目の隣の削除ボタンまで、文章の中とみなさないため。
   * また、inline 以外のものは、行の高さに収まるときだけにする。上下の padding で行より高くしたタグなどは、行の高さに縛られず、作成者が大きさを決めているので、これまでどおり測る。
   * 行の高さは、行を作る祖先の line-height で、端数のずれに 1px の余裕をみる。normal は書体によって変わるので、文字の大きさの 1.2 倍と、同じ行の並びにある文章の文字の高さの、大きいほうにする。
   * 描かれた行の高さと比べないのは、高い inline-block がその行を自分で高くするため。縦書きでは、行の高さは横の幅にあたる。
   */
  const INLINE_LEVEL = /^inline-(block|flex|grid)$/;
  const LINK = 'a[href], [role="link"]';
  /**
   * ボタンが、文の途中か、文の終わりのすぐあとにあるか (脚注のボタンや、用語の説明を開くボタンなど)。
   * Inline の例外はリンクに限らないが、項目の名前の隣に並ぶ削除ボタンなどは、文の中にあるとは言えない。
   * 前後の両方に文字があって、その中に文の終わりの記号があるときか、前の文字が文の終わりの記号で終わるときだけ、文の中かもしれないとみなす。改行 (br) の向こうの文字は数えない。
   * リンクの文字は、ボタンの後ろにあるものだけを読む。前にあるリンクは、一覧の項目の名前 (「WCAG とは?」など) のことが多い。
   * 文の終わりの記号を使わないタイ語とラオ語は、前後に文字があれば、同じくみなす。
   */
  const besideSentence = (el: Element): boolean => {
    if (!el.matches("button, [role='button'], input[type='button']")) return false;
    const box = lineBox(el);
    if (!box) return false;
    let before = "";
    let after = "";
    let passed = false;
    let ended = false;
    const visit = (parent: Element): void => {
      for (const node of kikori.flatChildren(parent)) {
        if (ended) return;
        if (node === el) passed = true;
        else if (node instanceof Text) {
          if (passed) after += node.data;
          else before += node.data;
        } else if (node instanceof HTMLBRElement) {
          if (passed) ended = true;
          else before = "";
        } else if (node instanceof Element && (!node.matches(INTERACTIVE) || (passed && node.matches(LINK))) && flowsInLine(node)) visit(node);
      }
    };
    visit(box);
    if (!passed || !/\p{L}/u.test(before)) return false;
    if (after.trim() === "") return /[.!?。．｡！？।॥؟۔።]["'”’)\]」』）]*\s*$/.test(before);
    return /[.!?]["'”’)\]]*(?:\s|$)|[。．｡！？।॥؟۔።\u0E00-\u0EFF]/.test(`${before}\u0000${after}`.replace(/\0/g, " "));
  };
  const inLine = (el: Element, rect: DOMRect): LooseText | "unsure" => {
    const display = getComputedStyle(el).display;
    if (display === "inline") return inSentence(el);
    // 24px に届くボタンは、例外を考えなくてよい。隣との間隔では、ふつうの部品として数える。
    if (INLINE_LEVEL.test(display) && (rect.width < 24 || rect.height < 24) && besideSentence(el)) return "unsure";
    const text = inSentence(el);
    if (!INLINE_LEVEL.test(display) || !el.matches(LINK) || !text) return false;
    const box = lineBox(el);
    if (!box) return false;
    const style = getComputedStyle(box);
    const vertical = style.writingMode.startsWith("vertical") || style.writingMode.startsWith("sideways");
    let lineHeight = parseFloat(style.lineHeight);
    if (style.lineHeight === "normal") {
      lineHeight = parseFloat(style.fontSize) * 1.2;
      const node = looseNodes.get(box);
      if (node) {
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const part of range.getClientRects()) lineHeight = Math.max(lineHeight, vertical ? part.width : part.height);
      }
    }
    if (!lineHeight) return false;
    return (vertical ? rect.width : rect.height) <= lineHeight + 1 && text;
  };

  /**
   * 2.5.5 の Inline の例外にあたるか。2.5.5 の例外は「文や文章の塊の中にある」ことだけを求め、2.5.8 と違って、行の高さの条件はない (WCAG 2.2 の 2.5.5)。
   * - inline のものは、2.5.8 と同じく、文章の中にあれば例外にあたる。
   * - inline-block、inline-flex、inline-grid のリンクは、行より高くても、文章の中にあれば例外にあたる。
   * - 同じ並びのボタンや入力欄は、標準の部品がもとから inline-block なので、項目の隣の削除ボタンのように、文の中にあるとは言えないものも多い。
   *   機械では決めきれないので、"unsure" を返して要確認にする。
   * 入力欄に結び付いたラベルの文字は、その欄の名前で、欄を囲む文ではないので、文章に数えない。
   */
  const inSentenceEnhanced = (el: Element): "exempt" | "unsure" | false => {
    const display = getComputedStyle(el).display;
    if (display === "inline") {
      const text = inSentence(el);
      return text === "text" ? "exempt" : text === "unread" && "unsure";
    }
    if (!INLINE_LEVEL.test(display)) return false;
    const box = lineBox(el);
    if (!box) return false;
    const labels = Array.from((el as HTMLInputElement).labels ?? []);
    const found = labels.length > 0 ? looseTextIn(box, labels) : inSentence(el);
    if (!found) return false;
    return el.matches(LINK) && found !== "unread" ? "exempt" : "unsure";
  };

  /**
   * display: inline のターゲットの中にある、画像やアイコンなどの箱。inline の要素の getBoundingClientRect は、文字の行の箱 (書体の高さ) だけを囲み、
   * 中の画像、svg、inline-block の要素の箱を含まない。それらを押しても、そのターゲットを押したことになる (Understanding 2.5.8 の、押せる範囲)。
   * 置き換え要素 (img、svg など) と、inline でない要素の箱を集める。svg の中の図形、絶対配置と固定配置のもの、見えないもの、
   * pointer-events: none のもの (押しても下の要素に届く) は含めない。
   */
  const REPLACED = "img, svg, video, canvas, iframe, object, embed, audio, input, button, select, textarea";
  const atomicBoxes = (el: Element): DOMRect[] => {
    if (getComputedStyle(el).display !== "inline") return [];
    const boxes: DOMRect[] = [];
    for (const node of el.querySelectorAll("*")) {
      if (node instanceof SVGElement && node.ownerSVGElement) continue;
      const style = getComputedStyle(node);
      if (style.display === "none" || style.display === "contents") continue;
      if (style.display === "inline" && !node.matches(REPLACED)) continue;
      if (style.position === "absolute" || style.position === "fixed") continue;
      if (style.visibility !== "visible" || style.pointerEvents === "none") continue;
      const box = node.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) boxes.push(box);
    }
    return boxes;
  };
  /** ターゲットの箱。display: inline のものは、行の箱と、中の画像やアイコンの箱を合わせた範囲にする。 */
  const targetBox = (el: Element): DOMRect => {
    const own = el.getBoundingClientRect();
    const parts = atomicBoxes(el);
    if (parts.length === 0) return own;
    if (own.width > 0 || own.height > 0) parts.push(own);
    const left = Math.min(...parts.map((part) => part.left));
    const top = Math.min(...parts.map((part) => part.top));
    return new DOMRect(left, top, Math.max(...parts.map((part) => part.right)) - left, Math.max(...parts.map((part) => part.bottom)) - top);
  };

  /**
   * キーボードでスクロールするためだけにフォーカスできる領域か。横に長いコードを入れた <pre tabindex="0"> のように、
   * スクロールする箱に tabindex を付けるのは、キーボードでもスクロールできるようにするためで (ACT ルール 0ssw9k)、押しても何も起きない。
   * 2.5.8 のターゲットは、ポインターの操作を受け付ける範囲なので、こうした領域はターゲットにも隣の部品にも数えない。
   * 次のすべてにあたるときだけ、そうみなす。
   * - tabindex のほかに、操作部品になる要素や役割がない。役割は、ないか、region や group などの操作部品でないもの
   * - 編集できない。on で始まる、押す操作の処理の属性がない。カーソルが pointer でない
   * - その箱が、どちらかの向きでスクロールする (overflow が auto か scroll)
   * addEventListener で付けた処理は、ページの外からは見えないので、見落とす。
   */
  const WIDGET = INTERACTIVE.replace(', [tabindex]:not([tabindex="-1"])', "");
  const PASSIVE_ROLE = /^(region|group|document|article|figure|note|log|none|presentation|generic)$/;
  const POINTER_HANDLER = /^on(click|dblclick|auxclick|contextmenu|mousedown|mouseup|pointerdown|pointerup|touchstart|touchend)$/;
  const scrollOnly = (el: Element): boolean => {
    if (el.matches(WIDGET) || (el as HTMLElement).isContentEditable) return false;
    const role = (el.getAttribute("role") ?? "").trim().split(/\s+/)[0] ?? "";
    if (role !== "" && !PASSIVE_ROLE.test(role)) return false;
    if ([...el.attributes].some((attribute) => POINTER_HANDLER.test(attribute.name))) return false;
    const style = getComputedStyle(el);
    if (style.cursor === "pointer") return false;
    const scrolls = (value: string): boolean => value === "auto" || value === "scroll";
    return scrolls(style.overflowX) || scrolls(style.overflowY);
  };

  /**
   * 疑似要素 (::before と ::after) で広げた押せる範囲。疑似要素を押すと、その要素を押したことになる (Understanding 2.5.8 の、押せる範囲)。
   * アイコンのボタンを絶対配置の疑似要素で 44 × 44px に広げる書き方や、カードの中のリンクの疑似要素でカード全体を覆う書き方 (stretched link) にあたる。
   * 疑似要素の箱は、計算済みのスタイル (位置、大きさ、余白) と包含ブロックから求め、要素の箱と合わせた範囲にする。
   * 広げた範囲の点を elementFromPoint で調べて、すべての点でその要素に届くと確かめられたときだけ、sure を true にする。
   * 画面の外の点、ほかの要素に覆われた点、transform のかかった疑似要素や包含ブロックは、確かめられないので false にする。
   * 疑似要素の位置や大きさを読めなければ、unknown を true にする。疑似要素が範囲を広げず、読めないものもなければ null を返す。
   */
  const pseudoHitArea = (el: Element, own: DOMRect): PseudoHit | null => {
    let left = own.left;
    let top = own.top;
    let right = own.right;
    let bottom = own.bottom;
    let sure = true;
    let grown = false;
    let unknown = false;
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;
    for (const which of ["::before", "::after"]) {
      const style = getComputedStyle(el, which);
      if (style.content === "none" || style.content === "normal" || style.display === "none") continue;
      if (style.position !== "absolute" && style.position !== "fixed") continue;
      if (style.pointerEvents === "none" || style.visibility !== "visible") continue;
      // 包含ブロックは、absolute なら、その要素から外へたどって最初に位置を決めた祖先、fixed なら transform などを持つ祖先。なければ画面。
      let holder: Element | null = null;
      for (let cur: Element | null = el; cur && cur !== document.documentElement; cur = cur.parentElement) {
        const held = getComputedStyle(cur);
        // display: contents の要素は箱を持たないので、包含ブロックにならない。
        if (held.display === "contents") continue;
        if (holdsFixed(held) || (style.position === "absolute" && held.position !== "static")) {
          holder = cur;
          break;
        }
      }
      let base: DOMRect;
      if (holder) {
        const box = holder.getBoundingClientRect();
        const held = getComputedStyle(holder);
        const html = holder instanceof HTMLElement ? holder : null;
        if (held.transform !== "none" || (html && (Math.abs(box.width - html.offsetWidth) > 1 || Math.abs(box.height - html.offsetHeight) > 1))) sure = false;
        const bl = parseFloat(held.borderLeftWidth);
        const bt = parseFloat(held.borderTopWidth);
        base = new DOMRect(box.left + bl, box.top + bt, box.width - bl - parseFloat(held.borderRightWidth), box.height - bt - parseFloat(held.borderBottomWidth));
      } else if (style.position === "fixed") {
        base = new DOMRect(0, 0, viewportWidth, viewportHeight);
      } else {
        base = new DOMRect(-window.scrollX, -window.scrollY, viewportWidth, viewportHeight);
      }
      const px = (value: string): number => parseFloat(value);
      const x = px(style.left);
      const y = px(style.top);
      let width = px(style.width);
      let height = px(style.height);
      if ([x, y, width, height].some((value) => Number.isNaN(value))) {
        unknown = true;
        continue;
      }
      if (style.boxSizing !== "border-box") {
        width += px(style.paddingLeft) + px(style.paddingRight) + px(style.borderLeftWidth) + px(style.borderRightWidth);
        height += px(style.paddingTop) + px(style.paddingBottom) + px(style.borderTopWidth) + px(style.borderBottomWidth);
      }
      if (style.transform !== "none") sure = false;
      const box = new DOMRect(base.left + x + px(style.marginLeft), base.top + y + px(style.marginTop), width, height);
      // 祖先に切り取られて見えない部分は押せない。
      const shown = visiblePart(el, box, { position: style.position, start: el });
      if (!shown) continue;
      // 要素の箱と離れているか、一部だけ重なる疑似要素は、合わせた範囲のすべてが押せるとは言えない。
      const covers = shown.left <= own.left + 1 && shown.top <= own.top + 1 && shown.right >= own.right - 1 && shown.bottom >= own.bottom - 1;
      if (!covers) sure = false;
      if (shown.left < left - 0.5 || shown.top < top - 0.5 || shown.right > right + 0.5 || shown.bottom > bottom + 0.5) grown = true;
      left = Math.min(left, shown.left);
      top = Math.min(top, shown.top);
      right = Math.max(right, shown.right);
      bottom = Math.max(bottom, shown.bottom);
    }
    if (!grown) return unknown ? { rect: own, sure: false, unknown } : null;
    const rect = new DOMRect(left, top, right - left, bottom - top);
    // 範囲の中に 5 × 5 の点を取り、どの点でも、その要素かその中の要素に届くかを確かめる。
    for (let i = 0; i < 5 && sure; i++) {
      for (let j = 0; j < 5 && sure; j++) {
        const px = left + 1 + ((rect.width - 2) * i) / 4;
        const py = top + 1 + ((rect.height - 2) * j) / 4;
        if (px < 0 || py < 0 || px >= viewportWidth || py >= viewportHeight) {
          sure = false;
          break;
        }
        const hit = document.elementFromPoint(px, py);
        if (!hit || (hit !== el && !el.contains(hit))) sure = false;
      }
    }
    return { rect, sure: sure && !unknown, unknown };
  };

  /**
   * 画面上の操作部品。文書の順に並ぶ。rect は押せる範囲 (祖先に切り取られずに見えている部分)。
   * whole は切り取る前の大きさ。inline は文章の中に置かれたもの (Inline の例外にあたる)。unread は、同じ行に読めない文字があり、それを決められないもの。
   * hit は、疑似要素で広げた範囲。小さいターゲットだけを調べる。size は大きさを測る範囲で、広げた範囲を確かめられたときはそれ、ほかは rect。
   * 間隔を測る相手としては、これまでどおり rect を使う。
   */
  const targets: { el: Element; rect: DOMRect; whole: DOMRect; inline: boolean; unread: boolean; enhanced: "exempt" | "unsure" | false; hit: PseudoHit | null; size: DOMRect; inactive: boolean }[] = [];
  for (const el of document.querySelectorAll(INTERACTIVE)) {
    // :disabled は、disabled 属性に加え、無効な fieldset の中の部品にも当たる (HTML)。pointer-events: none は、ポインターの対象にならない (CSS UI)。
    if (el.matches(":disabled") || el.closest("[inert], [aria-hidden='true']")) continue;
    if (getComputedStyle(el).pointerEvents === "none") continue;
    if (scrollOnly(el)) continue;
    let rect: DOMRect | null;
    let whole: DOMRect;
    // ラベルと結び付いた入力欄は、ラベルも押せる範囲に含まれる。入力欄とラベルのうち、場所を占めているものだけをまとめる。
    const label = (el as HTMLInputElement).labels?.[0];
    if (label) {
      const parts = [occupied(el), occupied(label)].filter((part): part is DOMRect => part !== null);
      if (parts.length === 0) continue;
      const left = Math.min(...parts.map((part) => part.left));
      const top = Math.min(...parts.map((part) => part.top));
      rect = new DOMRect(left, top, Math.max(...parts.map((part) => part.right)) - left, Math.max(...parts.map((part) => part.bottom)) - top);
      whole = rect;
    } else if (!kikori.isVisible(el) || clippedAway(el)) {
      continue;
    } else {
      whole = targetBox(el);
      if (offDocument(whole)) continue;
      rect = visiblePart(el, whole);
      if (!rect) continue;
    }
    if (rect.width <= 0 || rect.height <= 0) continue;
    const hit = rect.width < Math.max(minTarget, 24) || rect.height < Math.max(minTarget, 24) ? pseudoHitArea(el, rect) : null;
    // 文章の中に置かれたリンクは、達成基準の例外にあたる。
    // inline は 2.5.8 の Inline の例外、enhanced は 2.5.5 の Inline の例外にあたるか。
    // aria-disabled はクリックを止めないこともある。不適合にはせず、間隔を測る隣にも数えない。
    const inactive = el.getAttribute("aria-disabled") === "true" || el.closest("[aria-disabled='true']") !== null;
    const line = inLine(el, whole);
    targets.push({ el, rect, whole, inline: line === "text", unread: line === "unread" || line === "unsure", enhanced: inSentenceEnhanced(el), hit, size: hit?.sure ? hit.rect : rect, inactive });
  }
  /** 間隔を確かめる対象。文章の中のリンクと、文章の中かもしれないリンク、aria-disabled の部品は含めない。 */
  const placed = targets.filter(({ inline, unread, inactive }) => !inline && !unread && !inactive);
  const smallCandidates = targets.filter(({ enhanced, size }) => enhanced !== "exempt" && (size.width < minTarget || size.height < minTarget));

  // 2.5.8: 24 × 24px に届かないターゲットは、中心に置いた直径 24px の円が、ほかのターゲットにも、
  // ほかの小さいターゲットの円にも重ならなければ、間隔による例外として認められる。
  const MIN = 24;
  // 小ささの判定は、aria-disabled のものも含める。間隔の相手は有効なターゲット (placed) のままだが、
  // 無効な部品自身が有効な隣と近ければ、不適合にはせず要確認にする (doubt: "inactive")。
  const undersized = targets.filter(({ inline, size }) => !inline && (size.width < MIN || size.height < MIN));
  const center = (rect: DOMRect): { x: number; y: number } => ({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  /** 円の中心から矩形までの距離が、円の半径より短いか */
  const reaches = (c: { x: number; y: number }, rect: DOMRect): boolean => {
    const dx = Math.max(rect.left - c.x, 0, c.x - rect.right);
    const dy = Math.max(rect.top - c.y, 0, c.y - rect.bottom);
    return Math.hypot(dx, dy) < MIN / 2;
  };
  /** 円が重なってはいけない範囲。折り返した inline のリンクは、全体を囲む箱が最後の行の空きまで含むので、行ごとの矩形にする。 */
  const areas = new Map<Element, DOMRect[]>();
  const areasOf = (el: Element, rect: DOMRect): DOMRect[] => {
    let known = areas.get(el);
    if (!known) {
      const lines = getComputedStyle(el).display === "inline" ? Array.from(el.getClientRects()).filter((line) => line.width > 0 && line.height > 0) : [];
      known = lines.length > 1 ? [...lines, ...atomicBoxes(el)].filter((line) => line.width > 0 && line.height > 0).flatMap((line) => visiblePart(el, line) ?? []) : [rect];
      areas.set(el, known);
    }
    return known;
  };
  const apart = (a: Element, b: Element): boolean => a !== b && !a.contains(b) && !b.contains(a);
  // 文章の中のリンクは、それ自身は例外にあたるが、ほかのターゲットにとっては、円が重なってはいけない相手になる。
  // 折り返したリンクは、全体を囲む箱が行の間の広い範囲を含むので、行ごとの矩形 (getClientRects) で測る。
  // 文章の中のリンクを相手に数えるかは、解説の書き方からは決めきれないので、その相手だけで間隔が足りないものは要確認にする。
  const inlineFragments = targets
    .filter(({ inline, unread, inactive }) => (inline || unread) && !inactive)
    .map(({ el }) => ({ el, rects: [...el.getClientRects(), ...atomicBoxes(el)].filter((rect) => rect.width > 0 && rect.height > 0).flatMap((rect) => visiblePart(el, rect) ?? []) }));
  /** 文章の中のリンクとだけ間隔が足りないターゲットと、そのリンク */
  const inlineNeighbours = new Map<Element, Element>();
  const crowded = undersized.filter((target) => {
    const c = center(target.size);
    const byTarget = placed.some((other) => {
      if (!apart(other.el, target.el)) return false;
      if (other.rect.width < MIN || other.rect.height < MIN) {
        const o = center(other.rect);
        return Math.hypot(c.x - o.x, c.y - o.y) < MIN;
      }
      return reaches(c, other.rect) && areasOf(other.el, other.rect).some((area) => reaches(c, area));
    });
    if (byTarget) return true;
    const inline = inlineFragments.find((other) => apart(other.el, target.el) && other.rects.some((rect) => reaches(c, rect)));
    if (!inline) return false;
    inlineNeighbours.set(target.el, inline.el);
    return true;
  });
  const crowdedSet = new Set(crowded.map(({ el }) => el));

  // 同じ機能の候補は、同じページにある、達成基準を満たす部品 (Understanding の Equivalent)。大きさが基準に届くもの、
  // 文章の中のリンク、2.5.8 では間隔の例外を満たすものが入る。候補を名前と行き先から引く表を、基準ごとに 1 度だけ作る。
  const names = new Map<Element, string>();
  const nameKey = (el: Element): string => {
    let key = names.get(el);
    if (key === undefined) {
      key = nameOf(el).toLowerCase();
      names.set(el, key);
    }
    return key;
  };
  let known: Element[] | undefined;
  const shadowControls = (): Element[] =>
    (known ??= kikori
      .queryAll(INTERACTIVE)
      .filter((el) => el.getRootNode() instanceof ShadowRoot && kikori.isVisible(el) && !clippedAway(el) && !el.matches(":disabled") && !kikori.flatClosest(el, "[inert], [aria-hidden='true'], [aria-disabled='true']") && getComputedStyle(el).pointerEvents !== "none"));
  const indexes = new Map<string, { byHref: Map<string, Element[]>; byName: Map<string, Element[]> }>();
  const indexFor = (need: number, spacing: boolean): { byHref: Map<string, Element[]>; byName: Map<string, Element[]> } => {
    const id = `${need}:${spacing}`;
    const known = indexes.get(id);
    if (known) return known;
    const index = { byHref: new Map<string, Element[]>(), byName: new Map<string, Element[]>() };
    const add = (map: Map<string, Element[]>, key: string, el: Element): void => {
      const list = map.get(key);
      if (list) list.push(el);
      else map.set(key, [el]);
    };
    for (const { el, size, inline, enhanced, inactive } of targets) {
      // aria-disabled の部品は操作できないので、同じ機能を果たす部品 (Understanding の Equivalent) にはならない。
      if (inactive) continue;
      const meets = (spacing ? inline : enhanced === "exempt") || (size.width >= need && size.height >= need) || (spacing && !crowdedSet.has(el));
      if (!meets) continue;
      const href = destination(el);
      if (href !== null) add(index.byHref, href, el);
      const key = nameKey(el);
      if (key !== "") add(index.byName, key, el);
    }
    // 開いた shadow root の中の大きい部品。中の部品そのものの大きさは、ここでは判定しないので、同じ機能の候補にだけ使う。
    for (const el of shadowControls()) {
      const { width, height } = el.getBoundingClientRect();
      if (width < need || height < need) continue;
      const href = destination(el);
      if (href !== null) add(index.byHref, href, el);
      const key = nameKey(el);
      if (key !== "") add(index.byName, key, el);
    }
    indexes.set(id, index);
    return index;
  };
  /**
   * 大きさの足りないターゲットが、達成基準の例外にあたるかもしれない理由。なければ undefined。
   * 同じ機能の候補は、リンクなら同じ行き先のリンク、それ以外なら同じ名前の部品。
   */
  const exception = (el: Element, rect: DOMRect, need: number, spacing: boolean): Pick<SmallTarget, "doubt" | "equivalent"> | undefined => {
    // 比べられなかったときは、不適合とは言い切れないので要確認にする。
    if (sizedByBrowser(el, rect, need) !== false) return { doubt: "user-agent-control" };
    const index = indexFor(need, spacing);
    const href = destination(el);
    const key = href === null ? nameKey(el) : "";
    const list = href !== null ? index.byHref.get(href) : key !== "" ? index.byName.get(key) : undefined;
    const other = list?.find((candidate) => !kikori.flatContains(candidate, el) && !kikori.flatContains(el, candidate));
    return other ? { doubt: "equivalent", equivalent: kikori.selector(other) } : undefined;
  };

  /**
   * 見えている部分は足りないが、切り取る前の箱は基準を満たすもの。切り取りの判定は CSS の規則の一部 (overflow-clip-margin など) を見ていないし、
   * 隠れた部分はスクロールや操作で見えるようになるかもしれないので、不適合とは言い切らずに要確認にする。
   */
  const clipped = (whole: DOMRect, need: number): Pick<SmallTarget, "doubt"> | undefined => (whole.width >= need && whole.height >= need ? { doubt: "clipped" } : undefined);
  /**
   * 疑似要素で広げた範囲は基準を満たすが、その範囲のすべてが押せると確かめられなかったもの。疑似要素の位置や大きさを読めなかったものも含む。
   * 不適合とは言い切らずに要確認にする。
   */
  const pseudo = (hit: PseudoHit | null, need: number): Pick<SmallTarget, "doubt"> | undefined =>
    hit && !hit.sure && (hit.unknown || (hit.rect.width >= need && hit.rect.height >= need)) ? { doubt: "pseudo-element" } : undefined;
  const smallTargets: SmallTarget[] = [];
  const crowdedTargets: SmallTarget[] = [];
  // 例外を調べる間だけ、比べるための入れ物がページにある。途中で失敗しても、finally で必ず外す。
  try {
    for (const { el, size, whole, hit, enhanced, inactive } of smallCandidates) {
      const doubt = (inactive ? { doubt: "inactive" as const } : undefined) ?? exception(el, size, minTarget, false) ?? pseudo(hit, minTarget) ?? clipped(whole, minTarget) ?? (enhanced === "unsure" ? { doubt: "inline" as const } : undefined);
      smallTargets.push({ ...kikori.describe(el), width: Math.round(size.width), height: Math.round(size.height), ...doubt });
    }
    for (const { el, size, whole, hit, unread, inactive } of crowded) {
      const neighbour = inlineNeighbours.get(el);
      const doubt =
        (inactive ? { doubt: "inactive" as const } : undefined) ?? exception(el, size, MIN, true) ?? pseudo(hit, MIN) ?? clipped(whole, MIN) ?? (unread ? { doubt: "inline" as const } : undefined) ?? (neighbour ? { doubt: "inline-neighbour" as const, neighbour: kikori.selector(neighbour) } : undefined);
      crowdedTargets.push({ ...kikori.describe(el), width: Math.round(size.width), height: Math.round(size.height), ...doubt });
    }
  } finally {
    (referenceHost as HTMLElement | null)?.remove();
  }
  smallTargets.sort((a, b) => a.width * a.height - b.width * b.height);
  crowdedTargets.sort((a, b) => a.width * a.height - b.width * b.height);

  // 1.4.8 の対象は、文章の塊 (block of text)。WCAG の用語集では、1 文より多くの文章を言う。
  // 文の区切りは、文末の記号の後に、さらに文字が続くことで見分ける。欧文の記号 (. ! ?) は、後に空白があるときだけ区切りとみなす。
  // タイ語とラオ語は、文末の記号を使わずに書くので、区切りが見つからなくても 1 文とは言えない。そのときは決めない。
  // https://www.w3.org/TR/WCAG22/#dfn-blocks-of-text
  const LATIN_END = /[.!?]["'”’)\]]*\s+\S/;
  const OTHER_END = /[。！？｡．।॥؟۔።។။][」』”’）)]*\s*\S/;
  const NO_SENTENCE_MARKS = /[\u0E00-\u0EFF]/;
  const sentencesOf = (text: string): TextBlock["sentences"] => {
    if (LATIN_END.test(text) || OTHER_END.test(text)) return "many";
    return NO_SENTENCE_MARKS.test(text) ? "unknown" : "one";
  };
  /** 文字を並べる、最も近いブロックの要素 */
  const blockOf = (node: Element): Element | null => (flowsInLine(node) ? lineBox(node) : node);
  /**
   * 要素の中の文字が並ぶ行の数。文字の矩形 (Range.getClientRects) の位置を、行の高さの半分より離れたものを別の行として数える。
   * padding や、入れ子のブロック (段落の中のリストなど) の高さは数えない。
   */
  const linesOf = (el: Element, lineHeight: number, vertical: boolean): number => {
    const positions: number[] = [];
    const range = document.createRange();
    for (const node of kikori.textNodes(el)) {
      const owner = kikori.textOwner(node);
      if (node.data.trim() === "" || !owner || blockOf(owner) !== el) continue;
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (rect.width > 0 && rect.height > 0) positions.push(vertical ? rect.left + rect.width / 2 : rect.top + rect.height / 2);
      }
    }
    positions.sort((a, b) => a - b);
    let lines = 0;
    let last = -Infinity;
    for (const position of positions) {
      if (position - last > lineHeight / 2) lines++;
      last = position;
    }
    return lines;
  };

  const textBlocks: TextBlock[] = [];
  for (const el of kikori.queryAll("p, li, dd, blockquote", document.body ?? document.documentElement)) {
    if (!kikori.isVisible(el)) continue;
    const text = kikori.squeeze(kikori.shownWords(el));
    if (text.length < 20) continue;
    // 1 文だけのものは、文章の塊ではない。
    const sentences = sentencesOf(text);
    if (sentences === "one") continue;
    const style = getComputedStyle(el);
    const fontSize = parseFloat(style.fontSize);
    if (!fontSize) continue;
    // line-height: normal は書体によるが、おおむね 1.2 倍前後になる。
    const lineHeight = style.lineHeight === "normal" ? fontSize * 1.2 : parseFloat(style.lineHeight);
    const vertical = style.writingMode.startsWith("vertical") || style.writingMode.startsWith("sideways");
    const lines = linesOf(el, lineHeight, vertical);
    // 1 行に入る文字数は、padding と枠を除いた内容の幅 (縦書きでは高さ) で見積もる。
    const html = el as HTMLElement;
    const content = vertical
      ? html.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
      : html.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    // 和文と韓国語は全角 1 文字が 1em、欧文は 1 文字がおよそ 0.5em として見積もる。
    // 1.4.8 の目安の 40 文字は、CJK (中国語、日本語、韓国語) に当てる。ハングルの音節と字母も数える。
    const cjk = (text.match(/[぀-ヿ㐀-鿿＀-￯\u1100-\u11FF\u3130-\u318F\uAC00-\uD7AF]/g) ?? []).length / text.length > 0.3;
    const capacity = content / (cjk ? fontSize : fontSize * 0.5);
    // 1 行しかない文章では、行の高さも行の長さも読みやすさに影響しない。両端揃えも、1 行だけの行は伸ばさない。
    if (lines < 2) continue;
    textBlocks.push({
      ...kikori.describe(el),
      justified: style.textAlign === "justify",
      lineHeightRatio: lineHeight / fontSize,
      charsPerLine: capacity,
      charLimit: cjk ? 40 : 80,
      sentences,
    });
  }

  /** 再生が続く長さ (秒)。繰り返し再生は、終わらないものとして扱う。読めないときは null を返す。 */
  // 読み込めなかったメディア (読み込みの失敗、使える読み込み先がない) は、長さを決めない。繰り返しの指定だけで、終わらない音とはしない。
  // <source> だけを並べ、どれも読めなかったときは、error が null のまま networkState が NETWORK_NO_SOURCE になる (HTML の media element)。
  const unloaded = (m: HTMLMediaElement): boolean => m.error !== null || m.networkState === HTMLMediaElement.NETWORK_NO_SOURCE;
  // 失敗していないが、長さなどの情報がまだ届いていないメディア。読み込み中なので、鳴るかどうかも長さもまだ分からない。
  const loading = (m: HTMLMediaElement): boolean => !unloaded(m) && m.readyState < HTMLMediaElement.HAVE_METADATA;
  const playSeconds = (m: HTMLMediaElement): number | null => {
    if (unloaded(m) || loading(m)) return null;
    if (!Number.isFinite(m.duration)) return m.loop ? Infinity : null;
    // URL の末尾に #t=開始,終了 があると、その範囲だけが再生される (Media Fragments URI)。
    const fragment = m.currentSrc.split("#")[1] ?? "";
    if (!/(^|&)t=/.test(fragment)) return m.loop ? Infinity : m.duration;
    // 繰り返しと範囲の指定が重なる場合と、秒数でない書き方 (時:分:秒など) は、長さを決めない。
    const range = /(?:^|&)t=(?:npt:)?(\d*\.?\d*)(?:,(\d+\.?\d*))?(?:&|$)/.exec(fragment);
    if (m.loop || !range) return null;
    const start = range[1] ? Number(range[1]) : 0;
    const end = range[2] ? Math.min(Number(range[2]), m.duration) : m.duration;
    return Math.max(0, end - start);
  };
  // 音を止める手段になりうる要素。リンクやフォームは、スクリプトがなくても、音のないページへ移す手段になりうる。
  const CONTROLS = "a[href], area[href], button, input:not([type='hidden']), select, textarea, summary, form, iframe, frame, object, embed, [role='button'], [tabindex]";
  // 動画、音声、埋め込み、操作部品は、部品の開いた shadow root の中にも置かれる。文書と、開いた shadow root のすべてを見る。
  const openRoots: (Document | ShadowRoot)[] = [document];
  for (let i = 0; i < openRoots.length; i++) {
    for (const el of openRoots[i]!.querySelectorAll("*")) if (el.shadowRoot) openRoots.push(el.shadowRoot);
  }
  const anyIn = (selector: string): boolean => openRoots.some((root) => root.querySelector(selector) !== null);
  const pageHasButtons = anyIn(CONTROLS);
  const pageHasScripts = document.querySelector("script") !== null || Array.from(document.querySelectorAll("*")).some((el) => el.getAttributeNames().some((name) => name.startsWith("on")));
  const autoplay = openRoots
    .flatMap((root) => Array.from(root.querySelectorAll<HTMLMediaElement>("video[autoplay], audio[autoplay]")))
    .filter((m) => !m.muted)
    .map((m) => ({ ...kikori.describe(m), hasControls: m.controls, seconds: playSeconds(m), pageHasButtons, pageHasScripts, ...(unloaded(m) ? { unloaded: true } : loading(m) ? { loading: true } : {}) }));

  const hasMedia = anyIn("video, audio, iframe, object, embed");
  // iframe の中の自動再生は、この文書の video と audio ではない。1.4.2 を調べたことにはしない。
  const hasTopLevelMedia = anyIn("video, audio");
  // iframe の中にフォームがあっても、この文書の query には現れない。フォームの基準を該当なしにしない。
  const hasFrame = anyIn("iframe, frame");

  // 語の一部に当たりやすい短い手がかりだけを絞る。tel は語として見る (hotel には当てない)。card は discard と cardinal に、
  // name は filename、hostname のような、人の名前ではない語に当てない (fileName、file_name のように区切っても当てない)。useremail、creditcard、fname、usertel のような続け書きは数える。
  // name に当てない語のうち、re と file は、forename と profile name を外さないように見る。cc は、accNum には当てない。
  const PURPOSES: [RegExp, string][] = [
    [/e-?mail|(?<![a-z])e[\s_]mail|メール/i, "email"],
    [/(^|[^a-z])tel([^a-z]|no|num|nr|efo|$)|(user|home|mobile|work|office|contact|customer|member)tel([^a-z]|$)|phone|電話/i, "tel"],
    [/zip|postal|郵便/i, "postal-code"],
    [/addr|住所/i, "street-address"],
    [/birth|bday|生年月日|誕生/i, "bday"],
    [/user[\s_-]?name|login|ユーザー名/i, "username"],
    [/passw|pass[\s_-]word|パスワード/i, "current-password / new-password"],
    [/(?<!dis)card(?!inal)|(?<!a)cc[\s_-]?num|カード番号/i, "cc-number"],
    [/(?<!(?:(?<!pro)file|host|path|domain|class|tag|type|key|font|(?<![a-z])re)[\s_-]?)name|氏名|名前/i, "name"],
  ];
  /** camelCase の境目に空白を入れる。userTel を user Tel として、語の区切りで見るため。eMail のように、境目で切ると語が分かれるものもあるので、元の綴りも並べて見る。 */
  const words = (value: string): string => value.replace(/([a-z])([A-Z])/g, "$1 $2");
  const fields = Array.from(document.querySelectorAll<HTMLInputElement>("input, select, textarea")).filter(
    (el) => !["hidden", "submit", "button", "reset", "image", "file", "checkbox", "radio", "range", "color", "search"].includes(el.type),
  );
  const missingAutocomplete: (ElementInfo & { hint: string })[] = [];
  let hiddenPurposeFields = 0;
  for (const field of fields) {
    if (field.getAttribute("autocomplete")?.trim() || field.disabled) continue;
    const label = field.labels?.[0] ? kikori.shownWords(field.labels[0]) : (field.getAttribute("aria-label") ?? "");
    // 「Type name」のように、入力を促す言葉で始まる文は、その言葉を除いて見る。typeName (種類の名前) と取り違えないため。
    const shown = [field.getAttribute("placeholder") ?? "", label].map((text) => text.trim().replace(/^type\s+/i, ""));
    // 属性ごとに当てる。つなげて当てると、id="type" と placeholder="Name" が「type Name」に見え、名前の欄を見落とす。
    const clues = [field.type, field.name, field.id, ...shown].flatMap((text) => [text, words(text)]);
    const purpose = PURPOSES.find(([pattern]) => clues.some((clue) => pattern.test(clue)));
    // 見えない欄は、指摘にはしない。迷惑送信よけの欄のように、利用者が入力しないものがあるため。
    // 開いてから現れる欄かもしれないので、数だけ覚えておき、1.3.5 を確かめたことにはしない。
    if (purpose && !kikori.isVisible(field)) hiddenPurposeFields++;
    else if (purpose) missingAutocomplete.push({ ...kikori.describe(field), text: label.trim().slice(0, 80), hint: purpose[1] });
  }
  // autocomplete の値と、その値を使える欄の種類の組 (HTML 5.2 の表の Control group の列)。ここにない値は、すべて Text の組に入る。
  const GROUP_OF_TOKEN: Record<string, string> = {
    "cc-exp-month": "Numeric",
    "cc-exp-year": "Numeric",
    "transaction-amount": "Numeric",
    "bday-day": "Numeric",
    "bday-month": "Numeric",
    "bday-year": "Numeric",
    "cc-exp": "Month",
    bday: "Date",
    url: "URL",
    photo: "URL",
    impp: "URL",
    email: "E-mail",
    tel: "Tel",
    "new-password": "Password",
    "current-password": "Password",
    "street-address": "Multiline",
  };
  const TEXT_TOKENS =
    "name honorific-prefix given-name additional-name family-name honorific-suffix nickname organization-title username organization address-line1 address-line2 address-line3 address-level4 address-level3 address-level2 address-level1 country country-name postal-code cc-name cc-given-name cc-additional-name cc-family-name cc-number cc-csc cc-type transaction-currency language sex tel-country-code tel-national tel-area-code tel-local tel-local-prefix tel-local-suffix tel-extension";
  for (const token of TEXT_TOKENS.split(" ")) GROUP_OF_TOKEN[token] = "Text";
  // 比べるのは、type そのものが欄の目的を表す email と url だけにする。type が text や search の欄は、どの組にも入る。
  // number、date、month の欄は比べない。type は値の形式を決めるだけで、autocomplete の値が目的を正しく示していることがある。
  // たとえば type が number の欄の postal-code は、HTML の書き方としては合わないが、欄の目的は伝わる。
  // tel と password の欄は、どんな文字も受け付ける。数字のキーボードを出すために tel を使う例もあるので、比べない。
  const GROUP_OF_TYPE: Record<string, string> = { email: "E-mail", url: "URL" };
  const mismatchedAutocomplete: (ElementInfo & { type: string; autocomplete: string })[] = [];
  for (const field of document.querySelectorAll<HTMLInputElement>("input[autocomplete]")) {
    const group = GROUP_OF_TYPE[field.type];
    if (!group || field.disabled || !kikori.isVisible(field)) continue;
    const tokens = (field.getAttribute("autocomplete") ?? "").toLowerCase().trim().split(/\s+/);
    // 最後の webauthn は、欄の名前ではない。
    if (tokens.length > 1 && tokens[tokens.length - 1] === "webauthn") tokens.pop();
    const token = tokens[tokens.length - 1] ?? "";
    const wanted = GROUP_OF_TOKEN[token];
    // 一覧にない値は、axe の autocomplete-valid が調べる。
    if (!wanted || wanted === group) continue;
    // メールアドレスを利用者名に使うフォームは多い。type が email の欄の username は、目的と食い違わない。
    if (field.type === "email" && token === "username") continue;
    const label = field.labels?.[0] ? kikori.shownWords(field.labels[0]) : (field.getAttribute("aria-label") ?? "");
    mismatchedAutocomplete.push({ ...kikori.describe(field), text: label.trim().slice(0, 80), type: field.type, autocomplete: token });
  }

  const inputFields = kikori.inputFields();
  // 3.3.2: 欄を示す、画面に見える手がかりが、プレースホルダーだけの欄を探す。
  // 次のどれかがあれば、ほかの手がかりがあるとみなす。
  // - 欄に結び付いた見えるラベル。
  // - 表の同じ行にある見出しのセルと、欄より前にある文字だけのセル。同じ列の上にある見出しのセル。セルの中の欄が、その欄と並びだけのときに限る。
  // - 欄を含む dd の前にある dt。
  // - fieldset の legend など、グループの見える名前。グループの欄がすべて 1 行に並ぶときだけ数える。分けて入力する電話番号がその例になる。
  // - 欄の上下左右に見える文章。同じ行で隣り合う欄は、ひとまとまりとして扱い、まとまりの端から測る。
  // - 同じ行で隣にあるボタンとアイコン。文字がなくても数える (達成方法 G167 と、3.3.2 の解説にあるチャットの例)。
  // - 見出し。フォームの欄がひとつだけのときに数える (3.3.2 の解説の例)。欄がいくつもあると、見出しはどの欄のことかを示さない。
  // 文章と欄の間に別の欄があれば、その文章は別の欄のものとして数えない。
  // https://www.w3.org/WAI/WCAG22/Understanding/labels-or-instructions.html
  // https://www.w3.org/WAI/WCAG22/Techniques/general/G167
  const placeholderOnly: (ElementInfo & { placeholder: string })[] = [];
  const PLACEHOLDER_TYPES = ["text", "search", "url", "tel", "email", "password", "number"];
  const MAX_HINTED = 100;
  const allHinted = inputFields.filter((el) => {
    if (!kikori.isVisible(el)) return false;
    if (el instanceof HTMLInputElement) return PLACEHOLDER_TYPES.includes(el.type) && el.placeholder.trim() !== "";
    if (el instanceof HTMLTextAreaElement) return el.placeholder.trim() !== "";
    return (el.getAttribute("aria-placeholder") ?? "").trim() !== "";
  });
  const hinted = allHinted.slice(0, MAX_HINTED);
  /** プレースホルダーのある欄のうち、周りを調べきれなかった数 */
  let placeholderUnexamined = allHinted.length - hinted.length;
  if (hinted.length > 0) {
    const NEAR_PX = 150;
    /** 同じ行で、これより近くに並ぶ欄は、ひとまとまりとして扱う (px) */
    const RUN_GAP_PX = 32;
    /** アイコンとみなす大きさの上限と、欄からの距離の上限 (px)。大きさは 1.3.6 の材料と同じ。 */
    const ICON_PX = 48;
    const MAX_BOXES = 5000;
    const SKIP = ["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "OPTION", "TEXTAREA"];
    const BUTTON = "button, [role='button'], input[type='submit'], input[type='button'], input[type='reset'], input[type='image']";
    const HEADING = "h1, h2, h3, h4, h5, h6, [role='heading']";
    const ICON_CLASS = /(^|[\s_-])(icon|icons|fa|fas|far|fab|glyphicon|material-icons|bi)([\s_-]|$)/i;
    const CELL = "td, th, [role='cell'], [role='gridcell'], [role='columnheader'], [role='rowheader']";
    const ROW = "tr, [role='row']";
    const TABLE = "table, [role='table'], [role='grid'], [role='treegrid']";
    /** 1px の箱に切り詰めて隠した文字 (sr-only など) か、画面の外へ出した文字か */
    const tuckedAway = (el: Element): boolean => {
      for (let cur: Element | null = el, depth = 0; cur && depth < 4; cur = kikori.flatParent(cur), depth++) {
        // display: contents の要素は箱を持たないので、大きさが 0 でも、文字を切り詰めていない。
        if (getComputedStyle(cur).display === "contents") continue;
        const rect = cur.getBoundingClientRect();
        if (rect.width <= 1 || rect.height <= 1 || rect.right + scrollX < 0 || rect.bottom + scrollY < 0) return true;
      }
      return false;
    };
    const shownText = (el: Element | null): boolean => el instanceof HTMLElement && kikori.isVisible(el) && !tuckedAway(el) && kikori.shownWords(el).trim() !== "";
    const overlap = (a1: number, a2: number, b1: number, b2: number): number => Math.min(a2, b2) - Math.max(a1, b1);
    const fieldBoxes = inputFields.filter((el) => kikori.isVisible(el)).map((el) => ({ el, rect: el.getBoundingClientRect() }));
    const holdsField = (el: Element): boolean => fieldBoxes.some((other) => kikori.flatContains(el, other.el));

    // 同じ行で隣り合う欄のまとまり。分けて入力する電話番号のように、ひとつのラベルが並んだ欄の全部を示すことがある。
    const entries = hinted.map((field) => {
      const box = field.getBoundingClientRect();
      const members = new Set<Element>([field]);
      let left = box.left;
      let right = box.right;
      for (let grew = true; grew; ) {
        grew = false;
        for (const other of fieldBoxes) {
          const o = other.rect;
          if (members.has(other.el) || overlap(o.top, o.bottom, box.top, box.bottom) <= Math.min(o.height, box.height) / 2) continue;
          const before = o.right <= left + 2 && left - o.right <= RUN_GAP_PX;
          const after = o.left >= right - 2 && o.left - right <= RUN_GAP_PX;
          if (!before && !after) continue;
          members.add(other.el);
          left = Math.min(left, o.left);
          right = Math.max(right, o.right);
          grew = true;
        }
      }
      return { field, box, left, right, members };
    });

    // 文字、ボタン、アイコンの箱を集める。長いページでも欄のそばを見落とさないように、どれかの欄に近いものだけを残す。
    const near = (r: DOMRect): boolean => entries.some(({ box, left, right }) => r.left < right + NEAR_PX && r.right > left - NEAR_PX && r.top < box.bottom + NEAR_PX && r.bottom > box.top - NEAR_PX);
    const boxes: { rect: DOMRect; el: Element; kind: "text" | "button" | "icon"; heading: boolean }[] = [];
    const range = document.createRange();
    // body のない SVG などの文書は、HTML を前提にするこの検査では扱えない。何も見つからなかったことにせず、null のまま読んで失敗させる (failedOnMissingElement)。
    const page = (document.body ?? (document.documentElement.localName === "html" ? document.documentElement : null)) as HTMLElement;
    let cut = false;
    for (const node of kikori.textNodes(page)) {
      const parent = kikori.textOwner(node);
      if (!parent || node.data.trim() === "" || SKIP.includes(parent.tagName)) continue;
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0 || !near(rect) || !kikori.isVisible(parent) || tuckedAway(parent)) continue;
      if (boxes.length >= MAX_BOXES) {
        cut = true;
        break;
      }
      boxes.push({ rect, el: parent, kind: kikori.flatClosest(parent, BUTTON) ? "button" : "text", heading: kikori.flatClosest(parent, HEADING) !== null });
    }
    // 文字のないボタンも、隣にあれば手がかりになる。
    for (const button of kikori.queryAll(BUTTON, page)) {
      const rect = button.getBoundingClientRect();
      if (near(rect) && kikori.isVisible(button)) boxes.push({ rect, el: button, kind: "button", heading: false });
    }
    // ボタンでないアイコンも、欄のすぐ隣にあれば、見える手がかりになる。虫眼鏡の付いた検索の欄がその例になる。
    for (const icon of kikori.queryAll<HTMLElement | SVGElement>("svg, img, [role='img'], i[class], span[class]", page)) {
      const rect = icon.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0 || rect.width > ICON_PX || rect.height > ICON_PX || !near(rect)) continue;
      const graphic = icon.matches("svg, img, [role='img']") || (ICON_CLASS.test(icon.getAttribute("class") ?? "") && kikori.wordsOf(icon).trim().length <= 1);
      if (graphic && !kikori.flatClosest(icon, BUTTON) && kikori.isVisible(icon)) boxes.push({ rect, el: icon, kind: "icon", heading: false });
    }

    /** 表、定義リスト、グループの作りから分かる手がかりがあるか */
    const structuralCue = (field: Element, box: DOMRect, members: Set<Element>): boolean => {
      const cell = kikori.flatClosest(field, CELL);
      const row = cell && kikori.flatClosest(cell, ROW);
      // セルの中の欄が、この欄とその並びだけのときに限る。レイアウト用の表では、ひとつのセルにフォームの全体が入り、行の文章はどの欄も示さない。
      if (cell && row && fieldBoxes.every((other) => !kikori.flatContains(cell, other.el) || members.has(other.el))) {
        const cells = kikori.flatQuery(row, CELL).filter((other) => kikori.flatClosest(other, ROW) === row);
        const index = cells.indexOf(cell);
        // 同じ行の見出しのセルと、欄より前にある文字だけのセル。セルの幅が広くても、同じ行の文章は欄を示す。
        if (cells.some((other, i) => other !== cell && (i < index || other.matches("th, [role='rowheader']")) && !holdsField(other) && shownText(other))) return true;
        // 同じ列の上にある見出しのセル。数量の欄が縦に並ぶ表では、列の見出しがすべての行の欄を示す。
        const table = kikori.flatClosest(row, TABLE);
        const column = cell.getBoundingClientRect();
        for (const head of table ? kikori.flatQuery(table, "th, [role='columnheader']") : []) {
          if (kikori.flatClosest(head, TABLE) !== table || kikori.flatClosest(head, ROW) === row || /^row/.test(head.getAttribute("scope") ?? "") || holdsField(head)) continue;
          const h = head.getBoundingClientRect();
          if (h.bottom <= box.top + 2 && overlap(h.left, h.right, column.left, column.right) > 0 && shownText(head)) return true;
        }
      }
      const dd = kikori.flatClosest(field, "dd");
      for (let prev = dd?.previousElementSibling ?? null; prev; prev = prev.previousElementSibling) {
        if (prev.tagName !== "DT") continue;
        if (shownText(prev)) return true;
        break;
      }
      const group = kikori.flatClosest(field, "fieldset, [role='group'], [role='radiogroup']");
      if (group) {
        const names = [group.matches("fieldset") ? group.querySelector(":scope > legend") : null, ...kikori.referencedBy(group, "aria-labelledby")];
        const inside = fieldBoxes.filter((other) => kikori.flatContains(group, other.el));
        if (names.some(shownText) && inside.every(({ rect: o }) => overlap(o.top, o.bottom, box.top, box.bottom) > 0)) return true;
      }
      return false;
    };

    for (const { field, box, left: runLeft, right: runRight, members } of cut ? [] : entries) {
      const input = field as HTMLInputElement;
      const labels = [...Array.from(input.labels ?? []), ...kikori.referencedBy(field, "aria-labelledby")];
      if (labels.some(shownText) || structuralCue(field, box, members)) continue;
      const scope = kikori.flatClosest(field, "form") ?? page;
      const alone = fieldBoxes.filter((other) => kikori.flatContains(scope, other.el)).length === 1;
      const others = fieldBoxes.filter((other) => !members.has(other.el));
      const cued = boxes.some((item) => {
        if (kikori.flatContains(field, item.el)) return false;
        // 見出しは、フォームの欄がひとつだけのときに数える。
        if (item.heading && !alone) return false;
        const r = item.rect;
        const sameRow = overlap(r.top, r.bottom, box.top, box.bottom) > 0;
        // アイコンは、同じ行で、欄に重なるか、すぐ隣にあるものだけを数える。
        if (item.kind === "icon") return sameRow && r.left < box.right + ICON_PX && r.right > box.left - ICON_PX;
        const sameColumn = overlap(r.left, r.right, box.left, box.right) > 0;
        const horizontal = sameRow && (r.right <= box.left + 2 || r.left >= box.right - 2);
        const vertical = !horizontal && sameColumn && (r.bottom <= box.top + 2 || r.top >= box.bottom - 2);
        if (!horizontal && !vertical) return false;
        // ボタンは、同じ行で隣にあるものだけを数える。フォームの下の送信ボタンは、どの欄のことかを示さない。
        if (item.kind === "button" && !horizontal) return false;
        // 横の距離は、隣り合う欄のまとまりの端から測る。
        const gap = horizontal ? Math.max(r.left - runRight, runLeft - r.right, 0) : Math.max(r.top - box.bottom, box.top - r.bottom);
        if (gap > NEAR_PX) return false;
        // 文章と欄を合わせた範囲。この中に、まとまりの外の欄があれば、文章はその欄のものとみなす。
        const left = Math.min(r.left, box.left);
        const top = Math.min(r.top, box.top);
        const right = Math.max(r.right, box.right);
        const bottom = Math.max(r.bottom, box.bottom);
        return !others.some(({ rect: o }) => {
          if (horizontal) return o.left >= Math.min(r.right, box.right) - 2 && o.right <= Math.max(r.left, box.left) + 2 && overlap(o.top, o.bottom, top, bottom) > 0;
          return o.top >= Math.min(r.bottom, box.bottom) - 2 && o.bottom <= Math.max(r.top, box.top) + 2 && overlap(o.left, o.right, left, right) > 0;
        });
      });
      if (cued) continue;
      const placeholder = (input.placeholder || field.getAttribute("aria-placeholder") || "").replace(/\s+/g, " ").trim().slice(0, 80);
      placeholderOnly.push({ ...kikori.describe(field), placeholder });
    }
    // 箱が多すぎて集めきれなかったときは、そばの文章を見落としているおそれがあるので、どの欄も指摘にしない。
    if (cut) placeholderUnexamined = allHinted.length;
  }
  const hasInputFields = inputFields.length > 0;
  const hasNativeFields = document.querySelector("input:not([type='hidden']), select, textarea, [contenteditable]") !== null;
  // 1.3.5 は、利用者の情報を入力する欄で調べる。ボタン、チェックボックス、ラジオボタン、ファイルや色を選ぶ欄、無効な欄、contenteditable は数えない。
  const hasVisibleNativeFields = Array.from(
    document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
      "input:not([type]), input[type='text'], input[type='email'], input[type='tel'], input[type='url'], input[type='password'], input[type='number'], input[type='date'], input[type='month'], select, textarea",
    ),
  ).some((el) => !el.disabled && kikori.isVisible(el));
  // role で作った欄 (role="textbox" など) も、入力を受け付ける部品として数える。
  const hasFormControls = hasNativeFields || hasInputFields;

  // form-errors が試すフォームの条件に合わせる (forms.ts の planForms)。欄のないフォームと、送信ボタンのないフォームは、試さない。
  const FORM_FIELD = 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]), select, textarea';
  const FORM_SUBMIT = 'button:not([type="button"]):not([type="reset"]), input[type="submit"], input[type="image"]';
  const hasSubmittableForms = Array.from(document.querySelectorAll("form")).some(
    (form) =>
      Array.from(form.querySelectorAll<HTMLInputElement>(FORM_FIELD)).some((el) => kikori.isVisible(el) && !el.disabled) &&
      Array.from(form.querySelectorAll<HTMLElement>(FORM_SUBMIT)).some((el) => kikori.isVisible(el)),
  );
  const hasMediaElements = anyIn("video, audio");
  const hasJapanese = kikori.queryAll<HTMLElement>("[lang]").some((el) => /^ja\b/i.test(el.lang) && kikori.shownWords(el).trim() !== "");

  return { smallTargets, crowdedTargets, textBlocks, autoplay, hasMedia, hasTopLevelMedia, hasFrame, hasFormControls, hasNativeFields, hasVisibleNativeFields, hasInputFields, hasSubmittableForms, hasMediaElements, hasScripts: pageHasScripts, hasJapanese, missingAutocomplete, hiddenPurposeFields, mismatchedAutocomplete, placeholderOnly, placeholderUnexamined };
}

/**
 * ブラウザ側で実行する。変化した範囲にある要素を、その範囲の番号と一緒に返す。
 * すでにアニメーションの宣言から見つけた要素と、その内側や外側の要素は除く。
 */
function locateMotion(input: { regions: Region[]; declared: string[] }): (ElementInfo & { tag: string; region: Region; index: number })[] {
  const kikori = window.__kikori;
  const declared = input.declared.map((selector) => document.querySelector(selector)).filter((el): el is Element => el !== null);
  const found = new Map<Element, { region: Region; index: number }>();
  for (const [index, region] of input.regions.entries()) {
    const el = document.elementFromPoint(region.x + region.width / 2, region.y + region.height / 2);
    if (!el || el === document.documentElement || el === document.body) continue;
    if (declared.some((known) => known.contains(el) || el.contains(known))) continue;
    if ([...found.keys()].some((known) => known.contains(el) || el.contains(known))) continue;
    found.set(el, { region, index });
  }
  return Array.from(found, ([el, at]) => ({ ...kikori.describe(el), tag: el.tagName.toLowerCase(), ...at }));
}

/** ブラウザ側で実行する。5 秒を超えて動き続ける要素を返す。 */
function collectMoving(): MovingElement[] {
  const kikori = window.__kikori;
  const found = new Map<Element, number | null>();
  for (const animation of document.getAnimations()) {
    if (animation.playState !== "running") continue;
    const effect = animation.effect;
    if (!(effect instanceof KeyframeEffect) || !effect.target) continue;
    const timing = effect.getComputedTiming();
    const end = typeof timing.endTime === "number" ? timing.endTime : Number(timing.endTime);
    const endless = timing.iterations === Infinity || !Number.isFinite(end);
    if (!endless && end <= 5000) continue;
    if (!kikori.isVisible(effect.target)) continue;
    found.set(effect.target, endless ? null : end);
  }
  return Array.from(found, ([el, durationMs]) => ({ ...kikori.describe(el), durationMs }));
}
