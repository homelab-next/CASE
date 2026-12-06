// Small readings the lenses and panels share.

/** A count and its word: "1 hop", "2 hops". */
export const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** A budget as typed: a number above zero, else null. */
export function budgetOf(text: string): number | null {
  const t = text.trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : null;
}
