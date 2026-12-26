import assert from "node:assert/strict";
import { test } from "node:test";
import { collectListeners } from "../packages/core/src/web/listeners.js";
import { withPage } from "../packages/core/src/web/page.js";
import { fixture, fixtures } from "./helpers/support.js";

async function listenersOf(name: string, wait?: string) {
  return withPage({ url: fixture(name), viewport: { width: 1280, height: 720 }, ...(wait ? { waitForSelector: wait } : {}) }, async (page) => {
    await page.waitForTimeout(300);
    return collectListeners(page, TYPES);
  });
}

const TYPES = ["click", "keydown", "pointerdown", "touchstart", "touchend"];

test("R5-01: 本物の React の根の処理を React 自身のものと見分け、根の要素の処理にしない", async () => {
  const report = await listenersOf("frameworks/react.html", "#ready");
  assert.equal(report.delegated, true);
  assert.deepEqual(report.listeners.filter((l) => l.selector === "#app"), [], JSON.stringify(report.listeners));
});

test("R5-01: React をまねた根で、React の処理だけを除き、ページが根に付けた keydown は残す", async () => {
  const report = await listenersOf("a6-react-root-keys.html");
  assert.equal(report.delegated, true);
  assert.deepEqual(report.listeners.filter((l) => l.selector === "#root"), [{ type: "keydown", selector: "#root" }]);
});
