import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { ResourceTemplate, type McpServer } from "@modelcontextprotocol/server";
import { tr } from "../i18n.js";
import { getWebSettings } from "./settings.js";

/**
 * 残した証拠 (--keep-evidence) を、MCP のリソースとして読めるようにする。
 *
 * ツールの結果には、目録 (manifest.json) へのリンクだけを添える。画像や trace の中身は、応答に入れない。
 * クライアントは、必要になったときに、目録と、そこに載っているファイルを 1 つずつ読む。
 * 読めるのは、証拠のフォルダの中にあって、kikori が付ける形の名前を持つ、ふつうのファイルだけ。
 */

export const EVIDENCE_SCHEME = "kikori-evidence";

/** ページごとのフォルダの名前: 日時、ホスト名、短いハッシュ。 */
const FOLDER = /^\d{8}T\d{6}Z-[A-Za-z0-9.-]{1,60}-[0-9a-f]{8}$/;
/** フォルダの中のファイルの名前: 目録か、番号で始まる画像か trace。 */
const FILE = /^(?:manifest\.json|\d{3}-[A-Za-z0-9._-]{1,140}\.(?:jpg|png|zip))$/;

const MIME: Record<string, string> = { ".json": "application/json", ".jpg": "image/jpeg", ".png": "image/png", ".zip": "application/zip" };

/** 1 回の読み出しで返す大きさの上限。これより大きい trace は、手元のフォルダから開く。 */
export const MAX_EVIDENCE_BYTES = 8 * 1024 * 1024;

/** フォルダとファイルの名前から、リソースの URI を作る。 */
export function evidenceUri(directory: string, file: string): string {
  return `${EVIDENCE_SCHEME}://${path.basename(directory)}/${file}`;
}

/** 証拠のファイルを読む。名前が決まった形でないもの、フォルダの外を指すもの、ふつうのファイルでないものは読まない。 */
export function readEvidence(folder: string, file: string): { mimeType: string; text?: string; blob?: string } {
  const root = getWebSettings().keepEvidence;
  const refuse = (): never => {
    throw new Error(tr(`証拠のファイルが見つかりません: ${folder}/${file}`, `No evidence file at ${folder}/${file}`));
  };
  if (!root || !FOLDER.test(folder) || !FILE.test(file)) return refuse();
  const base = path.resolve(root);
  const target = path.resolve(base, folder, file);
  if (path.dirname(path.dirname(target)) !== base) return refuse();
  let size: number;
  try {
    // リンクはたどらない。フォルダも、ファイルも、kikori が作ったそのものだけを読む。
    if (!lstatSync(path.dirname(target)).isDirectory()) return refuse();
    const stat = lstatSync(target);
    if (!stat.isFile()) return refuse();
    size = stat.size;
  } catch {
    return refuse();
  }
  if (size > MAX_EVIDENCE_BYTES)
    throw new Error(tr(`このファイルは大きすぎて、ここからは読めません (${size} バイト)。保存先のフォルダから開いてください。`, `This file is too large to read from here (${size} bytes). Open it from the evidence directory.`));
  const mimeType = MIME[path.extname(file)] ?? "application/octet-stream";
  const bytes = readFileSync(target);
  return mimeType === "application/json" ? { mimeType, text: bytes.toString("utf8") } : { mimeType, blob: bytes.toString("base64") };
}

/** 証拠を残す設定のときに、証拠のファイルを読むリソースを登録する。設定がなければ、何も登録しない。 */
export function registerEvidenceResources(server: McpServer): void {
  if (!getWebSettings().keepEvidence) return;
  server.registerResource(
    "evidence",
    new ResourceTemplate(`${EVIDENCE_SCHEME}://{folder}/{file}`, { list: undefined }),
    {
      title: tr("残した証拠", "Kept evidence"),
      description: tr(
        "--keep-evidence で残した、検査の証拠のファイル。manifest.json が、そのページの目録。画像と trace には、ページに表示された内容がそのまま入っている。",
        "Files of the evidence kept with --keep-evidence. manifest.json lists what was kept for a page. Screenshots and traces show the page as it was displayed.",
      ),
    },
    (uri, variables) => {
      const one = (value: string | string[] | undefined): string => (Array.isArray(value) ? (value[0] ?? "") : (value ?? ""));
      const read = readEvidence(decodeURIComponent(one(variables.folder)), decodeURIComponent(one(variables.file)));
      return { contents: [read.text !== undefined ? { uri: uri.href, mimeType: read.mimeType, text: read.text } : { uri: uri.href, mimeType: read.mimeType, blob: read.blob! }] };
    },
  );
}
