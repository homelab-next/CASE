// Slice 24, Task 3 (step 2): the `timeline` scorer and the `referral` field (rulings R7, R12). The lists and limits are PATH v0.11.1's (equal, by test); the score is integers through roundDiv:
// 1000 * recall (a truth key matches when |at - truth.at| <= skew_ms) * order agreement (the share of matched pairs in the truth's order; 1000 for fewer than two), shown in a worked table.
import { expect, test } from "bun:test";
import { PART_FIELDS as PATH_FIELDS, PART_SCORERS as PATH_SCORERS, REFERRALS as PATH_REFERRALS, STATEMENT_LIMITS as PATH_STATEMENTS, TIMELINE_LIMITS as PATH_TIMELINE, partsProblem as pathPartsProblem } from "pivot/synth/truth";
import { REFERRALS } from "../../src/core/envelope";
import { STATEMENT_LIMITS } from "../../src/core/evidence";
import * as parts from "../../src/core/parts";
import { CASE_PART_FIELDS, CASE_PART_SCORERS, TIMELINE_LIMITS, copyPart, isAnswerPart, partsProblem, producedOf, scorePart } from "../../src/core/parts";
import type { AnswerPart } from "../../src/core/parts";
import type { Product } from "../../src/core/types";

const base = (): Product => ({ objective: "o", question: "q", marking: "TLP:AMBER", summary: "s", key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "", sources: [], assumptions: [], change: "" });
const T0 = Date.parse("2026-03-02T09:00:00.000Z");
const at = (min: number): string => new Date(T0 + min * 60_000).toISOString();
const TRUTH = [{ key: "logon", at: at(0) }, { key: "stage", at: at(10) }, { key: "copy", at: at(20) }, { key: "wipe", at: at(30) }];
const part = (skew_ms = 0, truth = TRUTH, weight = 40): AnswerPart => ({ id: "timeline", scorer: "timeline", field: "timeline", weight, truth, skew_ms }) as AnswerPart;
const prod = (items: unknown): Product => ({ ...base(), kind: "status-report", timeline: items } as unknown as Product);

test("the lists and limits are PATH's own, and CASE's part lists are PATH's plus its own", () => {
  expect([...parts.PART_SCORERS]).toEqual([...PATH_SCORERS]);
  expect([...parts.PART_FIELDS]).toEqual([...PATH_FIELDS]);
  expect([...REFERRALS]).toEqual([...PATH_REFERRALS]);
  expect(TIMELINE_LIMITS).toEqual(PATH_TIMELINE);
  expect(STATEMENT_LIMITS).toEqual(PATH_STATEMENTS);
  expect(CASE_PART_SCORERS).toContain("timeline");
  expect(CASE_PART_FIELDS).toContain("referral");
  expect(CASE_PART_FIELDS).toContain("timeline");
});

test("a worked table: full match, one missing key, one out of order, skew at and one over the tolerance", () => {
  const ok = TRUTH.map((t) => ({ ...t }));
  const rows: [string, unknown, number, number][] = [
    ["full match", ok, 0, 1000],
    ["one of four missing: recall 750", ok.slice(0, 3), 0, 750],
    ["none match", [{ key: "other", at: at(0) }], 0, 0],
    // stage and copy swapped in time: of the six matched pairs one (stage, copy) is inverted: order 5/6 -> 833; recall 1000
    ["one pair out of order", [{ key: "logon", at: at(0) }, { key: "stage", at: at(25) }, { key: "copy", at: at(15) }, { key: "wipe", at: at(40) }], 600_000_000, 833],
    ["skew exactly at the tolerance", ok.map((t) => ({ ...t, at: at(7 + (Date.parse(t.at) - T0) / 60_000) })), 7 * 60_000, 1000],
    ["skew one ms over the tolerance (all four miss)", ok.map((t) => ({ ...t, at: new Date(Date.parse(t.at) + 7 * 60_000 + 1).toISOString() })), 7 * 60_000, 0],
    ["one matched key alone: order is 1000, recall 250", [{ key: "copy", at: at(20) }], 0, 250],
  ];
  for (const [name, items, skew, want] of rows) expect(scorePart(part(skew === 600_000_000 ? 3_600_000 : skew), prod(items)).score, name).toBe(want);
});

test("the recall rounds through roundDiv (a half rounded up) and the order multiplies it", () => {
  // 2 of 3 matched: recall 667; both matched pairs in order: 667
  const t3 = TRUTH.slice(0, 3);
  expect(scorePart(part(0, t3), prod([t3[0], t3[1]])).score).toBe(667);
  // 2 of 3 matched and inverted: 667 * 0 / 1000 = 0
  expect(scorePart(part(0, t3), prod([{ key: "logon", at: at(10) }, { key: "stage", at: at(0) }])).score).toBe(0);
});

test("alternative spellings of a produced key or time: case and spaces fold, a non-timestamp or a wrong shape never matches, a second entry of a key is ignored", () => {
  expect(scorePart(part(), prod([{ key: " LOGON ", at: at(0) }])).score).toBe(250);
  expect(scorePart(part(), prod([{ key: "logon", at: "not a time" }])).score).toBe(0);
  expect(scorePart(part(), prod([{ key: "logon", at: at(0) }, { key: "logon", at: at(99) }])).score).toBe(250);
  expect(scorePart(part(), prod([{ key: "logon", at: at(0) }, { key: "logon", at: at(0) }])).score).toBe(250);
  expect(scorePart(part(), prod("logon")).score).toBe(0);
  expect(scorePart(part(), prod([{ key: "logon", at: at(0), extra: 1 }])).score).toBe(0);
  expect(scorePart(part(), prod([{ key: "logon", at: 5 }])).score).toBe(0);
  expect(scorePart(part(), base()).score).toBe(0);
});

test("a product's timeline holds at most 64 items: 64 are read, 65 are not a timeline", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `k${i}`, at: at(i) }));
  const truth64 = many(64);
  expect(scorePart(part(0, truth64), prod(many(64))).score).toBe(1000);
  expect(producedOf("timeline", prod(many(65)))).toBeNull();
  expect(scorePart(part(0, truth64), prod(many(65))).score).toBe(0);
});

test("an empty truth scores 1000 for an empty timeline and 0 for any item", () => {
  expect(scorePart(part(0, []), prod([])).score).toBe(1000);
  expect(scorePart(part(0, []), prod([{ key: "x", at: at(0) }])).score).toBe(0);
});

test("validation: exact keys, a key of lower-case machine text, a Z time, unique keys, 64 and 65 items, skew from 0 to 3 600 000 (at and one over), the weight", () => {
  expect(partsProblem([part(0)], 0)).toBeNull();
  expect(isAnswerPart(part(3_600_000))).toBe(true);
  expect(isAnswerPart(part(3_600_001))).toBe(false);
  expect(isAnswerPart(part(-1))).toBe(false);
  expect(isAnswerPart(part(1.5))).toBe(false);
  expect(isAnswerPart({ ...part(), skew_ms: "0" })).toBe(false);
  expect(isAnswerPart({ ...part(), extra: 1 })).toBe(false);
  expect(isAnswerPart({ ...part(), weight: 0 })).toBe(false);
  const { skew_ms: _s, ...noSkew } = part() as unknown as Record<string, unknown>;
  expect(isAnswerPart(noSkew)).toBe(false);
  for (const bad of [{ key: "Logon", at: at(0) }, { key: " logon", at: at(0) }, { key: "", at: at(0) }, { key: "-x", at: at(0) }, { key: "a b", at: at(0) }, { key: "x".repeat(201), at: at(0) }, { key: "logon", at: "2026-03-02T09:00:00+00:00" }, { key: "logon", at: "2026-03-02" }, { key: "logon", at: at(0), more: 1 }, { key: "logon" }]) {
    expect(isAnswerPart(part(0, [bad] as never)), JSON.stringify(bad)).toBe(false);
  }
  expect(isAnswerPart(part(0, [{ key: "a", at: at(0) }, { key: "a", at: at(1) }]))).toBe(false);
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `k${i}`, at: at(i) }));
  expect(isAnswerPart(part(0, many(64)))).toBe(true);
  expect(isAnswerPart(part(0, many(65)))).toBe(false);
  expect(copyPart(part(60_000))).toEqual(part(60_000));
  // only the timeline scorer reads timeline, and the timeline scorer reads nothing else
  expect(partsProblem([{ id: "t", scorer: "set", field: "timeline", weight: 1, truth: [] }], 0)).toContain("does not read the field");
  expect(partsProblem([{ ...part(), field: "entities" }], 0)).toContain("does not read the field");
});

test("PATH's own validator and CASE's agree on every timeline part above, and on the referral label", () => {
  const cases: unknown[] = [part(0), part(3_600_001), { ...part(), extra: 1 }, part(0, [{ key: "A", at: at(0) }] as never), part(0, [{ key: "a", at: at(0) }, { key: "a", at: at(1) }])];
  for (const c of cases) expect(partsProblem([c], 0) === null, JSON.stringify(c)).toBe(pathPartsProblem([c as never]) === null);
  for (const v of ["refer", "hold", "decline", "Refer", "bogus"]) {
    const c = { id: "referral", scorer: "label", field: "referral", weight: 30, truth: v };
    expect(partsProblem([c], 0) === null, v).toBe(pathPartsProblem([c as never]) === null);
  }
});

test("the referral label: PATH's three words, a cost matrix by credit, a forbid on the cleared outcome, an old product states none", () => {
  const label = { id: "referral", scorer: "label", field: "referral", weight: 30, truth: "refer", credit: { hold: 400 } } as AnswerPart;
  const forbid = { id: "no-decline", scorer: "forbid", field: "referral", values: ["decline"] } as AnswerPart;
  expect(partsProblem([label, forbid], 0)).toBeNull();
  expect(partsProblem([{ ...label, truth: "bogus" }], 0)).toContain("truth is one of");
  expect(partsProblem([{ ...forbid, values: ["maybe"] }], 0)).toContain("values are labels");
  const decision = (r: unknown): Product => ({ ...base(), kind: "decision-record", variant: "referral", referral: r } as unknown as Product);
  expect(scorePart(label, decision("refer")).score).toBe(1000);
  expect(scorePart(label, decision("hold")).score).toBe(400);
  expect(scorePart(label, decision("decline")).score).toBe(0);
  expect(scorePart(label, decision("REFER")).score).toBe(0);
  expect(scorePart(label, decision(["refer"])).score).toBe(0);
  expect(scorePart(label, base()).score).toBe(0);
  expect(scorePart(forbid, decision("decline"))).toEqual({ id: "no-decline", score: 0, hit: true });
});
