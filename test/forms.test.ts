import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkFormErrors } from "../packages/core/src/web/checks/formErrors.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { judgeForms, type FieldState, type FormAttempt, type FormReport } from "../packages/core/src/web/forms.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

// この検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();
before(() => setWebSettings({ ...original, experimental: ["form-errors"] }));
after(() => setWebSettings(original));

const field = (overrides: Partial<FieldState> = {}): FieldState => ({
  selector: "#f",
  label: "欄",
  type: "text",
  required: true,
  entered: null,
  invalid: false,
  ariaInvalid: false,
  validationMessage: "",
  linkedMessage: "",
  styleChanged: false,
  ...overrides,
});
const form = (...attempts: FormAttempt[]): FormReport => ({ selector: "#form", name: "", submitLabel: "送信", purposes: [], safeguards: [], attempts });
const attempt = (overrides: Partial<FormAttempt>): FormAttempt => ({ attempt: "empty", outcome: "handled-by-script", fields: [field()], appeared: [], focusMovedTo: null, ...overrides });

test("フォーム: 機械的に言うのは要確認までで、送信が止まった裏づけのない場合は指摘しない", () => {
  // 送信されたフォームと、何も起きなかったフォームでは、エラーの表示について何も言えない。
  const sent = judgeForms({ forms: [form(attempt({ outcome: "sent", fields: [] }))], skipped: 0 });
  assert.deepEqual(sent.findings, []);
  assert.deepEqual(sent.checked, []);
  assert.deepEqual(sent.needsJudgment, ["3.3.4", "3.3.6"]);
  assert.match(sent.notes.join("\n"), /サーバー側の検証によるエラーの表示は確かめられませんでした/);
  const quiet = judgeForms({ forms: [form(attempt({ outcome: "nothing-happened" }))], skipped: 0 });
  assert.deepEqual(quiet.findings, []);
  // スクリプトが送信を止めても、欄の状態が変わっていなければ、成功しただけかもしれない。
  assert.deepEqual(judgeForms({ forms: [form(attempt({}))], skipped: 0 }).findings, []);

  // 欄の見た目だけが変わり、文章がないときは、要確認にする。2 回の試行で見つかっても 1 件。
  const colour = judgeForms({ forms: [form(attempt({ fields: [field({ styleChanged: true })] }), attempt({ attempt: "invalid", fields: [field({ styleChanged: true })] }))], skipped: 0 });
  assert.deepEqual(colour.findings.map((f) => [f.sc.id, f.severity]), [["3.3.1", "review"]]);

  // ブラウザ標準の検証は、誤りのある欄と理由を示すものとして扱う。直し方は文面から判断させる。
  const native = judgeForms({ forms: [form(attempt({ outcome: "native-validation", fields: [field({ invalid: true, validationMessage: "このフィールドを入力してください。" })] }))], skipped: 0 });
  assert.deepEqual(native.findings, []);
  assert.deepEqual(native.checked, ["3.3.1"]);
  assert.deepEqual(native.needsJudgment, ["3.3.3", "3.3.4", "3.3.6"]);
});

test("フォーム: 欄と結びつかないエラーと、通知されないエラーを要確認にする", () => {
  const loose = attempt({ fields: [field({ styleChanged: true })], appeared: [{ selector: "#m", text: "入力に誤りがあります。", field: null, announced: false }] });
  assert.deepEqual(judgeForms({ forms: [form(loose)], skipped: 0 }).findings.map((f) => [f.sc.id, f.severity, f.selector]), [
    ["3.3.1", "review", "#f"],
    ["4.1.3", "review", "#m"],
  ]);
  // 文章の中で欄の名前を挙げていれば、結びついているものとして扱う。短すぎるラベルは当てにしない。
  const named = attempt({ fields: [field({ label: "メールアドレス (必須)", styleChanged: true })], appeared: [{ selector: "#m", text: "メールアドレスの形式が正しくありません。", field: null, announced: true }] });
  assert.deepEqual(judgeForms({ forms: [form(named)], skipped: 0 }).findings, []);
  const short = attempt({ fields: [field({ label: "名", styleChanged: true })], appeared: [{ selector: "#m", text: "名前に誤りがあります。", field: null, announced: true }] });
  assert.deepEqual(judgeForms({ forms: [form(short)], skipped: 0 }).findings.map((f) => f.sc.id), ["3.3.1"]);
  // 欄と結びつき、フォーカスが誤りの欄に移るなら、指摘しない。文面の良し悪しは判断に回す。
  const tied = attempt({ fields: [field({ ariaInvalid: true, linkedMessage: "名前を入力してください。" })], appeared: [{ selector: "#e", text: "名前を入力してください。", field: "#f", announced: false }], focusMovedTo: "#f" });
  const good = judgeForms({ forms: [form(tied)], skipped: 0 });
  assert.deepEqual(good.findings, []);
  assert.deepEqual(good.checked, ["3.3.1", "4.1.3"]);
  assert.deepEqual(good.needsJudgment, ["3.3.1", "3.3.3", "3.3.4", "3.3.6"]);
});

test("フォーム: 空のままと、形式の合わない値で送信して、エラーの示し方を記録する", async () => {
  const result = await checkFormErrors({ url: fixture("form-good.html") });
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.checked, ["3.3.1", "4.1.3"]);
  assert.deepEqual(result.needsJudgment, ["3.3.1", "3.3.3", "3.3.4", "3.3.6"]);
  const forms = result.data?.forms as FormReport[];
  const signup = forms.find((each) => each.selector === "#signup")!;
  assert.equal(signup.name, "会員登録");
  assert.deepEqual(signup.purposes, ["name", "email"]);
  assert.deepEqual(signup.attempts.map((each) => [each.attempt, each.outcome]), [["empty", "handled-by-script"], ["invalid", "handled-by-script"]]);
  const [empty, invalid] = signup.attempts;
  assert.equal(empty!.focusMovedTo, "#name");
  assert.deepEqual(empty!.appeared.find((text) => text.selector === "#name-error"), { selector: "#name-error", text: "お名前を入力してください。", field: "#name", announced: false });
  assert.equal(empty!.appeared.find((text) => text.selector === "#summary")?.announced, true);
  // 形式の合わない値は、あらかじめ決めたものを入れる。必須の欄は埋めて、型のエラーだけを出す。
  assert.deepEqual(invalid!.fields.map((each) => [each.selector, each.entered, each.ariaInvalid]), [["#name", "kikori", false], ["#email", "kikori-test", true]]);
  assert.match(invalid!.fields[1]!.linkedMessage, /形式が正しくありません/);
  assert.equal(invalid!.focusMovedTo, "#email");

  // 検証のないフォームは、そのまま送信される。通信を止めているので、その先は見えないと伝える。
  const search = forms.find((each) => each.selector === "#search")!;
  assert.deepEqual(search.attempts.map((each) => each.outcome), ["sent"]);
  assert.match(result.notes?.join("\n") ?? "", /#search は、空のまま送信したときに、そのまま送信されました/);
});

test("フォーム: 色だけのエラー、結びつかないエラー、ブラウザ標準の検証を見分ける", async () => {
  const result = await checkFormErrors({ url: fixture("form-bad.html") });
  assert.deepEqual(result.findings.map((f) => [f.sc.id, f.severity, f.selector]), [
    ["3.3.1", "review", "#c-name"],
    ["3.3.1", "review", "#l-mail"],
    ["4.1.3", "review", "#l-message"],
  ]);
  assert.ok(!result.findings.some((f) => f.severity === "fail"));
  const forms = result.data?.forms as FormReport[];
  const native = forms.find((each) => each.selector === "#native")!;
  assert.deepEqual(native.attempts.map((each) => each.outcome), ["native-validation"]);
  assert.ok(native.attempts[0]!.fields[0]!.validationMessage.length > 0);
  // 何のフォームかを判断する手がかりを返す。
  assert.equal(native.submitLabel, "購入を確定する");
  assert.deepEqual(native.purposes, ["cc-number"]);
  assert.deepEqual(native.safeguards, ["内容を確認しました"]);
  assert.match(result.notes?.join("\n") ?? "", /#native は、空のまま送信したときのエラーの表示を、ブラウザ標準の検証に任せています/);

  // フォームのないページでは、何も報告しない。
  const none = await checkFormErrors({ url: fixture("site/index.html") });
  assert.deepEqual([none.findings, none.checked, none.needsJudgment, none.data?.forms], [[], [], undefined, []]);
});

test("フォーム: 判断材料に、送信してみた記録を入れる", async () => {
  const result = await collectEvidence({ url: fixture("form-good.html"), criteria: ["3.3.1", "3.3.3", "3.3.4", "4.1.3"], screenshot: false });
  const item = (id: string) => result.items.find((each) => each.id === id)!;
  assert.ok(item("3.3.3").question && item("3.3.3").unsureWhen);
  const forms = item("3.3.3").evidence.forms as FormReport[];
  assert.equal(forms[0]?.attempts[1]?.appeared[0]?.text.startsWith("メールアドレスの形式が正しくありません"), true);
  // 3.3.4 には、何のフォームかの手がかりだけを渡す。
  assert.deepEqual((item("3.3.4").evidence.forms as { selector: string; submitLabel: string; fields: unknown[] }[]).map((each) => [each.selector, each.submitLabel, each.fields.length]), [["#signup", "登録する", 2], ["#search", "検索する", 0]]);
  assert.ok((item("4.1.3").evidence.formAttempts as { selector: string }[]).some((each) => each.selector === "#signup"));

  // フォームのないページでは、求められていない限り、3.3.3 と 3.3.4 の項目を返さない。
  const plain = await collectEvidence({ url: fixture("site/index.html"), screenshot: false });
  assert.ok(!plain.items.some((each) => each.id === "3.3.3" || each.id === "3.3.4"));
});

test("フォーム: 監査では、エラーの文面と、誤りを防ぐ手段の要否が判断待ちになる", async () => {
  const audit = await auditPage({ url: fixture("form-good.html"), motion: false });
  const status = (id: string) => audit.criteria.find((row) => row.id === id)?.status;
  assert.equal(status("3.3.1"), "needs_judgment");
  assert.equal(status("3.3.3"), "needs_judgment");
  assert.equal(status("3.3.4"), "needs_judgment");
  assert.ok(audit.results.some((result) => result.check === "form_errors"));

  const bad = await auditPage({ url: fixture("form-bad.html"), motion: false });
  assert.equal(bad.criteria.find((row) => row.id === "3.3.1")?.status, "review");
  assert.ok(bad.criteria.find((row) => row.id === "3.3.1")?.checkedBy.includes("form_errors"));
});

test("フォーム: 数を入れる欄には、範囲の外の数を入れて送信する", async () => {
  const result = await checkFormErrors({ url: fixture("form-quantity.html") });
  const forms = result.data?.forms as FormReport[];
  const invalid = forms[0]?.attempts.find((attempt) => attempt.attempt === "invalid");
  const entered = Object.fromEntries((invalid?.fields ?? []).map((field) => [field.selector, field.entered]));
  // 範囲の属性がない欄には大きな数を、max のある欄には max より 1 大きい数を入れる。
  assert.equal(entered["#qty"], "9999");
  assert.equal(entered["#seats"], "5");
  assert.ok(invalid?.appeared.some((item) => /1 から 10/.test(item.text)));
});

test("フォーム: 有効にしていなければ、監査で実行せず、材料にも送信の記録を入れない", async () => {
  setWebSettings({ ...original, experimental: [] });
  try {
    const audit = await auditPage({ url: fixture("form-bad.html"), motion: false });
    assert.ok(!audit.results.some((result) => result.check === "form_errors"));
    assert.equal(audit.criteria.find((row) => row.id === "3.3.3")?.status, "not_checked");
    const evidence = await collectEvidence({ url: fixture("form-good.html"), criteria: ["3.3.1", "3.3.3", "3.3.4"], screenshot: false });
    // 3.3.4 は、削除や支払いの操作を材料にできるので返す。フォームを送信した記録は入れない。
    assert.deepEqual(evidence.items.map((each) => each.id), ["3.3.1", "3.3.4"]);
    assert.equal(evidence.items[0]?.evidence.forms, undefined);
    assert.deepEqual(evidence.items[1]?.evidence.forms, []);
  } finally {
    setWebSettings({ ...original, experimental: ["form-errors"] });
  }
});
