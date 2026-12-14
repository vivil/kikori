// Prepares one ACT rule for blind judging by a model.
//
//   node scripts/act-judge-sheet.mjs <ruleId> <criterion> --out <dir> [--cache <dir>] [--sheet] [--frames]
//
// For every test case of the rule it prints the evidence that kikori's collect_evidence returns, under
// a case number. The entries of the evidence carry the evidenceId that collect_evidence gives them, and
// the ID of the item as a whole is printed once; a judgment names what it relies on by these IDs. The expected outcomes are written to a separate key file and are not printed. Page
// titles such as "Failed Example 1" give the answer away and are replaced. With --sheet it also
// writes the screenshot of the page that collect_evidence attaches to its evidence, one file per case.
// With --frames it writes the video frames that collect_evidence attaches, which the media criteria
// are judged from, one file per frame. The images are written as collect_evidence took them, without
// scaling or combining, so they show what the evidence was collected from. <ruleId>-images.json lists
// every image file with its case number and the description that collect_evidence gives it.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";

const args = process.argv.slice(2);
const [ruleId, criterion] = args;
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const cache = path.resolve(option("--cache", ".act-cache"));
const out = path.resolve(option("--out", ".act-judging"));

const dist = new URL("../dist/src/", import.meta.url);
const { configure, getSettings } = await import(new URL("config.js", dist).href);
const { useDesktop } = await import(new URL("desktop.js", dist).href);
const { collectEvidence } = await import(new URL("../packages/core/src/web/evidence.js", dist).href);
useDesktop();

const TYPES = { ".html": "text/html; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".gif": "image/gif", ".svg": "image/svg+xml", ".css": "text/css", ".js": "text/javascript", ".mp4": "video/mp4", ".mp3": "audio/mpeg", ".webm": "video/webm" };
const server = createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  const file = path.join(cache, urlPath);
  if (!file.startsWith(cache + path.sep)) return res.writeHead(404).end();
  // Pages that the test cases link to are not part of the cache yet. Fetch them from www.w3.org on first use.
  if (!existsSync(file) && urlPath.startsWith("/WAI/content-assets/wcag-act-rules/") && !urlPath.endsWith("/")) {
    mkdirSync(path.dirname(file), { recursive: true });
    spawnSync("curl", ["-sS", "-f", "--retry", "2", "-o", file, `https://www.w3.org${urlPath}`]);
  }
  if (!existsSync(file) || statSync(file).isDirectory()) return res.writeHead(404).end();
  let body = readFileSync(file);
  if (file.endsWith(".html")) {
    body = Buffer.from(body.toString("utf8").replace(/<title>\s*(Passed|Failed|Inapplicable) Example[^<]*<\/title>/i, "<title>Example</title>"));
  }
  const headers = { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "accept-ranges": "bytes" };
  // Large videos keep their index at the end of the file, so the browser has to be able to ask for a range.
  const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
  if (range) {
    const start = Number(range[1]);
    const end = range[2] ? Number(range[2]) : body.length - 1;
    return res.writeHead(206, { ...headers, "content-range": `bytes ${start}-${end}/${body.length}` }).end(body.subarray(start, end + 1));
  }
  res.writeHead(200, headers).end(body);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
configure({ ...getSettings(), lang: "en", allowedHosts: ["127.0.0.1"], allowedFrameHosts: ["self"], storageState: null, experimental: ["media"] });

const index = JSON.parse(readFileSync(path.join(cache, "WAI/content-assets/wcag-act-rules/testcases.json"), "utf8"));
// Order by test case id, a hash that has nothing to do with the expected outcome.
const cases = index.testcases.filter((t) => t.ruleId === ruleId && /\.x?html$/.test(new URL(t.url).pathname)).sort((a, b) => a.testcaseId.localeCompare(b.testcaseId));

const wantsPage = args.includes("--sheet");
const wantsFrames = args.includes("--frames");
const imageDir = `${ruleId}-images`;
mkdirSync(out, { recursive: true });
if (wantsPage || wantsFrames) mkdirSync(path.join(out, imageDir), { recursive: true });
const pad = (n) => String(n).padStart(2, "0");
const extension = (mimeType) => (mimeType === "image/png" ? "png" : "jpg");

const key = {};
const images = [];
const evidence = [];
for (const [i, testcase] of cases.entries()) {
  const number = i + 1;
  key[number] = { id: testcase.testcaseId, expected: testcase.expected, title: testcase.testcaseTitle, criterion };
  const url = base + new URL(testcase.url).pathname;
  const collected = await collectEvidence({ url, criteria: [criterion], screenshot: wantsPage || wantsFrames });
  // The first screenshot is the page. The rest are frames taken partway through each video.
  const written = [];
  for (const [j, shot] of collected.screenshots.entries()) {
    const kind = j === 0 ? "page" : "frame";
    if ((kind === "page" && !wantsPage) || (kind === "frame" && !wantsFrames)) continue;
    const file = path.join(imageDir, kind === "page" ? `case-${pad(number)}.${extension(shot.mimeType)}` : `case-${pad(number)}-frame-${j}.${extension(shot.mimeType)}`);
    writeFileSync(path.join(out, file), Buffer.from(shot.data, "base64"));
    images.push({ case: number, kind, file, description: shot.description });
    written.push(file);
  }
  const item = collected.items[0];
  if (number === 1) console.log(`INSTRUCTIONS: ${collected.instructions}\n\nQUESTION: ${item.question}\nFAIL WHEN: ${item.failWhen}\nUNSURE WHEN: ${item.unsureWhen ?? "-"}\nEVIDENCE ID OF THE WHOLE ITEM: ${item.evidenceId}\n`);
  console.log(`Case ${number}: ${JSON.stringify(item.evidence)}`);
  if (written.length > 0) console.log(`Case ${number} images: ${written.join(", ")}`);
  evidence.push({ case: number, evidence: item.evidence });
}
server.close();

writeFileSync(path.join(out, `${ruleId}-key.json`), `${JSON.stringify(key, null, 2)}\n`);
writeFileSync(path.join(out, `${ruleId}-evidence.json`), `${JSON.stringify(evidence, null, 2)}\n`);
if (images.length > 0) writeFileSync(path.join(out, `${ruleId}-images.json`), `${JSON.stringify(images, null, 2)}\n`);
