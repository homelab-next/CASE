// Slice 20, Task 3 Part A: a standing budget a person grants at a plan gate of a trigger's case and draws on at a later run's plan gate. It only supplies the budget a
// person would type (C1): nothing spends unattended, a tick passes no gate. Granted and drawn in the acceptance's own commit; settled in the grant's ledger by code.
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { Ledger } from "../../src/core/ledger";
import type { Actor } from "../../src/core/types";
import { acceptPlan, PlanRefused } from "../../src/pipeline/plans";
import { reconcileStanding } from "../../src/pipeline/standing";
import { env, ENGINE, person } from "../helpers/standing-fixture";
import type { Env } from "../helpers/standing-fixture";

let e: Env;
beforeEach(() => { e = env(); });
afterEach(() => e.close());

const W1 = "2026-12-07T09:00:00.000Z", W2 = "2026-12-14T09:00:00.000Z", W3 = "2026-12-21T09:00:00.000Z";
const GRANT: { steps: string[]; per_step: number; total: number; uses: number; until: string | null } = { steps: ["verdict"], per_step: 4, total: 40, uses: 2, until: null };
const persona: Actor = { kind: "persona", id: "persona-ao", seat: "ao" };
const agent: Actor = { kind: "agent", id: "x", stage: "plan", profile: "investigation", model: "m", effort: null, where: "machine" };
const types = (id: string): string[] => e.wb.session(id).entries().map((x) => x.type);

/** Week 1's case at its plan gate, accepted by a person with a grant. Returns its id. */
function granted(over: Partial<typeof GRANT> = {}): string {
  const one = e.fire(W1)[0]!;
  const s = e.toPlanGate(one);
  acceptPlan(s, { actor: person, budgets: { s2: 3, s3: 9, s4: 1 }, standing: { ...GRANT, ...over } }, e.deps());
  return one;
}

test("a persona, an agent and the system are each refused a grant and a use_standing, and nothing is written", () => {
  const s = e.toPlanGate(e.fire(W1)[0]!);
  const before = s.entries().length;
  for (const actor of [persona, agent, ENGINE]) {
    expect(() => acceptPlan(s, { actor, budgets: { s2: 3 }, standing: GRANT }, e.deps())).toThrow(PlanRefused);
    expect(() => acceptPlan(s, { actor, use_standing: true }, e.deps())).toThrow(PlanRefused);
  }
  expect(s.entries().length).toBe(before);
});

test("a grant above the per-step limit, with 53 uses, over a free step, past 400 days, in the past, or on a case no trigger fired is refused with a sentence", () => {
  const s = e.toPlanGate(e.fire(W1)[0]!);
  const before = s.entries().length;
  const refuse = (standing: Parameters<typeof acceptPlan>[1]["standing"], re: RegExp): void => {
    expect(() => acceptPlan(s, { actor: person, budgets: { s2: 3 }, standing }, e.deps())).toThrow(re);
  };
  refuse({ ...GRANT, per_step: 6 }, /at most 5 per step/);
  refuse({ ...GRANT, uses: 53 }, /1 to 52 uses/);
  refuse({ ...GRANT, uses: 0 }, /1 to 52 uses/);
  refuse({ ...GRANT, steps: ["free_hop"] }, /free and needs no standing budget/);
  refuse({ ...GRANT, steps: ["nowhere"] }, /no accepted step of this plan uses/);
  refuse({ ...GRANT, until: "2028-02-01T00:00:00.000Z" }, /at most 400 days/);
  refuse({ ...GRANT, until: "2026-12-01T00:00:00.000Z" }, /must end after it is granted/);
  refuse({ ...GRANT, per_step: 0 }, /above zero/);
  expect(s.entries().length).toBe(before);
  // a case no trigger fired
  const plain = e.wb.createCase({ title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" }, person);
  const p = e.toPlanGate(plain.id);
  expect(() => acceptPlan(p, { actor: person, budgets: { s2: 3 }, standing: GRANT }, e.deps())).toThrow(/a case a trigger fired/);
});

test("the grant and the plan acceptance are ONE commit: a stop at the append leaves neither", () => {
  const s = e.toPlanGate(e.fire(W1)[0]!);
  const n = s.entries().length;
  const spy = spyOn(Ledger.prototype, "appendMany");
  let calls = 0;
  try {
    acceptPlan(s, { actor: person, budgets: { s2: 3 }, standing: GRANT }, e.deps());
    calls = spy.mock.calls.length;
  } finally { spy.mockRestore(); }
  expect(calls).toBe(1);
  const added = s.entries(n).map((x) => x.type);
  expect(added).toEqual(["plan.accepted", "lane.created", "gate.passed", "standing.granted"]);
  const g = s.entries().find((x) => x.type === "standing.granted")!;
  expect(g.payload).toMatchObject({ id: `${s.id}/plan-1`, loop: "posture", trigger: "weekly", steps: ["verdict"], per_step: 4, uses: 2 });
  expect((g.payload as { plan_seq: number }).plan_seq).toBe(s.entries().find((x) => x.type === "plan.accepted")!.seq);
  expect(s.state.standing!.granted).toHaveLength(1);
  // a crash at the append
  const t = e.toPlanGate(e.fire(W2)[0]!);
  const m = t.entries().length;
  const bad = spyOn(Ledger.prototype, "appendMany").mockImplementation(() => { throw new Error("stop"); });
  try { expect(() => acceptPlan(t, { actor: person, budgets: { s2: 3 }, standing: GRANT }, e.deps())).toThrow("stop"); } finally { bad.mockRestore(); }
  expect(t.entries().length).toBe(m);
  expect(t.state.plan.status).toBe("proposed");
});

test("week 2 binds the grant in its first commit, draws at its plan gate only when a person accepts, and a tick writes no gate", () => {
  const one = granted();
  const two = e.fire(W2)[0]!;
  expect(types(two)).toEqual(["case.created", "case.loop_set", "trigger.fired", "standing.bound", "clock.bound"]);
  const s2 = e.wb.session(two);
  expect(s2.state.standing!.bound).toMatchObject({ grant: { case: one, id: `${one}/plan-1` }, terms: { per_step: 4, uses: 2, steps: ["verdict"] } });
  e.toPlanGate(two);
  // nothing the tick or the bind did accepts the plan
  expect(types(two).some((t) => t === "plan.accepted" || t === "standing.drew" || t.startsWith("gate.passed"))).toBe(false);
  expect(s2.state.plan.status).toBe("proposed");
  // a person accepts, drawing: s2 (priced 3, pivot verdict) is paid; s3 (9, over 4) and s4 (unpriced) are not; the person's typed budget for s3 stands
  acceptPlan(s2, { actor: person, use_standing: true, budgets: { s3: 9 } }, e.deps());
  const acc = s2.entries().find((x) => x.type === "plan.accepted")!;
  expect(acc.payload).toMatchObject({ budgets: { s2: 3, s3: 9 } });
  expect(s2.entries().find((x) => x.type === "standing.drew")!.payload).toEqual({ grant: { case: one, id: `${one}/plan-1`, hash: s2.state.standing!.bound!.grant.hash }, plan: "plan-1", steps: { s2: 3 }, uses_after: 1 });
  expect(s2.entries().find((x) => x.type === "plan.accepted")!.actor).toEqual(person);
  expect(s2.state.skipped).toEqual([]);
});

test("use_standing is refused for a non-person, with no bound grant, and when it covers no step", () => {
  const plain = e.toPlanGate(e.wb.createCase({ title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" }, person).id);
  expect(() => acceptPlan(plain, { actor: person, use_standing: true }, e.deps())).toThrow(/no standing budget is bound/);
  granted({ steps: ["verdict"], per_step: 2 });
  const s = e.toPlanGate(e.fire(W2)[0]!);
  // s2 is priced 3, above the 2 per step: nothing to draw
  expect(() => acceptPlan(s, { actor: person, use_standing: true }, e.deps())).toThrow(/no step of this plan can draw/);
  expect(s.state.plan.status).toBe("proposed");
});

test("the third use of a two-use grant, an expired grant and a revoked grant are each refused; a revoked grant is not bound", () => {
  const one = granted();
  const draw = (iso: string): ReturnType<Env["toPlanGate"]> => { const c = e.toPlanGate(e.fire(iso)[0]!); return c; };
  const two = draw(W2);
  acceptPlan(two, { actor: person, use_standing: true }, e.deps());
  const three = draw(W3);
  acceptPlan(three, { actor: person, use_standing: true }, e.deps());
  const four = draw("2026-12-28T09:00:00.000Z");
  expect(four.state.standing?.bound ?? null).toBeNull(); // the grant's uses are spent, so nothing is bound
  const five = e.toPlanGate(e.fire("2027-01-04T09:00:00.000Z")[0]!);
  expect(() => acceptPlan(five, { actor: person, use_standing: true }, e.deps())).toThrow(/no standing budget is bound/);
  // a grant with room, then revoked after it was bound: the draw is refused
  e.close(); e = env();
  const g = granted({ uses: 5 });
  const w2 = e.toPlanGate(e.fire(W2)[0]!);
  expect(w2.state.standing!.bound).not.toBeNull();
  e.wb.revokeStanding(g, `${g}/plan-1`, person, "no longer wanted");
  expect(() => acceptPlan(w2, { actor: person, use_standing: true }, e.deps())).toThrow(/was revoked/);
  expect(e.wb.session(w2.id).state.plan.status).toBe("proposed");
  // and a case fired after the revocation is not bound
  expect(e.wb.session(e.fire(W3)[0]!).state.standing?.bound ?? null).toBeNull();
  // an expired grant: bound with a short end, drawn after it
  e.close(); e = env();
  const g2 = granted({ until: "2026-12-10T00:00:00.000Z" });
  const early = e.toPlanGate(e.fire("2026-12-09T09:00:00.000Z", [{ loop: "posture", decl: { id: "weekly", schedule: { oncalendar: "daily" }, overlap: "allow", question: "q" } }])[0]!);
  expect(early.state.standing!.bound!.grant.case).toBe(g2);
  e.at("2026-12-11T09:00:00.000Z");
  expect(() => acceptPlan(early, { actor: person, use_standing: true }, e.deps())).toThrow(/expired/);
});

test("only a person revokes, once, naming a grant of that case", () => {
  const one = granted();
  expect(() => e.wb.revokeStanding(one, `${one}/plan-1`, persona, "x")).toThrow(/only a person/);
  expect(() => e.wb.revokeStanding(one, `${one}/plan-1`, ENGINE, "x")).toThrow(/only a person/);
  expect(() => e.wb.revokeStanding(one, "CASE-9/plan-1", person, "x")).toThrow(/holds no standing budget/);
  e.wb.revokeStanding(one, `${one}/plan-1`, person, "done");
  expect(() => e.wb.revokeStanding(one, `${one}/plan-1`, person, "again")).toThrow(/already revoked/);
  expect(e.wb.session(one).state.standing!.revoked).toEqual([expect.objectContaining({ id: `${one}/plan-1`, reason: "done" })]);
});

test("a draw is settled in the grant's ledger by code, once, and a stop between drew and settled is completed by the next reconcile", () => {
  const one = granted();
  const two = e.toPlanGate(e.fire(W2)[0]!);
  acceptPlan(two, { actor: person, use_standing: true }, e.deps());
  // the crash: drew is written, settled is not
  expect(e.wb.session(one).state.standing!.settled).toEqual([]);
  expect(reconcileStanding(e.wb)).toBe(1);
  expect(reconcileStanding(e.wb)).toBe(0);
  const settled = e.wb.session(one).state.standing!.settled;
  const drew = two.entries().find((x) => x.type === "standing.drew")!;
  expect(settled).toEqual([expect.objectContaining({ id: `${one}/plan-1`, case: two.id, plan: "plan-1", amount: 3, head: { seq: drew.seq, hash: drew.hash } })]);
  expect(e.wb.session(one).state.skipped).toEqual([]);
  // the remaining uses fold from the grant's own ledger: one of two is used, so the next case still binds
  expect(e.wb.session(e.fire(W3)[0]!).state.standing!.bound).not.toBeNull();
});

test("old ledgers fold as before: a case with no standing entry has no standing state", () => {
  const c = e.wb.createCase({ title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" }, person);
  expect(Object.hasOwn(c.state, "standing")).toBe(false);
});

test("a step the plan left unpriced is priced by the estimate a person asked for (step.estimated), so a code-proposed plan can draw", () => {
  const one = granted();
  const two = e.fire(W2)[0]!;
  const s2 = e.toPlanGate(two);
  // s4 (pivot verdict) is unpriced in the plan; the person asks what it would cost, which is recorded beside the plan, not in it
  s2.commit(() => [{ type: "step.estimated", actor: person, payload: { step: "s4", estimate: { amount: 2, unit: "lookups" }, query: null } }]);
  acceptPlan(s2, { actor: person, use_standing: true, budgets: { s3: 9 } }, e.deps());
  expect(s2.entries().find((x) => x.type === "standing.drew")!.payload).toMatchObject({ plan: "plan-1", steps: { s2: 3, s4: 2 }, uses_after: 1, grant: { case: one } });
  expect(s2.state.skipped).toEqual([]);
});

test("a grant needs a total the person sets: above zero and not below the per-step amount", () => {
  const s = e.toPlanGate(e.fire(W1)[0]!);
  const before = s.entries().length;
  const refuse = (standing: unknown, re: RegExp): void => { expect(() => acceptPlan(s, { actor: person, budgets: { s2: 3 }, standing: standing as never }, e.deps())).toThrow(re); };
  refuse({ ...GRANT, total: undefined }, /total amount above zero/);
  refuse({ ...GRANT, total: 0 }, /total amount above zero/);
  refuse({ ...GRANT, total: -5 }, /total amount above zero/);
  refuse({ ...GRANT, total: Number.NaN }, /total amount above zero/);
  refuse({ ...GRANT, total: 3 }, /below its amount per step/);
  expect(s.entries().length).toBe(before);
});

test("a draw that would take the draws past the grant's total is refused, however many uses are left; a spent total binds nothing", () => {
  granted({ total: 5, uses: 10 });
  const two = e.toPlanGate(e.fire(W2)[0]!);
  acceptPlan(two, { actor: person, use_standing: true, budgets: { s3: 9 } }, e.deps()); // draws 3 of 5
  const three = e.toPlanGate(e.fire(W3)[0]!);
  const n = three.entries().length;
  expect(() => acceptPlan(three, { actor: person, use_standing: true, budgets: { s3: 9 } }, e.deps())).toThrow(/total of 5 would be exceeded \(3 drawn, this plan asks 3\)/);
  expect(three.entries().length).toBe(n);
  expect(three.state.plan.status).toBe("proposed");
  e.close(); e = env();
  granted({ total: 4, uses: 10 });
  acceptPlan(e.toPlanGate(e.fire(W2)[0]!), { actor: person, use_standing: true, budgets: { s3: 9 } }, e.deps()); // 3 of 4: 1 is left, and the next plan asks 3
  const next = e.fire(W3)[0]!;
  expect(() => acceptPlan(e.toPlanGate(next), { actor: person, use_standing: true, budgets: { s3: 9 } }, e.deps())).toThrow(/would be exceeded/);
});
