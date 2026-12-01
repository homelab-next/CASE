// Slice 22, Task 4 (step 5): an assessment may state a `category` (where a connectivity fault lies), one of PATH's CATEGORIES. The envelope checks it, a label part and a
// forbid part score it, an old assessment (no category) is byte-identical, and a draft whose category lies is skipped by the fold even when every hash is recomputed.
import { expect, test } from "bun:test";
import { CATEGORIES as PATH_CATEGORIES } from "pivot/synth/truth";
import * as envelope from "../../src/core/envelope";
import { envelopeProblem } from "../../src/core/envelope";
import * as partsMod from "../../src/core/parts";
import { isAnswerPart, partsProblem, scorePart } from "../../src/core/parts";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { fold } from "../../src/core/state";
import type { Draft, Product, StageDef } from "../../src/core/types";
import { EntryBuilder } from "../helpers/entries";

const base: Product = {
  objective: "o", question: "q", marking: "TLP:AMBER", summary: "s", key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "", sources: [], assumptions: [], change: "",
};
const withCat = (category: unknown): Product => ({ ...base, category } as unknown as Product);
const cites = ["c1"];

test("the categories are PATH's, in PATH's order, and category is a part field", () => {
  expect((envelope as unknown as Record<string, unknown>).CATEGORIES).toEqual([...PATH_CATEGORIES]);
  expect([...partsMod.PART_FIELDS]).toContain("category");
  expect([...partsMod.CASE_PART_FIELDS]).toContain("category");
});

test("an assessment may state one category of the closed list, and no other value", () => {
  for (const c of PATH_CATEGORIES) expect(envelopeProblem(withCat(c))).toBeNull();
  for (const bad of ["bogus", "", "Firewall", 3, null, ["firewall"]]) expect(envelopeProblem(withCat(bad)), JSON.stringify(bad)).toContain("category");
});

test("no other kind holds a category; an assessment without one is exactly today's", () => {
  const cr = { ...base, kind: "conformance-report", variant: "controls", items: [], coverage: { checked: 0, in_scope: 0 }, method: "m", category: "firewall" } as unknown as Product;
  expect(envelopeProblem(cr)).toContain("category");
  expect(envelopeProblem(base)).toBeNull();
  expect(sha256Hex(canonical(base as unknown as Json))).toBe(sha256Hex(canonical({ ...base } as unknown as Json)));
});

test("a label part reads the category, a forbid part catches a wrong one, and a bad truth or value is refused", () => {
  const label = { id: "category", scorer: "label", field: "category", weight: 50, truth: "firewall", credit: { path: 300 } };
  const forbid = { id: "not-client", scorer: "forbid", field: "category", values: ["client"] };
  expect(isAnswerPart(label)).toBe(true);
  expect(isAnswerPart(forbid)).toBe(true);
  expect(partsProblem([label, forbid], 40)).toBeNull();
  expect(partsProblem([{ ...label, truth: "bogus" }], 40)).toContain("truth is one of");
  expect(partsProblem([{ ...label, credit: { bogus: 1 } }], 40)).toContain("credit");
  expect(partsProblem([{ ...forbid, values: ["bogus"] }], 40)).toContain("values are labels");
  expect(partsProblem([{ id: "c", scorer: "set", field: "category", weight: 1, truth: [] }], 0)).toContain("does not read the field");
  const p = label as partsMod.AnswerPart;
  expect(scorePart(p, withCat("firewall")).score).toBe(1000);
  expect(scorePart(p, withCat("path")).score).toBe(300);
  expect(scorePart(p, withCat("service")).score).toBe(0);
  expect(scorePart(p, base).score).toBe(0);
  expect(scorePart(forbid as partsMod.AnswerPart, withCat("client"))).toEqual({ id: "not-client", score: 0, hit: true });
  expect(scorePart(forbid as partsMod.AnswerPart, withCat("firewall")).score).toBe(1000);
});

const stages: StageDef[] = [{ id: "checks", title: "Checks", phase: "review", runs: "script", gate: null, reviews: true, model: null }];
const draft = (hash: string, product: Product): Draft => ({ n: 1, hash, author: { kind: "system", id: "test" }, product, reason: "r" });
test("forgery: a draft whose category lies (every hash recomputed) is skipped by the fold, and an honest one is kept", () => {
  const lie = { ...base, category: "bogus" } as unknown as Product;
  const lieHash = sha256Hex(canonical(lie as unknown as Json));
  const b = new EntryBuilder();
  b.add("run.started", { run: "run-1", pipeline: "p", pipeline_hash: "h", stages });
  b.add("draft.revised", { draft: draft(lieHash, lie) });
  const s = fold(b.entries);
  expect(s.drafts).toEqual([]);
  expect(s.skipped.map((x) => x.type)).toEqual(["draft.revised"]);
  const ok = withCat("path");
  const b2 = new EntryBuilder();
  b2.add("run.started", { run: "run-1", pipeline: "p", pipeline_hash: "h", stages });
  b2.add("draft.revised", { draft: draft(sha256Hex(canonical(ok as unknown as Json)), ok) });
  const s2 = fold(b2.entries);
  expect(s2.skipped).toEqual([]);
  expect(s2.drafts).toHaveLength(1);
});
