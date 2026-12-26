import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { COVERS, auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkPresentation, renderSkippedContent, restoreSkippedContent } from "../packages/core/src/web/checks/presentation.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { NotHtmlPageError, withPage } from "../packages/core/src/web/page.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { fixture, fixtures, linesOf, of, result, serveFiles, severities, severityAndSelector, shown, sizesOf, viewport } from "./helpers/support.js";

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

// --- 呼び出し側の変更 3: shadow root の中のメディアがあれば、1.2 と 1.4.7 を該当なしと推定しない ---

const MEDIA_CRITERIA = ["1.2.1", "1.2.2", "1.2.3", "1.2.4", "1.2.5", "1.2.6", "1.2.7", "1.2.8", "1.2.9", "1.4.7"];

const foreignInput = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100" lang="en"><text y="20">Search</text><foreignObject x="0" y="30" width="200" height="40"><div xmlns="http://www.w3.org/1999/xhtml"><input type="text" placeholder="Search"/></div></foreignObject></svg>`;

const plainSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100" lang="en"><text y="20">Hello</text></svg>`;

// --- H-13: 画像やアイコンを囲むインラインのリンク ---

test("2.5.5: 画像やアイコンを囲むインラインのリンクは、中の画像の箱も合わせて測る", async () => {
  const result = await checkPresentation({ url: fixture("a5e-image-links.html") });
  for (const selector of ["#s1", "#s2", "#s3"]) {
    assert.deepEqual(sizesOf(result, "2.5.5", selector), [], `${selector} の 2.5.5`);
    assert.deepEqual(sizesOf(result, "2.5.8", selector), [], `${selector} の 2.5.8`);
  }
  // 16 × 16 の画像のリンクは、これまでどおり不適合。
  const small = sizesOf(result, "2.5.5", "#small");
  assert.deepEqual(small.map(({ severity, doubt, width }) => [severity, doubt, width]), [["fail", undefined, 16]]);
});

// --- M-54: 2.5.5 の Inline の例外に、行の高さの条件はない ---

test("2.5.5: 文の中のリンクは、行より高くても Inline の例外にあたる。2.5.8 では、これまでどおり測る", async () => {
  const result = await checkPresentation({ url: fixture("a5e-inline-sentence.html") });
  for (const selector of ["#prev", "#next"]) {
    assert.deepEqual(sizesOf(result, "2.5.5", selector), [], `${selector} の 2.5.5`);
    // 2.5.8 の Inline の例外は、行の高さに縛られたものだけ。並んだ 2 つの小さいリンクは、間隔も足りない。
    assert.deepEqual(severities(result, "2.5.8", selector), ["fail"], `${selector} の 2.5.8`);
  }
});

test("2.5.5: 文の中のボタンは、文の中にあるかを機械では決めきれないので要確認にする。自分のラベルしかないチェックボックスは不適合のまま", async () => {
  const result = await checkPresentation({ url: fixture("a5e-inline-sentence.html") });
  assert.deepEqual(sizesOf(result, "2.5.5", "#go"), [{ severity: "review", doubt: "inline", width: 16, height: 40 }]);
  assert.deepEqual(severities(result, "2.5.5", "#check"), ["fail"]);
});

test("M-11: 無効な部品と pointer-events: none は測らず、aria-disabled は要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("a6-disabled-targets.html") });
  const size = result.findings.filter((f) => f.sc.id === "2.5.5" || f.sc.id === "2.5.8");
  assert.ok(!size.some((f) => f.selector === "#off" || f.selector === "#none" || f.selector === "#dead"));
  const aria = size.filter((f) => f.selector === "#aria");
  assert.ok(aria.every((f) => f.severity === "review"), JSON.stringify(aria));
  assert.ok(size.some((f) => f.selector === "#real" && f.sc.id === "2.5.5" && f.severity === "fail"));
  assert.ok(!size.some((f) => f.selector === "#real" && f.sc.id === "2.5.8" && f.severity === "fail"));
});

test("B-1: aria-disabled の小さいターゲットは 2.5.8 で要確認にし、有効な隣は不適合にしない", async () => {
  const result = await checkPresentation({ url: fixture("a6-adjacent-targets.html") });
  const minimum = result.findings.filter((f) => f.sc.id === "2.5.8");
  assert.ok(!minimum.some((f) => f.selector === "#ok"), JSON.stringify(minimum.map((f) => [f.selector, f.severity])));
  const off = minimum.filter((f) => f.selector === "#off");
  assert.equal(off.length, 1, JSON.stringify(minimum.map((f) => [f.selector, f.severity, f.details?.doubt])));
  assert.equal(off[0]!.severity, "review");
  assert.equal(off[0]!.details?.doubt, "inactive");
});

test("M-45: 読み込めないループのメディアを、3 秒を超えて鳴る不適合にしない", async () => {
  const result = await checkPresentation({ url: fixture("a6-broken-loop-audio.html"), motion: false });
  const audio = result.findings.filter((f) => f.sc.id === "1.4.2");
  assert.deepEqual(audio.map((f) => f.severity), ["review"], JSON.stringify(audio));
  assert.match(audio[0]?.message ?? "", /読み込めていません/);
});

test("M-09: iframe の中の自動再生とフォームで、1.4.2 を調べたことや 3.3.x の該当なしにしない", async () => {
  const result = await checkPresentation({ url: fixture("a6-iframe-page.html") });
  assert.ok(!result.checked.includes("1.4.2"));
  for (const id of ["3.3.1", "3.3.2", "3.3.3", "3.3.5"]) assert.ok(!result.inapplicable?.includes(id), id);
});

test("M-26: motion: false で画面を撮り比べなかったときは、2.2.2 を checked にしない", async () => {
  const result = await checkPresentation({ url: fixture("a6-plain-page.html"), motion: false });
  assert.ok(!result.checked.includes("2.2.2"), JSON.stringify(result.checked));
  assert.ok(result.notes?.some((note) => note.includes("motion に false") && note.includes("2.2.2 は確かめたことにしていません")), JSON.stringify(result.notes));
});

test("M-34: 画像やアイコンだけの「削除」「支払い」のボタンを、3.3.4 の候補にする", async () => {
  const result = await checkPresentation({ url: fixture("a6-icon-delete.html"), motion: false });
  const actions = (result.data?.consequentialActions as { selector: string; name: string }[] | undefined) ?? [];
  const names = actions.map((action) => action.name).sort();
  assert.deepEqual(names, ["Delete", "削除", "支払いを確定"], JSON.stringify(actions));
  assert.ok(result.needsJudgment?.includes("3.3.4"), JSON.stringify(result.needsJudgment));
});

test("R4-08: presentation が返しうる達成基準は、すべて COVERS に挙げてある", async () => {
  const ids = new Set<string>();
  for (const name of ["a7-carousel.html", "a7-active-small-target.html", "a6-iframe-page.html", "autoplay-bad.html"]) {
    const result = await checkPresentation({ url: fixture(name), motion: false });
    for (const id of [...result.checked, ...(result.inapplicable ?? []), ...(result.needsJudgment ?? []), ...result.findings.map((f) => f.sc.id)]) ids.add(id);
  }
  // writing.ts と purpose が判断を求める達成基準も、presentation の結果に入る。
  for (const id of ["2.4.10", "3.1.3", "3.1.4", "3.1.5", "1.3.6"]) ids.add(id);
  const missing = [...ids].filter((id) => !COVERS.presentation!.includes(id));
  assert.deepEqual(missing, []);
});

test("R4-14: aria-disabled の大きな部品は、小さな部品と同じ機能の、大きさを満たす部品に数えない", async () => {
  const result = await checkPresentation({ url: fixture("a7-active-small-target.html"), motion: false });
  assert.ok(of(result, "2.5.5", "#small").some((f) => f.severity === "fail"), shown(result, "2.5.5"));
});

test("R4-15: この文書のメディアで 1.4.2 を調べても、iframe の中を見ていないことを残す", async () => {
  const result = await checkPresentation({ url: fixture("a7-audio-and-frame.html"), motion: false });
  assert.ok(result.checked.includes("1.4.2"), JSON.stringify(result.checked));
  assert.ok((result.unexamined ?? []).some((gap) => gap.id === "1.4.2"), JSON.stringify(result.unexamined));
});

test("B-2: SVG 文書 (foreignObject の入力欄を含む) では、表示の検査が原因不明の例外ではなく、HTML ではないことを伝えて止まる", async () => {
  await serveFiles({ "/fo.svg": ["image/svg+xml", foreignInput], "/plain.svg": ["image/svg+xml", plainSvg] }, async (origin) => {
    for (const path of ["/fo.svg", "/plain.svg"]) {
      await assert.rejects(checkPresentation({ url: `${origin}${path}` }), (error: unknown) => error instanceof NotHtmlPageError && error.contentType === "image/svg+xml", path);
    }
    // 監査の全体は、不適合を出さずに最後まで終わり、ページの中の処理の失敗 (failed) も残さない。
    const result = await auditPage({ url: `${origin}/fo.svg`, level: "AA", motion: false });
    assert.equal(result.summary.fail, 0);
    assert.deepEqual((result.incomplete ?? []).filter((item) => item.reason === "failed"), [], JSON.stringify(result.incomplete));
  });
});

test("1.3.5: 語をつないだ名前の欄も、利用者の情報の欄として見分ける", async () => {
  const result = await checkPresentation({ url: fixture("a9-purpose-compounds.html"), motion: false });
  const hints = Object.fromEntries(result.findings.filter((f) => f.sc.id === "1.3.5").map((f) => [f.selector.slice(1), f.details?.hint]));
  assert.deepEqual(hints, {
    forename: "name",
    signed: "name",
    profileName: "name",
    typed: "name",
    telno: "tel",
    telefon: "tel",
    usertel: "tel",
    eMail: "email",
    eMailAddress: "email",
    logIn: "username",
    txtccnumber: "cc-number",
  });
});

// --- 2.5.5 と 2.5.8: 文書の外に出したスキップリンク ---

test("2.5.5 / 2.5.8: 文書の左端や上端より外に出したリンクは、ターゲットにも隣の部品にも数えない", async () => {
  const result = await checkPresentation({ url: fixture("a2-pres-offscreen.html"), motion: false });
  for (const selector of ["#skip-main", "#skip-nav", "#top-jump", "#top-foot"]) {
    assert.deepEqual(severities(result, "2.5.5", selector), [], `${selector} の 2.5.5`);
    assert.deepEqual(severities(result, "2.5.8", selector), [], `${selector} の 2.5.8`);
  }
  // 見えている小さいリンクは、これまでどおり不適合。
  assert.deepEqual(severities(result, "2.5.5", "#tiny"), ["fail"]);
  assert.deepEqual(severities(result, "2.5.8", "#tiny"), ["fail"]);
  assert.deepEqual(severities(result, "2.5.8", "#tiny-next"), ["fail"]);
});

test("2.5.8: overflow: hidden の外にあって見えないリンクは、ターゲットにも隣の部品にも数えない", async () => {
  const result = await checkPresentation({ url: fixture("hi-pres-carousel.html") });
  // カルーセルの 2 枚目と 3 枚目のリンクは、トラックの外にあって押せない。
  for (const selector of ["#s2a", "#s2b", "#s3a", "#s3b"]) {
    assert.deepEqual(sizesOf(result, "2.5.8", selector), [], `${selector} の 2.5.8`);
    assert.deepEqual(sizesOf(result, "2.5.5", selector), [], `${selector} の 2.5.5`);
  }
  // 次へのボタンは小さいが、近くにあるのは見えないリンクだけなので、間隔の例外にあたる。
  assert.deepEqual(sizesOf(result, "2.5.8", "#next"), []);
  // 大きさだけを見る 2.5.5 では、これまでどおり不適合。
  assert.deepEqual(sizesOf(result, "2.5.5", "#next").map(({ severity }) => severity), ["fail"]);
});

test("2.5.8: 見えている小さいターゲットが並んでいれば、これまでどおり不適合にする", async () => {
  const result = await checkPresentation({ url: fixture("hi-pres-carousel.html") });
  // 見えている 2 つのボタン。
  for (const selector of ["#pair-a", "#pair-b"]) assert.deepEqual(sizesOf(result, "2.5.8", selector).map(({ severity }) => severity), ["fail"], selector);
  // 絶対配置のリンクは、包含ブロックでない overflow: hidden の箱には切り取られない。
  for (const selector of ["#esc-a", "#esc-b"]) assert.deepEqual(sizesOf(result, "2.5.8", selector).map(({ severity }) => severity), ["fail"], selector);
  // body の overflow: hidden はビューポートに移り、ページは内側の箱でスクロールする。下のほうのリンクにも届く。
  for (const selector of ["#deep-a", "#deep-b"]) assert.deepEqual(sizesOf(result, "2.5.8", selector).map(({ severity }) => severity), ["fail"], selector);
});

test("2.5.5: 一部だけが見えるターゲットは、見えている部分で測り、切り取りのせいで足りないなら要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("hi-pres-carousel.html") });
  assert.deepEqual(sizesOf(result, "2.5.5", "#peek"), [{ severity: "review", doubt: "clipped", width: 10, height: 44 }]);
  // 端数のある大きさの箱にぴったり収まるリンクは、切り取られていない。
  assert.deepEqual(sizesOf(result, "2.5.5", "#card-link"), []);
});

test("2.5.8: 文章の中の inline-block や inline-flex のリンクも、行の高さに収まれば Inline の例外にあたる", async () => {
  const result = await checkPresentation({ url: fixture("hi-pres-inline-block.html") });
  // 脚注の参照番号 (sup の中の inline-block) と、アイコンを添えた inline-flex のリンク。
  // #cjk-ref は line-height: normal の行にあり、書体の行の高さは文字の大きさの 1.2 倍を超える。
  for (const selector of ["#r1", "#r2", "#docs", "#cjk-ref"]) {
    assert.deepEqual(sizesOf(result, "2.5.8", selector).filter(({ severity }) => severity === "fail"), [], `${selector} の 2.5.8`);
    assert.deepEqual(sizesOf(result, "2.5.5", selector), [], `${selector} の 2.5.5`);
  }
});

test("2.5.5: 文章の中のリンクは、行より高い inline-block でも Inline の例外にあたる。ボタンは、文の中にあるかを決めきれないので要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("hi-pres-inline-block.html") });
  // 2.5.5 の Inline の例外は「文や文章の塊の中にある」ことだけを求め、行の高さの条件は 2.5.8 にしかない。
  assert.deepEqual(sizesOf(result, "2.5.5", "#tall-link"), []);
  assert.deepEqual(sizesOf(result, "2.5.5", "#tall"), [{ severity: "review", doubt: "inline", width: 16, height: 40 }]);
});

test("2.5.5: 自分のラベルの文字しかないチェックボックスは文章の中とみなさない。項目の隣のボタンは要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("hi-pres-inline-block.html") });
  // チェックボックスの押せる範囲は、ラベルと合わせて測る。
  assert.deepEqual(sizesOf(result, "2.5.5", "#check").map(({ severity, doubt }) => [severity, doubt]), [["fail", undefined]]);
  assert.deepEqual(sizesOf(result, "2.5.5", "#remove"), [{ severity: "review", doubt: "inline", width: 16, height: 16 }]);
});

test("L3-5: display: contents の祖先は箱を持たないので、切り取りにも包含にも数えない", async () => {
  const targets = await checkPresentation({ url: fixture("lo3-contents-target.html") });
  for (const selector of ["#c1", "#c2"]) {
    assert.deepEqual(
      targets.findings.filter((f) => f.sc.id === "2.5.8" && f.selector === selector).map((f) => f.severity),
      ["fail"],
      selector,
    );
  }
  const reflow = await checkReflow({ url: fixture("lo3-contents-reflow.html") });
  const wide = reflow.findings.filter((f) => f.sc.id === "1.4.10" && f.selector === "#wide");
  assert.deepEqual(
    wide.map((f) => f.severity),
    ["fail"],
  );
});

// --- 2.5.8: キーボードでスクロールするためだけにフォーカスできる領域 ---

test("2.5.8: キーボードでスクロールするための tabindex の領域は、ターゲットにも隣の部品にも数えない", async () => {
  const result = await checkPresentation({ url: fixture("md2-target-scroll-region.html") });
  for (const selector of ["#copy-pre", "#copy-code", "#copy-div"]) assert.deepEqual(severities(result, "2.5.8", selector), [], `${selector} の 2.5.8`);
  for (const selector of ["#code", "#inline-code", "#region"]) {
    assert.deepEqual(severities(result, "2.5.8", selector), [], `${selector} の 2.5.8`);
    assert.deepEqual(severities(result, "2.5.5", selector), [], `${selector} の 2.5.5`);
  }
});

test("2.5.8: 役割か処理のある、スクロールする部品は、これまでどおり隣の部品に数える", async () => {
  const result = await checkPresentation({ url: fixture("md2-target-scroll-region.html") });
  assert.deepEqual(severities(result, "2.5.8", "#near-list"), ["fail"]);
  assert.deepEqual(severities(result, "2.5.8", "#near-click"), ["fail"]);
});

// --- 2.5.5、2.5.8: 疑似要素で広げた押せる範囲 ---

test("2.5.5: 疑似要素で 44 × 44px に広げたボタンと、カード全体に広げたリンクは、指摘しない", async () => {
  const result = await checkPresentation({ url: fixture("md2-target-pseudo.html") });
  for (const selector of ["#big-a", "#big-b", "#stretched"]) {
    assert.deepEqual(sizesOf(result, "2.5.5", selector), [], `${selector} の 2.5.5`);
    assert.deepEqual(sizesOf(result, "2.5.8", selector), [], `${selector} の 2.5.8`);
  }
});

test("2.5.8: 疑似要素で 24 × 24px 以上に広げたボタンは、隣が近くても指摘しない。2.5.5 では広げた大きさで測る", async () => {
  const result = await checkPresentation({ url: fixture("md2-target-pseudo.html") });
  assert.deepEqual(sizesOf(result, "2.5.8", "#corner"), []);
  assert.deepEqual(sizesOf(result, "2.5.5", "#corner"), [{ severity: "fail", doubt: undefined, width: 30, height: 30 }]);
});

test("2.5.8: pointer-events: none の疑似要素は押せる範囲に入れない", async () => {
  const result = await checkPresentation({ url: fixture("md2-target-pseudo.html") });
  for (const selector of ["#ghost-a", "#ghost-b"]) {
    assert.deepEqual(severities(result, "2.5.8", selector), ["fail"], `${selector} の 2.5.8`);
    assert.deepEqual(severities(result, "2.5.5", selector), ["fail"], `${selector} の 2.5.5`);
  }
});

test("2.5.5: 画面の外にあり、疑似要素の範囲を確かめられないターゲットは、要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("md2-target-pseudo.html") });
  for (const selector of ["#far-a", "#far-b"]) assert.deepEqual(sizesOf(result, "2.5.5", selector).map(({ severity, doubt }) => [severity, doubt]), [["review", "pseudo-element"]], selector);
});

// --- 2.5.5、2.5.8: contain: paint の祖先 ---

test("2.5.8: contain: paint の箱の外にあって見えないリンクは、ターゲットにも隣の部品にも数えない", async () => {
  const result = await checkPresentation({ url: fixture("md2-target-contain.html") });
  for (const selector of ["#s2a", "#s2b"]) {
    assert.deepEqual(sizesOf(result, "2.5.8", selector), [], `${selector} の 2.5.8`);
    assert.deepEqual(sizesOf(result, "2.5.5", selector), [], `${selector} の 2.5.5`);
  }
  assert.deepEqual(sizesOf(result, "2.5.8", "#next"), []);
});

test("2.5.5: contain: paint の箱に一部を切り取られたターゲットは、見えている部分で測って要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("md2-target-contain.html") });
  assert.deepEqual(sizesOf(result, "2.5.5", "#peek"), [{ severity: "review", doubt: "clipped", width: 30, height: 44 }]);
});

test("2.5.5: transform で中央に寄せた疑似要素や、位置を指定しない疑似要素で広げたターゲットは、不適合にしない", async () => {
  const result = await checkPresentation({ url: fixture("md2-target-pseudo.html") });
  // transform のかかった疑似要素の範囲は、確かめられないので要確認にする。
  assert.deepEqual(sizesOf(result, "2.5.5", "#centred").map(({ severity, doubt }) => [severity, doubt]), [["review", "pseudo-element"]]);
  for (const selector of ["#centred", "#static-hit"]) {
    assert.deepEqual(sizesOf(result, "2.5.5", selector).filter(({ severity }) => severity === "fail"), [], `${selector} の 2.5.5`);
    assert.deepEqual(sizesOf(result, "2.5.8", selector).filter(({ severity }) => severity === "fail"), [], `${selector} の 2.5.8`);
  }
});

describe("実験的な機能を有効にしたとき: flashes, media", () => {
  before(() => setWebSettings({ ...original, experimental: ["flashes", "media"] }));
  after(() => setWebSettings(original));

test("開いた shadow root の中の動画があれば、1.2 と 1.4.7 を該当なしと推定しない (media を有効にしないときも)", async () => {
  for (const experimental of [["flashes", "media"], []] as ReturnType<typeof getWebSettings>["experimental"][]) {
    setWebSettings({ ...original, experimental });
    try {
      const result = await checkPresentation({ url: fixture("a5h-media-shadow.html"), motion: false });
      assert.deepEqual((result.inapplicable ?? []).filter((id) => MEDIA_CRITERIA.includes(id)), [], experimental.join(","));
    } finally {
      setWebSettings({ ...original, experimental: ["flashes", "media"] });
    }
  }
});

test("閉じた shadow root の中の動画を media の検査が数えたら、1.2 と 1.4.7 を該当なしと推定しない", async () => {
  const result = await checkPresentation({ url: fixture("a5h-media-closed.html"), motion: false });
  assert.deepEqual((result.inapplicable ?? []).filter((id) => MEDIA_CRITERIA.includes(id)), []);
});

test("1.4.2: shadow root の中で自動で鳴る音声を見つけ、同じ shadow root の中のボタンも止める手段の候補に数える", async () => {
  const result = await checkPresentation({ url: fixture("a5h-autoplay-shadow.html"), motion: false });
  const audio = of(result, "1.4.2");
  assert.deepEqual(severityAndSelector(audio), ["review #radio >> audio"]);
  assert.equal(audio[0]?.details?.pageHasButtons, true);
});
});

describe("実験的な機能を有効にしたとき: states, extra-reviews, ja-reading, time-limits", () => {
  before(() => setWebSettings({ ...original, experimental: ["states", "extra-reviews", "ja-reading", "time-limits"] }));
  after(() => setWebSettings(original));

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

test("L-content-visibility: content-visibility: auto の箱が切り取るターゲットは、見えている部分で測る", async () => {
  const result = await checkPresentation({ url: fixture("a8-l2-content-visibility.html"), motion: false });
  const cut = result.findings.find((f) => f.sc.id === "2.5.5" && f.selector === "#cut");
  assert.ok(cut, JSON.stringify(result.findings.map((f) => [f.sc.id, f.selector, f.details])));
  assert.equal(cut.severity, "review");
  assert.equal(cut.details?.doubt, "clipped");
});

test("1.3.5: 見える欄がチェックボックス、ラジオボタン、送信ボタンだけなら、1.3.5 を確かめたことにしない", async () => {
  const result = await checkPresentation({ url: fixture("a8-l8-135-no-text-fields.html"), motion: false });
  assert.ok(!result.checked.includes("1.3.5"), JSON.stringify(result.checked));
});
});

describe("実験的な機能を有効にしたとき: states", () => {
  before(() => setWebSettings({ ...original, experimental: ["states"] }));
  after(() => setWebSettings(original));

test("2.5.5 と 2.5.8: 画面の外の content-visibility: auto の区分も、着いたときの配置で測る", async () => {
  const result = await checkPresentation({ url: fixture("a9-content-visibility-below.html"), motion: false });
  const at = (sc: string) => result.findings.filter((f) => f.sc.id === sc).map((f) => f.selector).sort();
  // 仮の高さ (100px) の外にある小さなボタンも見落とさない。大きなボタンは、重なっているとは数えない。
  assert.deepEqual(at("2.5.5"), ["#small-1", "#small-2"]);
  assert.deepEqual(at("2.5.8").filter((selector) => selector.startsWith("#big")), []);
});

test("2.5.5: 測るために変えた指定は、元に戻す", async () => {
  const style = await withPage({ url: fixture("a9-content-visibility-below.html"), viewport: viewport }, async (page) => {
    const read = () => page.evaluate(() => [...document.querySelectorAll(".lazy")].map((el) => [el.getAttribute("style"), getComputedStyle(el).contentVisibility]));
    const first = await read();
    const { renderSkippedContent, restoreSkippedContent } = await import("../packages/core/src/web/checks/presentation.js");
    await page.evaluate(renderSkippedContent);
    const during = await read();
    await page.evaluate(restoreSkippedContent);
    return { first, during, last: await read() };
  });
  assert.deepEqual(style.first, [["color: black", "auto"], [null, "auto"], [null, "auto"]]);
  assert.ok(style.during.every(([, value]) => value === "visible"));
  assert.deepEqual(style.last.map(([attribute, value]) => [attribute?.replace(/;$/, "") ?? null, value]), style.first);
});

test("1.3.5: 読み込んだときに見えない欄があれば、確かめたことにせず、そのことを伝える", async () => {
  const result = await checkPresentation({ url: fixture("a9-purpose-hidden.html"), motion: false });
  assert.deepEqual(result.findings.filter((f) => f.sc.id === "1.3.5"), []);
  assert.ok(!result.checked.includes("1.3.5"));
  const gap = result.unexamined?.find((each) => each.id === "1.3.5");
  assert.match(gap?.what ?? "", /ほかに 2 個/);
});

test("1.3.5: 語のつなぎ方が違っても、欄の目的を取り違えない", async () => {
  const result = await checkPresentation({ url: fixture("a9-purpose-names.html"), motion: false });
  const hints = Object.fromEntries(result.findings.filter((f) => f.sc.id === "1.3.5").map((f) => [f.selector, f.details?.["hint"]]));
  assert.deepEqual(hints, { "#a1": "username", "#a2": "username", "#a3": "username", "#a4": "username", "#b1": "email", "#b2": "email", "#c1": "cc-number", "#d1": "name" });
});

test("2.5.8: 描いていない区分を測る間も、style 属性の文字を変えない", async () => {
  const url = fixture("a9-content-visibility-attribute.html");
  const result = await checkPresentation({ url, motion: false });
  assert.deepEqual(linesOf(result, "2.5.5", "2.5.8").filter((each) => each.includes("#list")), []);
  await withPage({ url, viewport: { width: 1280, height: 720 } }, async (page) => {
    const read = () =>
      page.evaluate(() =>
        ["list", "strong", "form", "last"].map((id) => {
          const el = document.getElementById(id)!;
          return [Element.prototype.getAttribute.call(el, "style"), getComputedStyle(el).contentVisibility, getComputedStyle(el).contain, [...el.attributes].length];
        }),
      );
    const before = await read();
    await page.evaluate(renderSkippedContent);
    const during = await read();
    await page.evaluate(restoreSkippedContent);
    assert.deepEqual(during.map((each) => each[1]), ["visible", "visible", "visible", "visible"]);
    assert.equal(during[0]![0], "column-count:2");
    assert.deepEqual(await read(), before);
    assert.equal(await page.evaluate(() => document.adoptedStyleSheets.length), 0);
  });
});

test("2.5.5 と 2.5.8: ページの層の !important で描けない区分は、style 属性を書き換えず、切り取られたターゲットを不適合にしない", async () => {
  const url = fixture("a9-content-visibility-layer.html");
  const result = await checkPresentation({ url, motion: false });
  const found = linesOf(result, "2.5.5", "2.5.8");
  assert.deepEqual(found.filter((each) => each.includes("#list") || each.includes("fail")), []);
  assert.ok(found.some((each) => each.includes("review #tall")), found.join(", "));
  await withPage({ url, viewport: { width: 1280, height: 720 } }, async (page) => {
    await page.evaluate(renderSkippedContent);
    assert.equal(await page.evaluate(() => document.getElementById("list")!.getAttribute("style")), "column-count:2");
    await page.evaluate(restoreSkippedContent);
  });
});

test("1.3.5: 目的の手がかりを、属性をまたいでつなげて読まない", async () => {
  const result = await checkPresentation({ url: fixture("a9-purpose-next-attribute.html"), motion: false });
  assert.deepEqual(linesOf(result, "1.3.5"), ["1.3.5 review #type", "1.3.5 review #file", "1.3.5 review #key"]);
});
});

describe("実験的な機能を有効にしたとき: flashes", () => {
  before(() => setWebSettings({ ...original, experimental: ["flashes"] }));
  after(() => setWebSettings(original));

// --- 2.5.5 と 2.5.8: 見えないように隠したリンク (C1) ---

test("2.5.5 / 2.5.8: 見えないように切り取ったスキップリンクは、ターゲットにも隣の部品にも数えない", async () => {
  const result = await checkPresentation({ url: fixture("au-pres-skip.html"), motion: false });
  for (const selector of ["#skip", "#skip-clip-path", "#skip-in-box"]) {
    assert.deepEqual(severities(result, "2.5.5", selector), [], `${selector} の 2.5.5`);
    assert.deepEqual(severities(result, "2.5.8", selector), [], `${selector} の 2.5.8`);
  }
  // スキップリンクが隣に数えられなければ、ロゴのリンクは混み合わない。
  assert.deepEqual(severities(result, "2.5.8", "#logo"), []);
  // 見えている小さいリンクは、これまでどおり不適合。
  assert.deepEqual(severities(result, "2.5.5", "#tiny"), ["fail"]);
  assert.deepEqual(severities(result, "2.5.8", "#tiny"), ["fail"]);
});

// --- 1.4.8: 利用者が変えられる仕組み (H11) ---

test("1.4.8: 両端揃えと行の高さは、変える仕組みがあるかを確かめる要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("au-pres-text.html"), motion: false });
  const justified = of(result, "1.4.8", "#justified");
  assert.deepEqual(justified.map((f) => f.severity), ["review"]);
  assert.match(justified[0]!.message, /仕組み/);
  const tight = of(result, "1.4.8", "#tight");
  assert.deepEqual(tight.map((f) => f.severity), ["review"]);
  assert.match(tight[0]!.message, /仕組み/);
  assert.equal(tight[0]!.details?.lineHeightRatio, 1.2);
  assert.deepEqual(severities(result, "1.4.8", "#fine"), []);
  assert.ok(!result.findings.some((f) => f.sc.id === "1.4.8" && f.severity === "fail"));
});

// --- 2.5.8: 見えない入力欄とラベル (A1) ---

test("2.5.8: 見えない入力欄や見えないラベルの位置を、押せる範囲に含めない", async () => {
  const result = await checkPresentation({ url: fixture("rv-pres-hidden-input.html"), motion: false });
  // hidden の入力欄、画面の外に出した入力欄、表示しないラベル。どれも、離れた小さいリンクを混み合わせない。
  for (const selector of ["#far-a", "#far-b", "#far-c"]) assert.deepEqual(severities(result, "2.5.8", selector), [], `${selector} の 2.5.8`);
});

// --- 2.5.5 と 2.5.8: 文章の中のリンク (A2) ---

test("2.5.5: 文章の中で、em などの中に置いたリンクは、Inline の例外にあたる", async () => {
  const result = await checkPresentation({ url: fixture("rv-pres-inline.html"), motion: false });
  assert.deepEqual(severities(result, "2.5.5", "#nested"), []);
  assert.deepEqual(severities(result, "2.5.5", "#deep"), []);
  // 文章のないところに置いたリンクは、これまでどおり不適合。
  assert.deepEqual(severities(result, "2.5.5", "#lonely"), ["fail"]);
});

// --- 1.4.8: 文章の塊 (A3) ---

test("1.4.8: 行の数は、padding を除いた内容の高さで数える", async () => {
  const result = await checkPresentation({ url: fixture("rv-pres-text.html"), motion: false });
  // 1 行の段落は、padding で高くなっていても、行の高さも両端揃えも問わない。
  assert.deepEqual(severities(result, "1.4.8", "#padded"), []);
  // 1 行しかない両端揃えは、行が伸びないので問わない。
  assert.deepEqual(severities(result, "1.4.8", "#one-line"), []);
});

test("1.4.8: 1 文だけの段落は文章の塊ではないので、問わない。2 文以上なら、要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("rv-pres-text.html"), motion: false });
  assert.deepEqual(severities(result, "1.4.8", "#one-sentence"), []);
  assert.deepEqual(severities(result, "1.4.8", "#block"), ["review", "review"]);
});

test("1.4.8: 1 行の長さは、padding を除いた内容の幅で見積もる", async () => {
  const result = await checkPresentation({ url: fixture("rv-pres-text.html"), motion: false });
  assert.deepEqual(severities(result, "1.4.8", "#narrow-content"), []);
});

test("1.4.8: 文の区切りが分からない言語の段落は、不適合にせず要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("rv-pres-text.html"), motion: false });
  const thai = of(result, "1.4.8", "#thai");
  assert.deepEqual(thai.map((f) => f.severity), ["review"]);
  assert.equal(thai[0]?.details?.doubt, "sentences");
});

// --- 2.5.8: 文章の中のリンクとの間隔 (B3) ---

test("2.5.8: 文章の中のリンクのすぐ隣にある小さいボタンは、要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("rv-pres-inline-neighbour.html"), motion: false });
  const near = of(result, "2.5.8", "#tiny-near");
  assert.deepEqual(near.map((f) => [f.severity, f.details?.doubt]), [["review", "inline-neighbour"]]);
  assert.equal(near[0]?.details?.neighbour, "#inline-a");
  // 折り返したリンクは、行ごとの範囲で測る。全体を囲む箱の中でも、どの行からも離れていれば混み合わない。
  assert.deepEqual(severities(result, "2.5.8", "#tiny-gap"), []);
});

// --- 上限で切ったときの注記 (B2) ---

test("presentation: 上限で切った指摘には、注記を添える", async () => {
  const result = await checkPresentation({ url: fixture("rv-pres-many.html"), motion: false });
  const notes = (result.notes ?? []).join("\n");
  assert.equal(result.findings.filter((f) => f.sc.id === "1.3.5" && f.selector.startsWith("#mail-")).length, 15);
  assert.match(notes, /autocomplete 属性がない欄は 16 件/);
  assert.match(notes, /autocomplete の値が type と合わない欄は 16 件/);
  assert.match(notes, /プレースホルダーだけの欄は 32 件/);
  assert.match(notes, /自動で動くアニメーションは 16 件/);
});
});
