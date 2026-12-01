// Slice 21, Task 3 step 6: `fan_out.per: controls` fans out over the deviating controls of a published conformance report that a criterion stage made: its measured deviate
// items, a waived one excepted, grouped in code by control with their entities (at most 16 of them) and the control's owner seat, in control order; at most `cap` items are started,
// the rest recorded as capped. Synthetic values only.
import { expect, test } from "bun:test";
import { FAN_OUT_PER, handoffProblem } from "../../src/core/handoff";
import type { CrItem } from "../../src/core/envelope";
import type { Product } from "../../src/core/types";
import { stageFrom } from "../../src/pipeline/manifests";
import { fanItemsOf } from "../../src/pipeline/subloop";

const BASE = { objective: "o", question: "q", marking: "TLP:AMBER" as const, summary: "s", key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "a", sources: [], assumptions: [], change: "" };
const item = (control: string, entity: string, over: Partial<CrItem> = {}): CrItem => ({
  entity, cause: "other", check: "no-rows on crit", expected: "no row", observed: "a row", verdict: "deviate", basis: "measured", interval: null, amount: null, cites: ["c1"], control, ...over,
});
const report = (items: CrItem[]): Product => ({ ...BASE, kind: "conformance-report", variant: "controls", items } as unknown as Product);
const OWNERS = new Map([["c-01", "security-manager"], ["c-02", "authorizing-official"]]);

test("the vocabulary: per is entities, to_change or controls", () => {
  expect([...FAN_OUT_PER]).toEqual(["entities", "to_change", "controls"]);
  const decl = { id: "ar", edge: "spawn", loop: "investigation", on_product: { kind: "conformance-report" }, fan_out: { per: "controls", cap: 6 } };
  expect(handoffProblem(decl, null)).toBeNull();
  expect(handoffProblem({ ...decl, fan_out: { per: "controls", cap: 6, roles: ["affected"] } }, null)).toMatch(/roles is a list, and only for entities/);
  expect(handoffProblem({ ...decl, fan_out: { per: "controls", cap: 65 } }, null)).toMatch(/over the most a fan-out may have/);
  expect(handoffProblem({ ...decl, fan_out: { per: "systems", cap: 6 } }, null)).toMatch(/per is one of entities, to_change, controls/);
});

test("a sub-loop stage may fan out per controls; roles are for entities only", () => {
  const scope = { id: "scope", title: "Scope", order: 2, runs: "loop", role: "subloop", loop: "investigation", inputs: {}, returns: {}, edge: "async", on_pass: null, on_fail: null, kind: "stage" };
  expect(typeof stageFrom({ ...scope, fan_out: { per: "controls", cap: 6 } }, "h", "t", true)).toBe("object");
  expect(stageFrom({ ...scope, fan_out: { per: "controls", cap: 6, roles: ["affected"] } }, "h", "t", true)).toMatch(/roles are for per: entities/);
  expect(stageFrom({ ...scope, fan_out: { per: "controls", cap: 0 } }, "h", "t", true)).toMatch(/cap/);
});

test("the deviating controls are grouped by control with their sorted entities and the owner seat, in control order; a waived, conform, unknown or stated item is not one", () => {
  const got = fanItemsOf(report([
    item("c-02", "host-b.example"), item("c-01", "host-b.example"), item("c-01", "host-a.example"), item("c-01", "host-a.example"),
    item("c-03", "host-z.example", { waived: { entry: "exceptions/c-03.0123456789ab/1", expiry: "2027-01-01T00:00:00.000Z" } }),
    item("c-04", "host-y.example", { verdict: "conform" }), item("c-05", "host-y.example", { verdict: "unknown" }), item("c-06", "host-y.example", { basis: "stated" }),
    { ...item("x", "host-y.example"), control: undefined } as unknown as CrItem,
  ]), { per: "controls", cap: 6 }, OWNERS);
  expect(got.offered).toBe(2);
  expect(got.items.map((i) => i.key)).toEqual([{ control: "c-01", entities: ["host-a.example", "host-b.example"] }, { control: "c-02", entities: ["host-b.example"] }]);
  expect(got.items.map((i) => [i.observable, i.text])).toEqual([
    [null, { value: "c-01", action: "", target: "host-a.example, host-b.example", owner: "security-manager" }],
    [null, { value: "c-02", action: "", target: "host-b.example", owner: "authorizing-official" }],
  ]);
  // a control with no owner on record has none: a request that takes its seat from the owner then refuses it
  expect(fanItemsOf(report([item("c-09", "host-a.example")]), { per: "controls", cap: 6 }).items[0]!.text.owner).toBe("");
});

test("7 deviating controls with cap 6 keep 6 in control order and offer 7; at the cap 6 all are kept", () => {
  const seven = Array.from({ length: 7 }, (_, i) => item(`c-0${i + 1}`, `host-${i}.example`));
  const got = fanItemsOf(report(seven), { per: "controls", cap: 6 });
  expect(got.offered).toBe(7);
  expect(got.items.map((i) => (i.key as { control: string }).control)).toEqual(["c-01", "c-02", "c-03", "c-04", "c-05", "c-06"]);
  expect(got.capped.map((i) => (i.key as { control: string }).control)).toEqual(["c-07"]);
  const six = fanItemsOf(report(seven.slice(0, 6)), { per: "controls", cap: 6 });
  expect([six.offered, six.items.length, six.capped.length]).toEqual([6, 6, 0]);
});

test("a control's entities are at most 16: 16 are kept, 17 give the first 16 in order", () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => item("c-01", `h${String(i).padStart(2, "0")}.example`));
  expect((fanItemsOf(report(rows(16)), { per: "controls", cap: 6 }).items[0]!.key as { entities: string[] }).entities).toHaveLength(16);
  const over = fanItemsOf(report(rows(17)), { per: "controls", cap: 6 }).items[0]!.key as { entities: string[] };
  expect(over.entities).toHaveLength(16);
  expect(over.entities.at(-1)).toBe("h15.example");
});

test("a product with no items, or a product that is not a report, offers nothing", () => {
  expect(fanItemsOf(report([]), { per: "controls", cap: 6 })).toEqual({ items: [], capped: [], offered: 0 });
  expect(fanItemsOf({ ...BASE } as unknown as Product, { per: "controls", cap: 6 }).offered).toBe(0);
});
