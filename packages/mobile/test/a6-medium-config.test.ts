import assert from "node:assert/strict";
import { test } from "node:test";
import { parseArgs } from "../src/config.js";

test("M-87: 値を取るオプションは、次のオプションを値として飲み込まない", () => {
  // 直す前は、--allow-host の値として --states が取り込まれ、ホストが「--states」になり、states は有効にならなかった。
  assert.throws(() => parseArgs(["--browser", "com.android.chrome", "--allow-host", "--states"], {}), /--allow-host/);
  const { settings } = parseArgs(["--browser", "com.android.chrome", "--allow-host", "example.com", "--states"], {});
  assert.deepEqual(settings.allowedHosts, ["example.com"]);
  assert.ok(settings.experimental.includes("states"));
});
