import { tr } from "../i18n.js";
import { publishUrls } from "./redact.js";
import { assertAllowedUrl, CheckTimeoutError, ErrorPageError, DEFAULT_DEADLINE_MS, deadlineLength, lengthOf, outOfTime, withDeadline, withPage } from "./page.js";
import { urlWords } from "./riskyLinks.js";
import { getWebSettings, isHostAllowed } from "./settings.js";

/**
 * 検査する URL の候補を集める。集めるだけで、検査はしない。
 *
 * どのページを検査するかは、人が決める。ここでは、決めるための一覧を作る。
 * - 候補にするのは、起点と同じオリジンで、起動時に許可したホストにある URL だけ。
 * - リンクをたどるために開くページの数と深さには、上限がある。
 * - ログイン状態を読み込んでいるときは、起点のページより先を開かない。
 * - ログアウトや削除を思わせる URL と、robots.txt が拒む URL は、たどるためには開かない。候補には、印を付けて残す。
 */

/** 候補の出どころ。links はページのリンク、sitemap は sitemap.xml、listed は利用者が渡した一覧 */
export type Source = "links" | "sitemap" | "listed";

export interface Candidate {
  /** 最初に見つかった形の URL。フラグメントは、画面の指定とみなせるものだけを残す */
  url: string;
  from: Source[];
  /** ログアウトや削除を思わせる。開くだけで状態が変わるかもしれない */
  caution?: true;
  /** robots.txt が拒んでいる */
  disallowed?: true;
}

export interface CandidateGroup {
  /** パスの形。数字や識別子の部分は {id} に、クエリの値は {…} に置き換える */
  pattern: string;
  count: number;
  /** この形の URL の例。audit_urls にそのまま渡せる */
  examples: string[];
  from: Source[];
  caution?: true;
  disallowed?: true;
}

export const MAX_CANDIDATES = 500;
/** これより多いときは、パスの形ごとにまとめて返す */
export const LIST_UP_TO = 30;
export const MAX_DEPTH = 3;
/** リンクを集めるために開くページの数の上限 */
export const MAX_CRAWLED = 30;
const MAX_SITEMAPS = 5;
const MAX_SITEMAP_BYTES = 1024 * 1024;
const MAX_ROBOTS_BYTES = 256 * 1024;
const FETCH_DEADLINE_MS = 3000;
const MAX_LOCS = 5000;
const MAX_URL_LENGTH = 2048;
const MAX_RULES = 500;
/** robots.txt から読む行の数の上限 */
export const MAX_ROBOTS_LINES = 5000;
const EXAMPLES = 3;

/** 広告や計測のためのクエリ。ページの内容を変えないので、同じページとみなす。 */
const TRACKING = /^(utm_[a-z0-9_]+|gclid|fbclid|msclkid|yclid|mc_cid|mc_eid|_ga)$/i;
const SKIP_EXTENSIONS = /\.(pdf|zip|png|jpe?g|gif|svg|webp|avif|ico|mp4|webm|mp3|wav|csv|xlsx?|docx?|pptx?|xml|json|txt|css|js)$/i;
/**
 * 開くだけで状態が変わりそうな URL や、リンクの名前の語。
 * 区切りのある「log out」「sign_out」「log-off」の形は、英字に続かない語として見る。blog と Outdoor、catalog と outlet、sign と offers のように、
 * 別の語にまたがる並びは当たらない。区切りのない logout などと、delete や cancel などの語は、ほかの語の一部でも当たる (userlogout、withdrawal、Cancellation)。
 * 日本語には語の区切りがないので、文字の並びで見る。
 */
const CAUTION = /(?<![a-z])(?:log|sign)[\s_-]?(?:out|off)(?![a-z])|logout|logoff|signout|signoff|delete|remove|destroy|unsubscribe|cancel|withdraw|ログアウト|ログオフ|サインアウト|削除|退会|解約/;

/**
 * URL のパスと問い合わせ、またはリンクの名前が、CAUTION に当たるか。パスと名前は、つながないで別々に見る。
 * URL の % の並びは戻す (日本語の語がパスに入っているとき)。戻せないときは、そのまま見る。
 * URL はキャメルケースの大文字の手前も語の切れ目にする (doLogout、deleteAccount)。
 */
function cautionFor(path: string, name: string): boolean {
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    // 壊れた % の並びは、戻さずに見る。
  }
  return [path, decoded].some((each) => CAUTION.test(urlWords(each).toLowerCase())) || CAUTION.test(name.toLowerCase());
}

/** SPA の画面を指すフラグメントか。#/ や #! で始まるものは、画面の指定とみなす。 */
const isRoute = (hash: string): boolean => hash.startsWith("#/") || hash.startsWith("#!");

/** 開くときに使う形にそろえる。画面の指定でないフラグメントを落とす。URL として読めなければ null。 */
export function cleanUrl(href: string): string | null {
  try {
    const url = new URL(href);
    if (!isRoute(url.hash)) url.hash = "";
    return url.href;
  } catch {
    return null;
  }
}

/** 候補として見せる形にそろえる。開くときの形から、計測用のクエリも落とす。 */
function tidyUrl(href: string): string | null {
  const cleaned = cleanUrl(href);
  if (!cleaned) return null;
  const url = new URL(cleaned);
  for (const name of [...new Set(url.searchParams.keys())]) if (TRACKING.test(name)) url.searchParams.delete(name);
  return url.href;
}

/**
 * 同じページを同じ文字列にそろえた、見分けるための鍵。
 * 末尾のスラッシュ、計測用のクエリ、クエリの並び順、画面の指定でないフラグメントの違いを無視する。
 */
export function urlKey(href: string): string {
  const url = new URL(href);
  if (!isRoute(url.hash)) url.hash = "";
  if (url.pathname.length > 1 && url.pathname.endsWith("/")) url.pathname = url.pathname.slice(0, -1);
  const kept = [...url.searchParams.entries()].filter(([name]) => !TRACKING.test(name));
  kept.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  url.search = "";
  for (const [name, value] of kept) url.searchParams.append(name, value);
  return url.href;
}

/** http から https に上がっただけで、ほかは同じ URL か。 */
export function onlySchemeUpgraded(requestedKey: string, finalKey: string): boolean {
  if (!requestedKey.startsWith("http://") || !finalKey.startsWith("https://")) return false;
  return `https://${requestedKey.slice("http://".length)}` === finalKey;
}

/** パスの形。数字だけの部分、UUID、長い 16 進の並びを {id} に、クエリの値を {…} に置き換える。 */
export function patternOf(href: string): string {
  const url = new URL(href);
  const ID = /^(\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,}|\d{4}-\d{2}-\d{2})$/i;
  const path = url.pathname
    .split("/")
    .map((part) => (ID.test(part) ? "{id}" : part))
    .join("/");
  const names = [...new Set([...url.searchParams.keys()].filter((name) => !TRACKING.test(name)))].sort();
  const query = names.length > 0 ? `?${names.map((name) => `${name}={…}`).join("&")}` : "";
  return `${path}${query}${isRoute(url.hash) ? url.hash : ""}`;
}

/** 候補を、パスの形ごとにまとめる。 */
export function groupCandidates(candidates: Candidate[]): CandidateGroup[] {
  const groups = new Map<string, CandidateGroup>();
  for (const candidate of candidates) {
    const pattern = patternOf(candidate.url);
    const group = groups.get(pattern) ?? { pattern, count: 0, examples: [], from: [] };
    group.count++;
    if (group.examples.length < EXAMPLES) group.examples.push(candidate.url);
    for (const source of candidate.from) if (!group.from.includes(source)) group.from.push(source);
    if (candidate.caution) group.caution = true;
    if (candidate.disallowed) group.disallowed = true;
    groups.set(pattern, group);
  }
  return [...groups.values()];
}

/** XML の定義済みの実体と、数値の文字参照 (&#38; や &#x26;) を戻す。文字として正しくない番号の参照は、そのまま残す。 */
const decodeEntities = (text: string): string =>
  text.replace(/&(?:(amp|lt|gt|quot|apos)|#(\d{1,7})|#x([0-9a-f]{1,6}));/gi, (whole, name: string | undefined, decimal: string | undefined, hex: string | undefined) => {
    if (name) return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[name] ?? whole;
    const code = decimal !== undefined ? Number(decimal) : Number.parseInt(hex!, 16);
    // サロゲートと、Unicode の範囲の外は、文字にならない。
    if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return whole;
    return String.fromCodePoint(code);
  });

/**
 * sitemap から、loc の中身を取り出す。XML の解釈器は使わない。実体を展開しないので、外部実体は働かない。
 * 文字を先頭から 1 回たどるだけで、取り出す数と長さに上限がある。
 * 名前空間の接頭辞が付いた要素 (<sm:loc>) と、閉じ括弧の前の空白 (<loc >) も読む。
 */
export function parseSitemap(text: string): { index: boolean; locs: string[]; truncated?: true } {
  const index = /<(?:[A-Za-z_][\w.-]*:)?sitemapindex[\s>/]/.test(text);
  const locs: string[] = [];
  const opening = /<((?:[A-Za-z_][\w.-]*:)?)loc\s*>/g;
  // 画像、動画、ニュースの拡張 (<image:loc> など) の loc は、ページの URL ではない。
  // それらの名前空間に結び付けた接頭辞の loc は読まない。ほかの接頭辞の loc は、これまでどおり読む。
  const extensionPrefixes = new Set<string>();
  for (const declared of text.slice(0, 8192).matchAll(/xmlns:([A-Za-z_][\w.-]*)\s*=\s*["']([^"']*)["']/g)) {
    if (/sitemap-(?:image|video|news)|xhtml/i.test(declared[2]!)) extensionPrefixes.add(`${declared[1]}:`);
  }
  // 宣言を読めなくても、よく使われる接頭辞は拡張とみなす。
  for (const known of ["image:", "video:", "news:", "xhtml:"]) extensionPrefixes.add(known);
  for (;;) {
    const open = opening.exec(text);
    if (!open) break;
    const start = open.index + open[0].length;
    const closing = new RegExp(`</${open[1]!.replace(/[.]/g, "\\.")}loc\\s*>`, "g");
    closing.lastIndex = start;
    const close = closing.exec(text);
    if (!close) break;
    opening.lastIndex = close.index + close[0].length;
    if (close.index - start > MAX_URL_LENGTH) continue;
    if (extensionPrefixes.has(open[1]!)) continue;
    // 上限を超えるページの loc があれば、打ち切った印を立てる。上限ちょうどで尽きたときや、読まない loc だけが残るときは立てない。
    if (locs.length >= MAX_LOCS) return { index, locs, truncated: true };
    let value = text.slice(start, close.index).trim();
    if (value.startsWith("<![CDATA[") && value.endsWith("]]>")) value = value.slice(9, -3).trim();
    else value = decodeEntities(value);
    if (value !== "") locs.push(value);
  }
  return { index, locs };
}

export interface Robots {
  sitemaps: string[];
  /** すべてのクローラーに向けた Disallow と Allow */
  rules: { allow: boolean; path: string }[];
  /** 行の数 (5000)、決まりの数 (500)、sitemap の数 (5) の上限を超えて、読まなかった部分がある */
  truncated?: true;
}

/** robots.txt から、Sitemap の行と、すべてのクローラーに向けた決まりを読む。 */
export function parseRobots(text: string): Robots {
  const sitemaps: string[] = [];
  const rules: Robots["rules"] = [];
  let applies = false;
  let lastWasAgent = false;
  let truncated = false;
  // 最後の行の末尾の改行は、行を増やさない。ちょうど上限の行数のファイルを、打ち切ったことにしない。
  const lines = text.replace(/\r?\n$/, "").split(/\r?\n/, MAX_ROBOTS_LINES + 1);
  if (lines.length > MAX_ROBOTS_LINES) {
    lines.length = MAX_ROBOTS_LINES;
    truncated = true;
  }
  for (const raw of lines) {
    const line = raw.split("#", 1)[0]!.trim();
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (field === "sitemap") {
      if (value.length <= MAX_URL_LENGTH && sitemaps.length < MAX_SITEMAPS) sitemaps.push(value);
      else if (value.length <= MAX_URL_LENGTH) truncated = true;
    } else if (field === "user-agent") {
      // 続けて並んだ User-agent は、同じ組に属する。
      applies = lastWasAgent ? applies || value === "*" : value === "*";
      lastWasAgent = true;
      continue;
    } else if ((field === "disallow" || field === "allow") && applies && value !== "" && value.length <= MAX_URL_LENGTH) {
      if (rules.length < MAX_RULES) rules.push({ allow: field === "allow", path: encodedPath(value) });
      else truncated = true;
    }
    lastWasAgent = false;
  }
  return { sitemaps, rules, ...(truncated ? { truncated: true as const } : {}) };
}

/**
 * 決まりのパスと URL のパスを、同じ形にそろえる。RFC 9309 (2.2.2) は、比べる前に、ASCII でない文字を UTF-8 の % の並びにすることを求める。
 * URL のパスは、ブラウザと同じく % の並びになっている。robots.txt には「/ログアウト」のように、そのまま書かれていることがある。
 * % の並びの 16 進の大文字と小文字も、大文字にそろえる。
 */
function encodedPath(path: string): string {
  return path
    .replace(/[^\u0000-\u007f]+/gu, (chars) => {
      try {
        return encodeURIComponent(chars);
      } catch {
        // 対になっていないサロゲートは、% の並びにできない。そのまま残す。
        return chars;
      }
    })
    .replace(/%[0-9a-f]{2}/gi, (escape) => escape.toUpperCase());
}

/** 決まりの書き方 (* と末尾の $) に、パスが当てはまるか。先頭から順に探すだけなので、長い入力でも遅くならない。 */
function matchesRule(rule: string, path: string): boolean {
  const anchored = rule.endsWith("$");
  const parts = (anchored ? rule.slice(0, -1) : rule).split("*");
  let at = 0;
  for (const [index, part] of parts.entries()) {
    if (index === 0) {
      if (!path.startsWith(part)) return false;
      at = part.length;
      continue;
    }
    const last = index === parts.length - 1;
    if (last && anchored) return path.length - part.length >= at && path.endsWith(part);
    const found = path.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return !anchored || at === path.length;
}

/** robots.txt が、この URL を拒んでいるか。いちばん長く当てはまる決まりに従う。 */
export function isDisallowed(robots: Robots, href: string): boolean {
  const url = new URL(href);
  const path = encodedPath(url.pathname + url.search);
  let best: { allow: boolean; path: string } | null = null;
  for (const rule of robots.rules) {
    if (!matchesRule(rule.path, path)) continue;
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule;
  }
  return best !== null && !best.allow;
}

const MAX_REDIRECTS = 3;

/**
 * 取ってきた結果。text は中身、elsewhere は、よそのオリジンへ転送されたので読まなかったときの宛先のホスト。
 * failed は取れなかった理由 (status は HTTP の状態、too-large は大きさの上限、timeout は時間の上限 3 秒、redirects は転送の回数、error はそのほか)。
 */
type Fetched = { text: string } | { elsewhere: string } | { failed: "too-large" | "timeout" | "redirects" | "error"; status?: undefined } | { failed: "status"; status: number };

/**
 * 大きさと時間に上限を付けて、文章を取ってくる。
 * 転送には、同じオリジンで、許可されたホストの中にあるあいだだけ付いていく。取れなければ、その理由を返す。
 */
async function fetchText(start: URL, maxBytes: number): Promise<Fetched> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_DEADLINE_MS);
  try {
    let url = start;
    let response: Response;
    for (let hops = 0; ; hops++) {
      response = await fetch(url, { redirect: "manual", signal: controller.signal, headers: { accept: "application/xml,text/xml,text/plain,*/*;q=0.1" } });
      if (response.status < 300 || response.status >= 400) break;
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => undefined);
      if (!location || hops >= MAX_REDIRECTS) return { failed: "redirects" };
      const next = new URL(location, url);
      if (next.origin !== start.origin || !isHostAllowed(next)) return { elsewhere: next.host };
      url = next;
    }
    if (!response.ok || !response.body) return { failed: "status", status: response.status };
    const declared = Number(response.headers.get("content-length") ?? "0");
    if (declared > maxBytes) return { failed: "too-large" };
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { failed: "too-large" };
      }
      chunks.push(value);
    }
    return { text: Buffer.concat(chunks).toString("utf8") };
  } catch {
    return { failed: controller.signal.aborted ? "timeout" : "error" };
  } finally {
    clearTimeout(timer);
  }
}

/** robots.txt を読めなかったか、すべては読まなかったこと。failed は読めなかった理由の文、elsewhere は転送先のホスト */
export type RobotsProblem = { failed: { ja: string; en: string } } | { elsewhere: string } | { truncated: true };

/**
 * 起点のオリジンの robots.txt を読む。audit_site がリンクをたどるときにも使う。file: の URL では読まない。
 * robots は読めた決まり。読めないとき、または決まりがないとき (4xx) は null。
 * problem は、読めなかったこと、ほかのホストへ転送されたこと、長いので一部だけを読んだこと。注記は、呼び出す側が書く。
 */
export async function readRobots(start: URL): Promise<{ robots: Robots | null; problem?: RobotsProblem }> {
  if (start.protocol !== "http:" && start.protocol !== "https:") return { robots: null };
  const fetched = await fetchText(new URL("/robots.txt", start), MAX_ROBOTS_BYTES);
  if ("text" in fetched) {
    const robots = parseRobots(fetched.text);
    return robots.truncated ? { robots, problem: { truncated: true } } : { robots };
  }
  if ("elsewhere" in fetched) return { robots: null, problem: { elsewhere: fetched.elsewhere } };
  // 4xx は robots.txt がないことを意味し、決まりはない (RFC 9309 の 2.3.1.3)。それ以外は、読めなかったことを伝える。
  // https://www.rfc-editor.org/rfc/rfc9309#section-2.3.1.3
  if (fetched.failed === "status" && fetched.status >= 400 && fetched.status < 500) return { robots: null };
  return { robots: null, problem: { failed: fetchFailure(fetched) } };
}

/** list_site_urls の注記。robots.txt を読めなかったか、すべては読まなかったことを伝える。 */
function robotsNote(problem: RobotsProblem): string {
  if ("truncated" in problem) {
    return tr(
      `robots.txt が長いので、先頭の ${MAX_ROBOTS_LINES} 行、すべてのクローラーに向けた決まり ${MAX_RULES} 件、sitemap ${MAX_SITEMAPS} つまでを読みました。残りの決まりは disallowed の印に反映していません。`,
      `robots.txt is long, so only its first ${MAX_ROBOTS_LINES} lines, ${MAX_RULES} rules for all crawlers and ${MAX_SITEMAPS} sitemaps were read. The rest of its rules are not reflected in the disallowed marks.`,
    );
  }
  if ("failed" in problem) {
    return tr(
      `robots.txt を読めませんでした (${problem.failed.ja})。disallowed の印は付いていません。拒まれている URL があるかもしれません。`,
      `robots.txt could not be read (${problem.failed.en}). No URL is marked disallowed, though some may be disallowed.`,
    );
  }
  return tr(
    `robots.txt は、ほかのホスト (${problem.elsewhere}) へ転送されたので読んでいません。disallowed の印は付いていません。`,
    `robots.txt redirected to another host (${problem.elsewhere}) and was not read. No URL is marked disallowed.`,
  );
}

export interface CollectOptions {
  url: string;
  sources?: ("links" | "sitemap")[];
  /** リンクをたどる深さ。1 は、起点のページにあるリンクまで。 */
  depth?: number;
  /** 利用者が渡した一覧。候補に加える。 */
  urls?: string[];
  waitForSelector?: string;
  waitMs?: number;
}

/** 渡された一覧のうち、候補に加えなかった URL と、その理由 */
export interface Rejected {
  url: string;
  /**
   * - too-long: 2048 文字を超える
   * - invalid: URL として読めない
   * - out-of-scope: 起点と別のオリジンか、起動時に許可していないホスト (file: では起点のフォルダーの外)
   * - file-type: ページではないファイル (画像、PDF、XML など) の拡張子
   * - limit: 候補の数が上限に達した
   */
  reason: "too-long" | "invalid" | "out-of-scope" | "file-type" | "limit";
}

export interface Collected {
  start: string;
  candidates: Candidate[];
  truncated: boolean;
  /** リンクを集めるために開けたページの数。開けなかったページは数えない */
  crawled: number;
  /** 渡された一覧 (urls) のうち、候補に加えなかったもの。なければ付かない */
  rejected?: Rejected[];
  notes: string[];
}

/** 取れなかった理由を、注記の文にする。 */
function fetchFailure(fetched: Extract<Fetched, { failed: string }>): { ja: string; en: string } {
  switch (fetched.failed) {
    case "status":
      return { ja: `HTTP ${fetched.status}`, en: `HTTP ${fetched.status}` };
    case "too-large":
      return { ja: "大きさの上限を超えた", en: "larger than the limit" };
    case "timeout":
      return { ja: `${FETCH_DEADLINE_MS / 1000} 秒で返らなかった`, en: `no answer within ${FETCH_DEADLINE_MS / 1000} seconds` };
    case "redirects":
      return { ja: "転送が多すぎるか、行き先がない", en: "too many redirects, or a redirect without a destination" };
    default:
      return { ja: "取得に失敗した", en: "the request failed" };
  }
}

/**
 * 起点から、検査する URL の候補を集める。
 * リンクを集めるために開くページの時間の上限 (DEFAULT_DEADLINE_MS) は、ページごとではなく、呼び出しの全体で 1 つにする。
 * 使い切ったら残りのページは開かず、そのことを notes に書く。
 */
export function collectSiteUrls(options: CollectOptions): Promise<Collected> {
  return withDeadline(DEFAULT_DEADLINE_MS, () => collectWithin(options));
}

async function collectWithin(options: CollectOptions): Promise<Collected> {
  const start = assertAllowedUrl(options.url);
  const sources = options.sources ?? ["links", "sitemap"];
  const depth = Math.max(0, Math.min(options.depth ?? 1, MAX_DEPTH));
  const notes: string[] = [];
  const found = new Map<string, Candidate>();
  let truncated = false;

  // file: の URL はオリジンを比べられないので、同じディレクトリ以下を同じサイトとみなす。
  const base = start.href.slice(0, start.href.lastIndexOf("/") + 1);
  const inScope = (url: URL): boolean => {
    if (start.protocol === "file:") return url.protocol === "file:" && url.href.startsWith(base);
    return url.origin === start.origin && isHostAllowed(url);
  };
  let robots: Robots = { sitemaps: [], rules: [] };
  /** 直前の add が候補に加えなかった理由。加えたか、すでにあったときは null */
  let refused: Rejected["reason"] | null = null;
  const add = (href: string, source: Source, name = ""): Candidate | null => {
    refused = null;
    if (href.length > MAX_URL_LENGTH) {
      refused = "too-long";
      return null;
    }
    const cleaned = tidyUrl(href.trim());
    if (!cleaned) {
      refused = "invalid";
      return null;
    }
    const url = new URL(cleaned);
    if (!inScope(url)) {
      refused = "out-of-scope";
      return null;
    }
    if (SKIP_EXTENSIONS.test(url.pathname)) {
      refused = "file-type";
      return null;
    }
    const key = urlKey(cleaned);
    const existing = found.get(key);
    if (existing) {
      if (!existing.from.includes(source)) existing.from.push(source);
      // 同じ URL が、別のリンクの名前 (「ログアウト」など) で出てきたときも、印を付ける。最初に見たリンクがアイコンだけのこともある。
      if (!existing.caution && cautionFor(`${url.pathname}${url.search}`, name)) existing.caution = true;
      return existing;
    }
    if (found.size >= MAX_CANDIDATES) {
      truncated = true;
      refused = "limit";
      return null;
    }
    const candidate: Candidate = { url: cleaned, from: [source] };
    if (cautionFor(`${url.pathname}${url.search}`, name)) candidate.caution = true;
    if (start.protocol !== "file:" && isDisallowed(robots, cleaned)) candidate.disallowed = true;
    found.set(key, candidate);
    return candidate;
  };

  const http = start.protocol !== "file:";
  if (http) {
    const read = await readRobots(start);
    if (read.robots) robots = read.robots;
    if (read.problem) notes.push(robotsNote(read.problem));
  }
  const startCandidate = add(start.href, "links");
  // 起点のページは、利用者が開くよう求めたページなので、印が付いていても開く (開かないかは利用者が決める)。開いたことを黙らない。
  if (sources.includes("links") && (startCandidate?.caution || startCandidate?.disallowed)) {
    const marks = [startCandidate.caution ? "caution" : null, startCandidate.disallowed ? "disallowed" : null].filter(Boolean).join(tr("、", ", "));
    notes.push(
      tr(
        depth > 0
          ? `起点のページには ${marks} の印が付いています。起点として渡されたページなので、開いてリンクを集めました。ほかの印の付いたページは開いていません。`
          : `起点のページには ${marks} の印が付いています。リンクをたどる深さが 0 なので、どのページも開いていません。`,
        depth > 0
          ? `The start page is marked ${marks}. It was given as the start page, so it was opened to collect links. No other marked page was opened.`
          : `The start page is marked ${marks}. The link depth is 0, so no page was opened.`,
      ),
    );
  }
  const rejected: Rejected[] = [];
  for (const listed of options.urls ?? []) {
    add(listed, "listed");
    if (refused) rejected.push({ url: listed.length > 200 ? `${listed.slice(0, 200)}…` : listed, reason: refused });
  }

  if (sources.includes("sitemap") && http) {
    const queue: string[] = [new URL("/sitemap.xml", start).href, ...robots.sitemaps];
    const seen = new Set<string>();
    const elsewhere = new Set<string>();
    let read = 0;
    let children = 0;
    let skippedIndexes = 0;
    /** 読めなかった sitemap と理由。既定の場所の sitemap.xml がない (404) のは、ふつうのことなので数えない */
    const unread: string[] = [];
    let cutLocs = 0;
    while (queue.length > 0 && read < MAX_SITEMAPS) {
      const next = queue.shift()!;
      let target: URL;
      try {
        target = new URL(next, start);
      } catch {
        continue;
      }
      if (seen.has(target.href)) continue;
      seen.add(target.href);
      // 読むのは、起点と同じオリジンにある sitemap だけ。
      if (target.origin !== start.origin || !isHostAllowed(target)) {
        elsewhere.add(target.host);
        continue;
      }
      if (/\.gz$/i.test(target.pathname)) {
        notes.push(tr(`圧縮された sitemap (${target.pathname}) は読んでいません。`, `A compressed sitemap (${target.pathname}) was not read.`));
        continue;
      }
      const fetched = await fetchText(target, MAX_SITEMAP_BYTES);
      if ("failed" in fetched) {
        const usual = target.pathname === "/sitemap.xml" && !robots.sitemaps.includes(next) && fetched.failed === "status" && fetched.status === 404;
        if (!usual) {
          const why = fetchFailure(fetched);
          unread.push(`${target.pathname} (${tr(why.ja, why.en)})`);
        }
        continue;
      }
      if ("elsewhere" in fetched) {
        elsewhere.add(fetched.elsewhere);
        continue;
      }
      read++;
      const parsed = parseSitemap(fetched.text);
      if (parsed.truncated) cutLocs++;
      if (parsed.index) {
        // 索引は 1 段だけ開く。索引の中の索引は読まない。
        if (children === 0) {
          for (const loc of parsed.locs) {
            queue.push(loc);
            children++;
          }
        } else skippedIndexes++;
        continue;
      }
      for (const loc of parsed.locs) add(loc, "sitemap");
    }
    if (elsewhere.size > 0) {
      notes.push(
        tr(
          `ほかのホスト (${[...elsewhere].slice(0, 5).join("、")}) にある sitemap は読んでいません。読むのは、起点と同じオリジンのものだけです。`,
          `Sitemaps on other hosts (${[...elsewhere].slice(0, 5).join(", ")}) were not read. Only sitemaps on the origin of the start page are read.`,
        ),
      );
    }
    if (unread.length > 0) {
      notes.push(
        tr(
          `sitemap を ${unread.length} つ読めませんでした: ${unread.slice(0, 5).join("、")}。その中の URL は候補に入っていません。`,
          `${unread.length} sitemap(s) could not be read: ${unread.slice(0, 5).join(", ")}. The URLs in them are not among the candidates.`,
        ),
      );
    }
    if (cutLocs > 0) {
      notes.push(
        tr(
          `${cutLocs} つの sitemap で、URL を ${MAX_LOCS} 件読んだところで打ち切りました。それより後の URL は候補に入っていません。`,
          `In ${cutLocs} sitemap(s), reading stopped after ${MAX_LOCS} URLs. Later URLs are not among the candidates.`,
        ),
      );
    }
    if (skippedIndexes > 0) {
      notes.push(
        tr(
          `sitemap の索引は、最初の 1 つだけを開きました。ほかの ${skippedIndexes} つの索引が指す sitemap は読んでいません。`,
          `Only the first sitemap index was opened. The sitemaps that ${skippedIndexes} other index(es) point to were not read.`,
        ),
      );
    }
    if (queue.length > 0) notes.push(tr(`sitemap は ${MAX_SITEMAPS} つまで読みました。残りは読んでいません。`, `Up to ${MAX_SITEMAPS} sitemaps were read. The rest were not.`));
  }

  /** リンクを集めるために開けたページの数 */
  let crawled = 0;
  /** 1 ページのリンクを 2000 件で打ち切ったページの数 */
  let linkCutPages = 0;
  if (sources.includes("links")) {
    // ログイン状態のままリンクをたどると、ログアウトや削除のような操作のリンクを開きかねない。
    const loggedIn = getWebSettings().storageState !== null;
    const maxDepth = loggedIn ? Math.min(depth, 1) : depth;
    if (loggedIn && depth > 1) {
      notes.push(
        tr(
          "ログイン状態を読み込んでいるため、リンクは起点のページのものだけを集めました。その先のページは開いていません。",
          "A login state is loaded, so only the links on the start page were collected. Pages beyond it were not opened.",
        ),
      );
    }
    let level: string[] = [start.href];
    const opened = new Set<string>();
    /** 開こうとしたページの数。開けなかったページも数える。開くページの数の上限 (MAX_CRAWLED) は、これで決める */
    let attempts = 0;
    /**
     * 上限のため開かなかったページ。同じ URL は複数のページからリンクされて何度も候補に並ぶので、URL ごとに 1 つと数える。
     */
    const unopened = new Set<string>();
    /** 時間を使い切ったため、開かなかったページ。開いている途中で打ち切ったページも含める。URL ごとに 1 つと数える */
    const unopenedForTime = new Set<string>();
    /** 時間切れ以外の理由で開けなかったページ。理由ごとに数える */
    const failedPages = new Map<string, number>();
    for (let at = 0; at < maxDepth && level.length > 0; at++) {
      const next: string[] = [];
      for (const pageUrl of level) {
        const key = urlKey(pageUrl);
        if (opened.has(key)) continue;
        // 開く候補に並べたあとで、別のリンクの名前から印が付いた URL は開かない。
        // 最初に見たリンクがアイコンだけで、名前のあるリンクがあとから出てくることがある。
        const queued = at > 0 ? found.get(key) : undefined;
        if (queued && (queued.caution || queued.disallowed)) continue;
        if (attempts >= MAX_CRAWLED) {
          unopened.add(key);
          continue;
        }
        if (outOfTime()) {
          unopenedForTime.add(key);
          continue;
        }
        opened.add(key);
        attempts++;
        const links = await withPage(
          // waitForSelector は、起点のページのためのもの。ほかのページにその要素がなければ、待つだけ待って開けなかったことになる。
          { url: pageUrl, viewport: { width: 1280, height: 720 }, ...(at === 0 && options.waitForSelector ? { waitForSelector: options.waitForSelector } : {}), ...(options.waitMs ? { waitMs: options.waitMs } : {}) },
          (page) => page.evaluate(collectLinks),
        ).catch((error: unknown) => {
          // 起点のページを開けなかったときは、その理由を添えて止める。
          if (at === 0) {
            const reason = error instanceof Error ? (error.message.split("\n")[0] ?? "") : String(error);
            throw new Error(tr(`起点のページを開けませんでした: ${pageUrl} (${reason})`, `The start page could not be opened: ${pageUrl} (${reason})`), { cause: error });
          }
          if (error instanceof CheckTimeoutError && outOfTime()) unopenedForTime.add(key);
          else {
            const reason = failureReason(error);
            failedPages.set(reason, (failedPages.get(reason) ?? 0) + 1);
          }
          return null;
        });
        if (!links) continue;
        crawled++;
        if (links.truncated) linkCutPages++;
        for (const link of links.links) {
          const candidate = add(link.href, "links", link.name);
          // 印の付いた URL は、リンクを集めるためには開かない。
          if (candidate && !candidate.caution && !candidate.disallowed && !opened.has(urlKey(candidate.url))) next.push(candidate.url);
        }
      }
      level = next;
    }
    if (unopenedForTime.size > 0) {
      const limit = lengthOf(deadlineLength() ?? DEFAULT_DEADLINE_MS);
      notes.push(
        tr(
          `リンクを集めるのに許した時間 (${limit.ja}) を使い切ったため、${unopenedForTime.size} ページは開いておらず、その先のリンクは集めていません。`,
          `The time allowed for collecting links (${limit.en}) ran out, so ${unopenedForTime.size} page(s) were not opened, and the links beyond them were not collected.`,
        ),
      );
    }
    if (failedPages.size > 0) {
      const total = [...failedPages.values()].reduce((sum, count) => sum + count, 0);
      const reasons = [...failedPages].slice(0, 5).map(([reason, count]) => `${reason} (${count})`).join(tr("、", ", "));
      notes.push(
        tr(
          `リンクを集めるために開こうとした ${total} ページは、開けませんでした (${reasons})。その先のリンクは集めていません。`,
          `${total} page(s) opened to collect links could not be opened (${reasons}). The links beyond them were not collected.`,
        ),
      );
    }
    if (unopened.size > 0) {
      notes.push(
        tr(
          `リンクを集めるために開くのは ${MAX_CRAWLED} ページまでです (開けなかったページも数えます)。${unopened.size} ページは開いておらず、その先のリンクは集めていません。`,
          `At most ${MAX_CRAWLED} pages are opened to collect links, counting pages that could not be opened. ${unopened.size} page(s) were not opened, and the links beyond them were not collected.`,
        ),
      );
    }
    if (linkCutPages > 0) {
      notes.push(
        tr(
          `${linkCutPages} ページで、リンクを ${MAX_LINKS_PER_PAGE} 件集めたところで打ち切りました。それ以降のリンク (開いた shadow root の中、SVG の a、area を含む) は集めていません。`,
          `On ${linkCutPages} page(s), link collection stopped after ${MAX_LINKS_PER_PAGE} links. Links after that point, including ones in open shadow roots, SVG a elements and area elements, were not collected.`,
        ),
      );
    }
  }

  if (truncated) {
    notes.push(tr(`候補が上限の ${MAX_CANDIDATES} 件に達したので、そこで打ち切りました。`, `The candidates reached the limit of ${MAX_CANDIDATES}, and collection stopped there.`));
  }
  if (rejected.length > 0) {
    const reasons: Record<Rejected["reason"], { ja: string; en: string }> = {
      "too-long": { ja: `${MAX_URL_LENGTH} 文字を超える`, en: `longer than ${MAX_URL_LENGTH} characters` },
      invalid: { ja: "URL として読めない", en: "not a valid URL" },
      "out-of-scope": { ja: "起点と別のオリジンか、許可していないホスト", en: "on another origin or a host not allowed" },
      "file-type": { ja: "ページではないファイル", en: "a file that is not a page" },
      limit: { ja: "候補の上限に達した", en: "the candidate limit was reached" },
    };
    const kinds = [...new Set(rejected.map((each) => each.reason))].map((reason) => tr(reasons[reason].ja, reasons[reason].en)).join(tr("、", ", "));
    notes.push(
      tr(
        `urls に渡された URL のうち ${rejected.length} 件は、候補に加えていません (${kinds})。rejected に、URL と理由を挙げています。`,
        `${rejected.length} of the URLs passed in urls were not added to the candidates (${kinds}). rejected lists each URL with its reason.`,
      ),
    );
  }
  // 候補は、利用者が次に検査する URL を選ぶためのもの。出口で値を残す。
  publishUrls([...found.values()]);
  return { start: cleanUrl(start.href) ?? start.href, candidates: [...found.values()], truncated, crawled, ...(rejected.length > 0 ? { rejected } : {}), notes };
}

/**
 * 開けなかったページの理由を、注記でまとめる短い形にする。エラーのページは HTTP の状態で、名前のあるエラーはその名前でまとめる。
 * URL を含む文では、ページごとに別の理由になり、まとまらない。
 */
function failureReason(error: unknown): string {
  if (error instanceof ErrorPageError) return `HTTP ${error.status}`;
  if (error instanceof Error) return error.name && error.name !== "Error" ? error.name : (error.message.split("\n")[0] ?? "").slice(0, 80);
  return String(error).slice(0, 80);
}

/** 1 ページから集めるリンクの上限。超えた分は、打ち切った印と注記で伝える。 */
const MAX_LINKS_PER_PAGE = 2000;

/**
 * ブラウザ側で実行する。ページの中のリンクと、その名前を集める。
 * 開いた shadow root、image map の area、SVG の a (href は SVGAnimatedString の baseVal) も含める。
 */
function collectLinks(): { links: { href: string; name: string }[]; truncated: boolean } {
  const links: { href: string; name: string }[] = [];
  let truncated = false;
  const absolute = (raw: string): string | null => {
    try {
      const url = new URL(raw, document.baseURI);
      return /^(https?|file):$/.test(url.protocol) ? url.href : null;
    } catch {
      return null;
    }
  };
  // 名前は、aria-labelledby、aria-label、area の alt、中の文字と画像の alt、title の順に探す (accname 1.2 の主な手順)。アイコンだけのリンクも名前で見分ける。
  const nameOf = (el: Element): string => {
    const labelledBy = (el.getAttribute("aria-labelledby") ?? "")
      .split(/\s+/)
      .map((id) => (id ? (document.getElementById(id)?.textContent ?? "") : ""))
      .join(" ")
      .trim();
    const inner = [el.textContent ?? "", ...Array.from(el.querySelectorAll("img[alt], [aria-label]")).map((child) => child.getAttribute("alt") ?? child.getAttribute("aria-label") ?? "")].join(" ").trim();
    return (labelledBy || el.getAttribute("aria-label")?.trim() || el.getAttribute("alt") || inner || el.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 80);
  };
  const push = (href: string | null, el: Element): void => {
    // 行き先のないリンクは数えない。上限の判定より先に返すので、ちょうど上限に達した直後の
    // 無効なリンクで、打ち切ったことにしない。
    if (!href) return;
    if (links.length >= 2000) {
      truncated = true;
      return;
    }
    links.push({ href, name: nameOf(el) });
  };
  const visit = (root: ParentNode): void => {
    if (truncated) return;
    for (const el of root.querySelectorAll("a[href], area[href]")) {
      if (truncated) return;
      if (el instanceof SVGAElement) {
        // SVG の a の href は SVGAnimatedString。HTMLAnchorElement の href や protocol ではない。
        push(absolute(el.href.baseVal), el);
        continue;
      }
      if (el instanceof HTMLAnchorElement) {
        if (el.hasAttribute("download") || !/^(https?|file):$/.test(el.protocol)) continue;
        push(el.href, el);
        continue;
      }
      if (el instanceof HTMLAreaElement) {
        if (!/^(https?|file):$/.test(el.protocol)) continue;
        push(el.href, el);
      }
    }
    if (truncated) return;
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) visit(el.shadowRoot);
      if (truncated) return;
    }
  };
  visit(document);
  return { links, truncated };
}
