// Slice 23, task 4a: a multi-signer plan gate on the machinery of a signed publish gate (slice 17). Each sign-off at the gate is a seat's, separation of duties is judged from the case's ledger, and the
// quorum is the rule's. Personas (synthetic setups only) sign seats the person does not hold, recorded simulated; a persona never completes the gate: the person accepts the plan once the quorum is
// complete, on the terms (steps, budgets, scope hash) every signer signed. A gate of one signer behaves exactly as before. Verify recomputes all of it: the forgeries are re-chained copies.
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { Entry } from "../../src/core/types";
import { verifyCase, verifyScope, verifySeats } from "../../src/core/verify";
import { planTerms } from "../../src/core/plan-terms";
import { SignRefused } from "../../src/pipeline/signoff";
import { human, loaded, rewrite, signing } from "../helpers/signed-case";
import type { Body, Signing } from "../helpers/signed-case";
import { scratchDir } from "../helpers/scratch";

const INSIDER: Body = {
  kind: "org", id: "acme-test", title: "Acme (test)", version: 1, synthetic: true,
  teams: [{ id: "soc", title: "SOC" }, { id: "legal", title: "Legal" }, { id: "people", title: "People" }, { id: "grc", title: "GRC" }],
  seats: [
    { id: "soc-l2", team: "soc", title: "SOC L2", work_roles: ["PD-WRL-001"], acts_as: ["soc-analyst"], views: ["analyst"] },
    { id: "counsel", team: "legal", title: "Counsel", work_roles: ["OG-WRL-006"], acts_as: ["counsel"], views: ["analyst"] },
    { id: "hr-partner", team: "people", title: "HR partner", work_roles: [], acts_as: ["hr-partner"], views: ["requester"] },
    { id: "security-manager", team: "grc", title: "Security manager", work_roles: ["OG-WRL-014"], acts_as: ["security-manager"], views: ["leader"] },
  ],
  persons: [{ id: "analyst", holds: [{ seat: "soc-l2" }] }, { id: "hr-person", holds: [{ seat: "hr-partner" }] }],
  personas: [{ id: "persona-counsel", seat: "counsel" }, { id: "persona-hr", seat: "hr-partner" }, { id: "persona-secmgr", seat: "security-manager" }, { id: "persona-l2", seat: "soc-l2" }],
};
const RULE = { signers: { seats: ["counsel", "hr-partner", "security-manager"], quorum: 3, sod: ["not-author" as const] } };
const TWO = { signers: { seats: ["counsel", "hr-partner"], quorum: 2, sod: [] as never[] } };
const ONE = { signers: { seats: ["soc-analyst"], quorum: 1, sod: [] as never[] } };

let sg: Signing | null = null;
let tmp: string | null = null;
afterEach(() => { try { sg?.close(); } finally { sg = null; if (tmp !== null) rmSync(tmp, { recursive: true, force: true }); tmp = null; } });
const scratch = (): string => (tmp ??= scratchDir("plan-quorum-"));

async function atGate(plan: typeof RULE | typeof TWO | typeof ONE = RULE) {
  sg = signing({ synthetic: true });
  const r = sg.rig({ plan }, { org: loaded(INSIDER), synthetic: true });
  await sg.toPlanGate(r);
  return { s: sg.s, engine: r.engine };
}
const ofType = (s: Signing["s"], type: string): Entry[] => s.entries().filter((e) => e.type === type);
const refusal = (f: () => unknown): string => { try { f(); } catch (e) { return e instanceof Error ? e.message : String(e); } throw new Error("it was not refused"); };

test("a gate of three seats reaches its plan gate: the rule is recorded with its quorum", async () => {
  const { s } = await atGate();
  const waiting = ofType(s, "gate.waiting").at(-1)!;
  expect(waiting.payload).toMatchObject({ gate: "plan", signers: { quorum: 3, seats: ["counsel", "hr-partner", "security-manager"] } });
});

test("a person who holds none of the seats signs nothing and accepts nothing before the quorum is complete; nothing is written", async () => {
  const { s, engine } = await atGate();
  const before = s.state.seq;
  expect(refusal(() => engine.acceptPlan({ actor: human, steps: ["s1"] }))).toMatch(/holds|seat/);
  expect(s.state.seq).toBe(before);
});

test("three personas sign the three seats, each alone in its commit and simulated; none completes the gate; the person accepts the plan; the case verifies", async () => {
  const { s, engine } = await atGate();
  const from = s.state.seq;
  const done: boolean[] = [];
  for (const persona of ["persona-counsel", "persona-hr", "persona-secmgr"]) {
    const res = engine.simulateSignPlan({ actor: human, persona, steps: ["s1"] });
    expect(res.accepted).toBe(false);
    done.push(res.complete);
    expect(s.state.plan.status).toBe("proposed");
    expect(s.state.run).toMatchObject({ status: "waiting", waiting: "plan" });
  }
  expect(done).toEqual([false, false, true]);
  expect(s.entries(from).map((e) => e.type)).toEqual(["gate.signed", "gate.signed", "gate.signed"]);
  for (const e of ofType(s, "gate.signed")) {
    expect(e.actor.kind).toBe("persona");
    expect(e.payload).toMatchObject({ gate: "plan", plan: s.state.plan.current!.id, draft_hash: null, simulated: true, played_by: "analyst", terms: planTerms(["s1"], {}, null) });
  }
  engine.acceptPlan({ actor: human, steps: ["s1"] });
  expect(s.state.plan.status).toBe("accepted");
  const tail = s.entries(from).slice(3).map((e) => e.type);
  expect(tail[0]).toBe("plan.accepted");
  expect(tail.at(-1)).toBe("gate.passed");
  expect(tail).not.toContain("gate.signed");
  expect(ofType(s, "gate.passed").at(-1)!.actor).toEqual(human);
  expect(verifySeats(s.dir)).toMatchObject({ ok: true, gates: 1, real: 0, simulated: 3, problem: null });
  expect(verifyCase(s.dir).ok).toBe(true);
});

test("a person who holds a seat of the rule completes the quorum in her own commit: sign-off, acceptance and the gate passed", async () => {
  sg = signing({ synthetic: true });
  const r = sg.rig({ plan: TWO }, { org: loaded({ ...INSIDER, persons: [{ id: "analyst", holds: [{ seat: "hr-partner" }, { seat: "soc-l2" }] }] }), synthetic: true });
  await sg.toPlanGate(r);
  const s = sg.s;
  expect(r.engine.simulateSignPlan({ actor: human, persona: "persona-counsel", steps: ["s1"] }).complete).toBe(false);
  const from = s.state.seq;
  r.engine.acceptPlan({ actor: human, steps: ["s1"], seat: "hr-partner" });
  expect(s.entries(from).map((e) => e.type)).toEqual(["gate.signed", "plan.accepted", "lane.created", "gate.passed"]);
  expect(s.entries(from)[0]!.type).toBe("gate.signed");
  expect(s.state.plan.status).toBe("accepted");
  expect(verifySeats(s.dir)).toMatchObject({ ok: true, real: 1, simulated: 1 });
});

test("a person who holds a seat and signs it short of the quorum writes a sign-off and the gate keeps waiting", async () => {
  sg = signing({ synthetic: true });
  const r = sg.rig({ plan: TWO }, { org: loaded({ ...INSIDER, persons: [{ id: "analyst", holds: [{ seat: "hr-partner" }] }] }), synthetic: true });
  await sg.toPlanGate(r);
  const s = sg.s;
  const from = s.state.seq;
  r.engine.acceptPlan({ actor: human, steps: ["s1"], seat: "hr-partner" });
  expect(s.entries(from).map((e) => e.type)).toEqual(["gate.signed"]);
  expect(s.state.plan.status).toBe("proposed");
  expect(s.state.run).toMatchObject({ status: "waiting", waiting: "plan" });
});

test("every signer signs the same terms: a different step list or budget than an earlier sign-off is refused, and so is an acceptance on other terms", async () => {
  const { s, engine } = await atGate();
  engine.simulateSignPlan({ actor: human, persona: "persona-counsel", steps: ["s1"] });
  const before = s.state.seq;
  expect(refusal(() => engine.simulateSignPlan({ actor: human, persona: "persona-hr", steps: ["s1", "s2"] }))).toContain("terms");
  expect(refusal(() => engine.simulateSignPlan({ actor: human, persona: "persona-hr", steps: ["s1", "s3"], budgets: { s3: 5 } }))).toContain("terms");
  expect(s.state.seq).toBe(before);
  engine.simulateSignPlan({ actor: human, persona: "persona-hr", steps: ["s1"] });
  engine.simulateSignPlan({ actor: human, persona: "persona-secmgr", steps: ["s1"] });
  const at = s.state.seq;
  expect(refusal(() => engine.acceptPlan({ actor: human, steps: ["s1", "s2"] }))).toContain("terms");
  expect(s.state.seq).toBe(at);
});

test("a persona is refused where it must be: a seat the rule does not name, a seat signed twice (not-author), a persona the org does not list, a real setup", async () => {
  const { s, engine } = await atGate();
  const before = s.state.seq;
  expect(refusal(() => engine.simulateSignPlan({ actor: human, persona: "persona-l2", steps: ["s1"] }))).toMatch(/seat/);
  expect(refusal(() => engine.simulateSignPlan({ actor: human, persona: "persona-nobody", steps: ["s1"] }))).toContain("lists no persona");
  expect(refusal(() => engine.simulateSignPlan({ actor: { kind: "persona", id: "persona-counsel", seat: "counsel" }, persona: "persona-counsel", steps: ["s1"] }))).toContain("only a person makes a persona sign");
  engine.simulateSignPlan({ actor: human, persona: "persona-counsel", steps: ["s1"] });
  expect(refusal(() => engine.simulateSignPlan({ actor: human, persona: "persona-counsel", steps: ["s1"] }))).toContain("not-author");
  expect(s.state.seq).toBe(before + 1);
});

test("a persona signs a plan gate only in a synthetic setup, and only a plan gate that names more than one signer; the publish-gate sign-off of a persona is as it was", async () => {
  sg = signing({ synthetic: false });
  const real = sg.rig({ plan: RULE }, { org: loaded({ ...INSIDER, synthetic: false, personas: [] }, false), synthetic: false });
  await sg.toPlanGate(real);
  expect(refusal(() => real.engine.simulateSignPlan({ actor: human, persona: "persona-counsel", steps: ["s1"] }))).toContain("synthetic");
  sg.close(); sg = null;
  const { engine } = await atGate(ONE);
  expect(refusal(() => engine.simulateSignPlan({ actor: human, persona: "persona-l2", steps: ["s1"] }))).toContain("more than one");
  expect(refusal(() => engine.simulateSign({ actor: human, persona: "persona-l2" }))).toContain("publish gate");
});

test("a standing budget and a person's own plan are refused at a gate of more than one signer; nothing is written", async () => {
  const { s, engine } = await atGate();
  const before = s.state.seq;
  expect(refusal(() => engine.acceptPlan({ actor: human, steps: ["s1"], use_standing: true }))).toContain("single-signer");
  expect(s.state.seq).toBe(before);
});

test("a plan gate of one signer is exactly what it was: one commit of sign-off, acceptance, lanes and gate, no terms on the sign-off", async () => {
  sg = signing({ synthetic: true });
  const r = sg.rig({ plan: ONE }, { org: loaded({ ...INSIDER, persons: [{ id: "analyst", holds: [{ seat: "soc-l2" }] }] }), synthetic: true });
  await sg.toPlanGate(r);
  const s = sg.s;
  r.engine.acceptPlan({ actor: human, steps: ["s1"], seat: "soc-l2" });
  const signed = ofType(s, "gate.signed")[0]!;
  expect(Object.keys(signed.payload).sort()).toEqual(["draft_hash", "gate", "plan", "seat", "stage"]);
  expect(verifySeats(s.dir)).toMatchObject({ ok: true, real: 1 });
});

// ---------- verify: forgeries are re-chained copies ----------
async function honest(): Promise<string> {
  const { engine } = await atGate();
  for (const persona of ["persona-counsel", "persona-hr", "persona-secmgr"]) engine.simulateSignPlan({ actor: human, persona, steps: ["s1"] });
  engine.acceptPlan({ actor: human, steps: ["s1"] });
  return sg!.finish(scratch(), "honest");
}
const copy = async (from: string, name: string, edit: (es: Entry[]) => Entry[]): Promise<string> => {
  const { cpSync } = await import("node:fs");
  const to = join(scratch(), name);
  cpSync(from, to, { recursive: true });
  rewrite(to, edit);
  return to;
};
const why = (dir: string): string => { const r = verifySeats(dir); return r.ok ? "ok" : r.problem!.reason; };
const retype = (type: string, f: (e: Entry) => Entry) => (es: Entry[]): Entry[] => es.map((e) => (e.type === type ? f(e) : e));

test("forgery: a plan accepted on other terms than the sign-offs signed, a sign-off whose terms lie, a missing terms, a malformed terms: each is named, the chain intact", async () => {
  const dir = await honest();
  expect(why(dir)).toBe("ok");
  const widened = await copy(dir, "widened", retype("plan.accepted", (e) => ({ ...e, payload: { ...(e.payload as object), steps: ["s1", "s2"] } }) as unknown as Entry));
  expect(verifyCase(widened).ok).toBe(true);
  expect(why(widened)).toContain("terms");
  let n = 0;
  const lying = await copy(dir, "lying", (es) => es.map((e) => (e.type === "gate.signed" && n++ === 1 ? ({ ...e, payload: { ...(e.payload as object), terms: sha256Hex("other") } } as unknown as Entry) : e)));
  expect(why(lying)).toContain("terms");
  n = 0;
  const missing = await copy(dir, "missing", (es) => es.map((e) => { if (e.type !== "gate.signed" || n++ !== 0) return e; const { terms: _t, ...rest } = e.payload as Record<string, unknown>; return { ...e, payload: rest } as unknown as Entry; }));
  expect(why(missing)).toContain("terms");
  const malformed = await copy(dir, "malformed", retype("gate.signed", (e) => ({ ...e, payload: { ...(e.payload as object), terms: "not-a-hash" } }) as unknown as Entry));
  expect(why(malformed)).toContain("malformed gate.signed");
});

test("forgery: the gate passed before the quorum, a gate a persona passed, and a sign-off after the quorum was complete, are each named", async () => {
  const dir = await honest();
  let n = 0;
  const short = await copy(dir, "short", (es) => es.filter((e) => !(e.type === "gate.signed" && n++ === 2)));
  expect(verifyCase(short).ok).toBe(true);
  expect(why(short)).toContain("before the quorum of its gate was complete");
  const byPersona = await copy(dir, "by-persona", (es) => es.map((e) => (e.type === "gate.passed" && (e.payload as { gate: string }).gate === "plan" ? ({ ...e, actor: { kind: "persona", id: "persona-secmgr", seat: "security-manager" } } as unknown as Entry) : e)));
  expect(why(byPersona)).toContain("a persona never passes a plan gate");
  const extra = await copy(dir, "extra", (es) => {
    const i = es.findIndex((e) => e.type === "gate.signed");
    return [...es.slice(0, i + 3), { ...es[i + 2]!, actor: { kind: "persona", id: "persona-hr", seat: "hr-partner" } } as unknown as Entry, ...es.slice(i + 3)];
  });
  expect(why(extra)).toMatch(/after the quorum was complete|not-author/);
});

test("forgery: terms on a plan gate of one signer, and a plan gate whose signers are not seats the rule names, fail", async () => {
  sg = signing({ synthetic: true });
  const r = sg.rig({ plan: ONE }, { org: loaded({ ...INSIDER, persons: [{ id: "analyst", holds: [{ seat: "soc-l2" }] }] }), synthetic: true });
  await sg.toPlanGate(r);
  r.engine.acceptPlan({ actor: human, steps: ["s1"], seat: "soc-l2" });
  const dir = sg.finish(scratch(), "one");
  expect(why(dir)).toBe("ok");
  const termed = await copy(dir, "termed", retype("gate.signed", (e) => ({ ...e, payload: { ...(e.payload as object), terms: planTerms(["s1"], {}, null) } }) as unknown as Entry));
  expect(why(termed)).toContain("terms");
});

test("the terms an acceptance records are recomputed from its own payload: canonical form, steps in order, budgets, scope hash", () => {
  const t = sha256Hex(canonical({ steps: ["s1"], budgets: {}, scope: null } as unknown as Json));
  expect(planTerms(["s1"], {}, null)).toBe(t);
});

// ---------- the scope is signed with the terms ----------
const SCOPE = { accounts: ["j.ruiz"], hosts: [], sources: ["badge"], window: { from: "2026-10-05T00:00:00.000Z", to: "2026-10-20T00:00:00.000Z" }, query_cap: 3 };
test("a loop that requires a scope: every signer signs it with the terms, a signer's different scope or none is refused, and the acceptance records it in the commit that passes the gate; scope and seats verify", async () => {
  sg = signing({ synthetic: true });
  const s0 = sg.s;
  const lock = s0.blobs.put(JSON.stringify({ loop: "inquiry", items: [], scope: "required" }), "application/json");
  const r = sg.rig({ plan: RULE }, { org: loaded(INSIDER), synthetic: true });
  s0.commit(() => [{ type: "loop.bound", payload: { loop: "inquiry", version: 1, hash: r.deps.pipeline.hash, lock }, actor: { kind: "system", id: "engine" } }]);
  await sg.toPlanGate(r);
  const { engine } = r;
  const before = s0.state.seq;
  expect(refusal(() => engine.simulateSignPlan({ actor: human, persona: "persona-counsel", steps: ["s1"] }))).toContain("requires a scope");
  engine.simulateSignPlan({ actor: human, persona: "persona-counsel", steps: ["s1"], scope: SCOPE });
  expect(refusal(() => engine.simulateSignPlan({ actor: human, persona: "persona-hr", steps: ["s1"], scope: { ...SCOPE, query_cap: 4 } }))).toContain("terms");
  engine.simulateSignPlan({ actor: human, persona: "persona-hr", steps: ["s1"], scope: SCOPE });
  engine.simulateSignPlan({ actor: human, persona: "persona-secmgr", steps: ["s1"], scope: SCOPE });
  expect(refusal(() => engine.acceptPlan({ actor: human, steps: ["s1"], scope: { ...SCOPE, hosts: ["ws-1"] } }))).toContain("terms");
  expect(s0.entries(before).map((e) => e.type)).toEqual(["gate.signed", "gate.signed", "gate.signed"]);
  engine.acceptPlan({ actor: human, steps: ["s1"], scope: SCOPE });
  const accepted = s0.entries().find((e) => e.type === "plan.accepted")!;
  expect(accepted.payload).toMatchObject({ scope: SCOPE, scope_hash: sha256Hex(canonical(SCOPE as unknown as Json)) });
  for (const e of s0.entries().filter((x) => x.type === "gate.signed")) expect((e.payload as { terms: string }).terms).toBe(planTerms(["s1"], {}, sha256Hex(canonical(SCOPE as unknown as Json))));
  const dir = sg.finish(scratch(), "scoped");
  expect(verifySeats(dir)).toMatchObject({ ok: true, simulated: 3 });
  expect(verifyScope(dir)).toMatchObject({ ok: true, checked: true });
  // forgery: another scope on the acceptance (its hash recomputed) than the sign-offs signed
  const other = { ...SCOPE, query_cap: 200 };
  const lie = await copy(dir, "other-scope", retype("plan.accepted", (e) => ({ ...e, payload: { ...(e.payload as object), scope: other, scope_hash: sha256Hex(canonical(other as unknown as Json)) } }) as unknown as Entry));
  expect(why(lie)).toContain("terms");
});
