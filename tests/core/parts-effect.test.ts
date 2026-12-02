// Slice 25, task 5: an assessment of variant `verification` may state an `effect` label (verified, partial, failed, side-effects) and `items` for the residual and collateral entities. The envelope checks it, a
// label part and a forbid part score it, an old assessment is byte-identical, and CASE's list equals the one the effects Judge uses (PATH has no such list: the label is the workbench's own).
import { expect, test } from "bun:test";
import * as envelope from "../../src/core/envelope";
import { envelopeProblem } from "../../src/core/envelope";
import * as partsMod from "../../src/core/parts";
import { isAnswerPart, partsProblem, producedOf, scorePart } from "../../src/core/parts";
import { EFFECT_LABELS as JUDGE_LABELS } from "../../src/synth/effects-answer";
import type { Product } from "../../src/core/types";

const base: Product = {
  objective: "o", question: "q", marking: "TLP:AMBER", summary: "s", key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "", sources: [], assumptions: [], change: "",
};
const verification = (over: Record<string, unknown> = {}): Product => ({ ...base, variant: "verification", effect: "verified", ...over } as unknown as Product);
const item = (entity: string) => ({ entity, check: "later lookups", expected: "no rows", observed: "rows", verdict: "deviate", cites: ["card-1"], basis: "stated", cause: "other", interval: null, amount: null });

test("the four labels are one list in the envelope, the Judge and the parts", () => {
  expect([...envelope.EFFECT_LABELS]).toEqual(["verified", "partial", "failed", "side-effects"]);
  expect([...JUDGE_LABELS]).toEqual([...envelope.EFFECT_LABELS]);
  expect([...partsMod.CASE_PART_FIELDS]).toContain("effect");
  expect([...partsMod.PART_FIELDS]).not.toContain("effect");
});

test("a verification assessment states one label and no other value", () => {
  for (const v of envelope.EFFECT_LABELS) expect(envelopeProblem(verification({ effect: v })), v).toBeNull();
  for (const bad of ["bogus", "", "Verified", "verified ", 3, null, ["verified"]]) expect(envelopeProblem(verification({ effect: bad })), JSON.stringify(bad)).toContain("effect");
  // the label needs its variant, and the variant its label
  expect(envelopeProblem({ ...base, effect: "verified" } as unknown as Product)).toContain("effect");
  expect(envelopeProblem({ ...base, variant: "verification" } as unknown as Product)).toContain("effect");
});

test("a verification assessment may list residual and collateral entities as items, within the cap, and holds no timeline or exhibits", () => {
  expect(envelopeProblem(verification({ effect: "partial", items: [item("srv-01.example")] }))).toBeNull();
  expect(envelopeProblem(verification({ items: [] }))).toBeNull();
  expect(envelopeProblem(verification({ items: Array.from({ length: 16 }, (_, i) => item(`h${i}.example`)) }))).toBeNull();
  expect(envelopeProblem(verification({ items: Array.from({ length: 17 }, (_, i) => item(`h${i}.example`)) }))).toContain("items");
  expect(envelopeProblem(verification({ timeline: [] }))).toContain("timeline");
  expect(envelopeProblem(verification({ exhibits: ["EX-0001"] }))).toContain("exhibits");
});

test("no other kind holds the label; an assessment without it is exactly today's", () => {
  const cr = { ...base, kind: "conformance-report", variant: "controls", items: [], coverage: { checked: 0, in_scope: 0 }, method: "m", effect: "verified" } as unknown as Product;
  expect(envelopeProblem(cr)).toContain("effect");
  const dr = { ...base, kind: "decision-record", variant: "authorization", effect: "verified" } as unknown as Product;
  expect(envelopeProblem(dr)).toContain("effect");
  expect(envelopeProblem(base)).toBeNull();
  expect(envelopeProblem({ ...base, verdict: "benign" } as unknown as Product)).toBeNull();
});

test("a label part and a forbid part score the effect; a bad truth, credit or value is refused; the wrong scorer is refused", () => {
  const label = { id: "effect", scorer: "label", field: "effect", weight: 60, truth: "verified" };
  const forbid = { id: "not-effect", scorer: "forbid", field: "effect", values: ["failed"] };
  expect(isAnswerPart(label)).toBe(true);
  expect(partsProblem([label, forbid], 40)).toBeNull();
  expect(partsProblem([{ ...label, truth: "bogus" }], 40)).toContain("truth is one of");
  expect(partsProblem([{ ...label, credit: { bogus: 1 } }], 40)).toContain("credit");
  expect(partsProblem([{ ...forbid, values: ["bogus"] }], 40)).toContain("values are labels");
  expect(partsProblem([{ id: "c", scorer: "set", field: "effect", weight: 1, truth: [] }], 0)).toContain("does not read the field");
  expect(producedOf("effect", verification({ effect: "partial" }))).toEqual({ kind: "label", value: "partial" });
  expect(producedOf("effect", base)).toBeNull();
  expect(scorePart(label as partsMod.AnswerPart, verification({ effect: "verified" })).score).toBe(1000);
  expect(scorePart(label as partsMod.AnswerPart, verification({ effect: "failed" })).score).toBe(0);
  expect(scorePart(label as partsMod.AnswerPart, base).score).toBe(0);
  expect(scorePart(forbid as partsMod.AnswerPart, verification({ effect: "failed" }))).toEqual({ id: "not-effect", score: 0, hit: true });
  expect(scorePart(forbid as partsMod.AnswerPart, verification({ effect: "verified" })).score).toBe(1000);
});

test("items of a verification assessment are a set keyed on the entity, scored like an investigation's elements", () => {
  const set = { id: "residual", scorer: "set", field: "items", weight: 30, truth: [{ key: "srv-01.example" }] };
  expect(scorePart(set as partsMod.AnswerPart, verification({ effect: "partial", items: [item("SRV-01.example")] })).score).toBeGreaterThan(0);
  expect(scorePart(set as partsMod.AnswerPart, verification({ effect: "verified", items: [] })).score).toBe(0);
});
