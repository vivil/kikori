import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { collectEvidence, type EvidenceResult } from "../packages/core/src/web/evidence.js";
import * as flashes from "../packages/core/src/web/flashes.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import type { Bitmap } from "../packages/core/src/web/pixels.js";

// 名前の見積もり (evidence.ts)、略語の候補 (writing.ts)、明滅の測定 (flashes.ts)、display: contents の祖先 (presentation.ts、reflow.ts) の、Low の指摘を直したことを確かめる。

const fixtures = new URL("../../test/fixtures/", import.meta.url);
const fixture = (name: string): string => new URL(name, fixtures).href;

let server: Server;
let origin: string;
let names: EvidenceResult | null = null;
before(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    try {
      const body = await readFile(new URL(`.${url.pathname}`, fixtures));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
    } catch {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><html lang="en"><title>${url.pathname}</title><main><h1>${url.pathname}</h1></main></html>`);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  names = await collectEvidence({ url: `${origin}/lo3-ev-names.html`, criteria: ["1.1.1", "2.4.4", "3.1.4", "3.3.2", "3.3.5"], screenshot: false });
});
after(() => server.close());

const evidenceOf = (result: EvidenceResult, id: string): Record<string, unknown> => result.items.find((item) => item.id === id)!.evidence;
// いくつかのテストは、同じページから 1 回だけ集めた材料を使う。どのテストが先に走るかに頼らないよう、
// 集めるのは before で行う。集めるのに失敗したときは、before の失敗として 1 回だけ報告される。
// (サーバーを起動する before と分けると、同時に走って origin がまだ決まっていないことがあるので、同じ before の中で集める。)
const namesPage = async (): Promise<EvidenceResult> => {
  assert.ok(names, "lo3-ev-names.html から材料を集めていない");
  return names;
};

test("L3-1: alt が空の画像ボタン (input type=image) は、装飾にならず、名前のない部品として残る", async () => {
  type Image = { selector: string; exposure: string; name: string | null; ignoredByAssistiveTech: boolean };
  const images = Object.fromEntries((evidenceOf(await namesPage(), "1.1.1").images as Image[]).map((image) => [image.selector, image]));
  assert.deepEqual([images["#img-btn"]!.exposure, images["#img-btn"]!.name, images["#img-btn"]!.ignoredByAssistiveTech], ["exposed", null, false]);
  // 部品でない画像の alt="" は、これまでどおり装飾。
  assert.equal(images["#deco"]!.exposure, "decorative-by-author");
});

test("L3-2: リンクの名前に、::before と ::after の content を含める。代替の文字があればそれを使い、私用領域の文字は足さない", async () => {
  type Link = { selector: string; name: string; generic?: boolean };
  const links = Object.fromEntries((evidenceOf(await namesPage(), "2.4.4").links as Link[]).map((link) => [link.selector, link]));
  assert.equal(links["#gen"]!.name, "Go Next");
  assert.equal(links["#alt"]!.name, "Saved starred");
  assert.equal(links["#plain"]!.name, "Plain");
  // アイコンの字形だけの疑似要素は、名前にならない。名前のないリンクのまま。
  assert.deepEqual([links["#pua"]!.name, links["#pua"]!.generic], ["", true]);
});

test("L3-3: ™ のような記号は、略語の候補にしない。記号の前の語は、記号とつなげずに拾う", async () => {
  const candidates = (evidenceOf(await namesPage(), "3.1.4").candidates as { text: string }[]).map((candidate) => candidate.text);
  assert.ok(candidates.includes("WCAG"), candidates.join(","));
  for (const text of ["TM", "WCAGTM"]) assert.ok(!candidates.includes(text), `${text}: ${candidates.join(",")}`);
});

test("L3-4: 大きな要素の明滅は、コマを縮めて測り、縮めたことを示す。ふつうの大きさでは縮めない", () => {
  const api = flashes as unknown as {
    frameReduction?: (width: number, height: number) => number;
    shrinkFrame?: (frame: Bitmap, factor: number) => Bitmap;
    MAX_FRAME_PIXELS?: number;
  };
  assert.equal(typeof api.frameReduction, "function");
  assert.equal(typeof api.shrinkFrame, "function");
  // 1280 × 720 の画面いっぱいまでは、縮めない。
  assert.equal(api.frameReduction!(1280, 720), 1);
  assert.equal(api.frameReduction!(2560, 1440), 2);
  assert.ok(api.frameReduction!(1170, 2532) >= 2);
  // 縮めたコマは、ます (2 × 2) の色の平均になる。
  const data = new Uint8Array(4 * 4 * 4);
  for (let i = 0; i < 16; i++) data.set(i % 2 === 0 ? [0, 0, 0, 255] : [200, 100, 50, 255], i * 4);
  const small = api.shrinkFrame!({ width: 4, height: 4, data } as unknown as Bitmap, 2);
  assert.deepEqual([small.width, small.height, Array.from(small.data.slice(0, 4))], [2, 2, [100, 50, 25, 255]]);
  // 縮めても、画面いっぱいの明滅の面積と回数は変わらない。
  const plain = (width: number, height: number, value: number): Bitmap => ({ width, height, data: new Uint8Array(width * height * 4).fill(value) }) as unknown as Bitmap;
  const cycle = (scale: number): Bitmap[] => [plain(400 * scale, 300 * scale, 0), plain(400 * scale, 300 * scale, 255)];
  const full = flashes.analyseFrames(cycle(2), 200, 2);
  const reduced = flashes.analyseFrames(cycle(2).map((frame) => api.shrinkFrame!(frame, 2)), 200, 1);
  assert.deepEqual([reduced.areaPx, reduced.flashesPerSecond, reduced.verdict], [full.areaPx, full.flashesPerSecond, full.verdict]);
});

test("L3-5: display: contents の祖先は箱を持たないので、切り取りにも包含にも数えない", async () => {
  const targets = await checkPresentation({ url: fixture("lo3-contents-target.html") });
  for (const selector of ["#c1", "#c2"]) {
    assert.deepEqual(
      targets.findings.filter((f) => f.sc.id === "2.5.8" && f.selector === selector).map((f) => f.severity),
      ["fail"],
      selector,
    );
  }
  const reflow = await checkReflow({ url: fixture("lo3-contents-reflow.html") });
  const wide = reflow.findings.filter((f) => f.sc.id === "1.4.10" && f.selector === "#wide");
  assert.deepEqual(
    wide.map((f) => f.severity),
    ["fail"],
  );
});

test("L3-6: 空白だけの aria-label は名前にしない", async () => {
  const result = await namesPage();
  const help = (evidenceOf(result, "3.3.5").helpLinks as { selector: string; name: string }[]).find((link) => link.selector === "#help");
  assert.equal(help?.name, "Help");
  // 1.4.2 の材料は、実験的な機能 media を有効にしたときだけ集める。
  const original = getWebSettings();
  setWebSettings({ ...original, experimental: ["media"] });
  let media: EvidenceResult;
  try {
    media = await collectEvidence({ url: `${origin}/lo3-ev-names.html`, criteria: ["1.4.2"], screenshot: false });
  } finally {
    setWebSettings(original);
  }
  const top = (evidenceOf(media, "1.4.2").controlsNearTop as { selector: string; name: string }[]).find((control) => control.selector === "#top");
  assert.equal(top?.name, "Stop");
});

test("L3-7: aria-labelledby の名前は、参照先の aria-label、画像の代替テキスト、隠れた部分の扱いを含めて求める", async () => {
  const result = await namesPage();
  type Field = { selector: string; name: string; nameSource: string; describedBy?: string | null };
  const fields = Object.fromEntries((evidenceOf(result, "3.3.2").fields as Field[]).map((field) => [field.selector, field]));
  assert.deepEqual([fields["#f1"]!.name, fields["#f1"]!.nameSource], ["Email address", "aria-labelledby"]);
  // 見えている参照先の中の、表示されていない部分は除き、画像は代替テキストに置き換える。
  assert.equal(fields["#f2"]!.name, "Phone number");
  // 参照先そのものが隠れていれば、中身をすべて名前にする。
  assert.equal(fields["#f3"]!.name, "Fax line");
  // 空白だけの aria-label は使わず、中身を名前にする。
  assert.equal(fields["#f4"]!.name, "Postcode");
  // 名前を付ける欄そのものの値は、名前に含めない。中にある別の入力欄は値に置き換えるが、パスワードの値は材料に出さない。
  assert.equal(fields["#f6"]!.name, "Amount");
  assert.equal(fields["#f7"]!.name, "Code");
  const help = Object.fromEntries((evidenceOf(result, "3.3.5").fields as Field[]).map((field) => [field.selector, field]));
  assert.equal(help["#f5"]!.describedBy, "Use digits");
});
