import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import path from "node:path";
import { ResourceTemplate, type McpServer } from "@modelcontextprotocol/server";
import { tr } from "../i18n.js";
import { getWebSettings } from "./settings.js";

/**
 * 残した記録 (--keep-record) を、MCP のリソースとして読めるようにする。
 *
 * ツールの結果には、目録 (manifest.json) へのリンクだけを添える。画像や trace の中身は、応答に入れない。
 * クライアントは、必要になったときに、目録と、そこに載っている画像を 1 つずつ読む。
 * 読めるのは、記録のフォルダの中にあって、kikori が付ける形の名前を持つ、ふつうのファイルだけ。
 * trace (--keep-record-trace) は読ませない。trace には、ログインの Cookie やストレージ、入力した値、通信の内容が入る。
 * 利用者が、手元のフォルダから開く。
 */

export const RECORD_SCHEME = "kikori-record";

/** ページごとのフォルダの名前: 日時、ホスト名、短いハッシュ。 */
const FOLDER = /^\d{8}T\d{6}Z-[A-Za-z0-9.-]{1,60}-[0-9a-f]{8}$/;
/**
 * フォルダの中のファイルの名前: 目録か、番号で始まる画像。trace の zip は含めない。
 * 番号は 3 桁にそろえて付けるが、1000 番め からは 4 桁以上になる (record.ts の store)。
 */
const FILE = /^(?:manifest\.json|\d{3,6}-[A-Za-z0-9._-]{1,140}\.(?:jpg|png))$/;

const MIME: Record<string, string> = { ".json": "application/json", ".jpg": "image/jpeg", ".png": "image/png" };

/** 1 回の読み出しで返す大きさの上限。これより大きいファイルは、手元のフォルダから開く。 */
export const MAX_RECORD_BYTES = 8 * 1024 * 1024;

/** フォルダとファイルの名前から、リソースの URI を作る。 */
export function recordUri(directory: string, file: string): string {
  return `${RECORD_SCHEME}://${path.basename(directory)}/${file}`;
}

/** 記録のファイルを読む。名前が決まった形でないもの、フォルダの外を指すもの、ふつうのファイルでないものは読まない。 */
export function readRecord(folder: string, file: string): { mimeType: string; text?: string; blob?: string } {
  const root = getWebSettings().keepRecord;
  const refuse = (): never => {
    throw new Error(tr(`記録のファイルが見つかりません: ${folder}/${file}`, `No record file at ${folder}/${file}`));
  };
  if (!root || !FOLDER.test(folder) || !FILE.test(file)) return refuse();
  const base = path.resolve(root);
  const target = path.resolve(base, folder, file);
  if (path.dirname(path.dirname(target)) !== base) return refuse();
  // リンクはたどらない。フォルダも、ファイルも、kikori が作ったそのものだけを読む。
  // 確かめてから読むまでの間に、ファイルやフォルダをリンクに差し替えられないよう、ファイルはリンクをたどらずに開き、
  // 開いたものが確かめたものと同じか (装置と inode の番号) を、開いたあとで比べる。読むのは、開いたものから。
  let fd: number;
  let size: number;
  let folderBefore: ReturnType<typeof lstatSync>;
  let checked: ReturnType<typeof lstatSync>;
  try {
    folderBefore = lstatSync(path.dirname(target));
    if (!folderBefore.isDirectory()) return refuse();
    checked = lstatSync(target);
    if (!checked.isFile()) return refuse();
    // O_NOFOLLOW のない環境 (Windows) では、上の確かめと、下の番号の比較に頼る。
    fd = openSync(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch {
    return refuse();
  }
  try {
    const opened = fstatSync(fd);
    const folderAfter = lstatSync(path.dirname(target));
    const same = opened.isFile() && opened.ino === checked.ino && opened.dev === checked.dev && folderAfter.isDirectory() && folderAfter.ino === folderBefore.ino && folderAfter.dev === folderBefore.dev;
    if (!same) throw new Error("replaced");
    size = opened.size;
  } catch {
    // 開いたあとで確かめられなかったときも、開いたものは必ず閉じる。
    closeSync(fd);
    return refuse();
  }
  try {
    if (size > MAX_RECORD_BYTES)
      throw new Error(tr(`このファイルは大きすぎて、ここからは読めません (${size} バイト)。保存先のフォルダから開いてください。`, `This file is too large to read from here (${size} bytes). Open it from the evidence directory.`));
    const mimeType = MIME[path.extname(file)] ?? "application/octet-stream";
    const bytes = Buffer.alloc(size);
    let read = 0;
    while (read < size) {
      const got = readSync(fd, bytes, read, size - read, read);
      if (got === 0) break;
      read += got;
    }
    const content = bytes.subarray(0, read);
    return mimeType === "application/json" ? { mimeType, text: content.toString("utf8") } : { mimeType, blob: content.toString("base64") };
  } finally {
    closeSync(fd);
  }
}

/**
 * リソースの URI のまま (% の並びを戻す前) のフォルダとファイルの名前で、記録のファイルを読む。
 * 壊れた % の並び (%E3 だけなど) は戻せない。生の URIError ではなく、見つからないことにする (readRecord が名前の形で断る)。
 */
export function readRecordAt(folder: string, file: string): ReturnType<typeof readRecord> {
  const decoded = (value: string): string => {
    try {
      return decodeURIComponent(value);
    } catch {
      return "";
    }
  };
  return readRecord(decoded(folder), decoded(file));
}

/** 記録を残す設定のときに、記録のファイルを読むリソースを登録する。設定がなければ、何も登録しない。 */
export function registerRecordResources(server: McpServer): void {
  if (!getWebSettings().keepRecord) return;
  server.registerResource(
    "record",
    new ResourceTemplate(`${RECORD_SCHEME}://{folder}/{file}`, { list: undefined }),
    {
      title: tr("残した記録", "Kept record"),
      description: tr(
        "--keep-record で残した、検査の記録のファイル。manifest.json が、そのページの目録。画像には、ページに表示された内容がそのまま入っている。trace は、ここからは読めない。",
        "Files of the record kept with --keep-record. manifest.json lists what was kept for a page. Screenshots show the page as it was displayed. Traces cannot be read here.",
      ),
    },
    (uri, variables) => {
      const one = (value: string | string[] | undefined): string => (Array.isArray(value) ? (value[0] ?? "") : (value ?? ""));
      const read = readRecordAt(one(variables.folder), one(variables.file));
      return { contents: [read.text !== undefined ? { uri: uri.href, mimeType: read.mimeType, text: read.text } : { uri: uri.href, mimeType: read.mimeType, blob: read.blob! }] };
    },
  );
}
