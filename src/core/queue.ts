// The queue's score (slice 18): pure, browser-safe, integers only. A queue of hundreds is mostly false alerts, so a plain mean would reward calling
// everything false; the score is the mean, over the truth dispositions present, of each one's mean task score. No model and no clock.
import { roundDiv } from "./parts";
import { DISPOSITIONS } from "./triage";
import type { Disposition } from "./triage";

/**
 * One case of the queue. `truth` is the known answer's disposition (a cost part's truth) and `score` the task score of its published note, both
 * null when the case has none; `answered` the note's disposition (null when it states none); `cost` what the answer's cost part charged it, 0 to
 * 1000 (the answer carries its own matrix, so this module holds none). `seeded` rows are the improve material's, and are left out.
 */
export interface QueueRow { case: string; item: string | null; seeded: boolean; truth: Disposition | null; answered: Disposition | null; score: number | null; cost: number | null }
export type QueueMatrix = Record<Disposition, Record<Disposition | "none", number>>;

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/**
 * The queue's summary over the rows that count (not seeded, with a truth and a score): how many, the matrix of truth against what was answered
 * (`none` for no disposition), the cost summed, and the class-balanced score: the mean over the truth dispositions present of the mean of each
 * one's task scores, exact in integers and rounded once. Null when nothing counts.
 */
export function queueScore(rows: readonly QueueRow[]): { scored: number; matrix: QueueMatrix; cost: number; score: number | null } {
  const matrix = Object.fromEntries(DISPOSITIONS.map((t) => [t, Object.fromEntries([...DISPOSITIONS, "none"].map((a) => [a, 0]))])) as QueueMatrix;
  const sums = new Map<Disposition, { sum: number; n: number }>();
  let cost = 0, scored = 0;
  for (const r of rows) {
    if (r.seeded || r.truth === null || r.score === null) continue;
    scored += 1;
    matrix[r.truth][r.answered ?? "none"] += 1;
    cost += r.cost ?? 0;
    const c = sums.get(r.truth) ?? { sum: 0, n: 0 };
    sums.set(r.truth, { sum: c.sum + r.score, n: c.n + 1 });
  }
  if (sums.size === 0) return { scored, matrix, cost, score: null };
  const classes = [...sums.values()];
  const common = classes.reduce((l, c) => (l * c.n) / gcd(l, c.n), 1);
  const score = roundDiv(classes.reduce((a, c) => a + c.sum * (common / c.n), 0), common * classes.length);
  return { scored, matrix, cost, score };
}
