import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { type FieldNotice, collectNotices } from "../packages/core/src/web/notice.js";
import { withPage } from "../packages/core/src/web/page.js";

// 3.2.2: 値を変えるとページが移る欄で、事前の知らせ (達成方法 G13) になりうるものを集め、要確認の指摘に添える。
// 知らせかどうかを決めるのは人なので、1 つも見つからなくても不適合にはせず、見つからなかったことを伝える。

const file = new URL("../../test/fixtures/a9-notice.html", import.meta.url);
const NOTHING = ["none", "short-russian-name", "short-thai-name", "other-field-label", "long-options", "buttons", "icon"];
/** 文字が画像として描かれていて読めないか、読み取り専用の欄にあって結果に写さない */
const DRAWN = ["drawn-text", "canvas", "read-only-field"];
/** 欄がフォーカスを受けてから文章が現れる */
const ON_FOCUS = ["focus-tooltip"];
const names = Array.from(readFileSync(file, "utf8").matchAll(/^ {2}"?([a-z-]+)"?: [`'a-z]/gm), (each) => each[1]!);

test("3.2.2: 知らせのテストページの場合分けを、すべて読めている", () => {
  assert.equal(names.length, 40);
  for (const name of [...NOTHING, ...DRAWN, ...ON_FOCUS]) assert.ok(names.includes(name), name);
});

// 文章の集め方は、場合ごとにページを開いて、集めた結果だけを確かめる。検査全体を通すと、1 件に 7 秒ほどかかる。
const noticeOf = async (name: string): Promise<FieldNotice> =>
  await withPage({ url: `${file.href}?case=${name}`, viewport: { width: 1280, height: 800 } }, async (page) => {
    await page.evaluate(() => document.getElementById("lang")!.setAttribute("data-kikori-probe", "select-0"));
    return (await page.evaluate(collectNotices, { marks: ["select-0"], closedShadow: false }))[0]!;
  });

test("3.2.2: 知らせになりうる文章を、書き方や言語や位置が違っても見つける", async () => {
  const missed: string[] = [];
  for (const name of names.filter((each) => ![...NOTHING, ...DRAWN, ...ON_FOCUS].includes(each))) {
    const notice = await noticeOf(name);
    if (!notice.described && !notice.nearby) missed.push(name);
  }
  assert.deepEqual(missed, []);
});

test("3.2.2: 欄の短い名前、ふつうの選択肢、ほかの欄のラベル、ボタンの名前は、知らせの候補にしない", async () => {
  for (const name of [...NOTHING, ...ON_FOCUS]) {
    const { described, nearby, unread } = await noticeOf(name);
    assert.deepEqual({ described, nearby, unread }, { described: "", nearby: "", unread: false }, name);
  }
});

test("3.2.2: 欄の近くに、文の入る大きさの画像や、文の入った読み取り専用の欄があれば、読んでいない部分があると伝える", async () => {
  for (const name of DRAWN) {
    const { nearby, unread } = await noticeOf(name);
    assert.deepEqual({ nearby, unread }, { nearby: "", unread: true }, name);
  }
});

for (const [name, text] of [
  ["russian", /перезагружает/],
  ["next-paragraph", /reloads this page/],
  ["focus-tooltip", /reloads this page/],
  ["drawn-text", null],
  ["none", null],
] as const) {
  test(`3.2.2: 検査全体で、${name} のページは要確認になり、見つけた文章か、見つからなかったことを伝える`, async () => {
    const result = await checkInteraction({ url: `${file.href}?case=${name}` });
    const found = result.findings.filter((each) => each.sc.id === "3.2.2");
    assert.deepEqual(found.map((each) => [each.selector, each.severity]), [["#lang", "review"]]);
    if (text) assert.match(String(found[0]!.details?.["nearbyText"]), text);
    else assert.equal(found[0]!.details?.["nearbyText"], undefined);
    if (name === "drawn-text") assert.match(found[0]!.message, /確かめていません/);
    assert.equal(found[0]!.details?.["noticeCandidates"], name === "none" ? 0 : undefined);
  });
}
