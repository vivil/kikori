import { AsyncLocalStorage } from "node:async_hooks";

/**
 * 時間のかかるツールの進み具合を、クライアントに知らせる。
 *
 * クライアントが要求に progressToken を付けてきたときだけ知らせる。付いていなければ、何もしない。
 * 知らせるのは、いま何をしているかの短い文と、ここまでに始めた段階の数。全体の数は、前もって分からないので付けない。
 * 知らせを送れなくても、検査は止めない。
 */

type Send = (progress: number, message: string) => void;

interface Reporter {
  send: Send;
  done: number;
  stage: string;
}

const active = new AsyncLocalStorage<Reporter>();

/** ツールを 1 回実行する間、進み具合を send で知らせる。 */
export function withProgress<T>(send: Send, run: () => Promise<T>): Promise<T> {
  return active.run({ send, done: 0, stage: "" }, run);
}

/** 新しい段階を始めたことを知らせる。 */
export function step(message: string): void {
  const reporter = active.getStore();
  if (!reporter) return;
  reporter.done += 1;
  try {
    reporter.send(reporter.done, `${reporter.stage}${message}`);
  } catch {
    // 知らせを送れなくても、検査は続ける。
  }
}

/** これから知らせる文の前に付ける、いまの場所 (何ページ目か、など) を決める。空文字で外す。 */
export function setStage(stage: string): void {
  const reporter = active.getStore();
  if (reporter) reporter.stage = stage;
}
