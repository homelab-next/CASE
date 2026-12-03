// Slice 20, Task 4: the CASE-only part `lead` (how long before the impact a warning was given), forbid on a sitrep's scope, and a metric part on a
// status report's metrics. Every expected number is worked by hand beside it.
import { expect, test } from "bun:test";
import { CASE_PART_FIELDS, CASE_PART_SCORERS, PART_FIELDS, PART_SCORERS, combineParts, copyPart, isAnswerPart, partsProblem, producedOf, scorePart } from "../../src/core/parts";
import type { AnswerPart } from "../../src/core/parts";
import type { Product } from "../../src/core/types";

const H = 3_600_000;
const IMPACT = "2026-12-15T12:00:00.000Z";
const T = Date.parse(IMPACT);
const at = (ms: number): string => new Date(ms).toISOString();
const FULL = 24 * H;
const base = (): Product => ({ objective: "o", question: "q", marking: "TLP:GREEN", summary: "s", key_findings: [], gaps_and_limits: "g", alternatives: "a", assessment: "x", sources: [], assumptions: [], change: "" });
const entity = (value: string) => ({ role: "affected", type: "host", value, cites: ["c1"] });
const warning = (as_of: string, scope = ["ws-7.example"]): Product => ({
  ...base(), kind: "sitrep", variant: "warning", as_of, horizon: null, state: { level: "warn", indicators: [{ id: "i", hit: true, cites: ["c1"] }], scope: scope.map(entity) },
}) as unknown as Product;
const tick = (as_of: string): Product => ({ ...base(), kind: "sitrep", variant: "watch-tick", as_of, horizon: null, state: { level: "clear", indicators: [], scope: [] } }) as unknown as Product;
const lead: AnswerPart = { id: "lead-ws7", scorer: "lead", field: "warned", weight: 40, truth: { impact_at: IMPACT, full_ms: FULL } };
const score = (p: Product | null): number => (p === null ? 0 : scorePart(lead, p).score);

test("lead: no warning 0, late 0, exactly at the impact 0, half of full_ms 500, at or beyond full_ms 1000", () => {
  expect(score(null)).toBe(0);
  expect(score(base())).toBe(0); // an assessment states no warning
  expect(score(tick(at(T - 20 * H)))).toBe(0); // a watch-tick is not a warning
  expect(score(warning(at(T + H)))).toBe(0); // 1 hour late
  expect(score(warning(at(T)))).toBe(0); // exactly at the impact: no lead
  expect(score(warning(at(T - 12 * H)))).toBe(500); // 12h of 24h: 1000 * 12 / 24 = 500
  expect(score(warning(at(T - 24 * H)))).toBe(1000);
  expect(score(warning(at(T - 40 * H)))).toBe(1000); // beyond full: capped
  expect(score(warning(at(T - 1)))).toBe(0); // 1 ms of 86 400 000: 1000 / 86 400 000 rounds to 0
  expect(score(warning(at(T - 8 * H)))).toBe(333); // 1000 * 8 / 24 = 333.3, rounded in integers
  expect(score(warning(at(T - 16 * H)))).toBe(667); // 666.7 rounds to 667
});

test("a warning about an entity truth calls benign is a forbid hit and zeroes the task; a cleared tick is not", () => {
  const forbid: AnswerPart = { id: "benign-ws9", scorer: "forbid", field: "entities", values: ["host:ws-9.example"] };
  expect(scorePart(forbid, warning(at(T - 12 * H), ["ws-9.example"]))).toEqual({ id: "benign-ws9", score: 0, hit: true });
  expect(scorePart(forbid, warning(at(T - 12 * H)))).toEqual({ id: "benign-ws9", score: 1000 });
  expect(scorePart(forbid, tick(at(T)))).toEqual({ id: "benign-ws9", score: 1000 });
  const parts = [lead, forbid];
  expect(combineParts(parts, 0, null, warning(at(T - 24 * H), ["ws-9.example"]))).toMatchObject({ score: 0, failed: ["benign-ws9"] });
  expect(combineParts(parts, 0, null, warning(at(T - 24 * H)))).toMatchObject({ score: 1000, failed: [] });
  expect(producedOf("entities", warning(at(T), ["ws-7.example"]))).toEqual({ kind: "set", items: [{ key: "host:ws-7.example" }] });
});

test("a metric part on metrics reads the status report's value of the metric it selects", () => {
  const stp = { ...base(), kind: "status-report", variant: "posture", period: { from: at(T - 7 * 24 * H), to: at(T) }, metrics: [
    { id: "alerts-high", definition: "d", value: 12, previous: 10, delta: 2, explanation: "" }, { id: "sources", definition: "d", value: 5, previous: null, delta: null, explanation: "" },
  ] } as unknown as Product;
  const part = (select: string, truth: number, tolerance = 0): AnswerPart => ({ id: "m", scorer: "metric", field: "metrics", weight: 10, truth, tolerance, select });
  expect(scorePart(part("alerts-high", 12), stp).score).toBe(1000);
  expect(scorePart(part("alerts-high", 13), stp).score).toBe(0);
  expect(scorePart(part("alerts-high", 13, 1), stp).score).toBe(1000);
  expect(scorePart(part("sources", 5), stp).score).toBe(1000);
  expect(scorePart(part("absent", 5), stp).score).toBe(0);
  expect(scorePart(part("alerts-high", 12), base()).score).toBe(0);
});

test("the lists: PATH's own are as they were, CASE's add lead, metrics, warned and (slice 25) effect", () => {
  expect([...PART_SCORERS]).toEqual(["label", "set", "interval", "metric", "forbid", "cost", "timeline", "calibration"]);
  expect([...PART_FIELDS]).toEqual(["verdict", "entities", "window", "items", "coverage", "disposition", "route", "category", "inquiry", "deconfliction", "notify", "referral", "timeline", "claims", "judgments"]);
  expect([...CASE_PART_SCORERS]).toEqual([...PART_SCORERS, "lead"]);
  expect([...CASE_PART_FIELDS]).toEqual([...PART_FIELDS, "metrics", "warned", "effect"]);
});

test("validation: a lead part is a weight, an ISO impact and a positive full_ms; only the lead scorer reads warned; metrics needs select", () => {
  expect(partsProblem([lead], 0)).toBeNull();
  expect(isAnswerPart(lead)).toBe(true);
  expect(copyPart(lead)).toEqual(lead);
  expect(partsProblem([{ ...lead, truth: { impact_at: "soon", full_ms: FULL } }], 0)).toContain("truth is { impact_at: an ISO time, full_ms }");
  expect(partsProblem([{ ...lead, truth: { impact_at: IMPACT, full_ms: 0 } }], 0)).toContain("full_ms is a positive whole number");
  expect(partsProblem([{ ...lead, truth: { impact_at: IMPACT, full_ms: FULL, extra: 1 } }], 0)).toContain("truth is { impact_at");
  expect(partsProblem([{ ...lead, weight: 0 }], 0)).toContain("weight is a whole number");
  expect(partsProblem([{ ...lead, extra: 1 }], 0)).toContain(`a lead part has no "extra"`);
  expect(partsProblem([{ id: "x", scorer: "label", field: "warned", weight: 1, truth: "hostile" }], 0)).toContain(`the scorer "label" does not read the field "warned"`);
  expect(partsProblem([{ id: "x", scorer: "metric", field: "metrics", weight: 1, truth: 3, tolerance: 0 }], 0)).toContain("names the metric it reads with select");
  expect(partsProblem([{ id: "x", scorer: "metric", field: "metrics", weight: 1, truth: 3, tolerance: 0, select: "sources" }], 0)).toBeNull();
});
