import assert from "node:assert/strict";
import { test } from "node:test";
import { redact, registerSecrets, registerStorageState, withRedaction } from "../packages/core/src/web/redact.js";
import { isSecret, looksRandom, type SecretPlace } from "../packages/core/src/web/secrets.js";

/**
 * 秘密の決まり (secrets.ts) を、漏れと伏せすぎの両方向で確かめる。
 * 片方だけを直すと、もう片方が壊れることがある。見つけた問題は、個別に直す前に、ここへ 1 行足す。
 */
const SITE = "https://www.example.com";
const KEY = "sk_live_1234567890abcdef";
const TOKEN = "a1b2c3d4e5f6a7b8c9d0";
type Source = { stored: string; name?: string } | { field: string };
const after = (source: Source, text: string): Promise<string> =>
  withRedaction({}, async () => {
    if ("field" in source) registerSecrets([source.field]);
    else registerStorageState({ cookies: [{ name: source.name ?? "c0", value: source.stored }] });
    return redact(text).replace(/\*\*\*\d+/g, "***");
  });

test("漏れの表: 秘密の値は、どこにどう書かれても出ない", async () => {
  const rows: [string, Source, string, string][] = [
    ["経路の、記号の入ったトークン", { stored: `${SITE}/magic/${KEY}` }, `Link ${SITE}/magic/${KEY}`, `Link ${SITE}/magic/***`],
    ["経路の、短く区切れたトークン", { stored: `${SITE}/invite/a8Kd-93jsLq_20xPz7Rt` }, `${SITE}/invite/a8Kd-93jsLq_20xPz7Rt`, `${SITE}/invite/***`],
    ["経路だけの値", { stored: "/invite/a8Kd-93jsLq_20xPz7Rt" }, "Code a8Kd-93jsLq_20xPz7Rt", "Code ***"],
    ["URL の利用者名", { stored: "https://tok_9876543210abcdef@example.com/r" }, "Token tok_9876543210abcdef", "Token ***"],
    ["URL のパスワード", { stored: "https://taro:pa%2Fss99w@example.com/r" }, "Word pa/ss99w", "Word ***"],
    ["画面の経路", { stored: `${SITE}/#/invite/${KEY}` }, `Code ${KEY}`, "Code ***"],
    ["画面の経路のクエリ", { stored: `${SITE}/#/invite?token=abcdefgh` }, "Code abcdefgh", "Code ***"],
    ["入れ子の URL", { stored: `${SITE}/login?next=${encodeURIComponent(`${SITE}/home?sid=${TOKEN}`)}` }, `${TOKEN} ${SITE}/home`, `*** ${SITE}/home`],
    ["JSON の中", { stored: JSON.stringify({ user: { name: "Taro" }, refresh_token: "v1.MjQ0-kq82LmPz0aa" }) }, "Refresh v1.MjQ0-kq82LmPz0aa for Taro", "Refresh *** for Taro"],
    ["符号にした JSON の中", { stored: encodeURIComponent(JSON.stringify({ list: [{ secret: "abcdefgh" }] })) }, "Is abcdefgh", "Is ***"],
    ["JSON の中の JSON", { stored: JSON.stringify({ auth: JSON.stringify({ accessToken: "abcdefghij" }) }) }, "Is abcdefghij", "Is ***"],
    ["「名前=値」の一覧", { stored: `lang=en&sid=${TOKEN}` }, `Is ${TOKEN} en`, "Is *** en"],
    ["「/」で始まる base64", { stored: "/9j4AAQSkZJRgABAQAAAQ/abc12345678901234567" }, "x /9j4AAQSkZJRgABAQAAAQ/abc12345678901234567 y", "x *** y"],
    ["「/」で短く区切れた base64", { stored: "/9kQ2/aB3x/Zp71/Lm8Q/vT5", name: "sid" }, "x /9kQ2/aB3x/Zp71/Lm8Q/vT5 y", "x *** y"],
    ["JSON の中の数と、入れ物の名前", { stored: JSON.stringify({ otp: 98765432, token: { value: "abcdefgh" } }) }, "x 98765432 abcdefgh y", "x *** *** y"],
    ["「+」と「=」のある base64", { stored: "k3J+x9/QmZ8vLp2Rt5Yw==" }, "x k3J+x9/QmZ8vLp2Rt5Yw== y", "x *** y"],
    ["二重の符号", { field: "Zq7&Kw92mxTr" }, "see Zq7%2526Kw92mxTr here", "see *** here"],
    ["JSON の書き方", { field: "Zq7&Kw92mxTr" }, '{"p":"Zq7\\u0026Kw92mxTr"}', '{"p":"***"}'],
    ["文の途中に残った、でたらめな値の一部", { field: "Zq7Kw92mxTr4Lp8Vn3" }, "The key Zq7Kw92mxT was cut", "The key *** was cut"],
    ["離れた文字とつながった値", { field: "canary-word-9f3a" }, "Totalcanary-word-9f3aNext", "Total***Next"],
    ["短い値のあとの、大文字で始まる語", { field: "hunter2x" }, "Is hunter2xNext", "Is ***Next"],
    ["名前で秘密と決まる、ホスト名に見える値", { stored: "v1.my-secret-value.sig", name: "refresh_token" }, "x v1.my-secret-value.sig y", "x *** y"],
    ["名前のない、点でつないだ値", { stored: "abcdef.ghijkl-mnopqr.stuv" }, "x abcdef.ghijkl-mnopqr.stuv y", "x *** y"],
    ["名前で秘密と決まる、経路に見える値", { stored: "/simple-path-token", name: "sid" }, "x /simple-path-token y", "x *** y"],
    ["引用符のある、符号にした JSON の中", { stored: encodeURIComponent(JSON.stringify({ note: 'say "hi"', url: `${SITE}/home`, token: "canary7766" })) }, `${SITE}/home canary7766`, `${SITE}/home ***`],
    ["符号にした JSON の中の JSON", { stored: encodeURIComponent(JSON.stringify({ auth: JSON.stringify({ accessToken: "canary9988" }), last: `${SITE}/home` })) }, `${SITE}/home canary9988`, `${SITE}/home ***`],
    ["引用符で囲んだ値", { stored: JSON.stringify("winter garden phrase") }, "Is winter garden phrase", "Is ***"],
    ["途中で切れた JSON の中", { stored: `{"url":"${SITE}/home","token":"canary7766","rest":{"a` }, `${SITE}/home canary7766`, `${SITE}/home ***`],
    ["JSON の中の、「+」のある base64", { stored: JSON.stringify({ payload: "k3J+x9/QmZ8vLp2Rt5Yw==" }) }, "x k3J+x9/QmZ8vLp2Rt5Yw== y", "x *** y"],
    ["経路の、「+」のある base64", { stored: `${SITE}/invite/k3J+x9QmZ8vLp2Rt5Yw` }, `${SITE}/invite/k3J+x9QmZ8vLp2Rt5Yw`, `${SITE}/invite/***`],
    ["「+」のある値の、切れた一部", { field: "k3J+x9/QmZ8vLp2Rt5Yw==" }, "The key k3J+x9/QmZ8 was cut", "The key *** was cut"],
    ["JSON の中の base32", { stored: JSON.stringify({ seed: "JBSWY3DPEHPK3PXP" }) }, "Seed JBSWY3DPEHPK3PXP", "Seed ***"],
    ["UTF-8 として読めない符号のあと", { field: "Zq7Kw92mxTr" }, "caf%F0%5A%71%37%4B%77%39%32%6D%78%54%72", "caf%F0***"],
    ["引用の中で切れた値", { field: "Zq7canarycut20chrs9X" }, '"Zq7canarycut20" is cut', '"***" is cut'],
  ];
  for (const [name, source, text, expected] of rows) assert.equal(await after(source, text), expected, name);
});

test("伏せすぎの表: ふつうの文と、同じサイトの URL は残る", async () => {
  const rows: [string, Source, string][] = [
    ["「+」のある URL", { stored: `${SITE}/products?q=red+shoes` }, `${SITE}/cart ${SITE}/products`],
    ["「%20」のある URL", { stored: `${SITE}/products?q=red%20shoes` }, `${SITE}/cart red shoes`],
    ["符号にした URL", { stored: encodeURIComponent(`${SITE}/products?q=red shoes`) }, `${SITE}/cart red shoes`],
    ["二重に符号にした URL", { stored: encodeURIComponent(encodeURIComponent(`${SITE}/dashboard/overview`)) }, `${SITE}/dashboard/overview`],
    ["日本語の経路", { stored: `${SITE}/%E5%95%86%E5%93%81/%E9%9D%B4` }, `${SITE}/%E5%95%86%E5%93%81/%E9%9D%B4`],
    ["ホスト名", { stored: "www.example.com" }, `${SITE}/cart`],
    ["JSON の中の URL と設定", { stored: JSON.stringify({ last: `${SITE}/news`, theme: "dark" }) }, `${SITE}/news and dark`],
    ["記事の名前", { stored: `${SITE}/blog/how-to-setup-wcag-2-2-guide` }, `${SITE}/blog/how-to-setup-wcag-2-2-guide`],
    ["商品の名前", { stored: `${SITE}/items/iphone15-pro256gb-blue` }, `${SITE}/items/iphone15-pro256gb-blue`],
    ["ふつうの語で始まるパスワード", { field: "user-profile-secret99" }, "This section is about user-pro"],
    ["ふつうの語で始まるパスワードと、文の途中の語", { field: "correct horse canary 42" }, "The correct horse can win"],
    ["日付", { stored: "2026-12-24T14:10:30.000Z" }, "Updated 2026-12-24"],
    ["文の途中にある、保存された文の一部", { stored: "Accept all cookies on this site" }, "Accept all cookies or choose"],
    ["名前に auth の入った行き先", { stored: "/account/home", name: "auth_return" }, `${SITE}/account/home`],
    ["名前に auth の入ったホスト名", { stored: "www.example.com", name: "auth_redirect" }, `${SITE}/cart`],
    ["印の付いたファイル名", { stored: JSON.stringify({ entry: "main.a1b2c3d4e5f6.bundle.js" }) }, "Loaded main.a1b2c3d4e5f6.bundle.js"],
    ["同じ字の続き", { field: "0000000012345678" }, "Divider 00000000000000000000"],
    ["ほかの語の一部", { field: "hunter2x" }, "hunter2xyz ahunter2x"],
  ];
  for (const [name, source, text] of rows) assert.equal(await after(source, text), text, name);
});

test("2 つの秘密が同じ 8 文字を持っていても、どちらの一部も出ない", async () => {
  await withRedaction({}, async () => {
    registerSecrets(["welcome-dashboard-1234", "ard-1234Zx9Qm7Lp"]);
    assert.match(redact("See ard-1234Zx9Qm here"), /^See \*\*\*\d here$/);
    assert.match(redact("See welcome-dashboard-1234Zx9Qm here"), /^See \*\*\*\d here$/);
  });
});

test("URL のクエリとパスワードと JWT は、何回重ねた符号で書かれていても出ない", async () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123def456";
  const rows: [string, string][] = [
    [`${SITE}/login?next=https%253A%252F%252Fwww.example.com%252Fcb%253Ftoken%253DCanary99`, "Canary99"],
    [`${SITE}/login?next=https%3A%2F%2Fuser%3ACanary99%40example.com%2Fapp`, "Canary99"],
    [`<div data-cfg='{"url":"${SITE}/cb?a=1\\u0026token=Canary99"}'></div>`, "Canary99"],
    ['<a href="/cb?a=1&token=CanaryA%20Canary99">x</a>', "Canary99"],
    ['{"u":"https:\\/\\/user:CanaryA%40Canary99@example.com\\/app"}', "Canary99"],
    ["/cb?token=CanaryA\\u002fCanary99&x=1", "Canary99"],
    ["var u = '/cb?a=1\\u0026token=Can%26ary99';", "ary99"],
    [`{"jwt":"${jwt.replaceAll(".", "\\u002e")}"}`, "abc123def456"],
  ];
  for (const [text, secret] of rows) {
    await withRedaction({}, async () => assert.ok(!redact(text).includes(secret), redact(text)));
    // 呼び出し側が渡した URL の中のものは残す。
    if (text.startsWith(SITE)) await withRedaction({ url: text }, async () => assert.equal(redact(text), text));
  }
  const plain = `<a href="${SITE}/list?page=2&amp;sort=name" data-text="50% &amp; more">x</a>`;
  await withRedaction({}, async () => assert.equal(redact(plain), plain));
});

test("深く入れ子になった値や、長く続く値でも、落ちずに終わる", async () => {
  const cookies = ["[".repeat(5000) + `"${TOKEN}"` + "]".repeat(5000), `${'{"a":'.repeat(20000)}`, "/a".repeat(20000) + '"', "a.".repeat(20000), "\\".repeat(40000)].map((value, i) => ({ name: `c${i}`, value }));
  await withRedaction({}, async () => {
    registerStorageState({ cookies });
    assert.match(redact(`x ${TOKEN} y ${"%25".repeat(20000)}=`), /^x \*\*\*\d y /);
  });
});

test("判断の表: 名前、場所、値の形", () => {
  const rows: [SecretPlace, string, string, boolean][] = [
    ["data", "access-key", "AKIA9988776655", true],
    ["data", "auth-code", "AuthCode98765", true],
    ["data", "session", "abcdefgh1", true],
    ["data", "csrf-token", "abcdefgh", true],
    ["data", "state", "open-item-1", false],
    ["data", "key", "product-1234", false],
    ["data", "code", "country-81", false],
    ["data", "auth", "required", false],
    ["data", "author", "writer-number-1", false],
    ["data", "maxtokens", "maximum-4096", false],
    ["data", "id", TOKEN, false],
    ["field", "api_key", "x", true],
    ["field", "state", "California", false],
    ["field", "session", "Morning session 2", false],
    ["field", "session", TOKEN, true],
    ["hidden", "state", "California", false],
    ["hidden", "csrf_token", "abcdefgh", true],
    ["stored", "sid", "stored88", true],
    ["stored", "theme", "dark-mode-2", false],
    ["url", "code", "", true],
    ["url", "country_code", "", false],
  ];
  for (const [place, name, value, expected] of rows) assert.equal(isSecret(place, name, value), expected, `${place} ${name}=${value}`);
});

/** 決まった種から作る乱数。落ちたときに、同じ値で確かめ直せる。 */
const seeded = (seed: number): ((below: number) => number) => {
  let state = seed;
  return (below) => ((state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff) >>> 8) % below;
};
const made = (random: (below: number) => number, chars: string, length: number): string => Array.from({ length }, () => chars[random(chars.length)]).join("");
const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const ALNUM = `${UPPER}${UPPER.toLowerCase()}0123456789`;

test("性質: どの書き方を、どの順で 2 回まで重ねても、欄の値は出ない", async () => {
  const spellings: [string, (text: string) => string][] = [
    ["そのまま", (text) => text],
    ["URL", encodeURIComponent],
    ["小文字の URL", (text) => encodeURIComponent(text).replace(/%[\dA-F]{2}/g, (each) => each.toLowerCase())],
    ["フォーム", (text) => new URLSearchParams({ a: text }).toString().slice(2)],
    ["HTML の名前", (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")],
    ["HTML の番号", (text) => text.replace(/[&<>"'/=]/g, (char) => `&#${char.charCodeAt(0)};`)],
    ["HTML の 16 進", (text) => text.replace(/[&<>"'/=]/g, (char) => `&#x${char.charCodeAt(0).toString(16).toUpperCase()};`)],
    ["JSON", (text) => JSON.stringify(text).slice(1, -1)],
    ["スクリプトの中の JSON", (text) => JSON.stringify(text).slice(1, -1).replace(/[&<>/]/g, (char) => `\\u00${char.charCodeAt(0).toString(16)}`)],
  ];
  const random = seeded(7);
  for (let n = 0; n < 60; n++) {
    const secret = `k7${made(random, `${ALNUM}ひみつ%\\&/=+!'"<> _-.`, 18)}Q9`;
    await withRedaction({}, async () => {
      registerSecrets([secret]);
      for (const [first, inner] of spellings)
        for (const [second, outer] of spellings) {
          const text = `x ${outer(inner(secret))} y`;
          assert.match(redact(text), /^x \*\*\*\d+ y$/, `${JSON.stringify(secret)} ${first} → ${second}: ${redact(text)}`);
        }
    });
  }
});

test("性質: URL の秘密の値は、どの書き方を 4 回まで重ねても、どこに書かれていても出ない", async () => {
  const random = seeded(31);
  const spellings: ((text: string) => string)[] = [
    encodeURIComponent,
    (text) => JSON.stringify(text).slice(1, -1).replace(/[&=<>/@:]/g, (char) => `\\u00${char.charCodeAt(0).toString(16)}`),
    (text) => text.replace(/[&<>"'/=@:]/g, (char) => `&#${char.charCodeAt(0)};`),
  ];
  const urls: ((secret: string) => string)[] = [
    (secret) => `${SITE}/cb?lang=en&token=${secret}`,
    (secret) => `/cb#access_token=${secret}`,
    (secret) => `https://user:${secret}@www.example.com/app`,
    (secret) => `https://tok_${secret}@www.example.com/app`,
    (secret) => `${SITE}/doc/eyJhbGciOiJIUzI1NiJ9.eyJ${secret.replace(/[%'()]/g, "")}.x`,
  ];
  const places: ((url: string) => string)[] = [(url) => url, (url) => `See ${url} now`, (url) => `{"next":"${url}"}`, (url) => `<a href="${url}">x</a>`, (url) => `${SITE}/login?next=${url}`];
  for (let n = 0; n < 72; n++) {
    // 記号を挟んだ値は、URL の符号で書く。記号の前と後ろのどちらも、残してはいけない。
    const halves = [`${made(random, ALNUM, 14)}7a`, `${made(random, ALNUM, 14)}7b`];
    const secret = halves.join(encodeURIComponent([" ", '"', "'", "&", "#", ";", "/", "@", "=", "\\", "<", "é"][n % 12]!).replace("'", "%27"));
    for (const url of urls)
      for (const place of places)
        for (let layers = 0; layers <= 4; layers++) {
          let text = url(secret);
          for (let i = 0; i < layers; i++) text = spellings[random(spellings.length)]!(text);
          await withRedaction({}, async () => assert.ok(!halves.some((half) => redact(place(text)).includes(half)), `${place(text)} → ${redact(place(text))}`));
        }
  }
});

test("性質: 文の中の URL の秘密を伏せても、前後の文は変わらない", async () => {
  const random = seeded(41);
  const around: [string, string][] = [["", "へ移動した。次に進む"], ["（", "）を参照"], ["「", "」です"], ["See ", ". Next"], ["(", "), and"], ["See ", "! ok"], ['"', '" is it'], ['<a href="', '">x</a>'], ["", " & more"], ["移動先: ", "、次"]];
  const urls: ((secret: string) => string)[] = [
    (secret) => `${SITE}/n?a=1&token=${secret}`,
    (secret) => `${SITE}/n#access_token=${secret}`,
    (secret) => `${SITE}/go?next=${encodeURIComponent(`${SITE}/cb?token=${secret}`)}`,
    (secret) => `https://user:${secret}@www.example.com/n`,
  ];
  for (let n = 0; n < 40; n++)
    for (const [before, following] of around)
      for (const url of urls) {
        const text = `${before}${url(`${made(random, ALNUM, 8)}%20${made(random, ALNUM, 8)}`)}${following}`;
        const out = await withRedaction({}, async () => redact(text));
        assert.ok(out.includes("***") && out.startsWith(before) && out.endsWith(following), `${text} → ${out}`);
      }
});

test("性質: 保存された値の中のトークンは、どの形の入れ物に入っていても出ず、サイトの URL は残る", async () => {
  const random = seeded(23);
  const tokens: [string, () => string][] = [
    ["英数字", () => made(random, ALNUM, 24)],
    ["base64", () => `${made(random, `${ALNUM}+/`, 30)}==`],
    ["base64url", () => made(random, `${ALNUM}-_`, 32)],
    ["前に語の付いたもの", () => `sk_live_${made(random, ALNUM, 20)}`],
    ["点でつないだもの", () => `v1.${made(random, ALNUM, 24)}.sig`],
    ["16 進", () => made(random, "0123456789abcdef", 32)],
  ];
  const boxes: [string, (token: string) => string][] = [
    ["値そのもの", (token) => token],
    ["JSON", (token) => JSON.stringify({ last: `${SITE}/home`, note: 'say "hi"\n', data: { token } })],
    ["JSON の中の JSON", (token) => JSON.stringify({ last: `${SITE}/home`, auth: JSON.stringify({ note: 'a "b"', token }) })],
    ["名前のない JSON", (token) => JSON.stringify([`${SITE}/home`, token])],
    ["クエリ", (token) => `${SITE}/home?lang=en&token=${encodeURIComponent(token)}`],
    ["経路", (token) => `${SITE}/invite/${encodeURIComponent(token)}`],
    ["画面の経路", (token) => `${SITE}/#/invite/${encodeURIComponent(token)}`],
    ["一覧", (token) => `lang=en&token=${encodeURIComponent(token)}`],
    ["入れ子の URL", (token) => `${SITE}/home?next=${encodeURIComponent(`${SITE}/cb?token=${encodeURIComponent(token)}`)}`],
  ];
  for (let n = 0; n < 40; n++)
    for (const [kind, make] of tokens) {
      const token = make();
      if (!looksRandom(token)) continue;
      for (const [box, wrap] of boxes)
        for (const layers of [0, 1, 2]) {
          let stored = wrap(token);
          for (let i = 0; i < layers; i++) stored = encodeURIComponent(stored);
          const out = await after({ stored }, `x ${token} y ${SITE}/home ${SITE}/cart`);
          // 前後の空白と「+」は値に数えないので、始めの「+」だけは残ることがある。
          assert.match(out, /^x \+*\*\*\*=* y https:\/\/www\.example\.com\/home https:\/\/www\.example\.com\/cart$/, `${kind} ${box} ${layers}: ${token} → ${out}`);
        }
    }
});

test("性質: でたらめな値は、どこで切れても、続いた 8 文字を残さない", async () => {
  const random = seeded(11);
  for (let n = 0; n < 200; n++) {
    const secret = made(random, ALNUM, 24);
    if (!looksRandom(secret)) continue;
    const from = random(12);
    const part = secret.slice(from, from + 10 + random(12));
    if (!/\d/.test(part) || !/[a-z]/i.test(part)) continue;
    const out = await after({ field: secret }, `See ${part} here`);
    assert.equal(out, "See *** here", `${secret} ${part}`);
  }
});

test("性質: でたらめに作った値を見落とさず、ふつうの名前を巻き込まない", () => {
  const random = seeded(3);
  for (const [chars, length] of [[ALNUM, 22], [`${ALNUM}-_`, 24], ["0123456789abcdef", 32], [ALNUM, 32], [`${UPPER}234567`, 26]] as const) {
    const missed = Array.from({ length: 2000 }, () => made(random, chars, length)).filter((value) => !looksRandom(value)).length;
    assert.ok(missed <= 100, `${length}: ${missed}`);
  }
  for (const name of ["how-to-setup-wcag-2-2-guide", "iphone15-pro256gb-blue", "covid19-vaccine-2nd-dose", "2026-12-24-release-notes", "20261224T141030Z", "toKebabCaseKeys.mjs", "ArgumentOutOfRangeError", "migratingFromV1.md", "isValidES3Identifier", "privacy-policy-2026-en", "win32-x64-msvc-14.2", "chapter10-section12-part3", "MyAccountSettingsPage2", "annual_report_FY2025_Q3.pdf", "product-B08N5WRWNW", "ISO-IEC-40500-2012", "PRODUCTCATEGORY23", "INTERNATIONALIZATION"]) assert.ok(!looksRandom(name), name);
});
