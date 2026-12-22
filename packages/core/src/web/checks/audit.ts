import { AsyncLocalStorage } from "node:async_hooks";
import { createRequire } from "node:module";
import { tr } from "../../i18n.js";
import {
  CheckTimeoutError,
  DEFAULT_DEADLINE_MS,
  deadlineLength,
  getPlatform,
  isErrorPageNote,
  lengthOf,
  NotHtmlPageError,
  outOfTime,
  PageMovedError,
  watchingUrlChanges,
  withDeadline,
} from "../page.js";
import { urlKey } from "../siteScope.js";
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
import { checkLinkPurpose } from "./links.js";
import { checkTimeLimits } from "./timing.js";
import { step } from "../progress.js";
import { isExperimental } from "../settings.js";
import { inVersion, type Level, type WcagVersion } from "../../criteria.js";
import { ALWAYS_JUDGED, resolveJudgments } from "../evidence.js";
import {
  limitToLevel,
  summarizeCriteria as summarize,
  type CriteriaSummary,
  type CriterionRow,
  type CriterionStatus,
  type Judgment,
  type Verdict,
} from "../../summary.js";
import { CORE_VERSION } from "../../version.js";
import {
  summarize as summarizeFindings,
  type CheckResult,
  type Finding,
  type Unexamined,
} from "../../types.js";

export { limitToLevel };
export type {
  CriteriaSummary,
  CriterionRow,
  CriterionStatus,
  Judgment,
  Verdict,
};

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
}

/**
 * 不適合と要確認の数を、対象の WCAG のバージョンにある達成基準の指摘だけで数える。
 * 2.1 を対象にしたとき、2.2 で追加された達成基準の指摘は beyondTarget の参考として結果に残すが、数には入れない。
 */
export function countInVersion(findings: Finding[], version: WcagVersion): { fail: number; review: number } {
  return summarizeFindings(findings.filter((finding) => inVersion(finding.sc, version)));
}

/** 検査の前後の URL を、同じページとみなすか。フラグメント (ルートを表すものを除く) と計測用のクエリの違いは無視する。 */
function samePage(before: string, after: string): boolean {
  try {
    return urlKey(before) === urlKey(after);
  } catch {
    return before === after;
  }
}

/**
 * 検査の間に URL が変わった検査の不適合を、要確認に下げる。どちらの画面の指摘かを決められないため。
 * 複数のページを検査する audit_site と audit_urls が、auditPageLoweringUrlChanges を通して同じように行う。
 */
export function lowerChanged(results: CheckResult[]): CheckResult[] {
  return results.map((result) => {
    if (!result.urlChanged) return result;
    const findings = result.findings.map(
      (finding): Finding =>
        finding.severity === "fail"
          ? {
              ...finding,
              severity: "review",
              details: { ...finding.details, loweredBecauseUrlChanged: true },
            }
          : finding,
    );
    return {
      ...result,
      findings,
      summary: summarizeFindings(findings),
      notes: [
        ...(result.notes ?? []),
        tr(
          `この検査の間に、ページの URL が ${result.urlChanged.from} から ${result.urlChanged.to} に変わりました。どちらの画面の指摘かを決められないので、不適合は要確認に下げています。`,
          `During this check the page URL changed from ${result.urlChanged.from} to ${result.urlChanged.to}. Since it cannot be told which screen a finding belongs to, failures were lowered to review items.`,
        ),
      ],
    };
  });
}

/**
 * WCAG 2.1 の正誤表は、HTML で書かれたコンテンツについて 4.1.1 を常に満たすものとして扱うと定めている。
 * ブラウザが構文の誤りを一定の規則で解釈するようになり、支援技術が直接マークアップを解析しなくなったため。
 */
const ALWAYS_SATISFIED: Record<string, () => string> = {
  "4.1.1": () =>
    tr(
      "WCAG 2.1 の正誤表により、HTML のコンテンツでは常に満たすものとして扱います。",
      "Treated as always satisfied for HTML content, per the WCAG 2.1 errata.",
    ),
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
/**
 * 文章の達成基準の材料は、長い文章を途中で打ち切り、段落の書き出しも数を絞る。
 * pass と判断されても、見ていない文章が残りうることを結果に残す。
 */
const PART_OF_WRITING = (): string =>
  tr(
    "集めた材料の範囲では問題が見つかりませんでした。長いページでは、文章と段落の書き出しを途中で打ち切ります。打ち切った分は確かめていません。",
    "No problem was found in the material that was gathered. On a long page the writing and the paragraph openings are cut short, and what was cut was not checked.",
  );
const PASS_CAVEATS: Record<string, () => string> = {
  "1.2.1": SAW_FEW_FRAMES,
  "1.2.2": HEARD_NOTHING,
  "1.2.3": SAW_FEW_FRAMES,
  "1.2.5": SAW_FEW_FRAMES,
  "1.2.8": SAW_FEW_FRAMES,
  "3.1.6": SHORT_WORD_LIST,
  "1.3.6": () =>
    tr(
      "集めた材料の範囲では問題が見つかりませんでした。見たのは、ランドマーク、アイコンの名前、autocomplete の範囲です。部品やアイコンの目的を示すメタデータは、確かめていません。件数が多いと、ランドマークとアイコンの一覧を途中で打ち切ります。打ち切った分も確かめていません。",
      "No problem was found in the material that was gathered. It covers landmarks, the names of icons and autocomplete. Metadata that states the purpose of components and icons was not checked. The lists of landmarks and icons are cut short when there are many, and what was cut was not checked either.",
    ),
  "2.4.10": PART_OF_WRITING,
  "3.1.3": PART_OF_WRITING,
  "3.1.4": () =>
    tr(
      "集めた候補の範囲では問題が見つかりませんでした。候補は、大文字が 2 つ以上ある語と、1 文字ごとにピリオドを打った語だけです。ほかの形の略語と、日本語の略語は確かめていません。候補が 30 件を超えると、途中で打ち切ります。打ち切った分も確かめていません。",
      "No problem was found among the candidates that were gathered. The candidates are only words with two or more capital letters and words with a full stop after each letter. Abbreviations of other shapes, and abbreviations in Japanese, were not checked. The list is cut short when there are more than 30 candidates, and those that were cut were not checked either.",
    ),
  "3.1.5": PART_OF_WRITING,
};

/**
 * 材料を集める手段がない達成基準と、その理由。音を聞く、映像を通して見る、サーバー側の動きを知る、実際の入力装置で操作する、のいずれかが要る。
 * 状態は not_checked のままにし、理由を補足に書く。
 */
const MANUAL_REASONS: Record<string, () => string> = {
  "1.2.6": () =>
    tr(
      "手話通訳があるかどうかは、映像を通して見ないと分かりません。数コマの画像からは決められないので、人が確認してください。",
      "Whether sign language interpretation is provided can only be told by watching the video. A few frames are not enough, so a person needs to check.",
    ),
  "1.2.7": () =>
    tr(
      "拡張音声解説が要るかどうかは、音声の合間に解説を入れる余地があるかで決まります。音声を聞かないと分からないので、人が確認してください。",
      "Whether extended audio description is needed depends on whether the pauses in the audio leave room for description. That takes listening to the audio, so a person needs to check.",
    ),
  "1.4.7": () =>
    tr(
      "背景音の大きさは、音声を聞かないと分かりません。人が確認してください。",
      "How loud the background sounds are can only be told by listening to the audio. A person needs to check.",
    ),
  "2.2.5": () =>
    tr(
      "再認証のあとに入力が残るかどうかは、サーバー側でセッションが切れたあとの動きで決まります。ページを 1 回読み込むだけでは確かめられないので、人が確認してください。",
      "Whether data survives re-authenticating depends on what happens after the session expires on the server. Loading the page once cannot show that, so a person needs to check.",
    ),
  "2.2.6": () =>
    tr(
      "操作がないときにデータが失われるまでの時間は、サーバー側の設定で決まります。ページからは読み取れないので、人が確認してください。",
      "How long inactivity lasts before data is lost is set on the server side. It cannot be read from the page, so a person needs to check.",
    ),
  "2.5.6": () =>
    tr(
      "タッチ、マウス、キーボードなどの入力装置を切り替えながら使えるかどうかは、実際の装置で操作しないと分かりません。人が確認してください。",
      "Whether touch, mouse, keyboard and other input devices can be used interchangeably can only be told by operating real devices. A person needs to check.",
    ),
};

/** 検査結果の集まりを、達成基準ごとの状態にまとめる。ウェブの検査に固有の決まりを、核の処理に渡す。 */
export function summarizeCriteria(
  results: CheckResult[],
  level: Level,
  judgments: Judgment[] = [],
  version: WcagVersion = "2.2",
  scope: "page" | "pages" = "page",
): CriteriaSummary {
  return summarize(results, level, judgments, version, {
    alwaysJudged: ALWAYS_JUDGED,
    alwaysSatisfied: ALWAYS_SATISFIED,
    passCaveats: PASS_CAVEATS,
    manualReasons: MANUAL_REASONS,
  }, scope);
}

/**
 * 検査に使った axe-core の版。axe のルールは版ごとに変わるので、どの版で調べた結果なのかを、あとから確かめられるよう結果に残す。
 */
export const AXE_VERSION = (createRequire(import.meta.url)("axe-core/package.json") as { version: string }).version;

export interface AuditResult {
  url: string;
  /** 達成基準の一覧と状態のまとめ方を決めている、核のバージョン */
  coreVersion: string;
  /** 検査に使った axe-core の版 */
  axeVersion: string;
  target: string;
  conformance: {
    /** nonconformant: 不適合が見つかった / undetermined: 不適合は見つからないが、人の確認が残っている */
    verdict: Verdict;
    explanation: string;
    counts: Record<CriterionStatus, number>;
  };
  /** 対象のバージョンの達成基準の指摘の数。wcag が 2.1 のとき、2.2 で追加された達成基準の指摘は数えない。 */
  summary: { fail: number; review: number };
  criteria: CriterionRow[];
  /** wcag が 2.1 のとき、2.2 で追加された達成基準のうち検査したもの。判定には含めない。 */
  beyondTarget: CriterionRow[];
  results: CheckResult[];
  /** 検証の全体にかかった時間 (ミリ秒)。検査の多くは並行して動くので、各検査の時間の合計とは一致しない。 */
  durationMs: number;
  /**
   * 結果の全体にかかわる注意。途中でページが自分から別の文書へ移り、終えられなかった検査があるときに付く。
   * その検査が調べる達成基準は確かめていないので、不適合の数は実際より少ないかもしれない。
   */
  notes?: string[];
  /** 終えられなかった検査と、その理由。1 つでもあれば、判定は no_failure_found にならない。 */
  incomplete?: IncompleteCheck[];
}

/**
 * 終えられなかった検査。
 * - page_moved: 途中でページが自分から別の文書へ移った
 * - out_of_time: 時間の上限までに終わらず、打ち切った
 * - not_run: 呼び出しに許した時間を使い切っていたので、始めなかった
 */
export interface IncompleteCheck {
  check: string;
  /** failed は、検査がページの中で動かした処理が想定外に失敗したこと (body のない文書や、ページが要素を消したときなど) */
  reason: "page_moved" | "out_of_time" | "not_run" | "failed";
}

/**
 * 検査ごとの、終えたときに調べる達成基準。終えられなかった検査の達成基準の補足に、確かめていないことを書くために使う。
 * 検査の結果の checked と、指摘や判断の材料に使う達成基準 (検査が使う補助のモジュールのものも含む) から選んだ。axe は、どの規則が動くかで調べる達成基準が変わるので挙げない。
 * axe を終えられなかったときは、全体の補足と判定 (no_failure_found にしない) で伝える。
 * 実験的な検査は、既定の検査の unexamined が、その検査で調べると挙げている達成基準。
 */
export const COVERS: Record<string, string[]> = {
  presentation: [
    "1.2.1", "1.2.2", "1.2.3", "1.2.4", "1.2.5", "1.2.6", "1.2.7", "1.2.8", "1.2.9", "1.3.1", "1.3.3", "1.3.5", "1.3.6",
    "1.4.2", "1.4.7", "1.4.8", "2.2.2", "2.4.10", "2.5.5", "2.5.8", "3.1.1", "3.1.2", "3.1.3", "3.1.4", "3.1.5", "3.3.1",
    "3.3.2", "3.3.3", "3.3.4", "3.3.5", "3.3.6",
  ],
  reflow: ["1.4.4", "1.4.10"],
  text_spacing: ["1.4.12"],
  keyboard_focus: ["2.1.1", "2.1.2", "2.4.3", "2.4.7", "2.4.11", "2.4.12", "2.4.13", "3.2.1", "4.1.2"],
  // 2.1.1 (ホバーの内容にキーボードで届くか)、2.2.4 と 3.2.5 (開いた新しいウィンドウ)、3.2.1 (フォーカスでの移動)、4.1.3 (状態のメッセージの候補) も報告する。
  interaction: ["1.4.11", "1.4.13", "2.1.1", "2.1.4", "2.2.4", "2.3.1", "2.3.3", "2.5.1", "2.5.2", "2.5.4", "2.5.7", "3.2.1", "3.2.2", "3.2.5", "3.3.8", "3.3.9", "4.1.3"],
  link_purpose: ["2.4.4", "2.4.9"],
  form_errors: ["3.3.1", "3.3.3", "3.3.4", "3.3.6", "4.1.3"],
  time_limits: ["2.2.1", "2.2.3"],
  ja_reading: ["1.3.2", "3.1.6"],
  states: ["2.4.3", "4.1.2"],
  extra_reviews: ["1.3.1", "2.1.1", "2.1.4", "2.2.2", "4.1.2"],
};

/**
 * 検査がページの中で動かした処理 (page.evaluate など) が、想定外に失敗したか。ページの中の例外は、Playwright が呼び出しの名前を付けて返す。
 * 時間切れや、ページが閉じた、移った、通信の失敗は含めない。それらは、ほかの扱いがある。
 */
function failedInPage(error: unknown): boolean {
  if (!(error instanceof Error) || error.name === "TimeoutError") return false;
  const first = error.message.split("\n")[0] ?? "";
  return /^(page|frame|locator|elementHandle|jsHandle)\.(evaluate|evaluateHandle|\$eval|\$\$eval|evaluateAll)\b/.test(first) && !/Target (page, context or browser )?(has been )?closed|Execution context was destroyed|net::/.test(first);
}

/**
 * 終えられなかった検査があるときは、すべての達成基準で不適合が見つからなかったとは言わない。
 * その検査が調べる達成基準を、ほかの検査が調べて問題なしとしていても、その検査が見る範囲は確かめていないため。
 */
export function holdVerdict(
  summary: { verdict: Verdict; explanation: string },
  incomplete: IncompleteCheck[],
): { verdict: Verdict; explanation: string } {
  if (incomplete.length === 0 || summary.verdict !== "no_failure_found") return summary;
  const names = incomplete.map((each) => each.check);
  return {
    verdict: "undetermined",
    explanation: tr(
      `自動検査と渡された判断を合わせて、不適合は見つかりませんでした。ただし ${names.length} 個の検査 (${names.join("、")}) を終えられなかったので、判定は決まっていません。notes を見て、もう一度検査してください。`,
      `The automated checks and the supplied judgments found no failures. But ${names.length} check(s) (${names.join(", ")}) could not be finished, so the verdict is undetermined. See notes and audit again.`,
    ),
  };
}

/**
 * 終えられなかった検査を、指摘のない結果に置き換える。その検査が調べる達成基準は、確かめていないままになる。ほかの検査の結果は失わない。
 * 終えられないのは、ページが自分から別の文書へ移ったとき、時間の上限で打ち切ったとき、時間を使い切っていて始めなかったとき。
 * ページを開けない、開いてよい範囲の外へ出た、といった失敗は、ここでは受け止めない。
 */
async function unlessMoved(
  check: string,
  options: AuditOptions,
  incomplete: IncompleteCheck[],
  run: () => Promise<CheckResult>,
): Promise<CheckResult> {
  const started = Date.now();
  const unfinished = (reason: IncompleteCheck["reason"], note: string): CheckResult => {
    incomplete.push({ check, reason });
    const what =
      reason === "failed"
        ? tr(`検査 ${check} は、ページの中の処理が途中で失敗したため終えられませんでした。この検査が見る範囲は、確かめていません。`, `The ${check} check could not be finished because its processing inside the page failed. What it looks at was not checked.`)
        : reason === "not_run"
        ? tr(`検査 ${check} は、時間を使い切ったため実行していません。この検査が見る範囲は、確かめていません。`, `The ${check} check was not run because time ran out. What it looks at was not checked.`)
        : reason === "out_of_time"
          ? tr(`検査 ${check} は、時間の上限で打ち切りました。この検査が見る範囲は、確かめていません。`, `The ${check} check was stopped at the time limit. What it looks at was not checked.`)
          : tr(`検査 ${check} は、途中でページが移ったため終えられませんでした。この検査が見る範囲は、確かめていません。`, `The ${check} check could not be finished because the page moved. What it looks at was not checked.`);
    const gaps: Unexamined[] = (COVERS[check] ?? []).map((id) => ({ id, feature: check, what }));
    return {
      durationMs: Date.now() - started,
      check,
      url: options.url,
      viewport: { width: 1280, height: 720 },
      summary: { fail: 0, review: 0 },
      findings: [],
      checked: [],
      ...(gaps.length > 0 ? { unexamined: gaps } : {}),
      notes: [note],
    };
  };
  // 呼び出しに許した時間を使い切っていれば、検査を始めない。
  if (outOfTime()) {
    const limit = lengthOf(deadlineLength() ?? DEFAULT_DEADLINE_MS);
    return unfinished(
      "not_run",
      tr(
        `この呼び出しに許した時間 (${limit.ja}) を使い切ったため、この検査 (${check}) は実行していません。この検査が調べる達成基準は、確かめていません。`,
        `The time allowed for this call (${limit.en}) ran out, so this check (${check}) was not run. The criteria it covers were not checked.`,
      ),
    );
  }
  step(tr(`検査 ${check} を実行しています`, `Running the ${check} check`));
  try {
    // 見張るときは、検査の間に URL が変わったら、結果に urlChanged が付く。不適合は、あとで lowerChanged が要確認に下げる。
    const result = loweringUrlChanges.getStore() ? await watchingUrlChanges(samePage, run) : await run();
    return { ...result, durationMs: Date.now() - started };
  } catch (error) {
    // HTML ではない文書を扱えなかった検査は、指摘のない結果に置き換える。扱える検査 (axe など) の結果は残す。
    if (error instanceof NotHtmlPageError) {
      return {
        durationMs: Date.now() - started,
        check,
        url: options.url,
        viewport: { width: 1280, height: 720 },
        summary: { fail: 0, review: 0 },
        findings: [],
        checked: [],
        notes: [error.message],
      };
    }
    // 時間の上限で打ち切った検査は、途中までの結果を返さない (withPage が捨てる)。ほかの検査の結果は残す。
    if (error instanceof CheckTimeoutError) {
      const limit = lengthOf(error.deadlineMs);
      return unfinished(
        "out_of_time",
        tr(
          `この検査 (${check}) は、時間の上限 (${limit.ja}) までに終わらなかったため、打ち切りました。この検査が調べる達成基準は、確かめていません。ほかの検査の結果は残しています。`,
          `This check (${check}) did not finish within the time limit (${limit.en}) and was stopped. The criteria it covers were not checked. The results of the other checks are kept.`,
        ),
      );
    }
    // ページの中で動かした検査の処理が、想定外に失敗した (body のない文書、ページが要素を消した、など)。
    // 監査の全体を失わないよう、この検査だけを終えられなかったものにして、ほかの検査の結果を残す。
    // エラーのページや開いてはいけない URL のように、監査の全体で扱う失敗は、これまでどおり投げ直す。
    if (!(error instanceof PageMovedError) && failedInPage(error)) {
      const reason = (error as Error).message.split("\n")[0]!.slice(0, 200);
      return unfinished(
        "failed",
        tr(
          `この検査 (${check}) は、ページの中の処理が途中で失敗したため、終えられませんでした (${reason})。この検査が調べる達成基準は、確かめていません。ほかの検査の結果は残しています。`,
          `This check (${check}) could not be finished, because its processing inside the page failed (${reason}). The criteria it covers were not checked. The results of the other checks are kept.`,
        ),
      );
    }
    if (!(error instanceof PageMovedError)) throw error;
    return unfinished(
      "page_moved",
      tr(
        `この検査 (${check}) は、途中でページが自分から別の文書へ移り、移動を止められなかったため、終えられませんでした (${error.from} から ${error.to})。この検査が調べる達成基準は、確かめていません。`,
        `This check (${check}) could not be finished, because the page moved to another document by itself on the way and the move could not be held back (from ${error.from} to ${error.to}). The criteria it covers were not checked.`,
      ),
    );
  }
}

/**
 * フォーカスを移す、外すことによる移動は、キーボードの検査と操作の検査の両方が見つける。
 * 同じ要素の同じ原因を 2 回数えないよう、どちらか一方の指摘だけを残す。
 * 2 つの検査で重さが違うときは、重いほうを残す。不適合が要確認に置き換わって消えないようにするため。
 * 重さが同じなら、キーボードの検査の指摘を残す。
 * 原因を確かめられなかった移動は、行き先が同じなら同じものとして扱う。
 */
export function withoutRepeatedMoves(
  interaction: CheckResult,
  focus: CheckResult | null,
): { interaction: CheckResult; focus: CheckResult | null } {
  type Found = CheckResult["findings"][number];
  const key = (finding: Found): string | null => {
    const trigger = finding.details?.["trigger"];
    if (trigger === "unknown")
      return `${finding.sc.id}|unknown|${String(finding.details?.["movedTo"])}`;
    return trigger === "focus" || trigger === "blur" || trigger === "focus-url"
      ? `${finding.sc.id}|${trigger}|${finding.selector}`
      : null;
  };
  const weight = (finding: Found): number =>
    finding.severity === "fail" ? 2 : 1;
  /** 同じ移動について、それぞれの検査が出したいちばん重い指摘 */
  const heaviest = (findings: Found[]): Map<string, number> => {
    const found = new Map<string, number>();
    for (const finding of findings) {
      const mine = key(finding);
      if (mine !== null)
        found.set(mine, Math.max(found.get(mine) ?? 0, weight(finding)));
    }
    return found;
  };
  const fromFocus = heaviest(focus?.findings ?? []);
  const fromInteraction = heaviest(interaction.findings);
  const kept = (
    result: CheckResult,
    drop: (mine: string) => boolean,
  ): CheckResult => {
    const findings = result.findings.filter((finding) => {
      const mine = key(finding);
      return mine === null || !drop(mine);
    });
    return findings.length === result.findings.length
      ? result
      : { ...result, findings, summary: summarizeFindings(findings) };
  };
  return {
    // 操作の検査の指摘は、キーボードの検査が同じか、より重い指摘を出していれば除く。
    interaction: kept(
      interaction,
      (mine) => (fromFocus.get(mine) ?? 0) >= (fromInteraction.get(mine) ?? 0),
    ),
    // キーボードの検査の指摘は、操作の検査のほうが重いときだけ除く。
    focus:
      focus &&
      kept(
        focus,
        (mine) => (fromInteraction.get(mine) ?? 0) > (fromFocus.get(mine) ?? 0),
      ),
  };
}

/** 検査の間に URL が変わった検査を見張り、その不適合を要確認に下げるか。 */
const loweringUrlChanges = new AsyncLocalStorage<boolean>();

/**
 * auditPage と同じく検査するが、検査の間に URL が変わった検査の不適合を、要確認に下げる。
 * 複数のページを検査する audit_site と audit_urls で使い、どちらでも同じ扱いにする。
 * audit_page は、検査が自分で起こした移動を、その検査の中で扱うので、下げない。
 */
export function auditPageLoweringUrlChanges(options: AuditOptions): Promise<AuditResult> {
  return loweringUrlChanges.run(true, () => auditPage(options));
}

/**
 * すべての検査を順に実行し、達成基準ごとの状態にまとめる。
 * 呼び出しの全体 (判断の材料を集め直すところも含む) に、上限を 1 つだけ設ける (DEFAULT_DEADLINE_MS)。
 * 検査ごとに上限を設けると、止まるページで、上限の何倍も続く。audit_site と audit_urls の中では、呼び出しの上限のほうが早ければ、そちらを使う。
 */
export function auditPage(options: AuditOptions): Promise<AuditResult> {
  return withDeadline(DEFAULT_DEADLINE_MS, () => auditWithin(options));
}

async function auditWithin(options: AuditOptions): Promise<AuditResult> {
  const startedAt = Date.now();
  const level = options.level ?? "AA";
  const version = options.wcag ?? "2.2";
  /** 終えられなかった検査と、その理由 */
  const incomplete: IncompleteCheck[] = [];
  const timeLimit = deadlineLength() ?? DEFAULT_DEADLINE_MS;
  const raw = await runChecks(options, level, version, incomplete);

  // 目標のレベルを超える達成基準の指摘は、判定にも一覧にも含めない。
  const results = (loweringUrlChanges.getStore() ? lowerChanged(raw) : raw).map((result) =>
    limitToLevel(result, level),
  );
  // 判断が根拠にした材料の ID を、このページのいまの材料と照らし合わせてから、一覧に反映する。
  const judgments = await resolveJudgments([options.url], options.judgments, {
    ...(options.waitForSelector !== undefined ? { waitForSelector: options.waitForSelector } : {}),
    ...(options.waitMs !== undefined ? { waitMs: options.waitMs } : {}),
  });
  const summary = summarizeCriteria(results, level, judgments, version);
  const { criteria, beyondTarget, counts } = summary;
  // 終えられなかった検査があるうちは、no_failure_found にしない。
  const { verdict, explanation } = holdVerdict(summary, incomplete);
  const named = (reason: IncompleteCheck["reason"]): string[] =>
    incomplete.filter((each) => each.reason === reason).map((each) => each.check);
  const moved = named("page_moved");
  const failedChecks = named("failed");
  const stopped = named("out_of_time");
  const notRun = named("not_run");

  // エラーのページを検査したことは、個々の検査だけでなく、全体の結果でも分かるようにする。
  const topNotes = [
    ...new Set(
      results.flatMap((result) => (result.notes ?? []).filter(isErrorPageNote)),
    ),
    ...(failedChecks.length > 0
      ? [
          tr(
            `${failedChecks.length} 個の検査 (${failedChecks.join("、")}) は、ページの中の処理が途中で失敗したため、終えられませんでした。これらの検査が調べる達成基準は確かめていないので、不適合と要確認の数は、実際より少ないかもしれません。ほかの検査の結果は残しています。`,
            `${failedChecks.length} check(s) (${failedChecks.join(", ")}) could not be finished, because their processing inside the page failed. The criteria they cover were not checked, so the numbers of failures and review items may be lower than they really are. The results of the other checks are kept.`,
          ),
        ]
      : []),
    ...(moved.length > 0
      ? [
          tr(
            `${moved.length} 個の検査 (${moved.join("、")}) は、途中でページが自分から別の文書へ移り、移動を止められなかったため、終えられませんでした。これらの検査が調べる達成基準は確かめていないので、不適合と要確認の数は、実際より少ないかもしれません。`,
            `${moved.length} check(s) (${moved.join(", ")}) could not be finished, because the page moved to another document by itself on the way and the move could not be held back. The criteria they cover were not checked, so the numbers of failures and review items may be lower than they really are.`,
          ),
        ]
      : []),
    ...(stopped.length > 0 || notRun.length > 0
      ? [
          tr(
            [
              stopped.length > 0 ? `${stopped.length} 個の検査 (${stopped.join("、")}) は、時間の上限までに終わらなかったため、打ち切りました。` : "",
              notRun.length > 0 ? `時間の上限 (${lengthOf(timeLimit).ja}) を使い切ったため、${notRun.length} 個の検査 (${notRun.join("、")}) は実行していません。` : "",
              "これらの検査が調べる達成基準は確かめていないので、不適合と要確認の数は、実際より少ないかもしれません。ほかの検査の結果は残しています。",
            ].join(""),
            [
              stopped.length > 0 ? `${stopped.length} check(s) (${stopped.join(", ")}) did not finish within the time limit and were stopped.` : "",
              notRun.length > 0 ? `The time limit (${lengthOf(timeLimit).en}) ran out, so ${notRun.length} check(s) (${notRun.join(", ")}) were not run.` : "",
              "The criteria they cover were not checked, so the numbers of failures and review items may be lower than they really are. The results of the other checks are kept.",
            ]
              .filter(Boolean)
              .join(" "),
          ),
        ]
      : []),
  ];
  return {
    url: options.url,
    coreVersion: CORE_VERSION,
    axeVersion: AXE_VERSION,
    durationMs: Date.now() - startedAt,
    target: tr(
      `WCAG ${version} レベル ${level}`,
      `WCAG ${version} Level ${level}`,
    ),
    conformance: { verdict, explanation, counts },
    // 数えるのは、対象のバージョンの達成基準の指摘だけ。2.2 だけの達成基準の指摘は、results と beyondTarget に参考として残る。
    summary: countInVersion(
      results.flatMap((r) => r.findings),
      version,
    ),
    criteria,
    beyondTarget,
    results,
    ...(topNotes.length > 0 ? { notes: topNotes } : {}),
    ...(incomplete.length > 0 ? { incomplete } : {}),
  };
}

/** 検査を順に実行する。presentation だけは、読み込みから 5 秒待つ間に、ほかの検査と並んで動く。 */
async function runChecks(
  options: AuditOptions,
  level: Level,
  version: WcagVersion,
  incomplete: IncompleteCheck[],
): Promise<CheckResult[]> {
  // 見た目の検査は、動きを調べるために読み込みから 5 秒待つ。その間にほかの検査を進める。
  const presentation = unlessMoved("presentation", options, incomplete, () =>
    checkPresentation(options),
  );
  presentation.catch(() => undefined);
  try {
    return await runRest(options, level, version, incomplete, presentation);
  } catch (error) {
    // ほかの検査が監査の全体を止める失敗を投げたときも、presentation を裏で動かしたままにしない。
    // 終わるのを待ってから投げ直す。呼び出しが返ったあとに、ページを開いたまま動き続けないようにする。
    await presentation.catch(() => undefined);
    throw error;
  }
}

/** presentation のほかの検査を順に実行し、presentation の結果と合わせて返す。 */
async function runRest(
  options: AuditOptions,
  level: Level,
  version: WcagVersion,
  incomplete: IncompleteCheck[],
  presentation: Promise<CheckResult>,
): Promise<CheckResult[]> {
  const axe = await unlessMoved("axe", options, incomplete, () =>
    checkAxe({ ...options, level, wcag: version }),
  );
  // このプラットフォームで使えない検査は飛ばし、そのことを結果に書く。
  const unsupported = getPlatform().unsupported;
  const reflow = unsupported.has("check_reflow")
    ? null
    : await unlessMoved("reflow", options, incomplete, () =>
        checkReflow(options),
      );
  const textSpacing = await unlessMoved(
    "text_spacing",
    options,
    incomplete,
    () => checkTextSpacing(options),
  );
  const focusAlone = unsupported.has("check_keyboard_focus")
    ? null
    : await unlessMoved("keyboard_focus", options, incomplete, () =>
        checkKeyboardFocus(options),
      );
  // 操作で始まる動き (2.3.3) はレベル AAA の達成基準なので、目標がそれより低いときは調べない。
  const { interaction, focus } = withoutRepeatedMoves(
    await unlessMoved("interaction", options, incomplete, () =>
      checkInteraction({ ...options, interactionMotion: level === "AAA" }),
    ),
    focusAlone,
  );
  const linkPurpose = await unlessMoved(
    "link_purpose",
    options,
    incomplete,
    () => checkLinkPurpose(options),
  );
  // 実験的な検査は、起動時に有効にしたものだけを実行する。
  const formErrors = isExperimental("form-errors")
    ? await unlessMoved("form_errors", options, incomplete, () =>
        checkFormErrors(options),
      )
    : null;
  const timeLimits = isExperimental("time-limits")
    ? await unlessMoved("time_limits", options, incomplete, () =>
        checkTimeLimits(options),
      )
    : null;
  const jaReading = isExperimental("ja-reading")
    ? await unlessMoved("ja_reading", options, incomplete, () =>
        checkJaReading(options),
      )
    : null;
  const states = isExperimental("states")
    ? await unlessMoved("states", options, incomplete, () =>
        checkStates({ ...options, level, wcag: version }),
      )
    : null;
  const extraReviews = isExperimental("extra-reviews")
    ? await unlessMoved("extra_reviews", options, incomplete, () =>
        checkExtraReviews(options),
      )
    : null;
  const skipped = ["check_reflow", "check_keyboard_focus"].filter((tool) =>
    unsupported.has(tool),
  );
  if (skipped.length > 0) {
    axe.notes = [
      ...(axe.notes ?? []),
      tr(
        `このブラウザでは使えないので、${skipped.join("、")} を実行していません。これらの検査が調べる達成基準は、この結果では調べていません。`,
        `${skipped.join(", ")} cannot be used in this browser and were not run. This result does not cover the criteria they check.`,
      ),
    ];
    // 飛ばした検査が調べる達成基準を、見ていない範囲として残す。ほかの検査 (axe など) が一部だけ見た達成基準が、
    // 補足なしの no_issue_found にならないようにする。
    const gaps: Unexamined[] = skipped.flatMap((tool) => {
      const check = tool.replace(/^check_/, "");
      const what = tr(
        `このブラウザでは ${tool} を使えないので、この検査が調べる範囲は確かめていません。`,
        `${tool} cannot be used in this browser, so what it checks was not checked.`,
      );
      return (COVERS[check] ?? []).map((id) => ({ id, feature: check, what }));
    });
    axe.unexamined = [...(axe.unexamined ?? []), ...gaps];
  }
  return [
    axe,
    reflow,
    textSpacing,
    focus,
    await presentation,
    interaction,
    linkPurpose,
    formErrors,
    timeLimits,
    jaReading,
    states,
    extraReviews,
  ].filter((result): result is CheckResult => result !== null);
}
