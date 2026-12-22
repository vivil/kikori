// The local HTTP server that act-benchmark.mjs and act-judge-sheet.mjs serve the ACT test cases from.
// The test cases are downloaded from www.w3.org into a cache directory and served under their original paths.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/** An error with the HTTP status to answer it with. */
export class HttpError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/**
 * Reads the value of an option. A value that is missing, or that is the next option, is a mistake: taking "--verbose"
 * as a folder or a rule would run with a wrong setting.
 */
export function optionReader(args) {
  return (name, fallback) => {
    if (!args.includes(name)) return fallback;
    const value = args[args.indexOf(name) + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`${name} needs a value.`);
    return value;
  };
}

export const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".xhtml": "application/xhtml+xml",
  ".svg": "image/svg+xml",
  ".xml": "application/xml",
  ".css": "text/css",
  ".js": "text/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".mp3": "audio/mpeg",
  ".webm": "video/webm",
  ".vtt": "text/vtt",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
};
export const contentType = (file) => TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";

/** The decoded path of a request, or null when it holds a malformed escape such as "%zz". */
export function requestPath(url) {
  try {
    return decodeURIComponent(new URL(url, "http://localhost").pathname);
  } catch {
    return null;
  }
}

/**
 * The URL to download a decoded path from. Each segment is encoded again, so that "?", "#", "%" and spaces in a
 * file name stay part of the path instead of starting a query or a fragment.
 */
export const originUrl = (origin, urlPath) => origin + urlPath.split("/").map(encodeURIComponent).join("/");

/** Where a decoded path is kept in the cache. A path that would leave the cache is refused. */
export function cachePath(cache, urlPath) {
  const file = path.join(cache, urlPath);
  if (!file.startsWith(cache + path.sep)) throw new HttpError(`Refusing to leave the cache directory: ${urlPath}`, 403);
  return file;
}

/**
 * The status to answer when curl could not download a file. With --fail, curl ends with 22 when the server answers
 * 400 or more, and --write-out prints that status. A file the origin does not have is 404; any other failure,
 * including a network error, is 502, so that it is not mistaken for a missing file.
 */
export function curlStatus(error) {
  if (error?.code !== 22) return 502;
  const status = Number(String(error.stdout ?? "").trim());
  return status === 404 || status === 410 ? 404 : 502;
}

let downloads = 0;
/**
 * Downloads a path from the origin into the cache file. The file is written under a temporary name and renamed when
 * it is complete, so that a failed or interrupted download leaves nothing behind to be served later, and an
 * existing file is replaced in one step. --globoff stops curl from reading "[" and "{" in the path as a pattern.
 */
export async function download(origin, urlPath, file) {
  mkdirSync(path.dirname(file), { recursive: true });
  const partial = `${file}.part-${process.pid}-${downloads++}`;
  try {
    await run("curl", ["-sS", "-f", "--globoff", "--retry", "2", "--write-out", "%{http_code}", "-o", partial, originUrl(origin, urlPath)]);
    renameSync(partial, file);
  } catch (error) {
    rmSync(partial, { force: true });
    throw new HttpError(`Could not download ${urlPath}: ${String(error?.stderr || error?.message || error).trim()}`, curlStatus(error));
  }
}

/** A cached file that is there to serve. A folder or a missing file is 404. */
export function existingFile(file, urlPath) {
  if (!existsSync(file) || statSync(file).isDirectory()) throw new HttpError(`Not in the cache: ${urlPath}`, 404);
  return file;
}

/**
 * The part of a body that a Range header asks for (RFC 9110, section 14). null means the whole body with 200: no
 * header, a form this server does not support (several ranges, another unit) or an invalid range, which a server
 * may ignore. "unsatisfiable" means 416: the range starts at or after the end of the body.
 */
export function byteRange(header, length) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header ?? "").trim());
  if (!match || (match[1] === "" && match[2] === "")) return null;
  if (match[1] === "") {
    // A suffix range: the last N bytes.
    const suffix = Number(match[2]);
    if (suffix === 0 || length === 0) return "unsatisfiable";
    return { start: Math.max(0, length - suffix), end: length - 1 };
  }
  const start = Number(match[1]);
  if (match[2] !== "" && Number(match[2]) < start) return null;
  if (start >= length) return "unsatisfiable";
  return { start, end: match[2] === "" ? length - 1 : Math.min(Number(match[2]), length - 1) };
}

/**
 * A test case page whose title says "Passed Example", "Failed Example" or "Inapplicable Example" gives the expected
 * outcome away. The title is replaced in HTML and XHTML pages alike; other files are left as they are.
 */
export function maskExampleTitle(file, body) {
  if (!/\.x?html?$/i.test(file)) return body;
  return Buffer.from(body.toString("utf8").replace(/<title>\s*(Passed|Failed|Inapplicable) Example[^<]*<\/title>/i, "<title>Example</title>"));
}

/** Sends a body, or the part of it that the request's Range header asks for. */
export function sendBody(request, response, body, headers) {
  const range = byteRange(request.headers.range, body.length);
  if (range === "unsatisfiable") {
    response.writeHead(416, { "content-range": `bytes */${body.length}` }).end();
    return;
  }
  if (range) {
    response.writeHead(206, { ...headers, "content-range": `bytes ${range.start}-${range.end}/${body.length}` }).end(body.subarray(range.start, range.end + 1));
    return;
  }
  response.writeHead(200, headers).end(body);
}

/**
 * The request handler. find(urlPath) returns the file to serve, downloading it first when needed, or throws an
 * HttpError. transform(file, body) may change the body before it is sent. A malformed escape is 400, a file that is
 * not there 404, a download that failed for another reason 502, and anything else 500; statuses from 500 up are
 * also written to standard error, so that a failed run says why.
 */
export function cacheHandler({ find, transform = (_file, body) => body }) {
  return async (request, response) => {
    const urlPath = requestPath(request.url);
    if (urlPath === null) {
      response.writeHead(400).end();
      return;
    }
    try {
      const file = await find(urlPath);
      sendBody(request, response, transform(file, readFileSync(file)), { "content-type": contentType(file), "accept-ranges": "bytes" });
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      if (status >= 500) console.error(`${status} ${urlPath}: ${String(error?.message ?? error).split("\n")[0]}`);
      if (!response.headersSent) response.writeHead(status);
      response.end();
    }
  };
}

/** Says on standard error how old the cached ACT index is when it is older than 30 days. */
export function warnIfStale(file, refreshOption) {
  const days = Math.floor((Date.now() - statSync(file).mtimeMs) / 86_400_000);
  if (days > 30) console.error(`The cached ACT index is ${days} days old. ${refreshOption} downloads it again; the test cases change when W3C updates the rules.`);
  return days;
}

/**
 * The test cases in the order of the index, whatever order they were run in. Pass the index entries of one rule: the
 * same test case id can appear under several rules. An id that appears twice keeps its first position.
 */
export function inIndexOrder(cases, index) {
  const position = new Map();
  for (const [i, testcase] of index.entries()) if (!position.has(testcase.testcaseId)) position.set(testcase.testcaseId, i);
  return [...cases].sort((a, b) => (position.get(a.id) ?? index.length) - (position.get(b.id) ?? index.length));
}
