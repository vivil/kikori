import { documentUrl, screenUrl } from "./pageUrls.js";
import { createHash } from "node:crypto";
import type { EvidenceRef } from "../summary.js";

/**
 * 判断材料の 1 件ごとに付ける ID。
 *
 * 判断 (judgments) は、根拠にした材料をこの ID で指す。監査の結果から、判断のもとになった材料までたどれるようにするためである。
 * ID は、達成基準の番号と、材料の中身 (一覧の名前、セレクター、文言) から作る。同じページの同じ材料には、いつ集めても同じ ID が付く。
 * ID に入れるのは一部の値だけで、材料の全体を指す ID は、中身が変わっても変わらない。中身が集めたときと同じかは、digest で確かめる。
 */

/** ID を付けた材料。digest は、材料の中身から作る値。集め直した材料と比べて、中身が変わったかを確かめる。 */
export interface KnownEvidence {
  ref: EvidenceRef;
  digest: string;
}

/** 材料の全体を指す ID。一覧になっていない材料 (ページのタイトルなど) や、あるはずのものがないことを根拠にするときに使う。 */
export const wholeEvidenceId = (criterion: string): string => `${criterion}:all`;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const short = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value.replace(/\s+/g, " ").trim().slice(0, 120) : undefined);

/** 動画のコマの記録。集め直すときはコマを撮らないので、材料の全体の digest には入れない。 */
const FRAME_KEYS = ["frames", "framesNote"];
/** 画像と動画の一覧。size は表示した大きさで、動いている画像や、読み込みの途中の動画では集めるたびに変わるので、digest には入れない。 */
const SIZED_LISTS = ["images", "media", "autoplayingMedia"];

const digestOf = (value: unknown): string => createHash("sha256").update(JSON.stringify(value) ?? "").digest("hex");
const settledEntry = (list: string, entry: unknown): unknown => {
  if (!SIZED_LISTS.includes(list) || !isRecord(entry)) return entry;
  const { size: _size, ...rest } = entry;
  return rest;
};
/** 材料の全体の digest。ID を付ける前の材料を渡す。 */
const digestOfWhole = (evidence: Record<string, unknown>): string =>
  digestOf(
    Object.entries(evidence)
      .filter(([key]) => !FRAME_KEYS.includes(key))
      .map(([key, value]) => [key, Array.isArray(value) ? value.map((entry) => settledEntry(key, entry)) : value]),
  );

/**
 * 1 つの達成基準の材料に ID を付ける。材料の直下にある、オブジェクトの一覧 (images、links、candidates など) の各要素に evidenceId を足す。
 * 同じ一覧を、いくつかの達成基準が分け合っていることがある (1.1.1 と 1.4.5 の images など)。一覧に書き込むと、後の達成基準の ID が前の材料に出るので、
 * 一覧は写しを作って置き換える。evidence は、達成基準ごとに別のオブジェクトを渡すこと。
 * 付けた ID と、それが指す箇所の一覧を返す。先頭は、材料の全体を指す ID。
 */
export function assignEvidenceIds(criterion: string, evidence: Record<string, unknown>): KnownEvidence[] {
  const known: KnownEvidence[] = [{ ref: { evidenceId: wholeEvidenceId(criterion), criterion, list: null }, digest: digestOfWhole(evidence) }];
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
      known.push({
        ref: { evidenceId: id, criterion, list, ...(selector !== undefined ? { selector } : {}), ...(text !== undefined ? { text } : {}) },
        digest: digestOf(settledEntry(list, content)),
      });
      return { evidenceId: id, ...content };
    });
  }
  return known;
}

/** URL と達成基準ごとに、最後に呼び出し側へ渡した材料を覚えておく。判断を受け取ったときに、いまの材料と比べるため。 */
const MAX_REMEMBERED = 50;
type Memory = Map<string, Map<string, Map<string, KnownEvidence>>>;
/** 渡された URL で集めた材料 */
const remembered: Memory = new Map();
/** ほかの URL から転送されて着いた先として集めた材料。その URL で直接集めた材料とは分け、上書きしない。 */
const landings: Memory = new Map();

/** SPA の画面 (#/a と #/b) は中身が違うので、別の URL として覚える。 */
const keyOf = (url: string): string => screenUrl(url) ?? documentUrl(url);

/** ID から材料を引ける形にする。 */
export const byEvidenceId = (known: KnownEvidence[]): Map<string, KnownEvidence> => new Map(known.map((each) => [each.ref.evidenceId, each]));

function remember(memory: Memory, url: string, criterion: string, known: KnownEvidence[]): void {
  const key = keyOf(url);
  const criteria = memory.get(key) ?? new Map<string, Map<string, KnownEvidence>>();
  criteria.set(criterion, byEvidenceId(known));
  // 使った URL を末尾に回し、古い URL から忘れる。
  memory.delete(key);
  memory.set(key, criteria);
  while (memory.size > MAX_REMEMBERED) memory.delete(memory.keys().next().value!);
}

/**
 * 集めた材料を、URL と達成基準ごとに覚える。同じ達成基準を集め直したら、古い材料は捨てる。
 * landed は、読み込みが終わったときの URL。転送されていれば、着いた先の材料としても覚える。
 */
export function rememberEvidence(url: string, criterion: string, known: KnownEvidence[], landed = url): void {
  remember(remembered, url, criterion, known);
  if (keyOf(landed) !== keyOf(url)) remember(landings, landed, criterion, known);
}

/**
 * 覚えている材料を、ID ごとに返す。その URL のその達成基準の材料を覚えていなければ undefined。
 * その URL で直接集めた材料があれば、転送で着いたときの材料より先に使う。別の URL から着いたときの材料を使うと、
 * 直す前の材料を忘れ、直したページに古い判断が残る。
 */
export function recallEvidence(url: string, criterion: string): ReadonlyMap<string, KnownEvidence> | undefined {
  const key = keyOf(url);
  return remembered.get(key)?.get(criterion) ?? landings.get(key)?.get(criterion);
}

/**
 * ID が指す材料が、いまもページに同じ中身であれば、いまの箇所を返す。なくなったか、中身が変わっていれば null。
 * before は判断のもとになった材料、now は集め直した材料。before がなければ (起動し直したあとなど)、ID が now にあるかだけを見る。
 */
export function currentEvidence(id: string, criterion: string, before: ReadonlyMap<string, KnownEvidence> | undefined, now: ReadonlyMap<string, KnownEvidence>): EvidenceRef | null {
  const shown = before?.get(id);
  if (shown?.ref.list === "frames") {
    // コマは撮り直さない。動画を含むほかの材料がすべて同じなら、コマも同じとみなす。
    const whole = wholeEvidenceId(criterion);
    return before!.get(whole)?.digest === now.get(whole)?.digest ? shown.ref : null;
  }
  const found = now.get(id);
  if (!found || (shown && shown.digest !== found.digest)) return null;
  return found.ref;
}

/** テスト用。覚えている材料をすべて忘れる。 */
export function forgetEvidence(): void {
  remembered.clear();
  landings.clear();
}
