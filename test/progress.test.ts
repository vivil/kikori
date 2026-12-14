import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

// 時間のかかるツールは、クライアントが求めたときに、進み具合を知らせる。

const entry = fileURLToPath(new URL("../src/index.js", import.meta.url));
const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

test("進み具合: audit_page は、検査を始めるたびに知らせる。求められなければ知らせない", async () => {
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, "--lang", "en"], env: process.env as Record<string, string> }));
  try {
    const seen: { progress: number; message?: string }[] = [];
    const asked = await client.callTool({ name: "audit_page", arguments: { url: fixture("good.html") } }, { onprogress: (progress) => seen.push(progress) });
    assert.notEqual(asked.isError, true);
    // 検査ごとに 1 回。数は 1 から順に増える。
    assert.deepEqual(seen.map((each) => each.progress), seen.map((_, index) => index + 1));
    for (const check of ["axe", "reflow", "text_spacing", "keyboard_focus", "interaction", "link_purpose", "presentation"]) {
      assert.ok(seen.some((each) => each.message === `Running the ${check} check`), `${check}: ${JSON.stringify(seen.map((each) => each.message))}`);
    }
    // 求めなければ、結果は同じで、知らせは届かない。
    const before = seen.length;
    const plain = await client.callTool({ name: "audit_page", arguments: { url: fixture("good.html") } });
    assert.equal(seen.length, before);
    const criteria = (result: unknown): unknown => (JSON.parse((result as { content: { text: string }[] }).content[0]!.text) as { criteria: unknown }).criteria;
    assert.deepEqual(criteria(plain), criteria(asked));
  } finally {
    await client.close();
  }
});

test("進み具合: 複数のページを調べるツールは、何ページ目かを添える", async () => {
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, "--lang", "en"], env: process.env as Record<string, string> }));
  try {
    const messages: string[] = [];
    const urls = [fixture("good.html"), fixture("focus-bad.html")];
    await client.callTool({ name: "audit_site", arguments: { url: urls[0], urls } }, { onprogress: (progress) => messages.push(progress.message ?? "") });
    assert.ok(messages.includes(`Page 1 of 2 (${urls[0]}): Running the axe check`), JSON.stringify(messages));
    assert.ok(messages.includes(`Page 2 of 2 (${urls[1]}): Running the reflow check`), JSON.stringify(messages));
  } finally {
    await client.close();
  }
});
