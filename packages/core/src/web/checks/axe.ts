import { lang, tr } from "../../i18n.js";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import type { Page } from "playwright";
import { withPage } from "../page.js";
import { findCriterion, inVersion, withinLevel, type Level, type SuccessCriterion, type WcagVersion } from "../../criteria.js";
import { summarize, type CheckResult, type Finding } from "../../types.js";

/**
 * axe のルールが対象外だったときに、達成基準も対象外と言えるもの。ルールの対象の範囲が、達成基準の対象の範囲と同じ場合に限る。
 * ほかの達成基準では、ルールが対象にする要素がなくても、達成基準の対象がないとは言えない。たとえば meta-refresh が対象外でも、
 * スクリプトによる時間制限 (2.2.1) はありうる。どの達成基準をどう扱うかと、その根拠は docs/criteria-implications.md にある。
 */
const INAPPLICABLE_MEANS_NOTHING_TO_CHECK = ["2.4.2", "3.1.1"];

/**
 * axe のルールが合格しても、達成基準を確かめたことにはならないもの。達成基準ごとに、そうしたルールを挙げる。
 * 合格したルールがすべてここに挙がっていれば、その達成基準は確かめたことにしない。違反と要確認は、これまでどおり数える。
 * form-field-multiple-labels は、欄に label 要素が複数付いていないことだけを見る。ラベルや説明があるかは見ない。
 */
const PASS_SAYS_NOTHING: Record<string, string[]> = { "3.3.2": ["form-field-multiple-labels"] };

/**
 * axe のルールの違反を、ルールのタグにない達成基準にも要確認として記録するもの。
 * meta-refresh は、0 秒より長く 20 時間以下の meta refresh を違反にする。axe のタグは 2.2.1 だけを指す。
 * 失敗例 F40 と F41 は、時間をおいて移動や再読み込みをする meta refresh を、2.2.1、2.2.4、3.2.5 の失敗に挙げる。
 * ACT ルール bisz58 も、待ち時間が 0 でない meta refresh を 2.2.4 と 3.2.5 の不適合に対応づける。
 * ただし F40 と F41 は、利用者が再読み込みを止めたり遅らせたりできる場合を、失敗から除く (手順の 4)。
 * 3.2.5 の本文も、変化を止める仕組みがあれば満たされるとする。2.2.4 の本文は、緊急の割り込みを除く。
 * こうした手段がページにあるかは機械的に確かめられないので、不適合ではなく要確認にする。
 * 20 時間を超える場合は、axe の meta-refresh-no-exceptions が 2.2.4 と 3.2.5 に記録する。0 秒の場合は、どのルールも違反にしない。
 * F40 は、0 秒の移動を、状況の変化と受け取られないものとして認めている。
 * これは達成基準どうしの含意ではない。meta refresh という 1 つの原因が、3 つの達成基準の失敗例にあたる。
 * https://www.w3.org/WAI/WCAG22/Techniques/failures/F40
 * https://www.w3.org/WAI/WCAG22/Techniques/failures/F41
 * https://www.w3.org/WAI/standards-guidelines/act/rules/bisz58/
 */
const ALSO_REVIEW: Record<string, Record<string, () => string>> = {
  "meta-refresh": {
    "2.2.4": () =>
      tr(
        "meta refresh が、時間をおいてページを読み込み直すか、別のページへ移します。読んでいる途中の利用者への割り込みにあたります (失敗例 F40、F41)。利用者がこの動きを止めたり遅らせたりできる場合と、緊急の知らせである場合は、失敗にあたりません。どちらかにあたるかを確かめてください。",
        "A meta refresh reloads the page or moves to another page after a delay. This interrupts a user who is still reading (failures F40 and F41). It is not a failure when the user can turn the refresh off or postpone it, or when the interruption involves an emergency. Check whether either applies.",
      ),
    "3.2.5": () =>
      tr(
        "meta refresh が、時間をおいてページを読み込み直すか、別のページへ移します。利用者が求めていない状況の変化にあたります (失敗例 F40、F41)。この変化を利用者が止める手段がページにある場合は、失敗にあたりません。その手段があるかを確かめてください。",
        "A meta refresh reloads the page or moves to another page after a delay. This is a change of context that the user did not ask for (failures F40 and F41). It is not a failure when the page gives the user a way to turn the change off. Check whether it does.",
      ),
  },
};

export interface AxeOptions {
  url: string;
  /** 目標とする適合レベル。既定値は AA。 */
  level?: Level;
  /** 対象とする WCAG のバージョン。既定値は 2.2。 */
  wcag?: WcagVersion;
  width?: number;
  height?: number;
  waitForSelector?: string;
  waitMs?: number;
}

interface AxeNode {
  target: unknown[];
  failureSummary?: string;
  html: string;
}

interface AxeRuleResult {
  id: string;
  tags: string[];
  help: string;
  helpUrl: string;
  impact?: string | null;
  nodes: AxeNode[];
}

interface AxeResults {
  violations: AxeRuleResult[];
  incomplete: AxeRuleResult[];
  passes: AxeRuleResult[];
  inapplicable: AxeRuleResult[];
}

const TAGS: Record<Level, string[]> = {
  A: ["wcag2a", "wcag21a"],
  AA: ["wcag2a", "wcag21a", "wcag2aa", "wcag21aa"],
  AAA: ["wcag2a", "wcag21a", "wcag2aa", "wcag21aa", "wcag2aaa"],
};

/** 達成基準に対応しているが、既定では無効になっている試験的なルール */
const EXPERIMENTAL_RULES = ["css-orientation-lock", "p-as-heading", "table-fake-caption", "td-has-header"];

const MAX_NODES_PER_RULE = 10;

const require = createRequire(import.meta.url);

/** axe のタグ (wcag143 など) を達成基準に変換する。 */
export function criteriaFromTags(tags: string[]): SuccessCriterion[] {
  const found: SuccessCriterion[] = [];
  for (const tag of tags) {
    const match = /^wcag(\d)(\d)(\d+)$/.exec(tag);
    if (!match) continue;
    const sc = findCriterion(`${match[1]}.${match[2]}.${match[3]}`);
    if (sc) found.push(sc);
  }
  return found;
}

export interface AxeRun {
  findings: Finding[];
  notes: string[];
  checked: string[];
  inapplicable: string[];
  rulesRun: number;
}

/**
 * 開いてあるページに axe をかける。include を渡すと、そのセレクタの要素の中だけを調べる。
 * 操作のあとで現れた内容のように、ページの一部だけを調べたいときに使う。
 */
export async function runAxe(page: Page, options: { level: Level; wcag: WcagVersion; include?: string[] }): Promise<AxeRun> {
  const { level, wcag: version } = options;
  // WCAG 2.2 で追加されたルールは、レベル AA 以上を対象にしたときだけ加える。
  const tags = [...TAGS[level], ...(version === "2.2" && level !== "A" ? ["wcag22aa"] : [])];
  const inScope = (sc: SuccessCriterion): boolean => withinLevel(sc, level) && inVersion(sc, version);
  // axe の文面は英語が既定。日本語のときだけ、同梱の訳を読み込む。
  const locale = lang() === "ja" ? (JSON.parse(await readFile(require.resolve("axe-core/locales/ja.json"), "utf8")) as unknown) : null;

  // script 要素として差し込むと、ページの Content Security Policy に止められることがある。
  // ページの保護を外さずに済むよう、デバッグ用の経路で直接評価する。
  await page.evaluate(await readFile(require.resolve("axe-core/axe.min.js"), "utf8"));
  const results = (await page.evaluate(
    async ({ locale, tags, experimental, include }) => {
      // axe はページに読み込んだスクリプトが定義する。
      const axe = (window as unknown as { axe: { configure(o: unknown): void; run(c: unknown, o: unknown): Promise<unknown> } }).axe;
      if (locale) axe.configure({ locale });
      return axe.run(include ? { include } : document, {
        runOnly: { type: "tag", values: tags },
        rules: Object.fromEntries(experimental.map((id) => [id, { enabled: true }])),
        resultTypes: ["violations", "incomplete"],
      });
    },
    { locale, tags, experimental: EXPERIMENTAL_RULES, include: options.include ?? null },
  )) as AxeResults;

  const findings: Finding[] = [];
  const notes: string[] = [];
  const alsoReview = (rule: AxeRuleResult): SuccessCriterion[] =>
    Object.keys(ALSO_REVIEW[rule.id] ?? {}).map(findCriterion).filter((sc): sc is SuccessCriterion => sc !== undefined).filter(inScope);
  const push = (rule: AxeRuleResult, severity: "fail" | "review"): void => {
    // 1 つのルールが複数の達成基準にまたがる場合は、範囲内のものすべてに記録する。
    const tagged = criteriaFromTags(rule.tags).filter(inScope);
    // 違反のときだけ、タグにない達成基準を要確認として加える。
    const also = severity === "fail" ? alsoReview(rule) : [];
    const criteria = [...tagged, ...also];
    if (criteria.length === 0) return;
    if (rule.nodes.length > MAX_NODES_PER_RULE) {
      notes.push(tr(`${rule.id} の指摘は ${rule.nodes.length} 件あり、先頭の ${MAX_NODES_PER_RULE} 件だけを報告しています。`, `${rule.id} has ${rule.nodes.length} findings; only the first ${MAX_NODES_PER_RULE} are reported.`));
    }
    for (const node of rule.nodes.slice(0, MAX_NODES_PER_RULE)) {
      for (const sc of criteria) {
        findings.push({
          sc,
          severity: also.includes(sc) ? "review" : severity,
          selector: node.target.map((t) => (Array.isArray(t) ? t.join(" >>> ") : String(t))).join(" > "),
          message: also.includes(sc) ? ALSO_REVIEW[rule.id]![sc.id]!() : severity === "fail" ? rule.help : tr(`${rule.help} (自動では判定できなかったため、確認が必要です)`, `${rule.help} (axe could not decide automatically; needs review)`),
          details: {
            rule: rule.id,
            impact: rule.impact ?? null,
            helpUrl: rule.helpUrl,
            html: node.html.slice(0, 200),
            ...(node.failureSummary ? { summary: node.failureSummary } : {}),
          },
        });
      }
    }
  };
  for (const rule of results.violations) push(rule, "fail");
  for (const rule of results.incomplete) push(rule, "review");

  const ids = (rules: AxeRuleResult[]): Set<string> =>
    new Set(rules.flatMap((r) => criteriaFromTags(r.tags)).filter(inScope).map((sc) => sc.id));
  const passed = results.passes.flatMap((rule) =>
    criteriaFromTags(rule.tags)
      .filter(inScope)
      .filter((sc) => !PASS_SAYS_NOTHING[sc.id]?.includes(rule.id))
      .map((sc) => sc.id),
  );
  const alsoReviewed = results.violations.flatMap(alsoReview).map((sc) => sc.id);
  const checked = new Set([...passed, ...ids([...results.violations, ...results.incomplete]), ...alsoReviewed]);
  const inapplicable = [...ids(results.inapplicable)].filter((id) => !checked.has(id) && INAPPLICABLE_MEANS_NOTHING_TO_CHECK.includes(id));
  return {
    findings,
    notes,
    checked: [...checked].sort(),
    inapplicable: inapplicable.sort(),
    rulesRun: results.passes.length + results.violations.length + results.incomplete.length + results.inapplicable.length,
  };
}

export async function checkAxe(options: AxeOptions): Promise<CheckResult> {
  const level = options.level ?? "AA";
  const version = options.wcag ?? "2.2";
  const viewport = { width: options.width ?? 1280, height: options.height ?? 720 };
  return withPage({ ...options, viewport }, async (page) => {
    const { findings, notes, checked, inapplicable, rulesRun } = await runAxe(page, { level, wcag: version });
    return {
      check: "axe",
      url: options.url,
      viewport,
      summary: summarize(findings),
      findings,
      checked,
      inapplicable,
      data: { level, wcag: version, rulesRun },
      ...(notes.length > 0 ? { notes } : {}),
    };
  });
}
