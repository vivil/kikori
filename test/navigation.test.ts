import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { auditPage, withoutRepeatedMoves, type AuditResult } from "../packages/core/src/web/checks/audit.js";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { SC, summarize, type CheckResult, type Finding, type Severity } from "../packages/core/src/types.js";
import { isNavigationError } from "../packages/core/src/web/page.js";
import { configure, getSettings } from "../src/config.js";
import { startFixtureServer } from "./helpers/fixture-server.js";
import { failure } from "../packages/core/src/findings.js";

// 検査の途中でページが自分から移動する場合を試す。移動の要求は http と file: とで流れ方が違うので、両方で試す。
const fixtures = new URL("../../test/fixtures/", import.meta.url);
const original = getSettings();
let server: Server;
/** 別のオリジンのサーバー。応答を遅らせて、検査の途中で移動が確定するようにする。 */
let elsewhere: Server;
/** elsewhere に届いた要求のパス */
const reachedElsewhere: string[] = [];
let base: string;
let away: string;

before(async () => {
  ({ server } = await startFixtureServer(fixtures));
  elsewhere = createServer((req, res) => {
    reachedElsewhere.push(req.url ?? "");
    setTimeout(() => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end('<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>別のサイト</title></head><body><main><h1>別のサイト</h1></main></body></html>');
    }, 200);
  });
  await new Promise<void>((resolve) => elsewhere.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  base = `http://127.0.0.1:${port}/`;
  // ホスト名が違えば、同じコンピューターでも別のオリジンになる。
  away = `http://localhost:${(elsewhere.address() as AddressInfo).port}/`;
  configure({ ...original, lang: "ja", allowedHosts: [`127.0.0.1:${port}`, new URL(away).host] });
});

after(() => {
  configure(original);
  server.close();
  elsewhere.close();
});

const status = (result: AuditResult, id: string): string | undefined => result.criteria.find((c) => c.id === id)?.status;
const found = (result: CheckResult, sc: string, severity?: Severity): string[] =>
  result.findings.filter((f) => f.sc.id === sc && (severity === undefined || f.severity === severity)).map((f) => f.selector);
const sequence = (result: CheckResult): string[] => (result.data?.["sequence"] as { selector: string }[]).map((s) => s.selector);
const check = (result: AuditResult, name: string): CheckResult => result.results.find((r) => r.check === name)!;
const replaceElsewhere = (): string => `${base}focus-replaces-elsewhere.html?to=${encodeURIComponent(away)}`;

test("フォーカスで別のオリジンへ location.replace するページでも、キーボードの検査は最後まで進む", async () => {
  const result = await checkKeyboardFocus({ url: replaceElsewhere() });
  assert.deepEqual(found(result, "3.2.1", "fail"), ["#q"]);
  assert.match(result.findings.find((f) => f.sc.id === "3.2.1")!.message, new RegExp(`${away} へ移動しようとしました`));
  // 移動は止めているので、その先の要素も調べている。
  assert.deepEqual(sequence(result), ["#top-link", "#q", "#area", "#send"]);
  assert.equal(result.data?.["completedCycle"], true);
  assert.ok(result.checked.includes("2.4.7"));
});

test("行き先が、開いてよいホストに含まれないオリジンでも、同じ結果になる", async () => {
  const settings = getSettings();
  configure({ ...settings, allowedHosts: [new URL(base).host] });
  try {
    const result = await checkKeyboardFocus({ url: replaceElsewhere() });
    assert.deepEqual(found(result, "3.2.1", "fail"), ["#q"]);
    assert.deepEqual(sequence(result), ["#top-link", "#q", "#area", "#send"]);
  } finally {
    configure(settings);
  }
});

test("ページが別のホストから読み込むものは、許可していれば届き、許可していなければ 1 つも届かない", async () => {
  const settings = getSettings();
  const url = `${base}a9-loads-elsewhere.html?to=${encodeURIComponent(away)}`;
  try {
    // 届く場合も確かめる。届かないことだけを見ると、ページがそもそも要求を送っていなくても通ってしまう。
    reachedElsewhere.length = 0;
    await checkKeyboardFocus({ url });
    assert.ok(reachedElsewhere.includes("/image.png") && reachedElsewhere.includes("/data.json"), JSON.stringify(reachedElsewhere));
    configure({ ...settings, allowedHosts: [new URL(base).host] });
    reachedElsewhere.length = 0;
    await checkKeyboardFocus({ url });
    assert.deepEqual(reachedElsewhere, []);
  } finally {
    configure(settings);
  }
});

test("フォーカスで別のオリジンへ移るページでも、audit_page は結果を返し、同じ原因を 2 回数えない", async () => {
  const result = await auditPage({ url: replaceElsewhere(), level: "AA" });
  assert.equal(status(result, "3.2.1"), "fail");
  assert.equal(status(result, "2.4.7"), "no_issue_found");
  const all = result.results.flatMap((r) => r.findings.filter((f) => f.sc.id === "3.2.1").map((f) => `${r.check}:${f.severity}:${f.selector}`));
  assert.deepEqual(all, ["keyboard_focus:fail:#q"]);
});

test("フォーカスを外すと移動する欄は、失敗例 F9 として 3.2.5 の不適合と 3.2.1 の要確認にする", async () => {
  for (const url of [`${base}blur-navigates.html`, new URL("blur-navigates.html", fixtures).href]) {
    const result = await checkKeyboardFocus({ url });
    assert.deepEqual(found(result, "3.2.5", "fail"), ["#q"], url);
    assert.deepEqual(found(result, "3.2.1", "review"), ["#q"], url);
    assert.deepEqual(found(result, "3.2.1", "fail"), [], url);
    assert.equal(result.findings.find((f) => f.sc.id === "3.2.5")?.details?.["technique"], "F9");
    assert.deepEqual(sequence(result), ["#top-link", "#q", "#area", "#send"], url);
    assert.ok(result.checked.includes("2.4.7"), url);
  }
});

test("フォーカスを外すと移動する欄を、操作の検査は 3.2.2 の不適合にしない", async () => {
  const result = await checkInteraction({ url: `${base}blur-navigates.html` });
  assert.deepEqual(found(result, "3.2.5", "fail"), ["#q"]);
  assert.deepEqual(found(result, "3.2.2"), []);
  // 値を変えた処理 (change) は、フォーカスを外した処理 (blur) より先に済んでいる。そこでは移動が始まらなかったので、3.2.2 は確かめている。
  assert.ok(result.checked.includes("3.2.2"));
});

test("フォーカスを外すと移動するページでも、audit_page は結果を返す", async () => {
  const result = await auditPage({ url: `${base}blur-navigates.html`, level: "AAA" });
  assert.equal(status(result, "3.2.5"), "fail");
  assert.equal(status(result, "3.2.1"), "review");
  // 同じ欄の同じ原因は、キーボードの検査の指摘だけが残る。
  assert.deepEqual(found(check(result, "keyboard_focus"), "3.2.5"), ["#q"]);
  assert.deepEqual(found(check(result, "interaction"), "3.2.5"), []);
  assert.deepEqual(found(check(result, "interaction"), "3.2.1"), []);
});

test("フォーカスで読み込み直すページでも、キーボードの検査は最後まで進む", async () => {
  for (const url of [`${base}focus-reloads.html`, new URL("focus-reloads.html", fixtures).href]) {
    const result = await checkKeyboardFocus({ url });
    assert.deepEqual(found(result, "3.2.1", "fail"), ["#q"], url);
    assert.match(result.findings.find((f) => f.sc.id === "3.2.1")!.message, /ページを読み込み直そうとしました/);
    assert.deepEqual(sequence(result), ["#top-link", "#q", "#area", "#send"], url);
  }
});

test("フォーカスで読み込み直すページでも、audit_page は結果を返す", async () => {
  const result = await auditPage({ url: `${base}focus-reloads.html`, level: "AA" });
  assert.equal(status(result, "3.2.1"), "fail");
  assert.equal(status(result, "1.4.3"), "no_issue_found");
  // フォーカスで読み込み直した欄 (#q) は、値を変えて試せていないので、3.2.2 は確かめたことにしない。
  assert.ok(!check(result, "interaction").checked.includes("3.2.2"));
  assert.ok(check(result, "interaction").notes?.some((note) => note.includes("3.2.2") && note.includes("フォーカス")));
});

test("押したときだけ移動するページでは、フォーカスによる移動を報告しない", async () => {
  const url = `${base}click-navigates.html`;
  const focus = await checkKeyboardFocus({ url });
  assert.deepEqual([...found(focus, "3.2.1"), ...found(focus, "3.2.5")], []);
  assert.deepEqual(sequence(focus), ["#top-link", "#q", "#area", "#send", "#next"]);
  const interaction = await checkInteraction({ url });
  assert.deepEqual([...found(interaction, "3.2.1"), ...found(interaction, "3.2.2"), ...found(interaction, "3.2.5")], []);
  assert.ok(interaction.checked.includes("3.2.2"));
  const audit = await auditPage({ url, level: "AAA" });
  assert.equal(status(audit, "3.2.1"), "no_issue_found");
  assert.notEqual(status(audit, "3.2.5"), "fail");
});

test("止められない移動が起きても、キーボードの検査は、移る前に集めた指摘を返す", async () => {
  const result = await checkKeyboardFocus({ url: `${base}focus-moves-unheld.html` });
  // 移動する前に調べた要素の指摘が残っている。
  assert.deepEqual(found(result, "2.4.7", "fail"), ["#plain"]);
  // ページが取り消しを妨げたので、どの処理が移動を始めたのかは分からない。原因を確かめられない移動は、要確認にする。
  assert.equal(found(result, "3.2.1", "review").length, 1);
  assert.deepEqual(found(result, "3.2.1", "fail"), []);
  assert.deepEqual(result.checked, ["3.2.1"]);
  assert.ok((result.notes ?? []).some((note) => /以降の検査を打ち切りました/.test(note)));
});

test("止められない移動が起きるページでも、audit_page は結果を返し、同じ移動を 2 回数えない", async () => {
  const result = await auditPage({ url: `${base}focus-moves-unheld.html`, level: "AA" });
  assert.equal(status(result, "3.2.1"), "review");
  assert.equal(status(result, "2.4.7"), "fail");
  assert.equal(status(result, "1.4.3"), "no_issue_found");
  const all = result.results.flatMap((r) => r.findings.filter((f) => f.sc.id === "3.2.1").map((f) => `${r.check}:${f.severity}`));
  assert.deepEqual(all, ["keyboard_focus:review"]);
});

test("フォーカスで前のページへ戻ろうとする欄は、止めて、その欄を 3.2.1 の不適合にする", async () => {
  const result = await checkKeyboardFocus({ url: `${base}focus-goes-back.html` });
  assert.deepEqual(found(result, "3.2.1", "fail"), ["#q"]);
  assert.deepEqual(sequence(result), ["#top-link", "#q", "#area"]);
  assert.equal(result.data?.["completedCycle"], true);
});

test("フォーカスの処理がタイマーで少しだけ遅らせた移動も、その欄の不適合にし、audit_page では 1 回だけ数える", async () => {
  const result = await auditPage({ url: `${base}focus-moves-later.html`, level: "AA" });
  const all = result.results.flatMap((r) => r.findings.filter((f) => f.sc.id === "3.2.1").map((f) => `${r.check}:${f.severity}:${f.selector}`));
  assert.deepEqual(all, ["keyboard_focus:fail:#q"]);
});

test("フォーカスで URL だけが変わり、文書が替わらないときは、要確認にして走査を続ける", async () => {
  const result = await checkKeyboardFocus({ url: `${base}focus-pushes-state.html` });
  assert.deepEqual(found(result, "3.2.1", "review"), ["#q"]);
  assert.deepEqual(found(result, "3.2.1", "fail"), []);
  assert.deepEqual(sequence(result), ["#top-link", "#q", "#area"]);
  assert.ok(result.checked.includes("2.4.7"));
  // 操作の検査も、値を変えたことのせいにはしない。
  const interaction = await checkInteraction({ url: `${base}focus-pushes-state.html` });
  assert.deepEqual(found(interaction, "3.2.2"), []);
  assert.deepEqual(found(interaction, "3.2.1", "review"), ["#q"]);
});

test("2 回目のフォーカスで移動する欄を、操作の検査は 3.2.2 の不適合にしない", async () => {
  const url = `${base}focus-moves-second-time.html`;
  // 操作の検査は、欄にフォーカスを 1 回だけ移す。
  assert.deepEqual(found(await checkInteraction({ url }), "3.2.2"), []);
  const result = await auditPage({ url, level: "AA" });
  assert.equal(status(result, "3.2.1"), "fail");
  assert.notEqual(status(result, "3.2.2"), "fail");
  assert.deepEqual(found(check(result, "keyboard_focus"), "3.2.1", "fail"), ["#q"]);
});

test("タイマーで始まる移動が欄の操作に重なっても、欄の不適合にしない", async () => {
  const url = `${base}timer-moves-often.html`;
  const interaction = await checkInteraction({ url });
  assert.deepEqual([...found(interaction, "3.2.1", "fail"), ...found(interaction, "3.2.2", "fail"), ...found(interaction, "3.2.5", "fail")], []);
  assert.ok(found(interaction, "3.2.1", "review").length > 0);
  // 文字キーを押したことのせいにもしない。
  assert.deepEqual(found(interaction, "2.1.4"), []);
  const focus = await checkKeyboardFocus({ url });
  assert.deepEqual(found(focus, "3.2.1", "fail"), []);
  assert.equal(found(focus, "3.2.1", "review").length, 1);
  assert.deepEqual(sequence(focus), ["#q", "#area", "#send"]);
});

test("値を変えた処理がフォームを送信するときは、送信が遅れて始まっても 3.2.2 で報告する", async () => {
  const result = await checkInteraction({ url: `${base}change-submits.html` });
  // 欄に結び付いた知らせはないが、欄の近くの文章で知らせているかもしれないので、要確認にする (達成方法 G13)。
  assert.deepEqual(found(result, "3.2.2", "review").sort(), ["#sort", "#stock"]);
});

test("ページのスクリプトが引き受けて、文書を替えずに切り替える移動は、止めない", async () => {
  const result = await checkInteraction({ url: `${base}spa-route.html` });
  assert.deepEqual(found(result, "3.2.2", "fail"), []);
  // URL が変わったことは、これまでどおり要確認にする。
  assert.deepEqual(found(result, "3.2.2", "review"), ["#stock"]);
});

test("ホバーを試す間に止められない移動が起きても、操作の検査は、ほかの結果を返す", async () => {
  const result = await checkInteraction({ url: `${base}hover-moves-unheld.html` });
  assert.ok((result.notes ?? []).some((note) => /ホバーを試している間に、ページが自分から別の文書へ移り、止められませんでした/.test(note)));
  assert.ok(!result.checked.includes("1.4.13"));
  // ページを開き直して、残りの操作を続けている。
  assert.ok(result.checked.includes("3.2.2"));
  assert.ok(result.checked.includes("1.4.11"));
});

test("ページを操作しない検査も、タイマーで始まる移動を止めて、読み込んだページを調べる", async () => {
  const result = await checkPresentation({ url: `${base}timer-moves.html` });
  assert.ok(result.checked.includes("2.5.8"));
  assert.ok((result.notes ?? []).some((note) => /移動は止めて、読み込んだときのページを調べました/.test(note)));
  // 撮り終える前に移ろうとしたページでは、利用者が見る動きを撮れていない。2.2.2 は調べたことにしない。
  assert.ok(!result.checked.includes("2.2.2"));
  assert.ok((result.notes ?? []).some((note) => /2.2.2 は調べた達成基準に数えていません/.test(note)));
});

test("読み込んだあとに 1 回だけ移り直すページでも、audit_page は検査を落とさない", async () => {
  // 移り直すのが、見張りを置く前でも後でも、同じ結果になる。
  for (const delay of [0, 10, 50, 300]) {
    const result = await auditPage({ url: `${base}redirects-once.html?after=${delay}`, level: "AA" });
    assert.equal(status(result, "1.4.3"), "fail", `after=${delay}`);
    assert.equal(status(result, "1.4.10"), "no_issue_found", `after=${delay}`);
    assert.equal(result.notes, undefined, `after=${delay}`);
    for (const each of result.results) assert.notDeepEqual(each.checked, [], `${each.check} after=${delay}`);
  }
});

test("止められない移動で終えられなかった検査は、移動したことを理由に断る", async () => {
  await assert.rejects(checkPresentation({ url: `${base}timer-moves-unheld.html` }), /検査の途中で、ページが自分から別の文書へ移りました/);
});

test("終えられなかった検査があると、audit_page は、ほかの検査の結果を返し、結果の全体に注意を付ける", async () => {
  const result = await auditPage({ url: `${base}timer-moves-unheld.html`, level: "AA" });
  const presentation = check(result, "presentation");
  assert.deepEqual(presentation.checked, []);
  assert.ok((presentation.notes ?? []).some((note) => /移動を止められなかったため、終えられませんでした/.test(note)));
  // 終えられなかった検査は、結果のいちばん上でも分かる。
  assert.ok((result.notes ?? []).some((note) => /presentation/.test(note) && /実際より少ないかもしれません/.test(note)));
  // 終えられなかった検査だけが調べる達成基準は、確かめていないままになる。
  assert.equal(status(result, "2.2.2"), "not_checked");
});

test("読み込むたびに読み込み直すページは、理由を添えて断る", async () => {
  await assert.rejects(auditPage({ url: `${base}reloads-on-load.html`, level: "AA" }), /読み込むたびに自分から別の文書へ移り続けるため、検査を始められませんでした/);
});

test("移動による失敗に数えるのは、移動の途中の問い合わせに返る文言だけ", () => {
  assert.ok(isNavigationError(new Error("page.evaluate: Execution context was destroyed, most likely because of a navigation")));
  assert.ok(!isNavigationError(new TypeError("Cannot read properties of undefined (reading 'navigator')")));
  assert.ok(!isNavigationError(new Error("navigation menu not found")));
});

test("同じ移動を 2 つの検査が違う重さで報告したときは、重いほうを残す", () => {
  const found = (severity: Severity, selector: string, trigger: string, sc = SC.onFocus): Finding => {
    const facts = { sc, selector, message: "", details: { trigger, movedTo: "https://example.com/next" } };
    return severity === "fail" ? failure({ basis: "read", confirmed: { given: true } }, facts) : { ...facts, severity };
  };
  const result = (check: string, findings: Finding[]): CheckResult => ({ check, url: "https://example.com/", viewport: { width: 1280, height: 720 }, summary: summarize(findings), findings, checked: [] });
  const list = (each: CheckResult | null): [string, Severity, string][] => (each?.findings ?? []).map((f) => [f.sc.id, f.severity, f.selector]);

  // 操作の検査のほうが重いときは、キーボードの検査の要確認を除き、不適合を残す。
  const heavier = withoutRepeatedMoves(result("interaction", [found("fail", "#a", "focus")]), result("keyboard_focus", [found("review", "#a", "focus"), found("review", "#b", "focus")]));
  assert.deepEqual(list(heavier.interaction), [["3.2.1", "fail", "#a"]]);
  assert.deepEqual(list(heavier.focus), [["3.2.1", "review", "#b"]]);
  assert.deepEqual(heavier.focus?.summary, { fail: 0, review: 1 });

  // キーボードの検査のほうが重いときと、重さが同じときは、キーボードの検査の指摘を残す。
  const lighter = withoutRepeatedMoves(result("interaction", [found("review", "#a", "focus"), found("fail", "#b", "blur", SC.changeOnRequest)]), result("keyboard_focus", [found("fail", "#a", "focus"), found("fail", "#b", "blur", SC.changeOnRequest)]));
  assert.deepEqual(list(lighter.interaction), []);
  assert.deepEqual(list(lighter.focus), [["3.2.1", "fail", "#a"], ["3.2.5", "fail", "#b"]]);

  // 原因の分からない移動は、行き先で見分ける。原因も達成基準も違う指摘と、移動でない指摘は、そのまま残す。
  const other: Finding = failure({ basis: "read", confirmed: { given: true } }, { sc: SC.onInput, selector: "#c", message: "" });
  const unknown = withoutRepeatedMoves(result("interaction", [found("fail", "#x", "unknown"), found("review", "#a", "blur"), other]), result("keyboard_focus", [found("review", "#y", "unknown"), found("fail", "#a", "focus")]));
  assert.deepEqual(list(unknown.interaction), [["3.2.1", "fail", "#x"], ["3.2.1", "review", "#a"], ["3.2.2", "fail", "#c"]]);
  assert.deepEqual(list(unknown.focus), [["3.2.1", "fail", "#a"]]);

  // キーボードの検査を実行していないときは、何も除かない。
  assert.deepEqual(list(withoutRepeatedMoves(result("interaction", [found("review", "#a", "focus")]), null).interaction), [["3.2.1", "review", "#a"]]);
});
