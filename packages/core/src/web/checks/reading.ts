import { summarize, type CheckResult } from "../../types.js";
import { JA_READINGS } from "../jaReadings.js";
import { withPage } from "../page.js";
import { judgeReading, probeReading, READING_SOURCES } from "../reading.js";

export interface JaReadingOptions {
  url: string;
  width?: number;
  height?: number;
  waitForSelector?: string;
  waitMs?: number;
}

/**
 * 日本語の文章のうち、スクリーンリーダーが書き手の意図と違って読みそうな箇所を調べる。
 * 達成基準 1.3.2 にあたるものは要確認として返す。それ以外は、WCAG の指摘とは分けて data.readingNotes に返す。
 * 読みが複数ある語の候補があるときは、達成基準 3.1.6 を判断待ちにする。
 */
export async function checkJaReading(options: JaReadingOptions): Promise<CheckResult> {
  const viewport = { width: options.width ?? 1280, height: options.height ?? 720 };
  return withPage({ ...options, check: "ja_reading", viewport, mustStay: true, holdMoves: "note" }, async (page) => {
    const report = await probeReading(page, JA_READINGS);
    const verdict = judgeReading(report);
    return {
      check: "ja_reading",
      url: options.url,
      viewport,
      summary: summarize(verdict.findings),
      findings: verdict.findings,
      // 見つからなくても、1.3.2 を調べたとは言わない。拾うのは、機械的に分かる一部の書き方だけ。
      checked: [],
      ...(verdict.needsJudgment.length > 0 ? { needsJudgment: verdict.needsJudgment } : {}),
      data: {
        japanese: report.japanese,
        // 達成基準に収まらないものは、指摘にせず、ここに並べる。
        readingNotes: report.notes.filter((note) => note.kind !== "spaced-characters" && note.kind !== "broken-by-line-breaks"),
        counts: report.counts,
        symbolsInBody: report.symbolsInBody,
        ambiguousReadings: report.candidates,
        truncated: report.truncated,
        sources: READING_SOURCES,
      },
      ...(verdict.notes.length > 0 ? { notes: verdict.notes } : {}),
    };
  });
}
