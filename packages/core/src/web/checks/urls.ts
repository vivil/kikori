import { screenUrl, urlKey } from "../pageUrls.js";
import { inVersion, type Level, type WcagVersion } from "../../criteria.js";
import { tr } from "../../i18n.js";
import type { CheckResult, Finding } from "../../types.js";
import { CORE_VERSION } from "../../version.js";
import { setStage, step } from "../progress.js";
import {
  assertAllowedUrl,
  assertSupported,
  CheckTimeoutError,
  DEFAULT_DEADLINE_MS,
  deadlineLength,
  errorPageNote,
  lengthOf,
  outOfTime,
  TimeBudgetError,
  withDeadline,
} from "../page.js";
import {
  collectSiteUrls,
  groupCandidates,
  LIST_UP_TO,
  onlySchemeUpgraded,
  type Candidate,
  type CandidateGroup,
  type Rejected,
  type CollectOptions,
} from "../siteScope.js";
import {
  AXE_VERSION,
  auditPageLoweringUrlChanges,
  countInVersion,
  limitToLevel,
  lowerChanged,
  type CriterionRow,
  type CriterionStatus,
  type IncompleteCheck,
  type Judgment,
  type Verdict,
} from "./audit.js";
import { comparePages, takeSnapshot, type PageSnapshot } from "./site.js";

export interface SiteUrlsResult {
  start: string;
  total: number;
  truncated: boolean;
  /** 候補が少ないときの、URL の一覧 */
  urls?: Candidate[];
  /** 候補が多いときの、パスの形ごとのまとめ */
  groups?: CandidateGroup[];
  /** 渡された一覧 (urls) のうち、候補に加えなかった URL と、その理由 */
  rejected?: Rejected[];
  notes: string[];
}

/** 検査する URL の候補を集めて返す。検査はしない。 */
export async function listSiteUrls(
  options: CollectOptions,
): Promise<SiteUrlsResult> {
  assertSupported("list_site_urls");
  const collected = await collectSiteUrls(options);
  const { candidates } = collected;
  const notes = [
    tr(
      "これは候補の一覧で、まだ何も検査していません。この一覧を利用者に見せて、検査する URL を決めてもらってください。決まった URL だけを audit_urls に渡します。",
      "This is a list of candidates; nothing has been audited yet. Show it to the user and let them decide which URLs to audit. Pass only those URLs to audit_urls.",
    ),
    ...collected.notes,
  ];
  if (candidates.some((candidate) => candidate.caution)) {
    notes.push(
      tr(
        "caution の付いた URL は、ログアウトや削除を思わせるものです。開くだけで状態が変わるかもしれないので、検査に含めるかは利用者に確かめてください。",
        "URLs marked caution suggest logging out or deleting. Opening one may change state, so ask the user before including it.",
      ),
    );
  }
  if (candidates.some((candidate) => candidate.disallowed)) {
    notes.push(
      tr(
        "disallowed の付いた URL は、robots.txt が拒んでいるものです。",
        "URLs marked disallowed are ones that robots.txt disallows.",
      ),
    );
  }
  const base = {
    start: collected.start,
    total: candidates.length,
    truncated: collected.truncated,
    ...(collected.rejected ? { rejected: collected.rejected } : {}),
  };
  if (candidates.length <= LIST_UP_TO)
    return { ...base, urls: candidates, notes };
  notes.push(
    tr(
      `候補が ${LIST_UP_TO} 件を超えたので、パスの形ごとにまとめました。examples は、その形の URL の例です。`,
      `There are more than ${LIST_UP_TO} candidates, so they are grouped by the shape of their paths. examples holds sample URLs of each shape.`,
    ),
  );
  return { ...base, groups: groupCandidates(candidates), notes };
}

export interface UrlJudgment extends Judgment {
  /** この判断が当てはまるページの URL */
  url: string;
}

export interface AuditUrlsOptions {
  /** 検査する URL。ここにないページは開かない。 */
  urls: string[];
  level?: Level;
  wcag?: WcagVersion;
  judgments?: UrlJudgment[];
  /** 全体にかける時間の予算 (分)。既定値は 15。 */
  budgetMinutes?: number;
  motion?: boolean;
  media?: boolean;
  waitForSelector?: string;
  waitMs?: number;
}

/**
 * URL ごとの結果。
 * - audited: 検査した
 * - duplicate_of: 着いた先が、一覧のほかの URL だった。検査していない
 * - redirected_out_of_scope: 着いた先が、一覧にない URL だった。検査していない
 * - could_not_open: 開けなかった
 * - not_audited: 予算か、呼び出しの時間の上限を使い切ったので、検査していない (reason が budget か deadline)
 */
export type UrlOutcome =
  | "audited"
  | "duplicate_of"
  | "redirected_out_of_scope"
  | "could_not_open"
  | "not_audited";

export type UrlFinding = Finding & {
  /** 指摘が見つかった状態。initial は、ページを開いたままの状態。部品を押して現れた内容なら、その部品 */
  state: "initial" | { trigger: string; name: string; kind: string };
};

export interface UrlResult {
  requestedUrl: string;
  outcome: UrlOutcome;
  /** 着いた先の URL */
  finalUrl?: string;
  /** duplicate_of のときの、着いた先にあたる一覧の URL */
  duplicateOf?: string;
  /**
   * could_not_open と not_audited の理由。not_audited では、budget (予算) か deadline (呼び出しの時間の上限)。
   * duplicate_of では、着いた先にあたる一覧の URL を検査できなかったときだけ、そのことを書く。
   */
  reason?: string;
  title?: string;
  /** 主たる応答の HTTP ステータス。400 以上なら、検査したのはエラーのページ */
  status?: number;
  conformance?: {
    verdict: Verdict;
    explanation: string;
    counts: Record<CriterionStatus, number>;
  };
  /** 不適合、要確認、判断が必要、のいずれかの達成基準。ほかの状態は counts で数だけ分かる。 */
  criteria?: CriterionRow[];
  findings?: UrlFinding[];
  /** 検査の間に URL が変わった検査と、その前後 */
  urlChanges?: { check: string; from: string; to: string }[];
  /** 終えられなかった検査と、その理由。その検査が調べる達成基準は確かめていない */
  incomplete?: IncompleteCheck[];
  notes?: string[];
}

export interface AuditUrlsResult {
  /** 達成基準の一覧と状態のまとめ方を決めている、核のバージョン */
  coreVersion: string;
  /** 検査に使った axe-core の版 */
  axeVersion: string;
  target: string;
  pages: UrlResult[];
  /** ページどうしを比べて見つけた指摘。URL ごとには分けられない */
  crossPage: CheckResult;
  /** URL ごとの結果から作った要約。サイト全体としての適合の判定ではない */
  summary: {
    pages: Record<UrlOutcome, number>;
    counts: { fail: number; review: number };
    /**
     * 達成基準ごとに、不適合と要確認になった URL。crossPage は、ページどうしを比べて見つけた指摘の数 (counts にも入る)。
     * 比べた指摘は URL ごとには分けられないので、fail と review の URL には入れない。
     */
    byCriterion: { sc: string; fail: string[]; review: string[]; crossPage?: { fail: number; review: number } }[];
  };
  notes: string[];
}

export const MAX_URLS = 20;
const OPEN_STATUSES: CriterionStatus[] = ["fail", "review", "needs_judgment"];

// 検査の間に URL が変わった検査の扱いは、audit.ts にまとめてある。audit_site と同じにするため。
export { lowerChanged };

/** 呼び出しの時間の上限で打ち切られたか。ページ自体が止まって、そのページの上限で打ち切られたときは含めない。 */
function cutByDeadline(error: unknown): boolean {
  return error instanceof TimeBudgetError || (error instanceof CheckTimeoutError && outOfTime());
}

/** 渡された URL だけを 1 つずつ検査し、URL ごとの結果を返す。リンクはたどらない。 */
export async function auditUrls(
  options: AuditUrlsOptions,
): Promise<AuditUrlsResult> {
  assertSupported("audit_urls");
  const level = options.level ?? "AA";
  const version = options.wcag ?? "2.2";
  const budgetMs =
    Math.max(0, Math.min(options.budgetMinutes ?? 15, 60)) * 60_000;
  const wait = {
    waitForSelector: options.waitForSelector,
    waitMs: options.waitMs,
  };
  const notes: string[] = [];

  // 開く前に、すべての URL が開いてよい範囲にあることを確かめる。1 つでも外れていれば、何も開かない。
  const targets = mergeTargets(
    options.urls.map((raw) => {
      const url = screenUrl(assertAllowedUrl(raw).href) ?? raw;
      return { url, key: urlKey(url) };
    }),
  );
  if (targets.length === 0)
    throw new Error(
      tr("検査する URL がありません。", "There is no URL to audit."),
    );
  if (targets.length > MAX_URLS) {
    throw new Error(
      tr(
        `1 回に検査できるのは ${MAX_URLS} URL までです (${targets.length} 件が渡されました)。分けて呼び出してください。`,
        `At most ${MAX_URLS} URLs can be audited per call (${targets.length} were given). Split them over several calls.`,
      ),
    );
  }
  if (targets.length < options.urls.length) {
    notes.push(
      tr(
        `同じページを指す URL が ${options.urls.length - targets.length} 件あったので、1 つにまとめました。`,
        `${options.urls.length - targets.length} URL(s) pointed to the same page as another and were merged.`,
      ),
    );
  }

  // 呼び出しの全体に、時間の上限を 1 つ設ける。予算 (budgetMinutes) を見るのはページとページの間だけなので、
  // 予算の終わりに始めたページも、audit_page と同じ上限 (DEFAULT_DEADLINE_MS) までは調べられるよう、その分を足す。
  // 予算を超えて止まった検査は、そのページの中で終えられなかった検査になり、そのあとの URL は not_audited になる。
  const deadlineMs = budgetMs + DEFAULT_DEADLINE_MS;
  let limitMs = deadlineMs;
  const started = Date.now();
  const pages: UrlResult[] = [];
  const snapshots: PageSnapshot[] = [];
  // 判断の url の鍵。読めない url は null。どのページに当てたかを数え、当てなかった判断を注記する。
  const judgmentKeys = (options.judgments ?? []).map((judgment) => {
    try {
      return urlKey(judgment.url);
    } catch {
      return null;
    }
  });
  const applied = new Set<number>();
  await withDeadline(deadlineMs, async () => {
    limitMs = deadlineLength() ?? deadlineMs;
    for (const [index, target] of targets.entries()) {
      setStage(tr(`${targets.length} ページ中 ${index + 1} ページ目 (${target.url}): `, `Page ${index + 1} of ${targets.length} (${target.url}): `));
      // 予算を見るのは、ページとページの間だけ。1 ページの検査が残りの予算を超えることはある。最初の URL は必ず調べる。
      // 呼び出しの時間の上限は、予算に 1 ページ分の上限を足したもの。それも使い切っていれば、検査しない。
      if (pages.length > 0 && outOfTime()) {
        pages.push({ requestedUrl: target.url, outcome: "not_audited", reason: "deadline" });
        continue;
      }
      if (pages.length > 0 && Date.now() - started >= budgetMs) {
        pages.push({
          requestedUrl: target.url,
          outcome: "not_audited",
          reason: "budget",
        });
        continue;
      }
      let snapshot: PageSnapshot;
      step(tr("ページを読み込んでいます", "Reading the page"));
      try {
        snapshot = await takeSnapshot({ url: target.url, ...wait });
      } catch (error) {
        if (cutByDeadline(error)) {
          pages.push({ requestedUrl: target.url, outcome: "not_audited", reason: "deadline" });
          continue;
        }
        pages.push({
          requestedUrl: target.url,
          outcome: "could_not_open",
          reason:
            error instanceof Error
              ? (error.message.split("\n")[0] ?? "")
              : String(error),
        });
        continue;
      }
      // 着いた先が、求めた URL と違うページなら、付いていかない。http から https に上がっただけのときは、同じページとみなす。
      const finalUrl = snapshot.landedAt ?? snapshot.url;
      const finalKey = urlKey(finalUrl);
      if (finalKey !== target.key && !onlySchemeUpgraded(target.key, finalKey)) {
        const other = targets.find(
          (each) =>
            each.key === finalKey || onlySchemeUpgraded(each.key, finalKey),
        );
        pages.push(
          other
            ? {
                requestedUrl: target.url,
                outcome: "duplicate_of",
                finalUrl,
                duplicateOf: other.url,
              }
            : {
                requestedUrl: target.url,
                outcome: "redirected_out_of_scope",
                finalUrl,
              },
        );
        continue;
      }

      // 判断は、求めた URL か着いた先の URL を指していれば当てる。http と https の違いだけなら、同じページとみなす (着いた先を写した判断も当たる)。
      const sameAs = (key: string | null): boolean =>
        key !== null && [target.key, finalKey].some((page) => key === page || onlySchemeUpgraded(key, page) || onlySchemeUpgraded(page, key));
      const matched = (options.judgments ?? []).flatMap((judgment, index) => (sameAs(judgmentKeys[index]!) ? [index] : []));
      const judgments = matched.map((index) => {
        const { url: _url, ...judgment } = options.judgments![index]!;
        return judgment;
      });
      try {
        const audit = await auditPageLoweringUrlChanges({
          url: target.url,
          level,
          wcag: version,
          judgments,
          ...wait,
          ...(options.motion === false ? { motion: false } : {}),
          ...(options.media === false ? { media: false } : {}),
        });
        const findings: UrlFinding[] = audit.results.flatMap((result) =>
          result.findings.map((finding): UrlFinding => {
            const pressed = (
              finding.details as
                | { state?: { trigger: string; name: string; kind: string } }
                | undefined
            )?.state;
            return { ...finding, state: pressed ?? "initial" };
          }),
        );
        const urlChanges = audit.results.flatMap((result) =>
          result.urlChanged
            ? [{ check: result.check, ...result.urlChanged }]
            : [],
        );
        const pageNotes = [
          ...new Set(audit.results.flatMap((result) => result.notes ?? [])),
        ];
        if (snapshot.status !== undefined && snapshot.status >= 400) {
          const note = errorPageNote(snapshot.status);
          const at = pageNotes.indexOf(note);
          if (at >= 0) pageNotes.splice(at, 1);
          pageNotes.unshift(note);
        }
        // 判断を適用済みにするのは、監査が成功して結果を記録するときだけ。途中で失敗した
        // ページの判断は、未適用の警告に残す。
        for (const index of matched) applied.add(index);
        pages.push({
          requestedUrl: target.url,
          outcome: "audited",
          finalUrl,
          title: snapshot.title,
          ...(snapshot.status !== undefined ? { status: snapshot.status } : {}),
          conformance: audit.conformance,
          criteria: audit.criteria.filter((row) =>
            OPEN_STATUSES.includes(row.status),
          ),
          findings,
          urlChanges,
          ...(audit.incomplete ? { incomplete: audit.incomplete } : {}),
          ...(pageNotes.length > 0 ? { notes: pageNotes } : {}),
        });
        snapshots.push({ ...snapshot, url: target.url });
      } catch (error) {
        if (cutByDeadline(error)) {
          pages.push({ requestedUrl: target.url, outcome: "not_audited", finalUrl, reason: "deadline" });
          continue;
        }
        pages.push({
          requestedUrl: target.url,
          outcome: "could_not_open",
          finalUrl,
          reason:
            error instanceof Error
              ? (error.message.split("\n")[0] ?? "")
              : String(error),
        });
      }
    }
  });

  setStage("");
  const crossPage = limitToLevel(comparePages(snapshots), level);
  const count = (outcome: UrlOutcome): number =>
    pages.filter((page) => page.outcome === outcome).length;
  resolveDuplicates(pages, notes);
  const audited = pages.filter((page) => page.outcome === "audited");
  const errors = audited.filter((page) => (page.status ?? 0) >= 400).length;
  if (errors > 0) {
    notes.push(
      tr(
        `${errors} 件の URL は、エラーの応答 (HTTP 400 以上) で返されました。検査したのはエラーのページです。pages の status を見てください。`,
        `${errors} URL(s) were answered with an error (HTTP 400 or above). What was audited is the error page. See status in pages.`,
      ),
    );
  }
  const overBudget = pages.filter((page) => page.outcome === "not_audited" && page.reason === "budget").length;
  if (overBudget > 0) {
    notes.push(
      tr(
        `時間の予算 (${Math.round(budgetMs / 60_000)} 分) を使い切ったので、${overBudget} 件の URL は検査していません。残りは、もう一度呼び出して検査してください。`,
        `The time budget (${Math.round(budgetMs / 60_000)} minutes) ran out, so ${overBudget} URL(s) were not audited. Call again to audit the rest.`,
      ),
    );
  }
  const overDeadline = pages.filter((page) => page.outcome === "not_audited" && page.reason === "deadline").length;
  if (overDeadline > 0) {
    const limit = lengthOf(limitMs);
    notes.push(
      tr(
        `呼び出しの時間の上限 (${limit.ja}) に達したので、${overDeadline} 件の URL は検査していません。開けなかったのではありません。残りは、もう一度呼び出して検査してください。`,
        `The time limit of the call (${limit.en}) was reached, so ${overDeadline} URL(s) were not audited. They did not fail to open. Call again to audit the rest.`,
      ),
    );
  }
  const unfinished = audited.filter((page) => (page.incomplete?.length ?? 0) > 0).length;
  if (unfinished > 0) {
    notes.push(
      tr(
        `${unfinished} 件の URL で、終えられなかった検査があります。その検査が調べる達成基準は確かめていません。pages の incomplete と notes を見てください。`,
        `${unfinished} URL(s) have checks that could not be finished. The criteria those checks cover were not checked. See incomplete and notes in pages.`,
      ),
    );
  }
  // どの検査したページにも当てなかった判断を、黙って捨てない。url の書き違いや、検査できなかったページを指す判断がある。
  const unapplied = (options.judgments ?? []).filter((_judgment, index) => !applied.has(index));
  if (unapplied.length > 0) {
    const shown = [...new Set(unapplied.map((judgment) => `${judgment.id} (${judgment.url})`))].slice(0, 5).join(tr("、", ", "));
    notes.push(
      tr(
        `judgments のうち ${unapplied.length} 件は、url が検査したどのページにも合わなかったので、反映していません (${shown}${unapplied.length > 5 ? " など" : ""})。url を、urls に渡した URL か、pages の finalUrl に合わせてください。`,
        `${unapplied.length} of the judgments were not applied, because their url matched no audited page (${shown}${unapplied.length > 5 ? " and others" : ""}). Set url to one of the URLs in urls, or to a finalUrl in pages.`,
      ),
    );
  }
  if (count("redirected_out_of_scope") > 0) {
    notes.push(
      tr(
        "一覧にない URL へ転送されたページは、検査していません。着いた先 (finalUrl) を検査するには、その URL を一覧に加えて、もう一度呼び出してください。",
        "Pages that were redirected to a URL outside the list were not audited. To audit where they landed (finalUrl), add that URL to the list and call again.",
      ),
    );
  }
  notes.push(
    tr(
      "summary は、検査した URL の結果をまとめたものです。検査していないページがあるので、サイト全体としての適合の判定ではありません。",
      "summary sums up the results of the URLs that were audited. Pages that were not audited exist, so it is not a verdict on the conformance of the site as a whole.",
    ),
  );

  return {
    coreVersion: CORE_VERSION,
    axeVersion: AXE_VERSION,
    target: tr(
      `WCAG ${version} レベル ${level}`,
      `WCAG ${version} Level ${level}`,
    ),
    pages,
    crossPage,
    summary: {
      pages: {
        audited: count("audited"),
        duplicate_of: count("duplicate_of"),
        redirected_out_of_scope: count("redirected_out_of_scope"),
        could_not_open: count("could_not_open"),
        not_audited: count("not_audited"),
      },
      // 数えるのは、対象のバージョンの達成基準の指摘だけ。2.2 だけの達成基準の指摘は、findings に参考として残る。
      counts: countInVersion(
        [
          ...audited.flatMap((page) => page.findings ?? []),
          ...crossPage.findings,
        ],
        version,
      ),
      byCriterion: criteriaByUrl(pages, crossPage, version),
    },
    notes,
  };
}

/**
 * 渡された URL のうち、同じページを指すものを 1 つにまとめる。http と https の違いだけの URL も、同じページとみなす。
 * 着いた先が http から https に上がっただけのときと、判断の url の照らし合わせも、同じページとみなしているため。
 * 先に渡された URL を残す。
 */
export function mergeTargets(targets: { url: string; key: string }[]): { url: string; key: string }[] {
  const merged: { url: string; key: string }[] = [];
  for (const target of targets) {
    if (merged.some((each) => each.key === target.key || onlySchemeUpgraded(each.key, target.key) || onlySchemeUpgraded(target.key, each.key))) continue;
    merged.push(target);
  }
  return merged;
}

/**
 * duplicate_of の URL が指す先を、検査したページに合わせる。指す先も duplicate_of なら、その先をたどる。
 * 指す先を検査していないとき (開けなかった、予算を使い切った) は、reason に書き、補足を足す。このページも、その内容も検査していない。
 */
export function resolveDuplicates(pages: UrlResult[], notes: string[]): void {
  const byUrl = new Map(pages.map((page) => [page.requestedUrl, page]));
  let unaudited = 0;
  for (const page of pages) {
    if (page.outcome !== "duplicate_of" || page.duplicateOf === undefined) continue;
    let target = byUrl.get(page.duplicateOf);
    const seen = new Set<UrlResult>([page]);
    while (target && target.outcome === "duplicate_of" && target.duplicateOf !== undefined && !seen.has(target)) {
      seen.add(target);
      target = byUrl.get(target.duplicateOf);
    }
    if (target && target.outcome === "audited") {
      page.duplicateOf = target.requestedUrl;
      continue;
    }
    unaudited++;
    page.reason = tr(
      `着いた先にあたる ${page.duplicateOf} を検査していないので、このページの内容は、どちらの結果にもありません。`,
      `${page.duplicateOf}, where this page landed, was not audited, so the content of this page is in neither result.`,
    );
  }
  if (unaudited > 0) {
    notes.push(
      tr(
        `duplicate_of の ${unaudited} 件の URL は、着いた先にあたる一覧の URL を検査できなかったので、その内容をどこでも検査していません。pages の reason を見てください。`,
        `${unaudited} duplicate_of URL(s) landed on a listed URL that could not be audited, so their content was not audited anywhere. See reason in pages.`,
      ),
    );
  }
}

/**
 * 達成基準ごとに、不適合と要確認になった URL をまとめる。ページどうしを比べて見つけた指摘は、URL ごとに分けられないので、
 * 数だけを crossPage に入れる。summary.counts と同じく、対象のバージョンの達成基準の指摘だけを数える。
 */
export function criteriaByUrl(pages: UrlResult[], crossPage: CheckResult, version: WcagVersion): AuditUrlsResult["summary"]["byCriterion"] {
  const byCriterion = new Map<string, AuditUrlsResult["summary"]["byCriterion"][number]>();
  const entryOf = (sc: string): AuditUrlsResult["summary"]["byCriterion"][number] => {
    const entry = byCriterion.get(sc) ?? { sc, fail: [], review: [] };
    byCriterion.set(sc, entry);
    return entry;
  };
  for (const page of pages) {
    for (const row of page.criteria ?? []) {
      if (row.status !== "fail" && row.status !== "review") continue;
      entryOf(row.id)[row.status].push(page.requestedUrl);
    }
  }
  for (const finding of crossPage.findings) {
    if (!inVersion(finding.sc, version)) continue;
    const entry = entryOf(finding.sc.id);
    entry.crossPage ??= { fail: 0, review: 0 };
    entry.crossPage[finding.severity === "fail" ? "fail" : "review"]++;
  }
  return [...byCriterion.values()].sort((a, b) => a.sc.localeCompare(b.sc, undefined, { numeric: true }));
}
