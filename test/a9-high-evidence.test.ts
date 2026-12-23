import assert from "node:assert/strict";
import { test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { collectEvidence, type EvidenceResult } from "../packages/core/src/web/evidence.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";

// 判断のもとになる材料 (evidence) が、事実と違うことを伝えないようにする。達成基準どうしで混ざらないこと、
// 描かれている文字が抜けないこと、秘密の値を載せないことを確かめる。

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const evidenceOf = (result: EvidenceResult, id: string): Record<string, unknown> => result.items.find((item) => item.id === id)!.evidence;
type Entry = { evidenceId: string; selector?: string };
/** 材料の直下にある一覧の、すべての要素 */
const entriesOf = (evidence: Record<string, unknown>): Entry[] =>
  Object.values(evidence).flatMap((value) => (Array.isArray(value) ? value.filter((each): each is Entry => typeof each === "object" && each !== null && "evidenceId" in each) : []));

test("証拠の ID: いくつかの達成基準が同じ一覧を使っても、それぞれの材料に自分の ID が付く", async () => {
  const url = fixture("a9-shared-evidence.html");
  // 既定の一覧 (criteria を渡さない) と、同じ一覧を使う達成基準を並べたとき。2.2.1 と 2.2.3 は、材料の全体を分け合う。
  for (const criteria of [undefined, ["1.1.1", "1.4.5", "1.4.9", "2.2.1", "2.2.3", "2.4.6", "3.3.1", "3.1.3", "3.1.5", "3.3.3"]]) {
    const result = await collectEvidence({ url, ...(criteria ? { criteria } : {}), screenshot: false });
    let counted = 0;
    for (const item of result.items) {
      for (const entry of entriesOf(item.evidence)) {
        counted++;
        assert.ok(entry.evidenceId.startsWith(`${item.id}:`), `${item.id} の材料に ${entry.evidenceId}`);
      }
    }
    assert.ok(counted > 10, `ID の付いた材料が ${counted} 件`);
  }
});

test("証拠の ID: ほかの達成基準と一緒に集めた材料の ID を挙げた不適合は、不適合のまま結果に載る", async () => {
  const url = fixture("a9-shared-evidence.html");
  const result = await collectEvidence({ url, criteria: ["1.1.1", "1.4.5", "1.4.9"], screenshot: false });
  const chart = (evidenceOf(result, "1.1.1").images as Entry[]).find((image) => image.selector === "#chart")!;
  const judged = await auditPage({ url, motion: false, judgments: [{ id: "1.1.1", verdict: "fail", reason: "代替テキストが図の内容を伝えていない。", evidenceIds: [chart.evidenceId] }] });
  const row = judged.criteria.find((c) => c.id === "1.1.1")!;
  assert.equal(row.judgment?.unknownEvidenceIds, undefined);
  assert.equal(row.status, "fail");
});

test("3.3.1: パスワードや使い捨てのコードの値は、材料に載せない", async () => {
  const result = await collectEvidence({ url: fixture("a9-shared-evidence.html"), criteria: ["3.3.1"], screenshot: false });
  const text = JSON.stringify(result);
  for (const secret of ["hunter2", "hunter3", "998877"]) assert.ok(!text.includes(secret), secret);
  const messages = evidenceOf(result, "3.3.1").messages as { selector: string; value: string | null; valueWithheld?: true }[];
  const at = (selector: string) => messages.find((each) => each.selector === selector)!;
  // 値がないのではなく、載せていないことを伝える。
  assert.deepEqual([at("#pw").value, at("#pw").valueWithheld], [null, true]);
  assert.deepEqual([at("#shown-pw").value, at("#shown-pw").valueWithheld], [null, true]);
  // 秘密でない欄の値は、誤りの文章が合っているかを見る手がかりなので、これまでどおり載せる。
  assert.deepEqual([at("#qty").value, at("#qty").valueWithheld], ["twelve", undefined]);
});

test("リンクの名前: 開いた shadow root が描く文字を、名前に含める", async () => {
  const result = await collectEvidence({ url: fixture("a9-shadow-names.html"), criteria: ["2.4.4"], screenshot: false });
  const links = evidenceOf(result, "2.4.4").links as { selector: string; name: string; generic?: true }[];
  const at = (id: string) => links.find((each) => each.selector === `#${id}`)!;
  assert.deepEqual([at("from-shadow").name, at("from-shadow").generic], ["About our company", undefined]);
  assert.deepEqual([at("from-slot").name, at("from-slot").generic], ["See our open positions now", undefined]);
  // slot に入らない子は描かれないので、名前に入れない。
  assert.deepEqual([at("unslotted").name, at("unslotted").generic], ["More about our awards", undefined]);
  // 文字がないリンクは、これまでどおり名前なしとして伝える。
  assert.deepEqual([at("really-empty").name, at("really-empty").generic], ["", true]);
});

test("3.3.2: 部品の中に描かれたラベルと、shadow root の中の欄のそばの文章を、材料に載せる", async () => {
  const result = await collectEvidence({ url: fixture("a9-shadow-names.html"), criteria: ["3.3.2"], screenshot: false });
  const fields = evidenceOf(result, "3.3.2").fields as { selector: string; visibleLabel: string; nearbyVisibleText: { direction: string; text: string }[] }[];
  assert.equal(fields.length, 2);
  assert.equal(fields.find((field) => field.selector === "#mail")!.visibleLabel, "E-mail address");
  const zip = fields.find((field) => field.selector !== "#mail")!;
  assert.ok(zip.nearbyVisibleText.some((each) => each.direction === "left" && each.text === "Postal code"), JSON.stringify(zip));
});

test("3.3.2: 文字の多いページの終わりにある欄でも、そばの文章を材料に載せる", async () => {
  const result = await collectEvidence({ url: fixture("a9-long-page-field.html"), criteria: ["3.3.2"], screenshot: false });
  const [field] = evidenceOf(result, "3.3.2").fields as { nearbyVisibleText: { direction: string; text: string }[] }[];
  assert.ok(field!.nearbyVisibleText.some((each) => each.direction === "left" && each.text === "Newsletter e-mail"), JSON.stringify(field));
});

test("材料: スクリプトの中身、textarea に入っている値、カードの期限の選択を載せない", async () => {
  const result = await collectEvidence({ url: fixture("a9-secrets-in-page.html"), criteria: ["1.3.6", "2.4.2", "2.4.6", "3.1.1", "3.1.2", "3.3.1", "3.3.2"], screenshot: false });
  const text = JSON.stringify(result);
  for (const secret of ["token-in-script", "saved-recovery-code", "saved-backup-phrase", "saved-note-text", "saved-reply-text"]) assert.ok(!text.includes(secret), secret);
  // 欄を含む説明の文章には、その欄で選んでいる項目を入れない。
  assert.ok(!JSON.stringify(evidenceOf(result, "3.3.1")).includes("year-of-my-card"));
  // 誤りを伝える入れ物の文章からは、中の欄の文字だけを除く。
  const messages = evidenceOf(result, "3.3.1").messages as { selector: string; message: string }[];
  assert.equal(messages.find((each) => each.selector === "#told")?.message, "Enter the code again.");
  // 選べる項目の一覧は秘密ではない。どれを選んでいるかだけを載せない。
  const month = (evidenceOf(result, "3.3.2").fields as { selector: string; selectedOption?: string | null }[]).find((each) => each.selector === "#month")!;
  assert.equal(month.selectedOption, null);
  // 欄の名前と、アイコンのそばの文章には、欄の中身だけを入れない。
  const purpose = evidenceOf(result, "1.3.6") as { icons: { nearbyText: string | null }[]; fields: { name: string }[] };
  assert.equal(purpose.icons[0]?.nearbyText, "Backup phrase");
  assert.ok(purpose.fields.some((each) => each.name === "Backup phrase Lock"));
  // aria-labelledby が複数行の欄を指していても、その中身を名前にしない。欄に付いた aria-label を使う。
  assert.equal(purpose.fields.filter((each) => each.name === "Note").length, 2);
  // 言語を指定した部分の文章に、スクリプトを入れない。
  assert.deepEqual((evidenceOf(result, "3.1.2").parts as { ownText: string }[]).map((each) => each.ownText), ["保存した番号 番号"]);
  // 見出しのあとの文章と、欄のそばの文章は、これまでどおり読める。
  const headings = evidenceOf(result, "2.4.6").headings as { following: string }[];
  assert.deepEqual(headings.map((each) => each.following.trim()), ["Hello, this is your account page.", "Recovery codes Expiry month Backup phrase Card Name on card Enter the code again. 保存した番号 番号"]);
});

test("材料: 見えている選択肢の文字は残し、閉じた details の中身と、文章のそばの欄に入っている値は載せない", async () => {
  const result = await collectEvidence({ url: fixture("a9-readable-parts.html"), criteria: ["3.1.2", "3.1.4", "3.3.1"], screenshot: false });
  assert.deepEqual((evidenceOf(result, "3.1.2").parts as { ownText: string }[]).map((each) => each.ownText), ["Italiano"]);
  const messages = evidenceOf(result, "3.3.1").messages as { selector: string; message: string }[];
  assert.equal(messages.find((each) => each.selector === "#told")?.message, "Enter the code again. Why?");
  const words = evidenceOf(result, "3.1.4").candidates as { text: string; firstContext: string }[];
  assert.equal(words.find((each) => each.text === "XYZ")?.firstContext, "Ask the XYZ desk.");
});

test("材料: aria-labelledby と aria-describedby が欄そのものを指していても、秘密の値と、その欄自身の値を載せない", async () => {
  const result = await collectEvidence({ url: fixture("a9-secrets-referenced.html"), screenshot: false });
  assert.doesNotMatch(JSON.stringify(result.items.map((item) => item.evidence)), /PRIVATE/);
  const labels = evidenceOf(result, "2.4.6").labels as { label: string }[];
  assert.deepEqual(labels.slice(0, 2).map((each) => each.label), ["Backup codes", "Memo"]);
});

test("材料: 引用する文章の中に欄があっても、欄に入っている値を載せない", async () => {
  const original = getWebSettings();
  setWebSettings({ ...original, experimental: ["form-errors"] });
  try {
    const result = await collectEvidence({ url: fixture("a9-fields-in-quotes.html"), screenshot: false });
    const quoted = JSON.stringify(result.items.map((item) => item.evidence));
    assert.deepEqual(quoted.match(/PRIVATE-\d+/g) ?? [], []);
    // 欄のそばの文章は、これまでどおり載せる。
    for (const text of ["Vul uw naam in.", "Up to 200 letters.", "Token is the word you were given.", "Reports", "Way to answer", "Files", "Terms of the desk.", "A film about the desk.", "Send a request"]) assert.ok(quoted.includes(text), text);
  } finally {
    setWebSettings(original);
  }
});
