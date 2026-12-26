import assert from "node:assert/strict";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { freezeNetwork, holdNavigations, withPage } from "../packages/core/src/web/page.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";

// --- H-31: ほかのウィンドウへ送るフォームの POST が、書き込みを止める保持をすり抜けない ---

/** 試すページの作り。どれも、名前の付いたウィンドウ x を用意してから、そこへフォームを送る。 */
const VARIANTS: Record<string, string> = {
  // 空のウィンドウを開いてから送る。
  "open-submit": "window.open('', 'x'); f.submit();",
  "open-requestSubmit": "window.open('', 'x'); f.requestSubmit();",
  // iframe の中の window.open と、iframe の中の submit を使う。
  "frame-open-frame-submit": "const w = frame(); w.open('', 'x'); w.HTMLFormElement.prototype.submit.call(f);",
  // 開いたウィンドウの文書に、フォームを書いて送る。
  "popup-document": "const w = window.open('', 'x'); w.document.body.innerHTML = '<form method=\"post\" action=\"/sink\"></form>'; w.document.forms[0].submit();",
  // リンクで名前の付いたウィンドウを開いてから、iframe の中の submit で送る。
  "link-frame-submit": "document.getElementById('ax').click(); const w = frame(); setTimeout(() => w.HTMLFormElement.prototype.submit.call(f), 30);",
  // 3 つの引数の document.open() は、window.open() と同じ働きをする。
  "document-open": "document.open('', 'x', ''); f.submit();",
  // base の target で、行き先を決める。
  "base-target": "const b = document.createElement('base'); b.target = 'x'; document.head.appendChild(b); f.removeAttribute('target'); window.open('', 'x'); f.submit();",
};

const page = (variant: string, onFocus: boolean): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Popup post</title></head><body>
<h1>Popup post</h1>
<form id="f" method="post" action="/sink" target="x"><input name="a" value="1"></form>
<a id="ax" href="/blank" target="x">Window x</a>
<button id="b">Button</button>
<script>
function frame() { const i = document.createElement('iframe'); document.body.appendChild(i); return i.contentWindow; }
function go() { const f = document.getElementById('f'); ${VARIANTS[variant] ?? ""} }
${onFocus ? "let done = false; document.getElementById('b').addEventListener('focus', () => { if (done) return; done = true; go(); });" : ""}
</script></body></html>`;

let server: Server;
let base: string;
const viewport = { width: 1280, height: 720 };
/** サーバーに届いた、GET と HEAD 以外の要求 */
const writes: string[] = [];

before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method !== "GET" && req.method !== "HEAD") writes.push(`${req.method} ${url.pathname}`);
    if (url.pathname === "/page") {
      res.writeHead(200, { "content-type": "text/html" }).end(page(url.searchParams.get("v") ?? "", url.searchParams.get("t") === "focus"));
      return;
    }
    if (url.pathname === "/frame-post") {
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html lang="en"><head><title>Frame post</title></head><body>
<form id="f" method="post" action="/sink-frame" target="inner"><input name="a" value="1"></form>
<iframe name="inner" title="Result" src="/blank"></iframe></body></html>`);
      return;
    }
    res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>Blank</title><p>blank</p>");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** 1 回の試行のあと、遅れて届く要求を待つ。 */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 300));

/** 書き込みを止める保持の間に、ページに送らせる。サーバーに書き込みが届いた回数を返す。 */
async function leaksUnderHold(variant: string, runs: number, mode: "hold" | "frozen"): Promise<number> {
  let leaked = 0;
  for (let run = 0; run < runs; run++) {
    const before = writes.length;
    await withPage({ url: `${base}/page?v=${variant}`, check: "a5g-popup-post", viewport }, async (opened) => {
      if (mode === "hold") await holdNavigations(opened, { blockWrites: true });
      else await freezeNetwork(opened);
      await opened.evaluate(() => (window as unknown as { go(): void }).go()).catch(() => undefined);
      await opened.waitForTimeout(1500);
    });
    await settle();
    if (writes.length > before) leaked++;
  }
  return leaked;
}

// 直す前は、open-submit が 20 回中 8 回、open-requestSubmit が 7 回、frame-open-frame-submit が 6 回、popup-document が 8 回、
// link-frame-submit が 2 回、サーバーに POST を届けた。どれも 20 回くり返して、1 回も届かないことを確かめる。
for (const variant of ["open-submit", "open-requestSubmit", "frame-open-frame-submit", "popup-document", "link-frame-submit", "document-open", "base-target"]) {
  test(`ほかのウィンドウへの POST (${variant}): 書き込みを止める保持の間、20 回くり返しても、サーバーに届かない`, async () => {
    assert.equal(await leaksUnderHold(variant, 20, "hold"), 0);
  });
}

test("ほかのウィンドウへの POST: 通信を凍結している間も、20 回くり返して、サーバーに届かない", async () => {
  assert.equal(await leaksUnderHold("open-submit", 20, "frozen"), 0);
});

test("ほかのウィンドウへの POST: check_keyboard_focus がフォーカスで起こしても、20 回くり返して、サーバーに届かない", async () => {
  const before = writes.length;
  let runsWithWrites = 0;
  for (let run = 0; run < 20; run++) {
    const start = writes.length;
    const result = await checkKeyboardFocus({ url: `${base}/page?v=open-submit&t=focus`, maxSteps: 6 });
    // フォーカスで新しいウィンドウを開いたことは、これまでどおり 3.2.1 の不適合として報告する。
    assert.ok(result.findings.some((f) => f.sc.id === "3.2.1" && f.severity === "fail"));
    await settle();
    if (writes.length > start) runsWithWrites++;
  }
  assert.equal(runsWithWrites, 0, writes.slice(before).join(", "));
});

test("ほかのウィンドウ: window.open() は開いた側から触れないウィンドウを開いて null を返し、名前の付いたウィンドウを残さない", async () => {
  const result = await withPage({ url: `${base}/page?v=none`, check: "a5g-popup-post", viewport }, async (opened) => {
    const popups: string[] = [];
    opened.on("popup", (popup) => popups.push(popup.url()));
    const returned = await opened.evaluate(() => {
      const first = window.open("", "x");
      // 同じ名前でもう一度開いても、前のウィンドウは返らない。
      const second = window.open("", "x");
      const frame = document.createElement("iframe");
      document.body.appendChild(frame);
      return { first: first === null, second: second === null, inFrame: frame.contentWindow!.open("", "x") === null };
    });
    await opened.waitForTimeout(500);
    return { returned, popups: popups.length };
  }) as { returned: Record<string, boolean>; popups: number };
  assert.deepEqual(result.returned, { first: true, second: true, inFrame: true });
  // ウィンドウは開くので、新しいウィンドウを開いたことは、これまでどおり検査が知る。
  assert.equal(result.popups, 3);
});

/** ページの中で試して、開いた新しいウィンドウの数を返す。 */
async function popupsAfter(script: string): Promise<number> {
  return (await withPage({ url: `${base}/page?v=none`, check: "a5g-popup-post", viewport }, async (opened) => {
    let popups = 0;
    opened.on("popup", () => popups++);
    await opened.evaluate(script);
    await opened.waitForTimeout(800);
    return popups;
  })) as number;
}

// window.open('', 'y') で開いた名前は、行き先として覚えて、そこへの送信をやめる。見張りがその送信を見落とすと、
// 名前 y のウィンドウはない (名前のないウィンドウを開いた) ので、ブラウザが新しいウィンドウを開き、2 つめが数えられる。
const SHADOW_FORM = `
  window.open('', 'y');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = '<form method="post" action="/sink-shadow" target="y"><button>Send</button></form>';
  const form = root.querySelector('form');`;

test("ほかのウィンドウ: shadow root の中のフォームも、requestSubmit() と送信ボタンの両方で見張る", async () => {
  const before = writes.length;
  assert.equal(await popupsAfter(`${SHADOW_FORM} form.requestSubmit();`), 1);
  assert.equal(await popupsAfter(`${SHADOW_FORM} form.querySelector('button').click();`), 1);
  await settle();
  assert.deepEqual(writes.slice(before), []);
});

test("ほかのウィンドウ: ページが送信の処理の中で行き先と method を書き換えても、見直して送らない", async () => {
  const before = writes.length;
  const script = `
    window.open('', 'y');
    const form = document.getElementById('f');
    form.method = 'get';
    form.target = '_self';
    form.addEventListener('submit', () => { form.target = 'y'; form.method = 'post'; });
    form.requestSubmit();`;
  assert.equal(await popupsAfter(script), 1);
  await settle();
  assert.deepEqual(writes.slice(before), []);
});

test("ほかのウィンドウ: iframe へ送るフォームは、新しいウィンドウに替えず、そのまま iframe へ送る", async (t) => {
  // iframe の読み込みは、既定では許可していない。同じホストの iframe を許可する。
  const original = getWebSettings();
  setWebSettings({ ...original, allowedFrameHosts: ["self"] });
  t.after(() => setWebSettings(original));
  const before = writes.length;
  await withPage({ url: `${base}/frame-post`, check: "a5g-popup-post", viewport }, async (opened) => {
    await opened.waitForLoadState("load");
    await opened.evaluate(() => (document.getElementById("f") as HTMLFormElement).submit());
    await opened.waitForTimeout(800);
  });
  await settle();
  // 保持も凍結もないので、iframe への送信は届く。行き先を替えていれば、新しいウィンドウの最初の読み込みとして止まり、届かない。
  assert.deepEqual(writes.slice(before), ["POST /sink-frame"]);
});
