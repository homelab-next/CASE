// Slice 20, Task 4: a status report's numbers, computed in code from full rows; each refusal has its sentence, and nothing is ever invented.
import { expect, test } from "bun:test";
import { baselineMembers, baselineValues, computeMetrics, metricSpecsProblem } from "../../src/core/status";
import type { MetricSpec, ResultRows } from "../../src/core/status";

const rows = (columns: string[], data: (string | number | null)[][]): ResultRows => ({ columns, rows: data });
const spec = (id: string, agg: "count" | "sum" | "max" | "distinct", extra: Partial<MetricSpec["from"]> & { members?: string } = {}): MetricSpec => ({
  id, definition: `${id} defined`, from: { pivot: "p", agg, ...(extra.field === undefined ? {} : { field: extra.field }) }, ...(extra.members === undefined ? {} : { members: extra.members }),
});
const P = new Map([["p", [rows(["sev", "n", "key"], [["high", 3, "a"], ["low", "4", "b"], ["high", 5, "a"]]), rows(["sev", "n", "key"], [["low", 1, "c"]])]]]);

test("count, sum, max and distinct over every kept result of the pivot, in integers", () => {
  const m = computeMetrics([spec("rows", "count"), spec("total", "sum", { field: "n" }), spec("top", "max", { field: "n" }), spec("kinds", "distinct", { field: "sev" })], P, null);
  expect(m).toEqual([
    { id: "rows", definition: "rows defined", value: 4, previous: null, delta: null },
    { id: "total", definition: "total defined", value: 13, previous: null, delta: null },
    { id: "top", definition: "top defined", value: 5, previous: null, delta: null },
    { id: "kinds", definition: "kinds defined", value: 2, previous: null, delta: null },
  ]);
});

test("members are the column's distinct values, sorted and unique; previous and delta come from the baseline's value of the id", () => {
  const baseline = new Map([["rows", 6]]);
  expect(computeMetrics([spec("rows", "count", { members: "key" })], P, baseline)).toEqual([{ id: "rows", definition: "rows defined", value: 4, previous: 6, delta: -2, members: ["a", "b", "c"] }]);
  expect(computeMetrics([spec("other", "count")], P, baseline)).toEqual([{ id: "other", definition: "other defined", value: 4, previous: null, delta: null }]);
});

test("a number is never invented: no kept result of the pivot, a missing column, a cell that is not a whole number, too many members", () => {
  expect(computeMetrics([{ ...spec("x", "count"), from: { pivot: "nope", agg: "count" } }], P, null)).toBe("metric x: no kept result card of the pivot nope");
  expect(computeMetrics([spec("x", "sum", { field: "missing" })], P, null)).toContain(`the column "missing" is not in the pivot p's result`);
  expect(computeMetrics([spec("x", "sum", { field: "sev" })], P, null)).toContain("row 1 of sev's column is not a whole number");
  const many = new Map([["p", [rows(["k"], Array.from({ length: 201 }, (_, i) => [`k${i}`]))]]]);
  expect(computeMetrics([spec("x", "count", { members: "k" })], many, null)).toBe("metric x: 201 members, at most 200");
});

test("the baseline's values and members are read from the earlier product", () => {
  const earlier = { metrics: [{ id: "rows", value: 6, members: ["a", "z"] }, { id: "bad", value: 1.5 }] };
  expect([...baselineValues(earlier)]).toEqual([["rows", 6]]);
  expect(baselineMembers(earlier, "rows")).toEqual(["a", "z"]);
  expect(baselineMembers(earlier, "none")).toEqual([]);
  expect([...baselineValues(null)]).toEqual([]);
});

test("a stage's metrics are 1 to 24 with unique ids, an agg, and a field for all but count", () => {
  expect(metricSpecsProblem([spec("a", "count")])).toBeNull();
  expect(metricSpecsProblem([])).toContain("1 to 24 metrics");
  expect(metricSpecsProblem(Array.from({ length: 25 }, (_, i) => spec(`m${i}`, "count")))).toContain("1 to 24 metrics");
  expect(metricSpecsProblem([spec("a", "count"), spec("a", "count")])).toContain("the id a is used twice");
  expect(metricSpecsProblem([spec("a", "sum")])).toContain("needs the column it reads");
  expect(metricSpecsProblem([spec("a", "count", { field: "n" })])).toContain("counts rows and reads no field");
  expect(metricSpecsProblem([{ ...spec("a", "count"), from: { pivot: "p", agg: "avg" } }])).toContain("agg is one of");
});
