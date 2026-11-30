// Slice 21, Task 2: the three new compare rules (no-rows, max, baseline), the controls and baseline files, and the criterion: each control's test run in code over stored
// results, items `measured` with their `control`, a deviation waived (never hidden) by an active exception of the bound snapshot at the item's instant.
import { expect, test } from "bun:test";
import { compareRows, compareRulesProblem, RULE_ITEMS_MAX } from "../../src/core/compare";
import type { CompareInputs, CompareRule } from "../../src/core/compare";
import { BASELINE_MEMBERS_MAX, baselineProblem, CONTROLS_MAX, controlsProblem, criterionRows, isCriterionInputs, waiverOf } from "../../src/core/criterion";
import type { CriterionInputs } from "../../src/core/criterion";
import type { Snapshot } from "../../src/core/register";

const W = { from: "2026-12-07T00:00:00.000Z", to: "2026-12-14T00:00:00.000Z" };
const RES: Record<string, { columns: string[]; rows: (string | number)[][] }> = {};
const rowsOf = (blob: string) => (Object.hasOwn(RES, blob) ? RES[blob]! : null);
const result = (pivot: string, columns: string[], rows: (string | number)[][], extra: Record<string, unknown> = {}) => {
  RES[`b-${pivot}`] = { columns, rows };
  return { card: `c-${pivot}`, step: `s-${pivot}`, pivot, blob: `b-${pivot}`, ...extra };
};
const inputs = (rules: CompareRule[], results: ReturnType<typeof result>[], over: Partial<CompareInputs> = {}): CompareInputs =>
  ({ format: 1, rules, declared: [], window: W, results, ...over }) as CompareInputs;
const NO_ROWS: CompareRule = { rule: "no-rows", pivot: "crit", entity: "findings", key: "host" };
const MAX: CompareRule = { rule: "max", pivot: "age", entity: "patching", key: "host", column: "days", agg: "max", max: 30 };
const BASE: CompareRule = { rule: "baseline", pivot: "seen", entity: "inventory", key: "host", baseline: "hosts-a", kind: "host" };
const BASELINE = { id: "hosts-a", hash: "f".repeat(64), declared: [{ kind: "host", members: ["host-a.example", "host-b.example"] }] };

test("rule kinds: the new ones are checked with a sentence each", () => {
  expect(compareRulesProblem([NO_ROWS, MAX, BASE])).toBeNull();
  const bad: [unknown, RegExp][] = [
    [{ ...NO_ROWS, extra: 1 }, /unknown key "extra"/], [{ rule: "no-rows", pivot: "crit", entity: "f" }, /needs key/], [{ ...MAX, agg: "avg" }, /agg is one of/], [{ ...MAX, max: -1 }, /max is a whole number/],
    [{ ...MAX, max: 1.5 }, /max is a whole number/], [{ ...BASE, kind: "" }, /kind is a name/], [{ ...BASE, baseline: 3 }, /baseline is a name/],
  ];
  for (const [r, why] of bad) expect(compareRulesProblem([r]) ?? "no problem").toMatch(why);
});

test("no-rows: every row is a deviate item keyed by a column; none gives one conform item", () => {
  const none = compareRows(inputs([NO_ROWS], [result("crit", ["host", "cve"], [])]), rowsOf);
  expect(none.items).toHaveLength(1);
  expect(none.items[0]).toMatchObject({ entity: "findings", verdict: "conform", basis: "measured", cites: ["c-crit"] });
  const two = compareRows(inputs([NO_ROWS], [result("crit", ["host", "cve"], [["host-b.example", "CVE-1"], ["host-a.example", "CVE-2"]])]), rowsOf);
  expect(two.items.map((i) => [i.entity, i.verdict])).toEqual([["host-a.example", "deviate"], ["host-b.example", "deviate"]]);
  expect(two.items[0]!.observed).toBe("a row for host host-a.example");
  expect(two.coverage).toEqual({ checked: 2, in_scope: 1 });
});

test("no-rows at the item cap and one over: 16 rows give 16 items, 17 give one merged item with the count", () => {
  const rows = (n: number): string[][] => Array.from({ length: n }, (_, i) => [`h${String(i).padStart(2, "0")}.example`, "CVE-1"]);
  expect(RULE_ITEMS_MAX).toBe(16);
  expect(compareRows(inputs([NO_ROWS], [result("crit", ["host", "cve"], rows(16))]), rowsOf).items).toHaveLength(16);
  const over = compareRows(inputs([NO_ROWS], [result("crit", ["host", "cve"], rows(17))]), rowsOf).items;
  expect(over).toHaveLength(1);
  expect(over[0]).toMatchObject({ entity: "findings", verdict: "deviate", amount: { value: 17, unit: "values" } });
  expect(over[0]!.observed).toMatch(/^a row for 17 host values: h00\.example, h01\.example/);
});

test("max: per entity, an aggregate of a column at most N; at N it conforms, over it deviates, a value that is no number is unknown", () => {
  const ok = compareRows(inputs([MAX], [result("age", ["host", "days"], [["host-a.example", 30], ["host-a.example", 12], ["host-b.example", 5]])]), rowsOf).items;
  expect(ok).toHaveLength(1);
  expect(ok[0]).toMatchObject({ entity: "patching", verdict: "conform" });
  const over = compareRows(inputs([MAX], [result("age", ["host", "days"], [["host-a.example", 31], ["host-b.example", 5], ["host-c.example", 90]])]), rowsOf).items;
  expect(over.map((i) => [i.entity, i.verdict, i.amount])).toEqual([["host-a.example", "deviate", { value: 31, unit: "days" }], ["host-c.example", "deviate", { value: 90, unit: "days" }]]);
  const sum = compareRows(inputs([{ ...MAX, agg: "sum", max: 40 }], [result("age", ["host", "days"], [["host-a.example", 30], ["host-a.example", 12]])]), rowsOf).items;
  expect(sum.map((i) => [i.entity, i.verdict])).toEqual([["host-a.example", "deviate"]]);
  const nan = compareRows(inputs([MAX], [result("age", ["host", "days"], [["host-a.example", "many"]])]), rowsOf).items;
  expect(nan[0]).toMatchObject({ verdict: "unknown" });
  const cap = compareRows(inputs([MAX], [result("age", ["host", "days"], Array.from({ length: 17 }, (_, i) => [`h${String(i).padStart(2, "0")}.example`, 99]))]), rowsOf).items;
  expect(cap).toHaveLength(1);
  expect(cap[0]).toMatchObject({ amount: { value: 17, unit: "values" } });
});

test("baseline: a declared member not observed is a deviate item of cause coverage, an observed one not declared of cause other; a match conforms", () => {
  const rule = (rows: string[][]) => compareRows(inputs([BASE], [result("seen", ["host", "n"], rows)], { baseline: BASELINE }), rowsOf).items;
  expect(rule([["host-a.example", "1"], ["host-b.example", "1"]])).toHaveLength(1);
  expect(rule([["host-a.example", "1"], ["host-b.example", "1"]])[0]).toMatchObject({ verdict: "conform", entity: "inventory" });
  const items = rule([["host-b.example", "1"], ["host-c.example", "1"]]);
  expect(items.map((i) => [i.entity, i.cause, i.verdict, i.observed])).toEqual([
    ["host-a.example", "coverage", "deviate", "declared host host-a.example was not observed"],
    ["host-c.example", "other", "deviate", "observed host host-c.example is not declared"],
  ]);
  // a cut result measures nothing; no baseline bound measures nothing
  expect(compareRows(inputs([BASE], [result("seen", ["host", "n"], [["host-b.example", "1"]], { partial: "row limit" })], { baseline: BASELINE }), rowsOf).items[0]).toMatchObject({ verdict: "unknown" });
  expect(compareRows(inputs([BASE], [result("seen", ["host", "n"], [["host-b.example", "1"]])]), rowsOf).items[0]).toMatchObject({ verdict: "unknown", observed: expect.stringContaining("no baseline") });
  expect(compareRows(inputs([BASE], [result("seen", ["host", "n"], [["host-b.example", "1"]], { limit: 1 })], { baseline: BASELINE }), rowsOf).items[0]).toMatchObject({ verdict: "unknown" });
});

test("a controls file: at most 24 controls, a known test, an owner seat, a unique id; and a baseline file: at most 500 members", () => {
  const control = (id: string, over: Record<string, unknown> = {}) => ({ id, title: `Control ${id}`, owner_seat: "security-manager", severity: "high", test: NO_ROWS, ...over });
  const file = (controls: unknown[]) => ({ kind: "controls", id: "stack-controls", title: "Stack controls", version: 1, controls });
  const seats = new Set(["security-manager"]);
  expect(CONTROLS_MAX).toBe(24);
  expect(controlsProblem(file(Array.from({ length: 24 }, (_, i) => control(`c-${i}`))), seats)).toBeNull();
  expect(controlsProblem(file(Array.from({ length: 25 }, (_, i) => control(`c-${i}`))), seats) ?? "no problem").toMatch(/at most 24 controls/);
  const bad: [unknown[], RegExp][] = [
    [[control("c-a", { test: { rule: "weird", pivot: "x", entity: "y" } })], /test .* kinds? is not one of/i],
    [[control("c-a", { owner_seat: undefined })], /needs owner_seat/], [[control("c-a", { owner_seat: "not-a-seat" })], /owner seat "not-a-seat" is not a seat kind/],
    [[control("c-a"), control("c-a")], /declared twice/], [[control("C A")], /id matches/], [[control("c-a", { severity: "huge" })], /severity is one of/],
    [[control("c-a", { extra: 1 })], /unknown key "extra"/], [[control("c-a", { title: "" })], /needs a title/],
  ];
  for (const [cs, why] of bad) expect(controlsProblem(file(cs), seats) ?? "no problem").toMatch(why);
  expect(controlsProblem(file([control("c-a", { owner_seat: "not-a-seat" })]), null)).toBeNull();
  const baseline = (n: number) => ({ kind: "baseline", id: "hosts-a", title: "Hosts", version: 1, declared: [{ kind: "host", members: Array.from({ length: n }, (_, i) => `h${i}.example`) }] });
  expect(BASELINE_MEMBERS_MAX).toBe(500);
  expect(baselineProblem(baseline(500))).toBeNull();
  expect(baselineProblem(baseline(501)) ?? "no problem").toMatch(/at most 500 members/);
  expect(baselineProblem({ ...baseline(1), declared: [{ kind: "host", members: ["a", "a"] }] }) ?? "no problem").toMatch(/lists a member twice/);
  expect(baselineProblem({ ...baseline(1), declared: [{ kind: "host", members: [""] }] }) ?? "no problem").toMatch(/non-empty/);
});

const control = (id: string, test: CompareRule) => ({ id, title: id, owner_seat: "security-manager", severity: "high", test });
const entry = (id: string, controlId: string, entities: string[], expiry: string, over: Record<string, unknown> = {}) => ({
  id, register: "exceptions", key: id.split("/")[1]!, n: 1, op: "grant", body: { subject: { control: controlId, entities }, owner: ["ao"], reason: "later", expiry, conditions: [], at: "2026-12-01T00:00:00.000Z" }, ...over,
});
const snapshot = (...entries: ReturnType<typeof entry>[]): Snapshot => ({ format: 1, entries: entries as never });
const WAIVER = entry("exceptions/c-crit.0123456789ab/1", "c-crit", ["host-a.example"], "2027-01-01T00:00:00.000Z");
const crit = () => [result("crit", ["host", "cve"], [["host-a.example", "CVE-1"], ["host-b.example", "CVE-2"]])];
const criterion = (snap: Snapshot | null, controls = [control("c-crit", NO_ROWS)]): CriterionInputs => ({
  format: 1, controls: { id: "stack-controls", hash: "e".repeat(64), controls }, baseline: null, register: snap === null ? null : { version: "d".repeat(64), snapshot: snap }, window: W, results: crit(),
} as never);

test("waiverOf: an active exception for the same control and an entity among its entities; the item's instant decides", () => {
  expect(waiverOf(snapshot(WAIVER), "c-crit", "host-a.example", W.to)).toEqual({ entry: WAIVER.id, expiry: "2027-01-01T00:00:00.000Z" });
  expect(waiverOf(snapshot(WAIVER), "c-crit", "host-b.example", W.to)).toBeNull();
  expect(waiverOf(snapshot(WAIVER), "c-other", "host-a.example", W.to)).toBeNull();
  expect(waiverOf(snapshot(WAIVER), "c-crit", "host-a.example", "2027-01-01T00:00:00.000Z")).toBeNull();
  expect(waiverOf(snapshot(WAIVER), "c-crit", "host-a.example", "2026-12-31T23:59:59.999Z")).not.toBeNull();
  expect(waiverOf(snapshot({ ...WAIVER, op: "revoke" }), "c-crit", "host-a.example", W.to)).toBeNull();
  expect(waiverOf(snapshot({ ...WAIVER, register: "poam" }), "c-crit", "host-a.example", W.to)).toBeNull();
  expect(waiverOf(null, "c-crit", "host-a.example", W.to)).toBeNull();
});

test("the criterion: each control's test over the results, items measured with their control; a waived deviation stays deviate and says so", () => {
  const r = criterionRows(criterion(snapshot(WAIVER)), rowsOf);
  expect(r.items).toMatchObject([
    { entity: "host-a.example", control: "c-crit", verdict: "deviate", basis: "measured", waived: { entry: WAIVER.id, expiry: "2027-01-01T00:00:00.000Z" } },
    { entity: "host-b.example", control: "c-crit", verdict: "deviate", basis: "measured" },
  ]);
  expect(Object.hasOwn(r.items[1]!, "waived")).toBe(false);
  expect(r.waived).toBe(1);
  const none = criterionRows(criterion(null), rowsOf);
  expect(none.items.every((i) => !Object.hasOwn(i, "waived"))).toBe(true);
  expect(none.waived).toBe(0);
  // a conform item is never waived; an unknown item is never waived
  const ok = criterionRows({ ...criterion(snapshot(WAIVER)), results: [result("crit", ["host", "cve"], [])] }, rowsOf);
  expect(ok.items[0]).toMatchObject({ verdict: "conform", control: "c-crit" });
  expect(Object.hasOwn(ok.items[0]!, "waived")).toBe(false);
  const missing = criterionRows({ ...criterion(snapshot(WAIVER)), results: [] }, rowsOf);
  expect(missing.items[0]).toMatchObject({ verdict: "unknown", control: "c-crit", observed: "not measured" });
  expect(Object.hasOwn(missing.items[0]!, "waived")).toBe(false);
});

test("the criterion runs every control, whatever its rule, and tags each item with its control", () => {
  const results = [...crit(), result("age", ["host", "days"], [["host-a.example", 31]]), result("seen", ["host", "n"], [["host-a.example", "1"], ["host-c.example", "1"]])];
  const r = criterionRows({ ...criterion(null, [control("c-crit", NO_ROWS), control("c-age", MAX), control("c-inv", BASE)]), results, baseline: BASELINE } as never, rowsOf);
  expect([...new Set(r.items.map((i) => (i as { control: string }).control))].sort()).toEqual(["c-age", "c-crit", "c-inv"]);
  expect(r.items.every((i) => (i as { basis: string }).basis === "measured")).toBe(true);
});

test("criterion inputs: exactly the recorded shape", () => {
  expect(isCriterionInputs(criterion(snapshot(WAIVER)))).toBe(true);
  expect(isCriterionInputs({ ...criterion(null), extra: 1 })).toBe(false);
  expect(isCriterionInputs({ ...criterion(null), format: 2 })).toBe(false);
  expect(isCriterionInputs({ ...criterion(null), window: { from: "x", to: W.to } })).toBe(false);
  expect(isCriterionInputs({ ...criterion(null), register: { version: 4, snapshot: snapshot() } })).toBe(false);
  expect(isCriterionInputs({ ...criterion(null), results: "none" })).toBe(false);
});

// ---- the conformance report's items: a stated item never carries a control or a waiver ----
import { envelopeProblem } from "../../src/core/envelope";
import type { Product } from "../../src/core/types";
const today = {
  objective: "Who signed in?", question: "Was the sign-in hostile?", marking: "TLP:AMBER", summary: "s",
  key_findings: [{ id: "f1", statement: "A sign-in came from 198.51.100.7.", likelihood: "likely", confidence: "moderate", confidence_basis: "one source", cites: ["c1"], assumptions: [], reasoning: "r" }],
  gaps_and_limits: "g", alternatives: "a", assessment: "x", sources: [{ source: "auth", quality: "good" }], assumptions: ["none"], change: "",
};
const crItem = (over: Record<string, unknown> = {}) => ({ entity: "host-a.example", cause: "other", check: "no-rows on crit", expected: "e", observed: "o", verdict: "deviate", basis: "measured", interval: null, amount: null, cites: ["c1"], ...over });
const cr = (items: unknown[]): Product => ({ ...today, kind: "conformance-report", variant: "coverage", items, coverage: { checked: 1, in_scope: 1 }, method: "controls in code" }) as unknown as Product;
const WAIVED = { entry: "exceptions/c-crit.0123456789ab/1", expiry: "2027-01-01T00:00:00.000Z" };

test("a measured item may carry a control, and a measured deviation a waiver; a stated or declared item may carry neither", () => {
  expect(envelopeProblem(cr([crItem({ control: "c-crit" })]))).toBeNull();
  expect(envelopeProblem(cr([crItem({ control: "c-crit", waived: WAIVED })]))).toBeNull();
  expect(envelopeProblem(cr([crItem()]))).toBeNull();
  expect(envelopeProblem(cr([crItem({ basis: "stated", control: "c-crit" })])) ?? "no problem").toMatch(/only a measured item carries a control or a waiver/);
  expect(envelopeProblem(cr([crItem({ basis: "stated", waived: WAIVED })])) ?? "no problem").toMatch(/only a measured item carries a control or a waiver/);
  expect(envelopeProblem(cr([crItem({ basis: "declared", control: "c-crit" })])) ?? "no problem").toMatch(/only a measured item/);
  expect(envelopeProblem(cr([crItem({ waived: WAIVED })])) ?? "no problem").toMatch(/a waiver is on a deviate item of a control/);
  expect(envelopeProblem(cr([crItem({ control: "c-crit", verdict: "conform", waived: WAIVED })])) ?? "no problem").toMatch(/a waiver is on a deviate item of a control/);
  expect(envelopeProblem(cr([crItem({ control: "C Crit" })])) ?? "no problem").toMatch(/control is a control id/);
  expect(envelopeProblem(cr([crItem({ control: "c-crit", waived: { entry: "x" } })])) ?? "no problem").toMatch(/waived is an entry and an expiry/);
  expect(envelopeProblem(cr([crItem({ control: "c-crit", waived: { ...WAIVED, extra: 1 } })])) ?? "no problem").toMatch(/waived is an entry and an expiry/);
});
