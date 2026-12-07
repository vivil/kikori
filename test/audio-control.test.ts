import assert from "node:assert/strict";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { configure, getSettings } from "../src/config.js";
import type { CheckResult, Finding } from "../packages/core/src/types.js";

// 動画の音を確かめるには、メディアを HTTP で読める必要がある。file: のページでは確かめられない。
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".webm": "video/webm", ".ogg": "audio/ogg" };
const root = fileURLToPath(new URL("../../test/fixtures/", import.meta.url));
const original = getSettings();
let server: Server;
let base: string;
/** サーバーが受けた要求の URL */
const requested: string[] = [];

before(async () => {
  server = createServer((req, res) => {
    requested.push(req.url ?? "/");
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    const file = root + path.replace(/^\/+/, "");
    if (path.includes("..") || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404);
      res.end();
      return;
    }
    const size = statSync(file).size;
    const headers = { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "accept-ranges": "bytes" };
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
    if (range) {
      const start = Number(range[1]);
      const end = range[2] ? Number(range[2]) : size - 1;
      res.writeHead(206, { ...headers, "content-range": `bytes ${start}-${end}/${size}`, "content-length": end - start + 1 });
      createReadStream(file, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { ...headers, "content-length": size });
    createReadStream(file).pipe(res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  configure({ ...original, lang: "ja" });
});

after(() => {
  configure(original);
  server?.closeAllConnections();
  server?.close();
});

const audio = (result: CheckResult): Finding[] => result.findings.filter((f) => f.sc.id === "1.4.2");

test("1.4.2: 音の入った動画が 3 秒を超えて自動で再生され、止める手段がなければ、不適合にする", async () => {
  const found = audio(await checkPresentation({ url: `${base}/autoplay-video-bad.html` }));
  assert.equal(found.length, 1);
  assert.equal(found[0]!.selector, "#loud");
  assert.equal(found[0]!.severity, "fail");
  assert.equal(found[0]!.details?.seconds, 6);
});

test("1.4.2: 音声トラックのない動画と、無音の動画は、指摘しない", async () => {
  assert.deepEqual(audio(await checkPresentation({ url: `${base}/autoplay-video-silent.html` })), []);
});

test("1.4.2: 3 秒以内に終わる範囲だけを再生する音声は、指摘しない", async () => {
  assert.deepEqual(audio(await checkPresentation({ url: `${base}/autoplay-short.html` })), []);
});

test("1.4.2: ボタンがなくても、音量を変えるスライダーがあれば、不適合にしない", async () => {
  const found = audio(await checkPresentation({ url: `${base}/autoplay-slider.html` }));
  assert.equal(found.length, 1);
  assert.equal(found[0]!.severity, "review");
});

test("1.4.2: リンクがあるページでは、止める手段かどうかを決められないので、理由を添えて確認に回す", async () => {
  const found = audio(await checkPresentation({ url: `${base}/autoplay-link.html` }));
  assert.equal(found.length, 1);
  assert.equal(found[0]!.severity, "review");
  assert.match(found[0]!.message, /リンクや操作部品/);
});

test("1.4.2: リンクも操作部品もスクリプトもないページの音声は、不適合のままにする", async () => {
  const found = audio(await checkPresentation({ url: `${base}/autoplay-bad.html` }));
  assert.equal(found[0]?.severity, "fail");
  assert.equal(found[0]?.selector, "#endless");
});

test("1.4.2: 音を確かめるのは自動で再生される動画だけで、ほかの動画は読み込まない", async () => {
  requested.length = 0;
  const found = audio(await checkPresentation({ url: `${base}/autoplay-video-others.html` }));
  assert.equal(found.length, 1);
  assert.equal(found[0]!.selector, "#loud");
  assert.equal(found[0]!.severity, "fail");
  assert.ok(requested.some((url) => url.endsWith("media/av.webm")));
  assert.ok(!requested.some((url) => url.includes("later")), requested.join(" "));
});
