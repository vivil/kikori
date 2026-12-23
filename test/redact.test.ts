import assert from "node:assert/strict";
import { test } from "node:test";
import { namesSecret, publishUrls, redact, redactBody, registerPageSecrets, registerSecrets, registerStorageState, withRedaction } from "../packages/core/src/web/redact.js";

/** 番号の付き方には触れずに比べるため、*** のあとの番号を外す。 */
const masked = (text: string, { args = {}, published = [] as string[] } = {}): Promise<string> =>
  withRedaction(args, async () => {
    publishUrls(published);
    return redact(text).replace(/\*\*\*\d+/g, "***");
  });

test("伏せ方の表: URL の値", async () => {
  const rows: [string, string, string, { args?: Record<string, unknown>; published?: string[] }?][] = [
    ["ふつうの名前でも、出どころの分からない値は伏せる", "https://a.test/n?person=taro", "https://a.test/n?person=***"],
    ["値のない名前と、クエリのない URL は変えない", "https://a.test/n?debug https://a.test/b/ https://a.test/c?x=", "https://a.test/n?debug https://a.test/b/ https://a.test/c?x="],
    ["文の句読点と括弧は、値に含めない", "Moved to (https://a.test/n?q=ab).", "Moved to (https://a.test/n?q=***)."],
    ["続く日本語の文を巻き込まない", "https://a.test/n?q=abへ移動した。次に進む", "https://a.test/n?q=***へ移動した。次に進む"],
    ["値の中の括弧は、値の一部", "https://a.test/n?q=f(ab) end", "https://a.test/n?q=*** end"],
    ["フラグメントのトークン", "https://a.test/n#access_token=abc&lang=en", "https://a.test/n#access_token=***&lang=en", { published: ["https://a.test/n#lang=en"] }],
    ["ただの見出しへのフラグメント", "https://a.test/n#section-2", "https://a.test/n#section-2"],
    ["画面の経路のフラグメント", "https://a.test/#/user?token=abc", "https://a.test/#/user?token=***"],
    ["名前とパスワード", "https://taro:pass1@a.test/n", "https://taro:***@a.test/n"],
    ["経路の所に置いたトークン", "https://a.test/n#!access_token=abc&lang=en /n#!access_token=abc /n#/cb/access_token=abc", "https://a.test/n#!access_token=***&lang=en /n#!access_token=*** /n#/cb/access_token=***"],
    ["経路は、ふつうの名前なら変えない", "https://a.test/#/list/page=2 https://a.test/#!/user/page?x=abc", "https://a.test/#/list/page=2 https://a.test/#!/user/page?x=***"],
    ["利用者名の位置のトークン", "https://ghp_abcdefgh12345678@a.test/n https://ghp_abcdefgh12345678:x@a.test/n", "https://***@a.test/n https://***:***@a.test/n"],
    ["ふつうの利用者名は残す", "https://taro@a.test/n https://taro.yamada.staff@a.test/n", "https://taro@a.test/n https://taro.yamada.staff@a.test/n"],
    ["パスの中のセッションの値", "https://a.test/n;jsessionid=AB12?x=", "https://a.test/n;jsessionid=***?x="],
    ["入れ子の URL の中のトークン", "/go?to=https%3A%2F%2Fb.test%2F%3Ftoken%3Dabc&page=2", "/go?to=***&page=2"],
    ["相対 URL は、秘密らしい名前だけ", "/n?page=2&sig=abc", "/n?page=2&sig=***"],
    ["JWT は、名前によらない", "text eyJhbGciOiJI.eyJzdWIiOiIx.c2ln end", "text *** end"],
    ["渡した URL の値は残す", "https://a.test/n?token=abc&other=d", "https://a.test/n?token=abc&other=***", { args: { url: "https://a.test/n?token=abc" } }],
    ["渡した値でも、別の名前なら伏せる", "https://a.test/n?code=abc", "https://a.test/n?code=***", { args: { url: "https://a.test/n?token=abc" } }],
    ["書かれた行き先の値は残す", "https://a.test/n?page=2", "https://a.test/n?page=2", { published: ["https://a.test/n?page=2"] }],
    ["書かれた行き先でも、秘密らしい名前は伏せる", "https://a.test/n?page=2&token=abc", "https://a.test/n?page=2&token=***", { published: ["https://a.test/n?page=2&token=abc"] }],
    ["式や文の = は変えない", "if (a && b=1) x = 2; ratio=4.5", "if (a && b=1) x = 2; ratio=4.5"],
  ];
  for (const [name, input, expected, options] of rows) assert.equal(await masked(input, options), expected, name);
});

test("伏せ方の表: HTML の断片", async () => {
  const rows: [string, string, string][] = [
    ["入力欄の値", '<input type="text" value="taro">', '<input type="text" value="***">'],
    ["引用符のない値", "<input value=taro name=n>", "<input value=*** name=n>"],
    ["途中で切れた断片", '<input name="n" value="taro ya', '<input name="n" value="***'],
    ["ボタンと選択肢の値は、作者の書いたもの", '<input type="submit" value="Send"><input type="radio" value="east">', '<input type="submit" value="Send"><input type="radio" value="east">'],
    ["テキストエリア", '<textarea name="n">private note</textarea>', '<textarea name="n">***</textarea>'],
    ["トークンの属性", '<div data-csrf-token="abcdefgh1" data-size="abcdefgh1">', '<div data-csrf-token="***" data-size="abcdefgh1">'],
    ["トークンの meta だけ", '<meta name="csrf-token" content="abc"><meta name="viewport" content="width=1">', '<meta name="csrf-token" content="***"><meta name="viewport" content="width=1">'],
    ["書かれた URL は、秘密らしい名前だけ", '<a href="https://a.test/?page=2&amp;token=abc">x</a>', '<a href="https://a.test/?page=2&amp;token=***">x</a>'],
  ];
  for (const [name, input, expected] of rows) assert.equal(await masked(input), expected, name);
});

test("秘密らしい名前と、よくある別の名前を見分ける", () => {
  for (const name of ["token", "accessToken", "X-Amz-Signature", "csrf_token", "api_key", "code", "state", "PHPSESSID", "privatekey", "secretkey", "awssecretkey", "passphrase", "pass_phrase", "authtoken", "clientSecret", "clientsecret", "userpassword"]) assert.ok(namesSecret(name), name);
  for (const name of ["page", "country_code", "sort_key", "keyword", "author", "postcode", "q", "lang", "design", "maxtokens", "secretary", "monkey", "phrase", "passkeys_help"]) assert.ok(!namesSecret(name), name);
});

test("同じ値には同じ番号、違う値には違う番号を付ける", async () => {
  await withRedaction({}, async () => {
    const [a, b, c] = redact(["https://a.test/?x=one", "https://b.test/?y=one", "https://a.test/?x=two"]);
    assert.equal(a!.split("=")[1], b!.split("=")[1]);
    assert.notEqual(a!.split("=")[1], c!.split("=")[1]);
    assert.equal(redact(a), a, "2 度通しても変わらない");
  });
});

test("ページと Cookie の秘密の値は、文のどこにあっても伏せる。短い値と設定の値では伏せない", async () => {
  await withRedaction({ note: "caller-knows-this" }, async () => {
    registerSecrets(["caller-knows-this", "short"]);
    registerPageSecrets([{ name: "pw", value: "hunter2x", sure: true }, { name: "viewport", value: "width=device-width", sure: false }]);
    registerStorageState({ cookies: [{ name: "sid", value: "s3cr3t-cookie-value" }, { name: "theme", value: "dark" }], origins: [{ localStorage: [{ name: "auth", value: "stored88" }] }] });
    const out = redact("caller-knows-this short hunter2x width=device-width s3cr3t-cookie-value dark stored88 hunter2xyz");
    assert.equal(out.replace(/\*\*\*\d+/g, "***"), "caller-knows-this short *** width=device-width *** dark *** hunter2xyz");
  });
  await withRedaction({}, async () => assert.equal(redact("hunter2x"), "hunter2x", "前の呼び出しの値を持ち越さない"));
});

test("元の値は変えず、伏せたときだけ知らせを足す。外で呼べば何もしない", async () => {
  const body = { url: "https://a.test/?x=one", count: 1, list: [null, true] };
  await withRedaction({}, async () => {
    assert.deepEqual(redactBody({ count: 1 }), { count: 1 });
    const out = redactBody(body) as typeof body & { notes: string[] };
    assert.match(out.url, /\*\*\*1$/);
    assert.equal(out.notes.length, 1);
    assert.deepEqual(out.list, [null, true]);
  });
  assert.equal(body.url, "https://a.test/?x=one");
  assert.equal(redactBody(body), body);
});

test("ページが長い文字を返しても、伏せる処理が終わる", async () => {
  const n = 200_000;
  const inputs = [`https://a.test/?x=${")".repeat(n)}`, `<input ${"a ".repeat(n)}`, `<textarea ${"a".repeat(n)}`, `<input value="${"<input ".repeat(n / 10)}`, "<a ".repeat(n / 4), `https://a.test/?${"a=b&".repeat(n / 4)}`, "eyJ".repeat(n / 3), "<textarea ".repeat(n / 10)];
  await withRedaction({}, async () => {
    for (const input of inputs) {
      const started = performance.now();
      redact(input);
      assert.ok(performance.now() - started < 3000, `${input.slice(0, 30)} ${Math.round(performance.now() - started)} ms`);
    }
  });
});
