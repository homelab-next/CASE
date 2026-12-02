// Slice 24, task 5 (step 1): the `items` field of an INVESTIGATIVE assessment. Its items are the elements of the offence the analyst states (entity `element:<name>`, cause other); the weak link a product discloses is
// an item `weak-link:<exhibit>`. A part's truth key for the field is the lower-cased entity (the cause is not part of it), and only the items that deviate (the element is met; the link is weak) are produced. A
// conformance report's items are as they were (`entity|cause`).
import { expect, test } from "bun:test";
import { producedOf, scorePart } from "../../src/core/parts";
import type { AnswerPart } from "../../src/core/parts";
import type { Product } from "../../src/core/types";

const base = (): Product => ({ objective: "o", question: "q", marking: "TLP:AMBER", summary: "s", key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "", sources: [], assumptions: [], change: "" });
const item = (entity: string, verdict: "deviate" | "conform" | "unknown" = "deviate", cause = "other") => ({ entity, cause, check: "c", expected: "e", observed: "o", verdict, basis: "stated", interval: null, amount: null, cites: ["c1"] });
const inv = (...items: unknown[]): Product => ({ ...base(), kind: "assessment", variant: "investigative", timeline: [], items } as unknown as Product);
const set = (truth: string[]): AnswerPart => ({ id: "elements", scorer: "set", field: "items", weight: 10, beta2: 1, truth: truth.map((key) => ({ key })) }) as AnswerPart;

test("an investigative assessment's deviating items are produced by their lower-cased entity, with no cause", () => {
  const p = inv(item("element:Persistence"), item("element:staging", "conform"), item("weak-link:EX-4113"));
  expect(producedOf("items", p)).toEqual({ kind: "set", items: [{ key: "element:persistence" }, { key: "weak-link:ex-4113" }] });
});

test("the elements part and the weak-link part score against what the product states", () => {
  const p = inv(item("element:persistence"), item("element:staging"), item("weak-link:EX-4113"));
  expect(scorePart(set(["element:persistence", "element:staging", "weak-link:EX-4113"]), p).score).toBe(1000);
  expect(scorePart(set(["element:persistence", "element:log-clearing"]), p).score).toBeLessThan(1000);
  expect(scorePart(set(["element:log-clearing"]), inv(item("element:persistence"))).score).toBe(0);
});

test("a forensic assessment, a plain one and a conformance report: as they were", () => {
  expect(producedOf("items", { ...base(), kind: "assessment", variant: "forensic", timeline: [], exhibits: ["EX-4100"] } as unknown as Product)).toBeNull();
  expect(producedOf("items", { ...base(), kind: "assessment" } as unknown as Product)).toBeNull();
  const report = { ...base(), kind: "conformance-report", variant: "controls", items: [item("acct-1", "deviate", "dormant")], coverage: { checked: 1, in_scope: 1 }, method: "m" } as unknown as Product;
  expect(producedOf("items", report)).toEqual({ kind: "set", items: [{ key: "acct-1|dormant" }] });
});
