import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

/**
 * 「秘密の型 × ツール」の表。どのツールの応答にも、残した目録にも、ページや設定にあった秘密の値が出ないことを、MCP の出口で確かめる。
 * 値は、型ごとに別の文字列にする。出てしまったときに、どの型が漏れたかが分かる。
 * 新しい漏れを見つけたら、検査を 1 つずつ直す前に、ここに 1 行足す。
 */
const SECRET = {
  prefilled: "canaryprefilled.person",
  shortValue: "canaryshort77",
  password: "canary-password-9f3a",
  oneTimeCode: "canaryotp552817",
  textarea: "canary textarea private note",
  hiddenToken: "canaryhidden-4b7e21c9d0",
  metaToken: "canarymeta-77aa88bb99cc",
  linkToken: "canarylink0a1b2c3d",
  relativeToken: "canaryrelative4e5f",
  helpToken: "canaryhelp6a7b8c",
  frameToken: "canaryframe9d8c7b",
  frameValue: "canaryframevalue31",
  transcriptToken: "canarytranscript55",
  formSession: "canaryformsession81",
  formName: "canaryformperson",
  scriptedState: "canaryscriptstate64",
  timerTicket: "canarytimerticket20",
  quickMove: "canaryquickmove11",
  popup: "canarypopupvalue42",
  oauthCode: "canaryoauthcode9988",
  oauthFragment: "canaryaccesstoken7766",
  errorTicket: "canaryerrorticket33",
  shownPassword: "canary7",
  apiKey: "canaryapikey-2b3c4d",
  joinedKey: "canaryjoinedkey-8d9e",
  joinedQuery: "canaryjoinedquery-1f2a",
  routeToken: "canaryroutetoken61",
  userToken: "canaryusertoken-71e2f3",
  clickedUser: "canaryclickeduser73",
  crowdedPassword: "canary-crowded-pass-6b",
  dataSession: "canarydatasession5e",
  ampersand: "canaryamp&9c1d",
  ampersandEscaped: "canaryamp&amp;9c1d",
  phrase: "canaryphrase horse staple",
  phraseCut: "canaryphrase hor",
  slash: "canaryslash/3a=b7",
  slashEscaped: "canaryslash%2f3a%3db7",
  cookie: "canarycookie-5d6e7f8091a2b3c4",
  nested: "v1.canary-Kq82LmPz0aa4",
  invite: "sk_canary_1234567890abcdef",
  framedPassword: "canaryframed-3c5d",
  labelled: "canary9Kq2mXr7Tz4Lp",
  labelledBy: "canary4Wn8sBv3Hy6Jd",
  jsonText: "canaryjson\\u00269c1d",
  accessKey: "AKIACANARY99887766",
} as const;
type Kind = keyof typeof SECRET;

const html = (title: string, body: string, head = ""): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>${head}</head><body><main><h1>${title}</h1>${body}</main></body></html>`;

const PAGES: Record<string, string> = {
  "/static": html(
    "Account form",
    `<p>Change your details below. The documents are listed after the form.</p>
     <form action="/save" method="post">
       <input type="text" value="${SECRET.shortValue}">
       <input type="email" name="mail" value="${SECRET.prefilled}" required>
       <input type="password" name="pw" value="${SECRET.password}">
       <input type="text" name="otp" autocomplete="one-time-code" value="${SECRET.oneTimeCode}">
       <input type="hidden" name="csrf_token" value="${SECRET.hiddenToken}">
       <textarea name="note">${SECRET.textarea}</textarea>
       <div role="listbox"><input type="hidden" name="csrf_token" value="${SECRET.hiddenToken}"><input type="text" value="${SECRET.shortValue}"></div>
       <button>Save</button>
     </form>
     <audio autoplay src="/tone.wav"></audio><input type="password" role="button" value="${SECRET.password}">
     <ul>
       <li><a href="/doc?page=2">Read more</a></li>
       <li><a href="http://127.0.0.1:PORT/doc?page=3&token=${SECRET.linkToken}">Read more</a></li>
       <li><a href="/doc?signature=${SECRET.relativeToken}">Read more</a></li>
       <li><a href="/contact?auth=${SECRET.helpToken}">Contact and help</a></li>
     </ul>
     <video src="/movie.mp4" controls></video><p><a href="/transcript?sig=${SECRET.transcriptToken}">Transcript of the video</a></p>
     <iframe title="Panel" src="/frame?jwt=${SECRET.frameToken}&for=${SECRET.frameValue}"></iframe>
     <iframe title="Panel" src="/frame2?jwt=${SECRET.frameToken}"></iframe>
     <iframe title="Hidden panel" tabindex="-1" src="/frame3?for=${SECRET.frameValue}"></iframe>`,
    `<meta name="csrf-token" content="${SECRET.metaToken}">`,
  ),
  "/frame": html("Frame one", "<button>One</button>"),
  "/frame2": html("Frame two", "<button>Another text</button>"),
  "/frame3": html("Frame three", "<button>Three</button>"),
  "/settings": html(
    "Settings with errors",
    `<form><label>API key <input type="text" name="api_key" value="${SECRET.apiKey}" aria-invalid="true" aria-describedby="e1"></label><span id="e1">Wrong format</span>
     <label>Password <input type="text" id="newPassword" value="${SECRET.shownPassword}" aria-invalid="true" aria-describedby="e2"></label><span id="e2">Too short</span>
     <label>Private key <input type="text" name="privatekey" value="${SECRET.joinedKey}" aria-invalid="true" aria-describedby="e4"></label><span id="e4">Wrong format</span>
     <label>State <input type="text" name="state" value="California" aria-invalid="true" aria-describedby="e3"></label><span id="e3">Not served</span><button>Save</button></form>
     <p><a href="/doc#!access_token=${SECRET.routeToken}">Callback</a> <a href="/doc?clientsecret=${SECRET.joinedQuery}">Setup</a> <a href="https://${SECRET.userToken}@example.com/repo">Clone</a></p>`,
  ),
  "/clicked": html(
    "Links by script",
    `<p><a href="/doc">Account details</a></p><p><span id="s" role="link" tabindex="0">Account details</span></p>
     <script>const who = "${SECRET.clickedUser}"; document.getElementById("s").addEventListener("click", () => { location.href = "/next?who=" + who; });</script>`,
  ),
  "/crowded": html(
    "Many hidden fields",
    `<form>${Array.from({ length: 505 }, (_, n) => `<input type="hidden" name="h${n}" value="v${n}">`).join("")}<input type="password" name="pw" aria-label="Password" value="${SECRET.crowdedPassword}"></form>
     <p>Echoed: ${SECRET.crowdedPassword}</p><p><a href="/doc?q=hello%20${SECRET.crowdedPassword}">Read more</a></p>`,
  ),
  "/escaped": html(
    "Escaped values",
    `<form><input type="password" aria-label="One" value="canaryamp&amp;9c1d"><input type="password" aria-label="Two" value="${SECRET.phrase}"><input type="password" aria-label="Three" value="${SECRET.slash}"></form>
     <img src="x.png" data-msg="canaryamp&amp;9c1d" data-session="${SECRET.dataSession}">
     <h2>${"word ".repeat(11)}${SECRET.phrase} tail</h2><p><a href="/doc?q=canaryphrase+horse+staple">${"word ".repeat(12)}${SECRET.phrase} tail</a></p><p><a href="/doc?q=${SECRET.slashEscaped}">Read more</a></p>`,
  ),
  "/framed": html("Framed sign-in", `<p>Shown ${SECRET.framedPassword} here.</p><iframe title="Sign in" src="/inner"></iframe>`),
  "/inner": html("Sign in", `<input type="password" aria-label="Password" value="${SECRET.framedPassword}">`),
  "/labelled": html(
    "Labelled fields",
    `<form><label>Access token <input value="${SECRET.labelled}" aria-invalid="true" aria-describedby="e1"></label><span id="e1">Wrong format</span></form><h2>Your token ${SECRET.labelled}</h2>
     <span id="k1">API key</span><input aria-labelledby="k1" value="${SECRET.labelledBy}"><h2>Your key ${SECRET.labelledBy}</h2>
     <label>Support ticket <input value="a1b2c3d4e5f6g7h8"></label><h2>Your ticket a1b2c3d4e5f6g7h8</h2>
     <input type="password" aria-label="Password" value="canaryjson&amp;9c1d"><p>${SECRET.jsonText}</p><button data-access-key="${SECRET.accessKey}"></button>`,
  ),
  "/stored": html("Stored values", `<h2>Refresh ${SECRET.nested}</h2><p><a href="/doc/${SECRET.invite}">Invite ${SECRET.invite}</a></p><p><a href="/doc?page=2">Read more</a></p>`),
  "/focus-get": html(
    "Focus submits",
    `<form action="/next" method="get" id="f"><input type="hidden" name="session" value="${SECRET.formSession}"><input type="hidden" name="person" value="${SECRET.formName}">
     <label>City <input name="city" onfocus="this.form.submit()"></label></form>`,
  ),
  "/change-get": html(
    "Change submits",
    `<form action="/next" method="get"><input type="hidden" name="session" value="${SECRET.formSession}"><input type="hidden" name="person" value="${SECRET.formName}">
     <label>Region <select name="region" onchange="this.form.submit()"><option>East</option><option>West</option></select></label></form>`,
  ),
  "/state": html(
    "State in the address",
    `<label>Filter <input name="filter" onfocus="history.replaceState(null, '', '?draft=${SECRET.scriptedState}')"></label>
     <label>Other <input name="other" oninput="history.replaceState(null, '', '?typed=${SECRET.scriptedState}')"></label><p>Text</p>`,
  ),
  "/timer": html("Session page", `<p>Your work is saved.</p><script>setTimeout(() => { location.href = "/logout?ticket=${SECRET.timerTicket}&who=${SECRET.timerTicket}"; }, 600000);</script>`),
  "/quick": html("Quick move", `<p>Moving soon.</p><button>Go</button><script>setTimeout(() => { location.href = "/next?who=${SECRET.quickMove}"; }, 900);</script>`),
  "/popup": html("Popup on focus", `<label>Date <input name="date" onfocus="if (!window.done) { window.done = true; window.open('/next?for=${SECRET.popup}'); }"></label>`),
  "/landed": html("Signed in", `<p>Welcome. You are signed in.</p><input type="text" id="unnamed"><a href="/doc?page=2">Next</a>`),
  "/doc": html("Document", "<p>Text of the document.</p>"),
  "/next": html("Next", "<p>Next page.</p>"),
  "/contact": html("Contact", "<p>Write to us.</p>"),
  "/transcript": html("Transcript", "<p>What is said in the video.</p>"),
  "/cookie": html("Session shown", `<p id="who">none</p><div role="button">Bad</div><script>document.getElementById("who").textContent = "Session " + document.cookie.replace("sid=", ""); document.title = "Session " + document.cookie.replace("sid=", "");</script>`),
};

let server: Server;
let base = "";
let dir = "";
let client: Client;

const entry = fileURLToPath(new URL("../src/index.js", import.meta.url));
const FEATURES = "form-errors,time-limits,site-scope,extra-reviews,media,ja-reading";
const connect = async (args: string[]): Promise<Client> => {
  const each = new Client({ name: "test", version: "0.0.0" });
  await each.connect(new StdioClientTransport({ command: process.execPath, args: [entry, "--allow-frame-host", "self", ...args], env: { ...(process.env as Record<string, string>), KIKORI_LANG: "en" } }));
  return each;
};

before(async () => {
  server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://x");
    if (url.pathname === "/login") {
      response.writeHead(302, { location: `/landed?code=${SECRET.oauthCode}&lang=en#access_token=${SECRET.oauthFragment}` }).end();
      return;
    }
    if (url.pathname === "/expired") {
      response.writeHead(302, { location: `/missing?ticket=${SECRET.errorTicket}` }).end();
      return;
    }
    const page = PAGES[url.pathname];
    response.writeHead(page ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
    response.end((page ?? html("Not found", "<p>Not found</p>")).replaceAll("PORT", String((server.address() as AddressInfo).port)));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  dir = mkdtempSync(path.join(tmpdir(), "kikori-boundary-"));
  client = await connect(["--experimental", FEATURES, "--states", "--keep-record", path.join(dir, "record"), "--keep-record-scope", "all"]);
});
after(async () => {
  await client.close();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(dir, { recursive: true, force: true });
});

/** 応答の文字のすべてと、その呼び出しで残した目録。画像は含めない。 */
async function call(name: string, args: Record<string, unknown>, by = client): Promise<{ text: string; manifests: string; body: string }> {
  const progress: string[] = [];
  const result = await by.callTool({ name, arguments: args }, { timeout: 600_000, onprogress: (each) => progress.push(each.message ?? "") });
  const content = result.content as { type: string; text?: string; description?: string }[];
  const body = content[0]?.text ?? "";
  let manifests = "";
  const record = /"record": \{/.test(body) ? (JSON.parse(body) as { record?: { directory?: string; directories?: string[] } }).record : undefined;
  for (const each of record?.directories ?? (record?.directory ? [record.directory] : [])) manifests += readFileSync(path.join(each, "manifest.json"), "utf8");
  return { text: [...content.map((each) => `${each.text ?? ""}\n${each.description ?? ""}`), ...progress].join("\n"), manifests, body };
}
const leaked = (text: string): Kind[] => {
  const plain = `${text}\n${text.replace(/\+/g, " ")}\n${text.replace(/%20/g, " ")}`;
  return (Object.keys(SECRET) as Kind[]).filter((kind) => plain.includes(SECRET[kind]));
};

/** 表の行。seen は、その型の値を扱う道を実際に通ったことの証拠。伏せたのではなく、何も調べていなかった、という通り方を防ぐ。
 * written は、axe の HTML の断片に残してよい値。ページの HTML に書かれた、秘密らしくない名前のクエリの値で、要素を見つける手がかりになる。 */
const ROWS: { page: string; tool: string; args?: Record<string, unknown>; seen: RegExp[]; written?: Kind[] }[] = [
  { page: "/static", tool: "check_axe", args: { level: "AAA" }, written: ["frameValue"], seen: [/<input type=\\"text\\" value=\\"\*\*\*/, /<textarea/] },
  { page: "/static", tool: "check_form_errors", seen: [/validationMessage/] },
  { page: "/static", tool: "check_extra_reviews", seen: [/frame\?jwt=\*\*\*/, /frame3\?for=\*\*\*/] },
  { page: "/static", tool: "check_keyboard_focus", seen: [/"sequence"/] },
  { page: "/static", tool: "check_interaction", seen: [/"findings"/] },
  { page: "/static", tool: "check_states", seen: [/"findings"/] },
  { page: "/static", tool: "check_link_purpose", seen: [/Read more/] },
  { page: "/static", tool: "check_presentation", seen: [/"findings"/] },
  { page: "/static", tool: "check_reflow", seen: [/"findings"/] },
  { page: "/static", tool: "check_text_spacing", seen: [/"findings"/] },
  { page: "/static", tool: "audit_page", args: { level: "AAA", motion: false }, written: ["frameValue"], seen: [/"criteria"/] },
  { page: "/static", tool: "collect_evidence", args: { level: "AAA" }, seen: [/token=\*\*\*/, /signature=\*\*\*/, /auth=\*\*\*/, /sig=\*\*\*/] },
  { page: "/static", tool: "audit_site", args: { maxPages: 2, motion: false }, written: ["frameValue"], seen: [/"crawl"/, /token=\*\*\*/] },
  { page: "/static", tool: "list_site_urls", seen: [/token=\*\*\*/, /signature=\*\*\*/] },
  { page: "/settings", tool: "collect_evidence", args: { criteria: ["2.4.4", "3.3.1"] }, seen: [/"valueWithheld": true/, /"value": "California"/, /doc#!access_token=\*\*\*/, /https:\/\/\*\*\*\d+@example\.com/] },
  { page: "/clicked", tool: "collect_evidence", args: { criteria: ["2.4.4", "2.4.9"] }, seen: [/next\?who=\*\*\*/, /"urlFrom": "click-probe"/, /"openedDestinations"/] },
  { page: "/crowded", tool: "collect_evidence", args: { criteria: ["2.4.4", "3.1.1"] }, seen: [/doc\?q=/, /Echoed: \*\*\*/] },
  { page: "/settings", tool: "audit_page", args: { motion: false }, seen: [/"criteria"/] },
  { page: "/escaped", tool: "check_axe", seen: [/data-msg=\\"\*\*\*/, /data-session=\\"\*\*\*/] },
  { page: "/escaped", tool: "collect_evidence", args: { criteria: ["2.4.4", "2.4.6", "3.1.1"] }, seen: [/doc\?q=\*\*\*/, /word \*\*\*/] },
  { page: "/framed", tool: "collect_evidence", args: { criteria: ["3.1.1"] }, seen: [/Shown \*\*\*\d+ here/] },
  { page: "/labelled", tool: "collect_evidence", args: { criteria: ["2.4.6", "3.1.1", "3.3.1"] }, seen: [/Your token \*\*\*/, /Your key \*\*\*/, /Your ticket a1b2c3d4e5f6g7h8/, /"valueWithheld": true/] },
  { page: "/labelled", tool: "check_axe", seen: [/data-access-key=\\"\*\*\*/] },
  { page: "/focus-get", tool: "check_keyboard_focus", seen: [/next\?session=\*\*\*\d+&person=\*\*\*/] },
  { page: "/focus-get", tool: "check_interaction", seen: [/next\?session=\*\*\*/] },
  { page: "/change-get", tool: "check_interaction", seen: [/next\?session=\*\*\*/, /"movedTo"/] },
  { page: "/state", tool: "check_keyboard_focus", seen: [/state\?draft=\*\*\*/] },
  { page: "/state", tool: "check_interaction", seen: [/state\?draft=\*\*\*/] },
  { page: "/state", tool: "audit_site", args: { maxPages: 1, motion: false }, seen: [/"urlChang/] },
  { page: "/timer", tool: "check_time_limits", seen: [/logout\?ticket=\*\*\*/] },
  { page: "/timer", tool: "collect_evidence", args: { criteria: ["2.2.1"] }, seen: [/logout\?ticket=\*\*\*/] },
  { page: "/quick", tool: "check_presentation", seen: [/next\?who=\*\*\*/] },
  { page: "/popup", tool: "check_keyboard_focus", seen: [/next\?for=\*\*\*/] },
  { page: "/login", tool: "audit_page", args: { motion: false }, seen: [/"criteria"/] },
  { page: "/login", tool: "audit_site", args: { maxPages: 1, motion: false }, seen: [/landed\?code=\*\*\*\d+&lang=en/] },
  { page: "/login", tool: "audit_urls", seen: [/landed\?code=\*\*\*/] },
  { page: "/expired", tool: "check_axe", seen: [/404/] },
];

for (const row of ROWS) {
  test(`出口の表: ${row.page} × ${row.tool}`, async () => {
    const url = `${base}${row.page}`;
    const { text, manifests } = await call(row.tool, row.tool === "audit_urls" ? { urls: [url], motion: false } : { url, ...row.args });
    const secret = (kind: Kind): boolean => !row.written?.includes(kind);
    assert.deepEqual({ response: leaked(text).filter(secret), manifest: leaked(manifests) }, { response: [], manifest: [] });
    for (const pattern of row.seen) assert.match(text, pattern);
  });
}

test("出口の表: ログイン済みの状態の Cookie は、ページの文字に出ていても返さない", async () => {
  const state = path.join(dir, "state.json");
  writeFileSync(state, JSON.stringify({ cookies: [{ name: "sid", value: SECRET.cookie, domain: "127.0.0.1", path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" }], origins: [] }));
  const signedIn = await connect(["--storage-state", state]);
  try {
    for (const tool of ["check_keyboard_focus", "audit_page", "collect_evidence", "audit_site"]) {
      const { text } = await call(tool, { url: `${base}/cookie`, ...(tool === "collect_evidence" ? { criteria: ["2.4.2"] } : {}) }, signedIn);
      assert.deepEqual(leaked(text), [], tool);
      if (tool === "collect_evidence") assert.match(text, /Session \*\*\*\d/);
    }
  } finally {
    await signedIn.close();
  }
});

test("出口は、ログイン済みの状態にページの URL があっても、同じサイトの URL を残す", async () => {
  const state = path.join(dir, "returns.json");
  const cookie = { name: "last_page", value: encodeURIComponent(`${base}/dashboard/overview`), domain: "127.0.0.1", path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" };
  writeFileSync(state, JSON.stringify({ cookies: [cookie], origins: [{ origin: base, localStorage: [{ name: "returnUrl", value: `${base}/settings/profile` }] }] }));
  const signedIn = await connect(["--storage-state", state]);
  try {
    const { body } = await call("collect_evidence", { url: `${base}/static`, criteria: ["2.4.4"] }, signedIn);
    assert.equal((JSON.parse(body) as { url: string }).url, `${base}/static`);
    assert.ok(body.includes(`"${base}/doc?page=2"`));
  } finally {
    await signedIn.close();
  }
});

test("出口の表: ログイン済みの状態の JSON と URL の中のトークンも返さず、同じサイトの URL は残す", async () => {
  const state = path.join(dir, "nested.json");
  const localStorage = [
    { name: "auth", value: JSON.stringify({ user: { name: "Taro" }, refresh_token: SECRET.nested }) },
    { name: "invite", value: `${base}/#/invite/${SECRET.invite}` },
    { name: "lastSearch", value: `${base}/products?q=red+shoes` },
  ];
  writeFileSync(state, JSON.stringify({ cookies: [], origins: [{ origin: base, localStorage }] }));
  const signedIn = await connect(["--storage-state", state]);
  try {
    for (const tool of ["collect_evidence", "audit_page"]) {
      const { text, body } = await call(tool, { url: `${base}/stored`, ...(tool === "collect_evidence" ? { criteria: ["2.4.4", "2.4.6"] } : {}) }, signedIn);
      assert.deepEqual(leaked(text), [], tool);
      assert.equal((JSON.parse(body) as { url: string }).url, `${base}/stored`);
      if (tool === "collect_evidence") {
        assert.match(text, /Refresh \*\*\*\d/);
        assert.ok(body.includes(`"${base}/doc?page=2"`));
      }
    }
  } finally {
    await signedIn.close();
  }
});

test("出口の表: 壊れたログイン状態のファイルの中身を、起動時にも、検査の途中でも出さない", async () => {
  const state = path.join(dir, "broken.json");
  writeFileSync(state, `${SECRET.cookie}`);
  const started = spawnSync(process.execPath, [entry, "--storage-state", state], { encoding: "utf8", input: "" });
  assert.equal(started.status, 2);
  assert.match(started.stderr, /--storage-state/);
  assert.ok(!started.stderr.includes(SECRET.cookie.slice(0, 8)), started.stderr.slice(0, 300));
  // 起動したあとで壊れたとき。
  writeFileSync(state, JSON.stringify({ cookies: [], origins: [] }));
  const signedIn = await connect(["--storage-state", state]);
  try {
    writeFileSync(state, `${SECRET.cookie}`);
    const { text } = await call("check_axe", { url: `${base}/doc` }, signedIn);
    assert.match(text, /--storage-state/);
    assert.ok(!text.includes(SECRET.cookie.slice(0, 8)), text.slice(0, 300));
  } finally {
    await signedIn.close();
  }
});

test("出口は、判断に要る値を残す: 渡した URL の値、ふつうのクエリ、axe の説明の URL", async () => {
  // 利用者が渡した URL の値は、もう呼び出し側にある。伏せると、結果をどのページのものか決められない。
  const given = `${base}/doc?token=given-by-the-caller&page=7`;
  const own = JSON.parse((await call("check_axe", { url: given })).body) as { url: string };
  assert.equal(own.url, given);
  const evidence = await call("collect_evidence", { url: `${base}/static`, criteria: ["2.4.4"] });
  // 行き先を比べるための、ページに書かれたふつうの値は残す。秘密らしい名前の値だけを伏せる。
  assert.match(evidence.text, /\/doc\?page=2"/);
  assert.match(evidence.text, /\/doc\?page=3&token=\*\*\*\d+"/);
  assert.match((await call("check_axe", { url: `${base}/static` })).text, /"helpUrl": "https:\/\/dequeuniversity\.com[^"*]*application=[a-z]/i);
});

test("何も伏せなければ、結果に知らせを足さない", async () => {
  const { body } = await call("check_link_purpose", { url: `${base}/doc` });
  assert.ok(!body.includes("***"));
  assert.ok(readdirSync(dir).length > 0);
});
