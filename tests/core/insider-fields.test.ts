// Slice 23, Task 3 (step 1): an assessment may state an `inquiry`, a `deconfliction` and a `notify`, each one of PATH's closed lists (a test keeps them equal). The envelope checks them,
// a label part and a forbid part score them, an old assessment (none of them) is byte-identical, and a draft whose field lies is skipped by the fold even when every hash is recomputed.
import { expect, test } from "bun:test";
import { DECONFLICTIONS as PATH_DECONFLICTIONS, INQUIRIES as PATH_INQUIRIES, NOTIFY_OUTCOMES as PATH_NOTIFY, PART_FIELDS as PATH_PART_FIELDS } from "pivot/synth/truth";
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
const FIELDS = [
  { field: "inquiry", list: PATH_INQUIRIES, name: "INQUIRIES", good: "violation", other: "authorised" },
  { field: "deconfliction", list: PATH_DECONFLICTIONS, name: "DECONFLICTIONS", good: "exercise", other: "partial" },
  { field: "notify", list: PATH_NOTIFY, name: "NOTIFY_OUTCOMES", good: "notify", other: "no-notify" },
] as const;
const withField = (field: string, value: unknown): Product => ({ ...base, [field]: value } as unknown as Product);

test("the three lists are PATH's, in PATH's order, and CASE's part fields are PATH's plus its own", () => {
  for (const f of FIELDS) expect((envelope as unknown as Record<string, unknown>)[f.name], f.name).toEqual([...f.list]);
  expect([...partsMod.PART_FIELDS]).toEqual([...PATH_PART_FIELDS]);
  for (const f of FIELDS) expect([...partsMod.CASE_PART_FIELDS]).toContain(f.field);
});

test("an assessment may state one value of each closed list, and no other value", () => {
  for (const f of FIELDS) {
    for (const v of f.list) expect(envelopeProblem(withField(f.field, v)), `${f.field}=${v}`).toBeNull();
    for (const bad of ["bogus", "", "Violation", 3, null, [f.good]]) expect(envelopeProblem(withField(f.field, bad)), `${f.field}=${JSON.stringify(bad)}`).toContain(f.field);
  }
});

test("no other kind holds them; an assessment without them is exactly today's", () => {
  for (const f of FIELDS) {
    const cr = { ...base, kind: "conformance-report", variant: "controls", items: [], coverage: { checked: 0, in_scope: 0 }, method: "m", [f.field]: f.good } as unknown as Product;
    expect(envelopeProblem(cr), f.field).toContain(f.field);
  }
  expect(envelopeProblem(base)).toBeNull();
});

test("label and forbid parts read each field; a bad truth, credit or value is refused; the wrong scorer is refused", () => {
  for (const f of FIELDS) {
    const label = { id: f.field, scorer: "label", field: f.field, weight: 50, truth: f.good };
    const forbid = { id: `not-${f.field}`, scorer: "forbid", field: f.field, values: [f.other] };
    expect(isAnswerPart(label), f.field).toBe(true);
    expect(partsProblem([label, forbid], 40), f.field).toBeNull();
    expect(partsProblem([{ ...label, truth: "bogus" }], 40)).toContain("truth is one of");
    expect(partsProblem([{ ...label, credit: { bogus: 1 } }], 40)).toContain("credit");
    expect(partsProblem([{ ...forbid, values: ["bogus"] }], 40)).toContain("values are labels");
    expect(partsProblem([{ id: "c", scorer: "set", field: f.field, weight: 1, truth: [] }], 0)).toContain("does not read the field");
    expect(scorePart(label as partsMod.AnswerPart, withField(f.field, f.good)).score).toBe(1000);
    expect(scorePart(label as partsMod.AnswerPart, withField(f.field, f.other)).score).toBe(0);
    expect(scorePart(label as partsMod.AnswerPart, base).score).toBe(0);
    expect(scorePart(forbid as partsMod.AnswerPart, withField(f.field, f.other))).toEqual({ id: `not-${f.field}`, score: 0, hit: true });
    expect(scorePart(forbid as partsMod.AnswerPart, withField(f.field, f.good)).score).toBe(1000);
  }
});

const stages: StageDef[] = [{ id: "checks", title: "Checks", phase: "review", runs: "script", gate: null, reviews: true, model: null }];
const draft = (hash: string, product: Product): Draft => ({ n: 1, hash, author: { kind: "system", id: "test" }, product, reason: "r" });
test("forgery: a draft whose field lies (every hash recomputed) is skipped by the fold, and an honest one is kept", () => {
  for (const f of FIELDS) {
    const lie = withField(f.field, "bogus");
    const b = new EntryBuilder();
    b.add("run.started", { run: "run-1", pipeline: "p", pipeline_hash: "h", stages });
    b.add("draft.revised", { draft: draft(sha256Hex(canonical(lie as unknown as Json)), lie) });
    const s = fold(b.entries);
    expect(s.drafts, f.field).toEqual([]);
    expect(s.skipped.map((x) => x.type)).toEqual(["draft.revised"]);
    const ok = withField(f.field, f.good);
    const b2 = new EntryBuilder();
    b2.add("run.started", { run: "run-1", pipeline: "p", pipeline_hash: "h", stages });
    b2.add("draft.revised", { draft: draft(sha256Hex(canonical(ok as unknown as Json)), ok) });
    const s2 = fold(b2.entries);
    expect(s2.skipped).toEqual([]);
    expect(s2.drafts).toHaveLength(1);
  }
});
