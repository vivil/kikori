import { trackCauses, type ChangeLog } from "./causes.js";
import { Scope } from "./scope.js";
import type { Page } from "playwright";
import { criterion } from "../criteria.js";
import { tr } from "../i18n.js";
import type { Finding, Unexamined } from "../types.js";
import { DEFAULT_DEADLINE_MS, deadlineLength, freezeNetwork, holdNavigations, lengthOf, outOfTime, withDeadline, withPage, type PageOptions } from "./page.js";

/**
 * フォームを誤った内容のまま送信してみて、エラーの示し方を記録する。
 *
 * 操作してから見る検査なので、次の決まりを守る。
 * - 試すたびに、専用のページを開き直す。前の試行の状態を引き継がない。
 * - 操作を始める前に、ページからの通信をすべて止める。送信の要求は外に出ない。
 * - 入力するのは、ここで決めた値だけ。呼び出し側は値を指定できない。
 */

/** 試し方。empty は何も入力せずに送信する。invalid は、型のある欄に形式の合わない値を入れて送信する。 */
export type Attempt = "empty" | "invalid";

/**
 * 送信を試みた結果。
 * - native-validation: ブラウザ標準の検証が送信を止めた
 * - handled-by-script: ページのスクリプトが送信を受け取り、既定の送信を止めた
 * - sent: 止められずに送信された。通信は止めてあるので、サーバー側の検証の結果は見えない
 * - nothing-happened: 送信のボタンを押しても、何も起きなかった
 */
export type Outcome = "native-validation" | "handled-by-script" | "sent" | "nothing-happened";

export interface FieldState {
  selector: string;
  label: string;
  type: string;
  required: boolean;
  /** 入力した値。入力していなければ null */
  entered: string | null;
  /** ブラウザの検証で誤りとされたか */
  invalid: boolean;
  ariaInvalid: boolean;
  /** ブラウザ標準の検証の文面。画面には吹き出しで出る */
  validationMessage: string;
  /** aria-describedby と aria-errormessage で結びつけた文章のうち、送信のあとに現れた、または変わったもの */
  linkedMessage: string;
  /** 送信のあとで、枠線、輪郭、背景のいずれかの色が変わったか */
  styleChanged: boolean;
}

export interface AppearedText {
  selector: string;
  text: string;
  /** 入力欄と結びついているか。結びついていれば、その欄のセレクタ */
  field: string | null;
  /** role="alert"、role="status"、aria-live のいずれかの中にあるか */
  announced: boolean;
}

export interface FormAttempt {
  attempt: Attempt;
  outcome: Outcome;
  fields: FieldState[];
  /** 送信のあとに現れた文章 */
  appeared: AppearedText[];
  /**
   * 送信のあとに変わったが、送信の処理が変えたとは分からない、フォームの外の文章。時計やお知らせのように、送信と関係なく変わるものがこれにあたる。
   * appeared には入れない。なければ付かない。
   */
  unattributed?: string[];
  /** 送信のあとに、フォーカスが移った先。誤りのある欄にとどまっているときも、その欄を返す。どちらでもなければ null */
  focusMovedTo: string | null;
}

export interface FormReport {
  selector: string;
  /** フォームの名前や見出し、送信ボタンの文言。何のフォームかを判断する手がかり */
  name: string;
  submitLabel: string;
  /** 入力の目的を示す autocomplete の値 */
  purposes: string[];
  /** 確認、見直し、取り消しの手段らしいもの */
  safeguards: string[];
  attempts: FormAttempt[];
  /** 欄が多くて、形式の合わない値を入れたのが先頭の一部だけだったときの、欄の総数。切っていなければ付かない */
  fieldsTotal?: number;
}

export interface FormsReport {
  forms: FormReport[];
  /** 送信ボタンのないフォームなど、試さなかったものの数 */
  skipped: number;
  /** skipped のうち、欄が shadow root の中か、フォームに関連付けたカスタム要素にしかないため、試さなかったものの数。なければ付かない */
  skippedCustom?: number;
  /** 送信ボタンが shadow root の中にあり、押せなかったため、試さなかった送信。フォームを直接送信して代えることはしない。なければ付かない */
  unpressed?: { form: string; attempt: Attempt }[];
  /** 検査の全体に許した時間を使い切ったため、試さなかった送信と、その時間 (ミリ秒)。使い切らなければ付かない */
  outOfTime?: { attempts: { form: string; attempt: Attempt }[]; deadlineMs: number };
  /** 時間切れ以外の理由 (ページが閉じた、移った、操作に失敗したなど) で終えられなかった送信の試行と、その理由。なければ付かない */
  failed?: { form: string; attempt: Attempt; reason: string }[];
  /** ページを開いたときに withPage が付けた補足 (止めた読み込み、iframe、エラーの応答など)。同じものは 1 回だけ */
  notes?: string[];
}

/** 1 ページで試すフォームの数の上限 */
const MAX_FORMS = 3;
/** 送信のあと、エラーが現れるのを待つ時間 (ミリ秒) */
const SETTLE_MS = 700;

/** 型のある欄に入れる、形式の合わない値。どれも無害な文字列にする。 */
const INVALID_VALUES: Record<string, string> = {
  email: "kikori-test",
  url: "kikori test",
  tel: "kikori",
};
/** 必須の欄を埋めるための値。invalid の試行で、空欄のエラーと型のエラーを分けるために使う。 */
const FILLER = "kikori";

/** shadow root の中の送信ボタンを押せなかった。フォームを直接送信すると、部品の処理を通らない送信になるので、試さない。 */
class UnpressedError extends Error {}

interface FormPlan {
  selector: string;
  name: string;
  submitLabel: string;
  submitSelector: string | null;
  /** 送信ボタンが shadow root の中にあるか */
  submitInShadow: boolean;
  purposes: string[];
  safeguards: string[];
  fields: { selector: string; type: string; hasPattern: boolean; outOfRange: string | null; fillable: boolean }[];
  /** フォームの欄の総数。fields は先頭の MAX_FIELDS 個まで */
  fieldsTotal: number;
}

/** 1 つのフォームで、試行のために読み、値を入れる欄の数の上限 */
const MAX_FIELDS = 30;

/**
 * フォームごとに、空のままと、形式の合わない値での送信を試す。フォームのないページでは、空の結果を返す。
 * 試すたびにページを開き直すが、時間の上限 (deadlineMs、既定は DEFAULT_DEADLINE_MS) は、検査の全体で 1 つにする。
 * 使い切ったら残りは試さず、試さなかった送信を outOfTime に返す。
 */
export function probeForms(options: Omit<PageOptions, "viewport"> & { viewport?: PageOptions["viewport"] }): Promise<FormsReport> {
  return withDeadline(options.deadlineMs ?? DEFAULT_DEADLINE_MS, () => probeWithin(options));
}

async function probeWithin(options: Omit<PageOptions, "viewport"> & { viewport?: PageOptions["viewport"] }): Promise<FormsReport> {
  const viewport = options.viewport ?? { width: 1280, height: 720 };
  /** 時間を使い切ったため、試さなかった送信。試している途中で打ち切ったものも含める */
  const cut: { form: string; attempt: Attempt }[] = [];
  /** 時間切れ以外の理由で終えられなかった送信 */
  const failed: { form: string; attempt: Attempt; reason: string }[] = [];
  /** shadow root の中の送信ボタンを押せなかった送信 */
  const unpressed: { form: string; attempt: Attempt }[] = [];
  // 試行の失敗を分ける。時間を使い切っていれば、どんな失敗でも時間切れとして数える (閉じたページの例外なども含む)。
  const classify = (plan: FormPlan, attempt: Attempt, error: unknown): null => {
    if (error instanceof UnpressedError) unpressed.push({ form: plan.selector, attempt });
    else if (outOfTime()) cut.push({ form: plan.selector, attempt });
    else failed.push({ form: plan.selector, attempt, reason: error instanceof Error ? error.message.split("\n")[0]!.slice(0, 200) : String(error).slice(0, 200) });
    return null;
  };
  const first = await withPage({ ...options, check: "form_errors", viewport }, async (page) => {
    const found = await page.evaluate(planForms, { limit: MAX_FORMS, maxFields: MAX_FIELDS });
    const attempts: FormAttempt[] = [];
    // 1 つめのフォームの 1 回めの試行は、開いたこのページで行う。失敗しても、検査の全体は止めずに記録する。
    const plan = found.plans[0];
    if (plan) {
      const result = await attemptOn(page, plan, "empty").catch((error: unknown) => classify(plan, "empty", error));
      if (result) attempts.push(result);
    }
    return { ...found, attempts };
  });
  // ページを開くたびに withPage が付ける補足は、結果の notes に移す。試行ごとの結果には残さない。
  const pageNotes = new Set<string>((first as { notes?: string[] }).notes ?? []);
  const carry = (attempt: FormAttempt): FormAttempt => {
    const carried = attempt as FormAttempt & { notes?: string[] };
    for (const note of carried.notes ?? []) pageNotes.add(note);
    delete carried.notes;
    return attempt;
  };
  const forms: FormReport[] = first.plans.map(({ selector, name, submitLabel, purposes, safeguards, fields, fieldsTotal }) => ({
    selector,
    name,
    submitLabel,
    purposes,
    safeguards,
    attempts: [],
    ...(fieldsTotal > fields.length ? { fieldsTotal } : {}),
  }));
  if (first.attempts[0]) forms[0]!.attempts.push(first.attempts[0]);
  // 残りの試行は、そのたびにページを開き直す。1 回めの送信で、ページの状態が変わっているため。
  for (const [index, plan] of first.plans.entries()) {
    for (const attempt of ["empty", "invalid"] as const) {
      if (index === 0 && attempt === "empty") continue;
      // 形式の合わない値を入れられる欄がなければ、2 回めは 1 回めと同じになるので試さない。
      if (attempt === "invalid" && !plan.fields.some((field) => field.type in INVALID_VALUES || field.hasPattern || field.outOfRange !== null)) continue;
      if (outOfTime()) {
        cut.push({ form: plan.selector, attempt });
        continue;
      }
      const result = await withPage({ ...options, check: "form_errors", viewport }, (page) => attemptOn(page, plan, attempt)).catch((error: unknown) => classify(plan, attempt, error));
      if (result) forms[index]!.attempts.push(carry(result));
    }
  }
  return {
    forms,
    skipped: first.skipped,
    ...(first.skippedCustom > 0 ? { skippedCustom: first.skippedCustom } : {}),
    ...(unpressed.length > 0 ? { unpressed } : {}),
    ...(cut.length > 0 ? { outOfTime: { attempts: cut, deadlineMs: deadlineLength() ?? DEFAULT_DEADLINE_MS } } : {}),
    ...(failed.length > 0 ? { failed } : {}),
    ...(pageNotes.size > 0 ? { notes: [...pageNotes] } : {}),
  };
}

async function attemptOn(page: Page, plan: FormPlan, attempt: Attempt): Promise<FormAttempt> {
  // 以後、このページからの通信はすべて止まる。送信の要求も、検証のための問い合わせも外に出ない。
  await freezeNetwork(page);
  // 送信による移動は、始まったことだけを記録して止める。ページはそのまま残るので、送信のあとの様子を読める。
  const hold = await holdNavigations(page);

  const entered: Record<string, string> = {};
  // 入力中に誤りを確かめるフォームは、送信の前にエラーの文章を出す。値を入れる前から見ておく。
  await trackCauses(page);
  await page.evaluate(watchTyping, plan.selector);
  if (attempt === "invalid") {
    for (const field of plan.fields) {
      if (!field.fillable) continue;
      const value = field.outOfRange ?? INVALID_VALUES[field.type] ?? (field.hasPattern ? "!" : FILLER);
      const done = await page
        .locator(field.selector)
        .first()
        .fill(value, { timeout: 1500 })
        .then(() => true)
        .catch(() => false);
      if (done) entered[field.selector] = value;
    }
  }

  await page.evaluate(watchForm, plan.selector);
  const movesBefore = hold.attempts.length;
  const clicked = plan.submitSelector
    ? await page
        .locator(plan.submitSelector)
        .first()
        .click({ timeout: 2000 })
        .then(() => true)
        .catch(() => false)
    : false;
  if (!clicked) {
    // shadow root の中のボタンは、フォームに属さない。押したときの処理 (requestSubmit を呼ぶなど) は部品が決めるので、フォームを直接送信して代えない。
    if (plan.submitInShadow) throw new UnpressedError(`the submit button ${plan.submitSelector} inside a shadow root could not be pressed`);
    await page.evaluate((selector) => (window.__kikori.find(selector) as HTMLFormElement | null)?.requestSubmit(), plan.selector).catch(() => undefined);
  }
  await page.waitForTimeout(SETTLE_MS);
  // 送信ボタンを押したポインタが載ったままだと、ホバーで見える文章 (:hover のヒントなど) が、送信で現れた文章に見える。読む前に、ポインタを画面の隅へ動かす。
  await page.mouse.move(0, 0).catch(() => undefined);

  const moves = hold.attempts.slice(movesBefore);
  // 送信や押したときの処理が始めた移動だけを、送信されたことに数える。タイマーがたまたま重ねて始めた移動は、原因のイベントがない。
  const navigated = moves.some((each) => each.trigger !== null);

  let readError: unknown = null;
  const after = await page.evaluate(readForm, { selector: plan.selector, submitter: clicked ? plan.submitSelector : null, own: [...Object.values(INVALID_VALUES), FILLER] }).catch((error: unknown) => {
    readError = error;
    return null;
  });
  if (!after) {
    // 送信でページが入れ替わると、読み取れない。送信されたものとして扱うのは、ページの移動が起きたときだけ。
    // それ以外の理由で読めなかった試行を、送信されたとは言わない。終えられなかった試行として返す。
    const message = readError instanceof Error ? readError.message : String(readError);
    if (moves.length > 0 || /Execution context was destroyed|navigation/i.test(message)) return { attempt, outcome: "sent", fields: [], appeared: [], focusMovedTo: null };
    throw new Error(`the page could not be read after submitting: ${message.split("\n")[0]!.slice(0, 160)}`);
  }
  // ブラウザの吹き出しが出るのは、検証を外す指定 (novalidate、formnovalidate) がなく、ブラウザが invalid を送り、ページがそれを取り消さなかったときだけ。
  // 欄が不正なだけでは、ブラウザが示したとは言えない。novalidate のフォームでボタンの処理が送信を止めると、何も示されない。
  const outcome: Outcome = after.submitFired
    ? after.defaultPrevented
      ? "handled-by-script"
      : "sent"
    : navigated
      ? "sent"
      : after.browserBubble
        ? "native-validation"
        : after.appeared.length > 0 || after.fields.some((field) => field.ariaInvalid || field.styleChanged)
          ? "handled-by-script"
          : moves.length > 0
            ? "sent"
            : "nothing-happened";
  // 移動を止めなければ、ページは次の画面に替わっていた。送信の途中の表示を、送信のあとの様子として返さない。
  if (outcome === "sent" && moves.length > 0) return { attempt, outcome, fields: [], appeared: [], focusMovedTo: null };
  return {
    attempt,
    outcome,
    fields: after.fields.map((field) => ({ ...field, entered: entered[field.selector] ?? null })),
    appeared: after.appeared,
    ...(after.unattributed.length > 0 ? { unattributed: after.unattributed } : {}),
    focusMovedTo: after.focusMovedTo,
  };
}

export interface FormsVerdict {
  findings: Finding[];
  checked: string[];
  unexamined?: Unexamined[];
  needsJudgment: string[];
  notes: string[];
}

/**
 * 記録から、機械的に言えることを決める。ここで出すのは要確認までで、不適合は出さない。
 * エラーの文面が誤りを伝えているか、直し方を示しているかは、呼び出し側が判断する。
 */
export function judgeForms(report: FormsReport): FormsVerdict {
  const findings: Finding[] = [];
  const notes: string[] = [];
  const checked = new Set<string>();
  const needs = new Set<string>();
  const custom = report.skippedCustom ?? 0;
  for (const form of report.forms) {
    if (form.fieldsTotal === undefined) continue;
    notes.push(
      tr(
        `${form.selector} には ${form.fieldsTotal} 個の欄があり、形式の合わない値を入れて送る試行で値を入れたのは、先頭の ${MAX_FIELDS} 個だけです。残りの欄で誤りがどう示されるかは確かめていません。`,
        `${form.selector} has ${form.fieldsTotal} fields. The attempt with values in the wrong format filled only the first ${MAX_FIELDS}. How errors are shown for the other fields was not checked.`,
      ),
    );
  }
  if (report.skipped - custom > 0) {
    notes.push(tr(`送信ボタンが見つからないなどの理由で、${report.skipped - custom} 件のフォームは試していません。`, `${report.skipped - custom} form(s) were not tried, for example because no submit button was found.`));
  }
  if (custom > 0) {
    notes.push(
      tr(
        `${custom} 件のフォームは、入力欄が開いた shadow root の中か、フォームに関連付けたカスタム要素にしかないので、試していません。その欄の状態とエラーの表示を、送信の前後で読み取れないためです。`,
        `${custom} form(s) were not tried, because their fields are only inside open shadow roots or in form-associated custom elements. The state of those fields and the errors shown cannot be read before and after submitting.`,
      ),
    );
  }
  const unpressed = report.unpressed ?? [];
  for (const each of unpressed) {
    notes.push(
      tr(
        `${each.form} の送信の試行 (${each.attempt === "empty" ? "空のまま" : "形式の合わない値"}) は、shadow root の中の送信ボタンを押せなかったので、試していません。フォームを直接送信すると、ボタンの部品の処理を通らないためです。3.3.1 と 4.1.3 は確かめたことにしていません。`,
        `The submission attempt on ${each.form} (${each.attempt === "empty" ? "left empty" : "with values in the wrong format"}) was not tried, because the submit button inside a shadow root could not be pressed. Submitting the form directly would bypass the button component's own handling. 3.3.1 and 4.1.3 are not counted as checked.`,
      ),
    );
  }
  if (report.outOfTime) {
    const limit = lengthOf(report.outOfTime.deadlineMs);
    const forms = [...new Set(report.outOfTime.attempts.map((cut) => cut.form))];
    notes.push(
      tr(
        `検査の全体に許した時間 (${limit.ja}) を使い切ったため、${report.outOfTime.attempts.length} 回の送信は試していません (${forms.join("、")})。そのときのエラーの示し方は確かめていません。`,
        `The time allowed for the whole check (${limit.en}) ran out, so ${report.outOfTime.attempts.length} submission(s) were not tried (${forms.join(", ")}). How errors are shown in those cases was not checked.`,
      ),
    );
  }

  const failed = report.failed ?? [];
  for (const each of failed) {
    notes.push(
      tr(
        `${each.form} の送信の試行 (${each.attempt === "empty" ? "空のまま" : "形式の合わない値"}) は、途中で失敗したので終えられませんでした (${each.reason})。そのときのエラーの示し方は確かめていないので、3.3.1 と 4.1.3 は確かめたことにしていません。`,
        `The submission attempt on ${each.form} (${each.attempt === "empty" ? "left empty" : "with values in the wrong format"}) failed before it finished (${each.reason}). How errors are shown then was not checked, so 3.3.1 and 4.1.3 are not counted as checked.`,
      ),
    );
  }

  // 2 回の試行で同じ不備が見つかっても、指摘は 1 つにする。
  const reported = new Set<string>();
  const report1 = (key: string, finding: Finding): void => {
    if (reported.has(key)) return;
    reported.add(key);
    findings.push(finding);
  };

  for (const form of report.forms) {
    // 何のフォームかは、内容を見ないと決められない。法的、金融、データの変更にあたるかを判断させる。
    needs.add("3.3.4");
    // 3.3.6 は、情報を送信するすべてのフォームに、取り消し、確認と訂正、見直しのいずれかを求める。
    // https://www.w3.org/WAI/WCAG22/Understanding/error-prevention-all.html
    needs.add("3.3.6");
    let sawError = false;
    for (const attempt of form.attempts) {
      const how = attempt.attempt === "empty" ? tr("空のまま送信したとき", "when submitted empty") : tr("形式の合わない値で送信したとき", "when submitted with wrongly formatted values");
      if (attempt.outcome === "sent") {
        notes.push(
          tr(
            `${form.selector} は、${how}に、そのまま送信されました。通信を止めているので、サーバー側の検証によるエラーの表示は確かめられませんでした。`,
            `${form.selector} was submitted as it was ${how}. The network is blocked, so errors shown after validation on the server could not be checked.`,
          ),
        );
        continue;
      }
      if (attempt.outcome === "nothing-happened") continue;
      if (attempt.outcome === "native-validation") {
        // ブラウザの文面は、誤りのある欄と理由を示す。直し方まで伝えているかは、文面を見て判断させる。
        checked.add("3.3.1");
        needs.add("3.3.3");
        notes.push(
          tr(
            `${form.selector} は、${how}のエラーの表示を、ブラウザ標準の検証に任せています。誤りのある欄と理由は、ブラウザが吹き出しで示します。`,
            `${form.selector} relies on the browser's built-in validation ${how}. The browser shows the field in error and the reason in its own bubble.`,
          ),
        );
        continue;
      }

      // ここからは、ページのスクリプトが送信を止めた場合。
      const marked = attempt.fields.filter((field) => field.ariaInvalid || field.styleChanged || field.invalid);
      if (attempt.appeared.length === 0 && attempt.fields.every((field) => !field.linkedMessage)) {
        // 送信を止めた裏づけがあるときだけ指摘する。何も変わっていなければ、送信が成功しただけかもしれない。
        if (marked.length > 0) {
          report1(`${form.selector} no-text`, {
            sc: criterion("3.3.1"),
            severity: "review",
            selector: marked[0]!.selector,
            message: attempt.unattributed
              ? tr(
                  `${how}に、入力欄の見た目や状態は変わりましたが、送信の処理が誤りを伝える文章を出したとは確かめられませんでした。フォームの外で変わった文章 (「${attempt.unattributed.join("」「")}」) は、送信と関係なく変わったものかもしれません。色や枠線だけで誤りを示していないか確認してください。`,
                  `The fields changed in appearance or state ${how}, but kikori could not confirm that submitting made any text describing the error appear. The text that changed outside the form ("${attempt.unattributed.join('", "')}") may have changed for another reason. Check that errors are not shown by colour or border alone.`,
                )
              : tr(
                  `${how}に、入力欄の見た目や状態は変わりましたが、誤りを伝える文章がどこにも現れませんでした。色や枠線だけで誤りを示していないか確認してください。`,
                  `The fields changed in appearance or state ${how}, but no text describing the error appeared anywhere. Check that errors are not shown by colour or border alone.`,
                ),
            details: { form: form.selector, attempt: attempt.attempt, fields: marked.map((field) => field.selector), ...(attempt.unattributed ? { unattributed: attempt.unattributed } : {}) },
          });
          checked.add("3.3.1");
        }
        continue;
      }

      sawError = true;
      // 欄と結びついていないエラーの文章。どの欄の誤りかが、支援技術には伝わらないおそれがある。
      const linked = new Set(attempt.fields.filter((field) => field.linkedMessage).map((field) => field.selector));
      // 文章の中で欄の名前を挙げていれば、どの欄の誤りかは伝わる。短すぎるラベルは、偶然の一致があるので当てにしない。
      const names = (field: FieldState): boolean => {
        const label = field.label.replace(/[\s:：*＊()（）必須]|required/gi, "").toLowerCase();
        return label.length >= 2 && attempt.appeared.some((text) => text.text.replace(/\s/g, "").toLowerCase().includes(label));
      };
      const loose = marked.filter((field) => !linked.has(field.selector) && !attempt.appeared.some((text) => text.field === field.selector) && !names(field));
      if (loose.length > 0 && attempt.appeared.some((text) => text.field === null)) {
        report1(`${form.selector} loose`, {
          sc: criterion("3.3.1"),
          severity: "review",
          selector: loose[0]!.selector,
          message: tr(
            `${how}に現れたエラーの文章が、入力欄と結びついていません。aria-describedby や aria-errormessage で結びつけるか、文章の中で欄の名前を示してください。`,
            `The error text that appeared ${how} is not tied to its field. Tie it with aria-describedby or aria-errormessage, or name the field in the text.`,
          ),
          details: { form: form.selector, attempt: attempt.attempt, fields: loose.map((field) => field.selector), messages: attempt.appeared.filter((text) => text.field === null).map((text) => text.text) },
        });
      }
      // フォーカスも動かず、通知の領域にもないエラーは、画面を見ていない利用者に伝わらない。
      const announced = attempt.appeared.some((text) => text.announced);
      if (!announced && attempt.focusMovedTo === null && attempt.appeared.length > 0) {
        report1(`${form.selector} silent`, {
          sc: criterion("4.1.3"),
          severity: "review",
          selector: attempt.appeared[0]!.selector,
          message: tr(
            `${how}に現れたエラーが、role="alert" や aria-live の領域になく、フォーカスも動きません。支援技術の利用者に、エラーが出たことが伝わらないおそれがあります。`,
            `The errors that appeared ${how} are not in a role="alert" or aria-live region, and focus does not move. Users of assistive technology may not learn that an error occurred.`,
          ),
          details: { form: form.selector, attempt: attempt.attempt, messages: attempt.appeared.map((text) => text.text) },
        });
      }
      checked.add("3.3.1");
      checked.add("4.1.3");
    }
    // エラーが出たら、文面が誤りと直し方を伝えているかを判断させる。
    if (sawError) for (const id of ["3.3.1", "3.3.3"]) needs.add(id);
  }
  const scope = new Scope("form_errors");
  scope.checked(...[...checked].sort());
  // エラーの示し方 (3.3.1) と、読み上げられるか (4.1.3) は、試さなかった送信や、値を入れなかった欄の分を確かめていない。
  const tried = report.forms.length;
  const total = tried + report.skipped;
  if (report.skipped > 0) {
    scope.missed(
      ["3.3.1", "4.1.3"],
      tr(`送信を試したフォームは ${total} 件のうち ${tried} 件です。残りのフォームで誤りがどう示されるかは、確かめていません。`, `Submitting was tried on ${tried} of ${total} forms. How errors are shown in the others was not checked.`),
    );
  }
  if (report.forms.some((form) => form.fieldsTotal !== undefined)) {
    scope.missed(["3.3.1", "4.1.3"], tr(`欄の多いフォームで値を入れたのは、先頭の ${MAX_FIELDS} 個の欄だけです。`, `In forms with many fields, only the first ${MAX_FIELDS} fields were filled.`));
  }
  if (failed.length > 0 || unpressed.length > 0 || report.outOfTime) {
    scope.missed(["3.3.1", "4.1.3"], tr("終えられなかった送信の試行があります。そのときのエラーの示し方は、確かめていません。", "Some submission attempts did not finish. How errors are shown in those cases was not checked."));
  }
  return { findings, ...scope.result(), needsJudgment: [...needs].sort(), notes };
}

/** ブラウザ側で実行する。試すフォームと、その欄を決める。 */
function planForms({ limit, maxFields }: { limit: number; maxFields: number }): { plans: FormPlan[]; skipped: number; skippedCustom: number } {
  const kikori = window.__kikori;
  const clean = (value: string | null | undefined, max = 80): string => (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const FIELD = 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]), select, textarea';
  const TEXT_LIKE = new Set(["text", "email", "url", "tel", "search", "password", ""]);
  const SAFEGUARD = /confirm|review|undo|cancel|確認|見直|取り消|キャンセル|戻る/i;
  const plans: FormPlan[] = [];
  let skipped = 0;
  let skippedCustom = 0;
  for (const form of Array.from(document.querySelectorAll("form"))) {
    // フォームに属する部品は、form 属性でフォームの外から結び付けることもできる。子孫ではなく、部品が属するフォームで集める。
    // form.elements は、画像の送信ボタン (input type="image") を含まない (HTML の仕様) ので、部品の form で確かめる。
    // 開いた shadow root の中の入力欄は、document の query にも form.elements にも入らないことがある。
    const owned = <T extends HTMLElement>(selector: string): T[] =>
      Array.from(document.querySelectorAll<T>(selector)).filter((el) => (el as unknown as { form?: HTMLFormElement | null }).form === form);
    // shadow root の中だけを探す。フォームの子孫 (light DOM) は、上の owned で、属するフォームを確かめて集める。
    // 子孫から探すと、form 属性で別のフォームに属する部品まで拾ってしまう。
    const shadowRoots = kikori.openRoots(form);
    // shadow root の中の入力欄は、フォームに属さない (form の値は null)。ブラウザの検証も送信の内容も、それらを含まない。
    const shadowFields = shadowRoots
      .flatMap((root) => Array.from(root.querySelectorAll(FIELD)))
      .filter((el) => kikori.isVisible(el) && !el.matches(":disabled"));
    const fromElements = Array.from(form.elements).filter((el) => {
      if (el instanceof HTMLInputElement && ["hidden", "submit", "button", "reset", "image"].includes(el.type)) return false;
      return el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement;
    });
    const fields = [...new Set<Element>([...owned(FIELD), ...fromElements])].filter(
      (el): el is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement =>
        (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) && kikori.isVisible(el) && !el.matches(":disabled"),
    );
    // 見える欄が開いた shadow root の中にしかないフォームは、試さずに数える。その欄の状態とエラーの表示は、送信の前後で読み取れないため。
    // フォームに関連付けたカスタム要素にしか欄がないときも、同じく数える。黙って捨てない。
    // light DOM にも欄があれば試す。shadow root の中の欄はフォームに属さないので、ブラウザの検証にも送信にも加わらない。
    // 欄がどれも隠れているか無効なフォーム (閉じたモーダルの中のログインなど) は、見えていないので、数えない。
    // カスタム要素は、中身がなければ箱を持たないことがある。見えているかは、フォームの側で見る。
    const customOnly = fields.length === 0 && kikori.isVisible(form) && Array.from(form.elements).some((el) => el.tagName.includes("-"));
    if ((fields.length === 0 && shadowFields.length > 0) || customOnly) {
      skipped++;
      skippedCustom++;
      continue;
    }
    if (fields.length === 0) continue;
    const SUBMIT = 'button:not([type="button"]):not([type="reset"]), input[type="submit"], input[type="image"]';
    const shadowSubmits = shadowRoots.flatMap((root) => Array.from(root.querySelectorAll<HTMLElement>(SUBMIT)));
    const submit = [...owned<HTMLElement>(SUBMIT), ...shadowSubmits].find((el) => kikori.isVisible(el));
    if (!submit || plans.length >= limit) {
      skipped++;
      continue;
    }
    const heading = kikori.flatQuery(form, "legend, h1, h2, h3, h4, h5, h6")[0];
    plans.push({
      selector: kikori.selector(form),
      // 名前の計算 (accname 1.2) の順に、aria-labelledby の参照先の文字を先に使い、なければ aria-label を使う。
      // 参照先がどれもないときと、空や空白だけの aria-label は、名前にならない。
      name: clean(kikori.ariaName(form) || kikori.wordsOf(heading) || form.getAttribute("name") || ""),
      // shadow root の中のボタンの文字は、slot でホストから差し込まれることが多い。ボタン自身に文字がなければ、ホストの文字を使う。
      submitLabel: clean(
        submit instanceof HTMLInputElement
          ? submit.value || submit.alt
          : kikori.wordsOf(submit).trim() || submit.getAttribute("aria-label") || (submit.getRootNode() instanceof ShadowRoot ? kikori.wordsOf((submit.getRootNode() as ShadowRoot).host) : ""),
      ),
      submitSelector: kikori.selector(submit),
      submitInShadow: submit.getRootNode() instanceof ShadowRoot,
      purposes: [...new Set(fields.map((el) => el.getAttribute("autocomplete") ?? "").filter((value) => value && value !== "off" && value !== "on"))].slice(0, 12),
      safeguards: Array.from(new Set([...form.querySelectorAll<HTMLElement>('input[type="checkbox"], button, a[href], [role="button"]'), ...owned<HTMLElement>('input[type="checkbox"], button')]))
        .map((el) => clean(el instanceof HTMLInputElement ? (kikori.wordsOf(el.labels?.[0]) || el.getAttribute("aria-label")) : kikori.wordsOf(el) || el.getAttribute("aria-label")))
        .filter((text) => SAFEGUARD.test(text))
        .slice(0, 5),
      fieldsTotal: fields.length,
      fields: fields.slice(0, maxFields).map((el) => {
        const type = el instanceof HTMLInputElement ? el.type : el.tagName.toLowerCase();
        // 数を入れる欄には、範囲の外の数を入れる。範囲は、max と min の属性から決める。属性がなければ、大きな数を入れる。
        // 範囲が文章でしか書かれていない欄は、その範囲を読み取らない。
        const numeric = el instanceof HTMLInputElement && !el.readOnly && (type === "number" || /^(numeric|decimal)$/.test(el.inputMode));
        const bound = (name: "max" | "min"): number | null => {
          const raw = el.getAttribute(name);
          const value = raw === null ? NaN : Number(raw);
          return Number.isFinite(value) ? value : null;
        };
        const max = numeric ? bound("max") : null;
        const min = numeric ? bound("min") : null;
        const outOfRange = !numeric ? null : max !== null ? String(max + 1) : min !== null ? String(min - 1) : "9999";
        return {
          selector: kikori.selector(el),
          type,
          hasPattern: el instanceof HTMLInputElement && el.hasAttribute("pattern"),
          outOfRange,
          fillable: (el instanceof HTMLInputElement && (TEXT_LIKE.has(type) || (type === "number" && outOfRange !== null)) && !el.readOnly) || (el instanceof HTMLTextAreaElement && !el.readOnly),
        };
      }),
    });
  }
  // shadow root の中に置かれたフォームも試さない。欄の状態を読み取れないのは同じなので、黙って捨てずに数える。
  for (const form of kikori.queryAll<HTMLFormElement>("form")) {
    if (!(form.getRootNode() instanceof ShadowRoot)) continue;
    if (!kikori.flatQuery(form, FIELD).some((el) => kikori.isVisible(el) && !el.matches(":disabled"))) continue;
    skipped++;
    skippedCustom++;
  }
  return { plans, skipped, skippedCustom };
}

interface WatchState {
  submitFired: boolean;
  defaultPrevented: boolean;
  /** ブラウザが送った invalid のうち、ページが取り消さなかったものがあったか。あれば、ブラウザが吹き出しで誤りを示した。 */
  browserBubble: boolean;
  /** 送信のあとを読み始めたか。読むときに検査が起こしたイベントは、数えない。 */
  reading: boolean;
  focusBefore: Element | null;
  changed: Set<Node>;
  /** 書き換えと、それを起こしたイベントの記録 */
  log: ChangeLog;
  /** 属性 (class、style、hidden、aria-hidden) が変わった要素 */
  restyled: Set<Element>;
  /** 送信の前に、文字を直接持っていて、見えていなかった要素 */
  hiddenBefore: Set<Element>;
  before: Map<Element, { style: string; linked: string }>;
}

declare global {
  interface Window {
    __kikoriForm?: WatchState;
    /** 値を入れる間の見張り。linked は、欄に結び付いた文章 (aria-describedby と aria-errormessage の先) のうち、見えているもの。before は、値を入れる前のその文章。changed は、値を入れる間に変わったもの。フォーカスだけで変わったものは、入力の説明なので入れない。 */
    __kikoriTyping?: { linked(el: Element): string; before: Map<Element, string>; changed: Set<Node>; log: ChangeLog };
  }
}

/** ブラウザ側で実行する。値を入れる前の、欄に結び付いた文章を覚え、値を入れる間に変わったところを記録しはじめる。watchForm と readForm も、ここに置いた linked で読む。 */
function watchTyping(selector: string): void {
  const kikori = window.__kikori;
  const linked = (el: Element): string =>
    kikori.squeeze(
      ["aria-describedby", "aria-errormessage"]
        .flatMap((name) => kikori.referencedBy(el, name))
        .filter((target) => kikori.isVisible(target))
        .map((target) => kikori.wordsOf(target))
        .join(" "),
    );
  const form = kikori.find(selector) as HTMLFormElement | null;
  const changed = new Set<Node>();
  const watched = { childList: true, characterData: true, attributes: true, attributeFilter: ["hidden", "class", "style", "aria-hidden"] };
  window.__kikoriTyping = {
    linked,
    changed,
    before: new Map(Array.from(form?.elements ?? []).map((el) => [el, linked(el)])),
    log: window.__kikoriCauses!.watchChanges(document.body ?? document.documentElement, watched, (records, from) => {
      if (from && /^focus(in)?$/.test(from.type)) return;
      for (const record of records) for (const node of [record.target, ...record.addedNodes]) changed.add(node);
    }),
  };
}

/** ブラウザ側で実行する。送信の前の状態を覚え、送信のあとに変わったところを記録しはじめる。 */
function watchForm(selector: string): void {
  const kikori = window.__kikori;
  window.__kikoriTyping!.log.stop();
  const form = kikori.find(selector);
  const FIELD = 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]), select, textarea';
  // 欄は、form 属性でフォームの外から結び付いたものも含める (planForms と同じ集め方)。
  const fields = Array.from(document.querySelectorAll(FIELD)).filter((el) => form !== null && (el as HTMLInputElement).form === form);
  // 送信のあとに、囲みやフォームの class が変わるだけで現れる文章がある。その文章を見つけるために、いま見えていない文字の要素を覚えておく。
  // 探すのは、欄が aria-describedby と aria-errormessage で指す要素、フォーム、フォームの外にある欄の囲み (親と、その親) の中だけ。
  // ページ全体から探すと、隠れた大きなメニューのような、フォームと関係のない要素で上限が埋まるため。
  const roots = new Set<Element>();
  for (const el of fields) {
    for (const id of `${el.getAttribute("aria-describedby") ?? ""} ${el.getAttribute("aria-errormessage") ?? ""}`.split(/\s+/)) {
      const target = id ? window.__kikori.byId(el, id) : null;
      if (target) roots.add(target);
    }
  }
  if (form) roots.add(form);
  for (const el of fields) {
    if (form?.contains(el)) continue;
    const container = el.parentElement?.parentElement ?? el.parentElement;
    if (container && container !== document.body && container !== document.documentElement) roots.add(container);
  }
  const hiddenBefore = new Set<Element>();
  const remember = (el: Element): void => {
    if (hiddenBefore.has(el) || /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT|OPTION)$/.test(el.tagName)) return;
    if (kikori.ownWords(el).trim() !== "" && !kikori.isVisible(el)) hiddenBefore.add(el);
  };
  collect: for (const root of roots) {
    for (const el of [root, ...kikori.flatQuery(root, "*")]) {
      if (hiddenBefore.size >= 3000) break collect;
      remember(el);
    }
  }
  const styleOf = (el: Element): string => {
    const style = getComputedStyle(el);
    return [style.borderTopColor, style.borderBottomColor, style.outlineColor, style.outlineStyle, style.backgroundColor, style.boxShadow].join("|");
  };
  const changed = new Set<Node>();
  const restyled = new Set<Element>();
  // MutationObserver は shadow root の中を知らせない。部品が自分の中に書くエラーを見落とさないよう、開いた shadow root も監視する。
  const watched = { childList: true, characterData: true, attributes: true, attributeFilter: ["hidden", "class", "style", "aria-hidden"] };
  const log = window.__kikoriCauses!.watchChanges(document.body ?? document.documentElement, watched, (records) => {
    for (const record of records) {
      if (record.type === "childList") record.addedNodes.forEach((node) => changed.add(node));
      if (record.type === "attributes" && record.target instanceof Element) restyled.add(record.target);
      changed.add(record.target);
    }
  });
  const state: WatchState = {
    submitFired: false,
    defaultPrevented: false,
    browserBubble: false,
    reading: false,
    focusBefore: document.activeElement,
    changed,
    log,
    restyled,
    hiddenBefore,
    before: new Map(fields.map((el) => [el, { style: styleOf(el), linked: window.__kikoriTyping!.linked(el) }])),
  };
  // ページ自身の処理が終わったあとで、既定の送信が止められたかを読む。
  window.addEventListener(
    "submit",
    (event) => {
      if (event.target !== form) return;
      state.submitFired = true;
      setTimeout(() => {
        state.defaultPrevented = event.defaultPrevented;
      }, 0);
    },
    true,
  );
  // ページのスクリプトが checkValidity() を呼んでも、ブラウザは invalid を送るが、吹き出しは出さない。その間の invalid は数えない。
  // reportValidity() は吹き出しを出すので、数える。
  let checking = 0;
  for (const proto of [HTMLFormElement, HTMLInputElement, HTMLSelectElement, HTMLTextAreaElement, HTMLButtonElement, HTMLFieldSetElement, HTMLOutputElement, HTMLObjectElement].map((type) => type.prototype)) {
    const check = proto.checkValidity;
    proto.checkValidity = function (this: HTMLElement): boolean {
      checking++;
      try {
        return Reflect.apply(check, this, []) as boolean;
      } finally {
        checking--;
      }
    };
  }
  // invalid は泡立たないので、捕捉の段階で受ける。ページのスクリプトが送った invalid (isTrusted が false) は、ブラウザの検証ではない。
  // ページが取り消したかは、ページ自身の処理が終わったあとで読む。
  window.addEventListener(
    "invalid",
    (event) => {
      if (state.reading || checking > 0 || !event.isTrusted || !(event.target instanceof Element) || (event.target as HTMLInputElement).form !== form) return;
      setTimeout(() => {
        if (!event.defaultPrevented && !state.reading) state.browserBubble = true;
      }, 0);
    },
    true,
  );
  window.__kikoriForm = state;
}

/** ブラウザ側で実行する。送信のあとの状態を読む。 */
function readForm({ selector, submitter, own }: { selector: string; submitter: string | null; own: string[] }): { submitFired: boolean; defaultPrevented: boolean; browserBubble: boolean; fields: Omit<FieldState, "entered">[]; appeared: AppearedText[]; unattributed: string[]; focusMovedTo: string | null } {
  const kikori = window.__kikori;
  const state = window.__kikoriForm!;
  state.reading = true;
  state.log.stop();
  const form = kikori.find(selector);
  if (!form) throw new Error(`the form ${selector} is no longer on the page`);
  const clean = (value: string | null | undefined, max = 160): string => (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const styleOf = (el: Element): string => {
    const style = getComputedStyle(el);
    return [style.borderTopColor, style.borderBottomColor, style.outlineColor, style.outlineStyle, style.backgroundColor, style.boxShadow].join("|");
  };
  const linkedIds = (el: Element): string[] => `${el.getAttribute("aria-describedby") ?? ""} ${el.getAttribute("aria-errormessage") ?? ""}`.split(/\s+/).filter(Boolean);
  const active = document.activeElement;

  // 欄と結びついた要素。現れた文章がどの欄のものかを決めるために使う。
  const owner = new Map<Element, Element>();
  const fieldElements = Array.from(state.before.keys()).filter((el) => el.isConnected);
  for (const el of fieldElements) {
    for (const id of linkedIds(el)) {
      const target = window.__kikori.byId(el, id);
      if (target) owner.set(target, el);
    }
    for (const label of Array.from((el as HTMLInputElement).labels ?? [])) owner.set(label, el);
  }
  const ownerOf = (el: Element): Element | null => {
    for (let node: Element | null = el; node; node = kikori.flatParent(node)) {
      const found = owner.get(node);
      if (found) return found;
    }
    return null;
  };

  /**
   * ブラウザの文は、欄の値を引用することがある (メールアドレスの形式が違うときなど)。
   * kikori が入れた値はそのまま、ページがもともと入れていた値 (ログインした人のアドレスなど) は *** に置き換える。
   */
  const messageOf = (input: HTMLInputElement): string => {
    let message = input.validationMessage ?? "";
    if (typeof input.value !== "string") return message;
    // Chromium は、@ の前か後ろだけを引用することもある。
    for (const part of [input.value, ...input.value.split(/[@,]/)].map((each) => each.trim())) if (part.length >= 2 && !own.includes(part)) message = message.split(part).join("***");
    return message;
  };
  const typing = window.__kikoriTyping!;
  /** 値を入れる間に変わった要素。body とフォームは、中のどれが変わったのか分からないので除く。 */
  const changedWhileTyping = [...typing.changed].flatMap((node) => kikori.ownerOf(node) ?? []).filter((el) => el.isConnected && el !== document.body && el !== form);
  const touched = (el: Element): boolean => changedWhileTyping.some((each) => kikori.flatContains(each, el) || kikori.flatContains(el, each));
  /** 値を入れたときに、欄に結び付いた所に出て、送信のあとも残っている文章の要素 */
  const shown = new Set<Element>();
  const fields = fieldElements.map((el) => {
    const input = el as HTMLInputElement;
    const previous = state.before.get(el)!;
    const linkedNow = typing.linked(el);
    const invalid = input.validity !== undefined && !input.validity.valid;
    const ariaInvalid = el.getAttribute("aria-invalid") === "true";
    // 値を入れたときに出たエラーは、送信の前後で変わらないことがある。誤りのある欄では、値を入れる前とも比べる。
    // 入力した文字数や、入力した値を写す表示は、エラーに数えない。値を引用したエラーとは見分けられないので、送信の前後だけで比べる。
    const typed = typing.before.get(el);
    const echoes = typeof input.value === "string" && input.value !== "" && linkedNow.includes(input.value);
    const targets = ["aria-describedby", "aria-errormessage"].flatMap((name) => kikori.referencedBy(el, name)).filter(touched);
    const shownWhileTyping = (invalid || ariaInvalid) && typed !== undefined && !echoes && targets.length > 0 && kikori.gist(typed) !== kikori.gist(linkedNow);
    if (shownWhileTyping) for (const target of targets) shown.add(target);
    // フォーカスが移っただけで変わる見た目を、誤りの表示と取り違えない。
    const focused = el === active;
    return {
      selector: kikori.selector(el),
      label: clean(kikori.wordsOf(input.labels?.[0]) || el.getAttribute("aria-label")?.trim() || el.getAttribute("placeholder") || el.getAttribute("name"), 80),
      type: el instanceof HTMLInputElement ? el.type : el.tagName.toLowerCase(),
      required: input.required === true || el.getAttribute("aria-required") === "true",
      // checkValidity() は invalid を送るので、validity を読む。
      invalid,
      ariaInvalid,
      validationMessage: clean(messageOf(input)),
      linkedMessage: linkedNow !== previous.linked || shownWhileTyping ? clean(linkedNow) : "",
      styleChanged: !focused && styleOf(el) !== previous.style,
    };
  });

  // 現れた、または変わった文章。いちばん内側の要素だけを残す。
  const candidates = new Set<Element>();
  /** 候補のうち、イベントの処理が変えたとは分からないもの。値は、変わった回数。 */
  const uncaused = new Map<Element, number>();
  const consider = (nodes: Iterable<Node>, log: ChangeLog["rewritten"], keep: (el: Element) => boolean): void => {
    for (const node of nodes) {
      const el = kikori.ownerOf(node);
      if (!el || !el.isConnected || el === document.body || el === form || !keep(el)) continue;
      if (/^(SCRIPT|STYLE|TEMPLATE|INPUT|SELECT|TEXTAREA|OPTION)$/.test(el.tagName)) continue;
      candidates.add(el);
      if (!log.caused.has(node)) uncaused.set(el, Math.max(uncaused.get(el) ?? 0, log.uncaused.get(node) ?? 0));
    }
  };
  const { rewritten } = state.log;
  consider(state.changed, state.log, () => true);
  // 値を入れたときに現れて、送信でもう一度書かれた文章は、同じ文字でも、送信で示した文章に数える。前からあった文章の書き直しは数えない。
  consider([...rewritten.caused, ...rewritten.uncaused.keys()], rewritten, touched);
  for (const node of [...state.log.caused, ...rewritten.caused]) {
    const el = kikori.ownerOf(node);
    if (el) uncaused.delete(el);
  }
  // 書き直さずに残した文章も、送信のあとに示しているエラーに数える。
  for (const el of shown) candidates.add(el);
  // 欄を含む囲みとフォームの属性が変わったときは、その中で、隠れていたのに見えるようになった文字の要素を候補にする。
  // 囲みそのものはエラーの文章ではないので、下の繰り返しでは外れる。body は、ページ全体の状態を表す class が付くことが多く、送信と関係のない文章まで拾うので見ない。
  const restyled = Array.from(state.restyled).filter((el) => el.isConnected && el !== document.body && (el === form || kikori.flatQuery(el, "input, select, textarea, form").length > 0));
  for (const inner of state.hiddenBefore) {
    if (inner.isConnected && !kikori.flatClosest(inner, "input, select, textarea, option") && restyled.some((el) => kikori.flatContains(el, inner))) candidates.add(inner);
  }
  // 見えているかは、要素ごとに一度だけ調べる。
  // フォーカスだけで見える文章 (input:focus + .hint のようなもの) は、送信で現れた文章ではない。
  // 誤りの欄へフォーカスが移ると見えるので、フォーカスを外しても見えているものだけを残し、そのあとでフォーカスを戻す。
  // ポインタを載せただけで見える文章は、呼び出し側でポインタを画面の隅へ動かしてから読むことで外す。
  const visible = new Set(Array.from(candidates).filter((el) => kikori.isVisible(el)));
  if (active instanceof HTMLElement && active !== document.body && visible.size > 0) {
    active.blur();
    for (const el of visible) if (!kikori.isVisible(el)) visible.delete(el);
    active.focus({ preventScroll: true });
  }
  const appeared: AppearedText[] = [];
  const texts = new Set<string>();
  const unattributed: string[] = [];
  for (const el of visible) {
    // 入力欄を含む大きな枠は、エラーの文章そのものではない。
    if (kikori.flatQuery(el, "input, select, textarea, form").length > 0) continue;
    if (Array.from(visible).some((other) => other !== el && kikori.flatContains(el, other) && clean(kikori.wordsOf(other)).length > 0)) continue;
    const text = clean(kikori.wordsOf(el));
    if (text.length === 0 || texts.has(text)) continue;
    texts.add(text);
    const field = ownerOf(el);
    const announced = kikori.flatClosest(el, '[role="alert"], [role="status"], [role="log"], output, [aria-live="polite" i], [aria-live="assertive" i]') !== null;
    // 送信の処理が変えたとは分からない文章は、フォームの中、欄に結び付いた所、ライブリージョンにあれば、エラーかもしれないので残す。
    // それ以外と、くり返し変わり続けるものは、送信で現れた文章に数えない。
    const times = uncaused.get(el);
    if (times !== undefined && (times >= 3 || (!kikori.flatContains(form, el) && field === null && !announced))) {
      if (unattributed.length < 5) unattributed.push(text);
      continue;
    }
    appeared.push({
      selector: kikori.selector(el),
      text,
      field: field ? kikori.selector(field) : null,
      // 状態のメッセージを伝える領域。role の log と、暗黙に status の役割を持つ output も含める (WAI-ARIA 1.2、HTML-AAM)。
      announced,
    });
    if (appeared.length >= 12) break;
  }

  // 入力した最後の欄にフォーカスが残っていることがある。その欄が誤りなら、フォーカスは誤りの場所にある。
  const onInvalidField = active !== null && state.before.has(active) && (active.getAttribute("aria-invalid") === "true" || (active as HTMLInputElement).validity?.valid === false);
  const moved = active && (active !== state.focusBefore || onInvalidField) && active !== document.body && !active.matches('button, input[type="submit"], input[type="image"]');
  // novalidate のフォームと、formnovalidate の送信ボタンでは、ブラウザは誤りを示さない。ページのスクリプトが checkValidity() を呼んでも、invalid は届く。
  // 送信ボタンは、shadow root の中にあると " >> " でつないだセレクタになる。document.querySelector では読めない。
  const pressed = submitter ? (kikori.find(submitter) as HTMLButtonElement | HTMLInputElement | null) : null;
  const validationOff = (form as HTMLFormElement).noValidate === true || pressed?.formNoValidate === true;
  return { submitFired: state.submitFired, defaultPrevented: state.defaultPrevented, browserBubble: state.browserBubble && !validationOff, fields, appeared, unattributed, focusMovedTo: moved ? kikori.selector(active) : null };
}
