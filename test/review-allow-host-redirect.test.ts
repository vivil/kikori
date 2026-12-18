import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { checkAxe } from "../packages/core/src/web/checks/axe.js";
import { configure, getSettings } from "../src/config.js";

// --allow-host の制限は、転送の 1 歩ずつにも効く。許可していないホストへは、要求を 1 つも送らない。
// iframe は、同じホストのものだけを許す (--allow-frame-host self)。
const fixture = (name: string): string => readFileSync(new URL(`../../test/fixtures/${name}`, import.meta.url), "utf8");
const original = getSettings();
let allowed: Server;
let other: Server;
let base: string;
let away: string;
/** 許可していないホストに届いた要求 */
const reached: string[] = [];

before(async () => {
  other = createServer((req, res) => {
    reached.push(req.url ?? "");
    if (req.url === "/back") return void res.writeHead(302, { location: `${base}/final` }).end();
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end("<!doctype html><title>Other</title><p>Other host</p>");
  });
  await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
  away = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
  const pages: Record<string, string> = {
    "/final": "rv-page-redirect.html",
    "/image-page": "rv-page-redirect-image.html",
    "/frame-page": "rv-page-redirect-frame.html",
    "/script-page": "rv-page-redirect-script.html",
  };
  const moves: Record<string, () => string> = {
    "/start": () => `${away}/back`,
    "/hop": () => "/final",
    "/image": () => "/image-2",
    "/image-2": () => `${away}/image`,
    "/frame": () => `${away}/frame`,
    "/away": () => `${away}/away`,
  };
  allowed = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0]!;
    const move = moves[path];
    if (move) return void res.writeHead(302, { location: move() }).end();
    const page = pages[path];
    if (!page) return void res.writeHead(404, { "content-type": "text/plain" }).end("missing");
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(fixture(page));
  });
  await new Promise<void>((resolve) => allowed.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(allowed.address() as AddressInfo).port}`;
  configure({ ...original, lang: "ja", allowedHosts: [new URL(base).host], allowedFrameHosts: ["self"] });
});

after(async () => {
  configure(original);
  await new Promise((resolve) => allowed.close(resolve));
  await new Promise((resolve) => other.close(resolve));
});

const refused = (error: unknown): boolean => error instanceof Error && error.message.includes(new URL(away).host);

test("転送と --allow-host: ページの転送が許可していないホストを通るなら、そのホストへ要求を送らず、結果を返さない", async () => {
  reached.length = 0;
  await assert.rejects(() => checkAxe({ url: `${base}/start` }), refused);
  assert.deepEqual(reached, []);
});

test("転送と --allow-host: 画像の読み込みが、2 歩めで許可していないホストへ転送されても、そのホストへ要求を送らない", async () => {
  reached.length = 0;
  // 送る前に止めるので、直接止めた読み込みと同じく、結果は返して補足に書く。
  const result = await checkAxe({ url: `${base}/image-page` });
  assert.equal(result.check, "axe");
  assert.ok((result.notes ?? []).some((note) => note.includes(new URL(away).host)), JSON.stringify(result.notes));
  assert.deepEqual(reached, []);
});

test("転送と --allow-host: iframe の読み込みが許可していないホストへ転送されても、そのホストへ要求を送らない", async () => {
  reached.length = 0;
  await assert.rejects(() => checkAxe({ url: `${base}/frame-page` }), refused);
  assert.deepEqual(reached, []);
});

test("転送と --allow-host: 読み込みのあとのスクリプトによる移動が転送されても、そのホストへ要求を送らない", async () => {
  reached.length = 0;
  await assert.rejects(() => checkAxe({ url: `${base}/script-page` }), refused);
  assert.deepEqual(reached, []);
});

test("転送と --allow-host: 許可したホストの中だけの転送は、これまでどおり検査する", async () => {
  reached.length = 0;
  const result = await checkAxe({ url: `${base}/hop` });
  assert.equal(result.check, "axe");
  assert.equal(result.findings.filter((finding) => finding.severity === "fail").length, 0);
  assert.deepEqual(reached, []);
});
