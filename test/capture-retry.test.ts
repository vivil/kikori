import assert from "node:assert/strict";
import { test } from "node:test";
import { retryFailedCaptures } from "../packages/core/src/web/page.js";

// ブラウザは、ページの描画が切り替わる瞬間に重なると、画面を撮れないことがある。1 回の失敗で検査の全体を失敗させない。

/** 決まった回数だけ失敗してから成功する、画面を撮る処理の代わり */
function fakePage(failures: Error[]): { page: Parameters<typeof retryFailedCaptures>[0]; calls: () => number; waits: number[] } {
  let calls = 0;
  const waits: number[] = [];
  const page = {
    screenshot: async (): Promise<Buffer> => {
      const error = failures[calls++];
      if (error) throw error;
      return Buffer.from("image");
    },
    waitForTimeout: async (ms: number): Promise<void> => {
      waits.push(ms);
    },
  } as unknown as Parameters<typeof retryFailedCaptures>[0];
  return { page, calls: () => calls, waits };
}

const captureFailed = (): Error => new Error("page.screenshot: Protocol error (Page.captureScreenshot): Unable to capture screenshot");

test("画面の撮影: ブラウザが撮れなかったときは、少し待って 1 回だけ撮り直す", async () => {
  const once = fakePage([captureFailed()]);
  retryFailedCaptures(once.page);
  assert.equal((await once.page.screenshot()).toString(), "image");
  assert.equal(once.calls(), 2);
  assert.equal(once.waits.length, 1);
});

test("画面の撮影: 撮り直しても失敗したとき、ほかの理由で失敗したときは、エラーのままにする", async () => {
  const twice = fakePage([captureFailed(), captureFailed()]);
  retryFailedCaptures(twice.page);
  await assert.rejects(() => twice.page.screenshot(), /Unable to capture screenshot/);
  assert.equal(twice.calls(), 2);

  const other = fakePage([new Error("page.screenshot: Target page, context or browser has been closed")]);
  retryFailedCaptures(other.page);
  await assert.rejects(() => other.page.screenshot(), /has been closed/);
  // ほかの理由の失敗は、撮り直さない。
  assert.equal(other.calls(), 1);
  assert.equal(other.waits.length, 0);
});

test("画面の撮影: 失敗しなければ、そのまま 1 回で返す", async () => {
  const fine = fakePage([]);
  retryFailedCaptures(fine.page);
  await fine.page.screenshot();
  assert.equal(fine.calls(), 1);
});
