// Slice 24, task 4 (step 1): the product variants of a matter. An assessment of variant `forensic` carries a timeline and the exhibits it rests on; one of variant `investigative` a timeline, the
// elements of the offence as `items` and its actors as `entities`; a decision record of variant `referral` carries the label `referral` (refer, hold or decline). Each with its caps, exact key sets and
// alternative spellings; a forged product is refused by the fold (isProduct) as by the publish check. The lineage of an evidence product also names an exhibit cited that was never registered.
import { expect, test } from "bun:test";
import { AS_VARIANTS, DR_VARIANTS, ELEMENTS_MAX, EXHIBITS_CITED_MAX, REFERRALS, TIMELINE_ITEMS_MAX, envelopeProblem } from "../../src/core/envelope";
import type { CrItem } from "../../src/core/envelope";
import { lineageProblems } from "../../src/core/evidence";
import { isProduct } from "../../src/core/state/analysis";
import type { Product } from "../../src/core/types";

const base: Product = {
  objective: "What happened on the host?", question: "q", marking: "TLP:AMBER", summary: "s",
  key_findings: [{ id: "f1", statement: "A file was dropped.", likelihood: "likely", confidence: "moderate", confidence_basis: "one source", cites: ["c1"], assumptions: [], reasoning: "r" }],
  gaps_and_limits: "g", alternatives: "a", assessment: "x", sources: [{ source: "host-artifacts", quality: "modelled" }], assumptions: ["none"], change: "",
};
const tl = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `event-${i + 1}`, at: `2026-10-03T03:${String(i % 60).padStart(2, "0")}:00.000Z` }));
const element = (over: Partial<CrItem> = {}): CrItem => ({
  entity: "svc-a", cause: "other", check: "access without authorisation", expected: "authorised", observed: "a session from outside the usual range", verdict: "deviate", basis: "stated",
  interval: null, amount: null, cites: ["c1"], ...over,
});
const forensic = (over: Record<string, unknown> = {}): Product => ({ ...base, variant: "forensic", timeline: tl(3), exhibits: ["EX-4100", "EX-4101"], ...over }) as Product;
const investigative = (over: Record<string, unknown> = {}): Product =>
  ({ ...base, variant: "investigative", timeline: tl(3), items: [element()], entities: [{ role: "actor", type: "account", value: "svc-a", cites: ["c1"] }], ...over }) as Product;
const referral = (over: Record<string, unknown> = {}): Product => ({
  ...base, kind: "decision-record", variant: "referral", referral: "refer", recommendation: "refer", authority_ref: "synthetic-referral-desk",
  options: ["refer", "hold", "decline"].map((id) => ({ id, title: id, analysis: "a", cites: ["c1"] })), package: [{ card: "c1", sha256: "a".repeat(64) }], ...over,
}) as Product;
const without = (p: Product, k: string): Product => { const q = { ...p } as Record<string, unknown>; delete q[k]; return q as unknown as Product; };

test("the vocabularies and caps are the slice's", () => {
  expect([...AS_VARIANTS]).toEqual(["forensic", "investigative"]);
  expect(DR_VARIANTS).toContain("referral");
  expect([...REFERRALS]).toEqual(["refer", "hold", "decline"]);
  expect([TIMELINE_ITEMS_MAX, EXHIBITS_CITED_MAX, ELEMENTS_MAX]).toEqual([64, 16, 16]);
});

test("a forensic product and an investigative one are well formed; a product of today is as it was", () => {
  expect(envelopeProblem(base)).toBeNull();
  expect(envelopeProblem(forensic())).toBeNull();
  expect(envelopeProblem(investigative())).toBeNull();
  expect(isProduct(forensic())).toBe(true);
  expect(isProduct(investigative())).toBe(true);
});

test("a forensic product needs its timeline and its exhibits, and holds nothing of the investigative's", () => {
  expect(envelopeProblem(without(forensic(), "timeline"))).toContain("timeline");
  expect(envelopeProblem(without(forensic(), "exhibits"))).toContain("exhibits");
  expect(envelopeProblem(forensic({ items: [element()] }))).toContain("items");
  expect(envelopeProblem(forensic({ referral: "refer" }))).toContain("referral");
  expect(envelopeProblem(forensic({ extra: 1 }))).toBeNull(); // an unknown name is the fold's old leniency; the named fields are what is exact
});

test("an investigative product needs its timeline and its elements, and holds no exhibits", () => {
  expect(envelopeProblem(without(investigative(), "timeline"))).toContain("timeline");
  expect(envelopeProblem(without(investigative(), "items"))).toContain("items");
  expect(envelopeProblem(investigative({ exhibits: ["EX-4100"] }))).toContain("exhibits");
  expect(envelopeProblem(investigative({ items: [] }))).toContain("items");
});

test("timeline and exhibits are held by no other product: not by an assessment of no variant, nor by a conformance report", () => {
  expect(envelopeProblem({ ...base, timeline: tl(1) } as Product)).toContain("timeline");
  expect(envelopeProblem({ ...base, exhibits: ["EX-4100"] } as Product)).toContain("exhibits");
  expect(envelopeProblem({ ...base, variant: "other", timeline: tl(1) } as Product)).toContain("timeline");
  expect(envelopeProblem({ ...base, items: [element()] } as Product)).toContain("items");
});

test("a timeline holds 64 items at the cap and refuses 65; each item is exactly {key, at}", () => {
  expect(envelopeProblem(forensic({ timeline: tl(64) }))).toBeNull();
  expect(envelopeProblem(forensic({ timeline: tl(65) }))).toContain("at most 64");
  expect(envelopeProblem(investigative({ timeline: tl(64) }))).toBeNull();
  expect(envelopeProblem(investigative({ timeline: tl(65) }))).toContain("at most 64");
  const bad: [string, unknown][] = [
    ["not a list", "x"], ["an item that is text", ["x"]], ["an extra key", [{ key: "a", at: "2026-10-03T03:00:00.000Z", extra: 1 }]],
    ["a missing at", [{ key: "a" }]], ["a key in capitals", [{ key: "Boot", at: "2026-10-03T03:00:00.000Z" }]], ["a key with a space", [{ key: "a b", at: "2026-10-03T03:00:00.000Z" }]],
    ["a padded key", [{ key: " a", at: "2026-10-03T03:00:00.000Z" }]], ["an empty key", [{ key: "", at: "2026-10-03T03:00:00.000Z" }]], ["a key of 201 characters", [{ key: "a".repeat(201), at: "2026-10-03T03:00:00.000Z" }]],
    ["a time with no Z", [{ key: "a", at: "2026-10-03T03:00:00+00:00" }]], ["a date only", [{ key: "a", at: "2026-10-03" }]], ["a time that is no time", [{ key: "a", at: "2026-13-45T03:00:00.000Z" }]],
    ["a number for the time", [{ key: "a", at: 1760000000000 }]], ["a key twice", [{ key: "a", at: "2026-10-03T03:00:00.000Z" }, { key: "a", at: "2026-10-03T04:00:00.000Z" }]],
  ];
  for (const [what, timeline] of bad) { expect(envelopeProblem(forensic({ timeline })), what).not.toBeNull(); expect(isProduct(forensic({ timeline })), what).toBe(false); }
});

test("the exhibits cited are 1 to 16 distinct ids of the form EX- and four digits", () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `EX-${4100 + i}`);
  expect(envelopeProblem(forensic({ exhibits: ids(16) }))).toBeNull();
  expect(envelopeProblem(forensic({ exhibits: ids(17) }))).toContain("at most 16");
  for (const exhibits of [[], "EX-4100", ["ex-4100"], ["EX-410"], ["EX-41000"], [" EX-4100"], ["EX-4100", "EX-4100"], [4100], [null]]) expect(envelopeProblem(forensic({ exhibits })), JSON.stringify(exhibits)).not.toBeNull();
});

test("the elements are 1 to 16 items of the report's own shape; the actors are entities of role actor", () => {
  const n = (k: number) => Array.from({ length: k }, (_, i) => element({ entity: `svc-${i}` }));
  expect(envelopeProblem(investigative({ items: n(16) }))).toBeNull();
  expect(envelopeProblem(investigative({ items: n(17) }))).toContain("at most 16");
  expect(envelopeProblem(investigative({ items: [element({ cites: [] })] }))).toContain("cites");
  expect(envelopeProblem(investigative({ items: [element({ verdict: "guilty" as never })] }))).toContain("verdict");
  expect(envelopeProblem(investigative({ items: "x" }))).not.toBeNull();
  expect(envelopeProblem(investigative({ entities: [{ role: "culprit", type: "account", value: "a", cites: ["c1"] }] }))).toContain("role");
});

test("a decision record of variant referral states refer, hold or decline, equal to its recommendation; no other product holds the label", () => {
  expect(envelopeProblem(referral())).toBeNull();
  for (const r of REFERRALS) expect(envelopeProblem(referral({ referral: r, recommendation: r }))).toBeNull();
  expect(envelopeProblem(without(referral(), "referral"))).toContain("referral");
  for (const v of ["Refer", " refer", "refer ", "REFER", "yes", "", 1, null]) expect(envelopeProblem(referral({ referral: v })), String(v)).not.toBeNull();
  expect(envelopeProblem(referral({ referral: "hold" }))).toContain("recommendation");
  expect(envelopeProblem(referral({ variant: "notify" }))).toContain("referral");
  expect(envelopeProblem({ ...base, referral: "refer" } as Product)).toContain("referral");
  expect(isProduct(referral())).toBe(true);
});

test("the lineage of a forensic product names an exhibit it cites that the case never registered", () => {
  const state = { cards: { c1: { id: "c1", derived: undefined } }, published: [], drafts: [], evidence: { frozen: null, exhibits: {} } } as never;
  const draft = { n: 1, hash: "h".repeat(64), author: { kind: "system", id: "x" }, product: forensic(), reason: "r" } as never;
  const why = lineageProblems(state, { draft, frozenCards: new Set(["c1"]) });
  expect(why.join(" ")).toContain("EX-4100");
});
