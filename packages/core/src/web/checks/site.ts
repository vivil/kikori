import { tr } from "../../i18n.js";
import { auditPageLoweringUrlChanges, countInVersion, holdVerdict, limitToLevel, summarizeCriteria, type CriterionRow, type CriterionStatus, type IncompleteCheck, type Judgment, type Verdict } from "./audit.js";
import { publishUrls } from "../redact.js";
import { assertAllowedUrl, assertSupported, CheckTimeoutError, DEFAULT_DEADLINE_MS, deadlineLength, lengthOf, outOfTime, TimeBudgetError, withDeadline, withPage } from "../page.js";
import { setStage, step } from "../progress.js";
import { getWebSettings } from "../settings.js";
import type { Level, WcagVersion } from "../../criteria.js";
import { failOrReview, failure } from "../../findings.js";
import { SC, summarize, type CheckResult, type Finding } from "../../types.js";
import { CORE_VERSION } from "../../version.js";
import { sharedTitles } from "../titles.js";
import { resolveJudgments } from "../evidence.js";
import { RISKY_LINK_NAME, safeToOpen } from "../riskyLinks.js";
import { isDisallowed, MAX_ROBOTS_LINES, readRobots, type RobotsProblem } from "../siteScope.js";

export interface SiteOptions {
  /** 起点のページ。urls を省いたときは、ここから同じサイト内のリンクをたどる。 */
  url: string;
  /** 検査するページを直接指定する。指定したときはリンクをたどらない。 */
  urls?: string[];
  /** 検査するページ数の上限。既定値は 5。 */
  maxPages?: number;
  level?: Level;
  /** 対象とする WCAG のバージョン。既定値は 2.2。 */
  wcag?: WcagVersion;
  /** サイト全体に対する判断。達成基準の一覧に反映する。 */
  judgments?: Judgment[];
  /** 画面を撮り比べて、宣言のない動きを探すか。既定値は true。 */
  motion?: boolean;
  media?: boolean;
  waitForSelector?: string;
  waitMs?: number;
}

interface LinkInfo {
  name: string;
  href: string;
  /**
   * repeatedLinks のリンクがある領域。名前のあるナビゲーションは "nav:名前"、それ以外は "header"、"footer"、"nav" のどれか。
   * 古い記録や手で作った記録では持たない。
   */
  region?: string;
  /** region が "nav" のとき、名前のないナビゲーションの、ページの中での順番。別々のナビゲーションが、同じ "nav" にまとまっていないかを見分ける。 */
  navIndex?: number;
}

interface NavInfo {
  /** 名前のあるナビゲーションは名前。名前のないものは、ページの中での順番 (nav 1 など) で、表示にだけ使う */
  key: string;
  /** aria-labelledby か aria-label で名前が付いているか。持たないときは、key で組み合わせる */
  named?: boolean;
  /** rel="prev" や rel="next" のリンク、または名前から、ページ送りに見えるか */
  pagination?: boolean;
  selector: string;
  links: LinkInfo[];
}

export interface PageSnapshot {
  url: string;
  /** 着いた先の URL を、そろえる前の形で持つ */
  landedAt?: string;
  /** 主たる応答の HTTP ステータス。取れなかったときは持たない */
  status?: number;
  title: string;
  navs: NavInfo[];
  /** ヘッダー、フッター、ナビゲーションの中にある、繰り返し現れるリンク */
  repeatedLinks: LinkInfo[];
  /** 同じサイト内へのリンク先 */
  internalLinks: string[];
  /** 同じサイト内へのリンク先のうち、名前がログアウト、削除、購入などの操作を思わせるもの (RISKY_LINK_NAME)。古い形の値にはないことがある */
  actionLinks?: string[];
  hasSearch: boolean;
  hasSitemapLink: boolean;
  hasBreadcrumb: boolean;
  hasCurrentMarker: boolean;
  /** 繰り返し現れるリンクのうち、問い合わせやヘルプへ案内するものの行き先 */
  helpLinks: string[];
  /** 入力欄を見分ける手がかり (autocomplete の値か name)。パスワードと検索は含めない。 */
  formFields: string[];
  /**
   * 入力欄の数 (パスワード、チェックボックス、ラジオボタンも含む。検索の欄も含む)。手がかりがなくても数える。
   * 3.3.7 の該当なしは、手がかりの有無ではなく、入力欄の有無で決める。古い形の値にはないことがある。
   */
  inputCount?: number;
  /** 手がかり (autocomplete の値か name) のない入力欄の数。パスワードと検索は含めない。ほかのページの欄と比べられない。 */
  unkeyedFields?: number;
  /** 検索の欄。key は formFields と同じ手がかり。value は読み取った時点の値。 */
  searchFields: SearchField[];
  /** ページにあるフォームの数。kikori は送信しない。 */
  formCount: number;
}

export interface SearchField {
  name: string;
  key: string;
  value: string;
  visible: boolean;
}

export interface UnvisitedLink {
  url: string;
  /** max_pages は上限で外したページ。not_on_start_page は起点のページにないリンク。 */
  /**
   * - max_pages: 上限 (maxPages) に達した
   * - not_on_start_page: 起点のページにないリンク
   * - unsafe: URL かリンクの名前が、ログアウト、削除、購入などの操作を思わせるので開かなかった
   * - robots: robots.txt が拒んでいるので開かなかった
   */
  reason: "max_pages" | "not_on_start_page" | "unsafe" | "robots";
}

export interface CrawlReport {
  /** 検査するページ数の上限 */
  maxPages: number;
  /** 上限に達して、検査しなかったページがあるか */
  stoppedAtMaxPages: boolean;
  /** 見つけたが検査しなかった、同じサイト内のページの数 */
  unvisitedCount: number;
  /** その一覧。多いときは先頭の一部だけを持つ。 */
  unvisited: UnvisitedLink[];
  /** 検査したページにあったフォームの数。kikori は送信しない。 */
  formsNotSubmitted: number;
}

export interface SiteResult {
  /** 達成基準の一覧と状態のまとめ方を決めている、核のバージョン */
  coreVersion: string;
  target: string;
  /**
   * ページごとの結果。summary は、対象のバージョンの達成基準の指摘だけを数える。
   * 検査の途中で失敗したページは、audited が false になり、error に理由が入る。指摘は空で、達成基準の一覧にも入らない。
   */
  pages: {
    url: string;
    title: string;
    audited: boolean;
    error?: string;
    /** 呼び出しの時間の上限を使い切ったため、検査していない。失敗したのではない。 */
    outOfTime?: boolean;
    /** 終えられなかった検査と、その理由。その検査が調べる達成基準は確かめていない */
    incomplete?: IncompleteCheck[];
    summary: { fail: number; review: number };
    findings: Finding[];
    /** 検査の間に URL が変わった検査と、その前後。その検査の不適合は要確認に下げている。 */
    urlChanges?: { check: string; from: string; to: string }[];
  }[];
  conformance: { verdict: Verdict; explanation: string; counts: Record<CriterionStatus, number> };
  /** 対象のバージョンの達成基準の指摘の数。wcag が 2.1 のとき、2.2 で追加された達成基準の指摘は数えない。 */
  summary: { fail: number; review: number };
  criteria: CriterionRow[];
  beyondTarget: CriterionRow[];
  /** ページどうしを比べて見つけた指摘。selector の前に、対象のページの URL が details.page に入る。 */
  crossPage: CheckResult;
  /** どこまでたどったか。検査しなかったページは、ここと notes に出す。 */
  crawl: CrawlReport;
  notes?: string[];
}

const MAX_PAGES = 20;
const MAX_REPORTED = 20;
const MAX_UNVISITED = 50;
/** 検索の欄が空のとき、スクリプトが値を入れるのを待つ間隔と回数。合わせて 2 秒待つ。 */
const SEARCH_SETTLE_MS = 500;
const SEARCH_SETTLE_TRIES = 4;

/**
 * audit_site の呼び出しの全体に許す時間。audit_urls の既定の予算 (15 分) に、1 ページ分の上限 (DEFAULT_DEADLINE_MS) を足した長さにそろえる。
 * 既定の 5 ページなら、ふつうは十分に収まる。使い切ったら、残りのページは検査せず、そのことを結果に書く。
 */
export const SITE_DEADLINE_MS = 15 * 60_000 + DEFAULT_DEADLINE_MS;

/** 呼び出しの時間の上限で打ち切られたか。ページ自体が止まって、そのページの上限で打ち切られたときは含めない。 */
function cutByDeadline(error: unknown): boolean {
  return error instanceof TimeBudgetError || (error instanceof CheckTimeoutError && outOfTime());
}

/** audit_site の注記。robots.txt を読めなかったか、すべては読まなかったので、拒まれた URL を開いたかもしれないことを伝える。 */
function robotsNote(problem: RobotsProblem): string {
  if ("truncated" in problem) {
    return tr(
      `robots.txt が長いので、先頭の ${MAX_ROBOTS_LINES} 行と、決まりの上限までを読みました。残りの決まりが拒む URL を、開いたかもしれません。`,
      `robots.txt is long, so only its first ${MAX_ROBOTS_LINES} lines, up to the rule limit, were read. URLs that the remaining rules disallow may have been opened.`,
    );
  }
  if ("failed" in problem) {
    return tr(
      `robots.txt を読めませんでした (${problem.failed.ja})。robots.txt が拒む URL を見分けずに、起点のページのリンクをたどりました。`,
      `robots.txt could not be read (${problem.failed.en}). The links on the start page were followed without telling which URLs robots.txt disallows.`,
    );
  }
  return tr(
    `robots.txt は、ほかのホスト (${problem.elsewhere}) へ転送されたので読んでいません。robots.txt が拒む URL を見分けずに、起点のページのリンクをたどりました。`,
    `robots.txt redirected to another host (${problem.elsewhere}) and was not read. The links on the start page were followed without telling which URLs robots.txt disallows.`,
  );
}

export async function auditSite(options: SiteOptions): Promise<SiteResult> {
  assertSupported("audit_site");
  // 呼び出しの全体に、時間の上限を 1 つ設ける。ページごと、検査ごとの上限を重ねると、止まるページが続くと何時間もかかる。
  return withDeadline(SITE_DEADLINE_MS, () => auditSiteWithin(options));
}

async function auditSiteWithin(options: SiteOptions): Promise<SiteResult> {
  const limit = lengthOf(deadlineLength() ?? SITE_DEADLINE_MS);
  const level = options.level ?? "AA";
  const version = options.wcag ?? "2.2";
  const maxPages = Math.min(options.maxPages ?? 5, MAX_PAGES);
  const wait = { waitForSelector: options.waitForSelector, waitMs: options.waitMs };
  const notes: string[] = [];

  const snapshots: PageSnapshot[] = [];
  const first = await takeSnapshot({ url: options.url, ...wait });
  snapshots.push(first);

  let targets: string[];
  let dropped: string[] = [];
  const followsLinks = !(options.urls && options.urls.length > 0) && !getWebSettings().storageState;
  if (options.urls && options.urls.length > 0) {
    targets = unique(options.urls.map((u) => normalize(assertAllowedUrl(u).href))).filter((u) => u !== first.url);
  } else if (getWebSettings().storageState) {
    // ログイン状態のままリンクをたどると、ログアウトや削除のような操作のリンクを開きかねない。
    targets = [];
    notes.push(tr("ログイン状態を読み込んでいるため、リンクは自動ではたどっていません。検査するページを urls で指定してください。", "A login state is loaded, so links were not followed automatically. List the pages to audit in urls."));
  } else {
    targets = unique(first.internalLinks).filter((u) => u !== first.url);
  }
  // 起点のページのリンクをたどるときは、開くだけで操作になりかねない URL (ログアウト、削除、カートに入れるなど) と、robots.txt が拒む URL を開かない。
  // collect_evidence が行き先を開くかどうかと同じ語で決める。開かなかった URL は、理由を付けて crawl.unvisited に挙げる。
  const refused: UnvisitedLink[] = [];
  if (followsLinks && targets.length > 0) {
    const read = await readRobots(new URL(first.landedAt ?? first.url)).catch(() => ({ robots: null, problem: { failed: { ja: "取得に失敗した", en: "the request failed" } } as RobotsProblem }));
    const robots = read.robots;
    if (read.problem) notes.push(robotsNote(read.problem));
    // 名前が操作を思わせるリンクの行き先も開かない。URL が無害に見えても、名前が「ログアウト」や「削除」のことがある。
    const actions = new Set(first.actionLinks ?? []);
    targets = targets.filter((url) => {
      if (!safeToOpen(url) || actions.has(url)) refused.push({ url, reason: "unsafe" });
      else if (robots && isDisallowed(robots, url)) refused.push({ url, reason: "robots" });
      else return true;
      return false;
    });
    if (refused.length > 0) {
      const unsafe = refused.filter((each) => each.reason === "unsafe").length;
      const disallowed = refused.length - unsafe;
      notes.push(
        tr(
          `起点のページのリンクのうち、ログアウトや削除などの操作を思わせる ${unsafe} 件と、robots.txt が拒む ${disallowed} 件は、開いていません。一覧は crawl.unvisited にあります。検査するには urls で指定してください。`,
          `Of the links on the start page, ${unsafe} that suggest an action such as logging out or deleting, and ${disallowed} that robots.txt disallows, were not opened. They are listed in crawl.unvisited. List them in urls to audit them.`,
        ),
      );
    }
  }
  if (targets.length > maxPages - 1) {
    dropped = targets.slice(maxPages - 1);
    notes.push(
      tr(
        `検査の候補は ${targets.length + 1} ページあり、上限の ${maxPages} ページだけを検査しました。残りの ${dropped.length} ページは検査していません。一覧は crawl.unvisited にあります。maxPages か urls で対象を変えられます。`,
        `${targets.length + 1} candidate pages were found; only ${maxPages} were audited. The other ${dropped.length} were not audited and are listed in crawl.unvisited. Change the selection with maxPages or urls.`,
      ),
    );
    targets = targets.slice(0, maxPages - 1);
  }
  /** 時間の上限を使い切ったため、開かなかったページ */
  const unopenedForTime: string[] = [];
  for (const url of targets) {
    if (outOfTime()) {
      unopenedForTime.push(url);
      continue;
    }
    step(tr(`ページを読み込んでいます: ${url}`, `Reading ${url}`));
    try {
      snapshots.push(await takeSnapshot({ url, ...wait }));
    } catch (error) {
      if (cutByDeadline(error)) {
        unopenedForTime.push(url);
        continue;
      }
      notes.push(tr(`${url} を開けなかったため、検査から外しました: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`, `${url} could not be opened and was left out: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`));
    }
  }

  if (unopenedForTime.length > 0) {
    notes.push(
      tr(
        `呼び出しの時間の上限 (${limit.ja}) を使い切ったため、${unopenedForTime.length} ページは開いておらず、検査していません: ${unopenedForTime.join("、")}`,
        `The time limit of the call (${limit.en}) ran out, so ${unopenedForTime.length} page(s) were not opened or audited: ${unopenedForTime.join(", ")}`,
      ),
    );
  }

  const crawl = reportCrawl({ snapshots, requested: [first.url, ...targets], dropped, refused, maxPages, followsLinks });
  const deeper = crawl.unvisitedCount - dropped.length - refused.length;
  if (deeper > 0) {
    notes.push(
      tr(
        `起点のページにないリンクを ${deeper} 件見つけましたが、たどっていません。audit_site がたどるのは、起点のページのリンクだけです。一覧は crawl.unvisited にあります。検査するには urls で指定してください。`,
        `${deeper} links that are not on the start page were found and not followed. audit_site follows only the links on the start page. They are listed in crawl.unvisited. List them in urls to audit them.`,
      ),
    );
  }
  if (crawl.formsNotSubmitted > 0) {
    notes.push(
      tr(
        `検査したページにフォームが ${crawl.formsNotSubmitted} 個ありました。kikori はフォームを送信しません。送信のあとに現れるページは検査していません。URL で直接開けるページは urls で指定してください。`,
        `The audited pages have ${crawl.formsNotSubmitted} forms. kikori does not submit forms, so pages that appear only after a form is submitted were not audited. List those that can be opened by URL in urls.`,
      ),
    );
  }

  const crossPage = limitToLevel(comparePages(snapshots), level);

  // 1 ページの検査が失敗しても、ほかのページの結果は失わない。失敗したページは、検査していないページとして結果に残す。
  // 時間の上限を使い切ったページも、検査していないページとして残す。失敗したページとは分けて書く。
  const perPage: (CheckResult[] | { error: string; outOfTime?: true })[] = [];
  const incompleteOf: (IncompleteCheck[] | undefined)[] = [];
  const timeUp = (): { error: string; outOfTime: true } => ({
    error: tr(`呼び出しの時間の上限 (${limit.ja}) を使い切ったため、検査していません。`, `Not audited, because the time limit of the call (${limit.en}) ran out.`),
    outOfTime: true,
  });
  for (const [index, snapshot] of snapshots.entries()) {
    setStage(tr(`${snapshots.length} ページ中 ${index + 1} ページ目 (${snapshot.url}): `, `Page ${index + 1} of ${snapshots.length} (${snapshot.url}): `));
    if (outOfTime()) {
      perPage.push(timeUp());
      incompleteOf.push(undefined);
      continue;
    }
    try {
      const audit = await auditPageLoweringUrlChanges({ url: snapshot.url, level, wcag: version, ...wait, ...(options.motion === false ? { motion: false } : {}), ...(options.media === false ? { media: false } : {}) });
      perPage.push(audit.results);
      incompleteOf.push(audit.incomplete);
    } catch (error) {
      perPage.push(cutByDeadline(error) ? timeUp() : { error: error instanceof Error ? (error.message.split("\n")[0] ?? "") : String(error) });
      incompleteOf.push(undefined);
    }
  }
  setStage("");
  const resultsOf = (i: number): CheckResult[] => {
    const page = perPage[i];
    return Array.isArray(page) ? page : [];
  };
  const failed = snapshots.filter((_, i) => !Array.isArray(perPage[i]));
  const cutForTime = snapshots.filter((_, i) => {
    const page = perPage[i];
    return page !== undefined && !Array.isArray(page) && page.outOfTime === true;
  });
  if (cutForTime.length > 0) {
    notes.push(
      tr(
        `呼び出しの時間の上限 (${limit.ja}) を使い切ったため、${cutForTime.length} ページは検査していません。失敗したのではありません。このページの指摘は結果に含まれていません: ${cutForTime.map((snapshot) => snapshot.url).join("、")}`,
        `The time limit of the call (${limit.en}) ran out, so ${cutForTime.length} page(s) were not audited. They did not fail. Their findings are not in the result: ${cutForTime.map((snapshot) => snapshot.url).join(", ")}`,
      ),
    );
  }
  for (const [i, snapshot] of snapshots.entries()) {
    const page = perPage[i];
    if (page && !Array.isArray(page) && !page.outOfTime) {
      notes.push(
        tr(
          `${snapshot.url} は、検査の途中で失敗したため、検査できませんでした。このページの指摘は結果に含まれていません: ${page.error}`,
          `${snapshot.url} could not be audited, because the audit failed on the way. Its findings are not in the result: ${page.error}`,
        ),
      );
    }
  }
  const audited = snapshots.filter((_, i) => Array.isArray(perPage[i]));
  const unfinished = snapshots.filter((_, i) => (incompleteOf[i]?.length ?? 0) > 0);
  if (unfinished.length > 0) {
    notes.push(
      tr(
        `${unfinished.length} ページで、終えられなかった検査があります。その検査が調べる達成基準は確かめていません。pages の incomplete を見てください。`,
        `${unfinished.length} page(s) have checks that could not be finished. The criteria those checks cover were not checked. See incomplete in pages.`,
      ),
    );
  }
  const changedPages = audited.filter((snapshot) => resultsOf(snapshots.indexOf(snapshot)).some((result) => result.urlChanged));
  if (changedPages.length > 0) {
    notes.push(
      tr(
        `${changedPages.length} ページで、検査の間にページの URL が変わりました。どちらの画面の指摘かを決められないので、その検査の不適合は要確認に下げています。pages の urlChanges を見てください。`,
        `On ${changedPages.length} page(s) the page URL changed during a check. Since it cannot be told which screen a finding belongs to, failures from those checks were lowered to review items. See urlChanges in pages.`,
      ),
    );
  }

  const all = [...snapshots.flatMap((_, i) => resultsOf(i)), crossPage];
  // サイト全体への判断は、検査したページのどれかの材料に、根拠の ID があればよい。検査できなかったページは開き直さない。
  const judgments = await resolveJudgments(
    audited.map((snapshot) => snapshot.url),
    options.judgments,
    { ...(options.waitForSelector !== undefined ? { waitForSelector: options.waitForSelector } : {}), ...(options.waitMs !== undefined ? { waitMs: options.waitMs } : {}) },
  );
  const summary = summarizeCriteria(all, level, judgments, version, "pages");
  const { criteria, beyondTarget, counts } = summary;
  // 終えられなかった検査があるページがあれば、no_failure_found にしない。
  let { verdict, explanation } = holdVerdict(summary, incompleteOf.flatMap((each) => each ?? []));
  // 検査できなかったページがあるときは、すべての達成基準で不適合が見つからなかったとは言えない。
  if (failed.length > 0 && verdict === "no_failure_found") {
    verdict = "undetermined";
    explanation = tr(
      `検査した ${audited.length} ページでは、自動検査と渡された判断を合わせて、不適合が見つかりませんでした。ただし ${failed.length} ページは検査できなかったので、判定は決まっていません。notes を見て、そのページを検査し直してください。`,
      `In the ${audited.length} audited page(s), the automated checks and the supplied judgments found no failures. But ${failed.length} page(s) could not be audited, so the verdict is undetermined. See notes and audit those pages again.`,
    );
  }

  return {
    coreVersion: CORE_VERSION,
    target:
      failed.length > 0
        ? tr(`WCAG ${version} レベル ${level} (${snapshots.length} ページ中 ${audited.length} ページを検査)`, `WCAG ${version} Level ${level} (${audited.length} of ${snapshots.length} pages audited)`)
        : tr(`WCAG ${version} レベル ${level} (${snapshots.length} ページ)`, `WCAG ${version} Level ${level} (${snapshots.length} pages)`),
    pages: snapshots.map((snapshot, i) => {
      const page = perPage[i];
      if (page && !Array.isArray(page)) return { url: snapshot.url, title: snapshot.title, audited: false, error: page.error, ...(page.outOfTime ? { outOfTime: true } : {}), summary: { fail: 0, review: 0 }, findings: [] };
      const incomplete = incompleteOf[i];
      const results = resultsOf(i);
      const findings = results.flatMap((r) => r.findings);
      const urlChanges = results.flatMap((result) => (result.urlChanged ? [{ check: result.check, ...result.urlChanged }] : []));
      return { url: snapshot.url, title: snapshot.title, audited: true, ...(incomplete ? { incomplete } : {}), summary: countInVersion(findings, version), findings, ...(urlChanges.length > 0 ? { urlChanges } : {}) };
    }),
    conformance: { verdict, explanation, counts },
    summary: countInVersion(all.flatMap((r) => r.findings), version),
    criteria,
    beyondTarget,
    crossPage,
    crawl,
    ...(notes.length > 0 ? { notes } : {}),
  };
}

/** 見つけたのに検査しなかったページと、送信しなかったフォームをまとめる。 */
function reportCrawl(input: { snapshots: PageSnapshot[]; requested: string[]; dropped: string[]; refused?: UnvisitedLink[]; maxPages: number; followsLinks: boolean }): CrawlReport {
  const refused = input.refused ?? [];
  const known = new Set([...input.requested, ...input.snapshots.map((s) => s.url), ...input.dropped, ...refused.map((each) => each.url)]);
  const unvisited: UnvisitedLink[] = [...refused, ...input.dropped.map((url): UnvisitedLink => ({ url, reason: "max_pages" }))];
  // urls で対象を決めたときと、ログイン状態のときは、リンクをたどらないと決めている。残りのリンクは挙げない。
  if (input.followsLinks) {
    for (const url of unique(input.snapshots.slice(1).flatMap((s) => s.internalLinks))) {
      if (known.has(url)) continue;
      known.add(url);
      unvisited.push({ url, reason: "not_on_start_page" });
    }
  }
  return {
    maxPages: input.maxPages,
    stoppedAtMaxPages: input.dropped.length > 0,
    unvisitedCount: unvisited.length,
    unvisited: unvisited.slice(0, MAX_UNVISITED),
    formsNotSubmitted: input.snapshots.reduce((sum, s) => sum + s.formCount, 0),
  };
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

function queryOf(href: string): URLSearchParams {
  try {
    return new URL(href).searchParams;
  } catch {
    return new URLSearchParams();
  }
}

/** 属性セレクターの引用符の中に入れられる形にする。 */
function quoted(value: string): string {
  return value.replace(/[\\"]/g, "\\$&").replace(/\n/g, "\\a ");
}

/**
 * URL に値が付いている検索の欄を、name ごとにまとめる。
 * 同じ name の欄が複数あるときは、見えている欄のどれかに値があれば、入っているとみなす。
 * 見えている欄が 1 つもないときは、隠れた欄で見る。
 */
function searchedTerms(href: string, fields: SearchField[]): { name: string; term: string; filled: boolean }[] {
  const query = queryOf(href);
  return unique(fields.map((field) => field.name)).flatMap((name) => {
    const term = name ? (query.get(name) ?? "").trim() : "";
    if (!term) return [];
    const same = fields.filter((field) => field.name === name);
    const visible = same.filter((field) => field.visible);
    const shown = visible.length > 0 ? visible : same;
    return [{ name, term, filled: shown.some((field) => field.value.trim() !== "") }];
  });
}

/** フラグメントと末尾のスラッシュの違いを無視して、同じページを同じ文字列にそろえる。 */
function normalize(href: string): string {
  const url = new URL(href);
  url.hash = "";
  if (url.pathname.length > 1 && url.pathname.endsWith("/")) url.pathname = url.pathname.slice(0, -1);
  return url.href;
}

/**
 * 末尾のスラッシュの違いだけを無視し、フラグメントは残す。ナビゲーションの項目の比べ方 (3.2.3) に使う。
 * 「Contact」が index.html#contact を指すナビゲーションで、フラグメントを消すと「Home」と同じ行き先になり、項目の並びを取り違えるためである。
 */
function normalizeKeepingFragment(href: string): string {
  const url = new URL(href);
  const hash = url.hash;
  return `${normalize(href)}${hash}`;
}

/** フラグメントを除く。フラグメントを残した行き先を、ほかの記録と比べるときに使う。 */
function withoutFragment(href: string): string {
  const at = href.indexOf("#");
  return at < 0 ? href : href.slice(0, at);
}

export async function takeSnapshot(options: { url: string; waitForSelector?: string | undefined; waitMs?: number | undefined }): Promise<PageSnapshot> {
  return withPage(
    {
      url: options.url,
      viewport: { width: 1280, height: 720 },
      ...(options.waitForSelector ? { waitForSelector: options.waitForSelector } : {}),
      ...(options.waitMs ? { waitMs: options.waitMs } : {}),
    },
    async (page) => {
      let raw = await page.evaluate(collectSnapshot);
      // 検索した語を、読み込みのあとにスクリプトで欄へ入れるページがある。空のときだけ、少し待って読み直す。
      for (let i = 0; i < SEARCH_SETTLE_TRIES && searchedTerms(page.url(), raw.searchFields).some((each) => !each.filled); i++) {
        await page.waitForTimeout(SEARCH_SETTLE_MS);
        raw = { ...raw, searchFields: (await page.evaluate(collectSnapshot)).searchFields };
      }
      const navigation = await page
        .evaluate(() => {
          const entry = performance.getEntriesByType("navigation")[0] as (PerformanceNavigationTiming & { responseStatus?: number }) | undefined;
          return { status: entry?.responseStatus ?? 0, url: entry?.name ?? "" };
        })
        .catch(() => ({ status: 0, url: "" }));
      const status = navigation.status;
      // 着いた先は、読み込んだ文書の URL にする。history.replaceState などでスクリプトが変えた URL は、転送ではない。
      // スクリプトで別の文書へ移ったときは、移った先の文書の URL になる。
      const landedAt = navigation.url || page.url();
      const fix = (links: LinkInfo[], keepFragment = false): LinkInfo[] => links.map((l) => ({ ...l, href: keepFragment ? normalizeKeepingFragment(l.href) : normalize(l.href) }));
      const helpLinks = unique(raw.helpLinks.map(normalize));
      const { internalLinkNames, ...rest } = raw;
      const actionLinks = unique(internalLinkNames.filter((link) => RISKY_LINK_NAME.test(link.name)).map((link) => normalize(link.href)));
      const snapshot = {
        ...rest,
        ...(actionLinks.length > 0 ? { actionLinks } : {}),
        url: normalize(page.url()),
        landedAt,
        ...(status > 0 ? { status } : {}),
        // ナビゲーションのリンクは、3.2.3 で項目を見分けるために、フラグメントを残す。巡回に使う internalLinks は、フラグメントを除く。
        navs: raw.navs.map((nav) => ({ ...nav, links: fix(nav.links, true) })),
        repeatedLinks: fix(raw.repeatedLinks),
        internalLinks: unique(raw.internalLinks.map(normalize)),
        helpLinks,
      };
      // ページをまたぐ検査は、リンクの行き先とページの URL を並べて見せる。出口で値を残す。
      publishUrls(snapshot);
      return snapshot;
    },
  );
}

/** ブラウザ側で実行する。外側の変数は参照できない。 */
function collectSnapshot(): Omit<PageSnapshot, "url" | "actionLinks"> & { internalLinkNames: LinkInfo[] } {
  const kikori = window.__kikori;
  const SKIP_EXTENSIONS = /\.(pdf|zip|png|jpe?g|gif|svg|webp|mp4|mp3|csv|xlsx?|docx?|pptx?)$/i;

  // ログアウトや削除のような操作のリンクを、名前で見分ける。画面に描かれる文字を先に使う。
  const nameOf = (a: Element): string => kikori.callName(a);
  /** 要素の外側に、selector に合う要素があるか */
  const inside = (el: Element, selector: string): boolean => {
    const parent = kikori.flatParent(el);
    return parent !== null && kikori.flatClosest(parent, selector) !== null;
  };
  const anchors = kikori.queryAll<HTMLAnchorElement>("a[href]");
  const linksIn = (root: Element): LinkInfo[] =>
    anchors.filter((a) => kikori.flatContains(root, a) && /^(https?|file):$/.test(a.protocol) && kikori.isVisible(a)).map((a) => ({ name: nameOf(a), href: a.href }));

  const navElements = kikori.queryAll("nav, [role='navigation']");
  // 名前は、名前の計算 (accname 1.2) の順に、aria-labelledby の参照先すべてを先に使い、なければ aria-label を使う。
  const PAGINATION_NAME = /pagination|paging|pager|ページ送り|ページネーション|ページ番号/i;
  const navs = navElements.map((nav, index) => {
    const label = kikori.ariaName(nav);
    const pagination = PAGINATION_NAME.test(`${label} ${nav.id} ${typeof nav.className === "string" ? nav.className : ""}`) || kikori.flatQuery(nav, "a[rel~='prev' i], a[rel~='next' i]").length > 0;
    return { key: label || `nav ${index + 1}`, named: label !== "", pagination, selector: kikori.selector(nav), links: linksIn(nav) };
  });

  // header と footer は、main と区分 (article、aside、nav、section と、その役割を持つ要素) の外のものだけが、ページのバナーとフッターになる (HTML-AAM)。
  // 記事ごとの header や footer のリンクは、ページごとに違うので、繰り返し現れるリンクに数えない。
  const SECTIONED = "article, aside, main, nav, section, [role='article'], [role='complementary'], [role='main'], [role='navigation'], [role='region']";
  const BANNER = "header:not([role]), [role='banner']";
  const CONTENTINFO = "footer:not([role]), [role='contentinfo']";
  const ARTICLE = "article, aside, [role='article'], [role='complementary']";
  // ページの全体を main や section で包む作りでは、その中の header と footer が、ページのバナーとフッターの役目をする。
  // 区分の外にバナーかフッターがなければ、ページの見える文章の初めか終わりを含む header と footer を、それとみなす。記事や補足の中のものは、包まれていてもみなさない。
  const plain = (node: Text): Element | null => {
    const owner = kikori.textOwner(node);
    if (node.data.trim() === "" || !owner || kikori.flatClosest(owner, "script, style, noscript, template") || !kikori.isVisible(owner)) return null;
    // 本文へ移るリンクと、画面に固定した部品 (同意の確認、チャット) は、ページの初めと終わりを決めるのに使わない。
    if (kikori.flatClosest(owner, "a[href^='#']")) return null;
    // 固定したものでも、header と footer なら使う。画面の上に固定したヘッダーは、ページのバナーである。
    if (kikori.flatClosest(owner, `${BANNER}, ${CONTENTINFO}`)) return owner;
    for (let cur: Element | null = owner; cur; cur = kikori.flatParent(cur)) if (getComputedStyle(cur).position === "fixed") return null;
    return owner;
  };
  const outside = (el: Element): boolean => el.hasAttribute("role") || !inside(el, SECTIONED);
  const wrapped = (texts: Text[], selector: string): Element | null => {
    if (kikori.queryAll(selector).some((el) => outside(el) && kikori.isVisible(el))) return null;
    for (const node of texts) {
      const owner = plain(node);
      if (!owner) continue;
      const region = kikori.flatClosest(owner, selector);
      return region && !kikori.flatClosest(region, ARTICLE) ? region : null;
    }
    return null;
  };
  const texts = kikori.textNodes(document.body ?? document.documentElement);
  const outer = [wrapped(texts, BANNER), wrapped(texts.slice().reverse(), CONTENTINFO)];
  const pageRegion = (el: Element): boolean => outside(el) || outer.includes(el);
  /** a を含む、ページのバナーかフッター。なければ null。 */
  const pageRegionOf = (a: Element, selector: string): Element | null => {
    for (let cur = kikori.flatClosest(a, selector); cur; ) {
      if (pageRegion(cur)) return cur;
      const parent = kikori.flatParent(cur);
      cur = parent && kikori.flatClosest(parent, selector);
    }
    return null;
  };
  // ヘッダーの中のナビゲーションのように、領域が入れ子になっていても、同じリンクは 1 回だけ数える。文書の順に並べる。
  const regionLinks = new Set(
    kikori
      .queryAll(`nav, [role='navigation'], ${BANNER}, ${CONTENTINFO}`)
      .filter((region) => region.matches("nav, [role='navigation']") || pageRegion(region))
      .flatMap((region) => anchors.filter((a) => kikori.flatContains(region, a))),
  );
  // 領域は、名前のあるナビゲーションを先に見る。ヘッダーの中のパンくずのように、ヘッダーの中でも別の部品として扱うためである。
  const navKey = new Map(navElements.map((nav, index) => [nav, navs[index]!] as const));
  // ナビゲーションのリンクは、区分の中の header か footer にあっても、その header か footer のものとする。上の推測は、ページの初めと終わりの文章で変わる。
  // 推測で領域の名前を決めると、同じヘッダーのリンクが、ページによって「header」と「nav」に分かれ、動いたように見える (3.2.6)。記事や補足の中のものは除く。
  const within = (a: Element, selector: string): boolean => {
    const box = kikori.flatClosest(a, selector);
    return pageRegionOf(a, selector) !== null || (box !== null && !kikori.flatClosest(box, ARTICLE));
  };
  const regionOf = (a: Element): string => {
    const nav = kikori.flatClosest(a, "nav, [role='navigation']");
    const info = nav ? navKey.get(nav) : undefined;
    if (info?.named) return `nav:${info.key}`;
    if (within(a, BANNER)) return "header";
    if (within(a, CONTENTINFO)) return "footer";
    return "nav";
  };
  // 電話とメールのリンクも、繰り返し現れるリンクに含める。人への連絡先として、3.2.6 のヘルプにあたるためである。
  const repeatedLinks = anchors
    .filter((a) => regionLinks.has(a) && /^(https?|file|tel|mailto):$/.test(a.protocol) && kikori.isVisible(a))
    .map((a) => {
      const region = regionOf(a);
      const nav = region === "nav" ? kikori.flatClosest(a, "nav, [role='navigation']") : null;
      return { name: nameOf(a), href: a.href, region, ...(nav ? { navIndex: navElements.indexOf(nav as HTMLElement) } : {}) };
    });

  // file: の URL はオリジンを比べられないので、同じディレクトリ以下を同じサイトとみなす。
  const base = location.href.slice(0, location.href.lastIndexOf("/") + 1);
  const sameSite = (a: HTMLAnchorElement): boolean => (location.protocol === "file:" ? a.href.startsWith(base) : a.origin === location.origin);
  const internalAnchors = anchors.filter(
    (a) => /^(https?|file):$/.test(a.protocol) && sameSite(a) && !SKIP_EXTENSIONS.test(a.pathname) && !a.hasAttribute("download"),
  );
  const internalLinks = internalAnchors.map((a) => a.href);
  // 名前は、ログアウトや削除のような操作のリンクを開かないために使う (RISKY_LINK_NAME はブラウザ側に渡せないので、外で当てる)。
  // 見えないリンクも含める。aria-label と title も名前の手がかりにする。
  const internalLinkNames = internalAnchors.map((a) => ({ href: a.href, name: [nameOf(a), a.getAttribute("title") ?? ""].join(" ").trim() }));

  // 検索の欄は、type、ロール、検索のランドマークで見分ける。name の文字列では決めない。
  const isSearchField = (el: Element): boolean =>
    (el as HTMLInputElement).type === "search" || el.getAttribute("role") === "searchbox" || kikori.flatClosest(el, "[role='search'], search") !== null;
  // 入力欄。チェックボックスとラジオボタンも、同じ選択をもう一度させることがあるので、name で比べる (3.3.7)。
  const inputs = kikori.queryAll<HTMLInputElement>("input, select, textarea").filter((el) => !["hidden", "submit", "button", "reset", "image"].includes(el.type));
  const fields = inputs.filter((el) => !["file", "password"].includes(el.type));

  // autocomplete が on か off のときは、値が情報の種類を示さないので、name で見分ける。
  const keyOf = (el: HTMLInputElement): string => {
    const auto = (el.getAttribute("autocomplete") ?? "").trim();
    return auto && !/^(on|off)$/i.test(auto) ? auto : el.name;
  };

  // ヘルプや問い合わせへの案内を示す語 (Understanding 3.2.6 の、人への連絡先、連絡の手段、自分で解決する手段)。
  // 英語は語として見る。helpers、helpful、supporters のように、語の一部に含まれるだけのものは数えない。
  // 語の区切りは英字以外とする。\b では、contact_us の「_」が語の一部になり、区切りにならないため。
  // 日本語は「お」のない「問合せ先」なども数える。ヘルパーやサポーターは、ヘルプやサポートとは別の語なので当たらない。
  // 語は、リンクの名前と、行き先の URL のパスの最後の部分とクエリで見る。ホスト名では見ない。support.example.com のようなホストでは、どのリンクも当たってしまうため。
  // 電話とメールのリンク (tel:、mailto:) は、Understanding 3.2.6 が挙げる人への連絡先 (電話番号、メールアドレス) なので、語によらずヘルプに数える。
  const HELP = /ヘルプ|問い?合わ?せ|サポート|よくある(ご)?質問|(^|[^a-z])(help(\s?desk|\s?cent(er|re))?|support|contact(\s?us)?|faqs?)(?![a-z])/i;
  const isHelp = (link: LinkInfo): boolean => {
    const url = new URL(link.href);
    if (url.protocol === "tel:" || url.protocol === "mailto:") return true;
    // パスは、最後の部分だけを見る。index.html のような既定の名前や、form.html のような入力ページの名前なら、その 1 つ前を見る。/support/downloads/drivers のように、
    // ヘルプの区画の下にあるだけのページ (ドライバーの一覧など) は、ヘルプへの案内ではない。
    const segments = url.pathname.split("/").filter(Boolean);
    let last = segments.at(-1) ?? "";
    if (/^(index|default|form|input|entry)(\.[a-z0-9]+)?$/i.test(last)) last = segments.at(-2) ?? "";
    let path = `${last} ${url.search}`;
    try {
      path = decodeURIComponent(path);
    } catch {
      // 復元できない % の並びは、そのまま見る。
    }
    return HELP.test(`${link.name} ${path}`);
  };
  const breadcrumb = navElements.some((nav) => /パンくず|breadcrumb/i.test(`${nav.getAttribute("aria-label") ?? ""} ${nav.className}`));
  return {
    title: document.title.trim(),
    navs,
    repeatedLinks,
    internalLinks,
    internalLinkNames,
    hasSearch: kikori.queryAll("[role='search'], search, input[type='search']").length > 0,
    hasSitemapLink: anchors.some((a) => /サイトマップ|sitemap/i.test(`${kikori.wordsOf(a)} ${a.getAttribute("href") ?? ""}`)),
    hasBreadcrumb: breadcrumb,
    hasCurrentMarker: document.querySelector("[aria-current='page']") !== null,
    helpLinks: repeatedLinks.filter(isHelp).map((link) => link.href),
    formFields: fields
      .filter((el) => !isSearchField(el))
      .map(keyOf)
      .filter((key) => key !== ""),
    inputCount: inputs.length,
    unkeyedFields: fields.filter((el) => !isSearchField(el) && keyOf(el) === "").length,
    searchFields: fields.filter(isSearchField).map((el) => ({ name: el.name, key: keyOf(el), value: el.value ?? "", visible: kikori.isVisible(el) })),
    // form.method は、method という name の部品があると、その部品を返す。属性から読む。
    formCount: Array.from(document.querySelectorAll("form")).filter((form) => (form.getAttribute("method") ?? "").trim().toLowerCase() !== "dialog").length,
  };
}

/** ページどうしを比べ、サイト全体にかかわる達成基準を調べる。 */
export function comparePages(pages: PageSnapshot[]): CheckResult {
  const findings: Finding[] = [];
  const checked: string[] = [];
  const inapplicable: string[] = [];
  const notes: string[] = [];
  const base: Omit<CheckResult, "summary" | "findings" | "checked"> = {
    check: "cross_page",
    url: pages[0]?.url ?? "",
    viewport: { width: 1280, height: 720 },
  };

  if (pages.length < 2) {
    notes.push(tr("検査できたページが 1 つだけだったため、ページどうしの比較は行っていません。", "Only one page could be audited, so pages were not compared with each other."));
    return { ...base, summary: summarize(findings), findings, checked, notes };
  }

  // 3.2.3: 同じナビゲーションの中で、共通する項目の並び順がページによって変わらないか。
  // 3.2.3 が求めるのは、繰り返し現れるナビゲーションの仕組みの並びが変わらないこと。ページ送りは、ページごとに
  // 並ぶ番号が変わるのが当然なので、比べない。
  // 名前のあるナビゲーションは、名前で組み合わせる。名前のないものは、ページの中での順番では別のナビゲーションと
  // 組み合わさることがあるので、共通するリンクの多いものどうしを組み合わせる。決めきれないときは、不適合にせず要確認にする。
  /** 名前ごとに、その名前のナビゲーションが最初に現れたページと、そのページでの並び */
  const firstSeen = new Map<string, { page: PageSnapshot; navs: NavInfo[] }>();
  const unnamedSeen: { page: PageSnapshot; nav: NavInfo }[] = [];
  let comparedNavs = 0;
  let skippedPagination = 0;
  const hrefsOf = (nav: NavInfo): string[] => unique(nav.links.map((l) => l.href));
  const sharedLinks = (a: NavInfo, b: NavInfo): number => hrefsOf(a).filter((href) => hrefsOf(b).includes(href)).length;
  /** 共通するリンクが、どちらのナビゲーションでも、この割合に満たなければ、同じ仕組みの繰り返しとは決めない。 */
  const SAME_MECHANISM_SHARE = 0.8;
  /** a のリンクのうち、b にもあるもの。key が同じものを、b にある数まで、a の順に取る。 */
  const matched = (a: LinkInfo[], b: LinkInfo[], key: (link: LinkInfo) => string): LinkInfo[] => {
    const left = new Map<string, number>();
    for (const link of b) left.set(key(link), (left.get(key(link)) ?? 0) + 1);
    return a.filter((link) => {
      const rest = left.get(key(link)) ?? 0;
      if (rest <= 0) return false;
      left.set(key(link), rest - 1);
      return true;
    });
  };
  const compareNav = (page: PageSnapshot, nav: NavInfo, reference: { page: PageSnapshot; nav: NavInfo }, certain: boolean): void => {
    comparedNavs++;
    const counts = (links: LinkInfo[]): Map<string, number> => {
      const count = new Map<string, number>();
      for (const link of links) count.set(link.href, (count.get(link.href) ?? 0) + 1);
      return count;
    };
    const countsHere = counts(nav.links);
    const countsThere = counts(reference.nav.links);
    // 並び順は、重複を除かずに比べる。まず、どちらのナビゲーションにも 1 回だけ現れる行き先の並びを比べる。ここで違えば、項目の並びが違う。
    const once = (link: LinkInfo): boolean => countsHere.get(link.href) === 1 && countsThere.get(link.href) === 1;
    const sameOrder = (a: LinkInfo[], b: LinkInfo[], key: (link: LinkInfo) => string): boolean => a.map(key).join("\n") === b.map(key).join("\n");
    let here = nav.links.filter(once);
    let there = reference.nav.links.filter(once);
    let repeated = false;
    if (here.length < 2 || sameOrder(here, there, (link) => link.href)) {
      // 同じ行き先へのリンクを繰り返すナビゲーションでは、繰り返す行き先を名前で見分けて、もう一度比べる。
      // 現在のページの項目をリンクにしないナビゲーションでは、親の項目と「概要」のように同じ行き先のリンクの片方だけが消えるためである。
      // ここで違っても、どの項目どうしを比べるべきかは決めきれないので、要確認にする。
      const key = (link: LinkInfo): string => (once(link) ? link.href : `${link.href}\n${link.name}`);
      here = matched(nav.links, reference.nav.links, key);
      there = matched(reference.nav.links, nav.links, key);
      if (here.length < 2 || sameOrder(here, there, key)) return;
      repeated = true;
    }
    const names = (links: LinkInfo[]): string[] => links.map((link) => link.name || link.href);
    const details = { page: page.url, order: names(here), comparedWith: reference.page.url, expectedOrder: names(there) };
    // 関連記事の一覧のように、ページごとに中身の変わるナビゲーションは、3.2.3 のいう、複数のページで繰り返す同じ仕組みとは限らない。
    // 共通するリンクが、どちらのナビゲーションでも 8 割に満たないときは、同じ仕組みとは決めず、要確認にする。
    const distinctHere = new Set(nav.links.map((link) => link.href));
    const distinctThere = new Set(reference.nav.links.map((link) => link.href));
    const shared = [...distinctHere].filter((href) => distinctThere.has(href)).length;
    const partial = shared < distinctHere.size * SAME_MECHANISM_SHARE || shared < distinctThere.size * SAME_MECHANISM_SHARE;
    if (certain && (repeated || partial)) {
      findings.push(
        repeated
          ? {
              sc: SC.consistentNavigation,
              severity: "review",
              selector: nav.selector,
              message: tr(
                `ナビゲーション「${nav.key}」の項目の並び順が、${reference.page.url} と違うように見えます。ただし、同じ行き先へのリンクがナビゲーションの中に何度も現れるため、どの項目どうしを比べるべきかを決めきれませんでした。同じ項目がどのページでも同じ順序で並んでいるか確認してください。`,
                `The items of navigation "${nav.key}" seem to be in a different order than on ${reference.page.url}. The navigation links to the same destination more than once, so kikori could not settle which items to compare. Check that the same items are in the same order on every page.`,
              ),
              details: { ...details, doubt: "repeated-link" },
            }
          : {
              sc: SC.consistentNavigation,
              severity: "review",
              selector: nav.selector,
              message: tr(
                `ナビゲーション「${nav.key}」の項目の並び順が、${reference.page.url} と違います。ただし、2 つのページで共通するリンクは一部だけです。関連記事の一覧のように、ページごとに中身が変わるナビゲーションかもしれません。どのページにも現れる同じナビゲーションなら、同じ項目を同じ順序で並べてください。`,
                `The items of navigation "${nav.key}" are in a different order than on ${reference.page.url}. Only some of the links are shared by the two pages, so this may be a list whose content depends on the page, such as related articles. If it is the same navigation repeated on every page, keep the same items in the same order.`,
              ),
              details: { ...details, doubt: "content-dependent-navigation" },
            },
      );
      return;
    }
    findings.push(
      certain
        ? failure({ basis: "compared", confirmed: { sameNavigation: certain } }, {
            sc: SC.consistentNavigation,
            selector: nav.selector,
            message: tr(`ナビゲーション「${nav.key}」の項目の並び順が、${reference.page.url} と違います。同じ項目はどのページでも同じ順序で並べてください。`, `The items of navigation "${nav.key}" are in a different order than on ${reference.page.url}. Keep the same items in the same order on every page.`),
            details,
          })
        : nav.named !== false
          ? {
              sc: SC.consistentNavigation,
              severity: "review",
              selector: nav.selector,
              message: tr(
                `ナビゲーション「${nav.key}」の項目の並び順が、${reference.page.url} にある同じ名前のナビゲーション (${reference.nav.selector}) と違います。同じ名前のナビゲーションがページに複数あり、位置と共通するリンクの数でも、どれどうしが同じものかを決めきれませんでした。同じナビゲーションなら、同じ項目を同じ順序で並べてください。`,
                `The items of navigation "${nav.key}" are in a different order than those of a navigation with the same name on ${reference.page.url} (${reference.nav.selector}). A page has more than one navigation with that name, and neither their positions nor the shared links settled which ones are the same. If they are the same navigation, keep the same items in the same order.`,
              ),
              details: { ...details, doubt: "unmatched-navigation" },
            }
          : {
              sc: SC.consistentNavigation,
              severity: "review",
              selector: nav.selector,
              message: tr(
                `名前のないナビゲーション (${nav.selector}) の項目の並び順が、${reference.page.url} にある名前のないナビゲーション (${reference.nav.selector}) と違います。名前がなく、共通するリンクの数でも、どのナビゲーションどうしが同じものかを決めきれませんでした。同じナビゲーションなら、同じ項目を同じ順序で並べてください。`,
                `The items of an unnamed navigation (${nav.selector}) are in a different order than those of an unnamed navigation on ${reference.page.url} (${reference.nav.selector}). With no names, the shared links did not settle which navigations are the same one. If they are the same navigation, keep the same items in the same order.`,
              ),
              details: { ...details, doubt: "unmatched-navigation" },
            },
    );
  };
  const looksLikePagination = (nav: NavInfo): boolean => {
    if (nav.pagination || /pagination|paging|pager|ページ送り|ページネーション|ページ番号/i.test(nav.key)) return true;
    const links = nav.links.filter((l) => l.name !== "");
    const numbered = links.filter((l) => /^\d+$/.test(l.name)).length;
    // ナビゲーションのリンクはフラグメントを残しているので、除いてから URL の形を見る。
    const paged = nav.links.filter((l) => /[?&](page|paged|pg)=\d+(&|$)|\/page\/\d+\/?$/i.test(withoutFragment(l.href))).length;
    return (numbered >= 2 && numbered * 2 >= links.length) || (paged >= 2 && paged * 2 >= nav.links.length);
  };
  for (const page of pages) {
    const unnamed: NavInfo[] = [];
    /** 名前ごとの、このページのナビゲーション。ページの中の順に並ぶ。 */
    const named = new Map<string, NavInfo[]>();
    for (const nav of page.navs) {
      if (nav.links.length === 0) continue;
      if (looksLikePagination(nav)) {
        skippedPagination++;
        continue;
      }
      // 名前の有無を持たないときは、名前で組み合わせる。
      if (nav.named === false) {
        unnamed.push(nav);
        continue;
      }
      named.set(nav.key, [...(named.get(nav.key) ?? []), nav]);
    }
    // 名前のあるナビゲーションは、ほかのページにある同じ名前のものとだけ比べる。同じページのヘッダーとフッターに
    // 同じ名前のナビゲーションがあっても、それらは別の仕組みなので、互いには比べない。
    // 同じ名前のものが複数あるときは、同じ数ずつあれば、名前の中での位置で組み合わせる。位置の相手より共通するリンクの
    // 多い相手がいるとき、または数が違うときは、共通するリンクの数で組み合わせ、決めきれなければ要確認にする。
    for (const [key, navs] of named) {
      const seen = firstSeen.get(key);
      if (!seen) {
        firstSeen.set(key, { page, navs });
        continue;
      }
      if (navs.length === seen.navs.length) {
        navs.forEach((nav, i) => {
          const partner = seen.navs[i]!;
          // 位置の相手より共通するリンクの多い相手が、どちらの側にもいないときだけ、確かな組とする。
          const beaten =
            seen.navs.some((other) => other !== partner && sharedLinks(nav, other) > sharedLinks(nav, partner)) ||
            navs.some((other) => other !== nav && sharedLinks(other, partner) > sharedLinks(nav, partner));
          compareNav(page, nav, { page: seen.page, nav: partner }, !beaten);
        });
        continue;
      }
      const candidates = navs
        .flatMap((nav) => seen.navs.map((other) => ({ nav, other, common: sharedLinks(nav, other) })))
        .filter((pair) => pair.common >= 2)
        .sort((a, b) => b.common - a.common);
      const usedHere = new Set<NavInfo>();
      const usedThere = new Set<NavInfo>();
      for (const pair of candidates) {
        if (usedHere.has(pair.nav) || usedThere.has(pair.other)) continue;
        // 確かさは、組を使う前の、すべての組で決める。どちらかの側に、同じかより多く共通する別の相手がいれば、確かな組とはしない。
        const rival = candidates.some((other) => other !== pair && other.common >= pair.common && (other.nav === pair.nav || other.other === pair.other));
        usedHere.add(pair.nav);
        usedThere.add(pair.other);
        compareNav(page, pair.nav, { page: seen.page, nav: pair.other }, !rival);
      }
    }
    // 共通するリンクの多い組から順に、1 対 1 で組み合わせる。同じ数なら、ページの中での順番が同じ組を先にする。
    // 確かさは、組を使う前の、すべての組で決める。どちらかの側に、同じかより多く共通する別の相手がいれば、決めきれないものとする。
    // 使った組から順に除いて決めると、最良の組に相手を取られた組が確かになり、ヘッダーとフッターを比べてしまう。
    const references = unnamedSeen.filter((each) => each.page !== page);
    const positionOf = (owner: PageSnapshot, nav: NavInfo): number => owner.navs.filter((each) => each.named === false).indexOf(nav);
    const pairs = unnamed
      .flatMap((nav) => references.map((reference) => ({ nav, reference, common: sharedLinks(nav, reference.nav), samePosition: positionOf(page, nav) === positionOf(reference.page, reference.nav) })))
      .filter((pair) => pair.common >= 2)
      .sort((a, b) => b.common - a.common || Number(b.samePosition) - Number(a.samePosition));
    const usedNavs = new Set<NavInfo>();
    const usedReferences = new Set<{ page: PageSnapshot; nav: NavInfo }>();
    for (const pair of pairs) {
      if (usedNavs.has(pair.nav) || usedReferences.has(pair.reference)) continue;
      const rival = pairs.some((other) => other !== pair && other.common >= pair.common && (other.nav === pair.nav || other.reference === pair.reference));
      usedNavs.add(pair.nav);
      usedReferences.add(pair.reference);
      compareNav(page, pair.nav, pair.reference, !rival);
    }
    for (const nav of unnamed) if (!usedNavs.has(nav)) unnamedSeen.push({ page, nav });
  }
  if (skippedPagination > 0) {
    notes.push(
      tr(
        "ページ送りに見えるナビゲーションは、ページごとに並ぶ番号が変わるので、3.2.3 の並び順の比較に含めていません。",
        "Navigation that looks like pagination changes its page numbers from page to page, so it was left out of the 3.2.3 order comparison.",
      ),
    );
  }
  if (comparedNavs > 0) checked.push("3.2.3");
  else notes.push(tr("複数のページに共通するナビゲーション (nav 要素) が見つからなかったため、3.2.3 は検査していません。", "No navigation (nav element) shared by several pages was found, so 3.2.3 was not checked."));

  // 3.2.4: 繰り返し現れるリンクのうち、同じ行き先なのに名前が違うものがないか。
  const namesByHref = new Map<string, Map<string, string>>();
  for (const page of pages) {
    for (const link of page.repeatedLinks) {
      // 電話とメールのリンクは、3.2.6 のために集めている。3.2.4 の比較は、これまでどおりページへのリンクだけで行う。
      if (!link.name || /^(tel|mailto):/i.test(link.href)) continue;
      const names = namesByHref.get(link.href) ?? new Map<string, string>();
      if (!names.has(link.name)) names.set(link.name, page.url);
      namesByHref.set(link.href, names);
    }
  }
  if (namesByHref.size > 0) checked.push("3.2.4");
  let inconsistent = 0;
  for (const [href, names] of namesByHref) {
    if (names.size < 2 || inconsistent++ >= MAX_REPORTED) continue;
    const list = [...names].map(([name, page]) => ({ name, page }));
    findings.push({
      sc: SC.consistentIdentification,
      severity: "review",
      selector: `a[href]`,
      message: tr(`同じ行き先 (${href}) へのリンクに、${list.map((n) => `「${n.name}」`).join("と")}という違う名前が付いています。同じ機能には同じ名前を使っているか確認してください。`, `Links to the same destination (${href}) have different names: ${list.map((n) => `"${n.name}"`).join(", ")}. Check that the same function is given the same name.`),
      details: { href, names: list },
    });
  }
  if (inconsistent > MAX_REPORTED) {
    notes.push(
      tr(
        `3.2.4: 同じ行き先に違う名前が付いたリンクは ${inconsistent} 件あり、最初の ${MAX_REPORTED} 件だけを報告しています。`,
        `3.2.4: There are ${inconsistent} destinations whose links have different names; only the first ${MAX_REPORTED} are reported.`,
      ),
    );
  }

  // 2.4.2: 違うページに同じタイトルが付いていないか。
  checked.push("2.4.2");
  for (const { title, urls } of sharedTitles(pages)) {
    findings.push(failOrReview({ basis: "read", confirmed: { pagesWithoutTitle: title === "" && urls } }, (untitled) => ({
      sc: SC.pageTitled,
      selector: "title",
      message:
        untitled
          ? tr(`${urls.length} ページにタイトルがありません。`, `${urls.length} pages have no title.`)
          : tr(`${urls.length} ページに同じタイトル「${title}」が付いています。ページごとの主題が分かるタイトルにしてください。`, `${urls.length} pages share the title "${title}". Give each page a title that describes its topic.`),
      details: { title, pages: urls },
    })));
  }

  // 2.4.5: ページにたどり着く手段が 2 つ以上あるか。
  checked.push("2.4.5");
  for (const page of pages) {
    const ways = [
      ...(page.navs.some((nav) => nav.links.length > 0) ? [tr("ナビゲーション", "navigation")] : []),
      ...(page.hasSearch ? [tr("サイト内検索", "site search")] : []),
      ...(page.hasSitemapLink ? [tr("サイトマップ", "a sitemap")] : []),
    ];
    if (ways.length >= 2) continue;
    findings.push({
      sc: SC.multipleWays,
      severity: "review",
      selector: "html",
      message: tr(`ほかのページを見つける手段が ${ways.length === 0 ? "見つかりませんでした" : `${ways[0]}だけです`}。検索、サイトマップ、目次などを加えて 2 つ以上にするか、手順の途中のページで例外にあたるかを確認してください。`, `${ways.length === 0 ? "No way to find other pages was found" : `The only way to find other pages is ${ways[0]}`}. Add search, a sitemap or a table of contents so there are at least two, or confirm that the page is a step in a process and therefore exempt.`),
      details: { page: page.url, ways },
    });
  }

  // 3.2.6: 問い合わせやヘルプへの案内が、ほかの繰り返し現れるリンクに対して、いつも同じ順に並ぶか。
  const withHelp = pages.filter((page) => page.helpLinks.length > 0);
  if (withHelp.length === 0) {
    // ヘルプは、文字だけの電話番号、チャットのボタン、問い合わせのフォームなど、リンクでないこともある。
    // リンクを見つけられないだけでは、ヘルプがないとは言えないので、該当なしにせず、調べていないものとする。
    notes.push(
      tr(
        "繰り返し現れる問い合わせやヘルプへのリンクが見つからなかったため、3.2.6 は検査していません。電話番号やメールアドレスの文字、チャット、問い合わせのフォームなどのヘルプが複数のページにあれば、同じ順に並んでいるか確認してください。",
        "No repeated help or contact link was found, so 3.2.6 was not checked. If help such as a phone number or email address in text, a chat, or a contact form appears on several pages, check that it is in the same order relative to the other content.",
      ),
    );
  } else {
    checked.push("3.2.6");
    const reference = withHelp[0]!;
    const counts = (page: PageSnapshot): Map<string, number> => {
      const count = new Map<string, number>();
      for (const link of page.repeatedLinks) count.set(link.href, (count.get(link.href) ?? 0) + 1);
      return count;
    };
    /** 共通するリンクのうち、keep を満たすものの並び。ヘルプへの案内のうち、並びが違うものを返す。 */
    const movedHelp = (page: PageSnapshot, keep: (href: string) => boolean): string[] => {
      const here = unique(page.repeatedLinks.map((l) => l.href)).filter(keep);
      const there = unique(reference.repeatedLinks.map((l) => l.href)).filter(keep);
      const common = here.filter((href) => there.includes(href));
      const commonThere = there.filter((href) => here.includes(href));
      return common.filter((href, i) => commonThere[i] !== href && (page.helpLinks.includes(href) || reference.helpLinks.includes(href)));
    };
    /**
     * リンクがある領域。記録が領域を持たないときは、そのリンクを含む名前のあるナビゲーションから決める。決まらなければ空。
     * 同じ行き先のリンクが、同じページで 1 回だけ現れるときにだけ使う。
     */
    const regionOf = (page: PageSnapshot, href: string): string => {
      const link = page.repeatedLinks.find((l) => l.href === href);
      if (link?.region !== undefined) return link.region;
      // ナビゲーションのリンクはフラグメントを残しているので、除いてから比べる。
      const nav = page.navs.find((n) => n.named && n.links.some((l) => withoutFragment(l.href) === href));
      return nav ? `nav:${nav.key}` : "";
    };
    /**
     * movedHelp が動いたとしたヘルプへの案内のうち、本当に動いたもの。
     * ほかのリンクが別の領域へ移る (ヘッダーのリンクが、別のページではパンくずに出るなど) と、ページ全体の並びでは、ヘルプへの案内まで動いたように見える。
     * そこで、ヘルプへの案内が、どちらのページでも同じ領域にあり、その領域の中で、両方のページの同じ領域にあるリンクに対して同じ順に並ぶなら、動いていないとする。
     * 領域が変わったもの (ヘッダーからフッターへ移ったなど) は、動いたものとする。
     */
    const reallyMoved = (page: PageSnapshot, candidates: string[], once: (href: string) => boolean): string[] =>
      candidates.filter((href) => {
        const region = regionOf(page, href);
        if (region !== regionOf(reference, href)) return true;
        const inRegion = (href: string): boolean => once(href) && regionOf(page, href) === region && regionOf(reference, href) === region;
        return movedHelp(page, inRegion).includes(href);
      });
    const countsThere = counts(reference);
    for (const page of withHelp.slice(1)) {
      // 同じ行き先のリンクが、ページのどこかに何度も現れることがある (ページだけの補助ナビゲーションなど)。
      // 最初に現れた位置で比べると、その繰り返しのせいで、ヘルプへの案内が動いたように見える。
      // そこで、どちらのページでも 1 回だけ現れるリンクの並びで比べる。ヘルプへの案内がそこで動いていれば、不適合にする。
      // ヘルプへの案内そのものが繰り返し現れて、どれとどれを比べるかが決まらないときは、要確認にする。
      const countsHere = counts(page);
      const once = (href: string): boolean => (countsHere.get(href) ?? 0) <= 1 && (countsThere.get(href) ?? 0) <= 1;
      const moved = reallyMoved(page, movedHelp(page, once), once);
      // 名前のないナビゲーションが 1 ページに 2 つ以上あると (パンくずと、footer 要素を使わないフッターなど)、どれとどれを比べるかが決まらない。
      const severalNavs = (each: PageSnapshot): boolean => new Set(each.repeatedLinks.flatMap((l) => (l.region === "nav" && l.navIndex !== undefined ? [l.navIndex] : []))).size > 1;
      const mixedNavs = moved.length > 0 && (severalNavs(page) || severalNavs(reference)) && moved.every((href) => regionOf(page, href) === "nav" && regionOf(reference, href) === "nav");
      if (mixedNavs) {
        findings.push({
          sc: SC.consistentHelp,
          severity: "review",
          selector: "a[href]",
          message: tr(
            `問い合わせやヘルプへの案内の順が、${reference.url} と違うように見えます。ただし、名前のないナビゲーションが 1 ページに 2 つ以上あり、どれとどれを比べるべきかを決めきれませんでした。同じナビゲーションの中の案内が、どのページでも同じ順に並んでいるか確認してください。`,
            `Help or contact links seem to be in a different order than on ${reference.url}. A page has more than one navigation region without a name, though, and kikori could not settle which of them to compare. Check that the links in the same navigation are in the same order on every page.`,
          ),
          details: { page: page.url, comparedWith: reference.url, moved, doubt: "unnamed-navs" },
        });
        continue;
      }
      if (moved.length > 0) {
        findings.push(failure({ basis: "compared", confirmed: { moved, navsSettled: !mixedNavs } }, {
          sc: SC.consistentHelp,
          selector: "a[href]",
          message: tr(
            `問い合わせやヘルプへの案内の位置が、${reference.url} と違います。ほかの項目に対して、どのページでも同じ順に並べてください。`,
            `Help or contact links are in a different position than on ${reference.url}. Keep them in the same order relative to the other items on every page.`,
          ),
          details: { page: page.url, comparedWith: reference.url, moved },
        }));
        continue;
      }
      const unsure = movedHelp(page, () => true).filter((href) => !once(href));
      if (unsure.length === 0) continue;
      findings.push({
        sc: SC.consistentHelp,
        severity: "review",
        selector: "a[href]",
        message: tr(
          `問い合わせやヘルプへの案内が、このページか ${reference.url} で何度も現れます。最初に現れた位置で比べると、ほかの項目に対する順が違いますが、どの案内どうしを比べるべきかを決めきれませんでした。ヘッダーやフッターなど同じ場所にある案内が、どのページでも同じ順に並んでいるか確認してください。`,
          `Help or contact links appear more than once on this page or on ${reference.url}. Compared by their first appearance, their order relative to the other items differs, but kikori could not settle which of them to compare. Check that the links in the same place, such as the header or the footer, are in the same order on every page.`,
        ),
        details: { page: page.url, comparedWith: reference.url, moved: unsure, doubt: "repeated-help-link" },
      });
    }
  }

  // 3.3.7: 同じ情報を、複数のページでもう一度入力させていないか。
  // 対象は「同じ手続きの中で」もう一度入力させる情報に限られる (WCAG 2.2 達成基準 3.3.7)。
  // https://www.w3.org/TR/WCAG22/#redundant-entry
  // 検索の欄がどのページにもあるだけでは、それらのページは 1 つの手続きの手順にならない。そこで、検索の欄どうしの繰り返しは候補から外す。
  // 検索の欄と同じ手がかりを持つふつうの入力欄がほかのページにあるときは、候補に残す。検索、選択、申し込みと進む手続きで、検索した条件をもう一度入力させることがあるためである。
  // 一方、Understanding 3.3.7 は、達成している例に、検索結果のページが検索した語を検索の欄に入れておくことを挙げている。
  // https://www.w3.org/WAI/WCAG22/Understanding/redundant-entry.html
  // このため、検索結果のページでは、検索の欄が空のときだけ確認を求める。語がページのどこかに出ていれば選べるので、不適合とは決めない。
  const pagesByField = new Map<string, string[]>();
  for (const page of pages) {
    for (const key of unique(page.formFields)) pagesByField.set(key, [...(pagesByField.get(key) ?? []), page.url]);
  }
  for (const page of pages) {
    for (const key of unique(page.searchFields.map((field) => field.key))) {
      const urls = pagesByField.get(key);
      if (urls && !urls.includes(page.url)) urls.push(page.url);
    }
  }
  const searched = pages.flatMap((page) => searchedTerms(page.landedAt ?? page.url, page.searchFields).map((each) => ({ page, ...each })));
  const hasFields = pages.some((page) => page.formFields.length > 0);
  const hasSearch = pages.some((page) => page.searchFields.length > 0);
  // 手がかりのない欄やパスワードの欄だけのページも、入力欄はある。該当しないとは言わない。
  const hasInputs = hasFields || hasSearch || pages.some((page) => (page.inputCount ?? 0) > 0);
  const unkeyed = pages.reduce((sum, page) => sum + (page.unkeyedFields ?? 0), 0);
  if (!hasInputs) {
    inapplicable.push("3.3.7");
  } else {
    // 手がかりのない欄は、ほかのページの欄と同じ情報かを比べられない。残るときは、確かめたことにしない。
    if ((hasFields || searched.length > 0) && unkeyed === 0) checked.push("3.3.7");
    if (unkeyed > 0) {
      notes.push(
        tr(
          `3.3.7: 調べたページに、name も autocomplete もない入力欄が合わせて ${unkeyed} 個あります。これらは、ほかのページの欄と同じ情報を求めているかを比べていません。そのため、3.3.7 は確かめたことにしていません。`,
          `3.3.7: The audited pages have ${unkeyed} fields in all with neither a name nor an autocomplete value. Whether they ask for the same information as fields on other pages was not compared, so 3.3.7 is not counted as checked.`,
        ),
      );
    }
    if (hasSearch && searched.length === 0) {
      notes.push(
        tr(
          "検索の欄どうしは、複数のページにあっても 3.3.7 の指摘にしていません。検索結果のページは検査していないので、検索した語が検索の欄に残るかどうかは調べていません。",
          "Search fields that repeat on several pages are not reported under 3.3.7. No search results page was audited, so whether the search term stays in the search field was not checked.",
        ),
      );
    }
    let repeated = 0;
    for (const [field, urls] of pagesByField) {
      if (urls.length < 2 || repeated++ >= MAX_REPORTED) continue;
      findings.push({
        sc: SC.redundantEntry,
        severity: "review",
        selector: `[name="${quoted(field)}"], [autocomplete="${quoted(field)}"]`,
        message: tr(
          `入力欄「${field}」が ${urls.length} ページにあります。同じ手続きの中のページであれば、先に入力した内容が自動で入るか、選べるようになっているか確認してください。`,
          `The field "${field}" appears on ${urls.length} pages. If they belong to the same process, check that what was entered earlier is filled in automatically or can be selected.`,
        ),
        details: { field, pages: urls },
      });
    }
    for (const { page, name, term, filled } of searched) {
      if (filled || repeated++ >= MAX_REPORTED) continue;
      findings.push({
        sc: SC.redundantEntry,
        severity: "review",
        selector: `[name="${quoted(name)}"]`,
        message: tr(
          `検索結果のページで、検索の欄「${name}」は、読み込みから 2 秒たっても空でした。URL にある検索した語「${term}」は入っていません。このままなら、検索をやり直すときに同じ語を入れ直すことになります。あとから語が入るか、語がページのどこかに出ていて選べるか、入れ直しが欠かせない場合にあたるかを確認してください。`,
          `On this search results page the search field "${name}" was still empty two seconds after the page loaded. The search term "${term}" from the URL is not filled in, so refining the search would mean entering it again. Check whether the term is filled in later, whether it is shown on the page and can be selected, or whether entering it again is essential.`,
        ),
        details: { page: page.url, field: name, term },
      });
    }
    if (repeated > MAX_REPORTED) {
      notes.push(
        tr(
          `3.3.7: 複数のページにある入力欄と、検索した語が入っていない検索の欄は合わせて ${repeated} 件あり、最初の ${MAX_REPORTED} 件だけを報告しています。`,
          `3.3.7: There are ${repeated} fields that appear on several pages or search fields left without the search term; only the first ${MAX_REPORTED} are reported.`,
        ),
      );
    }
  }

  // 2.4.8 (AAA): サイトの中での現在位置が分かるか。
  checked.push("2.4.8");
  for (const page of pages) {
    if (page.hasBreadcrumb || page.hasCurrentMarker) continue;
    findings.push({
      sc: SC.location,
      severity: "review",
      selector: "html",
      message: tr("パンくずリストも aria-current=\"page\" の指定も見つかりませんでした。サイトの中での現在位置が分かる手がかりがあるか確認してください。", "Neither a breadcrumb trail nor aria-current=\"page\" was found. Check that there is a cue for the current location within the site."),
      details: { page: page.url },
    });
  }

  return { ...base, summary: summarize(findings), findings, checked, inapplicable, data: { pages: pages.map((p) => p.url) }, ...(notes.length > 0 ? { notes } : {}) };
}
