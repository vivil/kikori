import { fileURLToPath } from "node:url";
import type { McpServer } from "@modelcontextprotocol/server";
import { loadSkills } from "@modelcontextprotocol/server/ext/skills/node";

/**
 * kikori の使い方を書いたスキルを、MCP の Skills 拡張 (io.modelcontextprotocol/skills) で配る。
 *
 * パッケージに入っている skills フォルダの中身を、skill:// のリソースとして公開する。
 * 対応しているクライアントは、skills/list で一覧を取り、SKILL.md を読んで、ツールの使い方を知る。
 * 対応していないクライアントには、ふつうのリソースとして見える。ツールの動きは変わらない。
 */

/** パッケージに入っている skills フォルダ。ビルドした場所からの相対位置で決まる。 */
export const SKILLS_ROOT = fileURLToPath(new URL("../../skills", import.meta.url));

/** 中身はパッケージのバージョンごとに決まっていて、起動中には変わらない。だれに対しても同じ内容を返す。 */
const CACHE = { ttlMs: 60 * 60 * 1000, cacheScope: "public" } as const;

/**
 * スキルを読み込んで、サーバーに付ける。接続する前に呼ぶ。
 * フォルダがない、読めない、といったときは、スキルを配らずに続ける。検査のツールは、スキルがなくても使える。
 */
export async function serveSkills(server: McpServer, root: string = SKILLS_ROOT): Promise<boolean> {
  try {
    const skills = await loadSkills(root, { cacheHint: CACHE, onWarning: (warning) => console.error(`[kikori] skill: ${warning.message}`) });
    if (skills.entries.length === 0) return false;
    skills.attach(server);
    return true;
  } catch (error) {
    console.error(`[kikori] The skills could not be loaded, so none are served: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
}
