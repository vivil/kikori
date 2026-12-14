import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { SKILLS_EXTENSION_ID, SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { createServer } from "../src/server.js";
import { SKILLS_ROOT, serveSkills } from "../src/skills.js";

// kikori の使い方を書いたスキルを、MCP の Skills 拡張 (io.modelcontextprotocol/skills) で配る。

const entry = fileURLToPath(new URL("../src/index.js", import.meta.url));
const SKILL_URI = "skill://kikori/SKILL.md";

test("スキル: 拡張を宣言し、一覧と中身を返す", async () => {
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry], env: process.env as Record<string, string> }));
  try {
    const capabilities = client.getServerCapabilities();
    // SDK は、フォルダの中身の一覧 (resources/directory/read) にも応える。
    assert.deepEqual(capabilities?.extensions?.[SKILLS_EXTENSION_ID], { directoryRead: true });
    assert.ok(capabilities?.resources);

    const skills = new SkillsClient(client);
    assert.equal(skills.supported, true);
    const listing = await skills.list();
    assert.deepEqual(listing.skills.map((skill) => skill.uri), [SKILL_URI]);
    const skill = listing.skills[0]!;
    // 名前は、URI の最後の区切りと同じ。説明は、SKILL.md に書いたもの。
    assert.equal(skill.frontmatter.name, "kikori");
    assert.match(skill.frontmatter.description, /WCAG/);
    // ファイルの一覧には、大きさと、内容のダイジェストが付く。
    const packaged = readFileSync(path.join(SKILLS_ROOT, "kikori", "SKILL.md"));
    assert.deepEqual(skill.resources, [{ uri: SKILL_URI, digest: `sha256:${createHash("sha256").update(packaged).digest("hex")}`, size: packaged.length }]);

    assert.deepEqual((await skills.get(SKILL_URI)).skill, skill);
    // 中身は、ふつうのリソースとして読める。
    const read = await client.readResource({ uri: SKILL_URI });
    assert.equal((read.contents[0] as { text: string }).text, packaged.toString("utf8"));
    assert.deepEqual((await skills.readDirectory("skill://kikori")).resources.map((resource) => resource.uri), [SKILL_URI]);
    // 配っていないスキルを尋ねられたら、エラーを返す。
    await assert.rejects(() => skills.get("skill://nothing/SKILL.md"));
    // ツールは、これまでどおり使える。
    assert.ok((await client.listTools()).tools.some((tool) => tool.name === "audit_page"));
  } finally {
    await client.close();
  }
});

test("スキル: フォルダが空でも、ないときも、スキルを配らずに続ける", async () => {
  const empty = mkdtempSync(path.join(tmpdir(), "kikori-skills-"));
  const quiet = console.error;
  console.error = () => undefined;
  try {
    assert.equal(await serveSkills(createServer(), empty), false);
    assert.equal(await serveSkills(createServer(), path.join(empty, "missing")), false);
  } finally {
    console.error = quiet;
    rmSync(empty, { recursive: true, force: true });
  }
});
