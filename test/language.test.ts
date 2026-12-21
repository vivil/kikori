import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { auditPage, type AuditResult } from "../packages/core/src/web/checks/audit.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { expectedScripts, judgeLanguage, WRITTEN_IN, type LanguageSegment } from "../packages/core/src/web/language.js";
import type { CheckResult, Finding } from "../packages/core/src/types.js";
import { configure, getSettings } from "../src/config.js";

const fixtures = new URL("../../test/fixtures/", import.meta.url);
const original = getSettings();
let server: Server;
let base: string;

before(async () => {
  server = createServer((req, res) => {
    const name = new URL(req.url ?? "/", "http://x").pathname.replace(/^\//, "");
    const target = new URL(name, fixtures);
    // フィクスチャの外は出さない。`..` を含む宛先は URL の解決で外を指すので、ここで断る。
    if (!target.href.startsWith(fixtures.href)) {
      res.writeHead(404);
      res.end();
      return;
    }
    readFile(target)
      .then((body) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(body);
      })
      .catch(() => {
        res.writeHead(404);
        res.end();
      });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  base = `http://127.0.0.1:${port}/`;
  configure({ ...original, lang: "ja", allowedHosts: [`127.0.0.1:${port}`] });
});

after(() => {
  configure(original);
  server.close();
});

const language = (result: CheckResult): Finding[] => result.findings.filter((f) => f.sc.id === "3.1.1" || f.sc.id === "3.1.2");
const look = async (name: string): Promise<Finding[]> => language(await checkPresentation({ url: `${base}${name}`, motion: false }));
const status = (result: AuditResult, id: string): string | undefined => result.criteria.find((c) => c.id === id)?.status;

const JA = "本を借りるには、利用者カードが必要です。カードは、窓口で身分証明書を見せると、その日のうちに作れます。";
const EN = "You need a library card to borrow books. Bring proof of identity to the desk and the card is made the same day.";
const page = (text: string): LanguageSegment => ({ selector: "p", text });
const part = (text: string, partLang: string): LanguageSegment => ({ selector: "p", text, partLang, partSelector: "#part" });
const judge = (pageLang: string | null, segments: LanguageSegment[]): string[] => judgeLanguage({ pageLang, segments }).findings.map((f) => `${f.sc.id} ${f.severity}`);

test("lang が en なのに、文章のほとんどが日本語の文字のページを、3.1.1 の不適合として報告する", async () => {
  const found = await look("lang-en-on-japanese.html");
  assert.deepEqual(found.map((f) => `${f.sc.id} ${f.severity}`), ["3.1.1 fail"]);
  assert.equal(found[0]!.selector, "html");
  assert.match(found[0]!.message, /en/);
});

test("lang が ja なのに、文章のほとんどがラテン文字のページは、ローマ字の場合があるので 3.1.1 の要確認にとどめる", async () => {
  const found = await look("lang-ja-on-english.html");
  assert.deepEqual(found.map((f) => `${f.sc.id} ${f.severity}`), ["3.1.1 review"]);
  assert.match(found[0]!.message, /ローマ字/);
});

test("日本語のページにある、lang 属性のない英語の文章を、3.1.2 の要確認として報告する", async () => {
  const found = await look("lang-ja-english-passage.html");
  assert.deepEqual(found.map((f) => `${f.sc.id} ${f.severity} ${f.selector}`), ["3.1.2 review #unmarked", "3.1.2 review #inline"]);
  // 隣り合うインライン要素の語は、間の空白を残して数える。
  assert.equal(found[1]!.details?.text, "please return every book before the closing time");
  // 例外にあたる場合があるので、どの例外かを文面に書く。
  assert.match(found[0]!.message, /固有名詞/);
  assert.match(found[0]!.message, /専門用語/);
});

test("英語のページにある、lang 属性のない日本語の文章を、3.1.2 の要確認として報告する", async () => {
  const found = await look("lang-en-japanese-passage.html");
  assert.deepEqual(found.map((f) => `${f.sc.id} ${f.severity}`), ["3.1.2 review"]);
  assert.equal(found[0]!.selector, "#unmarked");
});

test("lang 属性が、その部分の文章の文字と合わないときは、3.1.2 に報告する。ラテン文字の文章は要確認にとどめる", async () => {
  const found = await look("lang-part-mismatch.html");
  assert.deepEqual(found.map((f) => `${f.sc.id} ${f.severity} ${f.selector}`).sort(), ["3.1.2 fail #wrong", "3.1.2 review #latin"]);
});

test("言語の指定が合っているページでは、短い英語の語、製品名、URL、コードがあっても、何も報告しない", async () => {
  assert.deepEqual(await look("lang-ja-ok.html"), []);
  assert.deepEqual(await look("lang-en-ok.html"), []);
  assert.deepEqual(await look("good.html"), []);
});

test("まとめでは、言語が合わないページの 3.1.1 が fail になり、合っているページは判断待ちのまま残る", async () => {
  const bad = await auditPage({ url: `${base}lang-en-on-japanese.html`, motion: false });
  assert.equal(status(bad, "3.1.1"), "fail");
  // ページの言語の指定が違うときは、文章を 1 つずつ 3.1.2 に挙げない。
  assert.equal(status(bad, "3.1.2"), "needs_judgment");
  const passage = await auditPage({ url: `${base}lang-ja-english-passage.html`, motion: false });
  assert.equal(status(passage, "3.1.1"), "needs_judgment");
  assert.equal(status(passage, "3.1.2"), "review");
  const ok = await auditPage({ url: `${base}lang-ja-ok.html`, motion: false });
  assert.equal(status(ok, "3.1.1"), "needs_judgment");
  assert.equal(status(ok, "3.1.2"), "needs_judgment");
});

test("同じ文字で書く言語どうしの取り違えは、機械的には決めない", () => {
  // lang が en のフランス語、lang が ja の中国語は、文字の種類からは分からない。
  assert.deepEqual(judge("en", [page("Vous avez besoin d'une carte pour emprunter des livres. Apportez une pièce d'identité au guichet.")]), []);
  assert.deepEqual(judge("ja", [page("借书需要读者证。在服务台出示身份证件，当天就可以办好读者证。开馆时间是上午九点到下午七点。星期一休息。")]), []);
  // 韓国語は漢字も使うので、lang が ko の日本語は決めない。
  assert.deepEqual(judge("ko", [page(JA)]), []);
});

test("文字の種類が決まっていない言語、文字の指定が付いた言語、分からない値は、機械的には決めない", () => {
  assert.equal(expectedScripts("zh"), null);
  assert.equal(expectedScripts("sr"), null);
  assert.equal(expectedScripts("ja-Latn"), null);
  assert.equal(expectedScripts("x-klingon"), null);
  assert.equal(expectedScripts(""), null);
  assert.deepEqual(expectedScripts("EN-us"), ["Latn"]);
  assert.deepEqual(expectedScripts("ja-JP"), ["Hani", "Hira", "Kana"]);
  assert.deepEqual(judge("zh", [page(EN)]), []);
  assert.deepEqual(judge("ja-Latn", [page(EN)]), []);
  assert.deepEqual(judge(null, [page(JA)]), []);
});

test("文章が少ないページは、機械的には決めない", () => {
  assert.deepEqual(judge("en", [page("図書館の利用案内")]), []);
  assert.deepEqual(judge("ja", [page("Using the library")]), []);
  // 合わない文字が 50 文字に届かなければ、割合が 90% でも決めない。
  assert.deepEqual(judge("en", [page(`${"図書館の利用案内".repeat(6).slice(0, 45)} abcde`)]), []);
});

test("ほかの文字での書き方が知られている言語は、ラテン文字で書く言語でも、機械的には決めない", () => {
  // キリル文字のルーマニア語、漢字のベトナム語、アラビア文字のインドネシア語、スワヒリ語、トルコ語、バイバイン文字のタガログ語がある。
  for (const language of ["ro", "vi", "id", "sw", "tr", "tl"]) assert.equal(expectedScripts(language), null, language);
  assert.deepEqual(judge("ro", [page("Пентру а ымпрумута кэрць авець невое де ун пермис. Пермисул се фаче ын ачеяшь зи ла гишеу.")]), []);
  assert.deepEqual(judge("vi", [page(JA.repeat(2))]), []);
  // 表にある言語は、これまでどおり決める。
  assert.deepEqual(judge("de", [page(JA.repeat(2))]), ["3.1.1 fail"]);
});

test("別の lang 属性が付いた部分が文章の大半を占めるときは、3.1.1 の不適合にしない", () => {
  // html の lang が en で、本文は lang が en-US の部分にある。lang のない日本語は、3.1.2 の要確認になる。
  const found = judge("en", [page(JA.repeat(2)), part(EN.repeat(20), "en-US")]);
  // 分母に入れる部分がなければ、同じ文章で不適合になる。
  assert.deepEqual(judge("en", [page(JA.repeat(2))]), ["3.1.1 fail"]);
  assert.deepEqual(found, ["3.1.2 review"]);
});

test("固有名詞の並びや、数語の英語は、3.1.2 に挙げない", () => {
  const ja = (text: string): string[] => judge("ja", [page(JA), page(text)]);
  assert.deepEqual(ja("対応するブラウザは Google Chrome, Mozilla Firefox, Microsoft Edge, Apple Safari, Opera, Vivaldi, Brave です。"), []);
  assert.deepEqual(ja("Copyright © 2026 Example City Library. All rights reserved."), []);
  assert.deepEqual(ja("標語は Think different です。"), []);
  assert.deepEqual(ja("くわしくは https://library.example.com/guide/how-to-borrow-books-and-return-them-on-time を見てください。"), []);
  // 文章の途中にある英語の文も、まとまった長さがあれば挙げる。
  assert.deepEqual(ja("館長は the library belongs to everyone who lives or works in this city と述べました。"), ["3.1.2 review"]);
  const en = (text: string): string[] => judge("en", [page(EN), page(text)]);
  assert.deepEqual(en("Speakers: 山田太郎, 鈴木花子, 佐藤健 and 田中実."), []);
  // 名前や住所は長く並んでも、文の終わりのしるしがないので挙げない。
  assert.deepEqual(en("Speakers: 山田太郎, 鈴木花子, 佐藤健一, 田中実里, 高橋直人, 伊藤由美, 渡辺和也, 小林美咲."), []);
  assert.deepEqual(en("Speakers: 山田太郎、鈴木花子、佐藤健一、田中実里、高橋直人、伊藤由美、渡辺和也、小林美咲"), []);
  assert.deepEqual(en("Our office: 〒100-0005 東京都千代田区丸の内一丁目九番一号 丸の内中央ビルディング三階 図書館事務局"), []);
  // 句点のある文は挙げる。
  assert.deepEqual(en("The sign reads 本を借りるには、利用者カードが必要です。カードは、窓口で身分証明書を見せると作れます。"), ["3.1.2 review"]);
  // 読点で区切って並べた用語は、8 語以上あっても挙げない。
  assert.deepEqual(ja("対応する形式は json, yaml, toml, xml, csv, tsv, ini, markdown です。"), []);
  assert.deepEqual(ja("指定できるのは font-size, line-height, letter-spacing, word-spacing, text-align, text-indent, color, margin, padding です。"), []);
  // 読点のある文は、項目の並びとはみなさない。
  assert.deepEqual(ja("案内には if you lose your card, tell the desk and we will make a new one for you とあります。"), ["3.1.2 review"]);
  // 区切りなしに並べた 8 語以上の小文字の用語は、文章と見分けられない。要確認になり、文面が例外を示す。
  assert.deepEqual(ja("対応する形式は json yaml toml xml csv tsv ini markdown です。"), ["3.1.2 review"]);
});

test("lang 属性のない文章を挙げるときは、同じ文字で書く別の言語を調べていないことを、文面と notes に書く", () => {
  const result = judgeLanguage({ pageLang: "ja", segments: [page(JA), page(EN)] });
  assert.equal(result.findings.length, 1);
  assert.match(result.findings[0]!.message, /collect_evidence/);
  assert.equal(result.notes.length, 1);
  assert.match(result.notes[0]!, /collect_evidence/);
  // 何も挙げないときは、notes も出さない。
  assert.deepEqual(judgeLanguage({ pageLang: "ja", segments: [page(JA)] }).notes, []);
});

test("挙げる文章が多いときは、先頭の数件に絞り、絞ったことを書き添える", () => {
  const result = judgeLanguage({ pageLang: "ja", segments: [page(JA.repeat(10)), ...Array.from({ length: 8 }, (_, i) => ({ selector: `#p${i}`, text: EN }))] });
  assert.equal(result.findings.length, 5);
  assert.equal(result.notes.length, 2);
  assert.match(result.notes.join("\n"), /8 件/);
});

test("言語と文字の対応は、ブラウザや Node が持つ CLDR の対応と食い違わない", () => {
  const cldr: Record<string, string[]> = { Jpan: ["Hani", "Hira", "Kana"], Kore: ["Hang", "Hani"] };
  for (const [language, scripts] of Object.entries(WRITTEN_IN)) {
    const likely = new Intl.Locale(language).maximize().script ?? "";
    assert.deepEqual([...scripts].sort(), [...(cldr[likely] ?? [likely])].sort(), language);
  }
});
