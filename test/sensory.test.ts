import assert from "node:assert/strict";
import { after, test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { setLang } from "../packages/core/src/i18n.js";
import type { CheckResult, Finding } from "../packages/core/src/types.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const of = (result: CheckResult, id: string): Finding[] => result.findings.filter((f) => f.sc.id === id);

after(() => setLang("ja"));

test("1.3.3: 感覚的な特徴に触れている文章を、要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("sensory-review.html"), motion: false });
  const found = of(result, "1.3.3");
  assert.deepEqual(
    found.map((f) => f.selector),
    ["#position", "#bare", "#triangle", "#star", "#below", "#short", "#inside", "#in-div", "#ja-corner", "#ja-link", "#ja-color"],
  );
  assert.ok(found.every((f) => f.severity === "review"));
  assert.equal(found[0]!.details?.text, "申し込むには、右のボタンを押してください。");
  assert.match(found[0]!.message, /名前でも示されているかを確認してください/);
  // 短い英数字の名前と、文章の中に入ったボタンの名前では、対象を特定できたことにしない。
  assert.equal(found.find((f) => f.selector === "#short")!.details?.text, "Press the control on the right.");
  assert.match(String(found.find((f) => f.selector === "#inside")!.details?.text), /右のボタンを押してください/);
  // 位置や色を表していない言い回しは、候補にしない。right angles、Copyright、items left、「以下の」「下記を」「ウェブ上の」「年上の」。
  for (const selector of ["#angles", "#copyright", "#left-over", "#ja-following", "#ja-on-web"]) {
    assert.ok(!found.some((f) => f.selector === selector), selector);
  }
  // 見えない文章は、候補にしない。
  assert.ok(!found.some((f) => f.selector === "#hidden"));

  const evidence = await collectEvidence({ url: fixture("sensory-review.html"), criteria: ["1.3.3"], screenshot: false });
  const candidates = evidence.items[0]!.evidence.candidates as { selector: string; text: string }[];
  assert.deepEqual(candidates.map((c) => c.selector), found.map((f) => f.selector));

  const audit = await auditPage({ url: fixture("sensory-review.html"), motion: false });
  const row = audit.criteria.find((c) => c.id === "1.3.3")!;
  assert.equal(row.status, "review");
  assert.equal(row.fail, 0);
  assert.equal(row.review, found.length);
});

test("1.3.3: 同じ文章が名前でも対象を指しているときは、要確認にしない", async () => {
  const result = await checkPresentation({ url: fixture("sensory-named.html"), motion: false });
  // #star-only を名前で指しているのは、iframe の title だけ。
  assert.deepEqual(of(result, "1.3.3"), []);

  const evidence = await collectEvidence({ url: fixture("sensory-named.html"), criteria: ["1.3.3"], screenshot: false });
  const candidates = evidence.items[0]!.evidence.candidates as { selector: string }[];
  // 判断の材料には残す。名前で特定できるかは、材料の namedTargets と見比べる。
  assert.deepEqual(candidates.map((c) => c.selector), ["#named", "#shape", "#menu", "#star-named", "#star-only", "#ja-named", "#green"]);
  const names = evidence.items[0]!.evidence.namedTargets as { name: string }[];
  assert.ok(names.some((t) => t.name === "Howdy"));
  assert.ok(names.some((t) => t.name === "Menu"));
  assert.ok(names.some((t) => t.name === "star"));
  assert.ok(names.some((t) => t.name === "送信"));

  const audit = await auditPage({ url: fixture("sensory-named.html"), motion: false });
  assert.equal(audit.criteria.find((c) => c.id === "1.3.3")?.status, "needs_judgment");
});

test("1.3.3: 感覚的な特徴に触れていないページでは、指摘を出さない", async () => {
  const result = await checkPresentation({ url: fixture("good.html"), motion: false });
  assert.deepEqual(of(result, "1.3.3"), []);
});

test("1.3.3: 英語では、確認する内容を英語で示す", async () => {
  setLang("en");
  try {
    const result = await checkPresentation({ url: fixture("sensory-review.html"), motion: false });
    const found = of(result, "1.3.3").find((f) => f.selector === "#bare")!;
    assert.match(found.message, /shape, color, size, position or sound/);
    assert.match(found.message, /check whether the target is also identified by a name/);
    assert.equal(found.details?.text, "Find the menu on the right, to navigate");
    assert.equal(found.sc.name, "Sensory Characteristics");
  } finally {
    setLang("ja");
  }
});

test("1.3.3: 材料に、部品の種類ごとの数 roleCounts を入れる", async () => {
  const evidence = await collectEvidence({ url: fixture("sensory-review.html"), criteria: ["1.3.3"], screenshot: false });
  const counts = evidence.items[0]!.evidence.roleCounts as Record<string, number>;
  // ページにあるのは、リンク 1 つ、iframe 1 つ、ボタン 2 つ。
  assert.deepEqual(counts, { link: 1, iframe: 1, button: 2 });
  assert.match(evidence.items[0]!.failWhen ?? "", /roleCounts/);
});
