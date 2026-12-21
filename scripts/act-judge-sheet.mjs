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
// The test cases are read from the cache that act-benchmark.mjs fills, and the pages they link to are fetched into it.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { cacheHandler, cachePath, download, existingFile, maskExampleTitle, optionReader, warnIfStale } from "./lib/act-cache-server.mjs";

const args = process.argv.slice(2);
const [ruleId, criterion] = args;
// The rule and the criterion come first. Without them, or with an option in their place, nothing would be judged.
if (!ruleId || ruleId.startsWith("--") || !criterion || !/^\d+\.\d+\.\d+$/.test(criterion)) {
  throw new Error("Usage: node scripts/act-judge-sheet.mjs <ruleId> <criterion such as 1.1.1> --out <dir> [--cache <dir>] [--sheet] [--frames]");
}
// A value that is missing, or that is the next option, is a mistake: "--out --sheet" would write into a folder named --sheet.
const option = optionReader(args);
const cache = path.resolve(option("--cache", ".act-cache"));
const out = path.resolve(option("--out", ".act-judging"));
const indexFile = path.join(cache, "WAI/content-assets/wcag-act-rules/testcases.json");
if (!existsSync(indexFile)) throw new Error(`${indexFile} is missing. Run the ACT benchmark once with the same --cache to download the test cases.`);

const dist = new URL("../dist/src/", import.meta.url);
const { configure, parseArgs } = await import(new URL("config.js", dist).href);
const { useDesktop } = await import(new URL("desktop.js", dist).href);
const { collectEvidence } = await import(new URL("../packages/core/src/web/evidence.js", dist).href);
useDesktop();

const ORIGIN = "https://www.w3.org";
/**
 * The cached file for a path. Pages that the test cases link to are not part of the cache yet; they are fetched from
 * www.w3.org on first use.
 */
async function find(urlPath) {
  const file = cachePath(cache, urlPath);
  if (!existsSync(file) && urlPath.startsWith("/WAI/content-assets/wcag-act-rules/") && !urlPath.endsWith("/")) await download(ORIGIN, urlPath, file);
  return existingFile(file, urlPath);
}
// Page titles such as "Failed Example 1" give the answer away; maskExampleTitle hides them in HTML and XHTML pages.
const server = createServer(cacheHandler({ find, transform: maskExampleTitle }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
// The settings start from kikori's defaults, not from the KIKORI_* variables of the shell.
configure({ ...parseArgs([], {}).settings, lang: "en", allowedHosts: ["127.0.0.1"], allowedFrameHosts: ["self"], storageState: null, experimental: ["media"] });

warnIfStale(indexFile, "Running the ACT benchmark with --refresh-index");
const index = JSON.parse(readFileSync(indexFile, "utf8"));
// Order by test case id, a hash that has nothing to do with the expected outcome.
const cases = index.testcases.filter((t) => t.ruleId === ruleId && /\.x?html$/.test(new URL(t.url).pathname)).sort((a, b) => a.testcaseId.localeCompare(b.testcaseId));
if (cases.length === 0) {
  server.close();
  throw new Error(`The ACT index lists no HTML or XHTML test case for the rule ${ruleId}.`);
}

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
  // collect_evidence returns no item for a criterion it has no material for; say so instead of failing on a missing item.
  if (!item) {
    server.close();
    throw new Error(`collect_evidence returned no material for ${criterion}. Check the criterion given for the rule ${ruleId}.`);
  }
  if (number === 1) console.log(`INSTRUCTIONS: ${collected.instructions}\n\nQUESTION: ${item.question}\nFAIL WHEN: ${item.failWhen}\nUNSURE WHEN: ${item.unsureWhen ?? "-"}\nEVIDENCE ID OF THE WHOLE ITEM: ${item.evidenceId}\n`);
  console.log(`Case ${number}: ${JSON.stringify(item.evidence)}`);
  if (written.length > 0) console.log(`Case ${number} images: ${written.join(", ")}`);
  evidence.push({ case: number, evidence: item.evidence });
}
server.close();

writeFileSync(path.join(out, `${ruleId}-key.json`), `${JSON.stringify(key, null, 2)}\n`);
writeFileSync(path.join(out, `${ruleId}-evidence.json`), `${JSON.stringify(evidence, null, 2)}\n`);
if (images.length > 0) writeFileSync(path.join(out, `${ruleId}-images.json`), `${JSON.stringify(images, null, 2)}\n`);
