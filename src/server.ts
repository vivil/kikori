import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { packageVersion } from "./install.js";
import { registerTools } from "../packages/core/src/web/tools.js";

export function createServer(): McpServer {
  const server = new McpServer({ name: "kikori", version: packageVersion() });
  registerTools(server);
  return server;
}
