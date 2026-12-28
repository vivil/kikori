import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, afterEach, before, test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { collectEvidence, resolveJudgments } from "../packages/core/src/web/evidence.js";
import { type KnownEvidence, currentEvidence, forgetEvidence } from "../packages/core/src/web/evidenceIds.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import type { Judgment } from "../packages/core/src/summary.js";

// 判断を下したあとでページを直しても、直す前の判断で不適合にしない。変わっていないページの判断は、不適合のまま残す。

const pages = new Map<string, string>();
const video = readFileSync(new URL("../../test/fixtures/media/video-only.webm", import.meta.url));
const sound = readFileSync(new URL("../../test/fixtures/media/av.webm", import.meta.url));
const redirects = new Map<string, string>();
const requests: string[] = [];
const server = createServer((request, response) => {
  requests.push(request.url!);
  if (request.url === "/reset") return void request.socket.destroy();
  const target = redirects.get(request.url!);
  if (target) return void response.writeHead(302, { location: target }).end();
  if (request.url?.startsWith("/video.webm")) return void response.writeHead(200, { "content-type": "video/webm" }).end(request.url.endsWith("?sound") ? sound : video);
  const body = pages.get(request.url!);
  response.writeHead(body === undefined ? 404 : 200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  response.end(body ?? "");
});
let origin = "";
before(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());
afterEach(() => {
  forgetEvidence();
  pages.clear();
  redirects.clear();
  requests.length = 0;
});

const page = (body: string, title = "Desk lamps - Green Shop"): string => `<!doctype html><html lang="en"><head><title>${title}</title></head><body><main><h1>Desk lamps</h1>${body}</main></body></html>`;
const link = (text: string, context = "The lamp is in stock."): string => page(`<p>${context} <a id="more" href="/lamp">${text}</a></p>`);
const fail = (id: string, evidenceId: string): Judgment => ({ id, verdict: "fail", reason: "The material shows it.", evidenceIds: [evidenceId] });
const linkId = async (url: string): Promise<string> => {
  const { items } = await collectEvidence({ url, criteria: ["2.4.4"], screenshot: false });
  return (items[0]!.evidence.links as { evidenceId: string; selector: string }[]).find((each) => each.selector === "#more")!.evidenceId;
};
const unknown = async (urls: string[], judgments: Judgment[]): Promise<(string[] | undefined)[]> => (await resolveJudgments(urls, judgments))!.map((each) => each.unknownEvidenceIds);

test("古い判断: 1 件の材料を直したら要確認に下げ、変わっていなければ不適合のまま残す", async () => {
  const url = `${origin}/lamp-list`;
  pages.set("/lamp-list", link("Click here"));
  const id = await linkId(url);
  const status = async () => (await auditPage({ url, motion: false, judgments: [fail("2.4.4", id)] })).criteria.find((row) => row.id === "2.4.4")!;
  assert.equal((await status()).status, "fail");

  pages.set("/lamp-list", link("Desk lamp specifications"));
  const fixed = await status();
  assert.notEqual(fixed.status, "fail");
  assert.deepEqual(fixed.judgment?.unknownEvidenceIds, [id]);
});

test("古い判断: セレクターと文言が同じでも、判断に使うほかの値が変わったら、もとの判断は使わない", async () => {
  const url = `${origin}/context`;
  pages.set("/context", link("More", "It is in stock."));
  const judgment = fail("2.4.4", await linkId(url));
  assert.deepEqual(await unknown([url], [judgment]), [undefined]);
  pages.set("/context", link("More", "Read the specifications of the desk lamp."));
  assert.deepEqual(await unknown([url], [judgment]), [judgment.evidenceIds]);
});

test("古い判断: 材料の全体を指す ID も、中身が変わったら使わない。同じ判断をもう一度渡しても通らない", async () => {
  const url = `${origin}/title`;
  pages.set("/title", page("<p>Lamps for desks.</p>", "Untitled"));
  await collectEvidence({ url, criteria: ["2.4.2"], screenshot: false });
  const judgment = fail("2.4.2", "2.4.2:all");
  assert.deepEqual(await unknown([url], [judgment]), [undefined]);
  pages.set("/title", page("<p>Lamps for desks.</p>"));
  assert.deepEqual(await unknown([url], [judgment]), [["2.4.2:all"]]);
  assert.deepEqual(await unknown([url], [judgment]), [["2.4.2:all"]]);
  // 集め直した材料で下した判断は通る。
  await collectEvidence({ url, criteria: ["2.4.2"], screenshot: false });
  assert.deepEqual(await unknown([url], [judgment]), [undefined]);
});

test("古い判断: いくつもの達成基準の判断があっても、ページを開くのは 1 回だけにする", async () => {
  const url = `${origin}/once`;
  pages.set("/once", page('<img src="data:," alt="lamp.png"><p>Lamps for desks.</p>'));
  const criteria = ["1.1.1", "2.4.6", "1.4.5"];
  await collectEvidence({ url, criteria, screenshot: false });
  requests.length = 0;
  assert.deepEqual(await unknown([url], criteria.map((id) => fail(id, `${id}:all`))), [undefined, undefined, undefined]);
  assert.equal(requests.filter((path) => path === "/once").length, 1);
});

test("古い判断: ページを集め直せなければ、不適合を確かめられないものとする", async () => {
  const url = `${origin}/gone`;
  pages.set("/gone", link("Click here"));
  const judgment = fail("2.4.4", await linkId(url));
  assert.deepEqual(await unknown([url], [judgment]), [undefined]);
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
  try {
    assert.deepEqual(await unknown([url], [judgment]), [judgment.evidenceIds]);
  } finally {
    await new Promise<void>((resolve) => server.listen(Number(new URL(origin).port), "127.0.0.1", resolve));
  }
});

test("古い判断: サイト全体への判断は、同じ箇所が残るページがあれば有効。どのページも直したら残らない", async () => {
  const [a, b] = [`${origin}/a`, `${origin}/b`];
  pages.set("/a", link("Click here"));
  pages.set("/b", link("Click here"));
  const id = await linkId(a);
  assert.equal(await linkId(b), id);
  pages.set("/a", link("Desk lamp specifications"));
  const [item, whole] = (await resolveJudgments([a, b], [fail("2.4.4", id), fail("2.4.4", "2.4.4:all")]))!;
  assert.equal(item!.unknownEvidenceIds, undefined);
  assert.equal(item!.evidence?.[0]?.url, b);
  // 材料の全体への判断は、2 ページを比べたものかもしれないので、片方が変わったら使わない。
  assert.deepEqual(whole!.unknownEvidenceIds, ["2.4.4:all"]);
  // どちらのページも直したら、残らない。
  pages.set("/b", link("Desk lamp specifications"));
  assert.deepEqual(await unknown([a, b], [fail("2.4.4", id), fail("2.4.4", "2.4.4:all")]), [[id], ["2.4.4:all"]]);
});

test("古い判断: 同じ ID でも中身がページごとに違えば、1 ページでも変わったら使わない。変わっていなければ残す", async () => {
  const [a, b] = [`${origin}/a`, `${origin}/b`];
  pages.set("/a", link("More", "It is in stock."));
  pages.set("/b", link("More", "Read the specifications of the desk lamp."));
  const id = await linkId(a);
  assert.equal(await linkId(b), id);
  const judgments = [fail("2.4.4", id), fail("2.4.4", "2.4.4:all")];
  assert.deepEqual(await unknown([a, b], judgments), [undefined, undefined]);
  // 判断のもとになったのは /a。直すと、もともと良い /b だけが残る。
  pages.set("/a", link("More", "Read the specifications of the desk lamp."));
  for (const urls of [[a, b], [b, a]]) assert.deepEqual(await unknown(urls, judgments), [[id], ["2.4.4:all"]]);
});

test("古い判断: 転送される URL で集めた材料は、着いた先の URL の監査でも比べる。逆も同じ", async () => {
  const [from, to] = [`${origin}/from`, `${origin}/to`];
  redirects.set("/from", "/to");
  const judgment = fail("2.4.2", "2.4.2:all");
  for (const [collected, audited] of [[from, to], [to, from]] as const) {
    forgetEvidence();
    pages.set("/to", page("<p>Lamps for desks.</p>", "Untitled"));
    await collectEvidence({ url: collected, criteria: ["2.4.2"], screenshot: false });
    // 先に監査すると、そのときの材料が覚えられて、転送を扱えなくても気づけない。直したあとの監査を先に試す。
    pages.set("/to", page("<p>Lamps for desks.</p>"));
    // 同じ古い判断をもう一度渡しても通らない。
    for (let n = 0; n < 2; n++) assert.deepEqual(await unknown([audited], [judgment]), [["2.4.2:all"]], `${collected} ${audited} ${n}`);
    await collectEvidence({ url: collected, criteria: ["2.4.2"], screenshot: false });
    assert.deepEqual(await unknown([audited], [judgment]), [undefined], `${collected} ${audited}`);
  }
});

test("古い判断: タイトルの重なる 2 ページの片方を直したら、重なっているという判断は使わない。直していなければ残す", async () => {
  const urls = [`${origin}/a`, `${origin}/b`];
  for (const path of ["/a", "/b"]) pages.set(path, page("<p>Lamps for desks.</p>", "Green Shop"));
  for (const url of urls) await collectEvidence({ url, criteria: ["2.4.2"], screenshot: false });
  assert.deepEqual(await unknown(urls, [fail("2.4.2", "2.4.2:all")]), [undefined]);
  pages.set("/a", page("<p>Lamps for desks.</p>", "Contact - Green Shop"));
  assert.deepEqual(await unknown(urls, [fail("2.4.2", "2.4.2:all")]), [["2.4.2:all"]]);
});

test("古い判断: 直接集めた材料は、ほかの URL からの転送で着いたときの材料で上書きしない", async () => {
  const [login, account] = [`${origin}/login`, `${origin}/account`];
  redirects.set("/account", "/login");
  const collect = (url: string) => collectEvidence({ url, criteria: ["2.4.2"], screenshot: false });
  const judgment = fail("2.4.2", "2.4.2:all");
  pages.set("/login", page("<p>Sign in.</p>", "Untitled"));
  await collect(login);
  pages.set("/login", page("<p>Sign in.</p>", "Sign in - Green Shop"));
  await collect(account);
  assert.deepEqual(await unknown([login], [judgment]), [["2.4.2:all"]]);
  // 転送元だけで集め直したときは、最後に集めた材料への判断として通す。
  forgetEvidence();
  await collect(account);
  pages.set("/login", page("<p>Sign in.</p>", "Untitled 2"));
  await collect(account);
  assert.deepEqual(await unknown([login], [judgment]), [undefined]);
});

test("古い判断: 材料を覚えていないとき、全体を指す ID は、開けないページを飛ばして後ろのページで通さない", async () => {
  const [gone, good] = [`${origin}/reset`, `${origin}/good`];
  pages.set("/good", page("<p>Lamps for desks.</p>"));
  const judgment = fail("2.4.2", "2.4.2:all");
  assert.deepEqual(await unknown([gone, good], [judgment]), [["2.4.2:all"]]);
  // どちらも開ければ、ID があることだけを確かめて通す。最初のページで見つかれば、後ろのページは開かない。
  forgetEvidence();
  pages.set("/first", page("<p>Chairs for desks.</p>"));
  requests.length = 0;
  assert.deepEqual(await unknown([`${origin}/first`, good], [judgment]), [undefined]);
  assert.equal(requests.includes("/good"), false);
});

test("古い判断: 転送元を並べて監査しても、着いた先の材料が変わっていれば使わない", async () => {
  redirects.set("/from1", "/to1").set("/from2", "/to2");
  for (const path of ["/to1", "/to2"]) {
    pages.set(path, page(`<p>${path}</p>`, "Untitled"));
    await collectEvidence({ url: `${origin}${path}`, criteria: ["2.4.2"], screenshot: false });
  }
  pages.set("/to2", page("<p>/to2</p>"));
  assert.deepEqual(await unknown([`${origin}/from2`, `${origin}/from1`], [fail("2.4.2", "2.4.2:all")]), [["2.4.2:all"]]);
});

test("古い判断: 着いた先で別の達成基準だけを直接集めても、転送で集めた材料を忘れない。スクリプトで画面が変わる SPA でも同じ", async () => {
  redirects.set("/account", "/login");
  for (const [from, to] of [["/account", "/login"], ["/spa", "/spa#/login"]] as const) {
    forgetEvidence();
    const file = to.split("#")[0]!;
    const app = (title: string) => page('<p>Sign in.</p><script>if (location.pathname === "/spa" && !location.hash) location.replace("/spa#/login");</script>', title);
    pages.set(file, app("Untitled"));
    await collectEvidence({ url: origin + from, criteria: ["2.4.2"], screenshot: false });
    pages.set(file, app("Sign in - Green Shop"));
    await collectEvidence({ url: origin + to, criteria: ["1.1.1"], screenshot: false });
    assert.deepEqual(await unknown([origin + to], [fail("2.4.2", "2.4.2:all")]), [["2.4.2:all"]], to);
    // 着いた先で直接集めても、転送元の URL の材料は直す前のまま覚えている。
    await collectEvidence({ url: origin + to, criteria: ["2.4.2"], screenshot: false });
    for (const urls of [[origin + from], [origin + from, origin + to], [origin + to, origin + from]]) assert.deepEqual(await unknown(urls, [fail("2.4.2", "2.4.2:all")]), [["2.4.2:all"]], String(urls));
  }
});

test("古い判断: 不適合でない判断では、材料を覚えていればページを開かない", async () => {
  const url = `${origin}/pass`;
  pages.set("/pass", link("Desk lamp specifications"));
  const id = await linkId(url);
  requests.length = 0;
  const [passed] = (await resolveJudgments([url], [{ ...fail("2.4.4", id), verdict: "pass" }]))!;
  assert.equal(passed!.evidence?.[0]?.evidenceId, id);
  assert.equal(requests.length, 0);
  // 不適合の判断なら、いまのページを開いて確かめる。
  assert.deepEqual(await unknown([url], [fail("2.4.4", id)]), [undefined]);
  assert.ok(requests.includes("/pass"));
  // 同じ達成基準の合格と不適合を、複数のページの監査に一緒に渡しても、それぞれで決める。
  const other = `${origin}/other`;
  pages.set("/other", page("<p>Lamps for desks.</p>"));
  await collectEvidence({ url: other, criteria: ["2.4.4"], screenshot: false });
  pages.set("/pass", link("Lamp specifications"));
  requests.length = 0;
  const [good, bad] = (await resolveJudgments([other, url], [{ ...fail("2.4.4", id), verdict: "pass" }, fail("2.4.4", id)]))!;
  assert.equal(good!.evidence?.[0]?.url, url);
  assert.equal(good!.unknownEvidenceIds, undefined);
  assert.deepEqual(bad!.unknownEvidenceIds, [id]);
  assert.equal(requests.includes("/other"), false);
});

test("古い判断: 表示の大きさだけが変わる画像と動画では、もとの判断を残す。ほかの値が変わったら使わない", async () => {
  const settings = getWebSettings();
  setWebSettings({ ...settings, experimental: ["media"] });
  const gif = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAAAAAAALAAAAAABAAEAAAIBRAA7";
  const rows: [string, string, (width: number) => string, string][] = [
    ["1.1.1", "images", (width) => `<img id="lamp" src="${gif}" alt="lamp.png" width="${width}" height="50">`, `<img id="lamp" src="${gif}" alt="lamp.png" role="presentation" width="50" height="50">`],
    ["1.2.1", "media", (width) => `<video id="lamp" width="${width}" height="50" controls></video>`, '<video id="lamp" width="50" height="50" controls loop></video>'],
    ["1.4.2", "autoplayingMedia", (width) => `<video id="lamp" src="/video.webm?sound" width="${width}" height="50" autoplay controls></video>`, '<video id="lamp" src="/video.webm?sound" width="50" height="50" autoplay controls loop></video>'],
  ];
  try {
    for (const [criterion, list, html, other] of rows) {
      const url = `${origin}/size-${list}`;
      pages.set(`/size-${list}`, page(html(50)));
      const { items } = await collectEvidence({ url, criteria: [criterion], screenshot: false });
      const [entry] = items[0]!.evidence[list] as { evidenceId: string; size: string }[];
      assert.equal(entry!.size, "50x50");
      const judgments = [fail(criterion, entry!.evidenceId), fail(criterion, `${criterion}:all`)];
      pages.set(`/size-${list}`, page(html(57)));
      assert.deepEqual(await unknown([url], judgments), [undefined, undefined], list);
      pages.set(`/size-${list}`, page(other));
      assert.deepEqual(await unknown([url], judgments), [[entry!.evidenceId], [`${criterion}:all`]], list);
    }
  } finally {
    setWebSettings(settings);
  }
});

test("古い判断: すべての達成基準の材料を集めたあと、一部だけを集め直しても、変わったとみなさない", async () => {
  const url = `${origin}/all`;
  pages.set("/all", page('<h2>Lamps</h2><img src="data:," alt="lamp.png"><p>In stock. <a href="/lamp">Click here</a></p><form><label for="q">Field</label><input id="q" required><button>Send</button></form>'));
  const { items } = await collectEvidence({ url, screenshot: false });
  assert.ok(items.length > 10, String(items.length));
  const judgments = ["1.1.1", "2.4.2", "2.4.4", "2.4.6", "3.3.2"].map((id) => fail(id, `${id}:all`));
  for (const judgment of judgments) assert.deepEqual(await unknown([url], [judgment]), [undefined], judgment.id);
});

test("古い判断: 動画のコマは撮り直さず、ほかの材料が同じときだけ残す", () => {
  const known = (id: string, list: string | null, digest: string): [string, KnownEvidence] => [id, { ref: { evidenceId: id, criterion: "1.2.2", list }, digest }];
  const before = new Map([known("1.2.2:all", null, "same"), known("1.2.2:frame", "frames", "x")]);
  assert.equal(currentEvidence("1.2.2:frame", "1.2.2", before, new Map([known("1.2.2:all", null, "same")]))?.list, "frames");
  assert.equal(currentEvidence("1.2.2:frame", "1.2.2", before, new Map([known("1.2.2:all", null, "other")])), null);
  assert.equal(currentEvidence("1.2.2:frame", "1.2.2", before, new Map()), null);
});

test("古い判断: 実際の動画のコマを根拠にした判断は、ページが同じなら残し、動画の説明を足したら使わない", async () => {
  const settings = getWebSettings();
  setWebSettings({ ...settings, experimental: ["media"] });
  try {
    const url = `${origin}/video`;
    const clip = (after = "") => page(`<video id="clip" controls src="/video.webm"></video>${after}`);
    pages.set("/video", clip());
    const { items } = await collectEvidence({ url, criteria: ["1.2.1"] });
    const [frame] = items[0]!.evidence.frames as { evidenceId: string; frames: number }[];
    assert.ok(frame!.frames > 0);
    const judgment = fail("1.2.1", frame!.evidenceId);
    assert.deepEqual(await unknown([url], [judgment]), [undefined]);
    pages.set("/video", clip('<p><a href="/transcript">Transcript of the video</a></p>'));
    assert.deepEqual(await unknown([url], [judgment]), [judgment.evidenceIds]);
  } finally {
    setWebSettings(settings);
  }
});
