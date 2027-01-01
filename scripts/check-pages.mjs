// Fails the build when what it wrote and the list in scripts/pages.mjs disagree.
//
//   node scripts/check-pages.mjs          before the build: the files each page is made of
//   node scripts/check-pages.mjs --dist   after the build: what was written into dist/
//
// Before the build it checks that every file a page names exists and that no page component is left out of the list.
// After the build it checks that dist/ holds exactly the pages of the list; that each carries a title, a description,
// its canonical address, the links to its other languages and to its Markdown version, with the addresses the list
// gives, one h1, no line-break mark left in its text and valid structured data; that the files it loads and the pages
// and sections it links to exist; that llms.txt lists its Markdown version, and that the sitemap holds the same pages
// with the same alternates.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SITE, entries, notFoundEntries, textSources } from "./pages.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const dist = process.argv.includes("--dist");
const problems = [];
const problem = (text) => problems.push(text);
const read = (file) => readFileSync(`${root}${file}`, "utf8");
const pages = entries();

/** Every HTML file under a directory of dist/, except the test pages that public/benchmarks/ copies there. */
function htmlFiles(directory = "") {
  return readdirSync(`${root}dist/${directory}`).flatMap((name) => {
    const path = `${directory}${name}`;
    if (path === "benchmarks") return [];
    if (statSync(`${root}dist/${path}`).isDirectory()) return htmlFiles(`${path}/`);
    return name.endsWith(".html") ? [path] : [];
  });
}

const attribute = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
const tags = (html, name) => html.match(new RegExp(`<${name}\\b[^>]*>`, "g")) ?? [];
/** What the head of a page says about its addresses. */
function headOf(html) {
  const links = tags(html, "link");
  const meta = tags(html, "meta");
  const alternates = Object.fromEntries(links.filter((tag) => attribute(tag, "rel") === "alternate" && attribute(tag, "hreflang")).map((tag) => [attribute(tag, "hreflang"), attribute(tag, "href")]));
  return {
    lang: attribute(tags(html, "html")[0] ?? "", "lang"),
    page: attribute(tags(html, "html")[0] ?? "", "data-page") ?? "home",
    title: html.match(/<title>(.*?)<\/title>/)?.[1] ?? "",
    description: attribute(meta.find((tag) => attribute(tag, "name") === "description") ?? "", "content") ?? "",
    canonical: attribute(links.find((tag) => attribute(tag, "rel") === "canonical") ?? "", "href"),
    markdown: attribute(links.find((tag) => attribute(tag, "rel") === "alternate" && attribute(tag, "type") === "text/markdown") ?? "", "href"),
    ogUrl: attribute(meta.find((tag) => attribute(tag, "property") === "og:url") ?? "", "content"),
    ogTitle: attribute(meta.find((tag) => attribute(tag, "property") === "og:title") ?? "", "content"),
    alternates,
  };
}
const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

function checkHead(file, page, head) {
  if (head.lang !== page.locale) problem(`${file}: <html lang> is "${head.lang}", the list says "${page.locale}"`);
  if (head.page !== page.key) problem(`${file}: data-page is "${head.page}", the list says "${page.key}"`);
  if (!head.title) problem(`${file}: no <title>`);
  if (!head.description) problem(`${file}: no <meta name="description">`);
  if (head.canonical !== page.address) problem(`${file}: canonical is ${head.canonical ?? "missing"}, expected ${page.address}`);
  if (head.markdown !== page.markdown) problem(`${file}: the link to the Markdown version is ${head.markdown ?? "missing"}, expected ${page.markdown}`);
  if (head.ogUrl !== page.address) problem(`${file}: og:url is ${head.ogUrl ?? "missing"}, expected ${page.address}`);
  if (head.ogTitle !== head.title) problem(`${file}: og:title differs from <title>`);
  if (!same(head.alternates, page.alternates)) problem(`${file}: hreflang alternates are ${JSON.stringify(head.alternates)}, expected ${JSON.stringify(page.alternates)}`);
}

function uniqueTitles(heads) {
  const seen = new Map();
  for (const [file, head] of heads) {
    if (seen.has(head.title)) problem(`${file}: same <title> as ${seen.get(head.title)}`);
    else seen.set(head.title, file);
  }
}

/** What a page loads or links to on this site must be in dist/, and a "#part" of an address must be an id on that page. */
function checkLinks(file, html) {
  const base = new URL(file, SITE);
  for (const [, address] of html.matchAll(/\s(?:href|src)="([^"]*)"/g)) {
    const url = new URL(address.replace(/&amp;/g, "&"), base);
    if (url.origin !== base.origin) continue;
    const target = `dist${decodeURIComponent(url.pathname)}${url.pathname.endsWith("/") ? "index.html" : ""}`;
    if (!existsSync(`${root}${target}`)) problem(`${file}: ${address} leads to ${target}, which does not exist`);
    else if (url.hash && !read(target).includes(` id="${decodeURIComponent(url.hash.slice(1))}"`)) problem(`${file}: ${address} names a part that ${target} does not have`);
  }
}

if (!dist) {
  const listed = new Set([...pages.flatMap((each) => each.sources), ...textSources()]);
  for (const file of listed) if (!existsSync(`${root}${file}`)) problem(`${file} is named in scripts/pages.mjs but does not exist`);
  for (const name of readdirSync(`${root}src/pages`)) if (!listed.has(`src/pages/${name}`)) problem(`src/pages/${name} exists but is not in scripts/pages.mjs`);
} else {
  const found = new Set(htmlFiles());
  const listed = new Set([...pages, ...notFoundEntries()].map((each) => each.file));
  for (const file of found) if (!listed.has(file)) problem(`dist/${file} is not in scripts/pages.mjs`);
  for (const { file } of notFoundEntries()) if (!found.has(file)) problem(`dist/${file} was not built`);
  for (const file of found) checkLinks(file, read(`dist/${file}`));
  const heads = [];
  const llms = existsSync(`${root}dist/llms.txt`) ? read("dist/llms.txt") : "";
  if (!llms) problem("dist/llms.txt is missing");
  for (const page of pages) {
    const file = `dist/${page.file}`;
    if (!existsSync(`${root}${file}`)) {
      problem(`${file} was not built`);
      continue;
    }
    const html = read(file);
    const head = headOf(html);
    checkHead(file, page, head);
    heads.push([file, head]);
    const h1 = (html.match(/<h1\b/g) ?? []).length;
    if (h1 !== 1) problem(`${file}: ${h1} h1 elements, expected 1`);
    // "|" in a text marks where a line may break (src/i18n.ts). One that is shown was not handed to Heading or breakAtBars.
    const shown = html.replace(/^[\s\S]*?<body\b/, "").replace(/<(script|style|code|pre)\b[\s\S]*?<\/\1>/g, "").match(/>([^<>]*\|[^<>]*)</)?.[1];
    if (shown) problem(`${file}: shows the line-break mark "|" in "${shown}"`);
    const markdown = file.replace(/index\.html$/, "index.md");
    if (!existsSync(`${root}${markdown}`) || read(markdown).trim().length < 200) problem(`${markdown}: the Markdown version is missing or nearly empty`);
    if (!llms.includes(`(${page.markdown})`)) problem(`dist/llms.txt does not list ${page.markdown}`);
    const data = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((match) => match[1]);
    if (data.length !== 1) problem(`${file}: ${data.length} blocks of structured data, expected 1`);
    for (const text of data) {
      try {
        const parsed = JSON.parse(text);
        const types = (parsed["@graph"] ?? [parsed]).map((each) => each["@type"]);
        const expected = page.key === "home" ? ["WebSite", "SoftwareApplication"] : ["BreadcrumbList"];
        if (JSON.stringify(types) !== JSON.stringify(expected)) problem(`${file}: structured data holds ${types.join(", ")}, expected ${expected.join(", ")}`);
        if (/"(aggregateRating|review)"/.test(text)) problem(`${file}: structured data must not hold ratings or reviews`);
      } catch (error) {
        problem(`${file}: structured data is not valid JSON (${error.message})`);
      }
    }
  }
  uniqueTitles(heads);

  if (!existsSync(`${root}dist/sitemap.xml`)) problem("dist/sitemap.xml is missing");
  else {
    const urls = [...read("dist/sitemap.xml").matchAll(/<url>([\s\S]*?)<\/url>/g)].map((match) => ({
      loc: match[1].match(/<loc>(.*?)<\/loc>/)?.[1],
      alternates: Object.fromEntries([...match[1].matchAll(/<xhtml:link rel="alternate" hreflang="([^"]*)" href="([^"]*)"\/>/g)].map((each) => [each[1], each[2]])),
    }));
    const byLoc = new Map(urls.map((each) => [each.loc, each]));
    if (byLoc.size !== urls.length) problem("dist/sitemap.xml lists an address twice");
    for (const [file, head] of heads) {
      const url = byLoc.get(head.canonical);
      if (!url) problem(`dist/sitemap.xml does not list ${head.canonical}`);
      else if (!same(url.alternates, head.alternates)) problem(`dist/sitemap.xml: the alternates of ${url.loc} differ from those in ${file}`);
    }
    const expected = new Set(pages.map((each) => each.address));
    for (const url of urls) if (!expected.has(url.loc)) problem(`dist/sitemap.xml lists ${url.loc}, which is not in scripts/pages.mjs`);
  }
  const robots = existsSync(`${root}dist/robots.txt`) ? read("dist/robots.txt") : "";
  if (!robots.split("\n").includes(`Sitemap: ${SITE}sitemap.xml`)) problem("dist/robots.txt does not point at the sitemap");
}

if (problems.length) {
  console.error(`check-pages${dist ? " --dist" : ""}: ${problems.length} problem${problems.length === 1 ? "" : "s"}`);
  for (const text of problems) console.error(`  - ${text}`);
  process.exit(1);
}
console.log(`check-pages${dist ? " --dist" : ""}: ${pages.length} pages agree with scripts/pages.mjs`);
