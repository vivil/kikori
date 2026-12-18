import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { checkLinkPurpose } from "../packages/core/src/web/checks/links.js";

const fixtures = new URL("../../test/fixtures/", import.meta.url);
let server: Server;
let origin: string;
/** md3-site-flaky.html を返した回数。2 回目からはエラーで答える。 */
let flakyServed = 0;

before(async () => {
  server = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    if (path === "/md3-site-flaky.html" && ++flakyServed > 1) {
      res.writeHead(500, { "content-type": "text/plain" }).end("broken");
      return;
    }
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

test("2.4.9: アクセシブルな名前が決まった文言のときだけ指摘する", async () => {
  const result = await checkLinkPurpose({ url: at("md3-links-generic.html") });
  const of = (selector: string) => result.findings.filter((f) => f.selector === selector && f.sc.id === "2.4.9");
  assert.equal(of("#bare")[0]?.severity, "fail");
  assert.deepEqual(of("#labelled"), []);
  assert.deepEqual(of("#labelledby"), []);
  assert.deepEqual(of("#hidden-text"), []);
});

test("2.4.9: リンクの文言を変える仕組みがありそうなら、不適合にせず要確認にする (F84)", async () => {
  for (const name of ["md3-links-mechanism.html", "md3-links-japanese-mechanism.html"]) {
    const result = await checkLinkPurpose({ url: at(name) });
    const found = result.findings.filter((f) => f.selector === "#short" && f.sc.id === "2.4.9");
    assert.equal(found.length, 1, name);
    assert.equal(found[0]!.severity, "review", name);
    assert.equal(found[0]!.details?.["doubt"], "link-text-mechanism", name);
    assert.ok(typeof found[0]!.details?.["mechanism"] === "string", name);
    // 2.4.4 の判定は変えない。文脈があれば指摘しない。
    assert.ok(!result.findings.some((f) => f.selector === "#short" && f.sc.id === "2.4.4" && f.severity === "fail"), name);
  }
  // リンクの一覧を開くだけの部品は、文言を変える仕組みとはみなさない。
  const plain = await checkLinkPurpose({ url: at("md3-links-no-mechanism.html") });
  const found = plain.findings.filter((f) => f.selector === "#short" && f.sc.id === "2.4.9");
  assert.equal(found.length, 1);
  assert.equal(found[0]!.severity, "fail");
  assert.equal(found[0]!.details?.["doubt"], undefined);
});
