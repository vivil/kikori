import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import type { CheckResult, Finding } from "../packages/core/src/types.js";

const fixtures = new URL("../../test/fixtures/", import.meta.url);
let server: Server;
let base: string;

before(async () => {
  server = createServer((req, res) => {
    const name = new URL(req.url ?? "/", "http://x").pathname.replace(/^\//, "");
    const target = new URL(name, fixtures);
    // フィクスチャの外は出さない。`..` を含む宛先は URL の解決で外を指すので、ここで断る。
    if (!target.href.startsWith(fixtures.href)) {
      res.writeHead(404);
      res.end();
      return;
    }
    readFile(target)
      .then((body) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(body);
      })
      .catch(() => {
        res.writeHead(404);
        res.end();
      });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://localhost:${(server.address() as AddressInfo).port}/`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const auth = (result: CheckResult): Finding[] => result.findings.filter((f) => f.sc.id === "3.3.8" || f.sc.id === "3.3.9");
const kindOf = (result: CheckResult, sc: string, selector: string): unknown => result.findings.find((f) => f.sc.id === sc && f.selector === selector)?.details?.kind;

test("3.3.8 / 3.3.9: 文言、問いの形、入力欄の隣の画像から、認知機能のテストの候補を要確認にする", async () => {
  const result = await checkInteraction({ url: `${base}auth-tests-bad.html` });
  const expected: [string, string][] = [
    ["#beside", "image-beside-field"],
    ["#labelled-image", "captcha-wording"],
    ["#image-code", "captcha-wording"],
    ["#robot", "captcha-wording"],
    ["#sum", "arithmetic"],
    ["#nth", "partial-secret"],
    ["#partial", "partial-secret"],
    ["#en-image", "captcha-wording"],
    ["#en-sum", "arithmetic"],
  ];
  for (const [selector, kind] of expected) {
    assert.equal(kindOf(result, "3.3.8", selector), kind, `3.3.8 ${selector}`);
    assert.equal(kindOf(result, "3.3.9", selector), kind, `3.3.9 ${selector}`);
  }
  // 例外や別の手段がありうるので、候補は不適合にしない。
  assert.ok(auth(result).every((f) => f.severity === "review"));
  // 候補は 1 件ずつ報告する。ユーザー名、パスワード、ふつうの入力欄と、まとめて報告した枠の中の欄は報告しない。
  assert.deepEqual([...new Set(auth(result).map((f) => f.selector))].sort(), expected.map(([selector]) => selector).sort());
  // 認証の文脈が見つからないフォームでは、その旨を記録する。
  assert.equal(result.findings.find((f) => f.selector === "#image-code")?.details?.authContext, false);
  assert.equal(result.findings.find((f) => f.selector === "#sum")?.details?.authContext, true);
  assert.ok(result.checked.includes("3.3.8") && result.checked.includes("3.3.9"));
});

test("3.3.8 / 3.3.9: ロゴ、説明の画像、確認コードの欄、計算の練習、入力の決まりの説明は、候補にしない", async () => {
  const result = await checkInteraction({ url: `${base}auth-tests-ok.html` });
  assert.deepEqual(auth(result).map((f) => `${f.sc.id} ${f.selector}`), []);
  assert.ok(result.checked.includes("3.3.8"));
});

test("3.3.8 / 3.3.9: form 要素のないページでは、離れた場所のログインのボタンやパスワードの欄を、認証の文脈に数えない", async () => {
  const result = await checkInteraction({ url: `${base}auth-tests-formless.html` });
  assert.deepEqual(auth(result).map((f) => `${f.sc.id} ${f.selector}`), []);
});

test("3.3.8 / 3.3.9: 入力欄のないページでは、画面の写しを表す代替テキストがあっても、該当しないと推定する", async () => {
  const result = await checkInteraction({ url: `${base}auth-tests-none.html` });
  assert.deepEqual(auth(result).map((f) => `${f.sc.id} ${f.selector}`), []);
  assert.ok(result.inapplicable?.includes("3.3.8") && result.inapplicable.includes("3.3.9"));
});

test("監査: 認知機能のテストの候補だけでは、3.3.8 と 3.3.9 は不適合にならず、要確認になる", async () => {
  const bad = await auditPage({ url: `${base}auth-tests-bad.html`, level: "AAA" });
  assert.equal(bad.criteria.find((c) => c.id === "3.3.8")?.status, "review");
  assert.equal(bad.criteria.find((c) => c.id === "3.3.9")?.status, "review");
  const ok = await auditPage({ url: `${base}auth-tests-ok.html`, level: "AAA" });
  assert.equal(ok.criteria.find((c) => c.id === "3.3.8")?.status, "no_issue_found");
  assert.equal(ok.criteria.find((c) => c.id === "3.3.9")?.status, "no_issue_found");
});
