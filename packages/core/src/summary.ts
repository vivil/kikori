import { criteriaOf, IMPLIED_FAILURES, WCAG22_ADDED, withinLevel, type Level, type SuccessCriterion, type WcagVersion } from "./criteria.js";
import { tr } from "./i18n.js";
import { summarize, type CheckResult } from "./types.js";

/** 判断材料の 1 件。collect_evidence が材料に付けた ID と、それが指す箇所。 */
export interface EvidenceRef {
  /** 材料に付けた ID。達成基準の番号で始まる (例: 2.4.4:1a2b3c4d)。材料の全体を指すものは、番号のあとが all。 */
  evidenceId: string;
  /** 達成基準の番号 */
  criterion: string;
  /** 材料の中の、どの一覧の要素か (images、links など)。材料の全体を指すときは null。 */
  list: string | null;
  selector?: string;
  text?: string;
  /** 材料があったページ。サイト全体への判断で、複数のページを検査したときに入る。 */
  url?: string;
}

export interface Judgment {
  /** 達成基準の番号 */
  id: string;
  /** unsure は、材料だけでは決められなかったことを表す。 */
  verdict: "pass" | "fail" | "inapplicable" | "unsure";
  /** 判断の理由。何を見てそう判断したかを、自由に書く。 */
  reason: string;
  /** 根拠にした材料の ID。collect_evidence が材料に付けた evidenceId を渡す。fail には必須。 */
  evidenceIds?: string[];
  /** evidenceIds が指す箇所。判断を受け取った側が、いまの材料と照らし合わせて入れる。呼び出し側が渡しても使わない。 */
  evidence?: EvidenceRef[];
  /** evidenceIds のうち、いまの材料に見つからなかったものと、集めたときから中身が変わっていたもの。 */
  unknownEvidenceIds?: string[];
  /**
   * 根拠を、廃止された形 (文字列の evidence) で渡してきたか。判断を受け取った側が入れる。
   * 古い形の根拠は使わない。結果の補足で、evidenceIds に移るよう伝えるために残す。
   */
  legacyEvidence?: boolean;
}

/**
 * 達成基準ごとの状態。
 * - fail: 自動検査で不適合が見つかった
 * - review: 自動では判定できず、人の確認が必要な箇所が見つかった
 * - no_issue_found: 自動検査の範囲では問題が見つからなかった (適合の保証ではない)
 * - needs_judgment: 判断材料は集められるが、内容を見て判断する必要がある (collect_evidence を使う)
 * - judged_pass: 呼び出し側の判断で、満たしているとされた
 * - inapplicable: 対象になる要素がページになく、該当しないと推定した (または、そう判断された)
 * - not_checked: kikori には調べる手段がなく、判断材料も集められない。人の確認が必要 (0.11.0 までの名前は manual)
 */
export type CriterionStatus = "fail" | "review" | "needs_judgment" | "no_issue_found" | "judged_pass" | "inapplicable" | "not_checked";

export interface CriterionRow {
  id: string;
  name: string;
  level: Level;
  status: CriterionStatus;
  fail: number;
  review: number;
  /** この達成基準を調べた検査の名前 */
  checkedBy: string[];
  note?: string;
  judgment?: Judgment;
  /**
   * 不適合が見つかった下位の達成基準のうち、その不適合が必ずこの達成基準の不適合にもなるものの番号。
   * この達成基準に自身の不適合がなく、下位から不適合になったときは、note にその理由を書く。
   */
  impliedBy?: string[];
}

/**
 * プラットフォームごとに違う決まり。どの達成基準で判断材料を集められるかは、ウェブとモバイルで違う。
 * そのため、核は一覧を持たず、各パッケージから受け取る。
 */
export interface PlatformRules {
  /** 自動検査の結果にかかわらず、内容を見た判断が必ず要る達成基準の番号 */
  alwaysJudged?: string[];
  /** 常に満たすものとして扱う達成基準と、その理由 */
  alwaysSatisfied?: Record<string, () => string>;
  /** 判断が pass でも、確かめられていない範囲が残る達成基準と、その説明。結果に必ず添える。 */
  passCaveats?: Record<string, () => string>;
  /** 判断材料を集める手段がない達成基準と、その理由。状態が not_checked で、ほかに補足がないときに添える。 */
  manualReasons?: Record<string, () => string>;
}

export interface CriteriaSummary {
  criteria: CriterionRow[];
  beyondTarget: CriterionRow[];
  counts: Record<CriterionStatus, number>;
  verdict: Verdict;
  explanation: string;
}

/**
 * - nonconformant: 不適合が見つかった
 * - undetermined: 不適合は見つからないが、確認が残っている
 * - no_failure_found: 自動検査と呼び出し側の判断を合わせて、すべての達成基準で不適合が見つからなかった
 */
export type Verdict = "nonconformant" | "undetermined" | "no_failure_found";

/** 目標のレベルを超える達成基準の指摘を取り除く。 */
export function limitToLevel(result: CheckResult, level: Level): CheckResult {
  // バージョンによる絞り込みは、達成基準の一覧を作るときに行う。2.1 を対象にしたときも、
  // 2.2 で追加された達成基準の指摘は beyondTarget に出すので、ここでは残しておく。
  const findings = result.findings.filter((f) => withinLevel(f.sc, level));
  return { ...result, findings, summary: summarize(findings) };
}

/**
 * 検査結果の集まりを、達成基準ごとの状態にまとめる。複数ページの結果を混ぜて渡してもよい。
 * scope は説明の主語を決める。複数ページの結果をまとめたときは pages にする。
 */
export function summarizeCriteria(results: CheckResult[], level: Level, judgments: Judgment[] = [], version: WcagVersion = "2.2", rules: PlatformRules = {}, scope: "page" | "pages" = "page"): CriteriaSummary {
  const alwaysJudged = rules.alwaysJudged ?? [];
  const judged = new Map(judgments.map((j) => [j.id, j]));
  const toRow = (sc: SuccessCriterion): CriterionRow => {
    let fail = 0;
    let review = 0;
    const checkedBy = new Set<string>();
    let inapplicable = false;
    /** 対象の要素を見た結果があるか */
    let engaged = false;
    /** 有効にしていない実験的な検査だけが調べる範囲の説明。同じ説明は 1 回だけ書く。 */
    const unexamined = new Set<string>();
    for (const result of results) {
      const own = result.findings.filter((f) => f.sc.id === sc.id);
      fail += own.filter((f) => f.severity === "fail").length;
      review += own.filter((f) => f.severity === "review").length;
      if (result.checked.includes(sc.id) || own.length > 0) checkedBy.add(result.check);
      if (result.inapplicable?.includes(sc.id)) inapplicable = true;
      // 対象の要素を見た結果 (調べた、指摘した、判断を求めた) が 1 つでもあれば、その達成基準は該当する。
      // 複数のページの結果を混ぜたとき、対象のないページの結果だけで、該当しないとはしない。
      if (result.checked.includes(sc.id) || own.length > 0 || result.needsJudgment?.includes(sc.id)) engaged = true;
      for (const gap of result.unexamined ?? []) if (gap.id === sc.id) unexamined.add(gap.what);
    }
    // 見ていない範囲がどこかのページにあれば、ほかのページに対象の要素がなくても、該当しないとは言わない。
    if (unexamined.size > 0 || engaged) inapplicable = false;
    const errata = rules.alwaysSatisfied?.[sc.id]?.();
    if (errata) checkedBy.add("wcag21_errata");
    const wantsJudgment = !errata && (alwaysJudged.includes(sc.id) || results.some((r) => r.needsJudgment?.includes(sc.id)));
    const untouched = checkedBy.size === 0;

    let status: CriterionStatus =
      fail > 0
        ? "fail"
        : review > 0
          ? "review"
          : inapplicable && (untouched || !wantsJudgment)
            ? untouched ? "inapplicable" : "no_issue_found"
            : wantsJudgment
              ? "needs_judgment"
              : untouched
                ? "not_checked"
                : "no_issue_found";

    let note = errata;
    const judgment = judged.get(sc.id);
    // 根拠の足りない不適合の判断を、要確認として扱うと書くのは、自動検査の不適合がないときだけ。あれば状態は不適合のまま。
    const asReview = fail === 0 ? tr("要確認として扱っています。", " It is treated as a review item.") : "";
    if (judgment) {
      if (fail > 0 && judgment.verdict !== "fail") {
        note = tr("自動検査で不適合が見つかっているため、渡された判断は反映していません。", "An automated check found a failure, so the supplied judgment was not applied.");
      } else if (judgment.verdict === "unsure") {
        if (fail === 0) status = "review";
        note = tr("モデルは、材料だけでは判断できないと答えました。人が確認してください。", "The model answered that the material was not enough to decide. A person needs to check.");
      } else if (judgment.verdict === "fail" && (judgment.unknownEvidenceIds?.length ?? 0) > 0) {
        // 根拠にした材料が、いまのページの材料に見つからない。材料を集めたあとでページが変わったか、ID が違う。
        if (fail === 0) status = "review";
        const unknown = judgment.unknownEvidenceIds!.join(tr("、", ", "));
        note = tr(
          `不適合という判断が根拠にした材料 (${unknown}) が、いまのページの判断材料に同じ中身で見つかりません。材料を集めたあとでページが変わったか、ID が違うか、材料を集め直せませんでした。collect_evidence で材料を集め直してください。`,
          `The evidence the failing judgment relies on (${unknown}) is not in the material of the page as it is now with the same content. The page changed after the material was collected, the ID is wrong, or the material could not be collected again. Collect the material again with collect_evidence.`,
        ) + asReview;
      } else if (judgment.verdict === "fail" && (judgment.evidence?.length ?? 0) === 0) {
        if (fail === 0) status = "review";
        note =
          (judgment.legacyEvidence
            ? tr(
                "不適合という判断の根拠が、文字列の evidence で渡されました。evidence は廃止され、使われません。根拠は evidenceIds で渡してください。collect_evidence が材料に付けた evidenceId を並べます。",
                "The failing judgment gave its evidence as a string in evidence. That field was removed and is not used. Name the evidence in evidenceIds, with the evidenceId values that collect_evidence puts on its material.",
              )
            : tr("不適合という判断に、根拠にした材料の ID (evidenceIds) が示されていません。collect_evidence が材料に付けた evidenceId を渡してください。", "The failing judgment does not name the evidence it relies on (evidenceIds). Pass the evidenceId values that collect_evidence puts on its material.")) + asReview;
      } else if (judgment.verdict === "inapplicable" && review > 0) {
        // 対象の要素がないという判断は、自動検査が対象の要素に見つけた要確認の箇所と食い違う。箇所を確かめるまで、要確認のままにする。
        note = tr(
          `渡された判断は「該当しない」でしたが、自動検査はこの達成基準で要確認の箇所を ${review} 件見つけています。そのため、要確認のままにしています。その箇所を確認してください。`,
          `The supplied judgment was inapplicable, but the automated checks found ${review} spots to review for this criterion, so it stays a review item. Check those spots.`,
        );
      } else {
        status = judgment.verdict === "fail" ? "fail" : judgment.verdict === "pass" ? "judged_pass" : "inapplicable";
        if (judgment.verdict === "pass") note = rules.passCaveats?.[sc.id]?.() ?? note;
        // 判断の pass が、自動検査の要確認の箇所を上書きした。上書きするかは持ち主が決める事柄なので、扱いは変えずに、上書きしたことを補足に残す。
        if (judgment.verdict === "pass" && review > 0) {
          const overrode = tr(
            `自動検査の要確認 ${review} 件は、渡された判断 (pass) で上書きしました。その箇所を人が確かめたかは、この結果からは分かりません。`,
            `The ${review} review item(s) from the automated checks were overridden by the supplied judgment (pass). Whether a person checked those spots is not known from this result.`,
          );
          note = [note, overrode].filter(Boolean).join(tr("", " "));
        }
      }
    }
    // 手動のままにする理由。材料を集められないのがなぜかを、人に引き継ぐ。
    if (status === "not_checked" && !note) note = rules.manualReasons?.[sc.id]?.();
    // 見ていない範囲は、状態が何であっても補足に残す。判断で満たしているとされても、その範囲は確かめていない。
    if (unexamined.size > 0) note = [note, ...unexamined].filter(Boolean).join(tr("", " "));
    return {
      id: sc.id,
      name: sc.name,
      level: sc.level,
      status,
      fail,
      review,
      checkedBy: [...checkedBy],
      ...(note ? { note } : {}),
      ...(judgment ? { judgment } : {}),
    };
  };

  const criteria = criteriaOf(version).filter((sc) => withinLevel(sc, level)).map(toRow);
  // 2.1 を対象にしたときは、2.2 で追加された達成基準のうち検査したものを、参考として別に返す。
  const extra = version === "2.1" ? WCAG22_ADDED.filter((sc) => withinLevel(sc, level)).map(toRow) : [];
  propagateFailures([...criteria, ...extra]);
  const beyondTarget = extra.filter((r) => r.status !== "not_checked");
  const counts: Record<CriterionStatus, number> = { fail: 0, review: 0, needs_judgment: 0, no_issue_found: 0, judged_pass: 0, inapplicable: 0, not_checked: 0 };
  for (const row of criteria) counts[row.status]++;

  const open = counts.review + counts.needs_judgment + counts.not_checked;
  const verdict: Verdict = counts.fail > 0 ? "nonconformant" : open > 0 ? "undetermined" : "no_failure_found";
  const explanation =
    verdict === "nonconformant"
      ? scope === "pages"
        ? tr(`${counts.fail} 件の達成基準で不適合が見つかりました。検査したページは、WCAG ${version} レベル ${level} には適合していません。`, `Failures were found in ${counts.fail} success criteria. The audited pages do not conform to WCAG ${version} Level ${level}.`)
        : tr(`${counts.fail} 件の達成基準で不適合が見つかりました。WCAG ${version} レベル ${level} には適合していません。`, `Failures were found in ${counts.fail} success criteria. The page does not conform to WCAG ${version} Level ${level}.`)
      : verdict === "undetermined"
        ? tr(`自動検査では不適合が見つかりませんでした。ただし ${open} 件の達成基準は確認が残っています (要確認 ${counts.review} 件、判断待ち ${counts.needs_judgment} 件、未検査 ${counts.not_checked} 件)。判断待ちの達成基準は、collect_evidence で材料を集めて判断し、judgments に渡して再実行してください。`, `No failures were found by the automated checks, but ${open} success criteria are still open (needs review ${counts.review}, awaiting judgment ${counts.needs_judgment}, not checked ${counts.not_checked}). For those awaiting judgment, gather material with collect_evidence, decide, and run again with the decisions in judgments.`)
        : tr(`自動検査と渡された判断を合わせて、WCAG ${version} レベル ${level} のすべての達成基準で不適合が見つかりませんでした。自動検査は調べられる範囲に限りがあり、判断はモデルによるものを含みます。適合を表明する前に、支援技術を使った人による確認を行ってください。`, `Combining the automated checks and the supplied judgments, no failures were found in any WCAG ${version} Level ${level} success criterion. Automated checks cover a limited range and some judgments were made by a model. Have a person verify with assistive technology before claiming conformance.`);
  return { criteria, beyondTarget, counts, verdict, explanation };
}

/**
 * 下位の達成基準の不適合を、それを含む上位の達成基準にも載せる。上位がほかの理由で不適合でなくても、不適合にする。
 * 上位の基準は下位より厳しいので、下位で不適合なら上位でも必ず不適合になる。連なる組は、変わらなくなるまでたどる。
 */
function propagateFailures(rows: CriterionRow[]): void {
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (let changed = true; changed; ) {
    changed = false;
    for (const { lower, higher } of IMPLIED_FAILURES) {
      const from = byId.get(lower);
      const to = byId.get(higher);
      if (!from || !to || from.status !== "fail") continue;
      const impliedBy = to.impliedBy ?? [];
      if (impliedBy.includes(lower)) continue;
      to.impliedBy = [...impliedBy, lower];
      changed = true;
      const ownFailure = to.status === "fail";
      const overruled = to.judgment && to.judgment.verdict !== "fail" && to.status !== "fail";
      to.status = "fail";
      if (ownFailure) continue;
      const why = tr(
        `${lower} (${from.name}) で不適合が見つかっています。${higher} は ${lower} より厳しい基準なので、同じ箇所が ${higher} の不適合にもなります。`,
        `A failure was found in ${lower} (${from.name}). ${higher} is stricter than ${lower}, so the same spot is also a failure of ${higher}.`,
      );
      const judged = overruled ? tr("渡された判断は反映していません。", "The supplied judgment was not applied.") : "";
      // それまでの補足 (判断の留保など) は不適合と食い違うので、置き換える。
      to.note = [why, judged].filter(Boolean).join(" ");
    }
  }
}
