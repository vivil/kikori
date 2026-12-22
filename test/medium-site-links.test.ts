import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { inVersion } from "../packages/core/src/criteria.js";
import { lang, setLang } from "../packages/core/src/i18n.js";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkLinkPurpose } from "../packages/core/src/web/checks/links.js";
import { auditSite, type SiteResult } from "../packages/core/src/web/checks/site.js";
import { auditUrls } from "../packages/core/src/web/checks/urls.js";
import type { Finding } from "../packages/core/src/types.js";

const fixtures = new URL("../../test/fixtures/", import.meta.url);
let server: Server;
let origin: string;
/** md3-site-flaky.html を返した回数。2 回目からはエラーで答える。 */
let flakyServed = 0;

before(async () => {
  server = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    if (path === "/md3-site-flaky.html" && ++flakyServed > 1) {
      res.writeHead(500, { "content-type": "text/plain" }).end("broken");
      return;
    }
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

/** 検査できなかったページの印と、URL が変わった検査の一覧を含む、audit_site のページごとの結果。 */
type SitePage = SiteResult["pages"][number] & { audited?: boolean; error?: string; urlChanges?: { check: string; from: string; to: string }[] };
const pagesOf = (result: SiteResult): SitePage[] => result.pages as SitePage[];

const at = (name: string): string => `${origin}/${name}`;
const count = (findings: Finding[]): { fail: number; review: number } => ({
  fail: findings.filter((f) => f.severity === "fail").length,
  review: findings.filter((f) => f.severity === "review").length,
});

test("audit_site: 1 ページの検査が失敗しても、ほかのページの結果を失わない", async () => {
  flakyServed = 0;
  const result = await auditSite({ url: at("md3-site-start.html"), level: "A", motion: false });
  const flaky = pagesOf(result).find((page) => page.url.endsWith("/md3-site-flaky.html"));
  const ok = pagesOf(result).find((page) => page.url.endsWith("/md3-site-ok.html"));
  assert.ok(flaky, "検査できなかったページも pages に残る");
  assert.equal(flaky.audited, false);
  // 数字だけでは、URL のポートの番号にも当たるので、文言ごと確かめる。
  assert.match(flaky.error ?? "", /HTTP 500/);
  assert.deepEqual(flaky.findings, []);
  assert.ok(ok?.audited);
  assert.ok(ok.findings.some((f) => f.sc.id === "1.1.1" && f.severity === "fail" && f.selector === "#no-alt"));
  assert.match((result.notes ?? []).join("\n"), /md3-site-flaky\.html.*検査できませんでした/);
  // 検査していないページがあるので、不適合が見つからなかったとは言わない。
  assert.notEqual(result.conformance.verdict, "no_failure_found");
  assert.match(result.target, /3 ページ中 2 ページを検査/);
});

test("audit_site: 検査できなかったページだけなら、判定は未確定のまま", async () => {
  flakyServed = 0;
  const result = await auditSite({ url: at("md3-site-start.html"), urls: [at("md3-site-flaky.html")], level: "A", motion: false });
  assert.equal(pagesOf(result).find((page) => page.url.endsWith("/md3-site-flaky.html"))?.audited, false);
  assert.notEqual(result.conformance.verdict, "no_failure_found");
});

test("audit_page は、検査の間に URL が変わっても、不適合を下げない (検査が自分で起こした移動は、検査の中で扱う)", async () => {
  const result = await auditPage({ url: at("md3-moving.html"), level: "A", motion: false });
  const noAlt = result.results.flatMap((r) => r.findings).filter((f) => f.sc.id === "1.1.1" && f.selector === "#no-alt");
  assert.ok(noAlt.length > 0);
  for (const finding of noAlt) assert.equal(finding.severity, "fail");
  assert.ok(!result.results.some((r) => r.urlChanged));
});

test("URL が検査の間に変わったら、audit_site も audit_urls と同じく要確認に下げる", async () => {
  const site = await auditSite({ url: at("md3-moving.html"), urls: [at("md3-moving.html")], level: "A", motion: false });
  const page = pagesOf(site)[0]!;
  const noAlt = page.findings.filter((f) => f.sc.id === "1.1.1" && f.selector === "#no-alt");
  assert.ok(noAlt.length > 0);
  for (const finding of noAlt) assert.equal(finding.severity, "review");
  assert.ok((page.urlChanges ?? []).length > 0, "URL が変わった検査を、ページごとに示す");

  const urls = await auditUrls({ urls: [at("md3-moving.html")], level: "A", motion: false });
  const audited = urls.pages[0]!;
  assert.equal(audited.outcome, "audited");
  for (const finding of (audited.findings ?? []).filter((f) => f.sc.id === "1.1.1")) assert.equal(finding.severity, "review");
  assert.ok((audited.urlChanges ?? []).length > 0);
});

test("2.4.9: アクセシブルな名前が決まった文言のときだけ指摘する", async () => {
  const result = await checkLinkPurpose({ url: at("md3-links-generic.html") });
  const of = (selector: string) => result.findings.filter((f) => f.selector === selector && f.sc.id === "2.4.9");
  assert.equal(of("#bare")[0]?.severity, "fail");
  assert.deepEqual(of("#labelled"), []);
  assert.deepEqual(of("#labelledby"), []);
  assert.deepEqual(of("#hidden-text"), []);
});

test("2.4.9: リンクの文言を変える仕組みがありそうなら、不適合にせず要確認にする (F84)", async () => {
  for (const name of ["md3-links-mechanism.html", "md3-links-japanese-mechanism.html"]) {
    const result = await checkLinkPurpose({ url: at(name) });
    const found = result.findings.filter((f) => f.selector === "#short" && f.sc.id === "2.4.9");
    assert.equal(found.length, 1, name);
    assert.equal(found[0]!.severity, "review", name);
    assert.equal(found[0]!.details?.["doubt"], "link-text-mechanism", name);
    assert.ok(typeof found[0]!.details?.["mechanism"] === "string", name);
    // 2.4.4 の判定は変えない。文脈があれば指摘しない。
    assert.ok(!result.findings.some((f) => f.selector === "#short" && f.sc.id === "2.4.4" && f.severity === "fail"), name);
  }
  // リンクの一覧を開くだけの部品は、文言を変える仕組みとはみなさない。
  const plain = await checkLinkPurpose({ url: at("md3-links-no-mechanism.html") });
  const found = plain.findings.filter((f) => f.selector === "#short" && f.sc.id === "2.4.9");
  assert.equal(found.length, 1);
  assert.equal(found[0]!.severity, "fail");
  assert.equal(found[0]!.details?.["doubt"], undefined);
});

test("wcag 2.1: 不適合と要確認の数に、2.2 だけの達成基準の指摘を入れない", async () => {
  const v21 = await auditPage({ url: at("md3-target-21.html"), wcag: "2.1", motion: false });
  assert.equal(v21.beyondTarget.find((c) => c.id === "2.5.8")?.status, "fail");
  const inTarget = v21.results.flatMap((r) => r.findings).filter((f) => inVersion(f.sc, "2.1"));
  assert.deepEqual(v21.summary, count(inTarget));
  assert.ok(v21.results.flatMap((r) => r.findings).some((f) => f.sc.id === "2.5.8" && f.severity === "fail"), "参考の指摘は残す");

  const site = await auditSite({ url: at("md3-target-21.html"), urls: [at("md3-target-21.html")], wcag: "2.1", motion: false });
  const sitePage = site.pages[0]!;
  assert.deepEqual(sitePage.summary, count(sitePage.findings.filter((f) => inVersion(f.sc, "2.1"))));
  assert.equal(site.summary.fail, sitePage.summary.fail + site.crossPage.findings.filter((f) => inVersion(f.sc, "2.1") && f.severity === "fail").length);
  assert.ok(!sitePage.findings.every((f) => inVersion(f.sc, "2.1")), "参考の指摘は残す");

  const urls = await auditUrls({ urls: [at("md3-target-21.html")], wcag: "2.1", motion: false });
  const findings = urls.pages[0]!.findings ?? [];
  assert.equal(urls.summary.counts.fail, findings.filter((f) => inVersion(f.sc, "2.1") && f.severity === "fail").length + urls.crossPage.summary.fail);
  assert.ok(findings.some((f) => f.sc.id === "2.5.8"));
});

test("audit_site の説明は、ページではなくサイトについて書く", async () => {
  const before = lang();
  setLang("en");
  try {
    const site = await auditSite({ url: at("md3-site-ok.html"), urls: [at("md3-site-ok.html")], level: "A", motion: false });
    assert.equal(site.conformance.verdict, "nonconformant");
    assert.doesNotMatch(site.conformance.explanation, /The page does not conform/);
    assert.match(site.conformance.explanation, /audited pages do not conform/);
    const page = await auditPage({ url: at("md3-site-ok.html"), level: "A", motion: false });
    assert.match(page.conformance.explanation, /The page does not conform/);
  } finally {
    setLang(before);
  }
});
