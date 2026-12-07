import type { Page } from "playwright";
import { tr } from "../../i18n.js";
import { judgeLanguage, probeLanguage } from "../language.js";
import { judgeMedia, probeMedia, type MediaInfo } from "../media.js";
import { withPage } from "../page.js";
import { probePseudoHeadings } from "../pseudoHeadings.js";
import { hasPurposeTargets, probePurpose } from "../purpose.js";
import { isExperimental } from "../settings.js";
import { unexamined } from "../unexamined.js";
import { watchStreams } from "../streams.js";
import { probeWriting, writingCriteria } from "../writing.js";
import { changedRegions, decodePng, type Region } from "../pixels.js";
import { SC, summarize, type CheckResult, type Finding } from "../../types.js";
import type { ElementInfo } from "../helpers.js";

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
}

interface TextBlock extends ElementInfo {
  justified: boolean;
  /** 行の高さを文字サイズで割った値 */
  lineHeightRatio: number;
  /** 1 行に入るおよその文字数 */
  charsPerLine: number;
  charLimit: number;
}

interface StaticReport {
  smallTargets: SmallTarget[];
  /** 24 × 24px に届かず、周りとの間隔も足りないターゲット */
  crowdedTargets: SmallTarget[];
  textBlocks: TextBlock[];
  autoplay: AutoplayMedia[];
  hasMedia: boolean;
  hasFormControls: boolean;
  /** input、select、textarea か、contenteditable の要素があるか。autocomplete を調べられるのは、これらだけ。 */
  hasNativeFields: boolean;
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
    if (media.seconds === null) doubts.push(tr("再生が続く長さを読み取れませんでした。", "How long it plays could not be read."));
    else if (media.seconds <= 3) doubts.push(tr(`メディアの長さは ${media.seconds.toFixed(1)} 秒ですが、スクリプトが繰り返し再生するかもしれません。`, `The media lasts ${media.seconds.toFixed(1)} seconds, but a script may play it again.`));
    if (media.pageHasButtons) doubts.push(tr("ページにリンクや操作部品があり、その中に音を止める手段があるかもしれません。", "The page has links or controls, and one of them may be a way to stop the sound."));
    if (media.pageHasScripts) doubts.push(tr("ページにスクリプトがあり、音を 3 秒以内に止めたり、止める手段を用意したりしているかもしれません。", "The page has scripts, which may stop the sound within 3 seconds or provide a way to stop it."));
    const certain = doubts.length === 0;
    findings.push({
      sc: SC.audioControl,
      severity: certain ? "fail" : "review",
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
    });
  }
  return findings;
}

interface MovingElement extends ElementInfo {
  durationMs: number | null;
}

const MAX_REPORTED = 15;
const MIN_TARGET = 44;
/** 読み込みからこの時間が過ぎたあとの動きを調べる (ミリ秒) */
const MOTION_AFTER_MS = 5000;
/** 撮り比べる枚数と、その間隔 (ミリ秒) */
const MOTION_FRAMES = 3;
const MOTION_INTERVAL_MS = 400;

export async function checkPresentation(options: PresentationOptions): Promise<CheckResult> {
  const viewport = { width: options.width ?? 1280, height: options.height ?? 720 };

  const looksAtMedia = isExperimental("media") && options.media !== false;
  // ストリーミング配信の一覧ファイルは、読み込みの途中で流れてくる。ページを読み込む前から見ておく。
  const beforeLoad = looksAtMedia ? async (page: Page): Promise<void> => watchStreams(page) : undefined;

  return withPage({ ...options, viewport, ...(beforeLoad ? { beforeLoad } : {}) }, async (page) => {
    const loadedAt = Date.now();
    const findings: Finding[] = [];
    const notes: string[] = [];
    const report = await page.evaluate(collectStatic, MIN_TARGET);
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

    for (const target of report.smallTargets.slice(0, MAX_REPORTED)) {
      findings.push({
        sc: SC.targetSize,
        severity: "fail",
        selector: target.selector,
        message: tr(`押せる範囲が ${target.width} × ${target.height}px で、${MIN_TARGET} × ${MIN_TARGET}px に届きません。padding や min-height で広げてください。`, `The target is ${target.width} × ${target.height}px, smaller than ${MIN_TARGET} × ${MIN_TARGET}px. Enlarge it with padding or min-height.`),
        details: { width: target.width, height: target.height, text: target.text },
      });
    }
    if (report.smallTargets.length > MAX_REPORTED) {
      notes.push(tr(`小さいターゲットは ${report.smallTargets.length} 件あり、小さい順に ${MAX_REPORTED} 件だけを報告しています。`, `${report.smallTargets.length} small targets found; only the ${MAX_REPORTED} smallest are reported.`));
    }

    for (const target of report.crowdedTargets.slice(0, MAX_REPORTED)) {
      findings.push({
        sc: SC.targetSizeMinimum,
        severity: "fail",
        selector: target.selector,
        message: tr(
          `押せる範囲が ${target.width} × ${target.height}px で、24 × 24px に届きません。隣の操作部品との間隔も足りないため、押し間違えやすくなっています。大きさか間隔を広げてください。`,
          `The target is ${target.width} × ${target.height}px, smaller than 24 × 24px, and it is too close to a neighbouring control for the spacing exception to apply. Enlarge it or add spacing.`,
        ),
        details: { width: target.width, height: target.height, text: target.text },
      });
    }
    if (report.crowdedTargets.length > MAX_REPORTED) {
      notes.push(
        tr(
          `24px に届かず間隔も足りないターゲットは ${report.crowdedTargets.length} 件あり、小さい順に ${MAX_REPORTED} 件だけを報告しています。`,
          `${report.crowdedTargets.length} targets are below 24px without enough spacing; only the ${MAX_REPORTED} smallest are reported.`,
        ),
      );
    }

    const justified = report.textBlocks.filter((b) => b.justified);
    const tight = report.textBlocks.filter((b) => b.lineHeightRatio < 1.5);
    const long = report.textBlocks.filter((b) => b.charsPerLine > b.charLimit);
    for (const block of justified.slice(0, MAX_REPORTED)) {
      findings.push({
        sc: SC.visualPresentation,
        severity: "fail",
        selector: block.selector,
        message: tr("文章が両端揃えになっています。単語や文字の間隔が不ぞろいになるため、左揃えにしてください。", "The text is justified. Spacing between words and characters becomes uneven; align it to the left."),
        details: { text: block.text },
      });
    }
    for (const block of tight.slice(0, MAX_REPORTED)) {
      findings.push({
        sc: SC.visualPresentation,
        severity: "fail",
        selector: block.selector,
        message: tr(`行の高さが文字サイズの ${block.lineHeightRatio.toFixed(2)} 倍で、1.5 倍に届きません。`, `Line height is ${block.lineHeightRatio.toFixed(2)} times the font size, below 1.5.`),
        details: { lineHeightRatio: Number(block.lineHeightRatio.toFixed(2)), text: block.text },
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

    for (const input of report.missingAutocomplete.slice(0, MAX_REPORTED)) {
      findings.push({
        sc: SC.inputPurpose,
        severity: "review",
        selector: input.selector,
        message: tr(`利用者自身の情報 (${input.hint}) を入力する欄に見えますが、autocomplete 属性がありません。該当する場合は、対応する値を指定してください。`, `Looks like a field for the user's own information (${input.hint}) but has no autocomplete attribute. If so, set the matching value.`),
        details: { hint: input.hint, text: input.text },
      });
    }

    // 動きの検査では、利用者が動きを減らす設定にしていない状態を基準にする。
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.waitForTimeout(100);
    const moving = await page.evaluate(collectMoving);

    // 宣言のない動き (スクリプトによる書き換え、動画、GIF、canvas) は、画面を撮り比べて見つける。
    // 2.2.2 が問題にするのは 5 秒を超えて続く動きなので、読み込みから 5 秒が過ぎるのを待つ。
    const regions: Region[] = [];
    if (options.motion === false) {
      notes.push(
        tr(
          "motion に false が指定されたため、画面の撮り比べは行っていません。スクリプト、動画、GIF、canvas による動きは、2.2.2 の検査に含まれていません。",
          "motion was set to false, so screenshots were not compared. Motion made by scripts, videos, GIFs and canvas is not covered by the 2.2.2 check.",
        ),
      );
    } else {
      await page.waitForTimeout(Math.max(0, MOTION_AFTER_MS - (Date.now() - loadedAt)));
      const frames = [];
      for (let i = 0; i < MOTION_FRAMES; i++) {
        if (i > 0) await page.waitForTimeout(MOTION_INTERVAL_MS);
        frames.push(decodePng(await page.screenshot({ type: "png", caret: "hide" })));
      }
      for (let i = 1; i < frames.length; i++) regions.push(...changedRegions(frames[i - 1]!, frames[i]!));
    }
    const undeclared = await page.evaluate(locateMotion, { regions: regions.slice(0, 60), declared: moving.map((m) => m.selector) });
    for (const el of undeclared.slice(0, MAX_REPORTED)) {
      findings.push({
        sc: SC.pauseStopHide,
        severity: "review",
        selector: el.selector,
        message: tr(
          "読み込みから 5 秒を過ぎても、この部分の表示が変わり続けています。ほかの内容と並んで表示される場合は、一時停止、停止、非表示のいずれかの手段があるか確認してください。",
          "This part of the page is still changing more than 5 seconds after load. If it is shown alongside other content, check that it can be paused, stopped or hidden.",
        ),
        details: { detectedBy: "frames", tag: el.tag, region: el.region, text: el.text },
      });
    }

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForTimeout(100);
    const stillMoving = new Set((await page.evaluate(collectMoving)).map((m) => m.selector));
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
    const needsJudgment = [...(pseudoHeadings.total > 0 ? ["1.3.1"] : []), ...(report.hasInputFields ? ["3.3.2", "3.3.5"] : []), ...(media?.needsJudgment ?? []), ...fromContent];
    return {
      check: "presentation",
      url: options.url,
      viewport,
      summary: summarize(findings),
      findings,
      checked: ["1.4.8", "2.2.2", "2.5.5", "2.5.8", ...(report.hasMedia ? ["1.4.2"] : []), ...(report.hasNativeFields ? ["1.3.5"] : [])],
      // 音声や映像を埋め込む要素、入力欄がなければ、それぞれに関する達成基準は該当しないと推定する。
      // 1.4.2 は除く。スクリプトは、要素を置かずに音を鳴らせる (new Audio() や Web Audio API)。
      inapplicable: [
        ...(report.hasMedia ? (media?.inapplicable ?? []) : ["1.2.1", "1.2.2", "1.2.3", "1.2.4", "1.2.5", "1.2.6", "1.2.7", "1.2.8", "1.2.9", "1.4.7"]),
        ...(report.hasFormControls ? [] : ["1.3.5", "3.3.1", "3.3.3", "3.3.4", "3.3.5", "3.3.6"]),
        // 送信ボタンだけのように、値を入力する欄がなければ、ラベルや説明を求める欄もない。
        ...(report.hasInputFields ? [] : ["3.3.2"]),
      ],
      ...(needsJudgment.length > 0 ? { needsJudgment } : {}),
      ...(gaps.length > 0 ? { unexamined: gaps } : {}),
      data: {
        hasMedia: report.hasMedia,
        hasFormControls: report.hasFormControls,
        hasInputFields: report.hasInputFields,
        ...(pseudoHeadings.total > 0 ? { headingCandidates: pseudoHeadings.candidates, headingCandidatesTotal: pseudoHeadings.total, bodyText: pseudoHeadings.baseline } : {}),
      },
      ...(notes.length > 0 ? { notes } : {}),
    };
  });
}

/** ブラウザ側で実行する。外側の変数は参照できない。 */
function collectStatic(minTarget: number): StaticReport {
  const kikori = window.__kikori;
  const INTERACTIVE =
    'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [role="menuitem"], [tabindex]:not([tabindex="-1"])';

  const hasSiblingText = (el: Element): boolean => {
    const parent = el.parentElement;
    if (!parent) return false;
    for (const node of parent.childNodes) {
      if (node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== "") return true;
    }
    return false;
  };

  const smallTargets: SmallTarget[] = [];
  /** 画面上の操作部品の位置。24px の基準で、間隔を確かめるのに使う。 */
  const placed: { el: Element; rect: DOMRect }[] = [];
  for (const el of document.querySelectorAll(INTERACTIVE)) {
    if ((el as HTMLInputElement).disabled || el.closest("[inert], [aria-hidden='true']")) continue;
    let rect = el.getBoundingClientRect();
    // ラベルと結び付いた入力欄は、ラベルも押せる範囲に含まれる。
    const label = (el as HTMLInputElement).labels?.[0];
    if (label) {
      const l = label.getBoundingClientRect();
      const left = Math.min(rect.left, l.left);
      const top = Math.min(rect.top, l.top);
      rect = new DOMRect(left, top, Math.max(rect.right, l.right) - left, Math.max(rect.bottom, l.bottom) - top);
    } else if (!kikori.isVisible(el)) {
      continue;
    }
    if (rect.width <= 0 || rect.height <= 0) continue;
    // 文章の中に置かれたリンクは、達成基準の例外にあたる。
    const inline = getComputedStyle(el).display === "inline" && hasSiblingText(el);
    if (!inline) placed.push({ el, rect });
    if (rect.width >= minTarget && rect.height >= minTarget) continue;
    if (inline) continue;
    smallTargets.push({ ...kikori.describe(el), width: Math.round(rect.width), height: Math.round(rect.height) });
  }
  smallTargets.sort((a, b) => a.width * a.height - b.width * b.height);

  // 2.5.8: 24 × 24px に届かないターゲットは、中心に置いた直径 24px の円が、ほかのターゲットにも、
  // ほかの小さいターゲットの円にも重ならなければ、間隔による例外として認められる。
  const MIN = 24;
  const undersized = placed.filter(({ rect }) => rect.width < MIN || rect.height < MIN);
  const center = (rect: DOMRect): { x: number; y: number } => ({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  const crowdedTargets: SmallTarget[] = [];
  for (const target of undersized) {
    const c = center(target.rect);
    const crowded = placed.some((other) => {
      if (other.el === target.el || other.el.contains(target.el) || target.el.contains(other.el)) return false;
      if (other.rect.width < MIN || other.rect.height < MIN) {
        const o = center(other.rect);
        return Math.hypot(c.x - o.x, c.y - o.y) < MIN;
      }
      const dx = Math.max(other.rect.left - c.x, 0, c.x - other.rect.right);
      const dy = Math.max(other.rect.top - c.y, 0, c.y - other.rect.bottom);
      return Math.hypot(dx, dy) < MIN / 2;
    });
    if (crowded) crowdedTargets.push({ ...kikori.describe(target.el), width: Math.round(target.rect.width), height: Math.round(target.rect.height) });
  }
  crowdedTargets.sort((a, b) => a.width * a.height - b.width * b.height);

  const textBlocks: TextBlock[] = [];
  for (const el of document.body.querySelectorAll("p, li, dd, blockquote")) {
    if (!kikori.isVisible(el)) continue;
    const text = ((el as HTMLElement).innerText ?? "").replace(/\s+/g, " ").trim();
    if (text.length < 20) continue;
    const style = getComputedStyle(el);
    const fontSize = parseFloat(style.fontSize);
    if (!fontSize) continue;
    // line-height: normal は書体によるが、おおむね 1.2 倍前後になる。
    const lineHeight = style.lineHeight === "normal" ? fontSize * 1.2 : parseFloat(style.lineHeight);
    const rect = el.getBoundingClientRect();
    const lines = Math.round(rect.height / lineHeight);
    // 和文は全角 1 文字が 1em、欧文は 1 文字がおよそ 0.5em として見積もる。
    const cjk = (text.match(/[぀-ヿ㐀-鿿＀-￯]/g) ?? []).length / text.length > 0.3;
    const capacity = rect.width / (cjk ? fontSize : fontSize * 0.5);
    textBlocks.push({
      ...kikori.describe(el),
      justified: style.textAlign === "justify",
      // 1 行しかない文章では、行の高さも行の長さも読みやすさに影響しない。
      lineHeightRatio: lines >= 2 ? lineHeight / fontSize : 1.5,
      charsPerLine: lines >= 2 ? capacity : 0,
      charLimit: cjk ? 40 : 80,
    });
  }

  /** 再生が続く長さ (秒)。繰り返し再生は、終わらないものとして扱う。読めないときは null を返す。 */
  const playSeconds = (m: HTMLMediaElement): number | null => {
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
  const pageHasButtons = document.querySelector(CONTROLS) !== null;
  const pageHasScripts = document.querySelector("script") !== null || Array.from(document.querySelectorAll("*")).some((el) => el.getAttributeNames().some((name) => name.startsWith("on")));
  const autoplay = Array.from(document.querySelectorAll<HTMLMediaElement>("video[autoplay], audio[autoplay]"))
    .filter((m) => !m.muted)
    .map((m) => ({ ...kikori.describe(m), hasControls: m.controls, seconds: playSeconds(m), pageHasButtons, pageHasScripts }));

  const hasMedia = document.querySelector("video, audio, iframe, object, embed") !== null;

  const PURPOSES: [RegExp, string][] = [
    [/e-?mail|メール/i, "email"],
    [/tel|phone|電話/i, "tel"],
    [/zip|postal|郵便/i, "postal-code"],
    [/addr|住所/i, "street-address"],
    [/birth|bday|生年月日|誕生/i, "bday"],
    [/user-?name|login|ユーザー名/i, "username"],
    [/passw|パスワード/i, "current-password / new-password"],
    [/card|カード番号/i, "cc-number"],
    [/name|氏名|名前/i, "name"],
  ];
  const fields = Array.from(document.querySelectorAll<HTMLInputElement>("input, select, textarea")).filter(
    (el) => !["hidden", "submit", "button", "reset", "image", "file", "checkbox", "radio", "range", "color", "search"].includes(el.type),
  );
  const missingAutocomplete: (ElementInfo & { hint: string })[] = [];
  for (const field of fields) {
    if (field.getAttribute("autocomplete")?.trim() || field.disabled) continue;
    const label = field.labels?.[0]?.innerText ?? field.getAttribute("aria-label") ?? "";
    const clue = [field.type, field.name, field.id, field.getAttribute("placeholder") ?? "", label].join(" ");
    const purpose = PURPOSES.find(([pattern]) => pattern.test(clue));
    if (purpose) missingAutocomplete.push({ ...kikori.describe(field), text: label.trim().slice(0, 80), hint: purpose[1] });
  }
  const hasInputFields = kikori.inputFields().length > 0;
  const hasNativeFields = document.querySelector("input:not([type='hidden']), select, textarea, [contenteditable]") !== null;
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
  const hasMediaElements = document.querySelector("video, audio") !== null;
  const hasJapanese = Array.from(document.querySelectorAll<HTMLElement>("[lang]")).some((el) => /^ja\b/i.test(el.lang) && (el.innerText ?? "").trim() !== "");

  return { smallTargets, crowdedTargets, textBlocks, autoplay, hasMedia, hasFormControls, hasNativeFields, hasInputFields, hasSubmittableForms, hasMediaElements, hasScripts: pageHasScripts, hasJapanese, missingAutocomplete };
}

/**
 * ブラウザ側で実行する。変化した範囲にある要素を返す。
 * すでにアニメーションの宣言から見つけた要素と、その内側や外側の要素は除く。
 */
function locateMotion(input: { regions: Region[]; declared: string[] }): (ElementInfo & { tag: string; region: Region })[] {
  const kikori = window.__kikori;
  const declared = input.declared.map((selector) => document.querySelector(selector)).filter((el): el is Element => el !== null);
  const found = new Map<Element, Region>();
  for (const region of input.regions) {
    const el = document.elementFromPoint(region.x + region.width / 2, region.y + region.height / 2);
    if (!el || el === document.documentElement || el === document.body) continue;
    if (declared.some((known) => known.contains(el) || el.contains(known))) continue;
    if ([...found.keys()].some((known) => known.contains(el) || el.contains(known))) continue;
    found.set(el, region);
  }
  return Array.from(found, ([el, region]) => ({ ...kikori.describe(el), tag: el.tagName.toLowerCase(), region }));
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
