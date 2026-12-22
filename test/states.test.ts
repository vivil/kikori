import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkStates } from "../packages/core/src/web/checks/states.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { judgeStates, type StateReport, type StatesReport } from "../packages/core/src/web/states.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

// この検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();
before(() => setWebSettings({ ...original, experimental: ["states"] }));
after(() => setWebSettings(original));

type Data = { states: Omit<StateReport, "findings">[]; skipped: Record<string, number>; undeclared: { selector: string; name: string }[] };
const stateOf = (data: Data, selector: string): Omit<StateReport, "findings"> => {
  const found = data.states.find((state) => state.selector.includes(selector));
  assert.ok(found, `${selector} が押されていない`);
  return found;
};

test("操作のあと: 開閉を宣言している部品だけを押し、現れた内容を調べる", async () => {
  const result = await checkStates({ url: fixture("states.html") });
  const data = result.data as Data;
  assert.equal(result.check, "states");
  // 指摘がなくても、達成基準を調べたとは言わない。
  assert.deepEqual(result.checked, []);

  // 正しく宣言されたメニューは開き、中のコントラストの不足が、開いた状態の指摘として出る。
  const menu = stateOf(data, "#menu-button");
  assert.equal(menu.outcome, "opened");
  assert.equal(menu.stateChanged, true);
  // 「#menu」の部分一致では、押した #menu-button にも当たる。現れた内容そのものを指すことを確かめる。
  assert.ok(menu.revealed.some((root) => root.selector === "#menu"), JSON.stringify(menu.revealed.map((root) => root.selector)));
  const contrast = result.findings.find((finding) => finding.sc.id === "1.4.3");
  assert.ok(contrast, "現れた内容のコントラストが調べられていない");
  assert.equal(contrast.severity, "fail");
  assert.match(contrast.message, /「製品の一覧」を開いた状態/);
  assert.deepEqual((contrast.details as { state: unknown }).state, { trigger: menu.selector, name: "製品の一覧", kind: "disclosure" });

  // 閉じている details の中の、代替テキストのない画像も見つかる。
  const image = result.findings.find((finding) => finding.sc.id === "1.1.1");
  assert.ok(image);
  assert.match(image.message, /「図を表示」を開いた状態/);

  // もともと見えていた部分の指摘は、重ねて出さない。どの指摘にも、押した部品が付く。
  assert.ok(result.findings.filter((finding) => finding.details?.undeclared !== true).every((finding) => (finding.details as { state?: unknown }).state !== undefined));

  // 内容は現れたが aria-expanded が変わらない部品は、4.1.2 の要確認にする。
  const stale = stateOf(data, "#stale-button");
  assert.equal(stale.outcome, "opened");
  assert.equal(stale.stateChanged, false);
  const untold = result.findings.find((finding) => finding.sc.id === "4.1.2" && finding.selector.includes("#stale-button"));
  assert.ok(untold);
  assert.equal(untold.severity, "review");

  // 押しても何も起きない部品と、ページを移動しようとした部品は、記録して対象から外す。
  assert.equal(stateOf(data, "#dead-button").outcome, "no-change");
  assert.equal(stateOf(data, "#leaving-button").outcome, "navigated");

  // タブは、選ばれていないものを押す。
  const tab = stateOf(data, "#tab-2");
  assert.equal(tab.kind, "tab");
  assert.equal(tab.outcome, "opened");
  assert.ok(tab.revealed.some((root) => root.selector.includes("#panel-2")));

  // ゆっくり現れる内容は、落ち着いてから調べる。途中の薄い文字を、コントラストの不足として出さない。
  const slow = stateOf(data, "#slow-button");
  assert.equal(slow.outcome, "opened");
  assert.equal(slow.stateChanged, null);
  assert.ok(!result.findings.some((finding) => finding.sc.id === "1.4.3" && /ゆっくり現れる案内/.test(finding.message)));
});

test("操作のあと: 押さない部品を押さず、理由ごとに数える", async () => {
  const result = await checkStates({ url: fixture("states.html") });
  const data = result.data as Data;
  const pressed = data.states.map((state) => state.selector).join("\n");
  for (const id of ["#risky", "#link", "#toggle", "#submit", "#combo", "#undeclared"]) assert.ok(!pressed.includes(id), `${id} を押している`);
  assert.equal(data.skipped["risky-name"], 1);
  assert.equal(data.skipped.link, 1);
  assert.equal(data.skipped.toggle, 1);
  assert.equal(data.skipped.submit, 1);
  assert.equal(data.skipped["not-a-button"], 1);
  // 同じ並びの 4 つの項目は、先頭の 2 つだけを試す。
  assert.equal(data.skipped["same-group"], 2);
  assert.equal(data.states.filter((state) => state.name.startsWith("質問")).length, 2);
  assert.ok(data.states.length <= 10);

  // メニューらしいのに開閉を宣言していないボタンは、押さずに、確かめられなかったことを伝える。
  assert.deepEqual(data.undeclared.map((button) => button.name), ["メニュー"]);
  const undeclared = result.findings.find((finding) => finding.details?.undeclared === true);
  assert.ok(undeclared);
  assert.equal(undeclared.sc.id, "4.1.2");
  assert.equal(undeclared.severity, "review");
  assert.match(undeclared.message, /押しておらず、中身は確かめていません/);
  assert.match((result.notes ?? []).join("\n"), /押さなかった部品があります/);
  assert.match((result.notes ?? []).join("\n"), /判断するための材料を集めていません/);
});

test("操作のあと: ダイアログでは、フォーカスの移り方を見る", async () => {
  const result = await checkStates({ url: fixture("states-dialog.html") });
  const data = result.data as Data;

  // 行儀のよいモーダルには、指摘を出さない。
  const good = stateOf(data, "#good-button");
  assert.equal(good.outcome, "opened");
  assert.deepEqual(good.dialog, { selector: good.dialog!.selector, modal: true, native: true, focusInside: true, tabStaysInside: true, closesOnEscape: true, focusReturns: true });
  assert.ok(!result.findings.some((finding) => /設定を開く/.test(finding.message)));

  // フォーカスが中へ移らないダイアログは、2.4.3 の要確認にする。
  const lost = stateOf(data, "#lost-button");
  assert.equal(lost.dialog?.focusInside, false);
  const notMoved = result.findings.find((finding) => /お知らせを開く/.test(finding.message));
  assert.ok(notMoved);
  assert.equal(notMoved.sc.id, "2.4.3");
  assert.equal(notMoved.severity, "review");

  // モーダルと宣言しているのに Tab で外へ出る。Escape で閉じても、フォーカスが戻らない。
  const leaky = stateOf(data, "#leaky-button");
  assert.equal(leaky.dialog?.modal, true);
  assert.equal(leaky.dialog?.tabStaysInside, false);
  assert.equal(leaky.dialog?.closesOnEscape, true);
  assert.equal(leaky.dialog?.focusReturns, false);
  const about = result.findings.filter((finding) => /確認を開く/.test(finding.message));
  assert.equal(about.length, 2);
  assert.ok(about.every((finding) => finding.sc.id === "2.4.3" && finding.severity === "review"));

  // 並び替えや登録情報のように、開いて確かめたい部品は、名前で外さない。
  assert.equal(stateOf(data, "#sort-button").outcome, "opened");
  assert.equal(stateOf(data, "#profile-button").outcome, "opened");
  // 新しいウィンドウを開く部品は、ウィンドウに何も読み込ませず、対象から外す。
  assert.equal(stateOf(data, "#window-button").outcome, "navigated");
});

test("操作のあと: 隠れたダイアログがあれば宣言のないボタンも押し、開いた中のスイッチの状態を見る", async () => {
  const result = await checkStates({ url: fixture("states-undeclared.html") });
  const data = result.data as Data;
  const pressed = data.states.map((state) => state.selector).join("\n");

  // 隠れたダイアログがあるので、宣言のないボタンも押す。押したことは kind で分かる。
  const dates = stateOf(data, "#dates");
  assert.equal(dates.kind, "undeclared");
  assert.equal(dates.outcome, "opened");
  assert.equal(dates.dialog?.focusInside, false);
  const focus = result.findings.find((finding) => finding.sc.id === "2.4.3" && /配送日を確かめる/.test(finding.message));
  assert.ok(focus, "フォーカスが中へ移らないダイアログが報告されていない");
  assert.equal(focus.severity, "review");

  // 削除を思わせる名前のボタンと、送信ボタンは押さない。
  for (const id of ["#delete", "#save"]) assert.ok(!pressed.includes(id), `${id} を押している`);
  assert.match((result.notes ?? []).join("\n"), /開閉の宣言がないボタンも 1 個押しました/);

  // 開いた中のスイッチを押し、見た目だけが変わって aria-checked が変わらないものを要確認にする。
  const prefs = stateOf(data, "#prefs");
  const switches = prefs.switches ?? [];
  assert.deepEqual(
    switches.map((one) => [one.name, one.before, one.after, one.lookChanged]),
    [
      ["メール", "false", "false", true],
      ["SMS", "false", "true", true],
    ],
  );
  const stale = result.findings.filter((finding) => finding.sc.id === "4.1.2" && /aria-checked は false のまま/.test(finding.message));
  assert.equal(stale.length, 1);
  assert.equal(stale[0]?.severity, "review");
  assert.match(stale[0]?.selector ?? "", /sw-stale/);
});

test("操作のあと: 記録から決めるのは要確認までで、開かなかった部品には何も言わない", () => {
  const skipped = { "risky-name": 0, toggle: 0, link: 0, submit: 0, "not-a-button": 0, disabled: 0, hidden: 0, "same-group": 0, "over-limit": 0 };
  const state = (overrides: Partial<StateReport>): StateReport => ({ selector: "#b", name: "部品", kind: "disclosure", outcome: "opened", stateChanged: true, revealed: [{ selector: "#p", role: "div", text: "" }], requests: [], findings: [], ...overrides });
  const report = (states: StateReport[], more: Partial<StatesReport> = {}): StatesReport => ({ states, skipped, undeclared: [], frozen: false, keyboard: true, ...more });

  assert.deepEqual(judgeStates(report([state({ outcome: "no-change", stateChanged: false }), state({ outcome: "navigated" }), state({ outcome: "could-not-press" })])).findings, []);
  assert.deepEqual(judgeStates(report([state({})])).findings, []);
  // 状態だけが変わり、現れた内容を特定できなかったときは、4.1.2 の要確認にする。
  const unseen = judgeStates(report([state({ revealed: [] })])).findings;
  assert.equal(unseen.length, 1);
  assert.equal(unseen[0]?.sc.id, "4.1.2");
  assert.equal(unseen[0]?.severity, "review");
  assert.match(unseen[0]?.message ?? "", /現れた内容を特定できませんでした/);
  // Tab を確かめきれなかったときと、Escape で閉じなかったときは、指摘しない。
  const dialog = { selector: "#d", modal: true, native: false, focusInside: true, tabStaysInside: null, closesOnEscape: false, focusReturns: null };
  assert.deepEqual(judgeStates(report([state({ dialog })])).findings, []);
  assert.ok(judgeStates(report([state({ dialog: { ...dialog, focusInside: false } })])).findings.every((finding) => finding.severity === "review"));

  assert.match(judgeStates(report([])).notes.join("\n"), /何も押していません/);
  assert.match(judgeStates(report([state({})], { frozen: true })).notes.join("\n"), /通信をすべて止めました/);
  assert.match(judgeStates(report([state({ dialog })], { keyboard: false })).notes.join("\n"), /Tab と Escape の確認はしていません/);
});

test("操作のあと: 押しても、GET 以外の要求は外に出ない", async () => {
  const seen: string[] = [];
  const page = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>通信</title></head><body><main><h1>通信</h1>
    <button type="button" id="b" aria-expanded="false">履歴を表示</button><div id="p" hidden><p>履歴です。</p></div>
    <button type="button" id="w" class="other" aria-expanded="false">別のウィンドウ</button></main>
    <script>document.getElementById("w").addEventListener("click", () => { window.open("/popup"); });
    document.getElementById("b").addEventListener("click", () => {
      fetch("/record", { method: "POST", body: "x" }).catch(() => {});
      fetch("/read").catch(() => {});
      document.getElementById("p").hidden = false;
      document.getElementById("b").setAttribute("aria-expanded", "true");
    });</script></body></html>`;
  const server: Server = createServer((request, response) => {
    seen.push(`${request.method} ${request.url}`);
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(request.url === "/" ? page : "ok");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const result = await checkStates({ url: `http://127.0.0.1:${port}/` });
    assert.equal((result.data as Data).states[0]?.outcome, "opened");
    assert.ok(seen.includes("GET /read"), "GET の要求が届いていない");
    // 押したあとに出た GET の宛先は、結果に残す。
    assert.deepEqual((result.data as Data).states[0]?.requests, [`http://127.0.0.1:${port}/read`]);
    assert.ok(!seen.some((line) => line.startsWith("POST")), `POST の要求が外に出た: ${seen.join(", ")}`);
    // 新しく開いたウィンドウには、何も読み込ませない。
    assert.equal((result.data as Data).states[1]?.outcome, "navigated");
    assert.ok(!seen.includes("GET /popup"), "新しいウィンドウの読み込みが外に出た");

    // ログイン状態を読み込んでいるときは、押したあとの要求を、GET も含めてすべて止める。
    const stateDir = mkdtempSync(join(tmpdir(), "kikori-states-"));
    const statePath = join(stateDir, "state.json");
    writeFileSync(statePath, JSON.stringify({ cookies: [], origins: [] }));
    setWebSettings({ ...original, experimental: ["states"], storageState: statePath });
    seen.length = 0;
    try {
      const frozen = await checkStates({ url: `http://127.0.0.1:${port}/` });
      assert.equal((frozen.data as Data).states[0]?.outcome, "opened");
      assert.deepEqual((frozen.data as Data).states[0]?.requests, []);
      assert.ok(!seen.includes("GET /read") && !seen.some((line) => line.startsWith("POST")), `押したあとの要求が外に出た: ${seen.join(", ")}`);
      assert.match((frozen.notes ?? []).join("\n"), /通信をすべて止めました/);
    } finally {
      setWebSettings({ ...original, experimental: ["states"] });
      rmSync(stateDir, { recursive: true, force: true });
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("操作のあと: 有効にしたときだけ audit_page が実行する", async () => {
  const on = await auditPage({ url: fixture("states.html"), motion: false });
  assert.ok(on.results.some((result) => result.check === "states"));
  setWebSettings({ ...original, experimental: [] });
  try {
    const off = await auditPage({ url: fixture("states.html"), motion: false });
    assert.ok(!off.results.some((result) => result.check === "states"));
  } finally {
    setWebSettings({ ...original, experimental: ["states"] });
  }
});
