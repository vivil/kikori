import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import type { Finding } from "../packages/core/src/types.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { configure, getSettings } from "../src/config.js";

const original = getSettings();
const brief = (findings: Finding[]): string[] => findings.map((f) => `${f.selector}:${f.severity}`).sort();

/** 検査が押してはいけない要素を押したときに、ページが知らせてくる先 */
let server: Server;
let base: string;
const beacons: string[] = [];

before(async () => {
  configure({ ...original, lang: "ja" });
  server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/a5b-beacon") {
      beacons.push(url.search);
      response.writeHead(204).end();
      return;
    }
    if (url.pathname === "/a5b-shadow-drag.html") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(readFileSync(new URL("../../test/fixtures/a5b-shadow-drag.html", import.meta.url)));
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  configure(original);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("H-02: shadow root の中のつまみの代わりに、light DOM の要素を押さない (2.5.7)", async () => {
  beacons.length = 0;
  const result = await checkInteraction({ url: `${base}/a5b-shadow-drag.html` });
  assert.deepEqual(beacons, [], "light DOM の要素を押した");
  // light DOM の要素を名指す指摘はない。
  assert.deepEqual(result.findings.filter((f) => f.selector === "div > span" || f.selector.startsWith("#first")).map((f) => f.selector), []);
  // つまみを調べられなかったなら 2.5.7 を確かめたことにせず、調べたならつまみを名指す。
  const onThumb = result.findings.filter((f) => f.sc.id === "2.5.7" && f.selector.includes(" >> "));
  assert.ok(!result.checked.includes("2.5.7") || onThumb.length > 0, JSON.stringify({ checked: result.checked, findings: brief(result.findings) }));
});
