// Slice 19, Task 2: the fold of the six handoff entries; an old ledger folds as it always did.
import { expect, test } from "bun:test";
import { fold, linksOf } from "../../../src/core/state";
import type { Actor, BlobRef, Payloads } from "../../../src/core/types";
import { EntryBuilder } from "../../helpers/entries";

const person: Actor = { kind: "human", id: "analyst" };
const persona: Actor = { kind: "persona", id: "persona-ic", seat: "ic" };
const code: Actor = { kind: "system", id: "engine" };
const agent: Actor = { kind: "agent", id: "a", stage: "s", profile: "p", model: "m", effort: null, where: "machine" };
const ref: BlobRef = { blob: "a".repeat(64), bytes: 10 };
const CASE: Payloads["case.created"] = { id: "CASE-2", title: "T", asked: "Q?", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:AMBER" };
const received = (over: Partial<Payloads["handoff.received"]> = {}): Payloads["handoff.received"] => ({
  id: "run-1/tp-hub/0", edge: "request", sender: { case: "CASE-1", run: "run-1", stage: "publish" }, product_hash: "b".repeat(64), input_hash: "c", floor: "TLP:AMBER",
  requested: true, requested_by: { person: "analyst" }, delivered: ref, rule: { seats: ["incident-commander"], sod: ["not-requester"] }, ...over,
});
const made = (over: Partial<Payloads["handoff.made"]> = {}): Payloads["handoff.made"] => ({
  id: "run-1/tp-hub/0", edge: "request", loop: "incident-response", slot: 0, to: null, from: { run: "run-1", stage: "publish", draft_hash: "b".repeat(64), n: 1 }, input_hash: "c", inputs: ref,
  depth: 1, floor: "TLP:AMBER", receiver: { case: "CASE-2", origin: "o" }, rule: { seats: ["incident-commander"], sod: ["not-requester"] }, ...over,
});
const inbox = (): EntryBuilder => {
  const b = new EntryBuilder();
  b.add("case.created", CASE, { actor: person });
  b.add("case.loop_set", { loop: "incident-response" }, { actor: code });
  b.add("handoff.received", received(), { actor: code });
  return b;
};
const hasSkip = (s: ReturnType<typeof fold>, reason: string): boolean => s.skipped.some((x) => x.reason.includes(reason));

test("a received request waits, is accepted once by a person or a persona, and links show", () => {
  const b = inbox();
  expect(fold(b.entries).handoffs?.received).toMatchObject({ status: "requested", requested: true });
  b.add("handoff.accepted", { id: "run-1/tp-hub/0", seat: "ic" }, { actor: persona });
  const s = fold(b.entries);
  expect(s.skipped).toEqual([]);
  expect(s.handoffs?.received).toMatchObject({ status: "accepted", decided: { seat: "ic", signer: { persona: "persona-ic" } } });
  expect(linksOf(s)).toEqual([{ id: "run-1/tp-hub/0", edge: "request", direction: "in", case: "CASE-1", loop: "incident-response", status: "accepted" }]);
});

test("each wrong entry is skipped with its reason", () => {
  const afterRun = inbox();
  afterRun.add("run.started", { run: "run-1", pipeline: "p", pipeline_hash: "h", stages: [] }, { actor: code });
  afterRun.add("handoff.received", received({ id: "run-1/other/0" }), { actor: code });
  expect(hasSkip(fold(afterRun.entries), "in its first commit")).toBe(true);
  const agentMade = new EntryBuilder();
  agentMade.add("case.created", { ...CASE, id: "CASE-1" }, { actor: person });
  agentMade.add("handoff.made", made(), { actor: agent });
  expect(hasSkip(fold(agentMade.entries), "recorded by the workbench")).toBe(true);
  const twice = inbox();
  twice.add("handoff.accepted", { id: "run-1/tp-hub/0", seat: "ic" }, { actor: persona });
  twice.add("handoff.declined", { id: "run-1/tp-hub/0", seat: "ic" }, { actor: persona });
  expect(hasSkip(fold(twice.entries), "decided once")).toBe(true);
  const byAgent = inbox();
  byAgent.add("handoff.accepted", { id: "run-1/tp-hub/0", seat: "ic" }, { actor: agent });
  expect(hasSkip(fold(byAgent.entries), "accepted by a person")).toBe(true);
  const unknown = new EntryBuilder();
  unknown.add("case.created", { ...CASE, id: "CASE-1" }, { actor: person });
  unknown.add("handoff.settled", { id: "nope", outcome: "accepted", head: { seq: 1, hash: "h" } }, { actor: code });
  expect(hasSkip(fold(unknown.entries), "only a request this case made")).toBe(true);
  const spawned = new EntryBuilder();
  spawned.add("case.created", CASE, { actor: person });
  spawned.add("case.loop_set", { loop: "investigation" }, { actor: code });
  spawned.add("handoff.received", received({ edge: "spawn", requested: false, requested_by: null, rule: undefined }), { actor: code });
  spawned.add("handoff.accepted", { id: "run-1/tp-hub/0", seat: "ic" }, { actor: person });
  expect(hasSkip(fold(spawned.entries), "only a request waits")).toBe(true);
});

test("a clean run skips nothing; the sender's made, settled and capped fold, and links show out", () => {
  const b = new EntryBuilder();
  b.add("case.created", { ...CASE, id: "CASE-1" }, { actor: person });
  b.add("handoff.made", made(), { actor: code });
  b.add("handoff.capped", { handoff: "tp-hub", run: "run-1", offered: 9, kept: 6 }, { actor: code });
  b.add("handoff.settled", { id: "run-1/tp-hub/0", outcome: "declined", head: { seq: 4, hash: "h" } }, { actor: code });
  const s = fold(b.entries);
  expect(s.skipped).toEqual([]);
  expect(s.handoffs?.capped).toEqual([{ handoff: "tp-hub", run: "run-1", offered: 9, kept: 6, seq: 3 }]);
  expect(linksOf(s)).toEqual([{ id: "run-1/tp-hub/0", edge: "request", direction: "out", case: "CASE-2", loop: "incident-response", status: "declined" }]);
  const twice = new EntryBuilder();
  twice.add("case.created", { ...CASE, id: "CASE-1" }, { actor: person });
  twice.add("handoff.made", made(), { actor: code });
  twice.add("handoff.made", made(), { actor: code });
  expect(hasSkip(fold(twice.entries), "made once")).toBe(true);
});

test("an old ledger folds with no handoff state, and a slotted sub-loop start keys with its slot and counts apart", () => {
  const b = new EntryBuilder();
  b.add("case.created", { ...CASE, id: "CASE-1" }, { actor: person });
  const s = fold(b.entries);
  expect(s.handoffs).toBeUndefined();
  expect(s.loop.fan_count).toBeUndefined();
  expect(Object.hasOwn(s.loop, "fan_count")).toBe(false);
  expect(linksOf(s)).toEqual([]);
});

test("slotted sub-loop starts key with their slot, count as fan_count, and leave child_count and the old keys alone", () => {
  const b = new EntryBuilder();
  b.add("case.created", { ...CASE, id: "CASE-1" }, { actor: person });
  b.add("run.started", { run: "run-1", pipeline: "p", pipeline_hash: "h", stages: [{ id: "scope", title: "Scope", phase: "collect", runs: "loop", gate: null, reviews: false, model: null }] }, { actor: code });
  const started = (child: string, slot?: number): Payloads["subloop.started"] => ({
    stage: "scope", attempt: 1, child, loop: "investigation", loop_hash: "h", input_hash: "i", inputs: ref, depth: 1, ...(slot === undefined ? {} : { slot }),
  });
  b.add("subloop.started", started("CASE-2", 0), { actor: code });
  b.add("subloop.started", started("CASE-3", 1), { actor: code });
  b.add("subloop.started", started("CASE-4", 1), { actor: code });
  const s = fold(b.entries);
  expect(Object.keys(s.loop.children)).toEqual(["run-1/scope/1/0", "run-1/scope/1/1"]);
  expect(s.loop.fan_count).toBe(2);
  expect(s.loop.child_count).toBe(0);
  expect(hasSkip(s, "starts once")).toBe(true);
  b.add("subloop.started", started("CASE-5"), { actor: code });
  const t = fold(b.entries);
  expect(Object.hasOwn(t.loop.children, "run-1/scope/1")).toBe(true);
  expect(t.loop.child_count).toBe(1);
});
