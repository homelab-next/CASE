// Slice 19, task 2: a person's explorer plan at the plan gate. proposeExplorerPlan writes one plan.proposed in their name; acceptExplorerPlan
// writes it and its acceptance in one commit (controller ruling C2). Every refusal writes nothing; the plan is then accepted by today's rules.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExplorerEdit } from "../../src/core/explorer";
import { fold } from "../../src/core/state";
import type { Plan } from "../../src/core/types";
import { verifyCase } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import { DEFAULT_LIMITS } from "../../src/modules/seeker";
import type { Pipeline } from "../../src/pipeline/manifests";
import { prefillOf } from "../../src/pipeline/explorer";
import { acceptExplorerPlan, acceptPlan, buildPlan, PlanRefused, probeAcceptPlan, proposeExplorerPlan } from "../../src/pipeline/plans";
import type { PlanOutput } from "../../src/pipeline/plans";
import { agent, fixture, person, START, WINDOW } from "../helpers/tools-fixture";
import type { Fixture } from "../helpers/tools-fixture";

let f: Fixture;
let dir: string;
beforeEach(() => { f = fixture(false); dir = mkdtempSync(join(tmpdir(), "explorer-propose-")); });
afterEach(() => {
  expect(f.s.state.skipped).toEqual([]);
  f.close();
  rmSync(dir, { recursive: true, force: true });
});

const config = () => loadConfig({ env: {}, home: dir, repoRoot: dir });
const deps = () => ({ registry: f.sample.registry, seeker: f.sample.seeker, config: config(), runner: f.sample.deps });
const gateDeps = () => ({ pipeline: { id: "default", hash: "h", stages: [] } as unknown as Pipeline, config: config() });
const frame = { window: WINDOW, limits: DEFAULT_LIMITS };
const out: PlanOutput = {
  goal: "who is behind the address",
  subgoals: [
    { title: "Is it internal", question: "Which accounts use it?", have: [{ type: "address", value: START }], want: "account", route: ["address_to_asset", "asset_to_accounts"] },
    { title: "Reputation", question: "What is its reputation?", have: [{ type: "address", value: START }], want: "verdict", route: ["address_to_verdict"] },
  ],
};
const STAGE = { id: "plan", title: "Plan", phase: null, runs: "agent" as const, gate: "plan" as const, reviews: false, model: null };
const system = { kind: "system" as const, id: "engine" };
const startRun = (): void => {
  f.s.commit((_st, ids) => [{ type: "run.started", actor: person, payload: { run: ids.next("run"), pipeline: "default", pipeline_hash: "h", stages: [STAGE] } }]);
  f.s.commit((st) => [{ type: "gate.waiting", actor: system, run: st.run.id, payload: { gate: "plan" } }]);
};
/** The agent's plan proposed by the plan stage at the gate. */
const propose = (): Plan => {
  if (f.s.state.run.status === "none") startRun();
  f.s.commit((st, ids) => [{ type: "plan.proposed", actor: agent, run: st.run.id, stage: "plan", payload: { plan: buildPlan(ids.next("plan"), out, deps(), frame, null) as Plan } }]);
  return f.s.state.plan.current!;
};
const editOf = (plan: Plan, over: Partial<ExplorerEdit> = {}): ExplorerEdit => ({ ...prefillOf(plan, frame).edit, ...over });
/** The person's change: only the verdict route, and a waypoint. */
const changed = (plan: Plan): ExplorerEdit => editOf(plan, {
  goals: [{ kind: "type", type: "verdict" }],
  picks: [{ goal: "type:verdict", hops: ["address_to_verdict"] }, { goal: null, hops: ["address_to_wifi"] }],
});
const propo = (input: { edit: unknown; actor?: typeof person }) => proposeExplorerPlan(f.s, { edit: input.edit, actor: input.actor ?? person }, deps(), frame, null);
const count = (): number => f.s.entries().length;
const refused = (fn: () => void, message?: string | RegExp): void => {
  const before = count();
  try {
    fn();
    throw new Error("it was not refused");
  } catch (err) {
    expect(err).toBeInstanceOf(PlanRefused);
    if (message !== undefined) expect((err as Error).message).toMatch(message);
  }
  expect(count()).toBe(before);
};

test("proposeExplorerPlan writes one plan.proposed in the person's name, by the stage that proposed the last, and the fold shows it", () => {
  const prior = propose();
  const before = count();
  const plan = propo({ edit: changed(prior) });
  expect(count()).toBe(before + 1);
  const e = f.s.entries().at(-1)!;
  expect(e.type).toBe("plan.proposed");
  expect(e.actor).toEqual(person);
  expect(e.run).toBe(f.s.state.run.id);
  expect(e.stage).toBe("plan");
  expect(e.payload).toEqual({ plan });
  expect(plan.id).toBe("plan-2");
  expect(plan.explorer?.basis).toBe("plan-1");
  expect(plan.steps.map((s) => [s.id, s.pivot, s.from.value])).toEqual([["s1", "address_to_verdict", START], ["s2", "address_to_wifi", START]]);
  const s = f.s.state;
  expect(s.plan.current!.id).toBe("plan-2");
  expect(s.plan.status).toBe("proposed");
  expect(Object.values(s.plan.steps).map((x) => x.status)).toEqual(["pending", "pending"]);
  expect(s.run.waiting).toBe("plan");
  // replay == live, and the ledger verifies
  expect(fold(f.s.entries())).toEqual(f.s.state);
  expect(verifyCase(f.s.dir).ok).toBe(true);
});

test("every refusal writes nothing", () => {
  // no run
  refused(() => propo({ edit: {} }), /no run in progress/);
  const prior = propose();
  const good = changed(prior);
  refused(() => propo({ edit: good, actor: agent as never }), /only a person/);
  refused(() => propo({ edit: { ...good, basis: "plan-9" } }), "a newer plan arrived; review it before editing");
  refused(() => propo({ edit: { ...good, picks: [] } }), "pick at least one route or hop");
  refused(() => propo({ edit: { ...good, picks: [{ goal: "type:verdict", hops: ["no_such_pivot"] }] } }), "pick 1: there is no pivot no_such_pivot");
  refused(() => propo({ edit: { ...good, starts: [{ type: "address", column: null, value: "x" }] } }), /is not an address/);
  refused(() => propo({ edit: "nonsense" }), /not in the shape/);
  // not at the gate: the plan is accepted
  acceptPlan(f.s, { actor: person, budgets: { s3: 1 } }, gateDeps());
  refused(() => propo({ edit: good }), /not waiting at the plan gate|no proposed plan/);
});

test("a plan the stage proposed since is not the one the explorer was drawn from", () => {
  const prior = propose();
  const edit = changed(prior);
  propose();
  refused(() => propo({ edit }), "a newer plan arrived; review it before editing");
});

test("a probe child is refused, and its code-passed plan gate is the one it had", () => {
  const wb = Workbench.open(join(dir, "wb-probe"), { onError: () => {} });
  try {
    const link = { parent: "CASE-99", run: "run-1", stage: "probe", attempt: 1, loop: "investigation", input_hash: "a".repeat(64), depth: 1, floor: "TLP:GREEN" as const };
    const mark = { improve: "CASE-99", origin: "b".repeat(64), probe: "base/T1", candidate: "base", task: "T1", plan_gate: "accept" as const, max_lookups: 4, max_tokens: 100000 };
    const s = wb.createCase({ title: "p", asked: "a", why: "w", starting: [{ type: "address", value: START }], window: WINDOW, objective: null, marking: "TLP:GREEN" }, system, { loop: "investigation", link, probe: mark });
    s.commit((_st, ids) => [{ type: "run.started", actor: system, payload: { run: ids.next("run"), pipeline: "investigation", pipeline_hash: "h", stages: [STAGE] } }]);
    s.commit((st) => [{ type: "gate.waiting", actor: system, run: st.run.id, payload: { gate: "plan" } }]);
    s.commit((st, ids) => [{ type: "plan.proposed", actor: agent, run: st.run.id, stage: "plan", payload: { plan: buildPlan(ids.next("plan"), out, deps(), frame, null) as Plan } }]);
    const edit = changed(s.state.plan.current!);
    const before = s.entries().length;
    expect(() => proposeExplorerPlan(s, { edit, actor: person }, deps(), frame, null)).toThrow(/probe child/);
    expect(() => acceptExplorerPlan(s, { edit, actor: person }, deps(), frame, null, gateDeps())).toThrow(/probe child/);
    expect(s.entries().length).toBe(before);
    // the probe's own gate still passes through probeAcceptPlan alone
    expect(probeAcceptPlan(s)).toBe(true);
    expect(s.entries().slice(before).every((e) => e.actor.kind === "system" && e.actor.id === "improve-probe")).toBe(true);
    expect(s.state.skipped).toEqual([]);
  } finally { wb.close(); }
});

test("the person then accepts the new plan with today's accept_plan: a budget for a non-free step, none for a free one", () => {
  const prior = propose();
  const plan = propo({ edit: changed(prior) });
  const paid = plan.steps.find((s) => !s.free)!;
  const free = plan.steps.find((s) => s.free)!;
  expect(() => acceptPlan(f.s, { actor: person, budgets: { [free.id]: 1 } }, gateDeps())).toThrow(PlanRefused);
  acceptPlan(f.s, { actor: person, budgets: { [paid.id]: 3 } }, gateDeps());
  expect(f.s.state.plan.status).toBe("accepted");
  expect(f.s.state.plan.budgets).toEqual({ [paid.id]: 3 });
  expect(f.s.state.plan.accepted_steps).toEqual(plan.steps.map((s) => s.id));
  expect(f.s.state.plan.current!.id).toBe("plan-2");
  expect(verifyCase(f.s.dir).ok).toBe(true);
});

test("acceptExplorerPlan writes the plan, its acceptance, the lanes and the gate in one commit by the person; budgets are by pivot", () => {
  const prior = propose();
  const before = count();
  acceptExplorerPlan(f.s, { edit: changed(prior), budgets: { address_to_verdict: 3 }, actor: person }, deps(), frame, null, gateDeps());
  const added = f.s.entries().slice(before);
  expect(added.map((e) => e.type)).toEqual(["plan.proposed", "plan.accepted", "lane.created", "lane.created", "gate.passed"]);
  expect(added.every((e) => e.actor.kind === "human" && e.actor.id === person.id)).toBe(true);
  expect(new Set(added.map((e) => e.ts)).size).toBe(1);
  expect(added[1]!.payload).toEqual({ plan: "plan-2", steps: ["s1", "s2"], budgets: { s1: 3 } });
  expect(f.s.state.plan.status).toBe("accepted");
  expect(f.s.state.run.waiting).toBeNull();
  expect(fold(f.s.entries())).toEqual(f.s.state);
  expect(verifyCase(f.s.dir).ok).toBe(true);
});

test("acceptExplorerPlan keeps acceptPlan's rules: a budget for a free or an absent pivot, a person only, a stale basis; each writes nothing", () => {
  const prior = propose();
  const edit = changed(prior);
  const go = (over: Partial<Parameters<typeof acceptExplorerPlan>[1]>) => () => acceptExplorerPlan(f.s, { edit, actor: person, ...over }, deps(), frame, null, gateDeps());
  refused(go({ budgets: { address_to_wifi: 1 } }), "step s2 is free and needs no budget");
  refused(go({ budgets: { address_to_asset: 1 } }), /not a lookup of the plan/);
  refused(go({ budgets: { address_to_verdict: 0 } }), /above zero/);
  refused(go({ actor: agent as never }), /only a person/);
  refused(go({ edit: { ...edit, basis: "plan-7" } }), "a newer plan arrived; review it before editing");
  // a seat or a note at a gate that names no seats
  refused(go({ seat: "soc-l2" }), /names no seats/);
});
