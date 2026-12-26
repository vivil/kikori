import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkAxe, readAxeResults } from "../packages/core/src/web/checks/axe.js";
import { getPlatform, setPlatform } from "../packages/core/src/web/page.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { fixture, fixtures, serving } from "./helpers/support.js";

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

test("M-71: ブラウザを閉じるときの失敗で、終わった検査の結果を失わない", async () => {
  const original = getPlatform();
  setPlatform({
    ...original,
    open: async (request) => {
      const opened = await original.open(request);
      return {
        ...opened,
        close: async () => {
          await opened.close();
          throw new Error("close failed for the test");
        },
      };
    },
  });
  try {
    const result = await checkAxe({ url: fixture("a6-plain-page.html") });
    assert.ok(result.checked.length > 0);
    assert.ok(result.notes?.some((note) => note.includes("close failed for the test")), JSON.stringify(result.notes));
  } finally {
    setPlatform(original);
  }
});

test("M-28: SVG 文書では、axe のルールが対象を持たなくても、2.4.2 と 3.1.1 を該当なしにしない", async () => {
  await serving("image/svg+xml", '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60"><text x="10" y="30">Opening hours</text></svg>', async (url) => {
    const result = await checkAxe({ url });
    assert.deepEqual(result.inapplicable ?? [], [], JSON.stringify(result.inapplicable));
    const audited = await auditPage({ url, level: "AA", motion: false });
    for (const id of ["2.4.2", "3.1.1"]) assert.notEqual(audited.criteria.find((c) => c.id === id)?.status, "inapplicable", id);
  });
  // HTML のページでは、これまでどおり。
  const html = await checkAxe({ url: fixture("a6-plain-page.html") });
  assert.ok(html.checked.includes("2.4.2"), JSON.stringify(html.checked));
});

test("2.4.3、4.1.2: 独自の command を持つボタンが開く内容も、調べていないと伝える", async () => {
  const result = await checkAxe({ url: fixture("a9-command-custom.html") });
  assert.deepEqual((result.unexamined ?? []).map((gap) => gap.id).sort(), ["2.4.3", "4.1.2"]);
  assert.ok(result.unexamined?.every((gap) => gap.what.includes("1 個") && !gap.what.includes("--states")), JSON.stringify(result.unexamined));
});

test("axe: 試験的なルールの違反は、不適合ではなく要確認にする", async () => {
  const result = await checkAxe({ url: fixture("rv-axe-experimental.html") });
  const experimental = result.findings.filter((f) => ["table-fake-caption", "td-has-header", "css-orientation-lock", "p-as-heading"].includes(String(f.details?.rule)));
  assert.ok(experimental.some((f) => f.details?.rule === "table-fake-caption"));
  assert.ok(experimental.some((f) => f.details?.rule === "css-orientation-lock"));
  assert.deepEqual([...new Set(experimental.map((f) => f.severity))], ["review"]);
  assert.equal(experimental.find((f) => f.details?.rule === "css-orientation-lock")?.details?.experimental, true);

  // ルールの一覧になくても、axe のタグが experimental なら要確認にする。
  const rule = { id: "some-new-rule", tags: ["wcag2a", "wcag131", "experimental"], help: "help", helpUrl: "", nodes: [{ target: ["#x"], html: "<p id=x>" }] };
  const run = readAxeResults({ violations: [rule], incomplete: [], passes: [], inapplicable: [] }, "AA", "2.2");
  assert.deepEqual(run.findings.map((f) => f.severity), ["review"]);
});

describe("実験的な機能を有効にしたとき: states, extra-reviews, ja-reading, time-limits", () => {
  before(() => setWebSettings({ ...original, experimental: ["states", "extra-reviews", "ja-reading", "time-limits"] }));
  after(() => setWebSettings(original));

test("L-axe の数え方: shadow root の中の開閉の部品も、states と同じく数える", async () => {
  // 補足は、states を有効にしていないときだけ付く。
  const settings = getWebSettings();
  setWebSettings({ ...settings, experimental: [] });
  const result = await checkAxe({ url: fixture("a8-l2-shadow-opener.html") }).finally(() => setWebSettings(settings));
  assert.ok(result.unexamined?.some((gap) => gap.id === "4.1.2" && gap.feature === "states"), JSON.stringify(result.unexamined));
  // 閉じる指定の commandfor は、states が押さないので数えない。
  // shadow root の中の「More」だけを数える (閉じる部品は 3 個あり、数えれば 1 個にはならない)。「11 個」には当てない。
  assert.ok(result.notes?.some((note) => /部品が 1 個あります/.test(note)), JSON.stringify(result.notes));
});
});
