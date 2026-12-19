/**
 * 調べ役の補足 (ページを開いたときに withPage が付けたもの) と、判定の補足を、この順に合わせる。同じ文は 1 回だけ。
 */
export function notesOf(fromPage: string[] | undefined, fromVerdict: string[]): string[] {
  return [...new Set([...(fromPage ?? []), ...fromVerdict])];
}
