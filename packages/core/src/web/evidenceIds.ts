import { documentUrl, screenUrl } from "./pageUrls.js";
import { createHash } from "node:crypto";
import type { EvidenceRef } from "../summary.js";

/**
 * 判断材料の 1 件ごとに付ける ID。
 *
 * 判断 (judgments) は、根拠にした材料をこの ID で指す。監査の結果から、判断のもとになった材料までたどれるようにするためである。
 * ID は、達成基準の番号と、材料の中身 (一覧の名前、セレクター、文言) から作る。同じページの同じ材料には、いつ集めても同じ ID が付く。
 * 材料の中身が変われば ID も変わるので、古い材料への判断は、いまのページの材料に見つからないものとして扱える。
 */

/** 材料の全体を指す ID。一覧になっていない材料 (ページのタイトルなど) や、あるはずのものがないことを根拠にするときに使う。 */
export const wholeEvidenceId = (criterion: string): string => `${criterion}:all`;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const short = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value.replace(/\s+/g, " ").trim().slice(0, 120) : undefined);

/**
 * 1 つの達成基準の材料に ID を付ける。材料の直下にある、オブジェクトの一覧 (images、links、candidates など) の各要素に evidenceId を足す。
 * 同じ一覧を、いくつかの達成基準が分け合っていることがある (1.1.1 と 1.4.5 の images など)。一覧に書き込むと、後の達成基準の ID が前の材料に出るので、
 * 一覧は写しを作って置き換える。evidence は、達成基準ごとに別のオブジェクトを渡すこと。
 * 付けた ID と、それが指す箇所の一覧を返す。先頭は、材料の全体を指す ID。
 */
export function assignEvidenceIds(criterion: string, evidence: Record<string, unknown>): EvidenceRef[] {
  const refs: EvidenceRef[] = [{ evidenceId: wholeEvidenceId(criterion), criterion, list: null }];
  const used = new Set<string>();
  for (const [list, value] of Object.entries(evidence)) {
    if (!Array.isArray(value)) continue;
    evidence[list] = value.map((entry: unknown) => {
      if (!isRecord(entry)) return entry;
      const { evidenceId: _old, ...content } = entry;
      const selector = short(content.selector);
      const text = short(content.text) ?? short(content.name) ?? short(content.alt) ?? short(content.title);
      // セレクターのある材料は、セレクターと文言で決める。ない材料は、中身の全体で決める。
      const basis = selector !== undefined ? `${list}|${selector}|${text ?? ""}` : `${list}|${JSON.stringify(content)}`;
      const hash = createHash("sha256").update(`${criterion}|${basis}`).digest("hex").slice(0, 8);
      let id = `${criterion}:${hash}`;
      for (let n = 2; used.has(id); n++) id = `${criterion}:${hash}-${n}`;
      used.add(id);
      refs.push({ evidenceId: id, criterion, list, ...(selector !== undefined ? { selector } : {}), ...(text !== undefined ? { text } : {}) });
      return { evidenceId: id, ...content };
    });
  }
  return refs;
}

/** URL ごとに、最後に集めた材料の ID を覚えておく。判断を受け取ったときに、材料を集め直さずに照らし合わせるため。 */
const MAX_REMEMBERED = 50;
const remembered = new Map<string, Map<string, EvidenceRef>>();

/** SPA の画面 (#/a と #/b) は中身が違うので、別の URL として覚える。 */
const keyOf = (url: string): string => screenUrl(url) ?? documentUrl(url);

/** 集めた材料の ID を、URL と達成基準ごとに覚える。同じ達成基準を集め直したら、古い ID は捨てる。 */
export function rememberEvidence(url: string, criterion: string, refs: EvidenceRef[]): void {
  const key = keyOf(url);
  const known = remembered.get(key) ?? new Map<string, EvidenceRef>();
  for (const [id, ref] of known) if (ref.criterion === criterion) known.delete(id);
  for (const ref of refs) known.set(ref.evidenceId, ref);
  // 使った URL を末尾に回し、古い URL から忘れる。
  remembered.delete(key);
  remembered.set(key, known);
  while (remembered.size > MAX_REMEMBERED) remembered.delete(remembered.keys().next().value!);
}

/** 覚えている材料から、ID が指す箇所を返す。その URL のその達成基準の材料を覚えていなければ undefined、覚えていて ID がなければ null。 */
export function lookUpEvidence(url: string, criterion: string, evidenceId: string): EvidenceRef | null | undefined {
  const known = remembered.get(keyOf(url));
  if (!known || ![...known.values()].some((ref) => ref.criterion === criterion)) return undefined;
  const ref = known.get(evidenceId);
  return ref && ref.criterion === criterion ? ref : null;
}

/** テスト用。覚えている材料をすべて忘れる。 */
export function forgetEvidence(): void {
  remembered.clear();
}
