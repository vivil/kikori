// Fails the build when the languages in src/locales/ do not hold the same text: every file, every name inside it,
// every item of a list, and in each text or list the same {{variables}} and the same tags.
//
// A text that depends on a number has a form per plural category ("body_one", "body_other"). Which ones a language
// has is decided by its grammar, so they are compared by the name without the ending, and each language must have
// all of its own.
import { readFileSync, readdirSync } from "node:fs";
import { LOCALES } from "./pages.mjs";

const folder = new URL("../src/locales/", import.meta.url);
const problems = [];
const PLURAL = /_(zero|one|two|few|many|other)$/;
const [first, ...others] = LOCALES;

const extra = readdirSync(folder).filter((name) => !LOCALES.includes(name));
for (const name of extra) problems.push(`src/locales/${name} is not a language in scripts/pages.mjs`);

/** Every text of a file, by its path, with the plural forms of one text together. */
function textsOf(value, path = "", into = new Map()) {
  if (typeof value === "string") {
    const name = path.replace(PLURAL, "");
    const entry = into.get(name) ?? { texts: [], forms: [] };
    entry.texts.push(value);
    if (PLURAL.test(path)) entry.forms.push(path.match(PLURAL)[1]);
    into.set(name, entry);
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) textsOf(child, path ? `${path}.${key}` : key, into);
  } else problems.push(`${path}: ${JSON.stringify(value)} is not a text`);
  return into;
}

const marks = (texts) => [...new Set(texts.flatMap((text) => text.match(/\{\{.*?\}\}|<\/?\w+>/g) ?? []))].filter((mark) => mark !== "{{count}}").sort().join(" ");
const byList = (entries) => {
  const lists = new Map();
  for (const [name, { texts }] of entries) {
    const list = name.replace(/\.\d+$/, "");
    lists.set(list, [...(lists.get(list) ?? []), ...texts]);
  }
  return lists;
};
const load = (locale, file) => textsOf(JSON.parse(readFileSync(new URL(`${locale}/${file}`, folder), "utf8")));
const filesOf = (locale) => readdirSync(new URL(`${locale}/`, folder)).sort();

let total = 0;
for (const locale of LOCALES) {
  const forms = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
  for (const file of filesOf(locale))
    for (const [name, entry] of load(locale, file)) {
      if (entry.texts.some((text) => !text.trim())) problems.push(`${locale}/${file}: ${name} is empty`);
      if (entry.forms.length && [...entry.forms].sort().join() !== [...forms].sort().join()) problems.push(`${locale}/${file}: ${name} has the plural forms ${entry.forms.join(", ")}, expected ${forms.join(", ")}`);
    }
}
for (const locale of others) {
  if (filesOf(first).join() !== filesOf(locale).join()) problems.push(`src/locales/${locale} and src/locales/${first} hold different files`);
  for (const file of filesOf(first).filter((name) => filesOf(locale).includes(name))) {
    const [a, b] = [load(first, file), load(locale, file)];
    total += a.size;
    for (const name of a.keys()) if (!b.has(name)) problems.push(`${locale}/${file} has no ${name}`);
    for (const name of b.keys()) if (!a.has(name)) problems.push(`${first}/${file} has no ${name}`);
    // Notes in a list may say the same thing in another place, so the marks of a list are compared together.
    const [listsA, listsB] = [byList(a), byList(b)];
    for (const [name, texts] of listsA) if (listsB.has(name) && marks(texts) !== marks(listsB.get(name))) problems.push(`${file}: ${name} has "${marks(texts)}" in ${first} and "${marks(listsB.get(name))}" in ${locale}`);
  }
}

if (problems.length) {
  console.error(`check-locales: ${problems.length} problem${problems.length === 1 ? "" : "s"}`);
  for (const text of problems) console.error(`  - ${text}`);
  process.exit(1);
}
console.log(`check-locales: ${total} texts agree in ${LOCALES.join(", ")}`);
