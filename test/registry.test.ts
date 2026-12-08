import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (file: string) => JSON.parse(readFileSync(new URL(`../../${file}`, import.meta.url), "utf8"));

test("MCP Registry: server.json が package.json と食い違っていない", () => {
  const pkg = read("package.json") as { name: string; version: string; mcpName: string };
  const server = read("server.json") as { name: string; version: string; description: string; packages: { registryType: string; identifier: string; version: string }[] };
  // レジストリは、公開したパッケージの mcpName と server.json の name が同じであることを確かめる。
  assert.equal(server.name, pkg.mcpName);
  assert.equal(server.version, pkg.version);
  assert.deepEqual(
    server.packages.map((p) => [p.registryType, p.identifier, p.version]),
    [["npm", pkg.name, pkg.version]],
  );
  assert.ok(server.description.length <= 100);
});

test("MCP Registry: kikori-mobile の server.json が package.json と食い違っていない", () => {
  // まだレジストリには登録していない。登録するときに食い違わないよう、先に置いてある。
  const pkg = read("packages/mobile/package.json") as { name: string; version: string; mcpName: string };
  const server = read("packages/mobile/server.json") as { name: string; version: string; description: string; packages: { registryType: string; identifier: string; version: string }[] };
  assert.equal(pkg.mcpName, "io.github.vivil/kikori-mobile");
  assert.equal(server.name, pkg.mcpName);
  assert.equal(server.version, pkg.version);
  assert.deepEqual(
    server.packages.map((p) => [p.registryType, p.identifier, p.version]),
    [["npm", pkg.name, pkg.version]],
  );
  assert.ok(server.description.length <= 100);
});
