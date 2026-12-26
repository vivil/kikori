import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";

const fixtures = new URL("../../test/fixtures/", import.meta.url);
let server: Server;
let base = "";
let writes = 0;

before(async () => {
  server = createServer((req, res) => {
    if (req.method !== "GET") {
      writes++;
      res.writeHead(204).end();
      return;
    }
    void readFile(new URL("lo5-keyboard-post.html", fixtures)).then((body) => res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => new Promise<void>((resolve) => server.close(() => resolve())));

test("キーボードの検査: フォーカスを受けたページがサーバーへ書き込もうとしても、GET 以外の要求は止める", async () => {
  writes = 0;
  const result = await checkKeyboardFocus({ url: `${base}/` });
  assert.ok(result.data && (result.data as { sequence: { selector: string }[] }).sequence.some((each) => each.selector === "#save"), "書き込む部品にフォーカスが届いている");
  assert.equal(writes, 0);
});
