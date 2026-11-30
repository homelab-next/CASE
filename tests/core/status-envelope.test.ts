// Slice 20, Task 4: the status-report (ST) and sitrep (SR) kinds. Each refusal has its sentence; the numbers are checked against what code computes
// (the basis), and a sitrep's as_of against the time of its own draft entry. Synthetic values only.
import { expect, test } from "bun:test";
import { PRODUCT_KINDS, envelopeProblem, kindOf } from "../../src/core/envelope";
import type { StatusBasis } from "../../src/core/envelope";
import type { Product } from "../../src/core/types";

const base = (): Product => ({
  objective: "Report", question: "What changed?", marking: "TLP:GREEN", summary: "s", key_findings: [], gaps_and_limits: "g", alternatives: "a", assessment: "x", sources: [], assumptions: [], change: "",
});
const metric = (id: string, over: Record<string, unknown> = {}) => ({ id, definition: `${id} counted`, value: 12, previous: 10, delta: 2, explanation: "two more", ...over });
const st = (metrics: unknown[] = [metric("alerts-high")], extra: Record<string, unknown> = {}): Product =>
  ({ ...base(), kind: "status-report", variant: "posture", period: { from: "2026-12-07T00:00:00.000Z", to: "2026-12-14T00:00:00.000Z" }, metrics, ...extra }) as unknown as Product;
const AT = "2026-12-14T06:00:00.000Z";
const entity = { role: "affected", type: "host", value: "ws-7.example", cites: ["c1"] };
const hit = { id: "rule-family-a", hit: true, cites: ["c1"] };
const sr = (state: Record<string, unknown>, extra: Record<string, unknown> = {}): Product =>
  ({ ...base(), kind: "sitrep", variant: "warning", as_of: AT, horizon: { hours: 24 }, state: { level: "warn", indicators: [hit], scope: [entity], ...state }, ...extra }) as unknown as Product;
const live = { card: (id: string) => (id === "c1" ? { live: true, statement: false, sha256: "" } : id === "c9" ? { live: false, statement: false, sha256: "" } : null) };

test("the two kinds are product kinds, and a product of today is read as before", () => {
  expect([...PRODUCT_KINDS].slice(-2)).toEqual(["status-report", "sitrep"]);
  expect(kindOf(st())).toBe("status-report");
  expect(kindOf(sr({}))).toBe("sitrep");
  expect(kindOf(base())).toBe("assessment");
  expect(envelopeProblem(base())).toBeNull();
});

test("a well-formed status report holds; a first week has previous and delta null", () => {
  expect(envelopeProblem(st())).toBeNull();
  expect(envelopeProblem(st([metric("alerts-high", { previous: null, delta: null, explanation: "" })]))).toBeNull();
  expect(envelopeProblem(st([metric("members", { members: ["a", "b"] })]))).toBeNull();
});

test("a wrong delta, a duplicate id, a 25th metric, 201 members and a stray field are each refused with their sentence", () => {
  expect(envelopeProblem(st([metric("m", { delta: 5 })]))).toContain("metric m's delta is 5, its value less its previous is 2");
  expect(envelopeProblem(st([metric("m", { previous: null })]))).toContain("delta is null exactly when its previous is");
  expect(envelopeProblem(st([metric("m"), metric("m")]))).toContain("metric m appears twice");
  expect(envelopeProblem(st(Array.from({ length: 25 }, (_, i) => metric(`m${i}`))))).toContain("1 to 24 metrics");
  expect(envelopeProblem(st(Array.from({ length: 24 }, (_, i) => metric(`m${i}`))))).toBeNull();
  const members = Array.from({ length: 201 }, (_, i) => `k${String(i).padStart(3, "0")}`);
  expect(envelopeProblem(st([metric("m", { members })]))).toContain("at most 200 keys");
  expect(envelopeProblem(st([metric("m", { members: ["b", "a"] })]))).toContain("sorted and unique");
  expect(envelopeProblem(st([metric("m", { explanation: "x".repeat(301) })]))).toContain("explanation is at most 300");
  expect(envelopeProblem(st([metric("m", { value: 1.5 })]))).toContain("value is a safe integer");
  expect(envelopeProblem(st([metric("m")], { changes: [{ target: "t", action: "a", reason: "r" }] }))).toContain(`may not hold "changes": it is an action request's`);
  expect(envelopeProblem(st([metric("m")], { as_of: AT }))).toContain(`may not hold "as_of": it is a sitrep's`);
  expect(envelopeProblem(st([metric("m")], { verdict: "benign" }))).toContain(`may not hold "verdict": it is an assessment's`);
  expect(envelopeProblem({ ...base(), metrics: [metric("m")] } as unknown as Product)).toContain(`may not hold "metrics": it is a status report's`);
  expect(envelopeProblem(st([metric("m")], { variant: "other" }))).toContain("variant is one of posture, vulnerability");
});

test("against what code computed: a value the cards do not give, a previous that is not the baseline's, the period, and the order", () => {
  const computed = (over: Record<string, unknown> = {}) => ({ id: "alerts-high", definition: "alerts-high counted", value: 12, previous: 10, delta: 2, ...over });
  const basis = (over: Partial<StatusBasis> = {}): StatusBasis => ({ period: { from: "2026-12-07T00:00:00.000Z", to: "2026-12-14T00:00:00.000Z" }, metrics: [computed()] as never, ...over });
  expect(envelopeProblem(st(), null, null, basis())).toBeNull();
  expect(envelopeProblem(st([metric("alerts-high", { value: 99, delta: 89 })]), null, null, basis())).toContain("value is 99, the cards give 12");
  expect(envelopeProblem(st([metric("alerts-high", { previous: 8, delta: 4 })]), null, null, basis())).toContain("previous is 8, the baseline's is 10");
  expect(envelopeProblem(st([metric("alerts-high", { previous: null, delta: null })]), null, null, basis())).toContain("previous is null, the baseline's is 10");
  expect(envelopeProblem(st(), null, null, basis({ period: { from: "2026-12-01T00:00:00.000Z", to: "2026-12-14T00:00:00.000Z" } }))).toContain("period is the case window");
  expect(envelopeProblem(st([metric("alerts-high"), metric("other")]), null, null, basis())).toContain("metrics are the stage's, in its order: alerts-high");
  expect(envelopeProblem(st([metric("alerts-high", { members: ["a"] })]), null, null, basis())).toContain("members are not the ones the cards give");
});

test("a sitrep: warning and watch-tick shapes, each refusal with its sentence", () => {
  expect(envelopeProblem(sr({}), null, live)).toBeNull();
  expect(envelopeProblem(sr({ level: "clear", indicators: [{ ...hit, hit: false }], scope: [] }, { variant: "watch-tick" }), null, live)).toBeNull();
  expect(envelopeProblem(sr({ level: "watch", indicators: [hit], scope: [] }, { variant: "watch-tick", horizon: null }), null, live)).toBeNull();
  expect(envelopeProblem(sr({ level: "clear" }), null, live)).toContain("a warning's level is warn");
  expect(envelopeProblem(sr({ indicators: [{ ...hit, hit: false }] }), null, live)).toContain("at least one indicator that hit");
  expect(envelopeProblem(sr({ scope: [] }), null, live)).toContain("at least one entity in its scope");
  expect(envelopeProblem(sr({ level: "watch", scope: [entity] }, { variant: "watch-tick" }), null, live)).toContain("names no entity in its scope");
  expect(envelopeProblem(sr({}, { variant: "watch-tick" }), null, live)).toContain("a watch-tick's level is clear or watch");
  expect(envelopeProblem(sr({}, { horizon: { hours: 169 } }), null, live)).toContain("horizon is null or { hours: 1 to 168 }");
  expect(envelopeProblem(sr({}, { as_of: "yesterday" }), null, live)).toContain("as_of is an ISO UTC instant");
  expect(envelopeProblem(sr({ indicators: [{ ...hit, cites: ["c9"] }] }), null, live)).toContain("cites c9, which is not a live card");
  expect(envelopeProblem(sr({ scope: [{ ...entity, cites: ["c2"] }] }), null, live)).toContain("cites c2, which is not a live card");
  expect(envelopeProblem(sr({}, { metrics: [] }), null, live)).toContain(`may not hold "metrics": it is a status report's`);
});

test("a sitrep's as_of is the draft entry's own time: an analyst-stated one is refused", () => {
  expect(envelopeProblem(sr({}), null, live, { as_of: AT })).toBeNull();
  expect(envelopeProblem(sr({}, { as_of: "2026-12-14T05:00:00.000Z" }), null, live, { as_of: AT })).toContain("as_of is the time of its own draft entry");
});
