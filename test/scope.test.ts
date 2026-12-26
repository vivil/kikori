import assert from "node:assert/strict";
import { test } from "node:test";
import { Scope } from "../packages/core/src/web/scope.js";
import { judgeForms } from "../packages/core/src/web/forms.js";

test("見ていない所のある達成基準は、記録の順番にかかわらず、確かめた一覧に入らない", () => {
  const before = new Scope("x");
  before.missed(["2.5.7"], "途中まで");
  before.checked("2.5.7", "2.5.8");
  const after = new Scope("x");
  after.checked("2.5.7", "2.5.8");
  after.missed(["2.5.7"], "途中まで");
  for (const scope of [before, after]) assert.deepEqual(scope.result(), { checked: ["2.5.8"], unexamined: [{ id: "2.5.7", feature: "x", what: "途中まで" }] });
});

test("すべて見たときは、見ていない所の欄を付けない", () => {
  const scope = new Scope("x");
  scope.checked("1.4.4");
  assert.deepEqual(scope.result(), { checked: ["1.4.4"] });
});

test("実験的な検査だけが調べる範囲は、調べた所の結果を打ち消さない。同じ記録は 1 つにまとめる", () => {
  const scope = new Scope("x");
  scope.checked("1.3.1", "4.1.2");
  scope.missed(["4.1.2"], "一部");
  scope.missed(["4.1.2"], "一部");
  const partial = { id: "1.3.1", feature: "extra-reviews", what: "表" };
  assert.deepEqual(scope.result([partial]), { checked: ["1.3.1"], unexamined: [partial, { id: "4.1.2", feature: "x", what: "一部" }] });
});

test("試さなかったフォームがあれば、3.3.1 と 4.1.3 を確かめたことにしない", () => {
  const form = {
    selector: "#f", name: "", submitLabel: "送信", purposes: [], safeguards: [],
    attempts: [{ attempt: "empty" as const, outcome: "native-validation" as const, fields: [], appeared: [], focusMovedTo: null }],
  };
  const all = judgeForms({ forms: [form], skipped: 0 });
  assert.deepEqual(all.checked, ["3.3.1"]);
  assert.equal(all.unexamined, undefined);
  const some = judgeForms({ forms: [form], skipped: 2 });
  assert.deepEqual(some.checked, []);
  assert.deepEqual(some.unexamined?.map((each) => each.id), ["3.3.1", "4.1.3"]);
});
