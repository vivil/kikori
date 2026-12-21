import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

// 残した記録 (--keep-record) を、ツールの結果からのリンクと、MCP のリソースで読めるようにする。

const entry = fileURLToPath(new URL("../src/index.js", import.meta.url));
const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
let root: string;

before(() => {
  root = mkdtempSync(path.join(tmpdir(), "kikori-links-"));
});
after(() => rmSync(root, { recursive: true, force: true }));

type Link = { type: string; uri: string; name: string; mimeType: string };
const connect = async (args: string[]): Promise<Client> => {
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, "--lang", "en", ...args], env: process.env as Record<string, string> }));
  return client;
};

test("記録のリンク: 結果に目録へのリンクが付き、目録と画像をリソースとして読める", async () => {
  const client = await connect(["--keep-record", root, "--keep-record-scope", "all"]);
  try {
    const result = (await client.callTool({ name: "check_reflow", arguments: { url: fixture("good.html") } })) as { content: ({ type: string; text?: string } & Partial<Link>)[] };
    const body = JSON.parse(result.content[0]!.text!) as { record: { directory: string } };
    const folder = path.basename(body.record.directory);
    // 応答に入るのは、文字の結果と、目録へのリンク 1 つだけ。画像の中身は入らない。
    assert.deepEqual(result.content.map((each) => each.type), ["text", "resource_link"]);
    const link = result.content[1] as Link;
    assert.equal(link.uri, `kikori-record://${folder}/manifest.json`);
    assert.equal(link.mimeType, "application/json");

    const manifest = JSON.parse(((await client.readResource({ uri: link.uri })).contents[0] as { text: string }).text) as { resources: string; files: { file: string; bytes: number }[] };
    assert.equal(manifest.resources, `kikori-record://${folder}/`);
    assert.deepEqual(manifest, JSON.parse(readFileSync(path.join(body.record.directory, "manifest.json"), "utf8")));
    // 目録に載っているファイルは、同じフォルダの URI で読める。
    const first = manifest.files[0]!;
    const image = (await client.readResource({ uri: `${manifest.resources}${first.file}` })).contents[0] as { blob: string; mimeType: string };
    assert.equal(image.mimeType, "image/jpeg");
    assert.deepEqual(Buffer.from(image.blob, "base64"), readFileSync(path.join(body.record.directory, first.file)));

    // 記録のフォルダの外や、kikori が作っていないファイルは読めない。
    writeFileSync(path.join(root, "secret.json"), "{}");
    writeFileSync(path.join(body.record.directory, "notes.txt"), "x");
    symlinkSync(path.join(root, "secret.json"), path.join(body.record.directory, "999-link.png"));
    for (const uri of [
      `kikori-record://${folder}/notes.txt`,
      `kikori-record://${folder}/999-link.png`,
      `kikori-record://${folder}/..%2Fsecret.json`,
      `kikori-record://${folder}/%2E%2E%2Fsecret.json`,
      "kikori-record://../secret.json",
      "kikori-record://not-a-folder/manifest.json",
    ]) {
      // 断った理由まで確かめる。サーバーが落ちたときの「接続が閉じた」などの誤りでは通さない。
      await assert.rejects(() => client.readResource({ uri }), (error: Error) => {
        assert.match(error.message, /No record file at|not found/i, uri);
        return true;
      });
    }
    // trace の zip は、名前の形が決まっていても読ませない (ログインの Cookie などが入るため)。
    writeFileSync(path.join(body.record.directory, "trace.zip"), "PK");
    await assert.rejects(() => client.readResource({ uri: `kikori-record://${folder}/trace.zip` }), /No record file at/);
    // 上限 (8 MiB) を超える画像は、ここからは読ませず、手元のフォルダから開くよう伝える。
    writeFileSync(path.join(body.record.directory, "998-big.png"), Buffer.alloc(8 * 1024 * 1024 + 1));
    await assert.rejects(() => client.readResource({ uri: `kikori-record://${folder}/998-big.png` }), /too large to read from here/);
    // 断ったあとも、サーバーは動いていて、目録を読める。
    assert.equal(((await client.readResource({ uri: link.uri })).contents[0] as { text: string }).text, readFileSync(path.join(body.record.directory, "manifest.json"), "utf8"));
  } finally {
    await client.close();
  }
});

test("記録のリンク: 記録を残していなければ、リンクは付かず、リソースもない", async () => {
  const client = await connect([]);
  try {
    const result = (await client.callTool({ name: "check_reflow", arguments: { url: fixture("good.html") } })) as { content: { type: string }[] };
    assert.deepEqual(result.content.map((each) => each.type), ["text"]);
    await assert.rejects(() => client.readResource({ uri: "kikori-record://20260101T000000Z-file-00000000/manifest.json" }), /not found/i);
  } finally {
    await client.close();
  }
});
