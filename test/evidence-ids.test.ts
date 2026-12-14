import assert from "node:assert/strict";
import { test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { forgetEvidence } from "../packages/core/src/web/evidenceIds.js";
import type { Judgment } from "../packages/core/src/summary.js";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

// 判断は、根拠にした材料を、collect_evidence が付けた ID で指す。監査の結果から、もとの材料までたどれることを確かめる。

const url = new URL("../../test/fixtures/evidence-ids.html", import.meta.url).href;
type Entry = { evidenceId: string; selector: string };
const imagesOf = async (): Promise<Entry[]> => (await collectEvidence({ url, criteria: ["1.1.1"], screenshot: false })).items[0]!.evidence.images as Entry[];

test("証拠の ID: 材料の 1 件ごとに ID を付け、集め直しても同じ ID になる", async () => {
  const first = await collectEvidence({ url, criteria: ["1.1.1", "2.4.2"], screenshot: false });
  const images = first.items[0]!.evidence.images as Entry[];
  assert.equal(images.length, 2);
  for (const image of images) assert.match(image.evidenceId, /^1\.1\.1:[0-9a-f]{8}$/);
  assert.notEqual(images[0]!.evidenceId, images[1]!.evidenceId);
  // 材料の全体を指す ID。一覧になっていない材料 (ページのタイトルなど) は、これで指す。
  assert.equal(first.items[0]!.evidenceId, "1.1.1:all");
  assert.equal(first.items[1]!.evidenceId, "2.4.2:all");
  assert.match(first.instructions, /evidenceIds/);

  assert.deepEqual(
    (await imagesOf()).map((image) => image.evidenceId),
    images.map((image) => image.evidenceId),
  );
});

test("証拠の ID: 不適合の判断は、ID が指す箇所に展開されて結果に載る", async () => {
  const chart = (await imagesOf()).find((image) => image.selector === "#chart")!;
  const judged = await auditPage({ url, motion: false, judgments: [{ id: "1.1.1", verdict: "fail", reason: "代替テキストが画像の内容を表していない。", evidenceIds: [chart.evidenceId] }] });
  const row = judged.criteria.find((c) => c.id === "1.1.1")!;
  assert.equal(row.status, "fail");
  assert.deepEqual(row.judgment?.evidence, [{ evidenceId: chart.evidenceId, criterion: "1.1.1", list: "images", selector: "#chart", text: "画像" }]);
  assert.equal(row.judgment?.reason, "代替テキストが画像の内容を表していない。");
});

test("証拠の ID: ID のない不適合と、材料に見つからない ID を指す不適合は、要確認にとどめる", async () => {
  const chart = (await imagesOf()).find((image) => image.selector === "#chart")!;
  const none = await auditPage({ url, motion: false, judgments: [{ id: "1.1.1", verdict: "fail", reason: "根拠を示さない判断" }] });
  assert.equal(none.criteria.find((c) => c.id === "1.1.1")?.status, "review");
  assert.match(none.criteria.find((c) => c.id === "1.1.1")?.note ?? "", /evidenceIds/);

  const unknown = await auditPage({ url, motion: false, judgments: [{ id: "1.1.1", verdict: "fail", reason: "でたらめな ID", evidenceIds: [chart.evidenceId, "1.1.1:00000000"] }] });
  const row = unknown.criteria.find((c) => c.id === "1.1.1")!;
  assert.equal(row.status, "review");
  assert.match(row.note ?? "", /1\.1\.1:00000000/);
  assert.deepEqual(row.judgment?.unknownEvidenceIds, ["1.1.1:00000000"]);

  // ほかの達成基準の材料の ID は、根拠にならない。
  const link = ((await collectEvidence({ url, criteria: ["2.4.4"], screenshot: false })).items[0]!.evidence.links as Entry[])[0]!;
  const borrowed = await auditPage({ url, motion: false, judgments: [{ id: "1.1.1", verdict: "fail", reason: "別の達成基準の ID", evidenceIds: [link.evidenceId] }] });
  assert.equal(borrowed.criteria.find((c) => c.id === "1.1.1")?.status, "review");
});

test("証拠の ID: 材料を覚えていなくても、集め直して照らし合わせる", async () => {
  const chart = (await imagesOf()).find((image) => image.selector === "#chart")!;
  // サーバーを起動し直したあとに、前に集めた材料への判断が渡された場合にあたる。
  forgetEvidence();
  const judged = await auditPage({ url, motion: false, judgments: [{ id: "1.1.1", verdict: "fail", reason: "代替テキストが画像の内容を表していない。", evidenceIds: [chart.evidenceId] }] });
  const row = judged.criteria.find((c) => c.id === "1.1.1")!;
  assert.equal(row.status, "fail");
  assert.equal(row.judgment?.evidence?.[0]?.selector, "#chart");
});

test("証拠の ID: 廃止した evidence で根拠を渡した不適合は、要確認にとどめ、evidenceIds に移るよう伝える", async () => {
  // 以前の形。根拠を、セレクターや文言の文字列で渡している。
  const legacy = { id: "1.1.1", verdict: "fail", reason: "代替テキストがファイル名になっている。", evidence: "#chart" } as unknown as Judgment;
  const row = (await auditPage({ url, motion: false, judgments: [legacy] })).criteria.find((c) => c.id === "1.1.1")!;
  assert.equal(row.status, "review");
  assert.match(row.note ?? "", /evidence は廃止され/);
  assert.match(row.note ?? "", /evidenceIds/);
  // 古い形の根拠は、結果に持ち込まない。
  assert.equal(row.judgment?.evidence, undefined);

  // 根拠を何も渡さなかった不適合には、これまでどおりの補足を返す。
  const bare = (await auditPage({ url, motion: false, judgments: [{ id: "1.1.1", verdict: "fail", reason: "代替テキストがファイル名になっている。" }] })).criteria.find((c) => c.id === "1.1.1")!;
  assert.equal(bare.status, "review");
  assert.doesNotMatch(bare.note ?? "", /廃止/);

  // evidenceIds があれば、古い evidence が一緒に渡されても、ID で判断する。
  const chart = (await imagesOf()).find((image) => image.selector === "#chart")!;
  const both = { ...legacy, evidenceIds: [chart.evidenceId] } as Judgment;
  assert.equal((await auditPage({ url, motion: false, judgments: [both] })).criteria.find((c) => c.id === "1.1.1")!.status, "fail");
});

test("証拠の ID: MCP のツールは、廃止した evidence を受け取っても落とさず、補足で伝える", async () => {
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL("../src/index.js", import.meta.url)), "--lang", "en"], env: process.env as Record<string, string> }));
  try {
    const result = (await client.callTool({ name: "audit_page", arguments: { url, motion: false, judgments: [{ id: "1.1.1", verdict: "fail", reason: "The text alternative is a file name.", evidence: "#chart" }] } })) as { isError?: boolean; content: { text: string }[] };
    assert.notEqual(result.isError, true);
    const row = (JSON.parse(result.content[0]!.text) as { criteria: { id: string; status: string; note?: string }[] }).criteria.find((c) => c.id === "1.1.1")!;
    assert.equal(row.status, "review");
    assert.match(row.note ?? "", /evidence\. That field was removed/);
  } finally {
    await client.close();
  }
});
