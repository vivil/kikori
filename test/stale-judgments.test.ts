import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, afterEach, before, test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { collectEvidence, resolveJudgments } from "../packages/core/src/web/evidence.js";
import { type KnownEvidence, currentEvidence, forgetEvidence } from "../packages/core/src/web/evidenceIds.js";
import type { Judgment } from "../packages/core/src/summary.js";

// 判断を下したあとでページを直しても、直す前の判断で不適合にしない。変わっていないページの判断は、不適合のまま残す。

const pages = new Map<string, string>();
const requests: string[] = [];
const server = createServer((request, response) => {
  requests.push(request.url!);
  const body = pages.get(request.url!);
  response.writeHead(body === undefined ? 404 : 200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  response.end(body ?? "");
});
let origin = "";
before(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());
afterEach(() => {
  forgetEvidence();
  pages.clear();
  requests.length = 0;
});

const page = (body: string, title = "Desk lamps - Green Shop"): string => `<!doctype html><html lang="en"><head><title>${title}</title></head><body><main><h1>Desk lamps</h1>${body}</main></body></html>`;
const link = (text: string, context = "The lamp is in stock."): string => page(`<p>${context} <a id="more" href="/lamp">${text}</a></p>`);
const fail = (id: string, evidenceId: string): Judgment => ({ id, verdict: "fail", reason: "The material shows it.", evidenceIds: [evidenceId] });
const linkId = async (url: string): Promise<string> => {
  const { items } = await collectEvidence({ url, criteria: ["2.4.4"], screenshot: false });
  return (items[0]!.evidence.links as { evidenceId: string; selector: string }[]).find((each) => each.selector === "#more")!.evidenceId;
};
const unknown = async (urls: string[], judgments: Judgment[]): Promise<(string[] | undefined)[]> => (await resolveJudgments(urls, judgments))!.map((each) => each.unknownEvidenceIds);

test("古い判断: 1 件の材料を直したら要確認に下げ、変わっていなければ不適合のまま残す", async () => {
  const url = `${origin}/lamp-list`;
  pages.set("/lamp-list", link("Click here"));
  const id = await linkId(url);
  const status = async () => (await auditPage({ url, motion: false, judgments: [fail("2.4.4", id)] })).criteria.find((row) => row.id === "2.4.4")!;
  assert.equal((await status()).status, "fail");

  pages.set("/lamp-list", link("Desk lamp specifications"));
  const fixed = await status();
  assert.notEqual(fixed.status, "fail");
  assert.deepEqual(fixed.judgment?.unknownEvidenceIds, [id]);
});

test("古い判断: セレクターと文言が同じでも、判断に使うほかの値が変わったら、もとの判断は使わない", async () => {
  const url = `${origin}/context`;
  pages.set("/context", link("More", "It is in stock."));
  const judgment = fail("2.4.4", await linkId(url));
  assert.deepEqual(await unknown([url], [judgment]), [undefined]);
  pages.set("/context", link("More", "Read the specifications of the desk lamp."));
  assert.deepEqual(await unknown([url], [judgment]), [judgment.evidenceIds]);
});

test("古い判断: 材料の全体を指す ID も、中身が変わったら使わない。同じ判断をもう一度渡しても通らない", async () => {
  const url = `${origin}/title`;
  pages.set("/title", page("<p>Lamps for desks.</p>", "Untitled"));
  await collectEvidence({ url, criteria: ["2.4.2"], screenshot: false });
  const judgment = fail("2.4.2", "2.4.2:all");
  assert.deepEqual(await unknown([url], [judgment]), [undefined]);
  pages.set("/title", page("<p>Lamps for desks.</p>"));
  assert.deepEqual(await unknown([url], [judgment]), [["2.4.2:all"]]);
  assert.deepEqual(await unknown([url], [judgment]), [["2.4.2:all"]]);
  // 集め直した材料で下した判断は通る。
  await collectEvidence({ url, criteria: ["2.4.2"], screenshot: false });
  assert.deepEqual(await unknown([url], [judgment]), [undefined]);
});

test("古い判断: いくつもの達成基準の判断があっても、ページを開くのは 1 回だけにする", async () => {
  const url = `${origin}/once`;
  pages.set("/once", page('<img src="data:," alt="lamp.png"><p>Lamps for desks.</p>'));
  const criteria = ["1.1.1", "2.4.6", "1.4.5"];
  await collectEvidence({ url, criteria, screenshot: false });
  requests.length = 0;
  assert.deepEqual(await unknown([url], criteria.map((id) => fail(id, `${id}:all`))), [undefined, undefined, undefined]);
  assert.equal(requests.filter((path) => path === "/once").length, 1);
});

test("古い判断: ページを集め直せなければ、不適合を確かめられないものとする", async () => {
  const url = `${origin}/gone`;
  pages.set("/gone", link("Click here"));
  const judgment = fail("2.4.4", await linkId(url));
  assert.deepEqual(await unknown([url], [judgment]), [undefined]);
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
  try {
    assert.deepEqual(await unknown([url], [judgment]), [judgment.evidenceIds]);
  } finally {
    await new Promise<void>((resolve) => server.listen(Number(new URL(origin).port), "127.0.0.1", resolve));
  }
});

test("古い判断: サイト全体への判断は、同じ箇所が残るページがあれば有効。全体を指す ID は、1 ページでも変われば使わない", async () => {
  const [a, b] = [`${origin}/a`, `${origin}/b`];
  pages.set("/a", link("Click here"));
  pages.set("/b", link("Click here"));
  const id = await linkId(a);
  assert.equal(await linkId(b), id);
  pages.set("/a", link("Desk lamp specifications"));
  const [item, whole] = (await resolveJudgments([a, b], [fail("2.4.4", id), fail("2.4.4", "2.4.4:all")]))!;
  assert.equal(item!.unknownEvidenceIds, undefined);
  assert.equal(item!.evidence?.[0]?.url, b);
  assert.deepEqual(whole!.unknownEvidenceIds, ["2.4.4:all"]);
  // どちらのページも直したら、残らない。
  pages.set("/b", link("Desk lamp specifications"));
  assert.deepEqual(await unknown([a, b], [fail("2.4.4", id)]), [[id]]);
});

test("古い判断: 表示の大きさだけが変わる画像では、もとの判断を残す", async () => {
  const url = `${origin}/size`;
  const image = (width: number) => page(`<img id="lamp" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAAAAAAALAAAAAABAAEAAAIBRAA7" alt="lamp.png" width="${width}" height="50">`);
  pages.set("/size", image(50));
  const { items } = await collectEvidence({ url, criteria: ["1.1.1"], screenshot: false });
  assert.equal((items[0]!.evidence.images as { size: string }[])[0]!.size, "50x50");
  pages.set("/size", image(57));
  assert.deepEqual(await unknown([url], [fail("1.1.1", "1.1.1:all")]), [undefined]);
});

test("古い判断: 動画のコマは撮り直さず、ほかの材料が同じときだけ残す", () => {
  const known = (id: string, list: string | null, digest: string): [string, KnownEvidence] => [id, { ref: { evidenceId: id, criterion: "1.2.2", list }, digest }];
  const before = new Map([known("1.2.2:all", null, "same"), known("1.2.2:frame", "frames", "x")]);
  assert.equal(currentEvidence("1.2.2:frame", "1.2.2", before, new Map([known("1.2.2:all", null, "same")]))?.list, "frames");
  assert.equal(currentEvidence("1.2.2:frame", "1.2.2", before, new Map([known("1.2.2:all", null, "other")])), null);
  assert.equal(currentEvidence("1.2.2:frame", "1.2.2", before, new Map()), null);
});
