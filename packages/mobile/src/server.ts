import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerTools } from "../../core/src/web/tools.js";

/** package.json に書かれたバージョン。ビルドした場所からの相対位置で読む。 */
export function packageVersion(): string {
  try {
    return (JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as { version: string }).version;
  } catch {
    return "0.0.0";
  }
}

export function createServer(): McpServer {
  const server = new McpServer({ name: "kikori-mobile", version: packageVersion() });
  registerTools(server);
  return server;
}
