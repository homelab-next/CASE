// Slice 24, task 5 (step 1): the Judge's custody hard-fail. An output whose evidence rests on a custody problem (the ledger's lineageProblems, read by whoever builds the output) scores 0 whatever else it holds,
// with the reason `custody`; an output with none is scored exactly as before (no `reason` key). The shapes: an output's `custody` is a list of 1 to 16 sentences of at most 300 characters, present only when it
// holds one; a score's `reason` is `custody` and only on a score of 0.
import { expect, test } from "bun:test";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { scoreOutput } from "../../src/core/score";
import { readProbeOutput, readScoreSheet } from "../../src/core/state";
import type { AnswerCopy, ProbeOutput } from "../../src/core/state/improve";
import type { Product } from "../../src/core/types";

const product = (entities: unknown): Product => ({ objective: "o", question: "q", marking: "TLP:AMBER", summary: "s", key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "", sources: [], assumptions: [], change: "", entities } as unknown as Product);
const answer: AnswerCopy = { task: "CASE-1", seq: 3, hash: "h", text: "t", findings: [], marking: "TLP:AMBER", claims_weight: 0, parts: [{ id: "actors", scorer: "set", field: "entities", role: "actor", weight: 10, truth: [{ key: "account:w.lornstone" }], beta2: 1 }] as never };
const output = (custody?: string[]): ProbeOutput => ({ format: 1, outcome: "drafted", reason: "", draft_hash: "a".repeat(64), product: product([{ type: "account", value: "w.lornstone", role: "actor", cites: ["c1"] }]), stats: { lookups: 0, tokens: 0, model_calls: 0, stages: [] }, ...(custody === undefined ? {} : { custody }) });
const P = { probe: "CASE-1", candidate: "matter", task: "CASE-1" };
const bytes = (x: unknown): Uint8Array => new TextEncoder().encode(canonical(x as Json));

test("an output with a custody problem scores 0 with the reason custody; one with none is as it was", () => {
  const clean = scoreOutput(P, output(), answer, []);
  expect(clean.score).toBeGreaterThan(0);
  expect("reason" in clean).toBe(false);
  const hard = scoreOutput(P, output(["custody: product of draft abcd1234 cites c9, whose custody chain ends at custodian, not at an examiner seat"]), answer, []);
  expect(hard).toMatchObject({ score: 0, reason: "custody" });
  // what else it held is still shown: the parts it would have scored
  expect(hard.parts!.length).toBe(clean.parts!.length);
  expect(scoreOutput(P, output([]), answer, [])).toEqual(clean);
});

test("shape: an output's custody list is 1 to 16 sentences of at most 300 characters, or absent", () => {
  const ok = (c?: unknown) => readProbeOutput(bytes({ ...output(), ...(c === undefined ? {} : { custody: c }) })) !== null;
  expect(ok()).toBe(true);
  expect(ok(["custody: a"])).toBe(true);
  expect(ok(Array.from({ length: 16 }, (_, i) => `custody: ${i}`))).toBe(true);
  expect(ok(Array.from({ length: 17 }, (_, i) => `custody: ${i}`))).toBe(false);
  expect(ok(["x".repeat(300)])).toBe(true);
  expect(ok(["x".repeat(301)])).toBe(false);
  for (const bad of [[], "custody", 1, null, [1], { 0: "a" }, [""]]) expect(ok(bad), JSON.stringify(bad)).toBe(false);
});

test("shape: a score's reason is custody and only on a score of 0", () => {
  const sheet = (o: Record<string, unknown>) => readScoreSheet(bytes({ format: 1, scale: [], outputs: [{ probe: "CASE-1", candidate: "matter", task: "CASE-1", outcome: "drafted", score: 0, text: null, findings: [], left_over: [], ...o }], summary: [] })) !== null;
  expect(sheet({})).toBe(true);
  expect(sheet({ reason: "custody" })).toBe(true);
  expect(sheet({ reason: "custody", score: 10 })).toBe(false);
  for (const bad of ["other", "Custody", 1, null, true]) expect(sheet({ reason: bad }), String(bad)).toBe(false);
});
