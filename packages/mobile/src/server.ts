import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/server";
import { configNotices } from "../../core/src/web/settings.js";
import { setProduct } from "../../core/src/web/record.js";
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
  // 起動時の設定に知らせがあれば、サーバーの説明に入れて、クライアントの AI が利用者に伝えられるようにする。
  const notices = configNotices();
  const server = new McpServer({ name: "kikori-mobile", version: packageVersion() }, notices.length > 0 ? { instructions: notices.join("\n\n") } : undefined);
  setProduct("kikori-mobile", packageVersion());
  registerTools(server);
  return server;
}
