import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { BrowserContext, Page } from "playwright";
import { CORE_VERSION } from "../version.js";
import { redact } from "./redact.js";
import { getWebSettings } from "./settings.js";

/**
 * 検査の記録を、ローカルのフォルダに残す。
 *
 * 起動時に保存先を指定したときだけ動く (--keep-record)。指定がなければ、何も書かず、結果も変えない。
 * 検査したページごとにフォルダを 1 つ作り、検査の途中の画面と、目録 (manifest.json) を置く。
 * --keep-record-trace を付けると、ページを操作する検査の Playwright の trace も置く。
 * 残す範囲は --keep-record-scope で決める。review (既定) は不適合か要確認の達成基準があるページだけ、all はすべてのページ。
 * 範囲は検査が終わるまで分からないので、いったん書いてから、範囲に入らなかったページのフォルダを消す。
 * 画面と trace には、ページに表示された内容と入力した値がそのまま入る。どこにも送らない。
 */

/** 保存したファイル 1 つの記録 */
export interface SavedFile {
  /** フォルダの中でのファイル名 */
  file: string;
  kind: "screenshot" | "trace";
  /** どの検査のものか (reflow、keyboard_focus など)。検査の結果の check と同じ名前。 */
  check: string;
  /** 何の画面か (loaded、width-320 など) */
  label: string;
  description: string;
  url: string;
  viewport: { width: number; height: number } | null;
  /** その画面が示している要素 */
  selector?: string;
  /** その画面が関係する達成基準 */
  criteria?: string[];
  savedAt: string;
  bytes: number;
}

/** 目録に書く、達成基準 1 つの結果 */
export interface RecordedResult {
  criterion: string;
  status: string;
}

interface PageRecord {
  directory: string;
  url: string;
  files: SavedFile[];
  next: number;
}

interface Recording {
  root: string;
  tool: string;
  args: unknown;
  defaultUrl: string;
  startedAt: string;
  pages: Map<string, PageRecord>;
  errors: string[];
  finished: boolean;
}

interface Scope {
  recording: Recording;
  page?: PageRecord;
  check: string;
}

const active = new AsyncLocalStorage<Scope>();

// 画面と trace には、表示された個人の情報や入力した値が入る。フォルダもファイルも、本人だけが読めるように作る。
const PRIVATE_DIRECTORY = 0o700;
const PRIVATE_FILE = 0o600;

/** ページを操作する検査。trace を残すのは、これらの検査だけ。 */
const TRACED = new Set(["keyboard_focus", "interaction", "interaction_motion", "states", "form_errors", "time_limits"]);

let product: { name: string; version: string } | null = null;

/** 目録に書く、パッケージの名前と版を伝える。 */
export function setProduct(name: string, version: string): void {
  product = { name, version };
}

const slug = (text: string): string =>
  text
    .replace(/[^A-Za-z0-9.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "page";

const hostOf = (url: string): string => {
  try {
    const parsed = new URL(url);
    return parsed.hostname || parsed.protocol.replace(":", "");
  } catch {
    return "page";
  }
};

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";

function pageFor(recording: Recording, url: string): PageRecord {
  const key = url || recording.defaultUrl;
  const known = recording.pages.get(key);
  if (known) return known;
  const stamp = recording.startedAt.replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const hash = createHash("sha256").update(`${key}\n${recording.tool}\n${recording.startedAt}`).digest("hex").slice(0, 8);
  const record: PageRecord = { directory: path.resolve(recording.root, `${stamp}-${slug(hostOf(key))}-${hash}`), url: key, files: [], next: 1 };
  recording.pages.set(key, record);
  return record;
}

/** ツールを 1 回実行する間、記録を残す。保存先が指定されていなければ、何もせずに実行する。 */
export async function withRecording<T>(tool: string, args: unknown, run: () => Promise<T>): Promise<T> {
  const root = getWebSettings().keepRecord;
  if (!root || active.getStore()) return run();
  const given = (args ?? {}) as { url?: unknown; urls?: unknown };
  const defaultUrl = typeof given.url === "string" ? given.url : Array.isArray(given.urls) && typeof given.urls[0] === "string" ? given.urls[0] : "";
  const recording: Recording = { root, tool, args, defaultUrl, startedAt: new Date().toISOString(), pages: new Map(), errors: [], finished: false };
  try {
    return await active.run({ recording, check: tool }, run);
  } finally {
    // 結果を返さずに終わったとき (検査がエラーで止まったときなど) も、書いたものを片付ける。
    if (!recording.finished) finish(recording, undefined);
  }
}

/** ページと検査の名前を決めて実行する。この間に撮った画面は、そのページの、その検査のものとして記録する。 */
export function inCheck<T>(check: string | undefined, url: string, run: () => Promise<T>): Promise<T> {
  const scope = active.getStore();
  if (!scope) return run();
  return active.run({ recording: scope.recording, page: pageFor(scope.recording, url), check: check ?? scope.check }, run);
}

function store(scope: Scope, page: PageRecord, name: string, kind: SavedFile["kind"], write: (file: string) => void, entry: Omit<SavedFile, "file" | "kind" | "check" | "savedAt" | "bytes">): void {
  mkdirSync(page.directory, { recursive: true, mode: PRIVATE_DIRECTORY });
  const file = `${String(page.next++).padStart(3, "0")}-${name}`;
  const target = path.join(page.directory, file);
  write(target);
  page.files.push({ file, kind, check: scope.check, ...entry, savedAt: new Date().toISOString(), bytes: statSync(target).size });
}

interface SnapOptions {
  description: string;
  selector?: string;
  criteria?: string[];
  /** ページ全体を撮るか。既定は、表示している範囲だけ。 */
  fullPage?: boolean;
  clip?: { x: number; y: number; width: number; height: number };
}

const MAX_HEIGHT = 8000;

/** いまの画面を撮って保存する。記録を残していないときは何もしない。失敗しても、検査は止めない。 */
export async function snap(page: Page, label: string, options: SnapOptions): Promise<void> {
  const scope = active.getStore();
  if (!scope) return;
  try {
    const viewport = page.viewportSize();
    // とても長いページは、先頭から決まった高さまでを撮る。
    const height = options.fullPage ? await page.evaluate(() => document.documentElement.scrollHeight).catch(() => 0) : 0;
    const clip = options.clip ?? (options.fullPage && viewport && height > 0 ? { x: 0, y: 0, width: viewport.width, height: Math.min(height, MAX_HEIGHT) } : undefined);
    const buffer = await page.screenshot({ type: "jpeg", quality: 80, animations: "disabled", caret: "hide", ...(clip ? { clip, fullPage: Boolean(options.fullPage) } : {}) });
    keep(scope, buffer, "jpg", label, { description: options.description, selector: options.selector, criteria: options.criteria, url: page.url(), viewport });
  } catch (error) {
    scope.recording.errors.push(`screenshot ${label}: ${message(error)}`);
  }
}

interface ImageOptions {
  description: string;
  selector?: string | undefined;
  criteria?: string[] | undefined;
  url: string;
  viewport?: { width: number; height: number } | null;
}

/** すでに撮ってある画像を保存する。検査が自分で撮った画面を、撮り直さずにそのまま残すときに使う。 */
export function saveImage(image: Buffer, extension: "png" | "jpg", label: string, options: ImageOptions): void {
  const scope = active.getStore();
  if (!scope) return;
  try {
    keep(scope, image, extension, label, options);
  } catch (error) {
    scope.recording.errors.push(`screenshot ${label}: ${message(error)}`);
  }
}

function keep(scope: Scope, image: Buffer, extension: string, label: string, options: ImageOptions): void {
  const page = scope.page ?? pageFor(scope.recording, scope.recording.defaultUrl || options.url);
  store(scope, page, `${slug(scope.check)}-${slug(label)}.${extension}`, "screenshot", (file) => writeFileSync(file, image, { mode: PRIVATE_FILE }), {
    label,
    description: options.description,
    url: options.url,
    viewport: options.viewport ?? null,
    ...(options.selector !== undefined ? { selector: options.selector } : {}),
    ...(options.criteria !== undefined ? { criteria: options.criteria } : {}),
  });
}

/**
 * ページを操作する検査の trace を取り始める。取らないときは null を返す。
 * 返した関数は、コンテキストを閉じる前に呼ぶ。そこで trace をファイルに書く。
 */
export async function beginTrace(context: BrowserContext, check: string | undefined, url: string): Promise<(() => Promise<void>) | null> {
  const scope = active.getStore();
  if (!scope || !getWebSettings().keepRecordTrace || !check || !TRACED.has(check)) return null;
  try {
    await context.tracing.start({ screenshots: true, snapshots: true });
  } catch (error) {
    scope.recording.errors.push(`trace ${check}: ${message(error)}`);
    return null;
  }
  return async () => {
    const page = pageFor(scope.recording, url);
    try {
      mkdirSync(page.directory, { recursive: true, mode: PRIVATE_DIRECTORY });
      const file = `${String(page.next++).padStart(3, "0")}-trace-${slug(check)}.zip`;
      const target = path.join(page.directory, file);
      await context.tracing.stop({ path: target });
      chmodSync(target, PRIVATE_FILE);
      page.files.push({ file, kind: "trace", check, label: "trace", description: `Playwright trace of the ${check} check. It is not served as an MCP resource, because it can hold login cookies, storage, typed values and network traffic. Open it from this folder with: npx playwright show-trace <file>`, url, viewport: null, savedAt: new Date().toISOString(), bytes: statSync(target).size });
    } catch (error) {
      scope.recording.errors.push(`trace ${check}: ${message(error)}`);
    }
  };
}

/** 記録を残している最中か。 */
export function isRecording(): boolean {
  return active.getStore() !== undefined;
}

interface ResultLike {
  url?: unknown;
  requestedUrl?: unknown;
  finalUrl?: unknown;
  criteria?: unknown;
  findings?: unknown;
  checked?: unknown;
  needsJudgment?: unknown;
  inapplicable?: unknown;
}

const RANK: Record<string, number> = { fail: 5, review: 4, needs_judgment: 3, no_issue_found: 2, inapplicable: 1 };

/** ツールの結果から、そのページの達成基準ごとの結果を集める。結果が 1 つも見つからなければ null。 */
function resultsFor(body: unknown, page: PageRecord, only: boolean): RecordedResult[] | null {
  const urls = new Set([page.url, ...page.files.map((file) => file.url)]);
  const rows = new Map<string, string>();
  const derived = new Map<string, string>();
  let found = false;
  const raise = (id: unknown, status: string): void => {
    if (typeof id === "string" && (RANK[status] ?? 0) > (RANK[derived.get(id) ?? ""] ?? 0)) derived.set(id, status);
  };
  const visit = (value: unknown, depth: number, mine: boolean): void => {
    if (depth > 5 || typeof value !== "object" || value === null) return;
    if (Array.isArray(value)) {
      for (const each of value) visit(each, depth + 1, mine);
      return;
    }
    const result = value as ResultLike;
    const named = [result.url, result.requestedUrl, result.finalUrl].filter((each): each is string => typeof each === "string");
    // URL を持つ結果は、そのページのものだけを読む。URL を持たない結果は、外側の結果と同じページのものとして読む。
    const here = named.length > 0 ? named.some((each) => urls.has(each)) || (only && depth === 0) : mine;
    if (here) {
      if (Array.isArray(result.criteria)) {
        for (const row of result.criteria as { id?: unknown; status?: unknown }[]) {
          if (typeof row?.id === "string" && typeof row.status === "string") {
            rows.set(row.id, row.status);
            found = true;
          }
        }
      }
      if (Array.isArray(result.findings)) {
        found = true;
        for (const finding of result.findings as { sc?: { id?: unknown }; severity?: unknown }[]) raise(finding?.sc?.id, finding?.severity === "fail" ? "fail" : "review");
        for (const id of Array.isArray(result.needsJudgment) ? result.needsJudgment : []) raise(id, "needs_judgment");
        for (const id of Array.isArray(result.checked) ? result.checked : []) raise(id, "no_issue_found");
        for (const id of Array.isArray(result.inapplicable) ? result.inapplicable : []) raise(id, "inapplicable");
      }
    }
    for (const each of Object.values(value)) visit(each, depth + 1, here);
  };
  visit(body, 0, false);
  if (!found) return null;
  // 達成基準の一覧 (audit_page など) があれば、それを使う。なければ、検査の指摘から作る。
  const source = rows.size > 0 ? rows : derived;
  return [...source].map(([criterion, status]) => ({ criterion, status })).sort((a, b) => a.criterion.localeCompare(b.criterion, "en", { numeric: true }));
}

export interface RecordSummary {
  /** 残したページのフォルダ。1 ページだけのとき。 */
  directory?: string;
  /** 残したページのフォルダ。複数のページを調べたとき。 */
  directories?: string[];
  manifest?: "manifest.json";
  /** 残す範囲に入らず、残さなかったページの数 */
  notKept?: number;
  /** 保存に失敗したこと */
  errors?: string[];
}

function finish(recording: Recording, body: unknown): RecordSummary | null {
  recording.finished = true;
  const settings = getWebSettings();
  const scope = settings.keepRecordScope ?? "review";
  const kept: string[] = [];
  let notKept = 0;
  for (const page of recording.pages.values()) {
    if (page.files.length === 0) continue;
    try {
      const results = body === undefined ? null : resultsFor(body, page, recording.pages.size === 1);
      // 検査の結果を返さないツール (collect_evidence など) の記録は、範囲で絞らずに残す。検査が結果を返さずに終わったときは、all のときだけ残す。
      const inScope = scope === "all" || (results === null ? body !== undefined : results.some((row) => row.status === "fail" || row.status === "review"));
      if (!inScope) {
        rmSync(page.directory, { recursive: true, force: true });
        notKept++;
        continue;
      }
      const manifest = {
        url: page.url,
        // MCP のクライアントは、この URI にファイル名を続けて、載っているファイルを読める。
        resources: `kikori-record://${path.basename(page.directory)}/`,
        checkedAt: recording.startedAt,
        finishedAt: new Date().toISOString(),
        ...(product ? { package: product } : {}),
        coreVersion: CORE_VERSION,
        tool: recording.tool,
        arguments: recording.args ?? {},
        options: { scope, trace: settings.keepRecordTrace === true, experimental: settings.experimental },
        ...(body === undefined ? { incomplete: "The tool ended without a result." } : {}),
        results: results ?? [],
        files: page.files,
        note: "A record of what one version of the checks saw on one day. It does not show that the page conforms to WCAG. Screenshots and traces show the page as it was displayed, including personal data and typed values.",
      };
      writeFileSync(path.join(page.directory, "manifest.json"), `${JSON.stringify(redact(manifest), null, 2)}\n`, { mode: PRIVATE_FILE });
      kept.push(page.directory);
    } catch (error) {
      recording.errors.push(`${page.url}: ${message(error)}`);
    }
  }
  if (kept.length === 0 && notKept === 0 && recording.errors.length === 0) return null;
  return {
    ...(kept.length === 1 ? { directory: kept[0]! } : kept.length > 1 ? { directories: kept } : {}),
    ...(kept.length > 0 ? { manifest: "manifest.json" as const } : {}),
    ...(notKept > 0 ? { notKept } : {}),
    ...(recording.errors.length > 0 ? { errors: recording.errors.slice(0, 10) } : {}),
  };
}

/**
 * ツールの結果をもとに、残すページを決めて目録を書き、結果に保存先を足す。
 * 結果に足すのは、フォルダの場所だけ。画像や trace の中身は入れない。
 * 保存に失敗したときは、そのことを結果の notes にも書く。
 */
export function attachRecord<T>(body: T): T {
  const scope = active.getStore();
  if (!scope || scope.recording.finished) return body;
  const summary = finish(scope.recording, body);
  if (!summary || typeof body !== "object" || body === null || Array.isArray(body)) return body;
  const notes = (body as { notes?: unknown }).notes;
  const failed = summary.errors ? [`Some of the record could not be saved (${summary.errors.join("; ")}). The checks themselves ran as usual.`] : [];
  return { ...body, ...(failed.length > 0 && Array.isArray(notes) ? { notes: [...notes, ...failed] } : {}), record: summary };
}
