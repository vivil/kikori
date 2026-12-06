import { tr } from "../../i18n.js";
import { getPlatform } from "../page.js";
import { checkAxe } from "./axe.js";
import { checkKeyboardFocus } from "./focus.js";
import { checkFormErrors } from "./formErrors.js";
import { checkInteraction } from "./interaction.js";
import { checkPresentation } from "./presentation.js";
import { checkJaReading } from "./reading.js";
import { checkReflow } from "./reflow.js";
import { checkStates } from "./states.js";
import { checkTextSpacing } from "./textSpacing.js";
import { checkExtraReviews } from "./extraReviews.js";
import { checkTimeLimits } from "./timing.js";
import { isExperimental } from "../settings.js";
import { type Level, type WcagVersion } from "../../criteria.js";
import { ALWAYS_JUDGED } from "../evidence.js";
import { limitToLevel, summarizeCriteria as summarize, type CriteriaSummary, type CriterionRow, type CriterionStatus, type Judgment, type Verdict } from "../../summary.js";
import { CORE_VERSION } from "../../version.js";
import { type CheckResult } from "../../types.js";

export { limitToLevel };
export type { CriteriaSummary, CriterionRow, CriterionStatus, Judgment, Verdict };

export interface AuditOptions {
  url: string;
  /** 目標とする適合レベル。既定値は AA。 */
  level?: Level;
  /** 対象とする WCAG のバージョン。既定値は 2.2。 */
  wcag?: WcagVersion;
  /** 呼び出し側のモデルや人が下した判断。達成基準の一覧に反映する。 */
  judgments?: Judgment[];
  waitForSelector?: string;
  waitMs?: number;
  /** 画面を撮り比べて、宣言のない動きを探すか。既定値は true。 */
  motion?: boolean;
  /** 動画と音声を調べるか。実験的な機能 media を有効にしているときだけ意味がある。既定値は true。 */
  media?: boolean;
  /** 検査の結果を、達成基準ごとにまとめる前に直す。ツールの引数からは渡せない。 */
  adjust?: (results: CheckResult[]) => CheckResult[];
}

/**
 * WCAG 2.1 の正誤表は、HTML で書かれたコンテンツについて 4.1.1 を常に満たすものとして扱うと定めている。
 * ブラウザが構文の誤りを一定の規則で解釈するようになり、支援技術が直接マークアップを解析しなくなったため。
 */
const ALWAYS_SATISFIED: Record<string, () => string> = {
  "4.1.1": () => tr("WCAG 2.1 の正誤表により、HTML のコンテンツでは常に満たすものとして扱います。", "Treated as always satisfied for HTML content, per the WCAG 2.1 errata."),
};

/**
 * 動画と音声の達成基準は、呼び出し側が音を聞けず、映像も数コマしか見ていない。
 * pass と判断されても、確かめていない範囲を結果に残す。
 */
const HEARD_NOTHING = (): string =>
  tr(
    "集めた材料の範囲では問題が見つかりませんでした。音声は聞いていないので、字幕や代替が音声の内容と合っているか、タイミングが合っているかは確かめていません。",
    "No problem was found in the material that was gathered. The audio was not listened to, so whether the captions or the alternative match what is said, and whether they are in sync, was not checked.",
  );
const SAW_FEW_FRAMES = (): string =>
  tr(
    "集めた材料の範囲では問題が見つかりませんでした。映像は数コマしか見ておらず、音声は聞いていないので、映像だけで伝えている内容がほかにないかは確かめていません。",
    "No problem was found in the material that was gathered. Only a few frames were looked at and the audio was not listened to, so whether anything else is conveyed only visually was not checked.",
  );
/**
 * 3.1.6 の材料は、短い語の一覧から探した候補だけで、件数が多いと途中で打ち切る。
 * pass と判断されても、見ていない語が残ることを結果に残す。
 */
const SHORT_WORD_LIST = (): string =>
  tr(
    "集めた候補の範囲では問題が見つかりませんでした。候補は、短い語の一覧から探したものです。件数が多いと、途中で打ち切ります。一覧にない語と、打ち切った分の語は確かめていません。",
    "No problem was found among the candidates that were gathered. The candidates come from a short list of words, and the list of candidates is cut short when there are many. Words that are not on the list, and candidates that were cut, were not checked.",
  );
const PASS_CAVEATS: Record<string, () => string> = {
  "1.2.1": SAW_FEW_FRAMES,
  "1.2.2": HEARD_NOTHING,
  "1.2.3": SAW_FEW_FRAMES,
  "1.2.5": SAW_FEW_FRAMES,
  "1.2.8": SAW_FEW_FRAMES,
  "3.1.6": SHORT_WORD_LIST,
};

/** 検査結果の集まりを、達成基準ごとの状態にまとめる。ウェブの検査に固有の決まりを、核の処理に渡す。 */
export function summarizeCriteria(results: CheckResult[], level: Level, judgments: Judgment[] = [], version: WcagVersion = "2.2"): CriteriaSummary {
  return summarize(results, level, judgments, version, { alwaysJudged: ALWAYS_JUDGED, alwaysSatisfied: ALWAYS_SATISFIED, passCaveats: PASS_CAVEATS });
}

export interface AuditResult {
  url: string;
  /** 達成基準の一覧と状態のまとめ方を決めている、核のバージョン */
  coreVersion: string;
  target: string;
  conformance: {
    /** nonconformant: 不適合が見つかった / undetermined: 不適合は見つからないが、人の確認が残っている */
    verdict: Verdict;
    explanation: string;
    counts: Record<CriterionStatus, number>;
  };
  summary: { fail: number; review: number };
  criteria: CriterionRow[];
  /** wcag が 2.1 のとき、2.2 で追加された達成基準のうち検査したもの。判定には含めない。 */
  beyondTarget: CriterionRow[];
  results: CheckResult[];
}

/** すべての検査を順に実行し、達成基準ごとの状態にまとめる。 */
export async function auditPage(options: AuditOptions): Promise<AuditResult> {
  const level = options.level ?? "AA";
  const version = options.wcag ?? "2.2";
  // 見た目の検査は、動きを調べるために読み込みから 5 秒待つ。その間にほかの検査を進める。
  const presentation = checkPresentation(options);
  presentation.catch(() => undefined);
  const axe = await checkAxe({ ...options, level, wcag: version });
  // このプラットフォームで使えない検査は飛ばし、そのことを結果に書く。
  const unsupported = getPlatform().unsupported;
  const reflow = unsupported.has("check_reflow") ? null : await checkReflow(options);
  const textSpacing = await checkTextSpacing(options);
  const focus = unsupported.has("check_keyboard_focus") ? null : await checkKeyboardFocus(options);
  // 操作で始まる動き (2.3.3) はレベル AAA の達成基準なので、目標がそれより低いときは調べない。
  const interaction = await checkInteraction({ ...options, interactionMotion: level === "AAA" });
  // 実験的な検査は、起動時に有効にしたものだけを実行する。
  const formErrors = isExperimental("form-errors") ? await checkFormErrors(options) : null;
  const timeLimits = isExperimental("time-limits") ? await checkTimeLimits(options) : null;
  const jaReading = isExperimental("ja-reading") ? await checkJaReading(options) : null;
  const states = isExperimental("states") ? await checkStates({ ...options, level, wcag: version }) : null;
  const extraReviews = isExperimental("extra-reviews") ? await checkExtraReviews(options) : null;
  const skipped = ["check_reflow", "check_keyboard_focus"].filter((tool) => unsupported.has(tool));
  if (skipped.length > 0) {
    axe.notes = [
      ...(axe.notes ?? []),
      tr(
        `このブラウザでは使えないので、${skipped.join("、")} を実行していません。これらの検査が調べる達成基準は、この結果では調べていません。`,
        `${skipped.join(", ")} cannot be used in this browser and were not run. This result does not cover the criteria they check.`,
      ),
    ];
  }
  const raw = [axe, reflow, textSpacing, focus, await presentation, interaction, formErrors, timeLimits, jaReading, states, extraReviews].filter((result): result is CheckResult => result !== null);

  // 目標のレベルを超える達成基準の指摘は、判定にも一覧にも含めない。
  const results = (options.adjust ? options.adjust(raw) : raw).map((result) => limitToLevel(result, level));
  const { criteria, beyondTarget, counts, verdict, explanation } = summarizeCriteria(results, level, options.judgments, version);

  return {
    url: options.url,
    coreVersion: CORE_VERSION,
    target: tr(`WCAG ${version} レベル ${level}`, `WCAG ${version} Level ${level}`),
    conformance: { verdict, explanation, counts },
    summary: {
      fail: results.reduce((n, r) => n + r.summary.fail, 0),
      review: results.reduce((n, r) => n + r.summary.review, 0),
    },
    criteria,
    beyondTarget,
    results,
  };
}
