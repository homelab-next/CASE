// Slice 19, Task 2: the pure builders of a handoff's entries and the check of an acceptance at a seat's gate.
import { expect, test } from "bun:test";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { EffectiveRule, Org } from "../../src/core/org";
import { handoffRule } from "../../src/core/org";
import { fold } from "../../src/core/state";
import type { Actor, Product } from "../../src/core/types";
import { checkAccept, decidedPayload, HandoffRefused, makeHandoff } from "../../src/pipeline/handoffs";
import { EntryBuilder } from "../helpers/entries";

const person: Actor = { kind: "human", id: "alex" };
const code: Actor = { kind: "system", id: "engine" };
const product = { objective: "o", question: "q", marking: "TLP:AMBER", summary: "s", key_findings: [], gaps_and_limits: "g", alternatives: "a", assessment: "x", sources: [], assumptions: [], change: "" } as unknown as Product;
const hash = sha256Hex(canonical(product as unknown as Json));
const state = (): ReturnType<typeof fold> => {
  const b = new EntryBuilder();
  b.add("case.created", { id: "CASE-1", title: "T", asked: "Q?", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" }, { actor: person });
  return fold(b.entries);
};
const org = (synthetic: boolean): Org => ({
  id: "acme", title: "Acme", version: 1, synthetic, units: [], teams: [{ id: "t", unit: null, title: "T" }],
  seats: [{ id: "ic", team: "t", title: "IC", work_roles: [], acts_as: ["incident-commander"], views: ["analyst"] }, { id: "l1", team: "t", title: "L1", work_roles: [], acts_as: ["soc-analyst"], views: ["analyst"] }],
  persons: [{ id: "alex", holds: [{ seat: "l1", from: null, to: null }] }, { id: "sam", holds: [{ seat: "ic", from: null, to: null }] }], personas: [{ id: "persona-ic", seat: "ic", plays: null }],
  gates: [], policy: { single_signer_sod: false },
});
const rule = (): EffectiveRule => {
  const r = handoffRule({ seats: ["incident-commander"], sod: ["not-requester"] }, null, "intake-triage", "tp-hub");
  if (r === null || "problem" in r) throw new Error("rule");
  return r;
};
const base = { sender: "CASE-1", state: state(), run: "run-1", stage: "publish", product, draft: { hash, n: 1 }, slot: 0, item: null, inputs: { question: "q" }, requested_by: { person: "alex" } as const, to: null };

test("handoffRule is the declared signers as a handoff gate, narrowed by an org rule under handoff-<id>, and null for a spawn", () => {
  expect(handoffRule(undefined, null, "l", "h")).toBeNull();
  expect(rule()).toMatchObject({ gate: "handoff", stage: "handoff-tp-hub", seats: ["incident-commander"], quorum: 1, sod: ["not-requester"] });
  const narrowed = handoffRule({ seats: ["incident-commander", "soc-analyst"] }, { ...org(true), gates: [{ id: "g", loop: "l", stage: "handoff-h", signers: { seats: ["soc-analyst"] } }] }, "l", "h");
  expect(narrowed).toMatchObject({ seats: ["soc-analyst"] });
  expect(handoffRule({ seats: ["incident-commander"], quorum: 2 }, null, "l", "h")).toHaveProperty("problem");
});

test("makeHandoff is deterministic: ids, hashes and a floor at least the sender's and the product's; the delivered blob hashes to the product hash", () => {
  const a = makeHandoff({ ...base, decl: { id: "tp-hub", edge: "request", loop: "incident-response" }, rule: rule() });
  const b = makeHandoff({ ...base, decl: { id: "tp-hub", edge: "request", loop: "incident-response" }, rule: rule() });
  const ref = { blob: "a".repeat(64), bytes: 1 };
  expect(a.id).toBe("run-1/tp-hub/0");
  expect(a.floor).toBe("TLP:AMBER");
  expect(sha256Hex(a.delivered_text)).toBe(hash);
  expect(a.made(ref, { case: "CASE-2", origin: "o" })).toEqual(b.made(ref, { case: "CASE-2", origin: "o" }));
  expect(a.made(ref, null)).toMatchObject({ edge: "request", loop: "incident-response", depth: 1, from: { draft_hash: hash, n: 1 }, rule: { seats: ["incident-commander"], sod: ["not-requester"] } });
  expect(a.received(ref)).toMatchObject({ requested: true, requested_by: { person: "alex" }, product_hash: hash, sender: { case: "CASE-1", run: "run-1", stage: "publish" } });
  const spawn = makeHandoff({ ...base, decl: { id: "tp-spawn", edge: "spawn", loop: "investigation" }, rule: null });
  expect(spawn.received(ref)).toMatchObject({ requested: false, requested_by: null });
  expect(Object.hasOwn(spawn.received(ref)!, "rule")).toBe(false);
  const notify = makeHandoff({ ...base, decl: { id: "tell", edge: "notify" }, rule: null, to: { seat: "soc-analyst" } });
  expect(notify.received(ref)).toBeNull();
  expect(notify.made(ref, null).to).toEqual({ seat: "soc-analyst" });
});

test("makeHandoff refuses a request without its rule, a spawn with one, a product that is not the draft, and a slot past the cap", () => {
  expect(() => makeHandoff({ ...base, decl: { id: "h", edge: "request", loop: "x" }, rule: null })).toThrow(HandoffRefused);
  expect(() => makeHandoff({ ...base, decl: { id: "h", edge: "spawn", loop: "x" }, rule: rule() })).toThrow("names no signers");
  expect(() => makeHandoff({ ...base, draft: { hash: "0".repeat(64), n: 1 }, decl: { id: "h", edge: "spawn", loop: "x" }, rule: null })).toThrow("not the draft");
  expect(() => makeHandoff({ ...base, slot: 6, decl: { id: "h", edge: "spawn", loop: "x", fan_out: { per: "entities", cap: 6 } }, rule: null })).toThrow("past the cap of 6");
});

test("checkAccept: a seat of the rule; not the requester; a persona only in a synthetic org, recorded simulated; no org, no seat duties but not-requester holds", () => {
  const at = "2026-11-30T10:00:00.000Z";
  const sam: Actor = { kind: "human", id: "sam" };
  const r = rule();
  expect(checkAccept({ org: org(false), rule: r, requested_by: { person: "alex" }, at }, sam, {})).toMatchObject({ seat: "ic", simulated: false, by_policy: [] });
  // alex holds no seat the gate accepts
  expect(() => checkAccept({ org: org(false), rule: r, requested_by: { person: "sam" }, at }, person, {})).toThrow("holds no seat this gate accepts");
  // sam asked, and the rule says not-requester
  expect(() => checkAccept({ org: org(false), rule: r, requested_by: { person: "sam" }, at }, sam, {})).toThrow("separation of duties: not-requester: sam");
  const bot: Actor = { kind: "persona", id: "persona-ic", seat: "ic" };
  expect(checkAccept({ org: org(true), rule: r, requested_by: { person: "alex" }, at }, bot, {})).toMatchObject({ seat: "ic", simulated: true });
  expect(() => checkAccept({ org: org(false), rule: r, requested_by: { person: "alex" }, at }, bot, {})).toThrow("only in a synthetic setup");
  expect(() => checkAccept({ org: null, rule: r, requested_by: null, at }, bot, {})).toThrow("only in a synthetic setup with an org");
  expect(() => checkAccept({ org: org(true), rule: r, requested_by: null, at }, code, {})).toThrow("only a person");
  // a setup with no org: no seat duties, but the request's own not-requester holds; another person accepts, and it is recorded
  expect(() => checkAccept({ org: null, rule: r, requested_by: { person: "alex" }, at }, person, {})).toThrow("not-requester");
  expect(checkAccept({ org: null, rule: r, requested_by: { person: "sam" }, at }, person, {})).toEqual({ signer: { person: "alex" }, seat: "incident-commander", by_policy: [], simulated: false });
  expect(() => checkAccept({ org: null, rule: r, requested_by: null, at }, person, { seat: "soc-analyst" })).toThrow("not one of the seats");
  expect(() => checkAccept({ org: org(true), rule: r, requested_by: null, at }, sam, { note: "x".repeat(2001) })).toThrow("a note is at most");
});

test("decidedPayload carries a note, simulated and played_by only when they hold something", () => {
  expect(decidedPayload("i", { signer: { person: "a" }, seat: "ic", by_policy: [], simulated: false }, {})).toEqual({ id: "i", seat: "ic" });
  expect(decidedPayload("i", { signer: { persona: "p" }, seat: "ic", by_policy: [], simulated: true }, { note: "ok" }, "alex")).toEqual({ id: "i", seat: "ic", note: "ok", simulated: true, played_by: "alex" });
});
