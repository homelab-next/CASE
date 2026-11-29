import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import type { Json } from "../../../src/core/canonical";
import { PROBE_ACTOR, probeAcceptPlan } from "../../../src/pipeline/plans";
import { proposeProfilePlan } from "../../../src/pipeline/plans";
import { ENGINE, healthPipeline, makeRoot, ofType, person, rig, WINDOW } from "./rig";
import type { Rig } from "./rig";

let root: ReturnType<typeof makeRoot>;
const open: Rig[] = [];
beforeAll(() => { root = makeRoot(); });
afterAll(() => root.close());
afterEach(() => {
  for (const r of open.splice(0)) {
    try { expect(r.s.state.skipped).toEqual([]); } finally { r.close(); }
  }
});
const make = (over: Parameters<typeof rig>[1] = {}): Rig => { const r = rig(root.root, over); open.push(r); return r; };

test("profile proposes, in code, one sub-goal per source and one step per profile pivot from the source, with the registry's free and costly, and waits at the plan gate", async () => {
  const r = make();
  r.engine.start(person);
  const sum = await r.engine.advance();
  expect(sum).toMatchObject({ status: "waiting", waiting: "plan" });
  const proposed = ofType(r.s, "plan.proposed");
  expect(proposed).toHaveLength(1);
  expect(proposed[0]!.actor).toEqual(ENGINE);
  expect(proposed[0]!.stage).toBe("profile");
  const plan = proposed[0]!.payload.plan;
  expect(plan.window).toEqual(WINDOW);
  expect(plan.subgoals.map((g) => [g.id, g.title, g.steps])).toEqual([["g1", "Profile Web proxy", ["s1"]], ["g2", "Profile Wireless", ["s2"]]]);
  expect(plan.steps.map((s) => ({ id: s.id, pivot: s.pivot, source: s.source, from: s.from, to: s.to, free: s.free, weight: s.weight, needs_window: s.needs_window, estimate: s.estimate, window: s.window }))).toEqual([
    { id: "s1", pivot: "proxy_profile_hourly", source: "proxy", from: { type: "source", value: "proxy" }, to: "source", free: false, weight: 5, needs_window: true, estimate: null, window: WINDOW },
    { id: "s2", pivot: "wifi_profile_hourly", source: "wifi", from: { type: "source", value: "wifi" }, to: "source", free: true, weight: 0, needs_window: true, estimate: null, window: WINDOW },
  ]);
  // every step carries the pins the planner's steps carry
  for (const s of plan.steps) expect(s.pins).toMatch(/^[0-9a-f]{64}$/);
  // code proposed; nothing was accepted, no gate passed, no query issued, no model asked
  expect(ofType(r.s, "plan.accepted")).toEqual([]);
  expect(ofType(r.s, "gate.passed")).toEqual([]);
  expect(ofType(r.s, "query.issued")).toEqual([]);
  expect(ofType(r.s, "model.request")).toEqual([]);
  const finished = ofType(r.s, "stage.finished").filter((e) => e.payload.stage === "profile");
  expect(finished.map((e) => e.payload.outcome)).toEqual(["pass"]);
});

test("proposeProfilePlan builds the same plan as the stage, from the registry, and says why it cannot", () => {
  const r = make();
  const spec = { sources: ["proxy", "wifi"], pivots: ["proxy_profile_hourly", "wifi_profile_hourly"] };
  const built = proposeProfilePlan("plan-9", spec, r.deps, { window: WINDOW }, null);
  expect("errors" in built).toBe(false);
  if (!("errors" in built)) expect(built.steps.map((s) => s.pivot)).toEqual(["proxy_profile_hourly", "wifi_profile_hourly"]);
  // "all": every source with a profile pivot, in id order
  const all = proposeProfilePlan("plan-9", { sources: "all", pivots: spec.pivots }, r.deps, { window: WINDOW }, null);
  if (!("errors" in all)) expect(all.subgoals.map((g) => g.title)).toEqual(["Profile Web proxy", "Profile Wireless"]);
  else throw new Error(all.errors.join("; "));
  expect(proposeProfilePlan("p", { sources: ["proxy", "assets"], pivots: spec.pivots }, r.deps, { window: WINDOW }, null)).toEqual({ errors: ["the source assets has no profile pivot"] });
  expect(proposeProfilePlan("p", { sources: ["nope"], pivots: spec.pivots }, r.deps, { window: WINDOW }, null)).toEqual({ errors: ["there is no source nope"] });
  expect(proposeProfilePlan("p", { sources: ["proxy"], pivots: ["nope_profile"] }, r.deps, { window: WINDOW }, null)).toEqual({ errors: ["there is no pivot nope_profile"] });
  expect(proposeProfilePlan("p", { sources: ["assets"], pivots: ["address_to_asset"] }, r.deps, { window: WINDOW }, null)).toEqual({ errors: ["the pivot address_to_asset is not a profile pivot: it does not go from a source to a source"] });
  expect(proposeProfilePlan("p", spec, r.deps, { window: { from: null, to: WINDOW.to } }, null)).toEqual({ errors: ["a profile runs over a bounded window; the case's window is open"] });
});

test("a named source with no profile pivot stalls the stage with the sentence, and nothing is proposed", async () => {
  const r = make({ pipeline: healthPipeline(root.root, { profile: { profile: { sources: ["proxy", "assets"], pivots: ["proxy_profile_hourly"] } as Json } }) });
  r.engine.start(person);
  const sum = await r.engine.advance();
  expect(sum.status).toBe("paused");
  expect(sum.pause_reason).toBe("Profile: the source assets has no profile pivot");
  expect(ofType(r.s, "plan.proposed")).toEqual([]);
});

test("a person accepts every step with a budget for the costly one: research runs both, and the only gate passed is the person's", async () => {
  const r = make();
  r.engine.start(person);
  await r.engine.advance();
  r.engine.acceptPlan({ actor: person, budgets: { s1: 1000 } });
  const sum = await r.engine.advance();
  expect(sum).toMatchObject({ status: "finished", outcome: "completed" });
  const steps = r.s.state.plan.steps;
  expect([steps.s1!.status, steps.s2!.status]).toEqual(["answered", "answered"]);
  const gates = ofType(r.s, "gate.passed");
  expect(gates.map((e) => [e.actor, e.payload.gate])).toEqual([[person, "plan"]]);
  expect(ofType(r.s, "plan.accepted").map((e) => e.actor)).toEqual([person]);
  // the profile queries were the runner's: issued, then a result, each a lookup of its step
  const issued = ofType(r.s, "query.issued").filter((e) => e.payload.purpose === "result");
  expect(issued.map((e) => e.payload.step).sort()).toEqual(["s1", "s2"]);
});

test("a probe child: improve-probe accepts the free steps only, the run completes, and code passes no gate but that one", async () => {
  const r = make({ probe: true });
  r.engine.start(ENGINE);
  let sum = await r.engine.advance();
  expect(sum).toMatchObject({ status: "waiting", waiting: "plan" });
  expect(probeAcceptPlan(r.s)).toBe(true);
  sum = await r.engine.advance();
  expect(sum).toMatchObject({ status: "finished", outcome: "completed" });
  const accepted = ofType(r.s, "plan.accepted");
  expect(accepted.map((e) => [e.actor, e.payload.steps, e.payload.budgets])).toEqual([[PROBE_ACTOR, ["s2"], {}]]);
  expect(ofType(r.s, "gate.passed").map((e) => [e.actor, e.payload.gate])).toEqual([[PROBE_ACTOR, "plan"]]);
  // the costly step never ran; the free one did
  expect(ofType(r.s, "query.issued").map((e) => e.payload.step)).toEqual(["s2"]);
  expect(r.s.state.plan.steps.s1!.status).toBe("pending");
  // probeVeto skipped nothing (afterEach checks skipped is empty), and no entry is by an actor other than the engine, improve-probe, the runner and the researcher
  const actors = new Set(r.s.entries().map((e) => `${e.actor.kind}:${e.actor.id}`));
  expect([...actors].filter((a) => !a.startsWith("agent:researcher-")).sort()).toEqual(["system:engine", "system:improve-probe", "system:runner"]);
});
