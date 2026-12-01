// Slice 21, Task 3 step 4: the closure variant of the criterion. A claimed POA&M item's control is re-tested over the case's own fresh window, in code: `conform` is a
// verified closure, `deviate` a false one, `unknown` never closes anything. One item per claim, `measured`, its entity `poam/<key>`. Synthetic values only.
import { expect, test } from "bun:test";
import { closureRows, criterionRows, isCriterionInputs, CLAIMS_MAX } from "../../src/core/criterion";
import type { ClaimInput, CriterionInputs } from "../../src/core/criterion";
import { keyOf } from "../../src/core/register";

const W = { from: "2026-12-07T00:00:00.000Z", to: "2026-12-14T00:00:00.000Z" };
const RES: Record<string, { columns: string[]; rows: (string | number)[][] }> = {
  "b-crit": { columns: ["host", "cve"], rows: [["host-b.example", "CVE-1"]] },
  "b-age": { columns: ["host", "days"], rows: [["host-a.example", 5]] },
};
const rowsOf = (blob: string) => (Object.hasOwn(RES, blob) ? RES[blob]! : null);
const CONTROLS = [
  { id: "c-critical", title: "No critical findings", owner_seat: "security-manager", severity: "high" as const, test: { rule: "no-rows" as const, pivot: "crit", entity: "findings", key: "host" } },
  { id: "c-age", title: "Patch age", owner_seat: "security-manager", severity: "medium" as const, test: { rule: "max" as const, pivot: "age", entity: "patching", key: "host", column: "days", agg: "max" as const, max: 30 } },
];
const claim = (control: string, entities: string[], n = 1): ClaimInput => { const key = keyOf({ control, entities }); return { key, entry: `poam/${key}/${n}`, control, entities }; };
const results = (extra: Record<string, unknown> = {}) => [
  { card: "c-crit", step: "s-crit", pivot: "crit", blob: "b-crit", ...extra }, { card: "c-age", step: "s-age", pivot: "age", blob: "b-age" },
];
const inputs = (claims: ClaimInput[], over: Partial<CriterionInputs> = {}): CriterionInputs => ({
  format: 1, controls: { id: "stack-controls", hash: "a".repeat(64), controls: CONTROLS }, baseline: null, register: null, window: W, results: results(), claims, ...over,
} as CriterionInputs);

test("a claim whose entity no longer deviates is conform (a verified closure); one whose entity still deviates is deviate (a false closure)", () => {
  const fixed = claim("c-critical", ["host-a.example"]);
  const still = claim("c-critical", ["host-b.example"]);
  const made = closureRows(inputs([fixed, still]), rowsOf);
  const by = (k: string) => made.items.find((i) => i.entity === `poam/${k}`)!;
  expect(made.items).toHaveLength(2);
  expect([by(fixed.key), by(still.key)].map((i) => [i.control, i.verdict, i.basis])).toEqual([["c-critical", "conform", "measured"], ["c-critical", "deviate", "measured"]]);
  expect(by(still.key).cites).toEqual(["c-crit"]);
  expect(by(still.key).observed).toMatch(/host-b\.example/);
  expect(made.coverage).toEqual({ checked: 2, in_scope: 2 });
  expect(made.waived).toBe(0);
  // criterionRows is the one entry point verify and the stage use
  expect(criterionRows(inputs([fixed, still]), rowsOf).items).toEqual(made.items);
});

test("a result that may be cut, or a pivot not run, is unknown and never closes", () => {
  const c = claim("c-critical", ["host-a.example"]);
  const cut = closureRows(inputs([c], { results: results({ partial: "the source stopped" }) }), rowsOf).items;
  expect(cut.map((i) => i.verdict)).toEqual(["unknown"]);
  const none = closureRows(inputs([c], { results: [] }), rowsOf).items;
  expect(none.map((i) => i.verdict)).toEqual(["unknown"]);
  expect(closureRows(inputs([c], { results: [] }), rowsOf).coverage).toEqual({ checked: 0, in_scope: 1 });
  const gone = closureRows(inputs([claim("c-missing", ["host-a.example"])]), rowsOf).items;
  expect(gone.map((i) => [i.verdict, i.observed])).toEqual([["unknown", expect.stringContaining("c-missing")]]);
});

test("an entity of the claim over the max deviates; another entity's deviation is not held against it", () => {
  const c = claim("c-age", ["host-a.example"]);
  expect(closureRows(inputs([c]), rowsOf).items[0]).toMatchObject({ verdict: "conform" });
  RES["b-age"] = { columns: ["host", "days"], rows: [["host-a.example", 31]] };
  expect(closureRows(inputs([c]), rowsOf).items[0]).toMatchObject({ verdict: "deviate" });
  RES["b-age"] = { columns: ["host", "days"], rows: [["host-z.example", 31]] };
  expect(closureRows(inputs([c]), rowsOf).items[0]).toMatchObject({ verdict: "conform" });
  RES["b-age"] = { columns: ["host", "days"], rows: [["host-a.example", 5]] };
});

test("at most 16 claims: 16 are read, 17 are not criterion inputs", () => {
  expect(CLAIMS_MAX).toBe(16);
  const many = (n: number) => Array.from({ length: n }, (_, i) => claim("c-critical", [`h${i}.example`]));
  expect(isCriterionInputs(inputs(many(16)))).toBe(true);
  expect(isCriterionInputs(inputs(many(17)))).toBe(false);
  expect(closureRows(inputs(many(16)), rowsOf).items).toHaveLength(16);
});

test("every field of a claim is checked: an unknown field, a bad key, an entry of another key, no entities, 17 entities, a duplicate key", () => {
  const ok = claim("c-critical", ["host-a.example"]);
  expect(isCriterionInputs(inputs([ok]))).toBe(true);
  const bad: [string, unknown][] = [
    ["an unknown field", { ...ok, extra: 1 }], ["a missing field", { key: ok.key, entry: ok.entry, control: ok.control }], ["a key that is not a key", { ...ok, key: "nope" }],
    ["an entry of another key", { ...ok, entry: `poam/c-critical.000000000000/1` }], ["an entry of the exceptions register", { ...ok, entry: `exceptions/${ok.key}/1` }],
    ["an n of 0", { ...ok, entry: `poam/${ok.key}/0` }], ["no entities", { ...ok, entities: [] }], ["17 entities", { ...ok, entities: Array.from({ length: 17 }, (_, i) => `h${i}.example`) }],
    ["a control of another name than the key's", { ...ok, control: "c-age" }], ["entities of the wrong type", { ...ok, entities: "host-a.example" }], ["a claim that is no object", "x"],
  ];
  for (const [what, c] of bad) expect([what, isCriterionInputs({ ...inputs([ok]), claims: [c] })]).toEqual([what, false]);
  expect(isCriterionInputs({ ...inputs([ok]), claims: [ok, ok] })).toBe(false);
  expect(isCriterionInputs({ ...inputs([ok]), claims: "x" })).toBe(false);
  expect(isCriterionInputs({ ...inputs([ok]), extra: 1 })).toBe(false);
});

test("inputs with no claims are as they were: the same keys, and the same items as before", () => {
  const plain = inputs([]);
  delete (plain as { claims?: unknown }).claims;
  expect(isCriterionInputs(plain)).toBe(true);
  expect(criterionRows(plain, rowsOf).items.map((i) => [i.control, i.entity, i.verdict])).toEqual([["c-age", "patching", "conform"], ["c-critical", "host-b.example", "deviate"]]);
});
