import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { CheckResult, Finding } from "../../packages/core/src/types.js";
import { currentDeadline, withDeadline } from "../../packages/core/src/web/page.js";
import { withProgress } from "../../packages/core/src/web/progress.js";
import { getWebSettings, setWebSettings } from "../../packages/core/src/web/settings.js";

// 検査のテストで共通に使う、フィクスチャの場所、結果の取り出し方、小さいサーバー。同じものを、テストのファイルごとに書かない。

export const fixture = (name: string): string => new URL(name, fixtures).href;

/** フォームの中を調べないと分からない達成基準。 */
export const FORM_CRITERIA = ["3.2.2", "3.3.8", "3.3.9", "4.1.3"];

/** 「判定 セレクタ」を並べ替えたもの。 */
export const severityAndSelector = (findings: Finding[]): string[] => findings.map((f) => `${f.severity} ${f.selector}`).sort();

/** ある達成基準の指摘。selector を渡すと、その要素の分だけ。 */
export const of = (result: CheckResult, sc: string, selector?: string): Finding[] => result.findings.filter((f) => f.sc.id === sc && (selector === undefined || f.selector === selector));

export const notes = (result: CheckResult): string => (result.notes ?? []).join("\n");

export const flashFindings = (result: CheckResult): { severity: string; selector: string }[] =>
  result.findings.filter((f) => f.sc.id === "2.3.1").map((f) => ({ severity: f.severity, selector: f.selector }));

export const viewport = { width: 1280, height: 720 };

export const severities = (result: CheckResult, sc: string, selector: string): string[] =>
  of(result, sc, selector).map((f) => f.severity);

/** 2.5.5 と 2.5.8 の指摘の、判定、迷った理由、大きさ。 */
export const sizesOf = (result: CheckResult, sc: string, selector: string): { severity: string; doubt: unknown; width: unknown; height: unknown }[] =>
  result.findings
    .filter((f) => f.sc.id === sc && f.selector === selector)
    .map((f) => ({ severity: f.severity, doubt: f.details?.doubt, width: f.details?.width, height: f.details?.height }));

/** ある達成基準で不適合とした要素。 */
export const fails = (result: CheckResult, sc: string): string[] => result.findings.filter((f) => f.sc.id === sc && f.severity === "fail").map((f) => f.selector);

/** パスごとの応答を返すサーバーを立て、届いた要求のパスを記録する。 */
export async function serveRoutes(handler: (path: string, count: number) => { status?: number; type?: string; body: string }, run: (origin: string, seen: string[]) => Promise<void>): Promise<void> {
  const seen: string[] = [];
  const counts = new Map<string, number>();
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    seen.push(path);
    const count = (counts.get(path) ?? 0) + 1;
    counts.set(path, count);
    const answer = handler(path, count);
    res.writeHead(answer.status ?? 200, { "content-type": answer.type ?? "text/html; charset=utf-8" }).end(answer.body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

export const pageJa = (body: string): string => page(body).replace('lang="en"', 'lang="ja"');

/** XML の文書を配るサーバーを立て、終わったら閉じる。 */
export async function serving(type: string, body: string, run: (url: string) => Promise<void>): Promise<void> {
  const server = createServer((_req, res) => res.writeHead(200, { "content-type": type }).end(body));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}/document`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

export const page = (body: string): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`;

/** 「達成基準 判定 セレクタ」。 */
export const brief = (findings: { sc: { id: string }; severity: string; selector?: string }[]): string[] => findings.map((f) => `${f.sc.id} ${f.severity} ${f.selector}`);

/** 期待と違ったときに読む、指摘の要約。 */
export const shown = (result: CheckResult, id: string): string => JSON.stringify(of(result, id).map((f) => [f.severity, f.selector, f.message.slice(0, 100)]));

/** パスごとに、内容の種類と本文を返すサーバーを立てる。 */
export async function serveFiles(pages: Record<string, [string, string]>, run: (origin: string) => Promise<void>): Promise<void> {
  const server = createServer((req, res) => {
    const found = pages[new URL(req.url ?? "/", "http://x").pathname];
    res.writeHead(found ? 200 : 404, { "content-type": found?.[0] ?? "text/plain" }).end(found?.[1] ?? "");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

export const fixtures = new URL("../../../test/fixtures/", import.meta.url);

/** 試すあいだだけ、実験的な機能を有効にする。 */
export async function withExperimental<T>(names: string[], run: () => Promise<T>): Promise<T> {
  const original = getWebSettings();
  setWebSettings({ ...original, experimental: names as typeof original.experimental });
  try {
    return await run();
  } finally {
    setWebSettings(original);
  }
}

/** brief と同じ書き方で、挙げた達成基準の分だけ。 */
export const linesOf = (result: CheckResult, ...ids: string[]) => result.findings.filter((f) => ids.includes(f.sc.id)).map((f) => `${f.sc.id} ${f.severity} ${f.selector}`);

/** 検査の結果を、使う欄だけ書いて作る。 */
export const result = (check: string, fields: Partial<CheckResult>): CheckResult => ({ check, url: "https://e.test/", viewport: { width: 1280, height: 720 }, summary: { fail: 0, review: 0 }, findings: [], checked: [], ...fields });

/** Tab キーでたどった順のセレクタ。 */
export const sequenceOf = (result: CheckResult): string[] => (result.data?.sequence as { selector: string }[]).map((s) => s.selector);

/** 修正の前は、上限で打ち切られた検査が呼び出し全体を失敗させる。テストが何分も待たないよう、テストにも上限を設ける。 */
export const TEST_TIMEOUT = { timeout: 120_000 };

/** keyboard_focus を始めるところで、呼び出しの上限を 3 秒後に早めて run を実行する。 */
export function hangingAtKeyboardFocus<T>(run: () => Promise<T>): Promise<T> {
  let shortened = false;
  return withDeadline(60 * 60_000, () =>
    withProgress((_, message) => {
      if (shortened || !message.includes("keyboard_focus")) return;
      shortened = true;
      currentDeadline()?.endIn(3000);
    }, run),
  );
}

export const HANG = fixture("md5-tab-hang.html");

export const severitiesIn = (findings: Finding[]): string[] => findings.map((f) => f.severity);
