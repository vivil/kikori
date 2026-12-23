import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, before, test } from "node:test";
import { criterion } from "../packages/core/src/criteria.js";
import { lang, setLang } from "../packages/core/src/i18n.js";
import { summarizeCriteria } from "../packages/core/src/summary.js";
import type { CheckResult } from "../packages/core/src/types.js";
import { checkAxe } from "../packages/core/src/web/checks/axe.js";
import { checkExtraReviews } from "../packages/core/src/web/checks/extraReviews.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { checkLinkPurpose } from "../packages/core/src/web/checks/links.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { checkJaReading } from "../packages/core/src/web/checks/reading.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { takeSnapshot } from "../packages/core/src/web/checks/site.js";
import { checkStates } from "../packages/core/src/web/checks/states.js";
import { criteriaByUrl, mergeTargets, resolveDuplicates, type UrlResult } from "../packages/core/src/web/checks/urls.js";
import { checkTextSpacing } from "../packages/core/src/web/checks/textSpacing.js";
import { checkTimeLimits } from "../packages/core/src/web/checks/timing.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { judgeStates, type StateReport, type StatesReport } from "../packages/core/src/web/states.js";
import { sharedTitles } from "../packages/core/src/web/titles.js";
import { failure } from "../packages/core/src/findings.js";

// 監査の Low のうち、判定のずれ (要確認の質、ことば、数え方) の回帰テスト。

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

const original = getWebSettings();
before(() => setWebSettings({ ...original, experimental: ["states", "extra-reviews", "ja-reading", "time-limits"] }));
after(() => setWebSettings(original));

/** 英語の文面で確かめるあいだだけ、言語を切り替える。 */
async function inEnglish<T>(run: () => Promise<T>): Promise<T> {
  const was = lang();
  setLang("en");
  try {
    return await run();
  } finally {
    setLang(was);
  }
}

const evidenceOf = async (name: string, id: string): Promise<Record<string, unknown>> => {
  const result = await collectEvidence({ url: fixture(name), criteria: [id], screenshot: false });
  const item = result.items.find((each) => each.id === id);
  assert.ok(item, `${id} の材料がない`);
  return item.evidence as Record<string, unknown>;
};

test("L-3.2.2: フォーカスだけでページが移った欄は値を変えていないので、3.2.2 を確かめたことにしない", async () => {
  const result = await checkInteraction({ url: fixture("a8-l2-focus-moves.html") });
  assert.ok(result.findings.some((f) => f.sc.id === "3.2.1" && f.severity === "fail" && f.selector === "#q"), JSON.stringify(result.findings.map((f) => [f.sc.id, f.selector])));
  assert.ok(!result.checked.includes("3.2.2"), JSON.stringify(result.checked));
  assert.ok(result.notes?.some((note) => note.includes("3.2.2") && note.includes("フォーカス")), JSON.stringify(result.notes));
});

test("L-2.5.7: document の dragstart は、セレクタ「document」の要確認にしない", async () => {
  const result = await checkInteraction({ url: fixture("a8-l2-doc-dragstart.html") });
  const dragging = result.findings.filter((f) => f.sc.id === "2.5.7");
  assert.ok(!dragging.some((f) => f.selector === "document" || f.selector === "window"), JSON.stringify(dragging.map((f) => f.selector)));
  const whole = dragging.find((f) => f.selector === "html");
  assert.ok(whole, JSON.stringify(dragging));
  assert.equal(whole.details?.wholeDocument, true);
  assert.match(whole.message, /文書全体/);
});

test("L-1.4.11: 英語の文に二重の空白を入れない", async () => {
  const result = await inEnglish(() => checkInteraction({ url: fixture("a8-l2-boundary.html") }));
  const boundary = result.findings.find((f) => f.sc.id === "1.4.11" && f.selector === "#city");
  assert.ok(boundary, JSON.stringify(result.findings.map((f) => [f.sc.id, f.selector])));
  assert.ok(((boundary.details?.doubts as string[] | undefined)?.length ?? 0) >= 2, JSON.stringify(boundary.details));
  assert.ok(!boundary.message.includes("  "), boundary.message);
});

test("L-1.4.8: 色の選択と 200% の拡大と段落の間隔は調べていないと、達成基準の補足に残す", async () => {
  const result = await checkPresentation({ url: fixture("a8-l2-korean.html"), motion: false });
  const gap = result.unexamined?.find((each) => each.id === "1.4.8");
  assert.ok(gap, JSON.stringify(result.unexamined));
  assert.match(gap.what, /前景と背景の色/);
});

test("L-1.4.8: 韓国語の文章は、CJK として 1 行 40 文字を目安にする", async () => {
  const result = await checkPresentation({ url: fixture("a8-l2-korean.html"), motion: false });
  const long = result.findings.find((f) => f.sc.id === "1.4.8" && f.selector === "#ko" && f.details?.charLimit !== undefined);
  assert.ok(long, JSON.stringify(result.findings.map((f) => [f.sc.id, f.selector, f.details])));
  assert.equal(long.details?.charLimit, 40);
  // 幅 1100px、16px のハングルは、1 行におよそ 69 字が入る。欧文の幅 (0.5em) で見積もると、その倍になる。
  assert.ok((long.details?.charsPerLine as number) < 80, JSON.stringify(long.details));
});

test("L-1.3.5: 隠れた欄と、語の一部に当たっただけの欄は、autocomplete の要確認にしない", async () => {
  const result = await checkPresentation({ url: fixture("a8-l2-autocomplete.html"), motion: false });
  const flagged = result.findings.filter((f) => f.sc.id === "1.3.5").map((f) => f.selector).sort();
  assert.deepEqual(flagged, ["#creditcard", "#firstname", "#fname", "#phonenumber", "#streetaddress", "#userEmail", "#useremail", "#zipcode"]);
});

test("L-3.2.6 と article の header: ヘルプはフォルダー名で決めず、区分の中の header はバナーに数えない", async () => {
  const snapshot = await takeSnapshot({ url: fixture("a8-l2-site-links.html") });
  const help = snapshot.helpLinks.map((href) => new URL(href).pathname).sort();
  assert.deepEqual(help, ["/help/index.html", "/support"]);
  const repeated = snapshot.repeatedLinks.map((link) => new URL(link.href).pathname);
  assert.ok(!repeated.some((path) => path.startsWith("/news/") || path.startsWith("/promo/")), JSON.stringify(snapshot.repeatedLinks));
  assert.ok(repeated.includes("/about"), JSON.stringify(snapshot.repeatedLinks));
});

test("L-content-visibility: content-visibility: auto の箱が切り取るターゲットは、見えている部分で測る", async () => {
  const result = await checkPresentation({ url: fixture("a8-l2-content-visibility.html"), motion: false });
  const cut = result.findings.find((f) => f.sc.id === "2.5.5" && f.selector === "#cut");
  assert.ok(cut, JSON.stringify(result.findings.map((f) => [f.sc.id, f.selector, f.details])));
  assert.equal(cut.severity, "review");
  assert.equal(cut.details?.doubt, "clipped");
});

test("L-2.2.2 と記号のキー: 5 秒後の 1 回の書き換えを「書き換わり続けている」と書かず、試さなかったキーを数えない", async () => {
  const result = await checkExtraReviews({ url: fixture("a8-l2-one-change.html") });
  const late = result.findings.find((f) => f.sc.id === "2.2.2" && f.selector === "#late");
  assert.ok(late, JSON.stringify(result.findings));
  assert.doesNotMatch(late.message, /書き換わり続けて/);
  assert.match(late.message, /1 回/);
  assert.equal((result.data as { symbolKeysTried: number }).symbolKeysTried, 0);
  assert.ok(!result.notes?.some((note) => note.includes("書き換わり続けて")), JSON.stringify(result.notes));
});

test("L-axe の数え方: shadow root の中の開閉の部品も、states と同じく数える", async () => {
  // 補足は、states を有効にしていないときだけ付く。
  const settings = getWebSettings();
  setWebSettings({ ...settings, experimental: [] });
  const result = await checkAxe({ url: fixture("a8-l2-shadow-opener.html") }).finally(() => setWebSettings(settings));
  assert.ok(result.unexamined?.some((gap) => gap.id === "4.1.2" && gap.feature === "states"), JSON.stringify(result.unexamined));
  // 閉じる指定の commandfor は、states が押さないので数えない。
  // shadow root の中の「More」だけを数える (閉じる部品は 3 個あり、数えれば 1 個にはならない)。「11 個」には当てない。
  assert.ok(result.notes?.some((note) => /部品が 1 個あります/.test(note)), JSON.stringify(result.notes));
});

test("L-link_purpose: 500 件で打ち切ったら、2.4.4 と 2.4.9 を確かめたことにしない", async () => {
  const result = await checkLinkPurpose({ url: fixture("a8-l2-many-links.html") });
  assert.ok(!result.checked.includes("2.4.4") && !result.checked.includes("2.4.9"), JSON.stringify(result.checked));
  assert.ok(result.notes?.some((note) => note.includes("2.4.4")), JSON.stringify(result.notes));
});

test("L-RTL: 右から左に書くページで右へはみ出した部分は、スクロールさせるとは言わず、見えない部分として要確認にする", async () => {
  const right = await checkReflow({ url: fixture("a8-l2-rtl-right.html") });
  const off = right.findings.filter((f) => f.sc.id === "1.4.10");
  assert.deepEqual(off.map((f) => [f.selector, f.severity]), [["#off", "review"]]);
  assert.match(off[0]!.message, /画面の外に出た部分が見えません/);
  const left = await checkReflow({ url: fixture("a8-l2-rtl-left.html") });
  assert.ok(left.findings.some((f) => f.sc.id === "1.4.10" && f.selector.includes("#wide")), JSON.stringify(left.findings.map((f) => [f.selector, f.details])));
  const ltr = await checkReflow({ url: fixture("a8-l2-ltr-right.html") });
  assert.ok(ltr.findings.some((f) => f.sc.id === "1.4.10" && f.selector.includes("#wide")), JSON.stringify(ltr.findings.map((f) => [f.selector, f.details])));
});

test("L-見出しの水準と 2.4.6 のラベル: 正しくない aria-level は数字に直し、欄の aria-label を nameFromAria で返す", async () => {
  const evidence = await evidenceOf("a8-l2-headings.html", "2.4.6");
  const headings = evidence.headings as { level: string; selector: string }[];
  const level = (selector: string): string | undefined => headings.find((h) => h.selector === selector)?.level;
  assert.deepEqual([level("#bad-level"), level("#no-level"), level("#four"), level("#h3-bad"), level("#h2-five")], ["2", "2", "4", "3", "5"]);
  const labels = evidence.labels as { selector: string; label: string; nameFromAria?: string }[];
  const field = labels.find((each) => each.selector === "#f");
  // label は見えるラベルのまま。支援技術に伝わる aria-label の名前は、見出しと同じく nameFromAria に入れる。
  assert.equal(field?.label, "Visible label");
  assert.equal(field?.nameFromAria, "Accessible name");
});

test("L-collect_evidence: 同じ達成基準を 2 回頼んでも、項目は 1 つ", async () => {
  const result = await collectEvidence({ url: fixture("a8-l2-headings.html"), criteria: ["2.4.2", "2.4.2"], screenshot: false });
  assert.equal(result.items.filter((item) => item.id === "2.4.2").length, 1);
});

test("L-sharedTitles: 空白の違いだけの題名は、同じ題名にまとめる", () => {
  const groups = sharedTitles([
    { url: "https://e.test/a", title: "Foo\u00a0Bar" },
    { url: "https://e.test/b", title: "Foo  Bar " },
  ]);
  assert.deepEqual(groups, [{ title: "Foo Bar", urls: ["https://e.test/a", "https://e.test/b"] }]);
});

test("L-states: type が不正な送信ボタンは押さず、javascript: のリンクは押し、「Close menu」は開閉の宣言がない候補にしない", async () => {
  const result = await checkStates({ url: fixture("a8-l2-states.html") });
  const data = result.data as { states: { selector: string; outcome: string }[]; skipped: Record<string, number>; undeclared: { selector: string; name: string }[] };
  assert.equal(data.skipped.submit, 1, JSON.stringify(data.skipped));
  assert.ok(data.states.some((state) => state.selector.startsWith("a") || state.selector.includes(" > a")), JSON.stringify(data.states));
  assert.equal(data.skipped.link ?? 0, 0, JSON.stringify(data.skipped));
  // 「Open/close menu」は開くことも名前にあるので、開閉の宣言がない候補のまま。
  assert.deepEqual(data.undeclared.map((each) => each.name).sort(), ["Menu", "Open/close menu"]);
});

const stateOf = (overrides: Partial<StateReport>): StateReport => ({ selector: "#b", name: "部品", kind: "disclosure", outcome: "opened", stateChanged: true, revealed: [{ selector: "#p", role: "div", text: "" }], requests: [], findings: [], ...overrides });

test("L-judgeStates: 20 秒の上限を「1 分」と書かない", () => {
  const report: StatesReport = { states: [], skipped: { "risky-name": 0, toggle: 0, link: 0, submit: 0, "not-a-button": 0, disabled: 0, hidden: 0, "same-group": 0, "over-limit": 0 }, undeclared: [], frozen: false, keyboard: true, outOfTime: { widgets: [{ selector: "#x", name: "X", kind: "disclosure" }], deadlineMs: 20_000 } } as unknown as StatesReport;
  const { notes } = judgeStates(report);
  assert.ok(notes.some((note) => note.includes("20 秒")), JSON.stringify(notes));
  assert.ok(!notes.some((note) => note.includes("1 分")), JSON.stringify(notes));
});

test("L-judgeStates: aria-expanded のない aria-haspopup の部品が内容を出したら、状態が伝わるかを要確認にする", () => {
  const report = { states: [stateOf({ kind: "popup", stateChanged: null })], skipped: {}, undeclared: [], frozen: false, keyboard: true } as unknown as StatesReport;
  const { findings } = judgeStates(report);
  const found = findings.find((f) => f.sc.id === "4.1.2" && f.selector === "#b");
  assert.ok(found, JSON.stringify(findings));
  assert.match(found.message, /aria-expanded/);
});

test("L-judgeStates: 押しても何も出なかった宣言のないボタンに「開いているか」を尋ねない", () => {
  const report = {
    states: [stateOf({ selector: "#menu", name: "Menu", kind: "undeclared", outcome: "no-change", stateChanged: null, revealed: [] })],
    skipped: {},
    undeclared: [{ selector: "#menu", name: "Menu", pressed: true }],
    frozen: false,
    keyboard: true,
  } as unknown as StatesReport;
  const { findings } = judgeStates(report);
  const found = findings.find((f) => f.selector === "#menu");
  assert.ok(found, JSON.stringify(findings));
  assert.match(found.message, /押しても/);
});

test("L-states: 押したあとの要求の一覧に、kikori が止めた要求を入れず、サーバーに着いた要求は残す", async () => {
  const page = `<!doctype html><html lang="en"><head><title>t</title></head><body><main><h1>x</h1>
    <button id="b" type="button" aria-expanded="false" aria-controls="p">More</button><div id="p" hidden>Panel</div></main>
    <script>document.getElementById("b").addEventListener("click", () => {
      fetch("/read").catch(() => {});
      fetch("/gone").catch(() => {});
      fetch("http://blocked.kikori.invalid/beacon").catch(() => {});
      document.getElementById("p").hidden = false;
      document.getElementById("b").setAttribute("aria-expanded", "true");
    });</script></body></html>`;
  const server: Server = createServer((request, response) => {
    if (request.url === "/gone") {
      request.socket.destroy();
      return;
    }
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(request.url === "/" ? page : "ok");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const result = await checkStates({ url: `http://127.0.0.1:${port}/` });
    const requests = (result.data as { states: { requests: string[] }[] }).states[0]?.requests ?? [];
    // 許していないホストへの要求は、kikori が止めたので外に出ていない。応答のなかった /gone は、サーバーに着いている。
    assert.deepEqual([...requests].sort(), [`http://127.0.0.1:${port}/gone`, `http://127.0.0.1:${port}/read`]);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("L-1.3.2: カタカナの間の改行は、別々の語でありうると伝える", async () => {
  const result = await checkJaReading({ url: fixture("a8-l2-katakana.html") });
  const address = result.findings.find((f) => f.selector === "#address");
  assert.ok(address, JSON.stringify(result.findings));
  assert.equal(address.severity, "review");
  assert.match(address.message, /別々の語/);
  const spaced = result.findings.find((f) => f.selector === "#spaced");
  assert.ok(spaced, JSON.stringify(result.findings));
  assert.doesNotMatch(spaced.message, /別々の語/);
});

test("L-1.3.6: リガチャのアイコンを集め、ランドマークは最初の正しい役割で決め、role の区分の中の header はバナーにしない", async () => {
  const evidence = await evidenceOf("a8-l2-purpose.html", "1.3.6");
  const icons = evidence.icons as { selector: string; name: string | null }[];
  const ligature = icons.find((icon) => icon.selector === "#lig");
  assert.ok(ligature, JSON.stringify(icons));
  assert.equal(ligature.name, "home");
  const landmarks = evidence.landmarks as { role: string; selector: string }[];
  assert.ok(landmarks.some((each) => each.role === "main" && each.selector === "#fallback-main"), JSON.stringify(landmarks));
  assert.ok(!landmarks.some((each) => each.selector === "#article-header"), JSON.stringify(landmarks));
});

test("L-1.3.3: namedTargets の名前は accname の順に決める", async () => {
  const evidence = await evidenceOf("a8-l2-purpose.html", "1.3.3");
  const names = (evidence.namedTargets as { name: string }[]).map((each) => each.name);
  assert.ok(names.includes("Send"), JSON.stringify(names));
  assert.ok(names.includes("Real name"), JSON.stringify(names));
  assert.ok(!names.includes("Tooltip"), JSON.stringify(names));
  // SVG のリンクは innerText を持たない。例外で材料を失わず、中の文字を名前にする。
  assert.ok(names.includes("Map"), JSON.stringify(names));
});

test("L-check_time_limits: 実時間で動いた短い meta refresh は、宣言した秒数で記録する", async () => {
  const result = await checkTimeLimits({ url: fixture("a8-l2-meta-refresh.html") });
  const events = (result.data as { events: { kind: string; detail: string; withinSeconds: number }[] }).events;
  const moved = events.find((event) => event.kind === "navigation" && event.detail.includes("a8-l2-landing.html"));
  assert.ok(moved, JSON.stringify(events));
  assert.equal(moved.withinSeconds, 2);
});

test("L-judged_pass: 判断の pass が自動の要確認を上書きしたときは、その旨を補足に書く", () => {
  const result: CheckResult = {
    check: "presentation",
    url: "https://e.test/",
    viewport: { width: 1280, height: 720 },
    summary: { fail: 0, review: 1 },
    findings: [{ sc: criterion("1.3.3"), severity: "review", selector: "p", message: "m" }],
    checked: [],
  };
  const summary = summarizeCriteria([result], "AA", [{ id: "1.3.3", verdict: "pass", reason: "ok" }]);
  const row = summary.criteria.find((each) => each.id === "1.3.3");
  assert.equal(row?.status, "judged_pass");
  assert.match(row?.note ?? "", /要確認 1 件/);
});

test("L-audit_urls: http と https の違いだけの URL は、1 つにまとめる", () => {
  const merged = mergeTargets([
    { url: "http://e.test/a", key: "http://e.test/a" },
    { url: "https://e.test/a", key: "https://e.test/a" },
    { url: "https://e.test/b", key: "https://e.test/b" },
  ]);
  assert.deepEqual(merged.map((each) => each.url), ["http://e.test/a", "https://e.test/b"]);
});

test("L-audit_urls: duplicate_of の指す先を検査していないときは、reason と補足に書く", () => {
  const pages: UrlResult[] = [
    { requestedUrl: "https://e.test/a", outcome: "duplicate_of", finalUrl: "https://e.test/b", duplicateOf: "https://e.test/b" },
    { requestedUrl: "https://e.test/b", outcome: "could_not_open", reason: "x" },
    { requestedUrl: "https://e.test/c", outcome: "duplicate_of", finalUrl: "https://e.test/d", duplicateOf: "https://e.test/d" },
    { requestedUrl: "https://e.test/d", outcome: "duplicate_of", finalUrl: "https://e.test/e", duplicateOf: "https://e.test/e" },
    { requestedUrl: "https://e.test/e", outcome: "audited" },
  ];
  const notes: string[] = [];
  resolveDuplicates(pages, notes);
  assert.match(pages[0]?.reason ?? "", /https:\/\/e\.test\/b/);
  assert.equal(pages[2]?.duplicateOf, "https://e.test/e");
  assert.equal(pages[2]?.reason, undefined);
  assert.equal(notes.length, 1);
});

test("L-audit_urls: byCriterion は、ページどうしを比べた指摘も crossPage に数える", () => {
  const crossPage: CheckResult = {
    check: "cross_page",
    url: "https://e.test/",
    viewport: { width: 1280, height: 720 },
    summary: { fail: 1, review: 1 },
    findings: [
      failure({ basis: "read", confirmed: { given: true } }, { sc: criterion("3.2.6"), selector: "a", message: "m" }),
      { sc: criterion("2.4.2"), severity: "review", selector: "title", message: "m" },
    ],
    checked: [],
  };
  const byCriterion = criteriaByUrl([], crossPage, "2.2");
  assert.deepEqual(byCriterion, [
    { sc: "2.4.2", fail: [], review: [], crossPage: { fail: 0, review: 1 } },
    { sc: "3.2.6", fail: [], review: [], crossPage: { fail: 1, review: 0 } },
  ]);
  // 対象のバージョンにない達成基準 (2.2 で加わった 3.2.6) は、2.1 では数えない。
  assert.deepEqual(criteriaByUrl([], crossPage, "2.1").map((each) => each.sc), ["2.4.2"]);
});

test("L-isClipped: 高さ 0 の囲みで止まらず、その外の overflow: hidden が切り取る文字を見つける", async () => {
  const result = await checkTextSpacing({ url: fixture("a8-l2-zero-height.html") });
  assert.ok(result.findings.some((f) => f.sc.id === "1.4.12" && f.selector.includes("#text")), JSON.stringify(result.findings.map((f) => [f.sc.id, f.severity, f.selector])));
});

test("1.3.5: 見える欄がチェックボックス、ラジオボタン、送信ボタンだけなら、1.3.5 を確かめたことにしない", async () => {
  const result = await checkPresentation({ url: fixture("a8-l8-135-no-text-fields.html"), motion: false });
  assert.ok(!result.checked.includes("1.3.5"), JSON.stringify(result.checked));
});
