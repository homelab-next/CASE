// Slice 23, Task 3 (step 4): a plan gate of a loop that requires a scope signs one with the acceptance. A record that is not exactly the shape, or none, is refused with nothing written; a good one is
// written on plan.accepted with its hash; a loop that requires none takes none, and its acceptance is the entry it always was. Persona signing is unchanged (a plan is a person's).
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { CaseSession } from "../../src/core/session";
import type { ScopeRecord } from "../../src/core/scope";
import type { Actor } from "../../src/core/types";
import { Workbench } from "../../src/core/workbench";
import { acceptPlan, PlanRefused } from "../../src/pipeline/plans";
import { PLAN } from "../helpers/tools-fixture";

const human: Actor = { kind: "human", id: "analyst" };
const engine: Actor = { kind: "system", id: "engine" };
const SCOPE: ScopeRecord = { accounts: ["j.ruiz"], hosts: [], sources: ["badge"], window: { from: "2026-10-05T00:00:00.000Z", to: "2026-10-20T00:00:00.000Z" }, query_cap: 3 };
let dir: string;
let wb: Workbench;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "plans-scope-")); wb = Workbench.open(join(dir, "data"), { onError: () => {} }); });
afterEach(() => { try { wb.close(); } catch { /* closed */ } rmSync(dir, { recursive: true, force: true }); });

function newCase(required: boolean): CaseSession {
  const s = wb.createCase({ title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:AMBER" }, human);
  const lock = s.blobs.put(JSON.stringify({ loop: "inquiry", items: [], ...(required ? { scope: "required" } : {}) }), "application/json");
  s.commit((_st, ids) => [
    { type: "loop.bound", payload: { loop: "inquiry", version: 1, hash: "b".repeat(64), lock }, actor: engine },
    { type: "run.started", payload: { run: ids.next("run"), pipeline: "inquiry", pipeline_hash: "b".repeat(64), stages: [{ id: "plan", title: "Plan", phase: "direction", runs: "agent", gate: "plan", reviews: false, model: null }] }, actor: engine },
    { type: "plan.proposed", payload: { plan: PLAN(ids.next("plan")) }, actor: engine },
    { type: "gate.waiting", payload: { gate: "plan" }, actor: engine },
  ]);
  return s;
}
const deps = { pipeline: { id: "inquiry", stages: [] }, config: { loops: { default: "inquiry" } } } as never;
const accept = (s: CaseSession, scope?: unknown): void => void acceptPlan(s, { actor: human, steps: ["s1"], ...(scope === undefined ? {} : { scope }) }, deps);
const refused = (s: CaseSession, scope?: unknown): string => {
  const before = s.state.seq;
  try { accept(s, scope); } catch (e) { expect(e).toBeInstanceOf(PlanRefused); expect(s.state.seq).toBe(before); return (e as Error).message; }
  throw new Error("expected a refusal");
};

test("a loop that requires a scope refuses an acceptance with none or with a bad one, and writes nothing", () => {
  const s = newCase(true);
  expect(refused(s)).toContain("requires a scope at its plan gate");
  expect(refused(s, { ...SCOPE, query_cap: 201 })).toContain("query_cap");
  expect(refused(s, { ...SCOPE, extra: 1 })).toContain('no "extra"');
  expect(refused(s, "scope")).toContain("a scope is a mapping");
  expect(s.state.plan.status).toBe("proposed");
});

test("a good scope is written on plan.accepted with its hash, kept by the fold, and the gate is passed", () => {
  const s = newCase(true);
  accept(s, SCOPE);
  const e = s.entries().find((x) => x.type === "plan.accepted")!;
  expect(e.payload).toMatchObject({ scope: SCOPE, scope_hash: sha256Hex(canonical(SCOPE as unknown as Json)) });
  expect(s.state.plan.scope).toMatchObject({ record: SCOPE, hash: sha256Hex(canonical(SCOPE as unknown as Json)) });
  expect(s.state.plan.status).toBe("accepted");
  expect(s.state.skipped).toEqual([]);
});

test("a loop that requires none takes none, and its acceptance is exactly the entry it always was", () => {
  const s = newCase(false);
  expect(refused(s, SCOPE)).toContain("takes no scope");
  accept(s);
  expect(Object.keys(s.entries().find((x) => x.type === "plan.accepted")!.payload as object).sort()).toEqual(["budgets", "plan", "steps"]);
  expect(s.state.plan.scope).toBeUndefined();
});

test("a persona accepts no plan, so no scope is signed by one", () => {
  const s = newCase(true);
  expect(() => acceptPlan(s, { actor: { kind: "persona", id: "persona-counsel", seat: "counsel" }, scope: SCOPE }, deps)).toThrow(PlanRefused);
  expect(s.state.plan.status).toBe("proposed");
});
