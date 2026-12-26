import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { CheckResult } from "../packages/core/src/types.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { withPage } from "../packages/core/src/web/page.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const of = (result: CheckResult, id: string, selector?: string) => result.findings.filter((f) => f.sc.id === id && (selector === undefined || f.selector === selector));
const shown = (result: CheckResult, id: string): string => JSON.stringify(of(result, id).map((f) => [f.severity, f.selector, f.message.slice(0, 100)]));

// 音のファイルを遅らせて返すために、フィクスチャーを HTTP で配る。?delay=ミリ秒 で応答を遅らせる。
const root = fileURLToPath(new URL("../../test/fixtures/", import.meta.url));
let server: Server;
let base: string;
before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const name = url.pathname.replace(/^\/+/, "");
    const delay = Number(url.searchParams.get("delay") ?? "0");
    const timer = setTimeout(() => {
      try {
        if (name.includes("..") || !name.startsWith("a7-")) throw new Error("not served");
        const body = readFileSync(root + name);
        res.writeHead(200, { "content-type": name.endsWith(".wav") ? "audio/wav" : "text/html; charset=utf-8", "content-length": body.length });
        res.end(body);
      } catch {
        res.writeHead(404);
        res.end();
      }
    }, delay);
    timer.unref();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server?.closeAllConnections();
  server?.close();
});

test("R4-04: shadow root の中の文字も、host の祖先の overflow で切れたことを見つける", async () => {
  const measured = await withPage({ url: fixture("a7-shadow-clip.html"), viewport: { width: 1280, height: 720 } }, (page) =>
    page.evaluate(() => {
      window.__kikori.collectText(100);
      return window.__kikori.measureText().map((m, i) => [window.__kikori.textElement(i)!.id, m.clipped]);
    }),
  );
  assert.deepEqual(measured, [
    ["light", true],
    ["inner", true],
  ]);
});

test("R4-04: shadow root をまたぐ親子の文字は、light DOM の親子と同じく、重なりに数えない", async () => {
  const pairs = await withPage({ url: fixture("a7-shadow-overlap.html"), viewport: { width: 1280, height: 720 } }, (page) =>
    page.evaluate(() => {
      window.__kikori.collectText(100);
      const ids = window.__kikori.textElements.map((el) => el.id);
      return window.__kikori.overlappingPairs().map((pair) => pair.split(":").map((i) => ids[Number(i)]).join(":"));
    }),
  );
  assert.deepEqual(pairs, []);
});

test("R4-05: 自身に opacity: 0 を持つ display: contents の文字は、描かれるので見える文字として集める", async () => {
  const count = await withPage({ url: fixture("a7-contents-opacity-self.html"), viewport: { width: 1280, height: 720 } }, (page) => page.evaluate(() => window.__kikori.collectText(100)));
  assert.equal(count, 1);
});

test("R4-07: 読み込みに少し時間のかかる、止められない繰り返しの音は、不適合のままにする", async () => {
  const result = await checkPresentation({ url: `${base}/a7-slow-audio.html`, motion: false });
  const audio = of(result, "1.4.2");
  assert.ok(audio.some((f) => f.selector === "#endless" && f.severity === "fail"), shown(result, "1.4.2"));
});

test("R4-07: 待っても読み込みが終わらない音は、読み込めなかった音とは書かず、要確認にする", async () => {
  const result = await checkPresentation({ url: `${base}/a7-stalled-audio.html`, motion: false });
  const audio = of(result, "1.4.2", "#endless");
  assert.ok(audio.length === 1 && audio[0]!.severity === "review", shown(result, "1.4.2"));
  assert.ok(!audio[0]!.message.includes("読み込めていません"), audio[0]!.message);
  assert.ok(audio[0]!.message.includes("読み込みが終わっていません"), audio[0]!.message);
});
