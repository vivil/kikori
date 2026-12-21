import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { checkExtraReviews } from "../packages/core/src/web/checks/extraReviews.js";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkInteraction, probeCharacterKeys } from "../packages/core/src/web/checks/interaction.js";
import { takeSnapshot } from "../packages/core/src/web/checks/site.js";
import { withPage } from "../packages/core/src/web/page.js";
import type { CheckResult, Finding } from "../packages/core/src/types.js";

const fixtures = new URL("../../test/fixtures/", import.meta.url);
const fixture = (name: string): string => new URL(name, fixtures).href;
const of = (result: CheckResult, sc: string, selector?: string): Finding[] => result.findings.filter((f) => f.sc.id === sc && (selector === undefined || f.selector === selector));

let server: Server;
let origin: string;

before(async () => {
  server = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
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

// L2-1
test("2.4.x: Tab での走査が途中で止まったら、届いていない要素に頼る達成基準をすべて、調べていない範囲に挙げる", { timeout: 120_000 }, async () => {
  const focus = await checkKeyboardFocus({ url: fixture("lo2-focus-cutshort.html"), maxSteps: 3 });
  assert.equal(focus.data?.completedCycle, false);
  assert.deepEqual([...new Set((focus.unexamined ?? []).map((gap) => gap.id))].sort(), ["2.1.1", "2.1.2", "2.4.11", "2.4.12", "2.4.13", "2.4.3", "2.4.7", "3.2.1"]);
  assert.deepEqual(focus.checked, []);
});

// L2-2, L2-4
test("3.2.6: ヘルプへの案内は語として見分け、空の aria-label は名前にしない", async () => {
  const snapshot = await takeSnapshot({ url: `${origin}/lo2-site-help-words.html` });
  const found = snapshot.helpLinks.map((href) => href.replace(`${origin}/`, "")).sort();
  assert.deepEqual(found, ["lo2-site-center.html", "lo2-site-desk.html", "lo2-site-help.html", "lo2-site-questions.html", "lo2-site-reach.html"]);
  // 空の aria-label は無視され、リンクの名前は中の文字になる (accname 1.2)。
  assert.equal(snapshot.repeatedLinks.find((link) => link.href.endsWith("/lo2-site-reach.html"))?.name, "Contact us");
});

// L2-3
test("3.2.1: 描き直しで aria-labelledby の id が変わっても、参照する文字が同じなら同じ部品の複製とみなす", { timeout: 120_000 }, async () => {
  const focus = await checkKeyboardFocus({ url: fixture("lo2-focus-rerender-labelledby.html") });
  const jumps = of(focus, "3.2.1").filter((f) => f.details?.trigger === "focus-jump");
  // 参照する文字まで変わった複製 (#changed-row) だけを、これまでどおり別の部品とみなして、不適合にする。
  assert.equal(jumps.length, 1, JSON.stringify(jumps));
  assert.match(String(jumps[0]?.details?.to), /changed-row/);
  assert.equal(jumps[0]?.severity, "fail");
  assert.equal(jumps[0]?.details?.removed, true);
});

// L2-4
test("2.5.1: 空や空白だけの aria-label のボタンも、中の文字を名前にして近くのボタンに挙げる", { timeout: 120_000 }, async () => {
  const result = await checkInteraction({ url: fixture("lo2-swipe-empty-label.html") });
  const gesture = of(result, "2.5.1", "#swipe");
  assert.equal(gesture[0]?.severity, "review");
  assert.deepEqual(gesture[0]?.details?.controls, ["Previous photo", "Next photo"]);
});

// L2-6
test("2.1.4: 文字キーを試し終えたら、DOM の変化を数える仕掛けを外す", { timeout: 60_000 }, async () => {
  const live = await withPage({ url: `${origin}/lo2-keys-observer.html`, viewport: { width: 800, height: 600 } }, async (page) => {
    const before = await page.evaluate(() => (window as unknown as { liveObservers: Set<unknown> }).liveObservers.size);
    await probeCharacterKeys(page, [], ["a"]);
    const afterProbe = await page.evaluate(() => (window as unknown as { liveObservers: Set<unknown> }).liveObservers.size);
    return { before, afterProbe };
  });
  assert.equal(live.afterProbe, live.before);
});

test("iframe の上限: ちょうど 30 個なら、先頭だけを調べたとは書かず、31 個なら書く", { timeout: 180_000 }, async () => {
  const capped = /iframe は、先頭の 30 個だけを調べました/;
  const thirty = await checkExtraReviews({ url: `${origin}/lo2-frames-30.html` });
  assert.ok(!(thirty.notes ?? []).some((note) => capped.test(note)), JSON.stringify(thirty.notes));
  const thirtyOne = await checkExtraReviews({ url: `${origin}/lo2-frames-31.html` });
  assert.ok((thirtyOne.notes ?? []).some((note) => capped.test(note)), JSON.stringify(thirtyOne.notes));
});
