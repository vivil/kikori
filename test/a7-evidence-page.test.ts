import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { holdNavigations, withPage } from "../packages/core/src/web/page.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const page = (body: string): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`;

/** パスごとの応答を返すサーバーを立てる。 */
async function serve(handler: (path: string) => string, run: (origin: string) => Promise<void>): Promise<void> {
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(handler(path));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test("R3-01: shadow root の中の aria-labelledby と aria-describedby を、要素と同じ木の中で解決する", async () => {
  const result = await collectEvidence({ url: fixture("a7-shadow-names.html"), criteria: ["1.1.1", "3.1.1", "3.3.1", "3.3.2"], screenshot: false });
  const images = result.items.find((item) => item.id === "1.1.1")?.evidence.images as { selector: string; name: string | null }[];
  const chart = images.find((image) => image.selector.endsWith("#chart"));
  assert.equal(chart?.name, "Sales grew 20% in 2025", JSON.stringify(images));
  // shadow root の中の要素は、文書の id を指せない。文書の id を名前にしない。
  const stray = images.find((image) => image.selector.endsWith("#stray"));
  assert.ok(stray && !stray.name, JSON.stringify(images));
  const fields = result.items.find((item) => item.id === "3.3.2")?.evidence.fields as { selector: string; name: string; nameSource: string }[];
  const mail = fields.find((field) => field.selector.endsWith("#mail"));
  assert.equal(mail?.name, "Email address", JSON.stringify(fields));
  assert.equal(mail?.nameSource, "aria-labelledby", JSON.stringify(fields));
  const messages = JSON.stringify(result.items.find((item) => item.id === "3.3.1")?.evidence);
  assert.ok(messages.includes("Enter an email address that contains @"), messages);
  // shadow root の中の名前は、ホストの祖先の lang (ja) で読まれる。ページの言語 (en) の名前に入れない。
  const names = result.items.find((item) => item.id === "3.1.1")?.evidence.namesInPageLanguage as string[];
  assert.ok(names.includes("Sales grew 20% in 2025"), JSON.stringify(names));
  assert.ok(!names.includes("新着のお知らせ"), JSON.stringify(names));
});

test("R3-02: body のない文書でも、collect_evidence が失敗せず、html の直下のリンクを材料に入れる", async () => {
  // 1.3.1 と 2.4.10 は、見出しの候補を集める別のモジュール (pseudoHeadings) を通るので、ここでは求めない。
  const criteria = ["1.1.1", "1.4.5", "2.4.2", "2.4.4", "2.4.6", "2.4.9", "3.1.1", "3.1.2", "3.1.3", "3.1.5", "3.3.2", "4.1.3"];
  const result = await collectEvidence({ url: fixture("a6-no-body.html"), criteria, screenshot: false });
  assert.deepEqual(result.items.map((item) => item.id).filter((id) => criteria.includes(id)).length > 0, true);
  const links = result.items.find((item) => item.id === "2.4.4")?.evidence.links as { name?: string; text?: string }[] | undefined;
  assert.ok(JSON.stringify(links ?? []).includes("こちら"), JSON.stringify(links));
});

/** 見張りを始めたあとで、ページが navigate の処理を登録する。variant ごとに、配っている途中の振る舞いを変える。 */
const listenerPage = (path: string): string =>
  page(`<h1>${path}</h1><p><a id="go" href="/next">Next</a></p><script>
    window.start = (variant) => {
      navigation.addEventListener("navigate", (event) => {
        if (variant === "add") navigation.addEventListener("navigate", () => {});
        if (variant === "onnavigate") navigation.onnavigate = () => {};
        if (variant === "stop") event.stopImmediatePropagation();
        if (variant === "stop-then-route") {
          event.stopImmediatePropagation();
          if (event.canIntercept && !event.hashChange) event.intercept({ handler: async () => { document.querySelector("h1").textContent = "routed"; } });
        }
      });
    };
  </script>`);

for (const variant of ["none", "add", "onnavigate", "stop"]) {
  for (const how of ["script", "link"]) {
    test(`R3-03: navigate を配る途中でページが処理を足しても、止めても、移動の原因を失わない (${variant}, ${how})`, async () => {
      await serve(listenerPage, async (origin) => {
        await withPage({ url: `${origin}/`, viewport: { width: 800, height: 600 }, check: "test" }, async (p) => {
          const hold = await holdNavigations(p);
          await p.evaluate((v) => (window as unknown as { start: (v: string) => void }).start(v), variant);
          if (how === "script") {
            await p.evaluate(() => document.querySelector("h1")!.addEventListener("click", () => (location.href = "/next")));
            await p.click("h1");
          } else {
            await p.click("#go");
          }
          await p.waitForTimeout(300);
          assert.equal(hold.attempts.length, 1, JSON.stringify(hold.attempts));
          assert.equal(hold.attempts[0]?.held, "page", JSON.stringify(hold.attempts));
          // リンクの既定の動作で始まる移動は、click を配り終えたあとに始まるので、もとから原因を結び付けない。
          if (how === "script") assert.equal(hold.attempts[0]?.trigger, "click", JSON.stringify(hold.attempts));
        });
      });
    });
  }
}

test("R3-03: 処理が止めたうえで intercept で引き受けた移動は、止めず、報告しない", async () => {
  await serve(listenerPage, async (origin) => {
    await withPage({ url: `${origin}/`, viewport: { width: 800, height: 600 }, check: "test" }, async (p) => {
      const hold = await holdNavigations(p);
      await p.evaluate(() => (window as unknown as { start: (v: string) => void }).start("stop-then-route"));
      await p.click("#go");
      await p.waitForTimeout(300);
      assert.equal(await p.evaluate(() => document.querySelector("h1")?.textContent), "routed");
      assert.deepEqual(hold.attempts, []);
    });
  });
});

test("R3-04、R3-05、R3-10: 一覧を shadow root を含む文書の順に並べ、リンクの文脈を見えている文字で切り、display: contents の見出しを飛ばさない", async () => {
  const result = await collectEvidence({ url: fixture("a7-evidence-order.html"), criteria: ["2.4.4", "2.4.6"], screenshot: false });
  const headings = result.items.find((item) => item.id === "2.4.6")?.evidence.headings as { level: number; text: string }[];
  assert.deepEqual(
    headings.map((heading) => `${heading.level}:${heading.text}`),
    ["1:Library", "2:Services", "3:Opening hours", "2:Events"],
  );
  const links = result.items.find((item) => item.id === "2.4.4")?.evidence.links as { selector?: string; context: string | null; headingBefore: string | null }[];
  const fees = links.find((link) => link.selector === "#fees");
  // 隠れた「Fees」と script の中の「Fees」は、innerText にない。数えると、後ろの別の「Fees」の周りを切り出していた。
  assert.match(fees?.context ?? "", /For copy prices see the Fees table/, JSON.stringify(fees));
  const rooms = links.find((link) => link.selector === "#rooms");
  // text-transform で大文字になった「rooms」も、innerText では「ROOMS」になる。
  assert.match(rooms?.context ?? "", /open the ROOMS page/, JSON.stringify(rooms));
  const events = links.find((link) => link.selector === "#events");
  assert.equal(events?.headingBefore, "Events", JSON.stringify(events));
});

test("R3-11、R3-13: 1.4.2 の操作部品を shadow root の中からも集め、語の一部の一致で先に並べない。2.3.1 と 1.4.2 の文言", async () => {
  const original = getWebSettings();
  setWebSettings({ ...original, experimental: ["media"] });
  try {
    const result = await collectEvidence({ url: fixture("a7-audio-controls.html"), criteria: ["1.4.2", "2.3.1"], screenshot: false });
    const item = result.items.find((each) => each.id === "1.4.2");
    const controls = item?.evidence.controlsNearTop as { selector: string; name: string }[];
    assert.equal(controls[0]?.name, "Pause", JSON.stringify(controls));
    assert.ok(controls[0]?.selector.endsWith("#pause"), JSON.stringify(controls));
    assert.equal(item?.evidence.controlsTotal, 18);
    assert.match(item?.unsureWhen ?? "", /または、controlsTruncated が true/);
    const flashes = result.items.find((each) => each.id === "2.3.1");
    assert.match(flashes?.failWhen ?? "", /ある 1 秒の間に 3 回を超えて明滅する/);
    assert.doesNotMatch(flashes?.failWhen ?? "", /どの 1 秒/);
  } finally {
    setWebSettings(original);
  }
});

test("R3-06、R3-07: 無音か分からない動画のコマを 1.2.1 でも撮り、コマの記録は、その達成基準の media にある動画だけに付ける", async () => {
  const original = getWebSettings();
  setWebSettings({ ...original, experimental: ["media"] });
  try {
    type Frames = { selector: string; frames: number }[] | undefined;
    const only = await collectEvidence({ url: fixture("a7-video-kinds.html"), criteria: ["1.2.1"] });
    const first = only.items.find((item) => item.id === "1.2.1");
    const media = (first?.evidence.media as { selector: string }[]).map((item) => item.selector);
    assert.ok(media.includes("#av"), JSON.stringify(media));
    assert.ok((first?.evidence.frames as Frames)?.some((record) => record.selector === "#av"), JSON.stringify(first?.evidence.frames));
    const both = await collectEvidence({ url: fixture("a7-video-kinds.html"), criteria: ["1.2.1", "1.2.2"] });
    const captions = both.items.find((item) => item.id === "1.2.2");
    // 映像だけの動画は 1.2.2 の対象ではない (omittedByKind)。そのコマの記録を 1.2.2 に付けない。
    assert.ok(!(captions?.evidence.frames as Frames)?.some((record) => record.selector === "#vo"), JSON.stringify(captions?.evidence.frames));
    assert.ok((captions?.evidence.frames as Frames)?.some((record) => record.selector === "#av"), JSON.stringify(captions?.evidence.frames));
  } finally {
    setWebSettings(original);
  }
});
