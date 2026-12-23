import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { failOrReview, failure, lowerToReview } from "../packages/core/src/findings.js";
import { SC, type FailFinding } from "../packages/core/src/types.js";

const facts = { sc: SC.keyboard, selector: "#a", message: "m", details: { text: "t" } };

test("不適合の条件の表: 確かめた証拠がそろったときだけ不適合になる", () => {
  const rows: [string, Record<string, unknown>, string[] | null][] = [
    ["そろっている", { trigger: "focus", noDoubt: true }, null],
    ["測った値の 0 は、証拠になる", { area: 0 }, null],
    ["確かめたら違った", { noDoubt: false }, ["noDoubt"]],
    ["読めなかった (null)", { trigger: null }, ["trigger"]],
    ["読めなかった (undefined)", { trigger: undefined, noDoubt: true }, ["trigger"]],
    ["測れなかった (NaN)", { ratio: Number.NaN }, ["ratio"]],
    ["何も見つからなかった", { handlers: [], name: "" }, ["handlers", "name"]],
    ["証拠が 1 つもない", {}, ["evidence"]],
  ];
  for (const [name, confirmed, missing] of rows) {
    const made = failure({ basis: "read", confirmed }, facts);
    assert.equal(made.severity, missing ? "review" : "fail", name);
    assert.deepEqual(made.details?.unconfirmed, missing ?? undefined, name);
    // 不適合の中身は、渡したまま変えない。証拠は出力に加えない。
    if (!missing) assert.deepEqual(made, { ...facts, severity: "fail" }, name);
    const chosen = failOrReview({ basis: "read", confirmed }, (proven) => ({ ...facts, message: proven ? "fails" : "check" }));
    assert.deepEqual([chosen.severity, chosen.message], missing ? ["review", "check"] : ["fail", "fails"], name);
  }
});

test("不適合を要確認に下げると、理由を足し、ほかの中身は残す", () => {
  const lowered = lowerToReview(failure({ basis: "read", confirmed: { given: true } }, facts), { why: "moved" });
  assert.deepEqual(lowered, { ...facts, severity: "review", details: { text: "t", why: "moved" } });
});

test("証拠を渡さずに書いた不適合は、型の検査で止まる", () => {
  // @ts-expect-error 印のない不適合は、FailFinding として書けない。この行がエラーにならなくなったら、ビルドが失敗する。
  const bare: FailFinding = { ...facts, severity: "fail" };
  assert.ok(bare);
  // 型の言い換え (as) で印を付けられるのも、findings.ts だけにする。
  const root = fileURLToPath(new URL("../../packages/core/src/", import.meta.url));
  const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts"));
  assert.ok(files.length > 40);
  const casting = files.filter((file) => /\bas\s+(?:unknown\s+as\s+)?(?:FailFinding|Finding)\b/.test(readFileSync(path.join(root, file), "utf8")));
  assert.deepEqual(casting, ["findings.ts"]);
});
