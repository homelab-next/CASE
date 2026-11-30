// Slice 19, Task 2: the workbench's handoff calls: a spawn and a request make linked cases in both ledgers; a request waits for its seat; verify reads both sides.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { Org, SodClause } from "../../src/core/org";
import { handoffRule } from "../../src/core/org";
import { linksOf } from "../../src/core/state";
import type { Actor, Product } from "../../src/core/types";
import { handoffLines, verifyHandoffs } from "../../src/core/verify";
import { CaseRefused, Workbench } from "../../src/core/workbench";
import type { NewCase } from "../../src/core/workbench";
import { checkAccept, decidedPayload, makeHandoff } from "../../src/pipeline/handoffs";
import type { MadeHandoff } from "../../src/pipeline/handoffs";

const person: Actor = { kind: "human", id: "alex" };
const sam: Actor = { kind: "human", id: "sam" };
const bot: Actor = { kind: "persona", id: "persona-ic", seat: "ic" };
const sample: NewCase = { title: "Beaconing", asked: "Is it beaconing?", why: "alert", starting: [{ type: "alert", value: "1700000000.000001" }], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" };
const product = { objective: "o", question: "q", marking: "TLP:AMBER", summary: "s", key_findings: [], gaps_and_limits: "g", alternatives: "a", assessment: "x", sources: [], assumptions: [], change: "" } as unknown as Product;
const hash = sha256Hex(canonical(product as unknown as Json));
const now = (): string => "2026-11-30T09:00:00.000Z";
const org = (): Org => ({
  id: "acme", title: "Acme", version: 1, synthetic: true, units: [], teams: [{ id: "t", unit: null, title: "T" }],
  seats: [{ id: "ic", team: "t", title: "IC", work_roles: [], acts_as: ["incident-commander"], views: ["analyst"] }, { id: "l1", team: "t", title: "L1", work_roles: [], acts_as: ["soc-analyst"], views: ["analyst"] }],
  persons: [{ id: "alex", holds: [{ seat: "l1", from: null, to: null }] }, { id: "sam", holds: [{ seat: "ic", from: null, to: null }] }], personas: [{ id: "persona-ic", seat: "ic", plays: null }],
  gates: [], policy: { single_signer_sod: false },
});

let dir: string;
let wb: Workbench;
let errors: unknown[];
const open = (synthetic: boolean): Workbench => Workbench.open(join(dir, "wb"), { store: join(dir, "store"), now, synthetic, onError: (e) => void errors.push(e) });
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "wb-handoff-")); errors = []; wb = open(true); });
afterEach(() => {
  try { wb.close(); } catch { /* closed */ }
  rmSync(dir, { recursive: true, force: true });
  expect(errors).toEqual([]);
});

// the receiver binds its synthetic org (as the engine does before a persona decides)
const bindOrg = (id: string): void => {
  const s = wb.session(id);
  const bytes = new TextEncoder().encode(JSON.stringify(org()));
  const blob = s.blobs.put(bytes);
  s.commit(() => [{ type: "org.bound", actor: { kind: "system", id: "engine" }, payload: { org: "acme", version: 1, hash: sha256Hex(bytes), blob, synthetic: true as const } }]);
};
const base = (sender: string, slot = 0) => ({ sender, state: wb.session(sender).state, run: "run-1", stage: "publish", product, draft: { hash, n: 1 }, slot, item: null, inputs: { question: "q" }, requested_by: { person: "alex" } as const, to: null });
const rule = () => { const r = handoffRule({ seats: ["incident-commander"], sod: ["not-requester"] }, null, "intake-triage", "tp-hub"); if (r === null || "problem" in r) throw new Error("rule"); return r; };
const hub = (sender: string): MadeHandoff => makeHandoff({ ...base(sender), decl: { id: "tp-hub", edge: "request", loop: "incident-response" }, rule: rule() });
const spawn = (sender: string): MadeHandoff => makeHandoff({ ...base(sender), decl: { id: "tp-spawn", edge: "spawn", loop: "investigation" }, rule: null });
const receiver = { input: { ...sample, marking: "TLP:AMBER" as const }, loop: "incident-response" };
const ruleOf = (rr: { rule: { seats: string[]; sod: SodClause[] } | null }) => {
  const r = handoffRule({ seats: rr.rule!.seats, sod: rr.rule!.sod }, null, "intake-triage", "tp-hub");
  if (r === null || "problem" in r) throw new Error("rule");
  return r;
};
const caseDir = (id: string): string => join(dir, "wb", "cases", id);
const casesDir = (): string => join(dir, "wb", "cases");

test("a spawn writes made in the sender and received in the receiver, links show on both sides, the receiver is at least as strict, and a second call makes no second receiver", () => {
  const s = wb.createCase(sample, person, { loop: "intake-triage" });
  const made = spawn(s.id);
  const one = wb.handOff(s.id, made, { input: { ...sample, marking: "TLP:AMBER" }, loop: "investigation" });
  expect(one).toEqual({ id: "run-1/tp-spawn/0", receiver: "CASE-2", made: true });
  const two = wb.handOff(s.id, made, { input: { ...sample, marking: "TLP:AMBER" }, loop: "investigation" });
  expect(two).toEqual({ id: "run-1/tp-spawn/0", receiver: "CASE-2", made: false });
  expect(wb.listCases().map((c) => c.id).sort()).toEqual(["CASE-1", "CASE-2"]);
  const r = wb.session("CASE-2");
  expect(r.state.meta?.marking).toBe("TLP:AMBER");
  expect(r.state.run.status).toBe("none");
  expect(r.entries().map((e) => e.type).slice(0, 3)).toEqual(["case.created", "case.loop_set", "handoff.received"]);
  expect(linksOf(s.state)).toEqual([{ id: "run-1/tp-spawn/0", edge: "spawn", direction: "out", case: "CASE-2", loop: "investigation", status: "made" }]);
  expect(linksOf(r.state)).toEqual([{ id: "run-1/tp-spawn/0", edge: "spawn", direction: "in", case: "CASE-1", loop: "investigation", status: "received" }]);
  expect(s.state.skipped).toEqual([]);
  expect(r.state.skipped).toEqual([]);
  expect(wb.findReceiver("run-1/tp-spawn/0", "CASE-1")).toBe("CASE-2");
  // a receiver marked below the floor is refused, and nothing is made
  const s2 = wb.createCase(sample, person, { loop: "intake-triage" });
  expect(() => wb.handOff(s2.id, spawn(s2.id), { input: sample, loop: "investigation" })).toThrow("marked at least TLP:AMBER");
  expect(wb.listCases()).toHaveLength(3);
});

test("a request's receiver has no run; a person without the seat and the requester are refused; a persona of the seat accepts, simulated, and the sender is settled", () => {
  const s = wb.createCase(sample, person, { loop: "intake-triage" });
  wb.handOff(s.id, hub(s.id), receiver);
  const r = wb.session("CASE-2");
  expect(r.state.run.status).toBe("none");
  expect(r.state.handoffs?.received).toMatchObject({ status: "requested", requested: true, requested_by: { person: "alex" } });
  const rr = r.state.handoffs!.received!;
  const check = { org: org(), rule: ruleOf(rr), at: now() };
  // alex holds the L1 seat only
  expect(() => checkAccept({ ...check, requested_by: rr.requested_by }, person, {})).toThrow("holds no seat this gate accepts");
  const c = checkAccept({ ...check, requested_by: rr.requested_by }, bot, {});
  // with no org bound the persona's decision is refused, writing nothing
  const before = wb.session("CASE-2").head();
  expect(() => wb.decideHandoff("CASE-2", bot, decidedPayload(rr.id, c, {}, "alex"), true)).toThrow("must bind its org first");
  expect(wb.session("CASE-2").head()).toEqual(before);
  bindOrg("CASE-2");
  expect(wb.decideHandoff("CASE-2", bot, decidedPayload(rr.id, c, {}, "alex"), true)).toEqual({ id: rr.id, settled: true });
  expect(wb.session("CASE-2").state.handoffs?.received).toMatchObject({ status: "accepted", decided: { seat: "ic", simulated: true, played_by: "alex", signer: { persona: "persona-ic" } } });
  expect(wb.session("CASE-1").state.handoffs?.made[rr.id]?.status).toBe("accepted");
  expect(wb.session("CASE-1").state.skipped).toEqual([]);
  expect(wb.reconcileHandoffs()).toBe(0);
  // a second decision is skipped by the fold, not applied
  wb.decideHandoff("CASE-2", bot, decidedPayload(rr.id, c, {}), false);
  expect(wb.session("CASE-2").state.skipped.map((x) => x.reason)).toEqual(["a request is decided once"]);
  wb.session("CASE-2").commit(() => []);
});

test("the requester is refused by not-requester; a decline leaves the receiver without a run, with the note; an unsettled decision is mirrored by reconcile", () => {
  const s = wb.createCase(sample, person, { loop: "intake-triage" });
  wb.handOff(s.id, hub(s.id), receiver);
  const rr = wb.session("CASE-2").state.handoffs!.received!;
  const rule2 = ruleOf(rr);
  expect(() => checkAccept({ org: org(), rule: rule2, requested_by: { person: "sam" }, at: now() }, sam, {})).toThrow("separation of duties");
  const c = checkAccept({ org: org(), rule: rule2, requested_by: rr.requested_by, at: now() }, sam, { note: "not ours" });
  // the sender is closed while the receiver decides, so it is not settled; the next reconcile does it
  wb.session("CASE-1").close();
  wb.close();
  wb = open(true);
  const settledNow = wb.decideHandoff("CASE-2", sam, decidedPayload(rr.id, c, { note: "not ours" }), false);
  expect(settledNow.settled).toBe(true);
  const r = wb.session("CASE-2").state;
  expect(r.handoffs?.received).toMatchObject({ status: "declined", decided: { note: "not ours", simulated: false } });
  expect(r.run.status).toBe("none");
  expect(wb.session("CASE-1").state.handoffs?.made[rr.id]?.status).toBe("declined");
});

test("a persona's decision is refused in a workbench that is not synthetic; with no org the requester is refused and another person accepts, recorded", () => {
  const s = wb.createCase(sample, person, { loop: "intake-triage" });
  wb.handOff(s.id, hub(s.id), receiver);
  const rr = wb.session("CASE-2").state.handoffs!.received!;
  wb.close();
  wb = open(false);
  expect(() => wb.decideHandoff("CASE-2", bot, { id: rr.id, seat: "ic", simulated: true }, true)).toThrow(CaseRefused);
  const rule2 = ruleOf(rr);
  expect(() => checkAccept({ org: null, rule: rule2, requested_by: rr.requested_by, at: now() }, person, {})).toThrow("not-requester");
  const c = checkAccept({ org: null, rule: rule2, requested_by: rr.requested_by, at: now() }, sam, {});
  wb.decideHandoff("CASE-2", sam, decidedPayload(rr.id, c, {}), true);
  expect(wb.session("CASE-2").state.handoffs?.received).toMatchObject({ status: "accepted", decided: { seat: "incident-commander", signer: { person: "sam" } } });
});

test("a case with a request awaiting its seat is not unloaded", async () => {
  const s = wb.createCase(sample, person, { loop: "intake-triage" });
  wb.handOff(s.id, hub(s.id), receiver);
  await expect(wb.unloadCase("CASE-2", { actor: person })).rejects.toThrow("awaiting acceptance by incident-commander");
});

test("an escalate is decided in the sender's own ledger and a notify makes only a made, neither with a receiver", () => {
  const s = wb.createCase(sample, person, { loop: "intake-triage" });
  const up = makeHandoff({ ...base(s.id), decl: { id: "up", edge: "escalate" }, rule: rule(), to: { queue: "hub", seat: "incident-commander" } });
  expect(wb.handOff(s.id, up, null)).toEqual({ id: "run-1/up/0", receiver: null, made: true });
  const tell = makeHandoff({ ...base(s.id), decl: { id: "tell", edge: "notify" }, rule: null, to: { seat: "soc-analyst" } });
  expect(wb.handOff(s.id, tell, null)).toMatchObject({ receiver: null });
  expect(() => wb.handOff(s.id, makeHandoff({ ...base(s.id, 1), decl: { id: "again", edge: "notify" }, rule: null }), receiver)).toThrow("makes no case");
  const c = checkAccept({ org: org(), rule: rule(), requested_by: { person: "alex" }, at: now() }, sam, {});
  wb.decideHandoff(s.id, sam, decidedPayload("run-1/up/0", c, {}), true);
  expect(wb.session(s.id).state.handoffs?.made["run-1/up/0"]?.status).toBe("accepted");
  expect(wb.session(s.id).state.skipped).toEqual([]);
  expect(wb.listCases()).toHaveLength(1);
});

test("verify reads both sides; a tampered delivered blob, a broken origin and a removed made are each named; a receiver that is not loaded is not a failure", () => {
  const s = wb.createCase(sample, person, { loop: "intake-triage" });
  wb.handOff(s.id, hub(s.id), receiver);
  const rr = wb.session("CASE-2").state.handoffs!.received!;
  const rule2 = ruleOf(rr);
  const c = checkAccept({ org: org(), rule: rule2, requested_by: rr.requested_by, at: now() }, sam, {});
  wb.decideHandoff("CASE-2", sam, decidedPayload(rr.id, c, {}), true);
  wb.close();
  const statuses = (id: string): string[] => verifyHandoffs(caseDir(id), casesDir()).links.map((l) => `${l.direction}:${l.status}`);
  expect(verifyHandoffs(caseDir("CASE-1"), casesDir())).toMatchObject({ ok: true, links: [{ direction: "out", status: "matches" }] });
  expect(statuses("CASE-2")).toEqual(["in:matches", "in:matches"]);
  expect(verifyHandoffs(caseDir("CASE-1"), join(dir, "elsewhere"))).toMatchObject({ ok: true, links: [{ status: "not_loaded" }] });
  const db2 = new Database(join(caseDir("CASE-2"), "ledger.sqlite"));
  db2.exec("UPDATE entries SET hash = 'x' WHERE seq = 1");
  db2.close();
  expect(statuses("CASE-1")).toEqual(["out:not_its_receiver"]);
  const db1 = new Database(join(caseDir("CASE-1"), "ledger.sqlite"));
  db1.exec("DELETE FROM entries WHERE type = 'handoff.made'");
  db1.close();
  expect(statuses("CASE-2")[0]).toBe("in:not_its_sender");
});

test("verify names a delivered blob that is not the product signed", () => {
  const s = wb.createCase(sample, person, { loop: "intake-triage" });
  wb.handOff(s.id, spawn(s.id), { input: { ...sample, marking: "TLP:AMBER" }, loop: "investigation" });
  const delivered = wb.session("CASE-2").state.handoffs!.received!.delivered.blob;
  wb.close();
  rmSync(join(caseDir("CASE-2"), "blobs", delivered));
  expect(verifyHandoffs(caseDir("CASE-2"), casesDir())).toMatchObject({ ok: false, links: [{ direction: "in", status: "product_differs" }] });
});

// the forgeries: each is a decision written straight through decideHandoff (which trusts its caller), so the chain hashes are the writer's own and only the semantic check can catch it
const statusesOf = (id: string): string[] => verifyHandoffs(caseDir(id), casesDir()).links.map((l) => `${l.direction}:${l.status}`);

test("a decision by the requester is flagged in the receiver and the sender, with no org bound", () => {
  const s = wb.createCase(sample, person, { loop: "intake-triage" });
  wb.handOff(s.id, hub(s.id), receiver);
  const rr = wb.session("CASE-2").state.handoffs!.received!;
  wb.decideHandoff("CASE-2", person, { id: rr.id, seat: "incident-commander" }, true);
  wb.close();
  expect(statusesOf("CASE-2")).toContain("in:accepted_by_requester");
  expect(statusesOf("CASE-1")).toEqual(["out:accepted_by_requester"]);
  expect(verifyHandoffs(caseDir("CASE-2"), casesDir()).ok).toBe(false);
});

test("a decline by the requester is flagged too; another person with no org bound is valid", () => {
  const s = wb.createCase(sample, person, { loop: "intake-triage" });
  wb.handOff(s.id, hub(s.id), receiver);
  const rr = wb.session("CASE-2").state.handoffs!.received!;
  wb.decideHandoff("CASE-2", person, { id: rr.id, seat: "incident-commander" }, false);
  wb.close();
  expect(statusesOf("CASE-2")).toContain("in:accepted_by_requester");
  wb = open(true);
  const s2 = wb.createCase(sample, person, { loop: "intake-triage" });
  wb.handOff(s2.id, { ...hub(s2.id), ...makeHandoff({ ...base(s2.id, 1), decl: { id: "tp-hub", edge: "request", loop: "incident-response" }, rule: rule() }) }, receiver);
  const id = wb.session("CASE-4").state.handoffs!.received!.id;
  wb.decideHandoff("CASE-4", sam, { id, seat: "incident-commander" }, true);
  wb.close();
  expect(statusesOf("CASE-4")).toEqual(["in:matches", "in:matches"]);
});

test("a persona's decision with no org bound is flagged, in the receiver and the sender", () => {
  const s = wb.createCase(sample, person, { loop: "intake-triage" });
  wb.handOff(s.id, hub(s.id), receiver);
  const rr = wb.session("CASE-2").state.handoffs!.received!;
  // the live path refuses it; a ledger forged past the host is still flagged
  expect(() => wb.decideHandoff("CASE-2", bot, { id: rr.id, seat: "ic", simulated: true, played_by: "sam" }, true)).toThrow("must bind its org first");
  wb.session("CASE-2").commit(() => [{ type: "handoff.accepted", actor: bot, payload: { id: rr.id, seat: "ic", simulated: true, played_by: "sam" } }]);
  wb.close();
  expect(statusesOf("CASE-2")).toContain("in:simulated_outside_synthetic");
  expect(statusesOf("CASE-1")).toEqual(["out:simulated_outside_synthetic"]);
});

test("the live accept refuses the requester with no org bound, and accepts another person there", () => {
  const rule2 = ruleOf({ rule: { seats: ["incident-commander"], sod: ["not-requester"] } });
  expect(() => checkAccept({ org: null, rule: rule2, requested_by: { person: "alex" }, at: now() }, person, {})).toThrow("not-requester");
  expect(checkAccept({ org: null, rule: rule2, requested_by: { person: "alex" }, at: now() }, sam, {})).toMatchObject({ seat: "incident-commander", simulated: false });
});

test("a sender whose receiver is not in casesDir says so plainly, and does not pass by silence", () => {
  const s = wb.createCase(sample, person, { loop: "intake-triage" });
  wb.handOff(s.id, hub(s.id), receiver);
  const rr = wb.session("CASE-2").state.handoffs!.received!;
  wb.decideHandoff("CASE-2", sam, { id: rr.id, seat: "incident-commander" }, true);
  wb.close();
  const r = verifyHandoffs(caseDir("CASE-1"), join(dir, "elsewhere"));
  expect(r.links).toMatchObject([{ status: "not_loaded" }]);
  expect(handoffLines(r)[0]).toContain("receiver not available");
});
