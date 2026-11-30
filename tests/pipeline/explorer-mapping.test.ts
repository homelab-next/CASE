// Slice 19, task 2: the plan <-> explorer mapping. prefillOf derives the explorer from the proposed plan; planFromEdit builds the plan from
// what a person's explorer holds, from identifiers alone, and refuses what the registry's route finder does not offer.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VERSION } from "pivot/version";
import type { ExplorerEdit } from "../../src/core/explorer";
import type { Plan } from "../../src/core/types";
import { loadConfig } from "../../src/modules/config";
import { DEFAULT_LIMITS } from "../../src/modules/seeker";
import { buildPlan } from "../../src/pipeline/plans";
import type { PlanOutput } from "../../src/pipeline/plans";
import { planFromEdit, prefillOf } from "../../src/pipeline/explorer";
import { fixture, START, WINDOW } from "../helpers/tools-fixture";
import type { Fixture } from "../helpers/tools-fixture";

let f: Fixture;
let dir: string;
beforeEach(() => { f = fixture(false); dir = mkdtempSync(join(tmpdir(), "explorer-map-")); });
afterEach(() => { f.close(); rmSync(dir, { recursive: true, force: true }); });

const deps = () => ({ registry: f.sample.registry, seeker: f.sample.seeker, config: loadConfig({ env: {}, home: dir, repoRoot: dir }), runner: f.sample.deps });
const frame = { window: WINDOW, limits: DEFAULT_LIMITS };
const out: PlanOutput = {
  goal: "who is behind the address",
  subgoals: [
    { title: "Is it internal", question: "Which accounts use it?", have: [{ type: "address", value: START }], want: "account", route: ["address_to_asset", "asset_to_accounts"] },
    { title: "Reputation", question: "What is its reputation?", have: [{ type: "address", value: START }], want: "verdict", route: ["address_to_verdict"] },
  ],
};
const planOf = (o: PlanOutput = out, limits = DEFAULT_LIMITS): Plan => {
  const p = buildPlan("plan-1", o, deps(), { window: WINDOW, limits }, null);
  if ("errors" in p) throw new Error(p.errors.join("; "));
  return p;
};
const edit = (over: Partial<ExplorerEdit> = {}): ExplorerEdit => ({
  basis: "plan-1", starts: [{ type: "address", column: null, value: START }],
  goals: [{ kind: "type", type: "account" }, { kind: "type", type: "verdict" }],
  picks: [{ goal: "type:account", hops: ["address_to_asset", "asset_to_accounts"] }, { goal: "type:verdict", hops: ["address_to_verdict"] }], ...over,
});
const build = (e: unknown, prior: Plan = planOf()): Plan | { errors: string[] } => planFromEdit("plan-2", e, prior, deps(), frame, null);
const ok = (r: Plan | { errors: string[] }): Plan => {
  if ("errors" in r) throw new Error(r.errors.join("; "));
  return r;
};
const errs = (r: Plan | { errors: string[] }): string[] => ("errors" in r ? r.errors : []);
/** The steps with what the explorer adds (via) and the id left out of the comparison of two plans. */
const core = (p: Plan) => p.steps.map(({ via: _via, ...s }) => s);

test("prefill: starts are the distinct values the sub-goals begin from, goals their wanted types, picks their routes", () => {
  const p = prefillOf(planOf(), frame);
  expect(p.plan).toBe("plan-1");
  expect(p.edit).toEqual({
    basis: "plan-1", starts: [{ type: "address", column: null, value: START }],
    goals: [{ kind: "type", type: "account" }, { kind: "type", type: "verdict" }],
    picks: [{ goal: "type:account", hops: ["address_to_asset", "asset_to_accounts"] }, { goal: "type:verdict", hops: ["address_to_verdict"] }],
  });
  expect(p.agent_picks).toEqual(p.edit.picks);
  expect(p.opaque).toEqual([]);
  expect(p.window).toEqual(WINDOW);
  expect(p.limits).toEqual({ max_hops: DEFAULT_LIMITS.max_hops, max_routes: 20, max_weight: DEFAULT_LIMITS.max_weight, allow_unconfirmed: DEFAULT_LIMITS.allow_unconfirmed });
});

test("prefill: two sub-goals with different starting values of one type keep both starts and say which each pick takes", () => {
  const second = "198.51.100.78";
  const o: PlanOutput = { goal: "g", subgoals: [
    { ...out.subgoals[1]!, have: [{ type: "address", value: START }] },
    { ...out.subgoals[1]!, title: "Again", have: [{ type: "address", value: second }] },
  ] };
  const p = prefillOf(planOf(o), frame);
  expect(p.edit.starts.map((s) => s.value)).toEqual([START, second]);
  expect(p.edit.goals).toEqual([{ kind: "type", type: "verdict" }]);
  expect(p.edit.picks).toEqual([{ goal: "type:verdict", hops: ["address_to_verdict"], value: START }, { goal: "type:verdict", hops: ["address_to_verdict"], value: second }]);
});

test("prefill: a playbook sub-goal is opaque and gives no start, goal or pick", () => {
  const pb: PlanOutput = { goal: "g", subgoals: [{ title: "Triage", question: "What is it?", have: [{ type: "address", value: START }], want: "asset", route: [], playbook: "address-triage" }] };
  const p = prefillOf(planOf(pb, { ...DEFAULT_LIMITS, allow_unconfirmed: true }), frame);
  expect(p.opaque).toEqual([{ subgoal: "g1", title: "Triage", playbook: "address-triage" }]);
  expect(p.edit).toEqual({ basis: "plan-1", starts: [], goals: [], picks: [] });
});

test("an unchanged explorer builds the same steps as the agent's plan; only the id, the explorer note and via differ", () => {
  const prior = planOf();
  const made = ok(build(prefillOf(prior, frame).edit, prior));
  expect(made.id).toBe("plan-2");
  expect(core(made)).toEqual(core(prior));
  expect(made.subgoals).toEqual(prior.subgoals);
  expect(made.goal).toBe(prior.goal);
  expect(made.window).toEqual(prior.window);
  expect(made.explorer).toMatchObject({ format: "path-plan", version: 1, path_version: VERSION, basis: "plan-1", goals: ["type:account", "type:verdict"] });
  expect(made.explorer!.starts).toEqual([{ key: "type:address", type: "address", column: null, value: START }]);
  expect(made.explorer!.summary).toMatchObject({ goals_committed: 2, lookups: 3, gated_hops: 1, highest_cost: "L" });
  // via comes from the registry's notes, on every step
  expect(made.steps.map((s) => s.via)).toEqual([
    { in: ["assets.assets.address"], out: ["assets.assets.asset"], evidence: "verified", cost_class: "free", gate: [] },
    { in: ["signins.signins.host"], out: ["signins.signins.account"], evidence: "api-model", cost_class: "free", gate: [] },
    { in: [], out: ["reputation.lookup.verdict"], evidence: "api-model", cost_class: "L", gate: ["costly"] },
  ]);
  expect(made.steps[2]!.free).toBe(false);
});

test("the sub-goal titles come from the prior plan's sub-goal with the same wanted type, else a sentence naming the goal", () => {
  const made = ok(build(edit({
    starts: [{ type: "address", column: null, value: START }, { type: "domain", column: null, value: "evil.example.org" }],
    goals: [{ kind: "type", type: "verdict" }, { kind: "type", type: "address" }],
    picks: [{ goal: "type:verdict", hops: ["address_to_verdict"] }, { goal: "type:address", hops: ["domain_to_clients"] }],
  })));
  expect(made.subgoals.map((g) => g.title)).toEqual(["Reputation", "Reach address"]);
  expect(made.subgoals[1]!.question).toBe("What can be found for address from address, domain?");
  expect(made.steps.map((s) => [s.pivot, s.from.type, s.from.value])).toEqual([["address_to_verdict", "address", START], ["domain_to_clients", "domain", "evil.example.org"]]);
});

test("a column start takes its column's type; a column goal is reached by a route that finds the column", () => {
  const made = ok(build(edit({
    starts: [{ type: null, column: "assets.assets.address", value: START }],
    goals: [{ kind: "column", column: "signins.signins.account" }],
    picks: [{ goal: "column:signins.signins.account", hops: ["address_to_asset", "asset_to_accounts"] }],
  })));
  expect(made.steps.map((s) => [s.pivot, s.from.value])).toEqual([["address_to_asset", START], ["asset_to_accounts", ""]]);
  expect(made.explorer!.starts).toEqual([{ key: "column:assets.assets.address", type: "address", column: "assets.assets.address", value: START }]);
  expect(made.explorer!.goals).toEqual(["column:signins.signins.account"]);
});

test("a start no pick uses is allowed and recorded; the person's waypoint becomes a step of its own sub-goal", () => {
  const made = ok(build(edit({
    starts: [{ type: "address", column: null, value: START }, { type: "domain", column: null, value: "evil.example.org" }],
    goals: [{ kind: "type", type: "verdict" }],
    picks: [{ goal: "type:verdict", hops: ["address_to_verdict"] }, { goal: null, hops: ["address_to_wifi"] }],
  })));
  expect(made.steps.map((s) => [s.id, s.subgoal, s.pivot, s.from.value])).toEqual([["s1", "g1", "address_to_verdict", START], ["s2", "g2", "address_to_wifi", START]]);
  expect(made.subgoals[1]).toMatchObject({ id: "g2", title: "Look up address_to_wifi", steps: ["s2"] });
  expect(made.subgoals[1]!.question).toBe("What does address_to_wifi find from address?");
  expect(made.explorer!.starts.map((s) => s.key)).toEqual(["type:address", "type:domain"]);
  // a waypoint from a type only an earlier hop reaches starts from what that step finds
  const chained = ok(build(edit({ goals: [{ kind: "type", type: "account" }], picks: [{ goal: "type:account", hops: ["address_to_asset", "asset_to_accounts"] }, { goal: null, hops: ["account_to_signin_addresses"] }] })));
  expect(chained.steps.map((s) => [s.pivot, s.from.value])).toEqual([["address_to_asset", START], ["asset_to_accounts", ""], ["account_to_signin_addresses", ""]]);
});

test("a pick pins which start's value its first hop takes", () => {
  const other = "198.51.100.78";
  const made = ok(build(edit({
    starts: [{ type: "address", column: null, value: START }, { type: "address", column: null, value: other }],
    goals: [{ kind: "type", type: "verdict" }],
    picks: [{ goal: "type:verdict", hops: ["address_to_verdict"], value: other }, { goal: "type:verdict", hops: ["address_to_verdict"] }],
  })));
  expect(made.steps.map((s) => s.from.value)).toEqual([other, START]);
});

test("every refusal is a sentence naming the pick", () => {
  const one = (e: unknown): string => {
    const r = errs(build(e));
    expect(r.length).toBeGreaterThan(0);
    return r.join("; ");
  };
  expect(one(edit({ picks: [{ goal: "type:verdict", hops: ["address_to_verdict", "asset_to_accounts"] }] }))).toContain("pick 1");
  expect(one(edit({ picks: [{ goal: "type:account", hops: ["address_to_verdict"] }] }))).toMatch(/pick 1: .*address_to_verdict.*account/);
  expect(one(edit({ starts: [{ type: "address", column: null, value: "not-an-address" }] }))).toBe(`start 1: "not-an-address" is not an address`);
  expect(one(edit({ starts: [{ type: "address", column: null, value: "" }] }))).toBe("start 1: a start needs a value");
  expect(one(edit({ starts: [{ type: null, column: "nope.nope.nope", value: START }] }))).toBe("start 1: there is no column nope.nope.nope");
  expect(one(edit({ starts: [{ type: "nope", column: null, value: START }] }))).toBe("start 1: there is no type nope");
  expect(one(edit({ picks: [] }))).toBe("pick at least one route or hop");
  expect(one(edit({ picks: [{ goal: "type:account", hops: ["no_such_pivot"] }] }))).toBe("pick 1: there is no pivot no_such_pivot");
  expect(one(edit({ picks: [{ goal: "type:host", hops: ["address_to_wifi"] }] }))).toBe("pick 1: the goal type:host is not one of the goals");
  expect(one(edit({ picks: [{ goal: "type:account", hops: [] }] }))).toBe("pick 1: it has no hop");
  expect(one(edit({ picks: [{ goal: null, hops: ["asset_to_accounts"] }] }))).toBe("pick 1: asset_to_accounts takes an asset, which the plan does not have");
  expect(one({ nonsense: true })).toContain("not in the shape");
  expect(one(edit({ basis: "plan-9" }))).toBe("the explorer was built on plan-9, not on the plan being edited (plan-1)");
});

test("a route past its own goal, or through an unconfirmed source the frame rules out, is not offered", () => {
  const r = errs(build(edit({ goals: [{ kind: "type", type: "asset" }], picks: [{ goal: "type:asset", hops: ["address_to_asset", "asset_to_accounts"] }] })));
  expect(r.join("; ")).toMatch(/pick 1: .*goes past/);
  const u = errs(build(edit({ goals: [{ kind: "type", type: "asset" }], picks: [{ goal: "type:asset", hops: ["address_to_asset_by_lease"] }] })));
  expect(u.join("; ")).toContain("pick 1");
  expect(u.join("; ")).toContain("unconfirmed");
});

test("limits of the frame reach the route finder: a route heavier than max_weight is not offered", () => {
  const prior = planOf();
  const r = planFromEdit("plan-2", prefillOf(prior, frame).edit, prior, deps(), { window: WINDOW, limits: { ...DEFAULT_LIMITS, max_weight: 1 } }, null);
  expect(errs(r).join("; ")).toMatch(/pick 2: .*address_to_verdict/);
});
