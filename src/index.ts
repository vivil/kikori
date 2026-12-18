#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { assertFileRoot, configure, getSettings, parseArgs, usage } from "./config.js";
import { setConfigNotices } from "../packages/core/src/web/settings.js";
import { useDesktop } from "./desktop.js";
import { installBrowser } from "./install.js";
import { createServer } from "./server.js";
import { serveSkills } from "./skills.js";

// 「kikori install」は、サーバーを起動せずにブラウザを入れて終わる。
if (process.argv[2] === "install") {
  process.exit(installBrowser(process.argv.slice(3)));
}

// 標準出力は MCP の通信に使うので、人に向けた文章は標準エラーに出す。
try {
  const { settings, help, warnings } = parseArgs(process.argv.slice(2));
  for (const warning of warnings) console.error(warning);
  setConfigNotices(warnings);
  if (help) {
    console.error(usage(settings.lang));
    process.exit(0);
  }
  assertFileRoot(settings);
  configure(settings);
} catch (error) {
  console.error(`${error instanceof Error ? error.message : String(error)}\n\n${usage(getSettings().lang)}`);
  process.exit(2);
}

useDesktop();
const server = createServer();
// kikori の使い方を書いたスキルを、Skills 拡張に対応したクライアントへ配る。
await serveSkills(server);
await server.connect(new StdioServerTransport());
