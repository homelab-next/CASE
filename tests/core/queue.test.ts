// Slice 18, Task 6: the class-balanced queue score, pure and in integers. A queue of hundreds is mostly false alerts: a plain mean would reward
// calling everything false, so the score is the mean over the truth dispositions present of each one's mean task score.
import { expect, test } from "bun:test";
import { queueScore } from "../../src/core/queue";
import type { QueueRow } from "../../src/core/queue";
import { DISPOSITIONS } from "../../src/core/triage";
import type { Disposition } from "../../src/core/triage";

const row = (over: Partial<QueueRow> = {}): QueueRow => ({ case: "CASE-1", item: "q-20260101-0001", seeded: false, truth: "fp", answered: "fp", score: 1000, cost: 0, ...over });
const many = (n: number, over: Partial<QueueRow>): QueueRow[] => Array.from({ length: n }, (_, i) => row({ case: `CASE-${i + 1}`, ...over }));

test("an empty queue has no score and an all-zero matrix", () => {
  const q = queueScore([]);
  expect(q.score).toBeNull();
  expect(q.scored).toBe(0);
  expect(q.cost).toBe(0);
  for (const t of DISPOSITIONS) {
    expect(Object.keys(q.matrix[t]).sort()).toEqual([...DISPOSITIONS, "none"].sort());
    expect(Object.values(q.matrix[t]).every((n) => n === 0)).toBe(true);
  }
});

test("one class scores its mean, rounded half up", () => {
  // (1000 + 999 + 999) / 3 = 999.33 -> 999; with two rows (1000, 999) the half rounds up
  expect(queueScore([row({ score: 1000 }), row({ score: 999 }), row({ score: 999 })]).score).toBe(999);
  expect(queueScore([row({ score: 1000 }), row({ score: 999 })]).score).toBe(1000);
});

test("three classes weigh equally whatever their sizes: all-fp over 6 hostile, 3 benign and 200 false items scores 633, cost 6300", () => {
  const rows = [
    ...many(6, { truth: "tp-escalate", answered: "fp", score: 0, cost: 1000 }),
    ...many(3, { truth: "benign-tp", answered: "fp", score: 900, cost: 100 }),
    ...many(200, { truth: "fp", answered: "fp", score: 1000, cost: 0 }),
  ];
  const q = queueScore(rows);
  expect(q.scored).toBe(209);
  expect(q.cost).toBe(6300);
  // (0 + 900 + 1000) / 3 = 633.33
  expect(q.score).toBe(633);
  expect(q.matrix["tp-escalate"].fp).toBe(6);
  expect(q.matrix["benign-tp"].fp).toBe(3);
  expect(q.matrix.fp.fp).toBe(200);
  expect(q.matrix.fp["tp-escalate"]).toBe(0);
});

test("a class mean is exact: the mean of means is rounded once", () => {
  // class tp-escalate: (1000 + 0) / 2 = 500; class fp: (1000 + 1000 + 999) / 3 = 999.67; mean = (500 + 999.667) / 2 = 749.83 -> 750
  const q = queueScore([
    row({ truth: "tp-escalate", answered: "tp-escalate", score: 1000 }), row({ truth: "tp-escalate", answered: "fp", score: 0, cost: 1000 }),
    row({ score: 1000 }), row({ score: 1000 }), row({ score: 999 }),
  ]);
  expect(q.score).toBe(750);
});

test("unscored rows, seeded rows and rows with no truth are left out; an unanswered row is the matrix's none", () => {
  const q = queueScore([
    row({ score: null }), row({ seeded: true }), row({ truth: null }), row({ item: null, truth: null }),
    row({ truth: "tp-escalate", answered: null, score: 0, cost: 1000 }),
  ]);
  expect(q.scored).toBe(1);
  expect(q.matrix["tp-escalate"].none).toBe(1);
  expect(q.cost).toBe(1000);
  expect(q.score).toBe(0);
});

test("every cell of the matrix counts its rows", () => {
  const rows: QueueRow[] = [];
  for (const t of DISPOSITIONS) for (const a of [...DISPOSITIONS, null] as (Disposition | null)[]) rows.push(row({ truth: t, answered: a, score: t === a ? 1000 : 0, cost: t === a ? 0 : 1 }));
  const q = queueScore(rows);
  expect(q.scored).toBe(DISPOSITIONS.length * (DISPOSITIONS.length + 1));
  for (const t of DISPOSITIONS) for (const a of [...DISPOSITIONS, "none"] as const) expect(q.matrix[t][a]).toBe(1);
  // every off-diagonal cell costs 1
  expect(q.cost).toBe(DISPOSITIONS.length * DISPOSITIONS.length);
  // each class: one 1000 and five 0 -> mean 166.67 -> overall 166.67 -> 167
  expect(q.score).toBe(167);
});

test("queueScore is pure and takes no clock: the same rows give the same answer, and the rows are not changed", () => {
  const rows = [row(), row({ truth: "benign-tp", answered: "fp", score: 900, cost: 100 })];
  const copy = JSON.stringify(rows);
  expect(queueScore(rows)).toEqual(queueScore(rows));
  expect(JSON.stringify(rows)).toBe(copy);
});
