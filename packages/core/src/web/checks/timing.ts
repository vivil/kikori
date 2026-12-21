import { summarize, type CheckResult } from "../../types.js";
import { judgeTimeLimits, probeTimeLimits } from "../timing.js";
import { notesOf } from "./notes.js";

export interface TimeLimitsOptions {
  url: string;
  width?: number;
  height?: number;
  waitForSelector?: string;
  waitMs?: number;
}

/**
 * ページの時計を 2 時間ぶん進めて、スクリプトによる移動、ダイアログ、時間切れの通知を探す。
 * 見つけたものは要確認として返す。時間制限にあたるか、延長できるかは、呼び出し側が判断する。
 */
export async function checkTimeLimits(options: TimeLimitsOptions): Promise<CheckResult> {
  const viewport = { width: options.width ?? 1280, height: options.height ?? 720 };
  const report = await probeTimeLimits({ ...options, viewport });
  const verdict = judgeTimeLimits(report);
  return {
    check: "time_limits",
    url: options.url,
    viewport,
    summary: summarize(verdict.findings),
    findings: verdict.findings,
    // 何も起きなくても、時間制限がないとは言えない。サーバー側で切れるセッションは見えないため。
    checked: [],
    ...(verdict.needsJudgment.length > 0 ? { needsJudgment: verdict.needsJudgment } : {}),
    data: { events: report.events, advancedSeconds: report.advancedSeconds },
    // ページを開いたときの補足 (止めた読み込みなど) も、検査の補足と合わせて返す。
    ...(notesOf(report.notes, verdict.notes).length > 0 ? { notes: notesOf(report.notes, verdict.notes) } : {}),
  };
}
