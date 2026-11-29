// Slice 17, Task 8: verify recomputes every seat sign-off from the case's own ledger and the bound org's blob, at each entry's time, and says
// BROKEN on any difference: the seat, separation of duties (and what the policy waived), quorum, the commit that passes the gate, the decision,
// the simulated mark, and a persona anywhere it may not be. Each BROKEN reason is shown on a hand-edited, re-chained copy of a signed case.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Json } from "../../src/core/canonical";
import { canonical } from "../../src/core/canonical";
import { BlobStore } from "../../src/core/blobs";
import { sha256Hex } from "../../src/core/hash";
import { orgOf } from "../../src/core/org";
import { latestDraft } from "../../src/core/state";
import type { Entry } from "../../src/core/types";
import { seatLines, verifyGates, verifyLedger, verifySeats } from "../../src/core/verify";
import { AO_GATE, AUTHORIZE, BOARD, DESIGN, EXPIRY, human, loaded, ORG, readEntries, rewrite, signing, SOLO, tempDir } from "../helpers/signed-case";

let tmp: string;
/** The signed cases, built once: a person's decision, a persona's, one by policy, a quorum-2 board, and two runs under two orgs. */
const made: Record<"person" | "persona" | "policy" | "board" | "two" | "plain" | "revisit", string> = { person: "", persona: "", policy: "", board: "", two: "", plain: "", revisit: "" };

beforeAll(async () => {
  tmp = tempDir("verify-seats-");
  {
    const g = signing();
    const r = g.rig({ plan: { signers: { seats: ["soc-analyst"], quorum: 1, sod: [] } }, publish: AO_GATE }, { org: loaded(ORG), synthetic: true, product: (n) => g.record(n, AUTHORIZE) });
    await g.toPublishGate(r);
    r.engine.approve({ actor: human, option: "authorize", expiry: EXPIRY });
    made.person = g.finish(tmp, "person");
  }
  {
    const g = signing();
    const r = g.rig({ publish: AO_GATE }, { org: loaded(ORG), synthetic: true, product: (n) => g.record(n, AUTHORIZE) });
    await g.toPublishGate(r);
    r.engine.simulateSign({ actor: human, persona: "persona-ao", option: "deny" });
    made.persona = g.finish(tmp, "persona");
  }
  {
    const g = signing();
    const r = g.rig({ publish: { signers: { seats: ["authorizing-official"], quorum: 1, sod: ["not-author", "not-requester"] }, decision: AUTHORIZE } }, { org: loaded(SOLO, false), product: (n) => g.record(n, AUTHORIZE) });
    await g.toPublishGate(r);
    r.engine.approve({ actor: human, option: "deny" });
    made.policy = g.finish(tmp, "policy");
  }
  {
    const g = signing();
    const r = g.rig({ publish: BOARD }, { org: loaded(ORG), synthetic: true, product: (n) => g.record(n, DESIGN) });
    await g.toPublishGate(r);
    r.engine.simulateSign({ actor: human, persona: "persona-architect", option: "approve" });
    r.engine.simulateSign({ actor: human, persona: "persona-ea", option: "reject" });
    r.engine.simulateSign({ actor: human, persona: "persona-ea", option: "approve" });
    made.board = g.finish(tmp, "board");
  }
  {
    // run 1 under ORG, signed as soc-l2 (a seat ORG has); run 2 under SOLO, which has no soc-l2. Each run's sign-off is judged by its own org.
    const g = signing();
    const plan = { plan: { signers: { seats: ["soc-analyst"], quorum: 1, sod: [] } } };
    const r1 = g.rig(plan, { org: loaded(ORG), synthetic: true });
    await g.toPlanGate(r1);
    r1.engine.acceptPlan({ actor: human, steps: ["s1"], seat: "soc-l2" });
    r1.engine.stop(human, "again under the other org");
    const r2 = g.rig(plan, { org: loaded(SOLO, false) });
    await g.toPlanGate(r2);
    r2.engine.acceptPlan({ actor: human, steps: ["s1"], seat: "soc" });
    made.two = g.finish(tmp, "two");
  }
  {
    const g = signing();
    const r = g.rig({});
    await g.toPublishGate(r);
    r.engine.approve({ actor: human });
    made.plain = g.finish(tmp, "plain");
  }
  {
    // final review 2: quorum 2 under the small-org default; the draft edited A -> B (reviewed again), then B -> A (A was reviewed: the run
    // stays at the gate), then two persons sign A
    const g = signing();
    const r = g.rig({ publish: { signers: { seats: ["soc-analyst"], quorum: 2, sod: [] } } });
    await g.toPublishGate(r);
    const a = latestDraft(g.s.state)!;
    r.engine.revise({ product: { ...a.product, summary: "edited" }, reason: "clearer", actor: human });
    await r.engine.advance();
    r.engine.revise({ product: a.product, reason: "back as it was", actor: human });
    r.engine.approve({ actor: human });
    r.engine.approve({ actor: { kind: "human", id: "second" } });
    made.revisit = g.finish(tmp, "revisit");
  }
}, 120_000);
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
/** A copy of a made case, to edit. */
const copy = (from: string): string => {
  const to = join(tmp, `edit-${++n}`);
  cpSync(from, to, { recursive: true });
  return to;
};
const at = (es: Entry[], type: string, nth = 0): Entry => es.filter((e) => e.type === type)[nth]!;
const broken = (dir: string): { seq: number; reason: string } => {
  const r = verifySeats(dir);
  expect(r.ok).toBe(false);
  expect(r.problem).not.toBeNull();
  return r.problem!;
};

// ---------- ok ----------

test("a person's decision and a signed plan gate: seats ok, counted as real; the chain and the gates line agree", () => {
  const r = verifySeats(made.person);
  expect(r).toMatchObject({ ok: true, checked: true, gates: 2, real: 2, simulated: 0, by_policy: 0, problem: null });
  expect(seatLines(r)).toEqual(["seats: ok, 2 gates signed by seat (2 real, 0 simulated and not counted, 0 by policy)"]);
  expect(verifyLedger(join(made.person, "ledger.sqlite"), join(made.person, "blobs")).ok).toBe(true);
  expect(verifyGates(made.person).ok).toBe(true);
});

test("a persona's sign-off is reported apart, simulated and not counted; its gate.passed is not code passing a gate", () => {
  const r = verifySeats(made.persona);
  expect(seatLines(r)).toEqual(["seats: ok, 1 gate signed by seat (0 real, 1 simulated and not counted, 0 by policy)"]);
  const gates = verifyGates(made.persona);
  expect(gates.problems).toEqual([]);
  expect(gates.ok).toBe(true);
});

test("Review Focus 3: a by-policy sign-off verifies and is counted under by policy", () => {
  expect(seatLines(verifySeats(made.policy))).toEqual(["seats: ok, 1 gate signed by seat (1 real, 0 simulated and not counted, 1 by policy)"]);
});

test("a quorum-2 board whose members first disagreed: every sign-off counted, the decision recomputed", () => {
  expect(seatLines(verifySeats(made.board))).toEqual(["seats: ok, 1 gate signed by seat (0 real, 3 simulated and not counted, 0 by policy)"]);
});

test("each run's sign-offs are judged against the org bound in that run's start commit, never the latest", () => {
  const es = readEntries(made.two);
  expect(es.filter((e) => e.type === "org.bound").map((e) => (e.payload as { org: string }).org)).toEqual(["acme-test", "solo"]);
  expect(seatLines(verifySeats(made.two))).toEqual(["seats: ok, 2 gates signed by seat (2 real, 0 simulated and not counted, 0 by policy)"]);
  // swap the run 1 sign-off's seat for SOLO's: it is not a seat of the org run 1 bound
  const dir = copy(made.two);
  rewrite(dir, (xs) => { (at(xs, "gate.signed", 0).payload as { seat: string }).seat = "soc"; return xs; });
  expect(broken(dir).reason).toContain("org acme-test has no seat soc");
});

test("a case with no rule and no sign-off prints nothing", () => {
  const r = verifySeats(made.plain);
  expect(r).toMatchObject({ ok: true, checked: false });
  expect(seatLines(r)).toEqual([]);
});

// ---------- BROKEN, each on a hand-edited copy ----------

test("a seat the signer does not hold, or one the rule does not accept", () => {
  const dir = copy(made.person);
  rewrite(dir, (xs) => { (at(xs, "gate.signed", 1).payload as { seat: string }).seat = "soc-l2"; return xs; });
  expect(verifyLedger(join(dir, "ledger.sqlite"), join(dir, "blobs")).ok).toBe(true);
  const p = broken(dir);
  expect(p.seq).toBe(at(readEntries(dir), "gate.signed", 1).seq);
  expect(p.reason).toContain("seat soc-l2 acts as soc-analyst; this gate needs authorizing-official");
  expect(seatLines(verifySeats(dir))).toEqual([`seats: BROKEN at seq ${p.seq}: ${p.reason}`]);
});

test("a sign-off at a time its signer did not hold the seat (the window, from the org's blob)", () => {
  const dir = copy(made.person);
  rewrite(dir, (xs) => {
    const ts = at(xs, "gate.signed", 1).ts;
    for (const x of xs) if (x.ts === ts) x.ts = "2026-12-20T00:00:00.000Z";
    return xs;
  });
  // ORG's analyst holds ao with no end: still fine. Under an org whose hold ended, it is not.
  expect(verifySeats(dir)).toMatchObject({ ok: true });
  const ended = loaded({ ...ORG, persons: [{ id: "analyst", holds: [{ seat: "soc-l2" }, { seat: "ao", to: "2026-12-01T00:00:00.000Z" }] }] });
  rebind(dir, ended.bytes, ended.hash);
  expect(broken(dir).reason).toMatch(/analyst does not hold seat ao at 2026-12-20T00:00:00.000Z/);
});

/** Puts `bytes` in the case's blobs and points the (first) org.bound at them. */
function rebind(dir: string, bytes: string, hash: string, edit: (p: Record<string, unknown>) => void = () => {}): void {
  const blob = new BlobStore(join(dir, "blobs")).put(bytes);
  rewrite(dir, (xs) => { const p = at(xs, "org.bound").payload as Record<string, unknown>; p.blob = blob; p.hash = hash; edit(p); return xs; });
}

test("an org blob whose sha256 is not the org.bound's hash, and an org.bound that does not say what its blob says", () => {
  const dir = copy(made.person);
  rewrite(dir, (xs) => { (at(xs, "org.bound").payload as { hash: string }).hash = "f".repeat(64); return xs; });
  expect(broken(dir).reason).toContain("the org blob's sha256 is not the hash org.bound records");
  const other = copy(made.person);
  rewrite(other, (xs) => { (at(xs, "org.bound").payload as { version: number }).version = 9; return xs; });
  expect(broken(other).reason).toContain("org.bound does not name the org its blob holds");
});

test("separation of duties that fails, and a by_policy that is not exactly what the policy waived", () => {
  const dropped = copy(made.policy);
  rewrite(dropped, (xs) => {
    delete (at(xs, "gate.signed").payload as { by_policy?: unknown }).by_policy;
    for (const s of (at(xs, "decision.recorded").payload as { signed_by: { by_policy?: unknown }[] }).signed_by) delete s.by_policy;
    return xs;
  });
  expect(broken(dropped).reason).toContain("by_policy is [] and the policy waives not-author, not-requester");
  const partial = copy(made.policy);
  rewrite(partial, (xs) => { (at(xs, "gate.signed").payload as { by_policy: string[] }).by_policy = ["not-author"]; return xs; });
  expect(broken(partial).reason).toContain("by_policy is [not-author] and the policy waives not-author, not-requester");
  // with the policy off in the bound org, the same sign-off fails its clauses
  const off = copy(made.policy);
  const org = loaded({ ...SOLO, policy: { single_signer_sod: false } }, false);
  rebind(off, org.bytes, org.hash);
  expect(broken(off).reason).toMatch(/^separation of duties: not-author: analyst; not-requester: analyst/);
});

test("Review Focus 5: a persona's sign-off whose simulated mark is gone, or whose bound org is not synthetic", () => {
  const unmarked = copy(made.persona);
  rewrite(unmarked, (xs) => { delete (at(xs, "gate.signed").payload as { simulated?: true }).simulated; return xs; });
  expect(broken(unmarked).reason).toContain("a persona's sign-off is simulated: true");
  const real = copy(made.persona);
  const notSynthetic = canonical({ ...orgOf(ORG), synthetic: false } as unknown as Json);
  rebind(real, notSynthetic, sha256Hex(notSynthetic), (p) => { delete p.synthetic; });
  // a real org lists no personas: the blob is not an org the loader would bind (final review 4), before any persona is judged under it
  expect(broken(real).reason).toContain("the org blob org.bound names does not load: a real org lists no personas");
  const marked = copy(made.person);
  rewrite(marked, (xs) => { Object.assign(at(xs, "gate.signed", 1).payload as object, { simulated: true, played_by: "analyst" }); return xs; });
  expect(broken(marked).reason).toContain("a person's sign-off is never simulated");
});

test("a persona the bound org does not list, a persona with no org bound, and a persona on any other entry", () => {
  const stranger = copy(made.persona);
  rewrite(stranger, (xs) => { for (const x of xs) if (x.actor.kind === "persona") x.actor = { kind: "persona", id: "persona-nobody", seat: "ao" }; return xs; });
  expect(broken(stranger).reason).toContain("org acme-test lists no persona persona-nobody");
  const unbound = copy(made.persona);
  rewrite(unbound, (xs) => xs.filter((x) => x.type !== "org.bound"));
  expect(broken(unbound).reason).toContain("a persona signs only under a synthetic org; small-org is not one");
  const elsewhere = copy(made.persona);
  rewrite(elsewhere, (xs) => { at(xs, "plan.accepted").actor = { kind: "persona", id: "persona-ao", seat: "ao" }; return xs; });
  const p = broken(elsewhere);
  expect(p.seq).toBe(at(readEntries(elsewhere), "plan.accepted").seq);
  expect(p.reason).toContain("a persona wrote plan.accepted; a persona writes only a sign-off, the gate it passes, its decision and its publication");
});

test("a sign-off at a gate whose gate.waiting names no rule", () => {
  const dir = copy(made.person);
  rewrite(dir, (xs) => { delete (at(xs, "gate.waiting", 1).payload as { signers?: unknown }).signers; return xs; });
  expect(broken(dir).reason).toContain("a sign-off at a gate whose gate.waiting names no seats");
});

test("a gate with a rule passed without the sign-off that completes its quorum, or outside that sign-off's commit", () => {
  const unsigned = copy(made.person);
  rewrite(unsigned, (xs) => { const e = at(xs, "gate.signed", 1); return xs.filter((x) => x !== e); });
  expect(broken(unsigned).reason).toContain("the publish gate was passed before its quorum was complete (0 of 1)");
  const later = copy(made.person);
  rewrite(later, (xs) => {
    const passed = at(xs, "gate.passed", 1);
    let after = false;
    for (const x of xs) { if (x === passed) after = true; if (after) x.ts = "2026-12-01T00:00:00.000Z"; }
    return xs;
  });
  expect(broken(later).reason).toContain("the publish gate was passed outside the commit of the sign-off that completed its quorum");
  const short = copy(made.board);
  rewrite(short, (xs) => { const e = at(xs, "gate.signed", 0); return xs.filter((x) => x !== e); });
  expect(broken(short).reason).toContain("the publish gate was passed before its quorum was complete");
  const byOther = copy(made.person);
  rewrite(byOther, (xs) => { at(xs, "gate.passed", 1).actor = { kind: "human", id: "someone" }; return xs; });
  expect(broken(byOther).reason).toContain("the gate.passed is not by the signer who completed the quorum");
});

test("a decision.recorded that is not the decision the sign-offs make, or none at a decision gate", () => {
  const changed = copy(made.person);
  rewrite(changed, (xs) => { (at(xs, "decision.recorded").payload as { option: string }).option = "deny"; return xs; });
  expect(broken(changed).reason).toContain("decision.recorded is not the decision its sign-offs make");
  const gone = copy(made.person);
  rewrite(gone, (xs) => xs.filter((x) => x.type !== "decision.recorded"));
  expect(broken(gone).reason).toContain("a decision gate was passed and no decision.recorded is in its commit");
});

test("a publication marked simulated when no counted sign-off was, or not marked when one was", () => {
  const unmarked = copy(made.persona);
  rewrite(unmarked, (xs) => { delete (at(xs, "product.published").payload as { simulated?: true }).simulated; return xs; });
  expect(broken(unmarked).reason).toContain("product.published is simulated exactly when a counted sign-off was");
  const marked = copy(made.person);
  rewrite(marked, (xs) => { (at(xs, "product.published").payload as { simulated?: true }).simulated = true; return xs; });
  expect(broken(marked).reason).toContain("product.published is simulated exactly when a counted sign-off was");
});

test("a malformed sign-off, and a sign-off by code", () => {
  const malformed = copy(made.person);
  rewrite(malformed, (xs) => { (at(xs, "gate.signed", 1).payload as { seat: unknown }).seat = 7; return xs; });
  expect(broken(malformed).reason).toContain("malformed gate.signed");
  const code = copy(made.person);
  rewrite(code, (xs) => { at(xs, "gate.signed", 1).actor = { kind: "system", id: "engine" }; return xs; });
  expect(broken(code).reason).toContain("a sign-off is a person's or a persona's, not system engine's");
});

// ---------- final review ----------

test("final review 2: an edit back to a reviewed draft keeps the wait: the live case verifies, and its gate passed with its sign-offs gone does not", () => {
  expect(seatLines(verifySeats(made.revisit))).toEqual(["seats: ok, 1 gate signed by seat (2 real, 0 simulated and not counted, 0 by policy)"]);
  const forged = copy(made.revisit);
  rewrite(forged, (xs) => {
    const first = at(xs, "gate.signed", 0).seq;
    return xs.filter((x) => x.type !== "gate.signed").map((x) => (x.cause !== null && x.cause >= first ? { ...x, cause: null } : x));
  });
  expect(broken(forged).reason).toContain("the publish gate was passed before its quorum was complete (0 of 2)");
});

test("final review 4: an org blob that is not an org the loader would load (the single-signer policy with two persons) is refused", () => {
  const dir = copy(made.policy);
  const solo = orgOf(SOLO);
  expect(solo.policy.single_signer_sod).toBe(true);
  const bytes = canonical({ ...solo, persons: [...solo.persons, { id: "other", holds: [{ seat: "soc", from: null, to: null }] }] } as unknown as Json);
  rebind(dir, bytes, sha256Hex(bytes));
  const p = broken(dir);
  expect(p.seq).toBe(at(readEntries(dir), "org.bound").seq);
  expect(p.reason).toContain("single_signer_sod is allowed only in an org of one person and no persona");
});

test("final review 6: a request for another plan passes a plan gate with a rule only in its own commit, and no plan is accepted before a new one is proposed", () => {
  const forge = (cause: boolean): string => {
    const dir = copy(made.person);
    rewrite(dir, (xs) => {
      const i = xs.indexOf(at(xs, "gate.signed", 0));
      const signed = xs[i]!;
      const plan = (at(xs, "plan.accepted").payload as { plan: string }).plan;
      const commit = xs.filter((x) => x.ts === signed.ts && x.seq >= signed.seq);
      const passed = commit.find((x) => x.type === "gate.passed")!;
      const rest = commit.filter((x) => x !== signed && x !== passed).map((x) => ({ ...x, cause: null }));
      const replan = { ...signed, type: "plan.replan_requested", payload: { plan, note: "another" } } as unknown as Entry;
      return [...xs.slice(0, i), replan, { ...passed, cause: cause ? signed.seq : null }, ...rest, ...xs.slice(i + commit.length)];
    });
    return dir;
  };
  // the forger's [replan_requested, gate.passed, plan.accepted] at one instant, even with the cause set
  expect(broken(forge(true)).reason).toContain("a plan was accepted after a request for another plan, before a new plan was proposed");
  // with no cause, the gate.passed is not of the request's commit
  expect(broken(forge(false)).reason).toContain("the plan gate was passed before its quorum was complete (0 of 1)");
});
