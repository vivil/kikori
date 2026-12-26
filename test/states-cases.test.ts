import assert from "node:assert/strict";
import { type Server, createServer } from "node:http";
import { after, before, describe, test } from "node:test";
import { checkFormErrors } from "../packages/core/src/web/checks/formErrors.js";
import { checkStates } from "../packages/core/src/web/checks/states.js";
import { checkTimeLimits } from "../packages/core/src/web/checks/timing.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { type StateReport, type StatesReport, judgeStates } from "../packages/core/src/web/states.js";
import { serveFixtures } from "./helpers/fixture-server.js";
import { brief, fixture, fixtures, pageJa, serveRoutes } from "./helpers/support.js";

const openServer = serveFixtures("page");

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

const states = (result: Awaited<ReturnType<typeof checkStates>>): StateData[] => result.data?.states as StateData[];

interface StateData {
  selector: string;
  name: string;
  outcome: string;
  revealed: { selector: string }[];
  dialog: { focusInside: boolean; tabStaysInside: boolean | null } | null;
}

const stateOf = (overrides: Partial<StateReport>): StateReport => ({ selector: "#b", name: "部品", kind: "disclosure", outcome: "opened", stateChanged: true, revealed: [{ selector: "#p", role: "div", text: "" }], requests: [], findings: [], ...overrides });

type StatesData = Pick<StatesReport, "states" | "skipped">;

test("M-49: 開いた内容がフェードし終わる前に、色の不適合を出さない", async () => {
  const result = await checkStates({ url: fixture("a6-slow-fade.html") });
  const colour = result.findings.filter((f) => ["1.4.3", "1.4.6", "1.4.11"].includes(f.sc.id) && f.severity === "fail");
  assert.deepEqual(colour.map((f) => [f.sc.id, f.selector]), [], JSON.stringify(result.findings.map((f) => [f.sc.id, f.severity, f.selector])));
});

test("M-61: 開き直したページで同じセレクタが名前の違う要素を指すときは、押さない", async () => {
  await serveRoutes(
    (path, count) => {
      if (path !== "/") return { body: "ok", type: "text/plain" };
      // 1 回めの読み込みでは、開閉のボタン。2 回め以降は、同じ位置に削除のボタンが来る (並びが読み込みごとに変わるページ)。
      const button =
        count === 1
          ? '<button type="button" aria-expanded="false" aria-controls="menu">メニュー</button>'
          : '<button type="button" aria-expanded="false" aria-controls="menu" onclick="fetch(\'/deleted\')">メモを削除</button>';
      return { body: pageJa(`<h1>メモ</h1><div>${button}</div><ul id="menu" hidden><li>一覧</li></ul>`) };
    },
    async (origin, seen) => {
      const result = await checkStates({ url: `${origin}/` });
      assert.ok(!seen.includes("/deleted"), JSON.stringify(seen));
      assert.ok(result.notes?.some((note) => note.includes("名前の違う要素") && note.includes("押していません")), JSON.stringify(result.notes));
    },
  );
});

test("M-04: shadow の中を移る Tab を、ホストが繰り返しただけで閉じ込めとしない", async () => {
  const result = await checkStates({ url: fixture("a6-shadow-modal.html") });
  const escaped = result.findings.filter((f) => f.sc.id === "2.4.3" && f.selector === "#dialog");
  assert.equal(escaped.length, 1);
  assert.match(escaped[0]!.message, /外へ出/);
});

test("M-05 (補い): shadow root の中で開いた内容にも axe と切り替えスイッチの確認をかける", async () => {
  const result = await checkStates({ url: fixture("a6-shadow-revealed.html") });
  const states = (result.data?.states as { name: string; outcome: string; switches?: unknown[] }[]) ?? [];
  const opened = states.find((state) => state.name === "詳しい設定");
  assert.equal(opened?.outcome, "opened", JSON.stringify(states));
  // 開いた内容のセレクタは " >> " で木をつなぐ。document.querySelector に渡すと例外になり、黙って何も調べなかった。
  assert.ok((opened?.switches?.length ?? 0) > 0, JSON.stringify(opened));
  assert.ok(result.findings.some((f) => f.sc.id === "4.1.2" && f.selector.includes("#mail")), JSON.stringify(result.findings.map((f) => [f.sc.id, f.selector])));
  assert.ok(result.findings.some((f) => f.sc.id === "1.1.1" && f.selector.includes("img")), JSON.stringify(result.findings.map((f) => [f.sc.id, f.selector])));
});

test("A-2: 開いた shadow root の中の正常なモーダルを、2.4.3 で指摘しない", async () => {
  const result = await checkStates({ url: fixture("a6-shadow-dialog.html") });
  const states = (result.data?.states as { dialog: { focusInside: boolean; tabStaysInside: boolean | null; focusReturns: boolean | null } | null }[]) ?? [];
  const dialog = states.find((state) => state.dialog)?.dialog;
  assert.ok(dialog, JSON.stringify(states));
  assert.equal(dialog.focusInside, true);
  assert.equal(dialog.tabStaysInside, true);
  assert.equal(dialog.focusReturns, true);
  assert.ok(!result.findings.some((f) => f.sc.id === "2.4.3"), JSON.stringify(result.findings.map((f) => [f.sc.id, f.selector])));
});

test("M-39: check_states、check_form_errors、check_time_limits が、ページを開いたときの補足 (止めた読み込み) を捨てない", async () => {
  const blocked = (notes: string[] | undefined): boolean => (notes ?? []).some((note) => note.includes("cdn.example.com"));
  const states = await checkStates({ url: fixture("a6-blocked-resource.html") });
  assert.ok(blocked(states.notes), JSON.stringify(states.notes));
  // 部品ごとの結果には、補足を残さない。
  assert.ok(!JSON.stringify(states.data).includes("cdn.example.com"), JSON.stringify(states.data));
  const time = await checkTimeLimits({ url: fixture("a6-blocked-resource.html") });
  assert.ok(blocked(time.notes), JSON.stringify(time.notes));
  const original = getWebSettings();
  setWebSettings({ ...original, experimental: ["form-errors"] });
  try {
    const forms = await checkFormErrors({ url: fixture("a6-blocked-resource.html") });
    assert.ok(blocked(forms.notes), JSON.stringify(forms.notes));
    assert.ok(!JSON.stringify(forms.data).includes("cdn.example.com"), JSON.stringify(forms.data));
  } finally {
    setWebSettings(original);
  }
});

test("M-41: check_states が、上限で調べなかった開いた内容を注記する", async () => {
  const result = await checkStates({ url: fixture("a6-many-revealed.html") });
  assert.ok(result.notes?.some((note) => note.includes("7 個あり、先頭の 5 個だけ")), JSON.stringify(result.notes));
  const states = result.data?.states as { selector: string; revealedTotal?: number }[];
  assert.equal(states.find((state) => state.selector === "#more")?.revealedTotal, 7, JSON.stringify(states));
});

test("R1-01: 同じオリジンの iframe の中のフォーカスを、ダイアログの中にあるものとして数える", async () => {
  const start = await checkStates({ url: fixture("a7-sft-iframe-dialog.html") });
  const opened = states(start).find((state) => state.selector === "#open");
  assert.equal(opened?.dialog?.focusInside, true, JSON.stringify(opened));
  assert.equal(opened?.dialog?.tabStaysInside, true, JSON.stringify(opened));
  assert.deepEqual(
    start.findings.filter((finding) => finding.sc.id === "2.4.3"),
    [],
  );

  const tab = await checkStates({ url: fixture("a7-sft-iframe-dialog-b.html") });
  const openedB = states(tab).find((state) => state.selector === "#open");
  assert.equal(openedB?.dialog?.tabStaysInside, true, JSON.stringify(openedB));
  assert.deepEqual(
    tab.findings.filter((finding) => finding.sc.id === "2.4.3"),
    [],
  );
});

test("R1-02: 中を読めない iframe を通ったあとに外へ出るフォーカスを、閉じ込めとみなさない", async () => {
  const result = await checkStates({ url: fixture("a7-sft-sandbox-leaky-modal.html") });
  const opened = states(result).find((state) => state.selector === "#open");
  // iframe の中を通るあいだは数えずに Tab を押し続け、外の #out へ出たところで、閉じ込めていないと分かる。
  assert.equal(opened?.dialog?.tabStaysInside, false, JSON.stringify(opened));
});

test("R1-03: shadow root の中で aria-labelledby が名前を付けた部品を、同じ名前で計画し、押す", async () => {
  const result = await checkStates({ url: fixture("a7-sft-shadow-labelledby.html") });
  const faq = states(result).find((state) => state.selector.endsWith(">> #t"));
  assert.equal(faq?.name, "Shipping questions", JSON.stringify(states(result)));
  assert.equal(faq?.outcome, "opened", JSON.stringify(faq));
  // 「Delete account」と名付けた部品は、危ない名前として押さない。
  assert.ok(!states(result).some((state) => state.selector.endsWith(">> #go")), JSON.stringify(states(result)));
  assert.ok(((result.data?.skipped as Record<string, number>)["risky-name"] ?? 0) >= 1, JSON.stringify(result.data?.skipped));
});

test("R1-09: 現れた要素の shadow root の中身を、別の現れた内容として数え直さない", async () => {
  const result = await checkStates({ url: fixture("a7-sft-shadow-in-panel.html") });
  const opened = states(result).find((state) => state.selector === "#more");
  assert.deepEqual(
    opened?.revealed.map((each) => each.selector),
    ["#panel"],
  );
});

test("R1-10: 終わりのないアニメーションの途中で測った色の不適合を、要確認に下げる", async () => {
  const result = await checkStates({ url: fixture("a7-sft-pulse-panel.html") });
  const colour = result.findings.filter((finding) => finding.sc.id === "1.4.3");
  assert.ok(colour.length > 0, JSON.stringify(result.findings.map((finding) => [finding.sc.id, finding.severity])));
  assert.ok(
    colour.every((finding) => finding.severity === "review"),
    JSON.stringify(colour.map((finding) => finding.severity)),
  );
  assert.ok(result.notes?.some((note) => note.includes("アニメーション")), JSON.stringify(result.notes));
});

test("L-net-risky-switch: 開いた中のフォローのスイッチは押さず、押さなかったことを補足に書く", async () => {
  const result = await checkStates({ url: fixture("a8-l1-switch-follow.html") });
  // Dark mode は押して、aria-checked が変わらないことを要確認にする。Follow は押さない。
  assert.deepEqual(brief(result.findings).filter((f) => f.startsWith("4.1.2")), ["4.1.2 review #dark"]);
  assert.ok(result.notes?.some((note) => note.includes("「Follow」") && note.includes("押していません")), JSON.stringify(result.notes));
});

test("空白だけの aria-label は、操作のあとの検査で押す部品の名前にならない。削除を思わせる名前の部品は押さない", { timeout: 180_000 }, async () => {
  const result = await checkStates({ url: `${openServer.origin}/lo6-empty-label.html` });
  const data = result.data as { states: { selector: string }[]; skipped: Record<string, number> };
  assert.ok(!data.states.some((state) => state.selector.includes("#risky")), JSON.stringify(data.states.map((state) => state.selector)));
  assert.ok(data.skipped["risky-name"]! >= 1, JSON.stringify(data.skipped));
});

test("操作のあとの検査は、aria-label より aria-labelledby を名前にする。参照先が削除を思わせる部品は押さない", { timeout: 180_000 }, async () => {
  const result = await checkStates({ url: `${openServer.origin}/lo6-labelledby-risky.html` });
  const data = result.data as { states: { selector: string }[]; skipped: Record<string, number> };
  assert.ok(!data.states.some((state) => state.selector.includes("#risky")), JSON.stringify(data.states.map((state) => state.selector)));
  assert.ok(data.states.some((state) => state.selector.includes("#safe")), JSON.stringify(data.states.map((state) => state.selector)));
});

test("操作のあと: 入力のボタンの value や label 要素の名前でも、削除を思わせる部品は押さない", async () => {
  const result = await checkStates({ url: fixture("rv-states-names.html") });
  const data = result.data as StatesData;
  const pressed = data.states.map((state) => state.selector);
  assert.ok(!pressed.some((selector) => selector.includes("#delete")), "value が Delete account のボタンを押した");
  assert.ok(!pressed.some((selector) => selector.includes("#purge")), "label が Remove all data のボタンを押した");
  assert.ok(data.skipped["risky-name"] >= 2);
});

test("操作のあと: form 属性でフォームに結び付いた送信ボタンは、フォームの外にあっても押さない", async () => {
  const result = await checkStates({ url: fixture("rv-states-names.html") });
  const data = result.data as StatesData;
  assert.ok(!data.states.some((state) => state.selector.includes("#outside")), "フォームを送る #outside を押した");
  assert.ok(data.skipped.submit >= 1);
});

test("操作のあと: ネイティブのチェックボックスの切り替えスイッチは、checked で状態を読み、要確認にしない", async () => {
  const result = await checkStates({ url: fixture("rv-states-names.html") });
  const data = result.data as StatesData;
  const settings = data.states.find((state) => state.selector.includes("#settings"));
  assert.ok(settings, "#settings を押していない");
  assert.equal(settings.outcome, "opened");
  const toggle = settings.switches?.find((one) => one.selector.includes("#dark"));
  assert.ok(toggle, "スイッチ #dark を押していない");
  assert.deepEqual([toggle.name, toggle.attribute, toggle.before, toggle.after], ["Dark mode", "checked", "false", "true"]);
  assert.ok(!result.findings.some((finding) => finding.sc.id === "4.1.2" && finding.selector.includes("#dark")), "状態が伝わっているスイッチを要確認にした");
});

describe("実験的な機能を有効にしたとき: states, extra-reviews, ja-reading, time-limits", () => {
  before(() => setWebSettings({ ...original, experimental: ["states", "extra-reviews", "ja-reading", "time-limits"] }));
  after(() => setWebSettings(original));

test("L-states: type が不正な送信ボタンは押さず、javascript: のリンクは押し、「Close menu」は開閉の宣言がない候補にしない", async () => {
  const result = await checkStates({ url: fixture("a8-l2-states.html") });
  const data = result.data as { states: { selector: string; outcome: string }[]; skipped: Record<string, number>; undeclared: { selector: string; name: string }[] };
  assert.equal(data.skipped.submit, 1, JSON.stringify(data.skipped));
  assert.ok(data.states.some((state) => state.selector.startsWith("a") || state.selector.includes(" > a")), JSON.stringify(data.states));
  assert.equal(data.skipped.link ?? 0, 0, JSON.stringify(data.skipped));
  // 「Open/close menu」は開くことも名前にあるので、開閉の宣言がない候補のまま。
  assert.deepEqual(data.undeclared.map((each) => each.name).sort(), ["Menu", "Open/close menu"]);
});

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
});

describe("実験的な機能を有効にしたとき: states", () => {
  before(() => setWebSettings({ ...original, experimental: ["states"] }));
  after(() => setWebSettings(original));

test("4.1.2: 開いたときにだけ aria-expanded を付けるメニューボタンは、状態を伝えているとみなす", async () => {
  const result = await checkStates({ url: fixture("a9-menu-button-expanded.html") });
  const states = (result.data as { states: { selector: string; outcome: string; stateChanged: boolean | null }[] }).states;
  assert.deepEqual(states.map((state) => [state.selector, state.outcome, state.stateChanged]), [
    ["#apg", "opened", true],
    ["#silent", "opened", null],
    ["#wrong", "opened", false],
  ]);
  const reviews = result.findings.filter((f) => f.sc.id === "4.1.2" && f.severity === "review");
  assert.deepEqual(reviews.map((f) => f.selector), ["#silent", "#wrong"]);
  assert.match(reviews[0]!.message, /aria-expanded がありません/);
  assert.match(reviews[1]!.message, /aria-expanded は変わりませんでした/);
});

test("4.1.2: 選んだタブに aria-expanded だけを付け、aria-selected を付けないタブを、状態が伝わるとは数えない", async () => {
  const result = await checkStates({ url: fixture("a9-tabs-without-selected.html") });
  const states = (result.data as { states: { selector: string; stateChanged: boolean | null }[] }).states;
  assert.deepEqual(states.filter((state) => state.selector === "#care-tab").map((state) => state.stateChanged), [false]);
});
});
