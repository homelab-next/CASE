// Slice 22, Task 4 (step 4): a fan-out per controls whose handoff says `seats_from: owner` may route each deviating entity to the owner of its unit, when the criterion's
// own lookups name the unit (a `unit` column beside the key). The items stay one per control and unit, the key stays { control, entities }, and with no route the items are
// exactly slice 21's. Synthetic values only.
import { expect, test } from "bun:test";
import type { CrItem } from "../../src/core/envelope";
import type { Product } from "../../src/core/types";
import { fanItemsOf } from "../../src/pipeline/subloop";

const BASE = { objective: "o", question: "q", marking: "TLP:AMBER" as const, summary: "s", key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "a", sources: [], assumptions: [], change: "" };
const item = (control: string, entity: string): CrItem => ({
  entity, cause: "other", check: "no-rows", expected: "no row", observed: "a row", verdict: "deviate", basis: "measured", interval: null, amount: null, cites: ["c1"], control,
});
const report = (items: CrItem[]): Product => ({ ...BASE, kind: "conformance-report", variant: "controls", items } as unknown as Product);
const OWNERS = new Map([["acc-1", "assessor"], ["acc-2", "assessor"]]);
const UNIT_OWNER = new Map([["unit-a", "programme-manager"], ["unit-b", "portfolio-manager"], ["unit-c", "product-support-manager"]]);
const route = (units: Record<string, Record<string, string>>): unknown => ({ units: new Map(Object.entries(units).map(([c, m]) => [c, new Map(Object.entries(m))])), owner: (u: string) => UNIT_OWNER.get(u) ?? null });
type Fan = (p: Product, f: { per: "controls"; cap: number }, o: ReadonlyMap<string, string>, r?: unknown) => ReturnType<typeof fanItemsOf>;
const fan = fanItemsOf as unknown as Fan;

const ITEMS = [item("acc-1", "p.one|mail"), item("acc-1", "q.two|crm"), item("acc-1", "r.three|mail"), item("acc-2", "s.four|vpn")];

test("with no route the items are slice 21's: one per control, the control's own owner", () => {
  const got = fan(report(ITEMS), { per: "controls", cap: 6 }, OWNERS);
  expect(got.items.map((i) => i.key)).toEqual([{ control: "acc-1", entities: ["p.one|mail", "q.two|crm", "r.three|mail"] }, { control: "acc-2", entities: ["s.four|vpn"] }]);
  expect(got.items.map((i) => i.text.owner)).toEqual(["assessor", "assessor"]);
});

test("with a route each control splits by the unit of its entities, each part owned by that unit's owner; an entity with no unit keeps the control's owner", () => {
  const r = route({ "acc-1": { "p.one|mail": "unit-a", "q.two|crm": "unit-b", "r.three|mail": "unit-a" } });
  const got = fan(report(ITEMS), { per: "controls", cap: 6 }, OWNERS, r);
  expect(got.offered).toBe(3);
  expect(got.items.map((i) => [i.key, i.text.owner, i.text.target])).toEqual([
    [{ control: "acc-1", entities: ["p.one|mail", "r.three|mail"] }, "programme-manager", "p.one|mail, r.three|mail"],
    [{ control: "acc-1", entities: ["q.two|crm"] }, "portfolio-manager", "q.two|crm"],
    [{ control: "acc-2", entities: ["s.four|vpn"] }, "assessor", "s.four|vpn"],
  ]);
  expect(got.items.every((i) => i.text.value === "acc-1" || i.text.value === "acc-2")).toBe(true);
});

test("an unknown unit (no owner seat) falls back to the control's owner; the cap and the 16-entity limit hold per item", () => {
  const got = fan(report([item("acc-1", "p.one|mail")]), { per: "controls", cap: 6 }, OWNERS, route({ "acc-1": { "p.one|mail": "unit-z" } }));
  expect(got.items.map((i) => i.text.owner)).toEqual(["assessor"]);
  const many = Array.from({ length: 20 }, (_, i) => item("acc-1", `u${String(i).padStart(2, "0")}|mail`));
  const units = Object.fromEntries(many.map((m) => [m.entity, "unit-a"]));
  const big = fan(report(many), { per: "controls", cap: 6 }, OWNERS, route({ "acc-1": units }));
  expect(big.items).toHaveLength(1);
  expect((big.items[0]!.key as { entities: string[] }).entities).toHaveLength(16);
  const three = fan(report([item("acc-1", "a|x"), item("acc-1", "b|x"), item("acc-1", "c|x")]), { per: "controls", cap: 2 }, OWNERS, route({ "acc-1": { "a|x": "unit-a", "b|x": "unit-b", "c|x": "unit-c" } }));
  expect(three.items).toHaveLength(2);
  expect(three.capped).toHaveLength(1);
  expect(three.offered).toBe(3);
});

// ---------- unitRouteOf: read from the criterion's own recorded inputs and stored rows ----------
import * as subloop from "../../src/pipeline/subloop";
import type { CaseState } from "../../src/core/state";

const INPUTS = {
  format: 1,
  controls: { id: "access-controls", hash: "0".repeat(64), controls: [
    { id: "acc-1", title: "t", owner_seat: "assessor", severity: "high", test: { rule: "no-rows", pivot: "p_one", entity: "entitlements", key: "pair" } },
    { id: "acc-2", title: "t", owner_seat: "assessor", severity: "high", test: { rule: "no-rows", pivot: "p_two", entity: "entitlements", key: "pair" } },
  ] },
  baseline: null, register: null, window: { from: "2026-10-01T00:00:00.000Z", to: "2026-10-08T00:00:00.000Z" },
  results: [{ card: "c1", step: "s1", pivot: "p_one", blob: "b1" }, { card: "c2", step: "s2", pivot: "p_two", blob: "b2" }],
};
const stateOf = (inputsBlob: string): CaseState => ({ cards: { c9: { id: "c9", place: "kept", created_seq: 9, derived: { by: "criterion", inputs: { blob: inputsBlob, bytes: 1 }, from: [] } } } } as unknown as CaseState);
const blobs = { text: (h: string): string => (h === "inp" ? JSON.stringify(INPUTS) : "not json") };
const ROWS: Record<string, { columns: string[]; rows: unknown[][] }> = {
  b1: { columns: ["pair", "unit", "x"], rows: [["p.one|mail", "unit-a", 1], ["q.two|crm", "unit-b", 2]] },
  b2: { columns: ["pair", "findings"], rows: [["s.four|vpn", 3]] },
};
test("unitRouteOf reads each control's key and unit columns from the stored rows of its own pivot, and the owner of a unit from the org's seat owner-<unit>", () => {
  const unitRouteOf = (subloop as unknown as Record<string, unknown>).unitRouteOf as ((s: CaseState, b: typeof blobs, rows: (blob: string) => unknown, owner: (unit: string) => string | null) => { units: Map<string, Map<string, string>>; owner(u: string): string | null } | null) | undefined;
  expect(typeof unitRouteOf).toBe("function");
  const r = unitRouteOf!(stateOf("inp"), blobs, (b) => ROWS[b] ?? null, (u) => UNIT_OWNER.get(u) ?? null)!;
  expect([...r.units.keys()]).toEqual(["acc-1"]);
  expect([...r.units.get("acc-1")!.entries()]).toEqual([["p.one|mail", "unit-a"], ["q.two|crm", "unit-b"]]);
  expect(r.owner("unit-b")).toBe("portfolio-manager");
  // no criterion card, a card whose inputs cannot be read, or no lookup with a unit column: no route
  expect(unitRouteOf!({ cards: {} } as unknown as CaseState, blobs, () => null, () => null)).toBeNull();
  expect(unitRouteOf!(stateOf("bad"), blobs, () => null, () => null)).toBeNull();
  expect(unitRouteOf!(stateOf("inp"), blobs, (b) => (b === "b2" ? ROWS.b2! : null), () => null)).toBeNull();
});
