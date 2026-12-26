import assert from "node:assert/strict";
import { test } from "node:test";
import { checkFormErrors } from "../packages/core/src/web/checks/formErrors.js";
import { type FieldState, type FormAttempt, type FormReport, judgeForms, probeForms } from "../packages/core/src/web/forms.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { serveFixtures } from "./helpers/fixture-server.js";
import { fixture, fixtures, withExperimental } from "./helpers/support.js";

const openServer = serveFixtures("page");

const forms = (result: Awaited<ReturnType<typeof checkFormErrors>>): FormData[] => result.data?.forms as FormData[];

interface FormData {
  selector: string;
  attempts: { attempt: string; outcome: string }[];
}

async function formsOf(file: string): Promise<FormReport[]> {
  const original = getWebSettings();
  setWebSettings({ ...original, experimental: ["form-errors"] });
  try {
    const result = await checkFormErrors({ url: `${openServer.origin}/${file}` });
    return result.data?.forms as FormReport[];
  } finally {
    setWebSettings(original);
  }
}

// --- H-27: novalidate の送信や、invalid を取り消したページを、ブラウザの検証に分類しない ---

test("3.3.1: novalidate、formnovalidate、invalid を取り消したフォームで何も示されなければ、ブラウザの検証とせず、確かめたことにしない", async () => {
  const result = await checkFormErrors({ url: fixture("a5g-novalidate.html") });
  const forms = result.data?.forms as FormReport[];
  const outcomes = Object.fromEntries(forms.map((form) => [form.selector, form.attempts.map((each) => each.outcome)]));
  assert.deepEqual(outcomes, { "#nv": ["nothing-happened"], "#quiet": ["nothing-happened"], "#fnv": ["nothing-happened"] });
  assert.ok(!result.checked.includes("3.3.1"));
  assert.doesNotMatch(result.notes?.join("\n") ?? "", /ブラウザ標準の検証に任せています/);
});

// --- H-29: 4.1.3 の判断の手引きと、フォームのエラーが通知の領域にあるかの判定 ---

test("4.1.3: role=log と output の中に現れたエラーは、通知の領域にあるものとして扱う", async () => {
  const result = await checkFormErrors({ url: fixture("a5g-live-forms.html") });
  const forms = result.data?.forms as FormReport[];
  const appeared = forms.flatMap((form) => form.attempts.flatMap((each) => each.appeared));
  assert.deepEqual(appeared.map((each) => [each.text, each.announced]), [["Enter your name.", true], ["Enter your city.", true]]);
  assert.ok(!result.findings.some((f) => f.sc.id === "4.1.3"));
});

test("3.3.1: novalidate のないフォームでも、ページが checkValidity() で確かめて止めただけなら、ブラウザの検証としない", async () => {
  const result = await checkFormErrors({ url: fixture("a5g-check-validity.html") });
  const forms = result.data?.forms as FormReport[];
  assert.deepEqual(forms[0]!.attempts.map((each) => each.outcome), ["nothing-happened"]);
  assert.ok(!result.checked.includes("3.3.1"));
});

test("M-07: shadow root の欄だけのフォームと、カスタム要素だけのフォームは、試さずに数える", async () => {
  // shadow root の中の欄はフォームに属さず、送信の前後でその状態を読み取れない。試して「送信された」と記録しない。
  const shadow = await checkFormErrors({ url: fixture("a6-shadow-form.html") });
  const forms = shadow.data?.forms as { selector: string; attempts: { outcome: string }[] }[];
  assert.ok(!forms.some((form) => form.attempts.some((attempt) => attempt.outcome === "sent")), JSON.stringify(forms));
  assert.ok(shadow.notes?.some((note) => note.includes("shadow root") && note.includes("試していません")), JSON.stringify(shadow.notes));

  const custom = await checkFormErrors({ url: fixture("a6-custom-form.html") });
  assert.ok(custom.notes?.some((note) => note.includes("試していません")));
});

test("M-31: 時間切れ以外の理由で終えられなかった送信の試行を注記し、3.3.1 と 4.1.3 を checked にしない", () => {
  const field = { selector: "#mail", label: "メール", type: "email", required: true, entered: null, invalid: true, ariaInvalid: false, validationMessage: "入力してください", linkedMessage: "", styleChanged: false } as unknown as FieldState;
  const tried = { attempt: "empty", outcome: "native-validation", fields: [field], appeared: [], focusMovedTo: null } as unknown as FormAttempt;
  const form = { selector: "#signup", name: "登録", submitLabel: "登録", purposes: [], safeguards: [], attempts: [tried] } as unknown as FormReport;
  // 1 回めの試行だけで終えたなら、3.3.1 は確かめたことになる。
  assert.ok(judgeForms({ forms: [form], skipped: 0 }).checked.includes("3.3.1"));
  const verdict = judgeForms({ forms: [form], skipped: 0, failed: [{ form: "#signup", attempt: "invalid", reason: "page closed" }] } as Parameters<typeof judgeForms>[0]);
  assert.ok(!verdict.checked.includes("3.3.1") && !verdict.checked.includes("4.1.3"), JSON.stringify(verdict.checked));
  assert.ok(verdict.notes.some((note) => note.includes("#signup") && note.includes("3.3.1")), JSON.stringify(verdict.notes));
});

test("自己点検: body のない文書でも、フォームのエラーの検査が見張りを始められる", async () => {
  const result = await checkFormErrors({ url: fixture("a7-no-body-form.html") });
  assert.ok(!(result.notes ?? []).some((note) => /not of type 'Node'|TypeError/.test(note)), JSON.stringify(result.notes));
  const attempts = (result.data as { forms?: { attempts?: { outcome?: string }[] }[] } | undefined)?.forms?.[0]?.attempts ?? [];
  assert.ok(attempts.length > 0 && attempts.every((attempt) => attempt.outcome !== "failed"), JSON.stringify(result.data).slice(0, 600));
});

test("R1-04: shadow root の中の送信ボタンで試したフォームを、送信されたと誤って記録しない", async () => {
  // 送信ボタンは shadow root の中にあり、押すと requestSubmit() を呼ぶ。ブラウザの検証が送信を止める。
  const ds = await checkFormErrors({ url: fixture("a7-sft-ds-button-form.html") });
  const contact = forms(ds).find((form) => form.selector === "#contact");
  assert.ok(contact && contact.attempts.length > 0, JSON.stringify(forms(ds)));
  assert.ok(
    contact!.attempts.every((attempt) => attempt.outcome === "native-validation"),
    JSON.stringify(contact!.attempts),
  );
  assert.ok(!ds.notes?.some((note) => note.includes("そのまま送信されました")), JSON.stringify(ds.notes));

  // 押せない shadow root の中の送信ボタンの代わりに、フォームを直接送信しない。試さなかったことを注記する。
  const blocked = await checkFormErrors({ url: fixture("a7-sft-shadow-submit-blocked.html") });
  assert.ok(!forms(blocked).some((form) => form.attempts.some((attempt) => attempt.outcome === "sent")), JSON.stringify(forms(blocked)));
  // 1 回めは最初のページで、2 回め (形式の合わない値) は開き直したページで試す。どちらも、押せなかった試行として注記する。
  const unpressed = blocked.notes?.filter((note) => note.includes("#search") && note.includes("shadow root") && note.includes("押せなかった")) ?? [];
  assert.equal(unpressed.length, 2, JSON.stringify(blocked.notes));
  assert.ok(!blocked.notes?.some((note) => note.includes("終えられませんでした")), JSON.stringify(blocked.notes));
  assert.ok(!blocked.checked.includes("3.3.1"));

  // light DOM にも欄があるフォームは、shadow root の中に欄があっても試す。
  const mixed = await checkFormErrors({ url: fixture("a7-sft-mixed-form.html") });
  const news = forms(mixed).find((form) => form.selector === "#news");
  assert.ok(news && news.attempts.length > 0 && news.attempts.every((attempt) => attempt.outcome === "native-validation"), JSON.stringify(forms(mixed)));
});

test("R1-04 / R1-11: 送信のあとを読めなかった試行を、ページが入れ替わらない限り送信されたとしない", async () => {
  const result = await checkFormErrors({ url: fixture("a7-sft-form-read-fails.html") });
  assert.ok(!forms(result).some((form) => form.attempts.some((attempt) => attempt.outcome === "sent")), JSON.stringify(forms(result)));
  assert.ok(result.notes?.some((note) => note.includes("#contact") && note.includes("終えられませんでした")), JSON.stringify(result.notes));
  assert.ok(!result.checked.includes("3.3.1"));
});

test("R1-05: 隠れたフォームを、試さなかったフォームとして数えない", async () => {
  const result = await checkFormErrors({ url: fixture("a7-sft-hidden-form.html") });
  assert.deepEqual(forms(result), []);
  assert.ok(!result.notes?.some((note) => note.includes("試していません")), JSON.stringify(result.notes));
});

test("L-cut-form-fields: 欄が 30 個を超えるフォームでは、値を入れなかった欄があることを書く", async () => {
  const result = await withExperimental(["form-errors"], () => checkFormErrors({ url: fixture("a8-l1-long-form.html") }));
  assert.ok(result.notes?.some((note) => note.includes("35 個の欄") && note.includes("先頭の 30 個だけ")), JSON.stringify(result.notes));
  // 残りの欄のエラーの示し方は確かめていないので、3.3.1 と 4.1.3 は確かめたことにしない。
  assert.ok(!result.checked.includes("3.3.1") && !result.checked.includes("4.1.3"), JSON.stringify(result.checked));
});

test("H17: 囲みやフォームに class を付けて隠れていたエラーの文章を表示したときも、現れた文章と欄に結び付いた文章を記録する", async () => {
  const original = getWebSettings();
  setWebSettings({ ...original, experimental: ["form-errors"] });
  try {
    const result = await checkFormErrors({ url: `${openServer.origin}/au-forms-class-error.html` });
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

// L6-5
test("フォームの名前は、aria-labelledby を aria-label より先に使う。参照先がなければ aria-label を使う", { timeout: 180_000 }, async () => {
  const report = await probeForms({ url: `${openServer.origin}/lo6-form-name.html` });
  const names = Object.fromEntries(report.forms.map((form) => [form.selector, form.name]));
  assert.equal(names["#both"], "Newsletter sign-up");
  assert.equal(names["#missing"], "Feedback");
});

test("フォーム: form 属性で結び付いた、フォームの外の欄と送信ボタンも、フォームのものとして試す", async () => {
  const report = await probeForms({ url: fixture("rv-forms-owner.html") });
  assert.equal(report.skipped, 0);
  assert.deepEqual(report.forms.map((form) => form.selector), ["#contact", "#search"]);
  const contact = report.forms[0]!;
  assert.equal(contact.submitLabel, "Send");
  const first = contact.attempts[0];
  assert.ok(first, "#contact を試していない");
  assert.equal(first.outcome, "native-validation");
  assert.ok(first.fields.some((field) => field.selector.includes("#email") && field.invalid));
  assert.equal(report.forms[1]!.submitLabel, "Search");
});
