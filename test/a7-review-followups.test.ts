import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkFormErrors } from "../packages/core/src/web/checks/formErrors.js";
import { checkLinkPurpose } from "../packages/core/src/web/checks/links.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { failedOnMissingElement, NotHtmlPageError, withPage } from "../packages/core/src/web/page.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const html = (body: string): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`;

/** パスごとに、内容の種類と本文を返すサーバーを立てる。 */
async function serve(pages: Record<string, [string, string]>, run: (origin: string) => Promise<void>): Promise<void> {
  const server = createServer((req, res) => {
    const found = pages[new URL(req.url ?? "/", "http://x").pathname];
    res.writeHead(found ? 200 : 404, { "content-type": found?.[0] ?? "text/plain" }).end(found?.[1] ?? "");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const svgLinks = (first: string, second: string): string =>
  html(`<main><h2>Reports</h2><svg width="200" height="60"><a href="${first}"><text x="0" y="20">more</text></a><a href="${second}"><text x="0" y="50">more</text></a></svg></main>`);

test("B-1: 同じ見出しの下で同じ行き先を指す SVG の a は、2.4.4 を要確認にする。行き先が違えば不適合のまま", async () => {
  await serve({ "/same": ["text/html", svgLinks("/report", "/report")], "/diff": ["text/html", svgLinks("/report-1", "/report-2")] }, async (origin) => {
    const same = await checkLinkPurpose({ url: `${origin}/same` });
    const sameFound = same.findings.filter((f) => f.sc.id === "2.4.4").map((f) => f.severity);
    assert.ok(sameFound.length > 0 && sameFound.every((s) => s === "review"), JSON.stringify(sameFound));
    const diff = await checkLinkPurpose({ url: `${origin}/diff` });
    const diffFound = diff.findings.filter((f) => f.sc.id === "2.4.4").map((f) => f.severity);
    assert.deepEqual(diffFound, ["fail", "fail"]);
  });
});

const foreignInput = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100" lang="en"><text y="20">Search</text><foreignObject x="0" y="30" width="200" height="40"><div xmlns="http://www.w3.org/1999/xhtml"><input type="text" placeholder="Search"/></div></foreignObject></svg>`;
const plainSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100" lang="en"><text y="20">Hello</text></svg>`;

test("B-2: SVG 文書 (foreignObject の入力欄を含む) では、表示の検査が原因不明の例外ではなく、HTML ではないことを伝えて止まる", async () => {
  await serve({ "/fo.svg": ["image/svg+xml", foreignInput], "/plain.svg": ["image/svg+xml", plainSvg] }, async (origin) => {
    for (const path of ["/fo.svg", "/plain.svg"]) {
      await assert.rejects(checkPresentation({ url: `${origin}${path}` }), (error: unknown) => error instanceof NotHtmlPageError && error.contentType === "image/svg+xml", path);
    }
    // 監査の全体は、不適合を出さずに最後まで終わり、ページの中の処理の失敗 (failed) も残さない。
    const result = await auditPage({ url: `${origin}/fo.svg`, level: "AA", motion: false });
    assert.equal(result.summary.fail, 0);
    assert.deepEqual((result.incomplete ?? []).filter((item) => item.reason === "failed"), [], JSON.stringify(result.incomplete));
  });
});

test("B-2: null を DOM の操作に渡した失敗も、ない要素を読もうとした失敗として見分ける", () => {
  assert.equal(failedOnMissingElement(new Error("page.evaluate: TypeError: Failed to execute 'createTreeWalker' on 'Document': parameter 1 is not of type 'Node'.")), true);
  assert.equal(failedOnMissingElement(new Error("page.evaluate: TypeError: Failed to execute 'observe' on 'MutationObserver': parameter 1 is not of type 'Node'.")), true);
  // 型の違う失敗のうち、Node 以外を求めるものは置き換えない。
  assert.equal(failedOnMissingElement(new Error("page.evaluate: TypeError: Failed to execute 'fetch' on 'Window': parameter 1 is not of type 'Request'.")), false);
});

test("自己点検: id の参照は、指す側の要素と同じ木 (shadow root) の中で解決する", async () => {
  const page = html(`<div id="host"></div><p id="name">Light name</p><script>
    const root = document.getElementById("host").attachShadow({ mode: "open" });
    root.innerHTML = '<span id="name">Shadow name</span><button id="b" aria-labelledby="name">x</button>';
  </script>`);
  await serve({ "/": ["text/html", page] }, async (origin) => {
    await withPage({ url: `${origin}/`, viewport: { width: 800, height: 600 }, check: "test" }, async (p) => {
      const names = await p.evaluate(() => {
        const button = document.getElementById("host")!.shadowRoot!.getElementById("b")!;
        const light = document.querySelector("p")!;
        return [window.__kikori.byId(button, "name")?.textContent, window.__kikori.byId(light, "name")?.textContent, window.__kikori.byId(button, "")];
      });
      assert.deepEqual(names, ["Shadow name", "Light name", null]);
    });
  });
});

test("自己点検: body のない文書でも、フォームのエラーの検査が見張りを始められる", async () => {
  const result = await checkFormErrors({ url: fixture("a7-no-body-form.html") });
  assert.ok(!(result.notes ?? []).some((note) => /not of type 'Node'|TypeError/.test(note)), JSON.stringify(result.notes));
  const attempts = (result.data as { forms?: { attempts?: { outcome?: string }[] }[] } | undefined)?.forms?.[0]?.attempts ?? [];
  assert.ok(attempts.length > 0 && attempts.every((attempt) => attempt.outcome !== "failed"), JSON.stringify(result.data).slice(0, 600));
});
