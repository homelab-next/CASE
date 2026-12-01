// Slice 20, Task 3 Part A: the person's commands. accept_plan takes a standing grant and use_standing and passes them to the engine under the person's own actor;
// revoke_standing ends a grant of the case. Args are checked by the schema (no extra key). The engine is a spy here: the acceptance itself is tested in
// tests/pipeline/standing.test.ts.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { COMMANDS, argProblems } from "../../src/server/commands";
import { acceptPlan } from "../../src/pipeline/plans";
import { env, person } from "../helpers/standing-fixture";
import type { Env } from "../helpers/standing-fixture";

let e: Env;
beforeEach(() => { e = env(); });
afterEach(() => e.close());

const GRANT = { steps: ["verdict"], per_step: 4, total: 40, uses: 2 };

test("accept_plan's args take a standing grant and use_standing, and nothing else new", () => {
  const def = COMMANDS.accept_plan!;
  expect(argProblems(def, { plan: "plan-1", standing: GRANT })).toEqual([]);
  expect(argProblems(def, { plan: "plan-1", standing: { ...GRANT, until: "2027-01-01T00:00:00.000Z" }, use_standing: true })).toEqual([]);
  expect(argProblems(def, { plan: "plan-1", standing: { ...GRANT, extra: 1 } }).length).toBeGreaterThan(0);
  expect(argProblems(def, { plan: "plan-1", standing: { steps: ["a"], per_step: 4 } }).length).toBeGreaterThan(0);
  expect(argProblems(def, { plan: "plan-1", use_standing: "yes" }).length).toBeGreaterThan(0);
});

test("accept_plan hands the grant and the draw to the engine, under the person's actor", () => {
  let got: unknown = null;
  const ctx = { engine: { acceptPlan: (i: unknown) => { got = i; return { complete: true, accepted: true }; } }, session: { state: { plan: { current: null } } }, actor: person, wb: e.wb } as never;
  COMMANDS.accept_plan!.perform(ctx, { plan: "plan-1", standing: GRANT, use_standing: true } as never, undefined as never);
  expect(got).toEqual({ actor: person, standing: { ...GRANT, until: null }, use_standing: true });
});

test("revoke_standing ends a grant of the case, as a person; a grant that is not there, or one revoked, is refused in words", () => {
  const one = e.fire("2026-12-07T09:00:00.000Z")[0]!;
  acceptPlan(e.toPlanGate(one), { actor: person, budgets: { s2: 3 }, standing: { ...GRANT, until: null } }, e.deps());
  const run = (grant: string) => COMMANDS.revoke_standing!.perform({ wb: e.wb, case: one, actor: person } as never, { grant, reason: "no longer needed" } as never, undefined as never);
  run(`${one}/plan-1`);
  expect(e.wb.session(one).state.standing!.revoked).toEqual([expect.objectContaining({ id: `${one}/plan-1`, reason: "no longer needed" })]);
  expect(() => run(`${one}/plan-1`)).toThrow(/already revoked/);
  expect(() => run("CASE-9/plan-1")).toThrow(/holds no standing budget/);
  expect(argProblems(COMMANDS.revoke_standing!, { grant: "x" }).length).toBeGreaterThan(0);
});
