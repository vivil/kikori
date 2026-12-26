import type { Unexamined } from "../types.js";

/**
 * 検査が見た範囲の台帳。上限で打ち切った所や読めなかった所を、達成基準ごとに記録する。
 *
 * 見ていない所が残る達成基準は「確かめた」に入れない。検査ごとに手で外すと、外し忘れた達成基準が「問題なし」に見えるので、
 * missed を呼べば必ず外れるようにする。調べた順番や、checked に足した時期には左右されない。
 */
export class Scope {
  readonly #check: string;
  readonly #checked = new Set<string>();
  readonly #missed: Unexamined[] = [];

  constructor(check: string) {
    this.#check = check;
  }

  /** 確かめた達成基準を足す。見ていない所が 1 つでも記録されていれば、result には出ない。 */
  checked(...ids: string[]): void {
    for (const id of ids) this.#checked.add(id);
  }

  /** 見ていない所を記録する。what には、何を見ていないかを 1 文で書く。 */
  missed(ids: readonly string[], what: string): void {
    for (const id of ids) if (!this.#missed.some((each) => each.id === id && each.what === what)) this.#missed.push({ id, feature: this.#check, what });
  }

  isMissed(id: string): boolean {
    return this.#missed.some((each) => each.id === id);
  }

  /** 結果に入れる形。partial には、実験的な検査だけが調べる範囲を渡す。その範囲は、調べた所の結果を打ち消さない。 */
  result(partial: readonly Unexamined[] = []): { checked: string[]; unexamined?: Unexamined[] } {
    const unexamined = [...partial, ...this.#missed];
    return { checked: [...this.#checked].filter((id) => !this.isMissed(id)), ...(unexamined.length > 0 ? { unexamined } : {}) };
  }
}
