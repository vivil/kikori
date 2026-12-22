import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { checkFormErrors } from "../packages/core/src/web/checks/formErrors.js";
import { collectEvidence, resolveJudgments, type EvidenceResult } from "../packages/core/src/web/evidence.js";
import { forgetEvidence } from "../packages/core/src/web/evidenceIds.js";
import type { FormReport } from "../packages/core/src/web/forms.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";

// 判断材料 (evidence.ts) とフォームの試行 (forms.ts) の、監査で見つかった誤りを直したことを確かめる。

const fixtures = new URL("../../test/fixtures/", import.meta.url);

let server: Server;
let origin: string;
/** サーバーが受けた要求のパス。リンク先を開いたかどうかを確かめる。 */
const requests: string[] = [];
before(async () => {
  server = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    requests.push(path + (new URL(req.url ?? "/", "http://x").search ?? ""));
    try {
      const body = await readFile(new URL(`.${path}`, fixtures));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
    } catch {
      // 存在しない行き先も、開けば内容を読まれる。開いたことを要求の記録で確かめる。
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><html lang="en"><title>${path}</title><main><h1>${path}</h1><p>Page ${path}</p></main></html>`);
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
type Link = { selector: string; name: string; url: string | null; destination?: unknown };

test("H15: 支援技術から隠したアイコンの文字を、リンクの名前に数えない。画像の代替テキストが名前になる", async () => {
  const result = await collectEvidence({ url: `${origin}/au-ev-link-names.html`, criteria: ["2.4.4", "2.4.9", "1.1.1"], screenshot: false });
  const links = evidenceOf(result, "2.4.4").links as Link[];
  const names = Object.fromEntries(links.map((link) => [link.selector, link.name]));
  assert.equal(names["#r2025"], "Annual report 2025");
  assert.equal(names["#r2024"], "Annual report 2024");
  // 中に支援技術へ伝わる文字がなければ、title 属性が名前になる。
  assert.equal(names["#titled"], "Report archive");
  // 画像の一覧の linkOrButton と、リンクの一覧の名前が食い違わない。
  const images = evidenceOf(result, "1.1.1").images as { name: string; linkOrButton: string }[];
  for (const image of images) assert.ok(links.some((link) => link.name === image.linkOrButton), image.linkOrButton);
  // 代替テキストの違う 2 つのリンクは、同じ文言の組にならないので、行き先を開かない。
  assert.equal("openedDestinations" in evidenceOf(result, "2.4.4"), false);
  assert.deepEqual(
    requests.filter((path) => path.startsWith("/reports/")),
    [],
  );
});

test("M16: ログアウトや購読の解除になりかねないリンクは、href のリンクでも行き先を開かず、開かなかったことを書く", async () => {
  const result = await collectEvidence({ url: `${origin}/au-ev-unsubscribe.html`, criteria: ["2.4.4"], screenshot: false });
  // 文言が危ないもの (Unsubscribe) も、URL が危ないもの (/lists/unsubscribe) も、要求を送らない。
  assert.deepEqual(
    requests.filter((path) => path !== "/au-ev-unsubscribe.html" && path !== "/favicon.ico"),
    [],
  );
  const evidence = evidenceOf(result, "2.4.4");
  const links = evidence.links as Link[];
  assert.ok(links.every((link) => link.destination === undefined));
  assert.deepEqual(
    [...(evidence.destinationsNotOpened as string[])].sort(),
    [`${origin}/lists/unsubscribe?list=events`, `${origin}/lists/unsubscribe?list=offers`, `${origin}/newsletters/monthly`, `${origin}/newsletters/weekly`],
  );
  assert.match(String(evidence.destinationsNotOpenedNote), /開いていない URL/);
});

test("M15: aria-describedby と aria-errormessage の両方を読み、aria-errormessage は aria-invalid が true のときだけ読む", async () => {
  const result = await collectEvidence({ url: `${origin}/au-ev-error-messages.html`, criteria: ["3.3.1"], screenshot: false });
  type Message = { selector: string; message: string; referencedMessages?: { from: string; selector: string; text: string; visible: boolean }[] };
  const messages = evidenceOf(result, "3.3.1").messages as Message[];
  const of = (selector: string): Message => messages.find((message) => message.selector === selector)!;
  assert.equal(of("#both").message, "Format: YYYY-MM-DD Enter a date in the past");
  // aria-describedby が空でも、aria-errormessage を読む。
  assert.equal(of("#empty-described").message, "Enter a time between 9:00 and 17:00");
  // aria-invalid のない欄の aria-errormessage は、まだ誤りを伝えていないので読まない。
  // 欄そのものは材料に入る (入っていなければ、下の否定は何も示さない)。
  const valid = of("#valid");
  assert.ok(valid, "#valid が材料にない");
  assert.doesNotMatch(valid.message, /Enter your name/);
  assert.equal((valid.referencedMessages ?? []).some((each) => each.from === "aria-errormessage"), false);
  // 参照した要素ごとに、見えているかを返す。
  assert.deepEqual(
    of("#hidden-error").referencedMessages!.map(({ from, text, visible }) => [from, text, visible]),
    [
      ["aria-describedby", "Digits only", true],
      ["aria-errormessage", "Enter a phone number", false],
    ],
  );
});

test("M17: 覚えている材料にない ID は、ほかのページの材料にあれば、集め直さずに見つける", async () => {
  forgetEvidence();
  const a = `${origin}/au-ev-page-a.html`;
  const b = `${origin}/au-ev-page-b.html`;
  await collectEvidence({ url: a, criteria: ["1.1.1"], screenshot: false });
  const fromB = await collectEvidence({ url: b, criteria: ["1.1.1"], screenshot: false });
  const id = (evidenceOf(fromB, "1.1.1").images as { evidenceId: string }[])[0]!.evidenceId;
  requests.length = 0;
  const resolved = await resolveJudgments([a, b], [{ id: "1.1.1", verdict: "pass", reason: "The image has a fitting text alternative.", evidenceIds: [id] }]);
  assert.deepEqual(resolved?.[0]?.unknownEvidenceIds, undefined);
  assert.equal(resolved?.[0]?.evidence?.[0]?.evidenceId, id);
  // どちらのページも開き直さない。
  assert.deepEqual([...requests], []);
  // 覚えていない URL の材料は、これまでどおり集め直す。
  forgetEvidence();
  const again = await resolveJudgments([b], [{ id: "1.1.1", verdict: "pass", reason: "The image has a fitting text alternative.", evidenceIds: [id] }]);
  assert.equal(again?.[0]?.evidence?.[0]?.evidenceId, id);
  assert.ok(requests.includes("/au-ev-page-b.html"));
});

test("M18: 一覧を上限で切ったときは、全体の数と切ったことを返し、unsureWhen で触れる。labels はボタンを含まない", async () => {
  const result = await collectEvidence({ url: `${origin}/au-ev-many.html`, criteria: ["1.1.1", "2.4.4", "2.4.6", "3.3.1", "3.1.2"], screenshot: false });
  const images = evidenceOf(result, "1.1.1");
  assert.equal((images.images as unknown[]).length, 40);
  assert.equal(images.imagesTotal, 46);
  assert.equal(images.imagesTruncated, true);
  const links = evidenceOf(result, "2.4.4");
  assert.equal((links.links as unknown[]).length, 80);
  assert.equal(links.linksTotal, 85);
  assert.equal(links.linksTruncated, true);
  const headings = evidenceOf(result, "2.4.6");
  assert.equal((headings.headings as unknown[]).length, 60);
  assert.equal(headings.headingsTotal, 66);
  assert.equal(headings.headingsTruncated, true);
  // ボタンの類 (submit、button、reset、image) は、ラベルの一覧に入れない。
  const labels = headings.labels as { selector: string; type: string }[];
  assert.ok(labels.every((label) => !["submit", "button", "reset", "image"].includes(label.type)));
  assert.equal(labels[0]!.selector, "#only");
  assert.equal(labels.length, 40);
  assert.equal(headings.labelsTotal, 46);
  assert.equal(headings.labelsTruncated, true);
  const errors = evidenceOf(result, "3.3.1");
  assert.equal((errors.messages as unknown[]).length, 20);
  assert.equal(errors.messagesTotal, 25);
  assert.equal(errors.messagesTruncated, true);
  const parts = evidenceOf(result, "3.1.2");
  assert.equal((parts.parts as unknown[]).length, 20);
  assert.equal(parts.partsTotal, 25);
  assert.equal(parts.partsTruncated, true);
  const unsure = Object.fromEntries(result.items.map((item) => [item.id, item.unsureWhen ?? ""]));
  assert.match(unsure["1.1.1"]!, /imagesTruncated/);
  assert.match(unsure["2.4.4"]!, /linksTruncated/);
  assert.match(unsure["2.4.6"]!, /headingsTruncated/);
  assert.match(unsure["2.4.6"]!, /labelsTruncated/);
  assert.match(unsure["3.3.1"]!, /messagesTruncated/);
  assert.match(unsure["3.1.2"]!, /partsTruncated/);
});

test("M18: 一覧を切らなかったときは、truncated を false にする", async () => {
  const result = await collectEvidence({ url: `${origin}/au-ev-link-names.html`, criteria: ["1.1.1", "2.4.4"], screenshot: false });
  assert.equal(evidenceOf(result, "1.1.1").imagesTruncated, false);
  assert.equal(evidenceOf(result, "1.1.1").imagesTotal, 2);
  assert.equal(evidenceOf(result, "2.4.4").linksTruncated, false);
  assert.equal(evidenceOf(result, "2.4.4").linksTotal, 3);
});

test("M19: alt が空でも、aria-label か aria-labelledby で名前を付けた画像は、装飾として扱わない", async () => {
  const result = await collectEvidence({ url: `${origin}/au-ev-decorative.html`, criteria: ["1.1.1"], screenshot: false });
  type Image = { selector: string; exposure: string; name: string | null; ignoredByAssistiveTech: boolean };
  const images = Object.fromEntries((evidenceOf(result, "1.1.1").images as Image[]).map((image) => [image.selector, image]));
  assert.equal(images["#empty"]!.exposure, "decorative-by-author");
  assert.equal(images["#empty"]!.ignoredByAssistiveTech, true);
  assert.deepEqual([images["#empty-labelled"]!.exposure, images["#empty-labelled"]!.name, images["#empty-labelled"]!.ignoredByAssistiveTech], ["exposed", "Company logo", false]);
  assert.deepEqual([images["#empty-labelledby"]!.exposure, images["#empty-labelledby"]!.name, images["#empty-labelledby"]!.ignoredByAssistiveTech], ["exposed", "Floor plan", false]);
  // role が none でも、aria-label のようなグローバルな属性があれば、ブラウザは画像として伝える (WAI-ARIA 1.2 の衝突の解決)。
  assert.deepEqual([images["#none-labelled"]!.exposure, images["#none-labelled"]!.ignoredByAssistiveTech], ["exposed", false]);
});

test("H17: 囲みやフォームに class を付けて隠れていたエラーの文章を表示したときも、現れた文章と欄に結び付いた文章を記録する", async () => {
  const original = getWebSettings();
  setWebSettings({ ...original, experimental: ["form-errors"] });
  try {
    const result = await checkFormErrors({ url: `${origin}/au-forms-class-error.html` });
    assert.equal(
      result.findings.some((finding) => /文章がどこにも現れませんでした/.test(finding.message)),
      false,
    );
    assert.deepEqual(result.findings, []);
    assert.ok((result.needsJudgment ?? []).includes("3.3.3"));
    const forms = result.data?.forms as FormReport[];
    const expected: Record<string, [string, string]> = {
      "#wrapper": ["#email", "Enter an email address like name@example.com"],
      "#whole": ["#code", "Enter the six-digit code from the letter"],
    };
    for (const [form, [field, text]] of Object.entries(expected)) {
      const report = forms.find((each) => each.selector === form);
      assert.ok(report, form);
      // 試した数を確かめる。試行がなければ、下のループは何も確かめずに通る。
      assert.ok(report.attempts.length > 0, form);
      for (const attempt of report.attempts) {
        assert.equal(attempt.outcome, "handled-by-script", `${form} ${attempt.attempt}`);
        assert.equal(attempt.fields.find((each) => each.selector === field)!.linkedMessage, text, `${form} ${attempt.attempt}`);
        assert.deepEqual(
          attempt.appeared.map((each) => [each.text, each.field]),
          [[text, field]],
          `${form} ${attempt.attempt}`,
        );
      }
    }
  } finally {
    setWebSettings(original);
  }
});
