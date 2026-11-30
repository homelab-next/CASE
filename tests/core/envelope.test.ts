import { expect, test } from "bun:test";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { CAUSES, DR_VARIANTS, ENTITIES_MAX, ENTITY_ROLES, envelopeProblem, ITEM_BASES, ITEM_VERDICTS, ITEMS_MAX, kindOf, PRODUCT_KINDS, RESERVED_ENVELOPE, VERDICTS } from "../../src/core/envelope";
import type { CrItem, DrGate, DrOption, DrRisk } from "../../src/core/envelope";
import { sha256Hex } from "../../src/core/hash";
import { cardFields, isCard } from "../../src/core/state";
import { isProduct } from "../../src/core/state/analysis";
import type { Card, Product } from "../../src/core/types";

// A product and a card of today (slice 15). Their hashes were computed on unmodified code (a6bc622) and pasted here before any change.
const today: Product = {
  objective: "Who signed in?", question: "Was the sign-in hostile?", marking: "TLP:AMBER", summary: "s",
  key_findings: [{ id: "f1", statement: "A sign-in came from 198.51.100.7.", likelihood: "likely", confidence: "moderate", confidence_basis: "one source", cites: ["c1"], assumptions: [], reasoning: "r" }],
  gaps_and_limits: "g", alternatives: "a", assessment: "x", sources: [{ source: "auth", quality: "good" }], assumptions: ["none"], change: "",
};
const TODAY_PRODUCT_HASH = "661b9614ff147c9d3a0c5ed7d2e9705289a73ec27f53e394ebccff58c6a16838";
const card: Card = {
  id: "c1", title: "t", body: "b", kind: "result", made_by: "agent", query: "q1", columns: ["a"], column_types: ["string"], rows: [["x"]], row_count: 1,
  coverage: null, empty: null, marking: "TLP:AMBER", source: "auth", step: "s1", subgoal: "g1", why: "w", event_time: null, quality_notes: [],
};
const TODAY_CARD_HASH = "4493a5e096e3b378464b1118cc6818ebc763396856163e8b1248544beebfee66";
const hash = (x: unknown) => sha256Hex(canonical(x as Json));

const item = (over: Partial<CrItem> = {}): CrItem => ({
  entity: "proxy", cause: "gap", check: "rows per hour", expected: ">= 1", observed: "0 for 6 hours", verdict: "deviate", basis: "measured",
  interval: { from: "2026-01-02T00:00:00.000Z", to: "2026-01-02T06:00:00.000Z" }, amount: { value: 6, unit: "hours" }, cites: ["c1"], ...over,
});
const report = (over: Record<string, unknown> = {}): Product =>
  ({ ...today, kind: "conformance-report", variant: "coverage", items: [item()], coverage: { checked: 1, in_scope: 2 }, method: "profile and compare", ...over }) as Product;
const without = (p: Product, key: string): Product => { const q = { ...p } as Record<string, unknown>; delete q[key]; return q as unknown as Product; };

test("the vocabularies are the slice's", () => {
  expect([...PRODUCT_KINDS]).toEqual(["assessment", "conformance-report", "decision-record", "triage-note"]);
  expect([...VERDICTS]).toEqual(["hostile", "benign", "undetermined"]);
  expect([...ENTITY_ROLES]).toEqual(["actor", "affected", "infrastructure", "context"]);
  expect([...ITEM_VERDICTS]).toEqual(["conform", "deviate", "unknown"]);
  expect([...ITEM_BASES]).toEqual(["measured", "declared", "stated"]);
  expect([...CAUSES]).toEqual(["gap", "duplicate", "coverage", "skew", "rename", "random-mac", "partial", "other"]);
  expect(RESERVED_ENVELOPE).toContain("signed_by");
  expect(ITEMS_MAX).toBe(64);
  expect(ENTITIES_MAX).toBe(32);
});

test("a product of today keeps its hash and its shape", () => {
  expect(hash(today)).toBe(TODAY_PRODUCT_HASH);
  expect(isProduct(today)).toBe(true);
  expect(envelopeProblem(today)).toBeNull();
  expect(kindOf(today)).toBe("assessment");
});

test("a card with no derived keeps its hash; one with derived keeps it through cardFields", () => {
  expect(hash(cardFields(card))).toBe(TODAY_CARD_HASH);
  const derived = { ...card, made_by: "system" as const, query: null, source: null, derived: { by: "compare" as const, inputs: { blob: "b1", bytes: 10 }, from: ["c1"] } };
  expect(isCard(derived)).toBe(true);
  expect(cardFields(derived).derived).toEqual(derived.derived);
  expect(isCard({ ...derived, derived: { by: "other", inputs: { blob: "b1", bytes: 10 }, from: [] } })).toBe(false);
  expect(isCard({ ...derived, derived: { by: "compare", inputs: "b1", from: [] } })).toBe(false);
});

test("an assessment may state its verdict, entities and window", () => {
  const p = { ...today, verdict: "hostile", entities: [{ role: "actor", type: "ip", value: "198.51.100.7", cites: ["c1"] }],
    window: { from: "2026-01-02T00:00:00.000Z", to: "2026-01-02T01:00:00.000Z", cites: ["c1"] } } as Product;
  expect(envelopeProblem(p)).toBeNull();
  expect(isProduct(p)).toBe(true);
  expect(envelopeProblem({ ...today, variant: "incident" } as Product)).toBeNull();
});

test("an assessment's facts are refused when malformed", () => {
  const bad: Record<string, unknown>[] = [
    { verdict: "malicious" },
    { entities: [{ role: "suspect", type: "ip", value: "v", cites: ["c1"] }] },
    { entities: [{ role: "actor", type: "ip", value: "v", cites: [] }] },
    { entities: Array.from({ length: 33 }, (_, i) => ({ role: "context", type: "host", value: `h${i}`, cites: ["c1"] })) },
    { window: { from: "2026-01-02T01:00:00.000Z", to: "2026-01-02T00:00:00.000Z", cites: ["c1"] } },
    { window: { from: "not a time", to: "2026-01-02T00:00:00.000Z", cites: ["c1"] } },
    { window: { from: "2026-01-02T00:00:00.000Z", to: "2026-01-02T01:00:00.000Z", cites: [] } },
    { variant: 3 },
  ];
  for (const over of bad) {
    expect(envelopeProblem({ ...today, ...over } as Product)).not.toBeNull();
    expect(isProduct({ ...today, ...over })).toBe(false);
  }
});

test("an assessment holding a conformance report's fields is refused", () => {
  for (const over of [{ items: [item()] }, { coverage: { checked: 1, in_scope: 1 } }, { method: "m" }]) {
    expect(envelopeProblem({ ...today, ...over } as Product)).toMatch(/assessment/);
    expect(isProduct({ ...today, ...over })).toBe(false);
  }
});

test("kind: assessment is refused, since it is never written; an unknown kind is refused", () => {
  expect(envelopeProblem({ ...today, kind: "assessment" } as unknown as Product)).not.toBeNull();
  expect(isProduct({ ...today, kind: "assessment" })).toBe(false);
  expect(isProduct({ ...today, kind: "triage-note" })).toBe(false);
});

test("a product holding a reserved envelope name is refused", () => {
  for (const name of RESERVED_ENVELOPE) {
    expect(envelopeProblem({ ...today, [name]: "x" } as Product)).toContain(name);
    expect(isProduct({ ...today, [name]: "x" })).toBe(false);
  }
  expect(isProduct({ ...report(), signed_by: ["someone"] })).toBe(false);
});

test("a conformance report needs items, coverage and method", () => {
  expect(envelopeProblem(report())).toBeNull();
  expect(isProduct(report())).toBe(true);
  expect(kindOf(report())).toBe("conformance-report");
  for (const key of ["items", "coverage", "method"]) {
    expect(envelopeProblem(without(report(), key))).toContain(key);
    expect(isProduct(without(report(), key))).toBe(false);
  }
  expect(isProduct(report({ items: [] }))).toBe(true);
});

test("a conformance report may not state an assessment's facts", () => {
  expect(isProduct(report({ verdict: "benign" }))).toBe(false);
  expect(isProduct(report({ entities: [] }))).toBe(false);
  expect(isProduct(report({ window: { from: "2026-01-02T00:00:00.000Z", to: "2026-01-02T01:00:00.000Z", cites: ["c1"] } }))).toBe(false);
});

test("a conformance report's items are checked", () => {
  expect(isProduct(report({ items: Array.from({ length: 64 }, () => item()) }))).toBe(true);
  expect(envelopeProblem(report({ items: Array.from({ length: 65 }, () => item()) }))).toMatch(/64/);
  expect(isProduct(report({ items: Array.from({ length: 65 }, () => item()) }))).toBe(false);
  expect(isProduct(report({ items: [item({ interval: null, amount: null, verdict: "conform" })] }))).toBe(true);
  const bad: Partial<CrItem>[] = [
    { cause: "missing" as CrItem["cause"] }, { verdict: "ok" as CrItem["verdict"] }, { basis: "guessed" as CrItem["basis"] }, { cites: [] },
    { interval: { from: "2026-01-02T06:00:00.000Z", to: "2026-01-02T00:00:00.000Z" } },
    { interval: { from: "2026-01-02T00:00:00.000Z", to: "2026-01-02T00:00:00.000Z" } },
    { amount: { value: 1.5, unit: "hours" } }, { amount: { value: Number.MAX_SAFE_INTEGER + 1, unit: "hours" } },
    { entity: 3 as unknown as string }, { check: undefined as unknown as string },
  ];
  for (const over of bad) expect(isProduct(report({ items: [item(over)] }))).toBe(false);
  for (const coverage of [{ checked: 3, in_scope: 2 }, { checked: -1, in_scope: 2 }, { checked: 1.5, in_scope: 2 }, { checked: 1 }]) {
    expect(isProduct(report({ coverage }))).toBe(false);
  }
  expect(isProduct(report({ method: 7 }))).toBe(false);
});

// ---------- slice 17: the decision record ----------
const S1 = "a".repeat(64), S2 = "b".repeat(64);
const GATE_OPTIONS = [{ id: "accept", title: "Accept the risk" }, { id: "mitigate", title: "Mitigate it" }, { id: "avoid", title: "Avoid it" }];
const drOptions = (): DrOption[] => GATE_OPTIONS.map((o) => ({ ...o, analysis: `if we ${o.id}`, cites: ["c1"] }));
const dr = (over: Record<string, unknown> = {}): Product =>
  ({ ...today, kind: "decision-record", variant: "risk", options: drOptions(), recommendation: "mitigate", package: [{ card: "c1", sha256: S1 }, { card: "c2", sha256: S2 }], authority_ref: "security-manager, leader", ...over }) as Product;
/** c1 and c2 are live statements with the hashes above; c3 is a live result card; c4 a discarded statement. */
const CARDS: Record<string, { live: boolean; statement: boolean; sha256: string }> = {
  c1: { live: true, statement: true, sha256: S1 }, c2: { live: true, statement: true, sha256: S2 },
  c3: { live: true, statement: false, sha256: "c".repeat(64) }, c4: { live: false, statement: true, sha256: "d".repeat(64) },
};
const gate: DrGate = { options: GATE_OPTIONS, card: (id) => CARDS[id] ?? null };
const risk = (over: Partial<DrRisk> = {}): DrRisk => ({ id: "r1", statement: "the patch slips", likelihood: "likely", impact: "moderate", cites: ["c2"], ...over });

test("a decision record holding the gate's options, a recommendation among them and its package is taken, alone and against its gate", () => {
  expect(DR_VARIANTS).toEqual(["authorization", "risk", "design"]);
  expect(kindOf(dr())).toBe("decision-record");
  expect(envelopeProblem(dr())).toBeNull();
  expect(envelopeProblem(dr(), gate)).toBeNull();
  expect(envelopeProblem(dr({ risk: [risk()] }), gate)).toBeNull();
  expect(isProduct(dr())).toBe(true);
});

test("a decision record whose options are not the gate's, in ids or in order, is refused with the gate's options", () => {
  const want = `a decision record's options are the gate's, in its order: accept, mitigate, avoid`;
  expect(envelopeProblem(dr({ options: [...drOptions()].reverse() }), gate)).toBe(want);
  expect(envelopeProblem(dr({ options: drOptions().slice(0, 2) }), gate)).toBe(want);
  expect(envelopeProblem(dr({ options: drOptions().map((o) => (o.id === "avoid" ? { ...o, id: "transfer" } : o)) }), gate)).toBe(want);
  expect(envelopeProblem(dr({ options: drOptions().map((o) => (o.id === "avoid" ? { ...o, title: "Run away" } : o)) }), gate)).toBe(want);
});

test("a decision record's recommendation is one of its options", () => {
  expect(envelopeProblem(dr({ recommendation: "transfer" }))).toBe("a decision record's recommendation is one of its options: accept, mitigate, avoid");
  expect(envelopeProblem(without(dr(), "recommendation"))).toBe(`a decision record needs "recommendation"`);
});

test("a decision record's package is one to 32 live statement cards, each with its card's sha256", () => {
  expect(envelopeProblem(dr({ package: [] }))).toBe("a decision record's package names 1 to 32 statement cards");
  expect(envelopeProblem(dr({ package: Array.from({ length: 33 }, (_, i) => ({ card: `c${i + 1}`, sha256: S1 })) }))).toBe("a decision record's package names 1 to 32 statement cards");
  expect(envelopeProblem(dr({ package: [{ card: "c1", sha256: "short" }] }))).toBe("package item 1 is a card and the sha256 of its canonical body");
  expect(envelopeProblem(dr({ package: [{ card: "c1", sha256: S1 }, { card: "c1", sha256: S1 }] }))).toBe("package card c1 is named twice");
  expect(envelopeProblem(dr({ package: [{ card: "c3", sha256: "c".repeat(64) }] }), gate)).toBe("package card c3 is not a statement: a decision record rests on statements");
  expect(envelopeProblem(dr({ package: [{ card: "c4", sha256: "d".repeat(64) }] }), gate)).toBe("package card c4 is not a live card");
  expect(envelopeProblem(dr({ package: [{ card: "c9", sha256: S1 }] }), gate)).toBe("package card c9 is not a live card");
  expect(envelopeProblem(dr({ package: [{ card: "c1", sha256: S2 }] }), gate)).toBe("package card c1's sha256 is not its card's");
  expect(envelopeProblem(without(dr(), "package"))).toBe(`a decision record needs "package"`);
});

test("every cite of a decision record is a live card", () => {
  const dead = drOptions().map((o) => (o.id === "mitigate" ? { ...o, cites: ["c1", "c4"] } : o));
  expect(envelopeProblem(dr({ options: dead }), gate)).toBe("option mitigate cites c4, which is not a live card");
  expect(envelopeProblem(dr({ risk: [risk({ cites: ["c9"] })] }), gate)).toBe("risk r1 cites c9, which is not a live card");
  expect(envelopeProblem(dr({ options: drOptions().map((o) => ({ ...o, cites: [] })) }))).toBe("option 1 needs an id, a title, an analysis and cites");
});

test("a decision record holds at most 32 risks, each well formed", () => {
  expect(envelopeProblem(dr({ risk: Array.from({ length: 33 }, (_, i) => risk({ id: `r${i + 1}` })) }))).toBe("a decision record holds at most 32 risks");
  expect(envelopeProblem(dr({ risk: Array.from({ length: 32 }, (_, i) => risk({ id: `r${i + 1}` })) }))).toBeNull();
  expect(envelopeProblem(dr({ risk: [risk({ impact: "severe" as DrRisk["impact"] })] }))).toBe("risk 1's impact is one of low, moderate, high");
  expect(envelopeProblem(dr({ risk: [risk(), risk()] }))).toBe("risk r1 is named twice");
  expect(envelopeProblem(dr({ risk: [] }))).toBe("a decision record's risk, when given, names at least one");
});

test("a decision record's other fields: its variant, two to six options each once, its authority, and none of the other kinds' fields", () => {
  expect(envelopeProblem(dr({ variant: "incident" }))).toBe("a decision record's variant is one of authorization, risk, design");
  expect(envelopeProblem(without(dr(), "variant"))).toBe("a decision record's variant is one of authorization, risk, design");
  expect(envelopeProblem(dr({ options: drOptions().slice(0, 1), recommendation: "accept" }))).toBe("a decision record offers 2 to 6 options");
  expect(envelopeProblem(dr({ options: [...drOptions(), { ...drOptions()[0]! }] }))).toBe("option accept is named twice");
  expect(envelopeProblem(without(dr(), "authority_ref"))).toBe(`a decision record needs "authority_ref"`);
  expect(envelopeProblem(dr({ verdict: "benign" }))).toBe(`a decision record may not hold "verdict": it is an assessment's`);
  expect(envelopeProblem(dr({ items: [] }))).toBe(`a decision record may not hold "items": it is a conformance report's`);
  expect(envelopeProblem({ ...today, recommendation: "accept" } as Product)).toBe(`an assessment may not hold "recommendation": it is a decision record's`);
  expect(envelopeProblem(report({ package: [] }))).toBe(`a conformance report may not hold "package": it is a decision record's`);
  expect(envelopeProblem({ ...today, kind: "memo" } as unknown as Product)).toBe(`a product's kind is "conformance-report", "decision-record" or absent`);
});

test("a product never holds the decision, its conditions, its expiry or its signers: code records those at the gate", () => {
  for (const name of ["decision", "conditions", "expiry"]) {
    expect(envelopeProblem(dr({ [name]: "x" }))).toBe(`a product never holds "${name}": the signers decide, and code records it at the gate`);
    expect(envelopeProblem({ ...today, [name]: "x" } as Product)).toBe(`a product never holds "${name}": the signers decide, and code records it at the gate`);
  }
  expect(envelopeProblem(dr({ signed_by: [] }))).toBe(`a product may not hold "signed_by" yet: it is a reserved envelope name`);
});
