import assert from "node:assert/strict";
import { test } from "node:test";
import { takeSnapshot } from "../packages/core/src/web/checks/site.js";

const fixtures = new URL("../../test/fixtures/", import.meta.url);
const fixture = (name: string): string => new URL(name, fixtures).href;

test("着いた先: 読み込みのときにスクリプトが URL を書き換えても、転送とみなさず、読み込んだ文書の URL を着いた先にする", async () => {
  const url = fixture("lo5-replace-at-load.html");
  const snapshot = await takeSnapshot({ url });
  assert.equal(snapshot.landedAt, url);
});
