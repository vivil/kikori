import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { type ConsequentialAction, findConsequentialActions } from "../packages/core/src/web/consequential.js";
import { withPage } from "../packages/core/src/web/page.js";
import { type SensoryReport, probeSensory } from "../packages/core/src/web/sensory.js";
import { type WritingReport, probeWriting } from "../packages/core/src/web/writing.js";

// 他の組が作業の途中で見つけた Low の指摘 (明滅の縮小、3.2.6 のヘルプの見分け方、空の aria-label、名前の順、
// display: contents の祖先と文字の切れ、記号だけの生成コンテンツ、Tab の走査が止まったときの 3.2.1) を直したことを確かめる。

const fixtures = new URL("../../test/fixtures/", import.meta.url);

let server: Server;
let origin: string;
/** サーバーが待ち受けを始めたら解決する。before どうしは同時に走りうるので、あとの before はこれを待つ。 */
let markListening!: () => void;
const listening = new Promise<void>((resolve) => (markListening = resolve));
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
  markListening();
});
after(() => server.close());

// 次の 4 つのテストは、同じページを 1 回だけ開いて調べた結果を使う。どのテストが先に走るかに頼らないよう、
// 調べるのは before で行う。調べるのに失敗したときは、before の失敗として 1 回だけ報告される。
let seen: { described: string; actions: ConsequentialAction[]; sensory: SensoryReport; writing: WritingReport } | null = null;
before(
  async () => {
    await listening;
    seen = await withPage({ url: `${origin}/lo6-empty-label.html`, viewport: { width: 1280, height: 720 } }, async (page) => {
      const described = await page.evaluate(() => window.__kikori.describe(document.getElementById("describe")!).text);
      const actions = await page.evaluate(findConsequentialActions);
      const sensory = await page.evaluate(probeSensory);
      const writing = await probeWriting(page);
      return { described, actions, sensory, writing };
    });
  },
  { timeout: 120_000 },
);
const seenOnPage = async (): Promise<NonNullable<typeof seen>> => {
  assert.ok(seen, "lo6-empty-label.html を調べていない");
  return seen;
};

test("空の aria-label は、要素の説明 (describe) の文字にならない", { timeout: 120_000 }, async () => {
  assert.equal((await seenOnPage()).described, "Shown text");
});

test("空の aria-label は、重大な操作 (3.3.4) の名前にならない", { timeout: 120_000 }, async () => {
  const { actions } = await seenOnPage();
  assert.ok(actions.some((action) => action.name === "Delete account"), JSON.stringify(actions));
});

test("空白だけの aria-label は、感覚の手がかり (1.3.3) の名前にならない", { timeout: 120_000 }, async () => {
  const { sensory } = await seenOnPage();
  assert.ok(sensory.namedTargets.some((target) => target.name === "Start"), JSON.stringify(sensory.namedTargets));
});

test("空の aria-label は、図 (3.1.5) の名前にならない。alt を使う", { timeout: 120_000 }, async () => {
  const { writing } = await seenOnPage();
  assert.ok(writing.supplements.illustrations.some((each) => each.name === "Sales by region"), JSON.stringify(writing.supplements.illustrations));
});

// L6-6
test("display: contents の祖先は、文字の切れを調べるときに飛ばす。その外の overflow で切れた文字を拾う", async () => {
  const clipped = await withPage({ url: `${origin}/lo6-contents-clip.html`, viewport: { width: 1280, height: 720 } }, async (page) => {
    await page.evaluate(() => window.__kikori.collectText(100));
    const measured = await page.evaluate(() => window.__kikori.measureText());
    const ids = await page.evaluate(() => window.__kikori.textElements.map((el) => el.id));
    return Object.fromEntries(ids.map((id, i) => [id, measured[i]!.clipped]));
  });
  assert.equal(clipped["cut"], true);
  assert.equal(clipped["fits"], false);
});
