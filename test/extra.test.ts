import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { checkExtraReviews } from "../packages/core/src/web/checks/extraReviews.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";

let server: Server;
let origin: string;
const original = getWebSettings();

const page = (body: string, lang = "ja"): string => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>テスト</title></head><body>${body}</body></html>`;
const frame = (text: string): string => `<p>${text}</p>`;

const pages: Record<string, string> = {
  // 既定の検査が見ていない形を、1 ページにまとめたもの。
  "/extra": page(`
    <h1>お知らせ</h1>
    <iframe title="寄稿者の一覧" srcdoc="${frame("2024 年の寄稿者")}"></iframe>
    <iframe aria-label="寄稿者の一覧" srcdoc="${frame("2025 年の寄稿者")}"></iframe>
    <iframe title="広告" srcdoc="${frame("同じ広告")}"></iframe>
    <iframe title="広告" srcdoc="${frame("同じ広告")}"></iframe>
    <iframe id="skipped" title="目次" tabindex="-1" srcdoc="<a href='/a'>先頭へ</a>"></iframe>
    <iframe id="inert" title="休止中" tabindex="-1" inert srcdoc="<a href='/a'>先頭へ</a>"></iframe>
    <iframe id="plain" title="本文" tabindex="-1" srcdoc="${frame("リンクのない文章")}"></iframe>
    <div role="grid" aria-label="部屋割り">
      <div role="row"><div role="columnheader">部屋</div><div role="columnheader" id="orphan">利用者</div></div>
      <div role="row"><div role="gridcell">1A</div></div>
    </div>
    <div role="table" aria-label="時間割">
      <div role="row"><div role="columnheader">曜日</div><div role="columnheader">科目</div></div>
      <div role="row"><div role="rowheader">月</div><div role="cell">国語</div></div>
    </div>
    <ul id="list"></ul>
    <script>document.body.addEventListener("keydown", (event) => { if (event.key === "+") document.getElementById("list").innerHTML += "<li>追加</li>"; });</script>`),
  // ひとりでに書き換わる文字が、ほかの内容と並んでいるページ。
  "/ticker": page(`<p>本文の説明です。</p><p>現在の値: <span id="value">1</span></p><script>setInterval(() => { document.getElementById("value").textContent = String(Math.random()); }, 1000);
    document.body.addEventListener("keydown", (event) => { if (event.key === "+") document.title = "x"; });</script>`),
  // 書き換わる文字のほかに、内容がないページ。
  "/ticker-alone": page(`<span id="value">1</span><script>setInterval(() => { document.getElementById("value").textContent = String(Math.random()); }, 1000);</script>`),
  // 行き先の内容を、スクリプトで組み立てるページ。
  "/contact": page(`<h1 id="heading"></h1><p id="body"></p><script>const chat = new URLSearchParams(location.search).get("by") === "chat";
    document.getElementById("heading").textContent = chat ? "チャットで問い合わせる" : "電話で問い合わせる"; document.getElementById("body").textContent = chat ? "24 時間受け付けています。" : "平日の 9 時から 18 時まで受け付けています。";</script>`),
  "/links": page(`<p>ご用の方は、チャットで<a href="/contact?by=chat">問い合わせる</a>か、電話で<a href="/contact?by=phone">問い合わせる</a>ことができます。</p>
    <ul><li>利用規約<ul><li><a href="/terms.html">HTML 版</a></li></ul></li></ul>
    <table><tr><th colspan="2">年次報告書</th></tr><tr><td><a href="/report.html">HTML</a></td><td><a href="/report.pdf">PDF</a></td></tr></table>
    <table><tr><th>年度</th><th>報告書</th><th>資料</th></tr><tr><th rowspan="2">2025 年度</th><td><a href="/2025.html">本文</a></td><td><a href="/2025.csv">データ</a></td></tr><tr><td><a href="/2025-summary.html">概要</a></td><td><a href="/2025-figures.csv">図表</a></td></tr></table>`),
  "/labels": page(`
    <fieldset><h2 style="position: absolute; left: -9999px">お届け先</h2><label>氏名 <input name="shipping-name"></label></fieldset>
    <fieldset><h2 style="position: absolute; left: -9999px">ご請求先</h2><label>氏名 <input name="billing-name"></label></fieldset>
    <span id="hidden-part" style="display: none">検索</span><input name="q" aria-labelledby="go hidden-part"><button id="go">実行</button>`),
  "/names": page(`<div lang="fr" id="part"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" aria-labelledby="caption" width="40" height="40"><p lang="en" id="caption" hidden>Fireworks over Paris</p></div>
    <img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" aria-labelledby="caption2" width="40" height="40"><p lang="en" id="caption2" hidden>Fireworks again</p>`, "nl"),
  "/video": page(`<p>動画の前に置いた説明です。</p><video controls width="200" height="100"></video><p aria-hidden="true">支援技術から隠した書き起こしです。</p><p>動画のあとに置いた説明です。</p>`),
};

before(async () => {
  server = createServer((req, res) => {
    const body = pages[new URL(req.url ?? "/", "http://x").pathname];
    if (body === undefined) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  setWebSettings(original);
  server.close();
});

test("追加の要確認: iframe、ARIA の表、記号のキーを調べ、要確認までしか出さない", async () => {
  const result = await checkExtraReviews({ url: `${origin}/extra` });
  assert.equal(result.check, "extra_reviews");
  assert.equal(result.summary.fail, 0);
  assert.deepEqual(result.checked, []);
  const of = (id: string) => result.findings.filter((finding) => finding.sc.id === id);

  // 同じ名前で中身の違う iframe だけを出す。中身が同じものは出さない。
  assert.equal(of("4.1.2").length, 1);
  assert.equal(of("4.1.2")[0]?.details?.name, "寄稿者の一覧");
  // tabindex が負で、中に操作できる要素がある iframe。inert のものと、操作できる要素のないものは出さない。
  assert.deepEqual(
    of("2.1.1").map((finding) => finding.selector),
    ["#skipped"],
  );
  // どのセルにも結び付かない見出しセル。
  assert.deepEqual(
    of("1.3.1").map((finding) => finding.selector),
    ["#orphan"],
  );
  assert.deepEqual(of("2.1.4")[0]?.details?.keys, ["+"]);
  assert.equal(of("2.2.2").length, 0);
});

test("追加の要確認: 書き換わり続ける文字を出し、そのページではキーを試さない", async () => {
  const result = await checkExtraReviews({ url: `${origin}/ticker` });
  assert.deepEqual(
    result.findings.map((finding) => [finding.sc.id, finding.severity, finding.selector]),
    [["2.2.2", "review", "#value"]],
  );
  assert.match((result.notes ?? []).join("\n"), /記号のキーのショートカットは調べていません/);
  // 変わる部分のほかに内容がなければ、対象にしない。
  const alone = await checkExtraReviews({ url: `${origin}/ticker-alone` });
  assert.deepEqual(alone.findings, []);
});

test("判断材料: 同じ文言のリンクの行き先を、表示された内容で比べる", async () => {
  const result = await collectEvidence({ url: `${origin}/links`, criteria: ["2.4.4", "2.4.9"], screenshot: false });
  type Link = { name: string; context?: string | null; parentListItem?: string | null; destination?: { heading: string; mainContent: string; mainTextComparedWithOthers?: string } };
  const links = (id: string) => result.items.find((item) => item.id === id)?.evidence.links as Link[];
  const [chat, phone] = links("2.4.4");
  // 行き先を開いたことは、材料に書く。
  const evidence = result.items.find((item) => item.id === "2.4.4")?.evidence as { openedDestinations: string[]; note: string };
  assert.deepEqual(evidence.openedDestinations, [`${origin}/contact?by=chat`, `${origin}/contact?by=phone`]);
  assert.match(evidence.note, /ブラウザで開いて/);
  // HTML は同じでも、スクリプトが組み立てた内容は違う。
  assert.equal(chat?.destination?.heading, "チャットで問い合わせる");
  assert.equal(phone?.destination?.heading, "電話で問い合わせる");
  // 文字が違うことだけを伝える。目的が違うかどうかは、抜粋を読んで判断する。
  assert.equal(chat?.destination?.mainTextComparedWithOthers, "wording-differs");
  assert.match(chat?.destination?.mainContent ?? "", /チャットで問い合わせる/);
  assert.match(phone?.destination?.mainContent ?? "", /電話で問い合わせる/);
  assert.match(chat?.context ?? "", /チャットで問い合わせるか/);
  // 文言だけで決める達成基準には、文脈を渡さない。
  const alone = links("2.4.9");
  assert.equal(alone.every((link) => !("context" in link) && !("parentListItem" in link) && !("headingBefore" in link)), true);
  assert.equal(alone[0]?.destination?.mainTextComparedWithOthers, "wording-differs");
  assert.equal(links("2.4.4")[2]?.parentListItem, "利用規約");
  // 複数の列にまたがる見出しは、その下のどのセルのリンクにもかかる。
  // 上の行から rowspan で伸びた見出しは、その行のセルの行見出しになり、後ろのセルの列の位置もずらす。
  assert.deepEqual(
    (links("2.4.4") as unknown as { name: string; tableHeaders: string[] | null }[]).filter((link) => link.tableHeaders).map((link) => [link.name, link.tableHeaders]),
    [
      ["HTML", ["年次報告書"]],
      ["PDF", ["年次報告書"]],
      ["本文", ["報告書", "2025 年度"]],
      ["データ", ["資料", "2025 年度"]],
      ["概要", ["報告書", "2025 年度"]],
      ["図表", ["資料", "2025 年度"]],
    ],
  );
});

test("判断材料: ラベルの見えている部分と、見えていない周りの文章を分ける", async () => {
  const result = await collectEvidence({ url: `${origin}/labels`, criteria: ["2.4.6"], screenshot: false });
  const labels = result.items[0]?.evidence.labels as { name: string; label: string; visibleLabel?: string; nearbyText: string; nearbyHiddenText?: string }[];
  const shipping = labels.find((label) => label.name === "shipping-name");
  assert.equal(shipping?.nearbyText, "氏名");
  assert.equal(shipping?.nearbyHiddenText, "お届け先");
  assert.equal("visibleLabel" in (shipping ?? {}), false);
  const search = labels.find((label) => label.name === "q");
  assert.equal(search?.label, "実行 検索");
  assert.equal(search?.visibleLabel, "実行");
});

test("判断材料: ほかの要素から取った名前を、名前が付く側の言語に数える", async () => {
  const result = await collectEvidence({ url: `${origin}/names`, criteria: ["3.1.1", "3.1.2"], screenshot: false });
  const page = result.items.find((item) => item.id === "3.1.1")?.evidence as { namesInPageLanguage: string[]; note: string };
  // html 要素の言語で読まれるのは、lang の付いた部分の外にある画像の名前だけ。
  assert.deepEqual(page.namesInPageLanguage, ["Fireworks again"]);
  assert.match(page.note, /名前が付く側の要素の言語/);
  const parts = result.items.find((item) => item.id === "3.1.2")?.evidence.parts as { selector: string; names: string[] }[];
  assert.deepEqual(parts.find((part) => part.selector === "#part")?.names, ["Fireworks over Paris"]);
});

test("判断材料: 動画の前後の文章を集め、支援技術から隠された文章を分ける", async () => {
  setWebSettings({ ...original, experimental: ["media"] });
  try {
    const result = await collectEvidence({ url: `${origin}/video`, criteria: ["1.2.8"], screenshot: false });
    const item = result.items[0];
    assert.equal(item?.id, "1.2.8");
    const [video] = item?.evidence.media as { textBefore: string; textAfter: string; textHiddenFromAssistiveTech?: string }[];
    assert.equal(video?.textBefore, "動画の前に置いた説明です。");
    assert.equal(video?.textAfter, "動画のあとに置いた説明です。");
    assert.equal(video?.textHiddenFromAssistiveTech, "支援技術から隠した書き起こしです。");
  } finally {
    setWebSettings(original);
  }
  // 実験的な検査を有効にしていなければ、この達成基準の材料は返さない。
  const off = await collectEvidence({ url: `${origin}/video`, criteria: ["1.2.8"], screenshot: false });
  assert.deepEqual(off.items, []);
});
