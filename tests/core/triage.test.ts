// Slice 18, Task 5: the triage note on the envelope: a fourth product kind with a disposition, a route, the seats it reaches, the alerts it
// disposes and its cause. Browser-safe; every other kind refuses its fields.
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PRODUCT_KINDS, envelopeProblem, kindOf } from "../../src/core/envelope";
import type { Entity } from "../../src/core/envelope";
import { ALERT_TYPE, CAUSE_MAX, DISPOSITIONS, ROUTES, ROUTE_ALLOWED, TN_ALERTS_MAX } from "../../src/core/triage";
import type { Disposition, Route } from "../../src/core/triage";
import { isProduct } from "../../src/core/state/analysis";
import type { Product } from "../../src/core/types";

const today: Product = {
  objective: "Triage", question: "Is the alert group malicious?", marking: "TLP:AMBER", summary: "s",
  key_findings: [{ id: "f1", statement: "An alert fired.", likelihood: "likely", confidence: "moderate", confidence_basis: "one source", cites: ["c1"], assumptions: [], reasoning: "r" }],
  gaps_and_limits: "g", alternatives: "a", assessment: "x", sources: [{ source: "wazuh-alerts", quality: "good" }], assumptions: [], change: "",
};
const entity = (role: Entity["role"], value = "lp-3"): Entity => ({ role, type: "host", value, cites: ["c1"] });
const tn = (over: Record<string, unknown> = {}): Product =>
  ({ ...today, kind: "triage-note", variant: "alert", disposition: "fp", route: "close", route_seats: [], alerts: ["1700000000.000001"], cause: { text: "a build job", cites: ["c1"] }, ...over }) as Product;
const hostile = (over: Record<string, unknown> = {}): Product =>
  tn({ disposition: "tp-escalate", route: "investigation", route_seats: ["soc-analyst"], cause: undefined, entities: [entity("affected")], ...over });
const without = (p: Product, key: string): Product => { const q = { ...p } as Record<string, unknown>; delete q[key]; return q as unknown as Product; };
const live = { card: (id: string) => (id === "c1" ? { live: true, statement: false, sha256: "a".repeat(64) } : id === "c2" ? { live: false, statement: false, sha256: "b".repeat(64) } : null) };

test("the triage vocabularies are the slice's", () => {
  expect([...DISPOSITIONS]).toEqual(["fp", "benign-tp", "tp-escalate", "duplicate", "needs-info"]);
  expect([...ROUTES]).toEqual(["close", "detection-engineering", "investigation", "incident-response", "insider-inquiry", "merge", "hold"]);
  expect(ROUTE_ALLOWED).toEqual({
    "fp": ["close", "detection-engineering"], "benign-tp": ["close", "detection-engineering"],
    "tp-escalate": ["investigation", "incident-response", "insider-inquiry"], "duplicate": ["merge"], "needs-info": ["hold"],
  });
  expect(ALERT_TYPE).toBe("alert");
  expect(TN_ALERTS_MAX).toBe(16);
  expect(CAUSE_MAX).toBe(600);
  expect([...PRODUCT_KINDS]).toEqual(["assessment", "conformance-report", "decision-record", "triage-note", "action-request", "after-action", "status-report", "sitrep"]);
});

test("a well-formed triage note is taken, alone and as a product", () => {
  expect(kindOf(tn())).toBe("triage-note");
  expect(envelopeProblem(tn())).toBeNull();
  expect(envelopeProblem(hostile())).toBeNull();
  expect(isProduct(tn())).toBe(true);
});

test("every disposition and route pair is checked against ROUTE_ALLOWED", () => {
  for (const d of DISPOSITIONS) for (const r of ROUTES) {
    const extra: Record<string, unknown> = {};
    if (d === "tp-escalate") Object.assign(extra, { cause: undefined, entities: [entity("actor")] });
    if (d === "duplicate") Object.assign(extra, { duplicate_of: "q-20260101-0001", cause: undefined });
    if (d === "needs-info") Object.assign(extra, { cause: undefined });
    const why = envelopeProblem(tn({ disposition: d, route: r, ...extra }));
    if ((ROUTE_ALLOWED[d as Disposition] as readonly Route[]).includes(r)) expect(why).toBeNull();
    else expect(why).toBe(`a triage note's route for ${d} is one of ${ROUTE_ALLOWED[d as Disposition].join(", ")}`);
  }
});

test("the disposition, the route and the seats are checked", () => {
  expect(envelopeProblem(tn({ disposition: "maybe" }))).toBe(`a triage note's disposition is one of ${DISPOSITIONS.join(", ")}`);
  expect(envelopeProblem(without(tn(), "disposition"))).toBe(`a triage note's disposition is one of ${DISPOSITIONS.join(", ")}`);
  expect(envelopeProblem(tn({ route: "shrug" }))).toBe(`a triage note's route is one of ${ROUTES.join(", ")}`);
  expect(envelopeProblem(tn({ variant: "case" }))).toBe(`a triage note's variant is "alert"`);
  expect(envelopeProblem(without(tn(), "variant"))).toBe(`a triage note's variant is "alert"`);
  expect(envelopeProblem(tn({ route_seats: 3 }))).toBe("a triage note's route_seats are a list of 0 to 4 seat kinds");
  expect(envelopeProblem(tn({ route_seats: ["a", "b", "c", "d", "e"] }))).toBe("a triage note's route_seats are a list of 0 to 4 seat kinds");
  expect(envelopeProblem(tn({ route_seats: [1] }))).toBe("a triage note's route_seats are a list of 0 to 4 seat kinds");
  expect(envelopeProblem(without(tn(), "route_seats"))).toBe("a triage note's route_seats are a list of 0 to 4 seat kinds");
  expect(envelopeProblem(tn({ route_seats: ["a", "b", "c", "d"] }))).toBeNull();
});

test("a triage note disposes 1 to 16 alerts, none twice", () => {
  const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `1700000000.${String(i).padStart(6, "0")}`);
  const why = `a triage note disposes 1 to ${TN_ALERTS_MAX} alerts`;
  expect(envelopeProblem(tn({ alerts: [] }))).toBe(why);
  expect(envelopeProblem(tn({ alerts: ids(17) }))).toBe(why);
  expect(envelopeProblem(tn({ alerts: ids(16) }))).toBeNull();
  expect(envelopeProblem(tn({ alerts: [1] }))).toBe(why);
  expect(envelopeProblem(without(tn(), "alerts"))).toBe(why);
  expect(envelopeProblem(tn({ alerts: ["x", "y", "x"] }))).toBe("alert x is named twice");
});

test("the cause is 1 to 600 characters with a cite, and required for fp and benign-tp", () => {
  expect(envelopeProblem(without(tn(), "cause"))).toBe("a triage note for fp needs a cause");
  expect(envelopeProblem(without(tn({ disposition: "benign-tp" }), "cause"))).toBe("a triage note for benign-tp needs a cause");
  expect(envelopeProblem(tn({ cause: { text: "", cites: ["c1"] } }))).toBe(`a triage note's cause is a text of 1 to ${CAUSE_MAX} characters and at least one cite`);
  expect(envelopeProblem(tn({ cause: { text: "x".repeat(601), cites: ["c1"] } }))).toBe(`a triage note's cause is a text of 1 to ${CAUSE_MAX} characters and at least one cite`);
  expect(envelopeProblem(tn({ cause: { text: "x".repeat(600), cites: ["c1"] } }))).toBeNull();
  expect(envelopeProblem(tn({ cause: { text: "ok", cites: [] } }))).toBe(`a triage note's cause is a text of 1 to ${CAUSE_MAX} characters and at least one cite`);
  expect(envelopeProblem(tn({ cause: "because" }))).toBe(`a triage note's cause is a text of 1 to ${CAUSE_MAX} characters and at least one cite`);
  expect(envelopeProblem(hostile({ cause: { text: "seen", cites: ["c1"] } }))).toBeNull();
});

test("entities are checked as an assessment's, and tp-escalate needs an affected or actor one", () => {
  expect(envelopeProblem(hostile({ entities: undefined }))).toBe("a triage note for tp-escalate names at least one affected or actor entity");
  expect(envelopeProblem(hostile({ entities: [entity("context")] }))).toBe("a triage note for tp-escalate names at least one affected or actor entity");
  expect(envelopeProblem(hostile({ entities: [entity("actor")] }))).toBeNull();
  expect(envelopeProblem(tn({ entities: "lp-3" }))).toBe("a triage note's entities are a list");
  expect(envelopeProblem(tn({ entities: Array.from({ length: 33 }, () => entity("actor")) }))).toMatch(/32/);
  expect(envelopeProblem(tn({ entities: [{ role: "boss", type: "host", value: "x", cites: ["c1"] }] }))).toMatch(/role/);
});

test("duplicate_of is a string exactly when the disposition is duplicate", () => {
  const dup = (over: Record<string, unknown> = {}): Product => tn({ disposition: "duplicate", route: "merge", cause: undefined, duplicate_of: "q-20260101-0001", ...over });
  expect(envelopeProblem(dup())).toBeNull();
  expect(envelopeProblem(without(dup(), "duplicate_of"))).toBe("a triage note for duplicate names the item it duplicates in duplicate_of");
  expect(envelopeProblem(dup({ duplicate_of: 4 }))).toBe("a triage note for duplicate names the item it duplicates in duplicate_of");
  expect(envelopeProblem(tn({ duplicate_of: "q-20260101-0001" }))).toBe("a triage note's duplicate_of is for a duplicate only");
});

test("a triage note holds no verdict, window, report or record field, no reserved name and nothing decided at the gate", () => {
  for (const [k, v] of [["verdict", "hostile"], ["window", { from: "2026-01-01T00:00:00.000Z", to: "2026-01-01T01:00:00.000Z", cites: ["c1"] }], ["items", []], ["coverage", { checked: 1, in_scope: 1 }], ["method", "m"], ["options", []], ["recommendation", "x"], ["package", []], ["authority_ref", "a"], ["risk", []]] as const) {
    expect(envelopeProblem(tn({ [k]: v }))).toMatch(new RegExp(`may not hold "${k}"`));
  }
  expect(envelopeProblem(tn({ to: "x" }))).toContain("reserved envelope name");
  expect(envelopeProblem(tn({ case_refs: [] }))).toContain("reserved envelope name");
  expect(envelopeProblem(tn({ decision: "x" }))).toContain("the signers decide");
});

test("every other kind refuses a triage note's fields", () => {
  const report = { ...today, kind: "conformance-report", variant: "coverage", items: [], coverage: { checked: 0, in_scope: 1 }, method: "m" };
  const dr = { ...today, kind: "decision-record", variant: "risk" };
  for (const key of ["disposition", "route", "route_seats", "alerts", "cause", "duplicate_of"]) {
    expect(envelopeProblem({ ...today, [key]: "x" } as unknown as Product)).toBe(`an assessment may not hold "${key}": it is a triage note's`);
    expect(envelopeProblem({ ...report, [key]: "x" } as unknown as Product)).toBe(`a conformance report may not hold "${key}": it is a triage note's`);
    expect(envelopeProblem({ ...dr, [key]: "x" } as unknown as Product)).toBe(`a decision record may not hold "${key}": it is a triage note's`);
  }
  expect(isProduct({ ...today, disposition: "fp" })).toBe(false);
});

test("with the case's cards, a cite of the cause or of an entity must be live", () => {
  expect(envelopeProblem(tn(), null, live)).toBeNull();
  expect(envelopeProblem(tn({ cause: { text: "x", cites: ["c1", "c2"] } }), null, live)).toBe("the cause cites c2, which is not a live card");
  expect(envelopeProblem(tn({ cause: { text: "x", cites: ["c9"] } }), null, live)).toBe("the cause cites c9, which is not a live card");
  expect(envelopeProblem(hostile({ entities: [{ ...entity("actor"), cites: ["c2"] }] }), null, live)).toBe("entity 1 cites c2, which is not a live card");
  // without cards, a dead cite is not looked for
  expect(envelopeProblem(tn({ cause: { text: "x", cites: ["c9"] } }))).toBeNull();
});

test("triage.ts is browser-safe: it imports nothing", () => {
  const file = resolve(import.meta.dir, "../../src/core/triage.ts");
  expect(existsSync(file)).toBe(true);
  const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  expect(text).not.toMatch(/\bimport\b[^;]*from\s*["'](?!\.)/);
  expect(text).not.toMatch(/(?<![.\w$])(Bun|process|Buffer)\b/);
});

test("a triage note may name the unit that owns the entity (0.25.0): any disposition may name it, as a short id", () => {
  expect(envelopeProblem(hostile({ unit: "unit-a" }))).toBeNull();
  expect(envelopeProblem(hostile())).toBeNull();
  expect(envelopeProblem(hostile({ unit: 4 }))).toBe("a triage note's unit is an id of 1 to 32 lowercase letters, digits and hyphens");
  expect(envelopeProblem(hostile({ unit: "Unit A" }))).toBe("a triage note's unit is an id of 1 to 32 lowercase letters, digits and hyphens");
  expect(envelopeProblem(tn({ unit: "unit-a" }))).toBeNull();
  for (const kind of [{ ...today }, { ...today, kind: "conformance-report", variant: "coverage", items: [], coverage: { checked: 0, in_scope: 1 }, method: "m" }]) {
    expect(envelopeProblem({ ...kind, unit: "unit-a" } as unknown as Product)).toContain(`may not hold "unit"`);
  }
});
