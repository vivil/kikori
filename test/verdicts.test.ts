import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { auditPage, type AuditResult } from "../packages/core/src/web/checks/audit.js";
import { checkAxe, readAxeResults } from "../packages/core/src/web/checks/axe.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { configure, getSettings } from "../src/config.js";
import { startFixtureServer } from "./helpers/fixture-server.js";
import { failure } from "../packages/core/src/findings.js";

// ポップアップやページの移動は、http で配信したページで試す。file: のページとは、要求の流れ方が違うため。
const fixtures = new URL("../../test/fixtures/", import.meta.url);
const original = getSettings();
let server: Server;
let base: string;

before(async () => {
  ({ server } = await startFixtureServer(fixtures));
  const { port } = server.address() as AddressInfo;
  base = `http://127.0.0.1:${port}/`;
  configure({ ...original, lang: "ja", allowedHosts: [`127.0.0.1:${port}`] });
});

after(() => {
  configure(original);
  server.close();
});

const status = (result: AuditResult, id: string): string | undefined => result.criteria.find((c) => c.id === id)?.status;

test("読み込みと同時に新しいウィンドウが開いても、検査は落ちずに最後まで終わる", async () => {
  const result = await auditPage({ url: `${base}popup-on-load.html`, level: "AAA" });
  assert.ok(result.criteria.length > 0);
  assert.equal(status(result, "3.2.5"), "fail");
});

test("利用者の操作なしに開いたウィンドウを、3.2.5 の不適合として報告する", async () => {
  const result = await checkInteraction({ url: `${base}popup-on-load.html` });
  const found = result.findings.filter((f) => f.sc.id === "3.2.5" && f.severity === "fail");
  assert.equal(found.length, 1);
  assert.match(String(found[0]!.details?.["opened"]), /popup-target\.html/);
  // 読み込んですぐにウィンドウを開くことは、3.2.1 の失敗例 F52 にもあたる。
  assert.ok(result.findings.some((f) => f.sc.id === "3.2.1" && f.severity === "fail"));
  assert.ok(result.findings.some((f) => f.sc.id === "2.2.4" && f.severity === "review"));
});

test("history.pushState で URL だけが変わる操作は、ページの移動として扱わず、要確認にとどめる", async () => {
  const result = await checkInteraction({ url: `${base}select-pushstate.html` });
  const onInput = result.findings.filter((f) => f.sc.id === "3.2.2").map((f) => `${f.severity}:${f.selector}`);
  assert.deepEqual(onInput, ["review:#sort"]);
  assert.equal(result.findings.filter((f) => f.sc.id === "3.2.1").length, 0);
  assert.ok(result.checked.includes("3.2.2"));
});

test("新しいウィンドウで開くと示していない target=_blank のリンクだけを、3.2.5 の要確認にする", async () => {
  const result = await checkInteraction({ url: `${base}new-window-links.html` });
  const flagged = result.findings.filter((f) => f.sc.id === "3.2.5").map((f) => `${f.severity}:${f.selector}`);
  // #opener はスクリプトで窓を開くボタン。この検査は押さないので、判定しない (要確認がないことを正しいとはしない)。
  assert.deepEqual(flagged.filter((each) => !each.endsWith(":#opener")), ["review:#unwarned"]);
  // 押さないので、#opener を不適合にしてはいけない。
  assert.ok(!flagged.includes("fail:#opener"), JSON.stringify(flagged));
});

test("新しいウィンドウを開かないページでは、3.2.5 の指摘を出さない", async () => {
  const result = await checkInteraction({ url: `${base}same-window-links.html` });
  assert.equal(result.findings.filter((f) => f.sc.id === "3.2.5").length, 0);
});

test("フォーカスでページが移動しても、操作の検査は続き、3.2.1 の不適合として報告する", async () => {
  const result = await checkInteraction({ url: `${base}focus-navigates.html` });
  assert.ok(result.findings.some((f) => f.sc.id === "3.2.1" && f.severity === "fail" && f.selector === "#q"));
  // 移動したあとも、残りの検査を続けている。フォーカスで移動した欄 (#q) は値を変えて試せていないので、3.2.2 は確かめたことにしない。
  assert.ok(!result.checked.includes("3.2.2"));
  assert.ok(result.notes?.some((note) => note.includes("3.2.2") && note.includes("フォーカス")));
  assert.ok(result.checked.includes("1.4.13"));
});

test("フォーカスでページが移動した欄のあとも、残りの欄の値を変えて試す", async () => {
  const result = await checkInteraction({ url: `${base}focus-navigates-then-select.html` });
  assert.ok(result.findings.some((f) => f.sc.id === "3.2.1" && f.severity === "fail" && f.selector === "#q"));
  // #q より後の #area まで試したので、#area の 3.2.2 の指摘がある。
  assert.ok(result.findings.some((f) => f.sc.id === "3.2.2" && f.selector === "#area"), JSON.stringify(result.findings.map((f) => `${f.sc.id}:${f.selector}`)));
});

test("フォーカスでページが移動するページでも、audit_page は全基準の結果を返す", async () => {
  const result = await auditPage({ url: `${base}focus-navigates.html`, level: "AA" });
  assert.equal(status(result, "3.2.1"), "fail");
  assert.equal(status(result, "1.4.3"), "no_issue_found");
});

test("フォーカスで移動しないページでは、3.2.1 の不適合を出さない", async () => {
  const result = await checkInteraction({ url: `${base}focus-stays.html` });
  assert.equal(result.findings.filter((f) => f.sc.id === "3.2.1").length, 0);
});

test("file: のページでフォーカスによる移動が起きても、元のページを開き直して続ける", async () => {
  const file = new URL("focus-navigates.html", fixtures).href;
  const result = await checkInteraction({ url: file });
  assert.ok(result.findings.some((f) => f.sc.id === "3.2.1" && f.severity === "fail" && f.selector === "#q"));
  // フォーカスで移動した欄は値を変えて試せていないので、3.2.2 は確かめたことにしない。
  assert.ok(!result.checked.includes("3.2.2"));
});

test("axe のルールが対象外なだけでは、達成基準を「該当なし」にしない", async () => {
  const result = await auditPage({ url: `${base}axe-out-of-scope.html`, level: "AAA" });
  for (const id of ["1.4.1", "2.1.3", "2.2.1", "2.2.4", "3.2.5", "3.3.2", "1.4.2", "2.4.4", "2.5.8"]) {
    assert.notEqual(status(result, id), "inapplicable", id);
  }
});

test("ルールの対象と達成基準の対象が同じ場合だけ、axe の対象外を達成基準の対象外として使う", async () => {
  const result = await checkAxe({ url: `${base}contrast-high.html`, level: "AAA" });
  assert.deepEqual(
    result.inapplicable?.filter((id) => !["2.4.2", "3.1.1"].includes(id)),
    [],
  );
  // 反対側: 2.4.2 と 3.1.1 のルールが対象外なら、その達成基準は対象外になる。ほかのルール (meta-refresh) の対象外は使わない。
  // HTML の文書では document-title と html-has-lang が対象外になることがないので、結果を作って確かめる。
  const rule = (id: string, tag: string) => ({ id, help: "help", helpUrl: "https://example.com/", tags: ["wcag2a", tag], nodes: [] });
  const inapplicable = [rule("document-title", "wcag242"), rule("html-has-lang", "wcag311"), rule("meta-refresh", "wcag221")];
  const run = readAxeResults({ violations: [], incomplete: [], passes: [], inapplicable }, "AAA", "2.2");
  assert.deepEqual(run.inapplicable, ["2.4.2", "3.1.1"]);
  // HTML でない文書 (SVG など) では、ルールの対象がなくても達成基準を対象外にしない。
  assert.deepEqual(readAxeResults({ violations: [], incomplete: [], passes: [], inapplicable }, "AAA", "2.2", false).inapplicable, []);
});

test("1.4.3 の不適合は、1.4.6 にも不適合として載り、根拠に 1.4.3 を示す", async () => {
  const result = await auditPage({ url: `${base}contrast-low.html`, level: "AAA" });
  assert.equal(status(result, "1.4.3"), "fail");
  const enhanced = result.criteria.find((c) => c.id === "1.4.6")!;
  assert.equal(enhanced.status, "fail");
  assert.deepEqual(enhanced.impliedBy, ["1.4.3"]);
  assert.match(enhanced.note ?? "", /1\.4\.3/);
});

test("1.4.3 を満たす文字では、1.4.6 の結果は axe のとおりで、1.4.3 から載せた不適合はない", async () => {
  const result = await auditPage({ url: `${base}contrast-aa-only.html`, level: "AAA" });
  assert.notEqual(status(result, "1.4.3"), "fail");
  const enhanced = result.criteria.find((c) => c.id === "1.4.6")!;
  assert.equal(enhanced.status, "fail");
  assert.equal(enhanced.impliedBy, undefined);
});

test("目標が AA のときは、上位の達成基準を一覧に加えない", async () => {
  const result = await auditPage({ url: `${base}contrast-low.html`, level: "AA" });
  assert.equal(status(result, "1.4.3"), "fail");
  assert.equal(status(result, "1.4.6"), undefined);
});

test("下位の不適合を上位に載せる表は、条文で確かめた組だけを持ち、上位は下位よりレベルが高い", async () => {
  const { IMPLIED_FAILURES, criterion } = await import("../packages/core/src/criteria.js");
  const rank = { A: 1, AA: 2, AAA: 3 } as const;
  for (const { lower, higher } of IMPLIED_FAILURES) {
    assert.ok(rank[criterion(higher).level] > rank[criterion(lower).level], `${lower} -> ${higher}`);
  }
  // 条文からは決まらない、または反例がある組は含めない。
  const pairs = IMPLIED_FAILURES.map((p) => `${p.lower}>${p.higher}`);
  for (const excluded of ["2.4.7>2.4.13", "2.5.8>2.5.5", "1.2.5>1.2.7", "2.2.1>2.2.3", "3.2.1>3.2.5"]) assert.ok(!pairs.includes(excluded), excluded);
});

test("判断で満たすとされても、下位の不適合が上位に載ると、上位は不適合になり、判断を反映しなかったことを示す", async () => {
  const { summarizeCriteria } = await import("../packages/core/src/web/checks/audit.js");
  const { criterion } = await import("../packages/core/src/criteria.js");
  const failing = {
    check: "axe",
    url: "https://example.com/",
    viewport: { width: 1280, height: 720 },
    summary: { fail: 1, review: 0 },
    findings: [failure({ basis: "read", confirmed: { given: true } }, { sc: criterion("2.1.1"), selector: "#x", message: "keyboard" })],
    checked: ["2.1.1"],
  };
  const summary = summarizeCriteria([failing], "AAA", [{ id: "2.1.3", verdict: "pass", reason: "looks fine" }]);
  const row = summary.criteria.find((c) => c.id === "2.1.3")!;
  assert.equal(row.status, "fail");
  assert.deepEqual(row.impliedBy, ["2.1.1"]);
  assert.match(row.note ?? "", /2\.1\.1/);
  assert.equal(summary.counts.fail, 2);
});

// 失敗例 F40 と F41 は、時間をおいた meta refresh を 2.2.1、2.2.4、3.2.5 の失敗に挙げる。
// 2.2.4 と 3.2.5 は、止める手段があれば失敗にあたらないので、要確認にする。
const refreshFindings = async (name: string, level: "AA" | "AAA" = "AAA"): Promise<string[]> => {
  const result = await checkAxe({ url: `${base}${name}`, level });
  return result.findings.filter((f) => ["2.2.1", "2.2.4", "3.2.5"].includes(f.sc.id)).map((f) => `${f.sc.id} ${f.severity}`).sort();
};

test("時間をおいて読み込み直す meta refresh は、2.2.1 の不適合に加えて、2.2.4 と 3.2.5 の要確認として報告する", async () => {
  assert.deepEqual(await refreshFindings("meta-refresh-reload.html"), ["2.2.1 fail", "2.2.4 review", "3.2.5 review"]);
  const result = await auditPage({ url: `${base}meta-refresh-reload.html`, level: "AAA" });
  assert.equal(status(result, "2.2.1"), "fail");
  for (const id of ["2.2.4", "3.2.5"]) assert.equal(status(result, id), "review", id);
});

test("時間をおいて別のページへ移る meta refresh も、2.2.4 と 3.2.5 の要確認として報告する", async () => {
  assert.deepEqual(await refreshFindings("meta-refresh-redirect.html"), ["2.2.1 fail", "2.2.4 review", "3.2.5 review"]);
});

test("再読み込みを止めるリンクがあるページでは、meta refresh を 2.2.4 と 3.2.5 の不適合にしない", async () => {
  const result = await auditPage({ url: `${base}meta-refresh-with-off-link.html`, level: "AAA" });
  for (const id of ["2.2.4", "3.2.5"]) assert.equal(status(result, id), "review", id);
});

test("meta refresh の 2.2.4 と 3.2.5 の指摘は、あてはまりうる例外を文面で伝え、レベル AA の検査には出さない", async () => {
  const result = await checkAxe({ url: `${base}meta-refresh-reload.html`, level: "AAA" });
  const added = result.findings.filter((f) => ["2.2.4", "3.2.5"].includes(f.sc.id));
  assert.equal(added.length, 2);
  for (const f of added) {
    assert.match(f.message, /F40、F41/);
    assert.match(f.message, /止め/);
    assert.match(f.message, /確かめてください/);
    assert.equal(f.details?.["rule"], "meta-refresh");
  }
  assert.match(added.find((f) => f.sc.id === "2.2.4")?.message ?? "", /緊急/);
  assert.deepEqual(await refreshFindings("meta-refresh-reload.html", "AA"), ["2.2.1 fail"]);
});

// axe-core が meta-refresh のタグに 2.2.4 を加えた場合を、結果を作って確かめる。
test("axe のルールのタグがすでに指している達成基準には、meta refresh の要確認を重ねない", () => {
  const rule = { id: "meta-refresh", help: "help", helpUrl: "https://example.com/", nodes: [{ target: ["meta"], html: "<meta>" }] };
  const read = (tags: string[]): string[] => {
    const run = readAxeResults({ violations: [{ ...rule, tags }], incomplete: [], passes: [], inapplicable: [] }, "AAA", "2.2");
    return run.findings.map((f) => `${f.sc.id} ${f.severity} ${f.message === "help" ? "axe" : "kikori"}`).sort();
  };
  assert.deepEqual(read(["wcag221"]), ["2.2.1 fail axe", "2.2.4 review kikori", "3.2.5 review kikori"]);
  assert.deepEqual(read(["wcag221", "wcag224"]), ["2.2.1 fail axe", "2.2.4 fail axe", "3.2.5 review kikori"]);
  assert.deepEqual(read(["wcag221", "wcag224", "wcag325"]), ["2.2.1 fail axe", "2.2.4 fail axe", "3.2.5 fail axe"]);
});

test("20 時間を超える meta refresh は、2.2.1 の不適合にせず、2.2.4 と 3.2.5 に 1 件ずつ要確認として報告する", async () => {
  // 止める手段がページにあれば失敗にあたらない (3.2.5 の本文、F40 と F41)。kikori は確かめられないので、20 時間以下の場合と同じく要確認にする。
  assert.deepEqual(await refreshFindings("meta-refresh-over-20-hours.html"), ["2.2.4 review", "3.2.5 review"]);
});

test("0 秒の meta refresh と、meta refresh のないページには、2.2.1、2.2.4、3.2.5 の指摘を出さない", async () => {
  for (const name of ["meta-refresh-instant.html", "good.html"]) assert.deepEqual(await refreshFindings(name), [], name);
  const result = await auditPage({ url: `${base}meta-refresh-instant.html`, level: "AAA" });
  for (const id of ["2.2.1", "2.2.4", "3.2.5"]) assert.ok(!["fail", "review"].includes(status(result, id) ?? ""), `${id}: ${status(result, id)}`);
});
