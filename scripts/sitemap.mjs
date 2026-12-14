// Writes the sitemap from the list of pages in scripts/pages.mjs. scripts/prerender.mjs calls it at the
// end of the build, so the sitemap can never fall behind the pages.
//
// lastmod is the day of the last commit that changed one of the files a page is made of: its HTML
// shell, the components it renders, the data files it shows and the files every page shares. It is
// left out when git cannot say: outside a repository, in a shallow clone (where every file seems to
// have changed in the newest commit), or when one of the files has changes that are not committed.
// The time of the build is never written.
//
// Cloudflare Pages may clone the repository without its history. When the build runs there
// (CF_PAGES=1) in a shallow clone, the history is fetched first, so that the published sitemap
// carries dates. If that fails, lastmod is left out and the build says why.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { entries } from "./pages.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
// The public repository. The history is fetched from here when the clone's own remote cannot give it.
const PUBLIC_REPOSITORY = "https://github.com/vivil/kikori.git";
// Git refuses to read a repository that another user owns ("dubious ownership"), which can happen on a
// build server. Naming this directory as safe on the command line lets these calls read it anyway, with
// git 2.38 or later (and Ubuntu 22.04's git from 1:2.34.1-1ubuntu1.16). Older git ignores it, and the
// build then prints git's message as the reason.
const SAFE = ["-c", `safe.directory=${path.resolve(root)}`];

/**
 * Runs git in the site's directory.
 * @param {string[]} args
 * @param {number} [timeout] milliseconds
 * @returns {{ out: string | null, error: string }} the output, or null and the first line git printed as an error
 */
function run(args, timeout = 30_000) {
  try {
    // GIT_TERMINAL_PROMPT=0: a remote that asks for a password fails at once instead of waiting for an answer.
    const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
    const out = execFileSync("git", [...SAFE, ...args], { cwd: root, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout });
    return { out: out.trim(), error: "" };
  } catch (failure) {
    const printed = String(failure.stderr ?? "").trim().split("\n")[0] ?? "";
    return { out: null, error: printed || failure.message.split("\n")[0] };
  }
}

const git = (args) => run(args).out;
const shallow = () => git(["rev-parse", "--is-shallow-repository"]) !== "false";

/** Fetches the whole history into a shallow clone: from its own remote, or else from the public repository. */
function fetchHistory() {
  const attempts = [["fetch", "--unshallow", "--no-tags", "--quiet"]];
  const branch = process.env.CF_PAGES_BRANCH;
  if (branch) attempts.push(["fetch", "--unshallow", "--no-tags", "--quiet", PUBLIC_REPOSITORY, `refs/heads/${branch}`]);
  for (const args of attempts) {
    const { error } = run(args, 120_000);
    if (!shallow()) {
      console.log(`sitemap: fetched the git history with git ${args.join(" ")}`);
      return;
    }
    console.log(`sitemap: git ${args.join(" ")} did not fetch the history${error ? `: ${error}` : ""}`);
  }
}

/**
 * Whether git knows the whole history of this checkout, and if not, why.
 * @returns {{ known: boolean, reason: string }}
 */
export function history() {
  const inside = run(["rev-parse", "--is-inside-work-tree"]);
  if (inside.out !== "true") return { known: false, reason: inside.error || "this is not a git checkout" };
  if (shallow() && process.env.CF_PAGES === "1") fetchHistory();
  if (shallow()) return { known: false, reason: "the clone is shallow, so every file would seem to have changed in the newest commit" };
  return { known: true, reason: "" };
}

/**
 * The time of the last commit that changed one of the files, as git records it, or null when it is not known.
 * @param {string[]} files
 */
export function lastCommitOf(files) {
  // A file that is new or changed and not committed has no date yet.
  const pending = git(["status", "--porcelain", "--", ...files]);
  if (pending === null || pending !== "") return null;
  const tracked = git(["ls-files", "--", ...files]);
  if (tracked === null || tracked.split("\n").filter(Boolean).length !== new Set(files).size) return null;
  return git(["log", "-1", "--format=%cI", "--", ...files]) || null;
}

const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The sitemap as text, how many of its entries carry a lastmod, and why none can when git has no history. */
export function sitemap() {
  const { known, reason } = history();
  let dated = 0;
  const urls = entries().map((page) => {
    const lastmod = known ? lastCommitOf(page.sources) : null;
    if (lastmod) dated += 1;
    const alternates = Object.entries(page.alternates).map(([lang, href]) => `    <xhtml:link rel="alternate" hreflang="${lang}" href="${escape(href)}"/>`);
    return ["  <url>", `    <loc>${escape(page.address)}</loc>`, ...(lastmod ? [`    <lastmod>${lastmod}</lastmod>`] : []), ...alternates, "  </url>"].join("\n");
  });
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n        xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join("\n")}\n</urlset>\n`;
  return { xml, dated, total: urls.length, known, reason };
}
