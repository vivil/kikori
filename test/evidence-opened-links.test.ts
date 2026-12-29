import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { type EvidenceResult, collectEvidence, resolveJudgments } from "../packages/core/src/web/evidence.js";
import { forgetEvidence } from "../packages/core/src/web/evidenceIds.js";

// 判断材料 (evidence.ts) とフォームの試行 (forms.ts) の、監査で見つかった誤りを直したことを確かめる。

const fixtures = new URL("../../test/fixtures/", import.meta.url);

let server: Server;
let origin: string;
/** サーバーが受けた要求のパス。リンク先を開いたかどうかを確かめる。 */
const requests: string[] = [];
before(async () => {
  server = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    requests.push(path + (new URL(req.url ?? "/", "http://x").search ?? ""));
    try {
      const body = await readFile(new URL(`.${path}`, fixtures));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
    } catch {
      // 存在しない行き先も、開けば内容を読まれる。開いたことを要求の記録で確かめる。
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><html lang="en"><title>${path}</title><main><h1>${path}</h1><p>Page ${path}</p></main></html>`);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());
beforeEach(() => {
  requests.length = 0;
});

const evidenceOf = (result: EvidenceResult, id: string): Record<string, unknown> => result.items.find((item) => item.id === id)!.evidence;
type Link = { selector: string; name: string; url: string | null; destination?: unknown };

test("H15: 支援技術から隠したアイコンの文字を、リンクの名前に数えない。画像の代替テキストが名前になる", async () => {
  const result = await collectEvidence({ url: `${origin}/au-ev-link-names.html`, criteria: ["2.4.4", "2.4.9", "1.1.1"], screenshot: false });
  const links = evidenceOf(result, "2.4.4").links as Link[];
  const names = Object.fromEntries(links.map((link) => [link.selector, link.name]));
  assert.equal(names["#r2025"], "Annual report 2025");
  assert.equal(names["#r2024"], "Annual report 2024");
  // 中に支援技術へ伝わる文字がなければ、title 属性が名前になる。
  assert.equal(names["#titled"], "Report archive");
  // 画像の一覧の linkOrButton と、リンクの一覧の名前が食い違わない。
  const images = evidenceOf(result, "1.1.1").images as { name: string; linkOrButton: string }[];
  for (const image of images) assert.ok(links.some((link) => link.name === image.linkOrButton), image.linkOrButton);
  // 代替テキストの違う 2 つのリンクは、同じ文言の組にならないので、行き先を開かない。
  assert.equal("openedDestinations" in evidenceOf(result, "2.4.4"), false);
  assert.deepEqual(
    requests.filter((path) => path.startsWith("/reports/")),
    [],
  );
});

test("M16: ログアウトや購読の解除になりかねないリンクは、href のリンクでも行き先を開かず、開かなかったことを書く", async () => {
  const result = await collectEvidence({ url: `${origin}/au-ev-unsubscribe.html`, criteria: ["2.4.4"], screenshot: false });
  // 文言が危ないもの (Unsubscribe) も、URL が危ないもの (/lists/unsubscribe) も、要求を送らない。
  assert.deepEqual(
    requests.filter((path) => path !== "/au-ev-unsubscribe.html" && path !== "/favicon.ico"),
    [],
  );
  const evidence = evidenceOf(result, "2.4.4");
  const links = evidence.links as Link[];
  assert.ok(links.every((link) => link.destination === undefined));
  assert.deepEqual(
    [...(evidence.destinationsNotOpened as string[])].sort(),
    [`${origin}/lists/unsubscribe?list=events`, `${origin}/lists/unsubscribe?list=offers`, `${origin}/newsletters/monthly`, `${origin}/newsletters/weekly`],
  );
  assert.match(String(evidence.destinationsNotOpenedNote), /開いていない URL/);
});

test("M17: ほかのページの材料にある ID は、そのページだけを開き直して確かめる", async () => {
  forgetEvidence();
  const a = `${origin}/au-ev-page-a.html`;
  const b = `${origin}/au-ev-page-b.html`;
  await collectEvidence({ url: a, criteria: ["1.1.1"], screenshot: false });
  const fromB = await collectEvidence({ url: b, criteria: ["1.1.1"], screenshot: false });
  const id = (evidenceOf(fromB, "1.1.1").images as { evidenceId: string }[])[0]!.evidenceId;
  requests.length = 0;
  const resolved = await resolveJudgments([a, b], [{ id: "1.1.1", verdict: "fail", reason: "The text alternative does not fit the image.", evidenceIds: [id] }]);
  assert.deepEqual(resolved?.[0]?.unknownEvidenceIds, undefined);
  assert.equal(resolved?.[0]?.evidence?.[0]?.evidenceId, id);
  // ID のもとになったページは、直されているかもしれないので開き直す。ID のないページは開かない。
  assert.equal(requests.filter((path) => path === "/au-ev-page-b.html").length, 1);
  assert.equal(requests.includes("/au-ev-page-a.html"), false);
  // 覚えていない URL の材料は、これまでどおり集め直す。
  forgetEvidence();
  const again = await resolveJudgments([b], [{ id: "1.1.1", verdict: "pass", reason: "The image has a fitting text alternative.", evidenceIds: [id] }]);
  assert.equal(again?.[0]?.evidence?.[0]?.evidenceId, id);
  assert.ok(requests.includes("/au-ev-page-b.html"));
});
