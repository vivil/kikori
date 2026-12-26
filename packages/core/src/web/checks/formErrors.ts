import { summarize, type CheckResult } from "../../types.js";
import { judgeForms, probeForms } from "../forms.js";
import { notesOf } from "./notes.js";

export interface FormErrorsOptions {
  url: string;
  width?: number;
  height?: number;
  waitForSelector?: string;
  waitMs?: number;
}

/**
 * フォームを、空のままと、形式の合わない値で送信してみて、エラーの示し方を調べる。
 * 通信は止めるので、送信の要求は外に出ない。入力するのは、あらかじめ決めた値だけ。
 */
export async function checkFormErrors(options: FormErrorsOptions): Promise<CheckResult> {
  const viewport = { width: options.width ?? 1280, height: options.height ?? 720 };
  const report = await probeForms({ ...options, viewport });
  const verdict = judgeForms(report);
  // ページを開いたときの補足 (止めた読み込みなど) も、検査の補足と合わせて返す。
  const notes = notesOf(report.notes, verdict.notes);
  return {
    check: "form_errors",
    url: options.url,
    viewport,
    summary: summarize(verdict.findings),
    findings: verdict.findings,
    checked: verdict.checked,
    ...(verdict.unexamined ? { unexamined: verdict.unexamined } : {}),
    ...(verdict.needsJudgment.length > 0 ? { needsJudgment: verdict.needsJudgment } : {}),
    data: { forms: report.forms },
    ...(notes.length > 0 ? { notes } : {}),
  };
}
