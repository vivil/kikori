import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// 21 L4
test("L4: commitlint は、dependabot の署名行があるだけのメッセージを素通りさせない", async () => {
  const config = (await import(new URL("../../commitlint.config.js", import.meta.url).href)) as { default: { ignores: ((message: string) => boolean)[] } };
  const ignored = (message: string): boolean => config.default.ignores.some((ignore) => ignore(message));
  const signed = "Signed-off-by: dependabot[bot] <support@github.com>";
  // dependabot.yml の接頭辞 ci で始まる、dependabot の更新のメッセージ。本文の行が長いので、検査から外す。
  assert.equal(ignored(`ci: bump actions/setup-node from 7.1.0 to 7.2.0\n\nBumps [actions/setup-node](https://github.com/actions/setup-node) from 7.1.0 to 7.2.0.\n\n${signed}\n`), true);
  // 署名行を写しただけのメッセージは、ほかのメッセージと同じく検査する。
  assert.equal(ignored(`Update everything\n\n${signed}\n`), false);
  assert.equal(ignored(`feat: change the release\n\n${signed}\n`), false);
  assert.equal(ignored(`ci: bump actions/setup-node from 7.1.0 to 7.2.0\n`), false);
});

// 20 L12, L13 と、CI の 1 つの部分にかかる時間
test("L12/L13: テストを分ける数は、CI とリリースでそろえ、kikori-mobile も公開の前に共通部分のテストを通す", () => {
  const workflow = (name: string): string => readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), "utf8");
  const shards = (text: string): { list: number[]; count: number }[] =>
    [...text.matchAll(/shard: \[([\d, ]+)\][\s\S]*?SHARDS: (\d+)/g)].map((match) => ({ list: match[1]!.split(",").map((n) => Number(n.trim())), count: Number(match[2]) }));
  const ci = shards(workflow("ci.yml"));
  const release = shards(workflow("release.yml"));
  const mobile = shards(workflow("release-mobile.yml"));
  assert.equal(ci.length, 1);
  // 前回の CI で、20 分の上限のうち 17 分かかった部分があった。分ける数を増やして、1 つの部分を短くする。
  assert.ok(ci[0]!.count >= 10, String(ci[0]!.count));
  for (const each of [...ci, ...release, ...mobile]) assert.deepEqual(each.list, Array.from({ length: each.count }, (_, i) => i + 1));
  assert.deepEqual(release, ci);
  // kikori-mobile は共通部分 (packages/core) を同梱する。公開の前に、kikori と同じテストを通す。
  assert.deepEqual(mobile, ci);
  assert.match(workflow("release-mobile.yml"), /publish:[\s\S]*?needs: \[test, core-test\]/);
});
