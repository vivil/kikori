import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Low の指摘 (README、説明、スキル) の修正のうち、コードを変えたもの: 言語の決め方、ツールの注記と入力の説明、ロゴの名前。

const entry = fileURLToPath(new URL("../src/index.js", import.meta.url));
const assets = fileURLToPath(new URL("../../assets/", import.meta.url));

interface ToolInfo {
  name: string;
  inputSchema: { properties?: Record<string, { description?: string; items?: { properties?: Record<string, { description?: string }> } }> };
  annotations?: Record<string, unknown>;
}

async function listTools(): Promise<ToolInfo[]> {
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [entry, "--lang", "en", "--experimental", "form-errors,time-limits,site-scope"], env: process.env as Record<string, string> }),
  );
  try {
    return (await client.listTools()).tools as never;
  } finally {
    await client.close();
  }
}

test("check_time_limits はページを操作するツールとして注記し、audit_urls の判断の各項目にも説明がある", async () => {
  const tools = await listTools();
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  // 時計を進めると、ページのタイマーの処理が動いて通信しうる。読み取り専用とは言わない。
  const timeLimits = byName.get("check_time_limits")!.annotations!;
  assert.equal(timeLimits.readOnlyHint, false);
  assert.equal(timeLimits.destructiveHint, false);
  assert.equal(timeLimits.openWorldHint, true);

  // audit_urls の判断は、audit_page の判断と同じ項目に url を足したもの。どの項目にも説明が付く。
  const pageItems = byName.get("audit_page")!.inputSchema.properties!.judgments!.items!.properties!;
  const urlItems = byName.get("audit_urls")!.inputSchema.properties!.judgments!.items!.properties!;
  assert.deepEqual(Object.keys(urlItems).sort(), [...Object.keys(pageItems), "url"].sort());
  for (const [name, schema] of Object.entries(urlItems)) assert.ok((schema.description ?? "").length > 0, `audit_urls.judgments.${name}`);
  for (const name of Object.keys(pageItems)) assert.equal(urlItems[name]!.description, pageItems[name]!.description, name);

  // audit_site の urls も maxPages で切られる。説明にそう書く。
  const site = byName.get("audit_site")!.inputSchema.properties!;
  assert.match(site.urls!.description!, /maxPages/);
  assert.match(site.maxPages!.description!, /start page/);
  // check_axe は見出しの構造を調べない (axe の wcag のタグに、heading-order は入っていない)。
  assert.doesNotMatch((byName.get("check_axe") as unknown as { description: string }).description, /heading/i);
});

test("ロゴの名前は title だけで、desc は説明にする", () => {
  const files = readdirSync(assets).filter((file) => file.endsWith(".svg"));
  assert.ok(files.length > 0);
  for (const file of files) {
    const root = /<svg\b[^>]*>/.exec(readFileSync(`${assets}${file}`, "utf8"))![0];
    const labelledby = /aria-labelledby="([^"]*)"/.exec(root)?.[1];
    const describedby = /aria-describedby="([^"]*)"/.exec(root)?.[1];
    assert.equal(labelledby, "t", file);
    assert.equal(describedby, "d", file);
  }
});
