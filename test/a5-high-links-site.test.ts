import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { checkLinkPurpose } from "../packages/core/src/web/checks/links.js";
import type { CheckResult } from "../packages/core/src/types.js";

const fixtures = new URL("../../test/fixtures/", import.meta.url);
let server: Server;
let origin: string;

before(async () => {
  server = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    try {
      const body = await readFile(new URL(`.${path}`, fixtures));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => server.close());

const at = (name: string): string => `${origin}/${name}`;
const kinds = (result: CheckResult, selector: string): string[] =>
  result.findings
    .filter((f) => f.selector === selector)
    .map((f) => `${f.sc.id}:${f.severity}`)
    .sort();
const detail = (result: CheckResult, selector: string, sc: string): Record<string, unknown> | undefined => result.findings.find((f) => f.selector === selector && f.sc.id === sc)?.details;

// H-03
test("2.4.4 / 2.4.9: リンクの中の部品が shadow root に描いた文字も、名前に入れる", async () => {
  const result = await checkLinkPurpose({ url: at("a5f-link-shadow.html") });
  // Chromium の名前は「More about the annual report 2025」。決まった文言ではない。
  assert.deepEqual(kinds(result, "#described"), []);
  // shadow root の文字を足しても決まった文言のままなら、名前の計算を決めきれないので要確認にする。
  assert.deepEqual(kinds(result, "#generic-inside"), ["2.4.4:review", "2.4.9:review"]);
  assert.equal(detail(result, "#generic-inside", "2.4.4")?.name, "Read more");
  assert.deepEqual(detail(result, "#generic-inside", "2.4.4")?.uncertain, ["shadow"]);
  // 文字を描かない部品 (飾りのアイコン) は、名前を変えない。これまでどおり不適合にする。
  assert.deepEqual(kinds(result, "#icon-only"), ["2.4.4:fail", "2.4.9:fail"]);
});

test("2.4.4 / 2.4.9: 文字のない画像の子の title は名前に入れ、ほかの空の子の title は要確認にする (accname 1.2 の手順 2I)", async () => {
  const result = await checkLinkPurpose({ url: at("a5f-link-title.html") });
  // 画像の役割を持つ子の title は、名前に入る。Chromium の名前は「Pricing PDF More」。
  assert.deepEqual(kinds(result, "#icon-img"), []);
  // 空の span の title は、accname 1.2 の手順 2I では名前に入るが、Chromium は入れない (名前は「More」)。決めきれないので要確認にする。
  assert.deepEqual(kinds(result, "#empty-span"), ["2.4.4:review", "2.4.9:review"]);
  assert.deepEqual(detail(result, "#empty-span", "2.4.4")?.uncertain, ["title"]);
  // 文字を持つ子の title は、名前に入らない。
  assert.deepEqual(kinds(result, "#span-with-text"), ["2.4.4:fail", "2.4.9:fail"]);
});

// H-32
test("2.4.4: article の header や footer をまたいでも、同じ article の見出しを直前の見出しとする", async () => {
  const result = await checkLinkPurpose({ url: at("a5f-link-article.html") });
  assert.deepEqual(kinds(result, "#in-footer"), ["2.4.4:review", "2.4.9:fail"]);
  assert.equal(detail(result, "#in-footer", "2.4.4")?.heading, "Annual report 2025 published");
  assert.deepEqual(kinds(result, "#after-header"), ["2.4.4:review", "2.4.9:fail"]);
  assert.equal(detail(result, "#after-header", "2.4.4")?.heading, "New office in Osaka");
  // ページのバナーやコンテンツ情報 (ランドマークになる header と footer) をまたぐ見出しは、これまでどおり数えない。
  assert.deepEqual(kinds(result, "#under-banner-heading"), ["2.4.4:fail", "2.4.9:fail"]);
  assert.deepEqual(kinds(result, "#page-footer"), ["2.4.4:fail", "2.4.9:fail"]);
});

// H-33
test("2.4.4: 見出しの範囲は、その見出しの区分の中に限る。後ろの区分のリンクを同じ見出しの下に数えない", async () => {
  const result = await checkLinkPurpose({ url: at("a5f-link-sections.html") });
  assert.deepEqual(kinds(result, "#heading-link"), ["2.4.4:review", "2.4.9:fail"]);
  assert.equal(detail(result, "#heading-link", "2.4.4")?.heading, "Annual report");
  assert.deepEqual(kinds(result, "#list-bare"), ["2.4.4:fail", "2.4.9:fail"]);
  // 中の区分が閉じたあとのリンクは、外の区分の見出しの下にある。
  assert.deepEqual(kinds(result, "#after-inner"), ["2.4.4:review", "2.4.9:fail"]);
  assert.equal(detail(result, "#after-inner", "2.4.4")?.heading, "Outer topic");
  // 同じ区分に文脈のないリンクが 2 つあれば、見出しでは区別できないので、これまでどおり不適合にする。
  assert.deepEqual(kinds(result, "#first"), ["2.4.4:fail", "2.4.9:fail"]);
  assert.deepEqual(kinds(result, "#second"), ["2.4.4:fail", "2.4.9:fail"]);
});
