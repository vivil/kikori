import assert from "node:assert/strict";
import { test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkAxe, criteriaFromTags } from "../packages/core/src/web/checks/axe.js";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { checkTextSpacing } from "../packages/core/src/web/checks/textSpacing.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { assertAllowedUrl } from "../packages/core/src/web/page.js";
import type { CheckResult, Severity } from "../packages/core/src/types.js";

// コンパイル後は dist/test に置かれるので、リポジトリ直下の test/fixtures を指す。
const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

const has = (result: CheckResult, sc: string, severity: Severity, selector: string): boolean =>
  result.findings.some((f) => f.sc.id === sc && f.severity === severity && f.selector === selector);

test("問題のないページでは、リフロー、テキスト間隔、キーボードの検査で指摘が出ない", async () => {
  const url = fixture("good.html");
  for (const result of [await checkReflow({ url }), await checkTextSpacing({ url }), await checkKeyboardFocus({ url })]) {
    assert.deepEqual(result.findings, [], `${result.check} で想定外の指摘が出た`);
  }
});

test("リフロー: 横スクロールを起こす要素を不適合として報告する", async () => {
  const result = await checkReflow({ url: fixture("reflow-bad.html") });
  assert.ok(has(result, "1.4.10", "fail", "#wide"));
  assert.ok(Number(result.data?.documentScrollWidth) > 320);
});

test("リフロー: 表のはみ出しは要確認にとどめる", async () => {
  const result = await checkReflow({ url: fixture("reflow-bad.html") });
  // 表に当たる指摘のすべてが要確認で、不適合が 1 つも混じらない。
  const table = result.findings.filter((f) => f.selector.startsWith("#table-wrap"));
  assert.ok(table.length > 0);
  assert.deepEqual(table.map((f) => f.severity).filter((severity) => severity !== "review"), []);
});

test("リフロー: 狭めたときに切れる文字を報告する", async () => {
  const result = await checkReflow({ url: fixture("reflow-bad.html") });
  assert.ok(has(result, "1.4.10", "review", "#title"));
});

test("テキスト間隔: 切れる文字と重なる文字を報告し、伸びる要素は報告しない", async () => {
  const result = await checkTextSpacing({ url: fixture("text-spacing-bad.html") });
  assert.ok(has(result, "1.4.12", "fail", "#clipped"));
  assert.ok(has(result, "1.4.12", "fail", "#spill"));
  assert.ok(!result.findings.some((f) => f.selector === "#ok"));
});

test("フォーカス: 透明な要素が重なっているだけの要素は、隠れているとは断定せず、要確認にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("focus-covered-clear.html") });
  // 当たり判定では全体が覆われているが、重なっている要素に背景はなく、フォーカスの枠も画面に出る。
  assert.ok(has(result, "2.4.11", "review", "#seen"));
  assert.ok(!result.findings.some((f) => f.sc.id === "2.4.11" && f.severity === "fail"));
});

test("フォーカス: 表示のない要素と隠れる要素を報告する", async () => {
  const result = await checkKeyboardFocus({ url: fixture("focus-bad.html") });
  assert.ok(has(result, "2.4.7", "fail", "#no-ring"));
  assert.ok(has(result, "2.4.11", "fail", "#covered"));
  assert.ok(!result.findings.some((f) => f.sc.id === "2.4.7" && f.selector !== "#no-ring"));
});

test("フォーカス: 順序の一覧を返し、正の tabindex を要確認にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("focus-bad.html") });
  const sequence = result.data?.sequence as { selector: string }[];
  assert.deepEqual(
    sequence.map((s) => s.selector),
    ["#jump", "#ok-link", "#no-ring", "#covered", "#late"],
  );
  assert.equal(result.data?.completedCycle, true);
  assert.ok(has(result, "2.4.3", "review", "#jump"));
});

test("フォーカス: 受けた直後に外す要素を、2.1.1、2.4.7、3.2.1 の不適合として報告し、走査を続ける", async () => {
  const result = await checkKeyboardFocus({ url: fixture("focus-drop.html") });
  for (const selector of ["#drop-first", "#drop-mid", "#drop-last"]) {
    assert.ok(has(result, "2.1.1", "fail", selector), `${selector} の 2.1.1`);
    assert.ok(has(result, "2.4.7", "fail", selector), `${selector} の 2.4.7`);
    assert.ok(has(result, "3.2.1", "fail", selector), `${selector} の 3.2.1`);
  }
  const sequence = result.data?.sequence as { selector: string }[];
  assert.deepEqual(
    sequence.map((s) => s.selector),
    ["#keep-a", "#keep-b"],
  );
  assert.deepEqual(result.data?.droppedFocus, ["#drop-first", "#drop-mid", "#drop-last"]);
  assert.equal(result.data?.completedCycle, true);
  assert.ok(!result.findings.some((f) => ["#keep-a", "#keep-b"].includes(f.selector)), "フォーカスを保つ要素には指摘を出さない");
});

test("フォーカス: すべての要素がフォーカスを外しても、フォーカスできる要素がないとは言わない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("focus-drop-all.html") });
  assert.ok(has(result, "2.1.1", "fail", "#only-a"));
  assert.ok(has(result, "2.1.1", "fail", "#only-b"));
  assert.ok(has(result, "3.2.1", "fail", "#only-a"));
  assert.ok(has(result, "3.2.1", "fail", "#only-b"));
  assert.deepEqual(result.data?.sequence, []);
  assert.equal(result.data?.completedCycle, true);
  assert.ok(!(result.notes ?? []).some((n) => /No element could be focused|フォーカスできる要素が見つかりません/.test(n)));
});

test("フォーカス: 別の要素へフォーカスを移す要素や、フォーカスで取り除かれる要素は、3.2.1 の不適合にしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("focus-drop-redirect.html") });
  const sequence = result.data?.sequence as { selector: string }[];
  assert.deepEqual(
    sequence.map((s) => s.selector),
    ["#plain", "#landing"],
  );
  assert.deepEqual(result.data?.droppedFocus, []);
  assert.ok(!result.findings.some((f) => f.sc.id === "3.2.1" && f.severity === "fail"), "3.2.1 の不適合を出さない");
  // 次の要素へフォーカスを送るだけなら、状況の変化かは決められないので、要確認にとどめる。
  assert.deepEqual(
    result.findings.filter((f) => f.sc.id === "3.2.1").map((f) => `${f.severity}:${f.selector}`),
    ["review:#forward"],
  );
  assert.ok(!result.findings.some((f) => f.details?.technique === "F55"), "F55 の指摘を出さない");
});

test("フォーカス: 当て直してもまた外れるときだけ F55 にし、一度だけ外れたものや、無効になったか隠れたものは不適合にしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("focus-drop-flaky.html") });
  assert.deepEqual(result.data?.droppedFocus, ["#always"]);
  assert.ok(has(result, "2.1.1", "fail", "#always"));
  assert.ok(has(result, "3.2.1", "fail", "#always"));
  for (const selector of ["#once", "#comes-back", "#disables", "#hides"]) {
    assert.ok(!result.findings.some((f) => f.selector === selector && f.severity === "fail"), `${selector} を不適合にしない`);
  }
  assert.deepEqual([...(result.data?.droppedFocusNotRepeated as string[])].sort(), ["#comes-back", "#disables", "#hides", "#once"]);
});

test("フォーカス: キーボードで届かない操作部品を報告する", async () => {
  const result = await checkKeyboardFocus({ url: fixture("focus-bad.html") });
  assert.ok(has(result, "2.1.1", "fail", "#fake-button"));
  assert.ok(has(result, "2.1.1", "review", "#click-only"));
});

test("フォーカス: 抜け出せない箇所を報告する", async () => {
  const result = await checkKeyboardFocus({ url: fixture("trap.html") });
  const trap = result.findings.find((f) => f.sc.id === "2.1.2");
  // 抜け出す手段が本当にないかは機械では言い切れないので、要確認にする。
  assert.equal(trap?.severity, "review");
  assert.equal(trap?.selector, "#one");
  assert.deepEqual(trap?.details?.loop, ["#one", "#two"]);
});

test("http / https / file 以外の URL は拒否する", () => {
  assert.throws(() => assertAllowedUrl("javascript:alert(1)"), /対応していない URL スキームです: javascript:/);
  assert.throws(() => assertAllowedUrl("not a url"), /URL として解釈できません/);
  assert.equal(assertAllowedUrl("http://localhost:3000/").protocol, "http:");
});

test("file: の URL は、許可したディレクトリの中の HTML だけを開く", () => {
  assert.equal(assertAllowedUrl(fixture("good.html")).protocol, "file:");
  assert.throws(() => assertAllowedUrl("file:///etc/passwd"), /の中だけ/);
  assert.throws(() => assertAllowedUrl(new URL("../../package.json", import.meta.url).href), /拡張子/);
  assert.throws(() => assertAllowedUrl(fixture("missing.html")), /見つかりません/);
  // ホスト名つきの URL は、ファイルに触れる前に断る。
  assert.throws(() => assertAllowedUrl("file://fileserver.example/share/page.html"), /ホスト名つき/);
  assert.equal(assertAllowedUrl(fixture("good.html").replace("file:///", "file://localhost/")).protocol, "file:");
});

test("axe: 代替テキスト、コントラスト、ラベル、言語の不備を達成基準つきで報告する", async () => {
  const result = await checkAxe({ url: fixture("axe-bad.html") });
  assert.ok(has(result, "1.1.1", "fail", "#no-alt"));
  assert.ok(has(result, "1.4.3", "fail", "#faint"));
  assert.ok(has(result, "4.1.2", "fail", "#unlabelled"));
  assert.ok(has(result, "3.1.1", "fail", "html"));
  assert.ok(!result.findings.some((f) => f.sc.level === "AAA"));
  assert.ok(result.checked.includes("2.4.2"));
});

test("axe: レベル AAA を指定すると、高度なコントラストも調べる", async () => {
  const result = await checkAxe({ url: fixture("axe-bad.html"), level: "AAA" });
  assert.ok(has(result, "1.4.6", "fail", "#dim"));
});

test("axe のタグを達成基準に変換する", () => {
  assert.deepEqual(criteriaFromTags(["cat.color", "wcag2aa", "wcag143", "wcag1410"]).map((sc) => sc.id), ["1.4.3", "1.4.10"]);
});

test("提示: 小さいターゲット、文章の体裁、動き続ける要素を報告する", async () => {
  const result = await checkPresentation({ url: fixture("presentation-bad.html") });
  assert.ok(has(result, "2.5.5", "fail", "#small"));
  assert.ok(!result.findings.some((f) => f.selector === "#big" || f.selector === "#inline" || f.selector === "#fine"));
  // 両端揃えと行の高さは、利用者が変えられる仕組みがあれば満たすので、要確認にする。
  assert.ok(has(result, "1.4.8", "review", "#justified"));
  assert.ok(has(result, "1.4.8", "review", "#tight"));
  assert.ok(has(result, "1.4.8", "review", "#long"));
  assert.ok(has(result, "2.2.2", "review", "#spinner"));
  assert.ok(result.inapplicable?.includes("1.2.2"));
});

test("キーボード: 動き続ける要素では、その動きを差し引いてフォーカス表示を見分ける", async () => {
  const result = await checkKeyboardFocus({ url: fixture("focus-motion.html") });
  const visible = result.findings.filter((f) => f.sc.id === "2.4.7");
  // 表示のないボタンは、中の印が動いていても、表示ありとは扱わない。
  assert.deepEqual(visible.filter((f) => f.selector === "#no-ring").map((f) => f.severity), ["review"]);
  // 外側に出る表示は、動きの外にあるので見分けられる。
  assert.ok(!visible.some((f) => f.selector === "#with-ring"));
  assert.ok(!visible.some((f) => f.selector === "#quiet"));
});

test("キーボード: 位置を測った直後に動いた要素は、フォーカス表示なしの不適合にしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("focus-moves-away.html") });
  const visible = result.findings.filter((f) => f.sc.id === "2.4.7");
  // 動いたリンクにはフォーカス表示がある。撮った範囲から外れただけなので、不適合ではなく要確認にする。
  assert.deepEqual(visible.filter((f) => f.selector === "#slide").map((f) => f.severity), ["review"]);
  // 動かないリンクは、これまでどおり。表示があれば指摘せず、なければ不適合にする。
  assert.ok(!visible.some((f) => f.selector === "#still"));
  assert.deepEqual(visible.filter((f) => f.selector === "#no-ring").map((f) => f.severity), ["fail"]);
});

test("見た目: 宣言のない動きを、画面の撮り比べから見つける", async () => {
  const result = await checkPresentation({ url: fixture("motion-bad.html") });
  const moving = result.findings.filter((f) => f.sc.id === "2.2.2");
  // スクリプトが書き換え続ける部分は、撮り比べで見つかる。
  const ticker = moving.find((f) => f.selector === "#ticker");
  assert.equal(ticker?.severity, "review");
  assert.equal(ticker?.details?.detectedBy, "frames");
  // CSS のアニメーションは宣言から見つかり、撮り比べの側では重ねて報告しない。
  assert.deepEqual(moving.filter((f) => f.selector === "#spinner").map((f) => f.details?.detectedBy), ["declared"]);
  assert.ok(!moving.some((f) => f.selector === "#still"));

  // 呼び出すときに撮り比べを省くと、宣言のある動きだけを報告し、省いたことを知らせる。
  const skipped = await checkPresentation({ url: fixture("motion-bad.html"), motion: false });
  assert.deepEqual(skipped.findings.filter((f) => f.sc.id === "2.2.2").map((f) => f.selector), ["#spinner"]);
  assert.ok(skipped.notes?.some((note) => /撮り比べは行っていません/.test(note)));

  // 動きのないページでは、何も報告しない。
  const quiet = await checkPresentation({ url: fixture("good.html") });
  assert.ok(!quiet.findings.some((f) => f.sc.id === "2.2.2"));
});

test("見た目: 撮り比べの間に変わらない、数秒おきのカルーセルの切り替わりを、要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("carousel-slow.html") });
  const moving = result.findings.filter((f) => f.sc.id === "2.2.2");
  assert.deepEqual(moving.map((f) => [f.severity, f.selector, f.details?.detectedBy]), [["review", "#slides", "switches"]]);
  assert.ok((moving[0]?.details?.intervalMs as number) >= 3500 && (moving[0]?.details?.intervalMs as number) <= 4500);
  assert.deepEqual(moving[0]?.details?.controls, ["前へ", "次へ"]);
});

test("見た目: 1 秒に 1 回だけ書き換わるカウントダウンを、書き換わる時刻がいつでも、5 回続けて見つける", async () => {
  // 書き換わる時刻が撮り比べの端に重なる場合 (0、20、980) と、中ほどに来る場合 (500) を、書き換え方を変えながら試す。
  const runs = [
    { phase: 0, by: "interval" },
    { phase: 20, by: "timeout" },
    { phase: 500, by: "frame" },
    { phase: 980, by: "interval" },
    { phase: 0, by: "frame" },
  ];
  for (const { phase, by } of runs) {
    const result = await checkPresentation({ url: `${fixture("countdown-bad.html")}?phase=${phase}&by=${by}` });
    const moving = result.findings.filter((f) => f.sc.id === "2.2.2");
    assert.deepEqual(moving.map((f) => [f.severity, f.selector, f.details?.detectedBy, f.details?.repeated]), [["review", "#left", "frames", true]], `phase=${phase} by=${by}`);
    assert.match(moving[0]!.message, /変わり続けています/);
    assert.ok(result.checked.includes("2.2.2"));
  }
});

test("見た目: 撮る間隔の約数にあたる速さの点滅も、撮り比べで見つける", async () => {
  // 50 ミリ秒ごとと 100 ミリ秒ごとに色が入れ替わる。撮る間隔がすべて 100 ミリ秒の倍数だったときは、どの 1 枚でも同じ色に写っていた。
  for (const every of [50, 100, 50]) {
    const result = await checkPresentation({ url: `${fixture("motion-fast-blink.html")}?every=${every}` });
    const moving = result.findings.filter((f) => f.sc.id === "2.2.2");
    assert.deepEqual(moving.map((f) => [f.severity, f.selector, f.details?.detectedBy, f.details?.repeated]), [["review", "#lamp", "frames", true]], `every=${every}`);
  }
});

test("見た目: 5 秒を過ぎたあとに 1 回だけ変わった内容は、変わり続けているとは報告しない", async () => {
  for (let run = 0; run < 2; run++) {
    const result = await checkPresentation({ url: fixture("motion-once-late.html") });
    const moving = result.findings.filter((f) => f.sc.id === "2.2.2");
    assert.deepEqual(moving.map((f) => [f.severity, f.selector, f.details?.detectedBy, f.details?.repeated]), [["review", "#notice", "frames", false]], `run=${run}`);
    assert.match(moving[0]!.message, /1 回変わりました/);
    assert.doesNotMatch(moving[0]!.message, /変わり続けています/);
  }
});

test("見た目: 5 秒を過ぎたあとに変わらない内容は、撮り比べで報告しない", async () => {
  // 1 分に 1 回だけ変わる表示、3 秒で止まるカウントダウン、ホバーで変わるボタン、入力位置の印が点滅する欄。
  for (let run = 0; run < 2; run++) {
    const result = await checkPresentation({ url: fixture("motion-ok.html") });
    assert.deepEqual(result.findings.filter((f) => f.sc.id === "2.2.2"), [], `run=${run}`);
  }
});

test("見た目: 時間切れで読み込み直すページでは、止めた文書だけを見たことを補足に残す", async () => {
  const result = await checkPresentation({ url: fixture("countdown-reloads.html") });
  // 読み込み直しを止めたので、カウントダウンは 0 で止まっている。5 秒を過ぎて動いていないものは、報告しない。
  assert.deepEqual(result.findings.filter((f) => f.sc.id === "2.2.2"), []);
  assert.ok(result.notes?.some((note) => /移動は止めて、読み込んだときのページを調べました/.test(note)));
  assert.ok(result.notes?.some((note) => /読み込み直したあとに続く動きは、2.2.2 の検査に含まれていません/.test(note)));
  // 利用者が見る動きを撮れていないので、指摘がなくても 2.2.2 を調べたことにしない。
  assert.ok(!result.checked.includes("2.2.2"));
  // 移動しないページには、この補足を付けない。
  const stays = await checkPresentation({ url: fixture("motion-ok.html") });
  assert.ok(!stays.notes?.some((note) => /2.2.2 の検査に含まれていません/.test(note)));
  assert.ok(stays.checked.includes("2.2.2"));
});

test("提示: 入力欄がなくても、削除や支払いの操作があるページでは、3.3.4 を該当なしにせず判断待ちにする", async () => {
  const result = await checkPresentation({ url: fixture("saved-address-delete.html"), motion: false });
  assert.ok(!result.inapplicable?.includes("3.3.4"));
  assert.ok(result.needsJudgment?.includes("3.3.4"));
  assert.deepEqual((result.data?.consequentialActions as { name: string }[]).map((a) => a.name), ["削除"]);
  const evidence = await collectEvidence({ url: fixture("saved-address-delete.html"), criteria: ["3.3.4"], screenshot: false });
  assert.deepEqual((evidence.items[0]?.evidence.actions as { name: string }[]).map((a) => a.name), ["削除"]);

  // 「Send payment」のように、payment という名詞で書かれた支払いの操作も拾う。複数形の案内のリンクは拾わない。
  const payment = await checkPresentation({ url: fixture("send-payment.html"), motion: false });
  assert.ok(payment.needsJudgment?.includes("3.3.4"));
  assert.deepEqual((payment.data?.consequentialActions as { name: string }[]).map((a) => a.name), ["Send payment"]);

  // 操作も入力欄もないページでは、これまでどおり該当しないと推定する。
  const plain = await checkPresentation({ url: fixture("carousel-slow.html"), motion: false });
  assert.ok(plain.inapplicable?.includes("3.3.4"));
});

test("監査: 全達成基準の状態を返し、適合とは判定しない", async () => {
  const aa = await auditPage({ url: fixture("good.html") });
  // 既定の対象は WCAG 2.2。レベル AA までで 55 件ある。
  assert.equal(aa.criteria.length, 55);
  // かかった時間を、全体と検査ごとに返す。
  assert.ok(aa.durationMs > 0);
  assert.ok(aa.results.every((result) => typeof result.durationMs === "number" && result.durationMs <= aa.durationMs));
  assert.equal(aa.target, "WCAG 2.2 レベル AA");
  assert.equal(aa.conformance.verdict, "undetermined");
  assert.equal(aa.conformance.counts.fail, 0);
  const status = (id: string): string | undefined => aa.criteria.find((c) => c.id === id)?.status;
  assert.equal(status("1.4.10"), "no_issue_found");
  // タイトルや lang の値があるだけでは、内容に合っているかは分からない。判断待ちにする。
  for (const id of ["2.4.2", "3.1.1", "3.1.2"]) assert.equal(status(id), "needs_judgment", id);
  assert.equal(status("1.2.2"), "inapplicable");
  assert.equal(status("3.2.3"), "not_checked");
  assert.equal(status("2.4.11"), "no_issue_found");
  assert.equal(status("4.1.1"), undefined);
  assert.deepEqual(aa.beyondTarget, []);

  const bad = await auditPage({ url: fixture("axe-bad.html"), level: "AAA" });
  assert.equal(bad.criteria.length, 86);

  // 2.1 を対象にすると、2.2 で追加された達成基準は判定から外れ、検査したものだけを別に返す。
  const old = await auditPage({ url: fixture("good.html"), wcag: "2.1" });
  assert.equal(old.criteria.length, 50);
  assert.equal(old.target, "WCAG 2.1 レベル AA");
  assert.equal(old.criteria.find((c) => c.id === "4.1.1")?.status, "no_issue_found");
  assert.equal(old.criteria.find((c) => c.id === "2.5.8"), undefined);
  assert.ok(old.beyondTarget.some((c) => c.id === "2.4.11"));
  assert.ok(old.beyondTarget.some((c) => c.id === "2.5.8"));
  assert.equal(bad.conformance.verdict, "nonconformant");
  assert.equal(bad.criteria.find((c) => c.id === "1.1.1")?.status, "fail");
});
