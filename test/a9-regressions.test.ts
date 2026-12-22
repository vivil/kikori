import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { checkAxe } from "../packages/core/src/web/checks/axe.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { takeSnapshot } from "../packages/core/src/web/checks/site.js";
import { STATE_TOGGLE_NAME } from "../packages/core/src/web/riskyLinks.js";

const fixtures = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../test/fixtures");
const fixture = (name: string): string => pathToFileURL(path.join(fixtures, name)).href;

test("1.4.10: content-visibility: auto の要素そのものからはみ出した文字も、切り取られているおそれとして要確認にする", async () => {
  const result = await checkReflow({ url: fixture("a9-reflow-own-skipped.html") });
  const cut = result.findings.find((f) => f.sc.id === "1.4.10" && f.selector === "#address");
  assert.equal(cut?.severity, "review", JSON.stringify(result.findings));
  assert.equal(cut?.details?.paintClipped, true);
});

test("1.4.10: 書字の向きは、本文ではなく、実際にスクロールする入れ物で決める", async () => {
  const result = await checkReflow({ url: fixture("a9-reflow-ltr-shell.html") });
  const found = result.findings.filter((f) => f.sc.id === "1.4.10");
  assert.ok(found.some((f) => f.selector === "#address"), JSON.stringify(found));
  assert.ok(!found.some((f) => f.message.includes("見えている要素に、端からはみ出したものはない")), JSON.stringify(found));
});

test("1.3.5: 語をつないだ名前の欄も、利用者の情報の欄として見分ける", async () => {
  const result = await checkPresentation({ url: fixture("a9-purpose-compounds.html"), motion: false });
  const hints = Object.fromEntries(result.findings.filter((f) => f.sc.id === "1.3.5").map((f) => [f.selector.slice(1), f.details?.hint]));
  assert.deepEqual(hints, {
    forename: "name",
    signed: "name",
    profileName: "name",
    typed: "name",
    telno: "tel",
    telefon: "tel",
    usertel: "tel",
    eMail: "email",
    eMailAddress: "email",
    logIn: "username",
    txtccnumber: "cc-number",
  });
});

test("3.2.4、3.2.6: ページ全体を包む main の中のフッターも、繰り返し現れるリンクに数える", async () => {
  const snapshot = await takeSnapshot({ url: fixture("a9-site-wrapped-footer.html") });
  const repeated = snapshot.repeatedLinks.map((link) => new URL(link.href).pathname);
  assert.deepEqual(repeated, ["/about", "/contact.html", "/terms.html"]);
  assert.deepEqual(snapshot.repeatedLinks.map((link) => link.region), ["header", "footer", "footer"]);
  assert.deepEqual(snapshot.helpLinks.map((href) => new URL(href).pathname), ["/contact.html"]);
});

test("3.2.4、3.2.6: 区分の中の見出しの header は、画面に固定したヘッダーや、header のないナビがあっても、ページのバナーとみなさない", async () => {
  const fixed = await takeSnapshot({ url: fixture("a9-site-fixed-header.html") });
  assert.deepEqual(fixed.repeatedLinks.map((link) => `${link.region}:${new URL(link.href).pathname}`), ["header:/", "nav:Main:/pricing", "footer:/terms"]);
  const plain = await takeSnapshot({ url: fixture("a9-site-nav-only.html") });
  assert.deepEqual(plain.repeatedLinks.map((link) => `${link.region}:${new URL(link.href).pathname}`), ["nav:Main:/pricing"]);
});

test("3.2.6: 問い合わせのフォルダーの中の入力ページは、ヘルプへの案内に数える", async () => {
  const snapshot = await takeSnapshot({ url: fixture("a9-site-help-forms.html") });
  assert.deepEqual(snapshot.helpLinks.map((href) => new URL(href).pathname), ["/contact/form.html", "/inquiry/contact/input.php"]);
});

test("2.4.3、4.1.2: 独自の command を持つボタンが開く内容も、調べていないと伝える", async () => {
  const result = await checkAxe({ url: fixture("a9-command-custom.html") });
  assert.deepEqual((result.unexamined ?? []).map((gap) => gap.id).sort(), ["2.4.3", "4.1.2"]);
  assert.ok(result.unexamined?.every((gap) => gap.what.includes("1 個") && !gap.what.includes("--states")), JSON.stringify(result.unexamined));
});

test("押すと状態が変わるボタンの名前は、取り消しや、すでに済んだ言い方でも見分ける", () => {
  for (const name of ["Follow", "Unfollow", "Following", "Favourited", "Unmute", "Unlike", "Unpin", "Subscribed", "Starred"]) assert.ok(STATE_TOGGLE_NAME.test(name), name);
  for (const name of ["Followers", "Likely causes", "Starting out", "Pinned posts", "Following feed", "Pinterest", "Commute", "Startup guide"]) assert.ok(!STATE_TOGGLE_NAME.test(name), name);
});
