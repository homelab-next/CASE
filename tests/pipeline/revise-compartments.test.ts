// Slice 23, Task 3 (step 3): a person's edit never lowers a product's labels: the revision carries at least the previous draft's, the case's and each cited card's; an edit that only dropped a label
// is the previous draft again and is refused.
import { expect, test } from "bun:test";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { fold } from "../../src/core/state";
import type { Actor, Product, StageDef } from "../../src/core/types";
import type { Pipeline } from "../../src/pipeline/manifests";
import { revisionEntries, ReviseRefused } from "../../src/pipeline/revise";
import { EntryBuilder, card } from "../helpers/entries";

const person: Actor = { kind: "human", id: "analyst" };
const stages: StageDef[] = [{ id: "checks", title: "Checks", phase: "review", runs: "script", gate: null, reviews: true, model: null }];
const product = (over: Record<string, unknown> = {}): Product => ({ objective: "o", question: "q", marking: "TLP:AMBER", summary: "s", key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "", sources: [], assumptions: [], change: "c", ...over } as Product);
const state = (p: Product, caseLabels?: string[]) => {
  const b = new EntryBuilder();
  b.add("case.created", { id: "case-1", title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:AMBER", ...(caseLabels === undefined ? {} : { compartments: caseLabels as never }) });
  b.add("card.created", { card: card("c1", { compartments: ["privileged-legal"] }) });
  b.add("run.started", { run: "run-1", pipeline: "p", pipeline_hash: "h", stages });
  b.add("draft.revised", { draft: { n: 1, hash: sha256Hex(canonical(p as unknown as Json)), author: person, product: p, reason: "r" } });
  return fold(b.entries);
};
const pipeline = { stages: [] } as unknown as Pipeline;

test("an edit that leaves the labels out is raised to the previous draft's, the case's and the cited cards'; one that keeps them is as before", () => {
  const prev = product({ compartments: ["insider"], summary: "see c1" });
  const s = state(prev, ["insider"]);
  expect(s.skipped).toEqual([]);
  const built = revisionEntries(s, pipeline, { product: product({ summary: "see c1, reworded" }), reason: "wording", actor: person });
  expect(built.draft.product.compartments).toEqual(["insider", "privileged-legal"]);
  const kept = revisionEntries(s, pipeline, { product: product({ summary: "see c1, again", compartments: ["insider", "privileged-legal"] }), reason: "wording", actor: person });
  expect(kept.draft.product.compartments).toEqual(["insider", "privileged-legal"]);
  expect(built.draft.hash).toBe(sha256Hex(canonical(built.draft.product as unknown as Json)));
});

test("an edit that changes only the labels, by dropping them, is refused and says so; with none anywhere an edit is as it always was", () => {
  const prev = product({ compartments: ["insider"] });
  const s = state(prev, ["insider"]);
  expect(() => revisionEntries(s, pipeline, { product: product(), reason: "drop", actor: person })).toThrow(ReviseRefused);
  expect(() => revisionEntries(s, pipeline, { product: product(), reason: "drop", actor: person })).toThrow("the compartment labels cannot be lowered below insider");
  const plain = state(product());
  const made = revisionEntries(plain, pipeline, { product: product({ summary: "edited" }), reason: "r", actor: person });
  expect(Object.keys(made.draft.product)).not.toContain("compartments");
});

test("slice 23: an improve case's edit carries the labels of the tasks it was given (it read their products), though its own list holds none", () => {
  const b = new EntryBuilder();
  b.add("case.created", { id: "case-1", title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:AMBER" });
  const p = product();
  b.add("improve.requested", { target: "investigation", case_type: "unknown-device", tasks: 1, candidates: 1 }, { actor: person });
  b.add("run.started", { run: "run-1", pipeline: "p", pipeline_hash: "h", stages });
  const engine = { actor: { kind: "system", id: "engine" } as Actor, run: "run-1" };
  b.add("improve.selected", { target: "investigation", version: 1, loop_hash: "a".repeat(64), lock: { blob: "b".repeat(64), bytes: 1 }, case_type: "unknown-device", scale: ["likely"], left_out: [] }, engine);
  b.add("improve.task", { task: "T1", case: "CASE-9", origin: "c".repeat(64), head: { seq: 3, hash: "d".repeat(64) }, product: { n: 1, draft_hash: "e".repeat(64) }, answer: { seq: 2, hash: "f".repeat(64) }, marking: "TLP:AMBER", inputs: { blob: "1".repeat(64), bytes: 1 }, record: { blob: "2".repeat(64), bytes: 1 }, compartments: ["privileged-legal"] }, engine);
  b.add("draft.revised", { draft: { n: 1, hash: sha256Hex(canonical(p as unknown as Json)), author: person, product: p, reason: "r" } });
  const s = fold(b.entries);
  expect(s.skipped).toEqual([]);
  expect(s.meta!.compartments).toBeUndefined();
  const built = revisionEntries(s, pipeline, { product: product({ summary: "edited" }), reason: "wording", actor: person });
  expect(built.draft.product.compartments).toEqual(["privileged-legal"]);
});
