import assert from "node:assert/strict";
import { test } from "node:test";
import { publishUrls, redact, redactBody, registerPageSecrets, registerSecrets, registerStorageState, withRedaction } from "../packages/core/src/web/redact.js";
import { isSecret } from "../packages/core/src/web/secrets.js";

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
    ["秘密らしい名前でも、文の句読点と括弧は、値に含めない", "Moved to (https://a.test/n?token=ab).", "Moved to (https://a.test/n?token=***)."],
    ["秘密らしい名前でも、続く日本語の文を巻き込まない", "（https://a.test/n?token=ab）を参照 https://a.test/n?token=abへ移動した。次に進む", "（https://a.test/n?token=***）を参照 https://a.test/n?token=***へ移動した。次に進む"],
    ["符号で入れ子にしても、続く日本語の文を巻き込まない", "https://a.test/go?next=https%3A%2F%2Fa.test%2Fcb%3Ftoken%3Dabへ移動した。", "https://a.test/go?next=***へ移動した。"],
    ["引用符で囲んだ URL は、引用符まで", '<a href="/n?token=a)b;c">x</a> <a href="https://a.test/n?token=ab秘密.">x</a>', '<a href="/n?token=***">x</a> <a href="https://a.test/n?token=***">x</a>'],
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
    ["入れ子の URL の中のトークン", "/go?to=https%3A%2F%2Fb.test%2F%3Ftoken%3Dabc&page=2", "/go?to=https%3A%2F%2Fb.test%2F%3Ftoken%3D***&page=2"],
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
    ["data 属性は、名前と値の両方が秘密らしいとき", '<div data-auth="abcdefgh1" data-session="abcdefgh1" data-otp="abcdefgh1" data-nonce="abcdefgh1" data-pwd="abcdefgh1">', '<div data-auth="***" data-session="***" data-otp="***" data-nonce="***" data-pwd="***">'],
    ["data 属性の、ふつうの状態と番号", '<div data-state="open-item-1" data-key="product-1234" data-code="country-81" data-auth="required" data-author="writer-number-1">', '<div data-state="open-item-1" data-key="product-1234" data-code="country-81" data-auth="required" data-author="writer-number-1">'],
    ["トークンの meta だけ", '<meta name="csrf-token" content="abc"><meta name="viewport" content="width=1">', '<meta name="csrf-token" content="***"><meta name="viewport" content="width=1">'],
    ["書かれた URL は、秘密らしい名前だけ", '<a href="https://a.test/?page=2&amp;token=abc">x</a>', '<a href="https://a.test/?page=2&amp;token=***">x</a>'],
  ];
  for (const [name, input, expected] of rows) assert.equal(await masked(input), expected, name);
});

test("秘密らしい名前と、よくある別の名前を見分ける", () => {
  for (const name of ["token", "accessToken", "X-Amz-Signature", "csrf_token", "api_key", "code", "state", "PHPSESSID", "privatekey", "secretkey", "awssecretkey", "passphrase", "pass_phrase", "authtoken", "clientSecret", "clientsecret", "userpassword"]) assert.ok(isSecret("url", name, ""), name);
  for (const name of ["page", "country_code", "sort_key", "keyword", "author", "postcode", "q", "lang", "design", "maxtokens", "secretary", "monkey", "phrase", "passkeys_help"]) assert.ok(!isSecret("url", name, ""), name);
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

const secretIn = (secrets: string[], text: string): Promise<string> =>
  withRedaction({}, async () => {
    registerSecrets(secrets);
    return redact(text).replace(/\*\*\*\d+/g, "***");
  });

test("秘密の値は、HTML や URL の書き方に変わっていても伏せる", async () => {
  const rows: [string, string, string, string][] = [
    ["実体参照の &", "Canary&Pass99", '<img data-msg="Canary&amp;Pass99">', '<img data-msg="***">'],
    ["実体参照の引用符", 'Canary"Quote99', '<img data-json="{&quot;pw&quot;:&quot;Canary&quot;Quote99&quot;}">', '<img data-json="{&quot;pw&quot;:&quot;***&quot;}">'],
    ["数値の実体参照", "Canary'Quote99", "x Canary&#39;Quote99 Canary&#x27;Quote99 y", "x *** *** y"],
    ["空白を + にした値", "correct horse canary", "/s?q=correct+horse+canary&p=1", "/s?q=***&p=1"],
    ["小文字の符号", "Canary/Secret=99", "/s?q=Canary%2fSecret%3d99 /s?q=Canary%2FSecret%3D99 Canary/Secret=99", "/s?q=*** /s?q=*** ***"],
    ["書き方の混ざった値", "a1/b2=c3&d4", "/s?q=a1/b2%3Dc3&amp;d4", "/s?q=***"],
    ["フォームの送信だけが変える記号", "Canary!(99)*x", "/s?q=Canary%21%2899%29%2Ax", "/s?q=***"],
    ["ASCII でない字", "ひみつの値です99", "/s?q=%e3%81%b2%E3%81%BF%E3%81%A4%E3%81%AE%E5%80%A4%E3%81%A7%E3%81%9999", "/s?q=***"],
    ["長い値の途中の記号のあと", "abcdefgh12345678!restofthesecret", "x abcdefgh12345678!restofthesecret y", "x *** y"],
    ["ほかの語の一部", "hunter2x", "hunter2xyz ahunter2x", "hunter2xyz ahunter2x"],
  ];
  for (const [name, secret, input, expected] of rows) assert.equal(await secretIn([secret], input), expected, name);
});

test("上限で切れた秘密の値も伏せる。ふつうの語は伏せない", async () => {
  const short = "Zq7canarycut20chrs9X";
  const phrase = "correct horse canary battery staple";
  const rows: [string, string, string, string][] = [
    ["文の終わり", short, "Your key Zq7canarycut", "Your key ***"],
    ["省略の前", short, "Your key Zq7canaryc… and more", "Your key ***… and more"],
    ["省略のあと", short, "Start … rycut20chrs9X tail", "Start … *** tail"],
    ["空白を含む値", phrase, "Your phrase correct horse canary batte", "Your phrase ***"],
    ["空白を含む値の後ろ", phrase, "Start … canary battery staple tail", "Start …*** tail"],
    ["符号の途中", "Canary12/Secret=99", "/s?q=Canary12%2", "/s?q=***"],
    ["でたらめな値は、文の途中の一部でも伏せる", short, "Zq7canaryc is a prefix", "*** is a prefix"],
    ["語をつないだ値は、文の途中の一部だけでは伏せない", "garden42-welcome-party", "The garden42-welcome is open", "The garden42-welcome is open"],
    ["値の始まりが、ふつうの 1 語", "password123456", "Enter your password", "Enter your password"],
    ["短すぎる部分", short, "Your key Zq7can", "Your key Zq7can"],
  ];
  for (const [name, secret, input, expected] of rows) assert.equal(await secretIn([secret], input), expected, name);
});

test("ログイン済みの状態にあるページの URL では、同じサイトの URL を伏せない", async () => {
  const token = "a1b2c3d4e5f6a7b8c9d0";
  const after = (values: string[], text: string): Promise<string> =>
    withRedaction({}, async () => {
      registerStorageState({ cookies: values.map((value, i) => ({ name: `c${i}`, value })) });
      return redact(text).replace(/\*\*\*\d+/g, "***");
    });
  const pages = "https://www.example.com/products/coffee https://www.example.com/dashboard/overview /dashboard/overview/settings /dashboard/overview/other";
  for (const value of ["https://www.example.com/dashboard/overview", "https%3A%2F%2Fwww.example.com%2Fdashboard%2Foverview", '"https://www.example.com/dashboard/overview"', "/dashboard/overview/settings", "%2Fdashboard%2Foverview%2Fsettings"]) assert.equal(await after([value], pages), pages, value);
  // URL の中の秘密らしい部分は、ほかの場所に出ても伏せる。
  assert.equal(await after([`https://www.example.com/cb?ticket=${token}`], `Ticket ${token}`), "Ticket ***");
  assert.equal(await after([`https://www.example.com/reset/${token}`], `/reset/${token}`), "/reset/***");
  assert.equal(await after([`https://www.example.com/login?next=https%3A%2F%2Fwww.example.com%2Fhome%3Fsid%3D${token}`], `${token} https://www.example.com/home`), "*** https://www.example.com/home");
  // 「/」で始まる base64 の値でも、値は残さない。
  assert.equal(await after(["/9j4AAQSkZJRgABAQAAAQ/abc12345678901234567"], "x /9j4AAQSkZJRgABAQAAAQ/abc12345678901234567 y"), "x *** y");
  // 日付のように、ふつうの字で始まる値の前の部分は伏せない。
  assert.equal(await after(["2026-12-24T14:10:30.000Z"], "Updated 2026-12-24"), "Updated 2026-12-24");
});

test("隠し欄の戻り先の URL では、同じサイトの URL を伏せない", async () => {
  await withRedaction({}, async () => {
    registerPageSecrets([{ name: "auth_return", value: "https://www.example.com/dashboard/overview", sure: false }]);
    assert.equal(redact("https://www.example.com/products/coffee"), "https://www.example.com/products/coffee");
  });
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

test("秘密の値が多く長くても、伏せる処理が終わる", async () => {
  await withRedaction({}, async () => {
    registerSecrets(Array.from({ length: 500 }, (_, n) => `secret-${n}-${"ab1 &/".repeat(20)}`));
    registerSecrets(["a1".repeat(2000)]);
    const input = Array.from({ length: 2000 }, (_, n) => `Line ${n} secret-${n}- … ${"ab1 &amp;/".repeat(20)}`);
    const started = performance.now();
    redact(input);
    assert.ok(performance.now() - started < 10_000, `${Math.round(performance.now() - started)} ms`);
  });
});
