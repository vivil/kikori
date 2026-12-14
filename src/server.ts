import { McpServer } from "@modelcontextprotocol/server";
import { configNotices } from "../packages/core/src/web/settings.js";
import { packageVersion } from "./install.js";
import { setProduct } from "../packages/core/src/web/record.js";
import { registerTools } from "../packages/core/src/web/tools.js";

export function createServer(): McpServer {
  // 起動時の設定に知らせがあれば、サーバーの説明に入れて、クライアントの AI が利用者に伝えられるようにする。
  const notices = configNotices();
  const server = new McpServer({ name: "kikori", version: packageVersion() }, notices.length > 0 ? { instructions: notices.join("\n\n") } : undefined);
  setProduct("kikori", packageVersion());
  registerTools(server);
  return server;
}
