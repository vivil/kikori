import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { checkFormErrors } from "../packages/core/src/web/checks/formErrors.js";
import { collectEvidence, type EvidenceResult } from "../packages/core/src/web/evidence.js";
import type { FormReport } from "../packages/core/src/web/forms.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";

// 判断材料 (evidence.ts) とフォームの試行 (forms.ts) の、2 回目の監査で見つかった誤りを直したことを確かめる。

const fixtures = new URL("../../test/fixtures/", import.meta.url);

let server: Server;
let origin: string;
/** サーバーが受けた要求のパスと問い合わせ。リンク先を開いたかどうかを確かめる。 */
const requests: string[] = [];
before(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    requests.push(url.pathname + url.search);
    try {
      const body = await readFile(new URL(`.${url.pathname}`, fixtures));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
    } catch {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><html lang="en"><title>${url.pathname}</title><main><h1>${url.pathname}</h1></main></html>`);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());
beforeEach(() => {
  requests.length = 0;
});

const evidenceOf = (result: EvidenceResult, id: string): Record<string, unknown> => result.items.find((item) => item.id === id)!.evidence;

test("A2-1: 配信停止、解約、ログオフ、cancel、cart のようなリンクは、2.4.4 と 2.4.9 でも 2.4.2 でも開かない", async () => {
  const result = await collectEvidence({ url: `${origin}/a2-ev-risky-links.html`, criteria: ["2.4.2", "2.4.4", "2.4.9"], screenshot: false });
  const opened = requests.filter((path) => path !== "/a2-ev-risky-links.html" && path !== "/favicon.ico");
  // 危なくないリンク (About us) だけを、タイトルを比べるために開く。
  assert.deepEqual(opened, ["/about"]);
  for (const id of ["2.4.4", "2.4.9"]) {
    const evidence = evidenceOf(result, id);
    assert.deepEqual([...(evidence.destinationsNotOpened as string[])].sort(), [`${origin}/mail/stop?u=1`, `${origin}/mail/stop?u=2`], id);
    assert.equal("openedDestinations" in evidence, false, id);
  }
  assert.deepEqual(
    (evidenceOf(result, "2.4.2").otherPagesOnSite as { url: string }[]).map((page) => page.url),
    [`${origin}/about`],
  );
});

test("A2-2: role が presentation か none でも、aria-label か aria-labelledby のある画像は、リンクの名前になる", async () => {
  const result = await collectEvidence({ url: `${origin}/a2-ev-presentation-name.html`, criteria: ["1.1.1", "2.4.4"], screenshot: false });
  const names = Object.fromEntries((evidenceOf(result, "2.4.4").links as { selector: string; name: string }[]).map((link) => [link.selector, link.name]));
  assert.equal(names["#home"], "Home");
  assert.equal(names["#help"], "Help");
  // 名前のない装飾の画像は、これまでどおり名前に足さない。
  assert.equal(names["#deco"], "Contact");
  type Image = { selector: string; exposure: string; name: string | null; linkOrButton: string | null; linkOrButtonNameFrom?: string };
  const images = Object.fromEntries((evidenceOf(result, "1.1.1").images as Image[]).map((image) => [image.selector, image]));
  assert.deepEqual([images["#home-img"]!.exposure, images["#home-img"]!.name, images["#home-img"]!.linkOrButton, images["#home-img"]!.linkOrButtonNameFrom], ["exposed", "Home", "Home", "image-alternative"]);
  assert.deepEqual([images["#help-img"]!.exposure, images["#help-img"]!.name, images["#help-img"]!.linkOrButton, images["#help-img"]!.linkOrButtonNameFrom], ["exposed", "Help", "Help", "image-alternative"]);
  assert.deepEqual([images["#deco-img"]!.exposure, images["#deco-img"]!.linkOrButton, images["#deco-img"]!.linkOrButtonNameFrom], ["decorative-by-author", "Contact", "text"]);
});

async function formsOf(file: string): Promise<FormReport[]> {
  const original = getWebSettings();
  setWebSettings({ ...original, experimental: ["form-errors"] });
  try {
    const result = await checkFormErrors({ url: `${origin}/${file}` });
    return result.data?.forms as FormReport[];
  } finally {
    setWebSettings(original);
  }
}

test("A2-3a: フォーカスやホバーだけで見えた文章を、送信で現れた文章に数えない", async () => {
  const forms = await formsOf("a2-forms-focus-hint.html");
  const report = forms.find((each) => each.selector === "#join")!;
  assert.ok(report.attempts.length > 0);
  for (const attempt of report.attempts) {
    assert.equal(attempt.outcome, "handled-by-script", attempt.attempt);
    assert.equal(attempt.focusMovedTo, "#nick", attempt.attempt);
    assert.deepEqual(
      attempt.appeared.map((each) => [each.text, each.field]),
      [["Enter a nickname of three or more small letters", "#nick"]],
      attempt.attempt,
    );
  }
});

test("A2-3b: フォームの前に隠れた要素が多くても、class で表示されたフォームのエラーを現れた文章に数える", async () => {
  const forms = await formsOf("a2-forms-big-menu.html");
  const report = forms.find((each) => each.selector === "#contact")!;
  assert.ok(report.attempts.length > 0);
  for (const attempt of report.attempts) {
    assert.deepEqual(
      attempt.appeared.map((each) => each.text),
      ["Enter an email address such as name@example.com"],
      attempt.attempt,
    );
  }
});
