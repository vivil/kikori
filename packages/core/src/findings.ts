import type { FailFinding, Finding, FindingFacts } from "./types.js";
import { tr } from "./i18n.js";

/**
 * 不適合の指摘は、このファイルの関数だけで作る。
 *
 * 型 FailFinding には、ほかの場所では作れない印が付いている。{ severity: "fail", … } をそのまま書くと、型の検査で止まる。
 * 不適合を作るには、証拠を渡す。証拠は、不適合と言い切るのに要る条件を、名前を付けて並べたもの。
 * 1 つでも確かめられていなければ、良いページを不適合にしないよう、要確認になる。
 */

/** 不適合を、何から確かめたか */
export type Basis =
  /** axe のルールが違反とした */
  | "axe"
  /** キー、ポインタ、値の変更などの操作をして、起きたことを記録した */
  | "operated"
  /** 描かれた画面や要素の大きさを測った */
  | "measured"
  /** ページの構造、属性、文章を読んだ */
  | "read"
  /** 複数のページを比べた */
  | "compared";

export interface Evidence {
  basis: Basis;
  /**
   * 確かめたこと。値は、確かめた結果そのものを渡す。
   * false、null、undefined、NaN、空の文字列、空の配列は、確かめられていないとみなす。0 は、測った値として認める。
   * 不適合を妨げる事情がないことは、noDoubt: doubt === null のように、ないと確かめた結果を渡す。
   */
  confirmed: Readonly<Record<string, unknown>>;
}

const holds = (value: unknown): boolean =>
  value !== null && value !== undefined && value !== false && value !== "" && !(typeof value === "number" && Number.isNaN(value)) && !(Array.isArray(value) && value.length === 0);

/** 証拠のうち、確かめられていない条件の名前。条件が 1 つもない証拠は、証拠とみなさない。 */
export function missingEvidence(evidence: Evidence): string[] {
  const entries = Object.entries(evidence.confirmed);
  return entries.length === 0 ? ["evidence"] : entries.filter(([, value]) => !holds(value)).map(([name]) => name);
}

/**
 * 不適合の指摘を作る。証拠が足りなければ要確認にし、足りない条件を message と details.unconfirmed に書く。
 * 不適合と要確認で文が違うときは、failOrReview を使う。
 */
export function failure(evidence: Evidence, facts: FindingFacts): Finding {
  const missing = missingEvidence(evidence);
  if (missing.length === 0) return { ...facts, severity: "fail" } as FailFinding;
  return {
    ...facts,
    severity: "review",
    message: `${facts.message}${tr(
      `ただし、不適合と言い切るのに要る条件 (${missing.join("、")}) を確かめられませんでした。人の目で確認してください。`,
      ` However, what is needed to call this a failure (${missing.join(", ")}) could not be confirmed. Please check it by hand.`,
    )}`,
    details: { ...facts.details, unconfirmed: missing },
  };
}

/**
 * 証拠がそろっていれば不適合を、そろっていなければ要確認を作る。
 * write は、どちらになったかを受け取って中身を書く。文と重みが食い違わないよう、文を選ぶ条件には、この引数を使う。
 */
export function failOrReview(evidence: Evidence, write: (proven: boolean) => FindingFacts): Finding {
  const proven = missingEvidence(evidence).length === 0;
  return proven ? failure(evidence, write(true)) : { ...write(false), severity: "review" };
}

/** すでに作った指摘を、要確認に下げる。details には、下げた理由を足せる。 */
export function lowerToReview(finding: Finding, details?: Record<string, unknown>): Finding {
  const { severity: _severity, ...facts } = finding;
  return { ...facts, severity: "review", ...(details ? { details: { ...finding.details, ...details } } : {}) };
}
