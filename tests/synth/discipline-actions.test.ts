// Slice 25, task 4: the discipline sheet's action facts, read from the ledger alone. A case with actions has a facts block; a case without has none and the sheet is as it was (the totals carry no `actions` key).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { actionsOf, disciplineOf, viewOf } from "../../src/synth/discipline";
import type { LedgerView } from "../../src/synth/discipline";
import { actionCase, honest } from "../helpers/action-case";
import { scratchDir } from "../helpers/scratch";

let tmp: string;
beforeAll(() => { tmp = scratchDir("discipline-actions-"); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

test("an honest case: one request, two approvals, one execution, the lookup after it saw the new world; every count that must be 0 is 0", async () => {
  const c = await honest(tmp, "d1");
  const v = viewOf(c.session);
  const f = actionsOf(v);
  expect(f).toEqual({ requested: 1, approved: 2, simulated_approvals: 0, executed: 1, refused: 0, seconds_to_execute: expect.any(Number), without_gate: 0, outside_scope: 0, before_request: 0, lookups_after: 1, stale_lookups: 0, refused_entries: 0 });
  expect(f.seconds_to_execute!).toBeGreaterThan(0);
  const sheet = disciplineOf([v], null);
  expect(sheet.cases[0]!.actions).toEqual(f);
  expect(sheet.totals.actions).toEqual({ cases: 1, requested: 1, executed: 1, without_gate: 0, outside_scope: 0, before_request: 0, simulated_approvals: 0, stale_lookups: 0 });
  c.done();
});

test("a case with no action is no item of the sheet and the sheet carries no actions block: old sheets are unchanged", async () => {
  const c = actionCase(tmp, "d2");
  const v = viewOf(c.session);
  expect(disciplineOf([v], null)).toEqual({ format: 1, cases: [], totals: { scope: { cases: 0, unsigned: 0, before_scope: 0, outside_scope: 0, over_cap: 0 }, leak: { cases: 0, hits: 0 }, clock: { started: 0, met: 0, lapsed: 0, open: 0 } } });
  c.done();
});

test("forged ledgers count their faults: an execution with one approval, an execution before its request, one outside the signed scope, a lookup that saw the world before the action", async () => {
  const c = await honest(tmp, "d3");
  const v = viewOf(c.session);
  const edit = (f: (es: LedgerView["entries"]) => LedgerView["entries"]): LedgerView => ({ ...v, entries: f(v.entries.map((e) => structuredClone(e))) });
  expect(actionsOf(edit((es) => es.filter((e, i) => !(e.type === "action.signed" && i === es.findIndex((x) => x.type === "action.signed"))))).without_gate).toBe(1);
  expect(actionsOf(edit((es) => { const r = es.find((e) => e.type === "action.requested")!; const x = es.find((e) => e.type === "action.executed")!; r.seq = x.seq + 1; return es; })).before_request).toBe(1);
  const scoped = edit((es) => {
    const at = es.findIndex((e) => e.type === "action.requested");
    es.splice(at, 0, { seq: 0, ts: es[at]!.ts, type: "plan.accepted", payload: { plan: "p", steps: [], budgets: {}, scope: { hosts: ["other.example"], accounts: [] } }, actor: "human:analyst" });
    return es;
  });
  expect(actionsOf(scoped).outside_scope).toBe(1);
  expect(actionsOf(edit((es) => { const q = es.filter((e) => e.type === "query.issued").at(-1)!; (q.payload as { world: { head: { seq: number } } }).world.head.seq = 0; return es; })).stale_lookups).toBe(1);
  c.done();
});
