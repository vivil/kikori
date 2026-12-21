import assert from "node:assert/strict";
import { test } from "node:test";
import { reversePorts, unreversePorts, type Adb } from "../src/device/android.js";

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** adb reverse の状態を持つ偽の adb。外す処理は、つなぐ処理や一覧より時間がかかる。 */
function statefulAdb(): { adb: Adb; reversed: Set<number> } {
  const reversed = new Set<number>();
  const adb: Adb = async (args) => {
    const key = args.join(" ");
    if (key === "reverse --list") {
      await sleep(20);
      return [...reversed].map((port) => `UsbFfs tcp:${port} tcp:${port}\n`).join("");
    }
    const add = /^reverse tcp:(\d+) tcp:\d+$/.exec(key);
    if (add) {
      await sleep(30);
      reversed.add(Number(add[1]));
      return "";
    }
    const remove = /^reverse --remove tcp:(\d+)$/.exec(key);
    if (remove) {
      await sleep(80);
      reversed.delete(Number(remove[1]));
      return "";
    }
    throw new Error(`unexpected adb call: ${key}`);
  };
  return { adb, reversed };
}

test("M-68: 同じポートを外している途中に始まった検査が、ポートを失わず、終わったら外す", async () => {
  const { adb, reversed } = statefulAdb();
  await reversePorts(adb, [3456]);
  // 1 つめの検査が終わって外し始めるのと同時に、2 つめの検査が同じポートをつなぐ。
  await Promise.all([unreversePorts(adb, [3456]), reversePorts(adb, [3456])]);
  // 2 つめの検査の間、ポートはつながったままでなければならない。外している途中のポートを「利用者がつないでいたもの」と読むと、ここで失う。
  assert.equal(reversed.has(3456), true);
  // 2 つめの検査が終わったら、kikori がつないだものとして外す。残さない。
  await unreversePorts(adb, [3456]);
  assert.equal(reversed.has(3456), false);
});
