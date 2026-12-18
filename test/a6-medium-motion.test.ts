import assert from "node:assert/strict";
import { test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

test("M-15: scroll-behavior: smooth でも、戻る向きの 2.4.11 の不適合を見逃さない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a6-smooth-header.html") });
  const backward = result.findings.filter((f) => f.sc.id === "2.4.11" && f.severity === "fail" && f.details?.direction === "backward");
  assert.ok(backward.length > 0, JSON.stringify(result.findings.filter((f) => f.sc.id === "2.4.11").map((f) => [f.severity, f.details?.direction, f.details?.text])));
});

test("M-16: scroll-behavior: smooth のページでも、画面の外の明滅を測る", async () => {
  const result = await checkInteraction({ url: fixture("a6-smooth-flash.html") });
  const flashes = result.findings.filter((f) => f.sc.id === "2.3.1" && f.selector === "#neon");
  assert.ok(flashes.some((f) => f.severity === "fail"), JSON.stringify(flashes.map((f) => [f.severity, f.message])));
});
