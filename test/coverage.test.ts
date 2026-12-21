import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { auditPage, summarizeCriteria, type AuditResult, type CriterionRow } from "../packages/core/src/web/checks/audit.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { enableOption, EXPERIMENTAL, getWebSettings, setWebSettings, type Experimental } from "../packages/core/src/web/settings.js";
import type { CheckResult } from "../packages/core/src/types.js";
import { configure, getSettings } from "../src/config.js";

// 実験的な検査だけが見る範囲を、既定の結果がどう伝えるかを確かめる。
const fixtures = new URL("../../test/fixtures/", import.meta.url);
const original = getSettings();
let server: Server;
let base: string;

before(async () => {
  server = createServer((req, res) => {
    const name = new URL(req.url ?? "/", "http://x").pathname.replace(/^\//, "");
    const target = new URL(name, fixtures);
    // フィクスチャの外は出さない。`..` を含む宛先は URL の解決で外を指すので、ここで断る。
    if (!target.href.startsWith(fixtures.href)) {
      res.writeHead(404);
      res.end();
      return;
    }
    readFile(target)
      .then((body) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(body);
      })
      .catch(() => {
        res.writeHead(404);
        res.end();
      });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  base = `http://127.0.0.1:${port}/`;
  configure({ ...original, lang: "ja", allowedHosts: [`127.0.0.1:${port}`], experimental: [] });
});

after(() => {
  configure(original);
  server.close();
});

const row = (result: AuditResult, id: string): CriterionRow => result.criteria.find((c) => c.id === id)!;
/** 補足が、その実験的な検査の名前を挙げているか */
const names = (result: AuditResult, id: string, feature: Experimental): boolean => (row(result, id).note ?? "").includes(`(${enableOption(feature)})`);
/** 補足が実験的な検査を挙げている達成基準の番号 */
const hinted = (result: AuditResult): string[] => result.criteria.filter((c) => (c.note ?? "").includes("--experimental")).map((c) => c.id);

/** 実験的な検査を切り替えて実行し、終わったら元に戻す。 */
async function withExperimental<T>(experimental: Experimental[], run: () => Promise<T>): Promise<T> {
  const settings = getWebSettings();
  setWebSettings({ ...settings, experimental });
  try {
    return await run();
  } finally {
    setWebSettings(settings);
  }
}

test("スクリプトによる明滅は、既定で画面に描かれたコマから測り、2.3.1 の不適合にする", async () => {
  const result = await auditPage({ url: `${base}flash-script-bad.html`, level: "AAA" });
  assert.equal(row(result, "2.3.1").status, "fail");
  assert.ok(!names(result, "2.3.1", "flashes"));

  const interaction = await checkInteraction({ url: `${base}flash-script-bad.html` });
  assert.ok(interaction.findings.some((f) => f.sc.id === "2.3.1" && f.severity === "fail" && f.details?.method === "frames"));
  assert.deepEqual(interaction.unexamined?.filter((u) => u.id === "2.3.1") ?? [], []);
});

test("スクリプトのないページでは、2.3.1 は「問題なし」のままで、実験的な検査の補足も付かない", async () => {
  const result = await auditPage({ url: `${base}coverage-static.html`, level: "AAA" });
  assert.equal(row(result, "2.3.1").status, "no_issue_found");
  assert.equal(row(result, "2.3.1").note, undefined);
  // 操作で始まる動きは CSS だけでも作れるので、2.3.3 の補足だけは、どのページにも付く。
  assert.deepEqual(hinted(result), ["2.3.3"]);
  assert.equal(row(result, "2.3.3").status, "not_checked");
  assert.ok(names(result, "2.3.3", "interaction-motion"));
  // 対象の要素がないことによる推定は、変わらない。
  assert.equal(row(result, "1.2.1").status, "inapplicable");
  assert.equal(row(result, "3.3.1").status, "inapplicable");

  // レベル AA では、補足の付く達成基準がない。
  const aa = await auditPage({ url: `${base}coverage-static.html` });
  assert.deepEqual(hinted(aa), []);
});

test("既定の検査が見ていない範囲があるページでは、その達成基準の補足に、調べられる実験的な検査の名前が入る", async () => {
  const result = await auditPage({ url: `${base}coverage-gaps.html`, level: "AAA" });
  // 既定の検査が何も見ていない達成基準は、未検査 (not_checked) のままにする。
  for (const [id, feature] of [
    ["1.2.1", "media"],
    ["1.2.3", "media"],
    ["1.2.5", "media"],
    ["2.2.1", "time-limits"],
    ["2.3.3", "interaction-motion"],
    ["3.1.6", "ja-reading"],
    ["3.3.1", "form-errors"],
    ["3.3.3", "form-errors"],
    ["3.3.4", "form-errors"],
  ] as const) {
    assert.equal(row(result, id).status, "not_checked", id);
    assert.ok(names(result, id, feature), `${id} ${feature}`);
  }
  // 一部を見ている達成基準は、状態を変えずに、見ていない範囲を補足で伝える。
  for (const [id, feature] of [
    ["1.2.2", "media"],
    ["1.2.4", "media"],
    ["1.3.2", "ja-reading"],
    ["2.1.4", "extra-reviews"],
    ["2.2.2", "extra-reviews"],
    ["2.4.3", "states"],
    ["4.1.2", "states"],
    ["4.1.2", "extra-reviews"],
    ["4.1.3", "form-errors"],
  ] as const) {
    assert.ok(names(result, id, feature), `${id} ${feature}`);
  }
  assert.equal(row(result, "2.2.2").status, "no_issue_found");
  assert.equal(row(result, "2.1.4").status, "no_issue_found");
  // 補足は、検査の結果にも、達成基準と検査の名前の組として入る。
  const presentation = result.results.find((r) => r.check === "presentation")!;
  assert.ok(presentation.unexamined?.some((u) => u.id === "2.2.1" && u.feature === "time-limits"));
});

test("実験的な検査が調べない内容しかないページでは、補足は付かず、該当しないという推定も変わらない", async () => {
  // 欄のないフォームは form-errors が試さない。名前の違う iframe は extra-reviews が比べない。iframe の中は media が調べない。
  // iframe の中にフォームがあるかは見ていないので、3.3.x を該当なしにはしない。
  const result = await auditPage({ url: `${base}coverage-no-gaps.html`, level: "AAA" });
  assert.deepEqual(hinted(result), ["2.3.3"]);
  for (const id of ["3.3.1", "3.3.3", "3.3.4"]) assert.equal(row(result, id).status, "not_checked", id);
  assert.equal(row(result, "4.1.2").note, undefined);
  // iframe の中に動画や音声があるかは分からないので、1.2.1 は未検査 (not_checked) のままにする。media を挙げる補足は付けない。
  assert.equal(row(result, "1.2.1").status, "not_checked");
  assert.equal(row(result, "1.2.1").note, undefined);
  assert.ok(result.results.every((r) => (r.unexamined ?? []).every((u) => u.feature === "interaction-motion")));

  // form-errors を有効にしても、3.3.1 の状態は同じになる。
  const tried = await withExperimental(["form-errors"], () => auditPage({ url: `${base}coverage-no-gaps.html`, level: "AAA" }));
  assert.equal(row(tried, "3.3.1").status, row(result, "3.3.1").status);
});

test("media を有効にしていても、media に false を渡した呼び出しでは、調べていないことが補足に入る", async () => {
  const skipped = await withExperimental(["media"], () => auditPage({ url: `${base}coverage-gaps.html`, level: "AAA", media: false }));
  for (const id of ["1.2.1", "1.2.2", "1.2.4", "1.2.5"]) assert.match(row(skipped, id).note ?? "", /media に false/, id);

  const looked = await withExperimental(["media"], () => auditPage({ url: `${base}coverage-gaps.html`, level: "AAA" }));
  for (const id of ["1.2.1", "1.2.2", "1.2.4", "1.2.5"]) assert.doesNotMatch(row(looked, id).note ?? "", /media/, id);
});

test("実験的な検査を有効にすると、その検査を挙げる補足は付かない", async () => {
  const all = EXPERIMENTAL.filter((name) => name !== "site-scope");
  const result = await withExperimental([...all], () => auditPage({ url: `${base}coverage-gaps.html`, level: "AAA" }));
  assert.deepEqual(hinted(result), []);
  assert.ok(result.results.every((r) => (r.unexamined ?? []).length === 0));

  // 1 つだけ有効にしたときは、その検査の補足だけが消える。
  const flashes = await withExperimental(["flashes"], () => auditPage({ url: `${base}flash-script-ok.html`, level: "AAA" }));
  assert.equal(row(flashes, "2.3.1").status, "no_issue_found");
  assert.ok(!names(flashes, "2.3.1", "flashes"));
  assert.ok(names(flashes, "2.2.1", "time-limits"));
});

test("あるページで該当しないと推定しても、別のページに見ていない範囲があれば、該当しないとは言わない", () => {
  const page = (url: string, extra: Partial<CheckResult>): CheckResult => ({
    check: "presentation",
    url,
    viewport: { width: 1280, height: 720 },
    summary: { fail: 0, review: 0 },
    findings: [],
    checked: [],
    ...extra,
  });
  const what = "フォームを送信したときのエラーの示し方は調べていません。";
  const noForms = page("https://example.com/a", { inapplicable: ["3.3.1"] });
  const withForms = page("https://example.com/b", { unexamined: [{ id: "3.3.1", feature: "form-errors", what }] });

  const mixed = summarizeCriteria([noForms, withForms], "AA").criteria.find((c) => c.id === "3.3.1")!;
  assert.equal(mixed.status, "not_checked");
  assert.equal(mixed.note, what);

  const alone = summarizeCriteria([noForms], "AA").criteria.find((c) => c.id === "3.3.1")!;
  assert.equal(alone.status, "inapplicable");
  assert.equal(alone.note, undefined);

  // 同じ補足が複数のページから届いても、1 回だけ書く。
  const twice = summarizeCriteria([withForms, { ...withForms, url: "https://example.com/c" }], "AA").criteria.find((c) => c.id === "3.3.1")!;
  assert.equal(twice.note, what);
});
