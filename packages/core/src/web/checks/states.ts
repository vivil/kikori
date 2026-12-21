import type { Level, WcagVersion } from "../../criteria.js";
import { summarize, type CheckResult } from "../../types.js";
import { judgeStates, probeStates } from "../states.js";
import { notesOf } from "./notes.js";

export interface StatesCheckOptions {
  url: string;
  /** 目標とする適合レベル。既定値は AA。 */
  level?: Level;
  /** 対象とする WCAG のバージョン。既定値は 2.2。 */
  wcag?: WcagVersion;
  width?: number;
  height?: number;
  waitForSelector?: string;
  waitMs?: number;
}

/**
 * 開閉を宣言している部品を 1 つずつ押して、現れた内容を調べる。
 * 押す部品は kikori が決める。押す前に、GET 以外の通信を止める。
 */
export async function checkStates(options: StatesCheckOptions): Promise<CheckResult> {
  const viewport = { width: options.width ?? 1280, height: options.height ?? 720 };
  const report = await probeStates({ ...options, viewport, level: options.level ?? "AA", wcag: options.wcag ?? "2.2" });
  const verdict = judgeStates(report);
  return {
    check: "states",
    url: options.url,
    viewport,
    summary: summarize(verdict.findings),
    findings: verdict.findings,
    // 押したのは一部の部品だけ。指摘がなくても、その達成基準を調べたとは言わない。
    checked: [],
    data: {
      states: report.states.map(({ findings: _findings, checkNotes: _notes, ...state }) => state),
      skipped: report.skipped,
      undeclared: report.undeclared,
      // 時間の上限に達したため、押さなかった部品
      ...(report.outOfTime ? { notPressedForTime: report.outOfTime.widgets.map(({ selector, name, kind }) => ({ selector, name, kind })) } : {}),
    },
    // ページを開いたときの補足 (止めた読み込みなど) も、検査の補足と合わせて返す。
    ...(notesOf(report.notes, verdict.notes).length > 0 ? { notes: notesOf(report.notes, verdict.notes) } : {}),
  };
}
