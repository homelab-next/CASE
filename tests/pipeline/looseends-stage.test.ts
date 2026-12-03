// CTI flow, task 3: the loose-ends stage on the scripted provider, in the real engine (the stack layout's cti-rollup-3 loop). Code lists, prices and ranks the dead ends; a model may only pick among them by ref; code cuts
// the pick and decides; the stage has no tool and runs no lookup; a pick sends the run to Plan (the plan gate stays). Nothing here calls a real model.
import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Json } from "../../src/core/canonical";
import { looseEnds, looseInputProblem, LOOSE_PREFIX } from "../../src/core/looseends";
import type { LooseInput } from "../../src/core/looseends";
import type { Actor } from "../../src/core/types";
import type { StageRunner } from "../../src/pipeline/engine";
import { researchRunner } from "../../src/pipeline/stages/research";
import { card } from "../helpers/entries";
import { FRAME, G1, G2, planOut, say } from "../helpers/flow-rig";
import { human, LAYOUT, LOOP, looseRig } from "../helpers/loose-rig";
import type { LooseRig } from "../helpers/loose-rig";

const ENGINE: Actor = { kind: "system", id: "engine" };
let rig: LooseRig | null = null;
afterEach(() => { rig?.close(); rig = null; });

const hyp = (id: string) => ({ id, statement: `statement ${id}`, assumptions: [], would_confirm: "c", would_refute: "r" });
/** g1 tests H1 and g2 tests H2; g2's costly step s3 is blocked while no budget is given. */
const PLAN = (from = "192.0.2.17"): Record<string, unknown> => {
  const p = planOut(from, { hypotheses: [hyp("H1"), hyp("H2")] }, { tests: ["H1"] }) as { subgoals: Record<string, unknown>[] };
  p.subgoals[1]!.tests = ["H2"];
  return p;
};
const CAPS = (over: Record<string, number> = {}): Json => ({ replans: 0, loose_ends_passes: 1, loose_ends_per_pass: 3, senior_data_requests: 1, adversarial_routebacks: 3, total_backedges: 5, parallel_analysts: 2, token_budget: 600000, soft_budget_fraction: 0.8, ...over });
/** The research stage, then a card of the given extracted values (the sample's sources have no extract rules). */
const injecting = (values: string[]): StageRunner => async (env) => {
  const end = await researchRunner(env);
  env.session.commit((s, ids) => [{
    type: "card.created", actor: ENGINE, run: s.run.id, stage: env.stage.id,
    payload: { card: card(ids.next("card"), { marking: "TLP:GREEN", made_by: "system", extracted: values.map((value, row) => ({ type: "address", value, column: "c", rule: "r", row, by: "code" as const })) }) },
  }]);
  return end;
};
const scripts = (loose: ReturnType<typeof say>[], extra: Record<string, ReturnType<typeof say>[]> = {}) => ({
  orchestrator: [say(FRAME)], planner: [say(PLAN()), say(PLAN("192.0.2.18")), say(PLAN("192.0.2.19"))], "researcher-g1": [...G1, ...G1, ...G1], "researcher-g2": [...G2, ...G2, ...G2], "loose-ends-analyst": loose, ...extra,
});
const open = (loose: ReturnType<typeof say>[], opts: Parameters<typeof looseRig>[1] = {}, extra: Record<string, ReturnType<typeof say>[]> = {}): LooseRig => {
  rig = looseRig(scripts(loose, extra), { flow: { caps: CAPS() }, context: 32768, ...opts });
  rig.engine.start(human);
  return rig;
};
/** To the plan gate, a person accepts (no budget for the costly step unless given), and on to wherever the run stops. */
async function drive(r: LooseRig, budgets: Record<string, number> = {}) {
  await r.engine.advance();
  r.engine.acceptPlan({ actor: human, budgets });
  return r.engine.advance();
}
const assessed = (r: LooseRig) => r.ofType("looseends.assessed");
/** The one assessment a run so far holds (the count is asserted first, so a missing one fails as a wrong count). */
const only = (r: LooseRig) => { expect(assessed(r)).toHaveLength(1); return assessed(r)[0]!; };
const loose = (r: LooseRig) => r.ofType("stage.finished").filter((e) => e.payload.stage === "loose-ends");
const asks = (r: LooseRig) => r.ofType("model.request").filter((e) => e.actor.kind === "agent" && e.actor.id === "loose-ends-analyst");
const pick = (refs: unknown[], why = "w") => say({ pick: refs, why });
const A = "blocked:s3";
const V = (n: number) => `value:address:192.0.2.${n}`;

test("no candidate: the stage passes at once, one looseends.assessed with empty lists, no model call and no lookup", async () => {
  const r = open([], { runners: { research: injecting([]) } });
  await drive(r, { s3: 1 });
  expect(assessed(r)).toHaveLength(1);
  const e = only(r);
  expect(e.actor).toEqual(ENGINE);
  expect(e.stage).toBe("loose-ends");
  expect(e.payload).toMatchObject({ candidates: [], pursued: [], dropped: [] });
  expect(Object.keys(e.payload).sort()).toEqual(["candidates", "dropped", "inputs", "pursued"]);
  expect(looseInputProblem(e.payload.inputs)).toBeNull();
  expect(loose(r).map((x) => [x.payload.outcome, x.payload.reason])).toEqual([["pass", null]]);
  expect(asks(r)).toHaveLength(0);
});

test("one fixture: a blocked step and a value no query was bound to, ranked and priced; a pick of both finishes fail with LOOSE_PREFIX and on_fail plan, and the planner's pack lists the picked values", async () => {
  const r = open([pick([A, V(50)])], { runners: { research: injecting(["192.0.2.50"]) } });
  const sum = await drive(r);
  expect(r.deps.loops!.current(LOOP)!.pipeline.stages.find((s) => s.role === "loose-ends")!.on_fail).toBe("plan");
  const a = only(r);
  expect(a.payload.candidates).toEqual([A, V(50)]);
  expect(a.payload.pursued).toEqual([A, V(50)]);
  expect(a.payload.dropped).toEqual([]);
  expect(a.payload.refused).toBeUndefined();
  const input = a.payload.inputs as unknown as LooseInput;
  expect(looseEnds(input).candidates.map((c) => c.ref)).toEqual([A, V(50)]);
  expect(input.values.map((v) => [v.value, v.visited, v.discarded, v.starting])).toEqual([["192.0.2.50", false, false, false]]);
  const done = loose(r);
  expect(done).toHaveLength(1);
  expect(done[0]!.payload.outcome).toBe("fail");
  expect(done[0]!.payload.reason!.startsWith(LOOSE_PREFIX)).toBe(true);
  expect(r.ofType("stage.sent_back").map((x) => `${x.payload.from}>${x.payload.to}`)).toEqual(["loose-ends>plan"]);
  // the plan stage ran again and waits at its gate for a person
  expect(sum).toMatchObject({ status: "waiting", waiting: "plan" });
  const planner = r.ofType("model.request").filter((x) => x.actor.kind === "agent" && x.actor.id === "planner");
  expect(planner).toHaveLength(2);
  expect(planner[0]!.payload.pack.map((i) => i.id)).not.toContain("loose-ends");
  expect(planner[1]!.payload.pack.map((i) => i.id)).toContain("loose-ends");
  const text = (JSON.parse(r.s.blobs.text(planner[1]!.payload.messages.blob)) as { messages: { content: string }[] }).messages.map((m) => m.content).join("\n");
  expect(text).toContain("## Loose ends to follow");
  expect(text).toContain("192.0.2.50");
  expect(text).toContain("step s3");
});

test("the stage has no tool and runs no lookup", async () => {
  const r = open([pick([A])], { runners: { research: injecting(["192.0.2.50"]) } });
  await drive(r);
  const stage = r.deps.loops!.current(LOOP)!.pipeline.stages.find((s) => s.role === "loose-ends")!;
  expect(stage.tools).toEqual([]);
  const mine = r.entries().filter((e) => e.stage === "loose-ends");
  expect(mine.filter((e) => ["query.issued", "tool.called", "step.started", "card.created"].includes(e.type))).toEqual([]);
});

test("a pick naming a ref that is not a candidate is refused: the stage asks once more, then passes with nothing pursued and records the refusal", async () => {
  const r = open([pick(["goal:g9"]), pick(["goal:g9"])], { runners: { research: injecting(["192.0.2.50"]) } });
  await drive(r);
  expect(asks(r)).toHaveLength(2);
  expect(only(r).payload).toMatchObject({ candidates: [A, V(50)], pursued: [], refused: ["goal:g9"] });
  expect(loose(r).map((x) => x.payload.outcome)).toEqual(["pass"]);
  expect(r.ofType("stage.sent_back")).toEqual([]);
});

test("every alias is refused: a case change, padding, a trailing dot, a duplicate; a corrected second answer is followed and records no refusal", async () => {
  for (const bad of [["Blocked:s3"], [" blocked:s3"], ["blocked:s3."], [A, A]]) {
    const r = open([pick(bad), pick(bad)], { runners: { research: injecting(["192.0.2.50"]) } });
    await drive(r);
    expect(only(r).payload.pursued).toEqual([]);
    expect(only(r).payload.refused!.length).toBeGreaterThan(0);
    r.close();
    rig = null;
  }
  const r = open([pick(["goal:g9"]), pick([V(50)])], { runners: { research: injecting(["192.0.2.50"]) } });
  await drive(r);
  expect(asks(r)).toHaveLength(2);
  expect(only(r).payload.pursued).toEqual([V(50)]);
  expect(only(r).payload.refused).toBeUndefined();
});

test("loose_ends_per_pass 3: a pick of 3 is followed whole, a pick of 4 is cut to the first 3 by code", async () => {
  const values = ["192.0.2.50", "192.0.2.51", "192.0.2.52"];
  const four = open([pick([V(50), V(51), V(52), A])], { runners: { research: injecting(values) } });
  await drive(four);
  expect(only(four).payload.candidates).toEqual([A, V(50), V(51), V(52)]);
  expect(only(four).payload.pursued).toEqual([V(50), V(51), V(52)]);
  four.close();
  rig = null;
  const three = open([pick([V(50), V(51), V(52)])], { runners: { research: injecting(values) } });
  await drive(three);
  expect(only(three).payload.pursued).toEqual([V(50), V(51), V(52)]);
});

test("a second pass, with the loop's loose_ends_passes used, passes at once: skipped, no model call", async () => {
  const r = open([pick([A])], { runners: { research: injecting(["192.0.2.50"]) } });
  expect(await drive(r)).toMatchObject({ status: "waiting", waiting: "plan" });
  r.engine.acceptPlan({ actor: human, budgets: {} });
  await r.engine.advance();
  expect(loose(r).map((x) => [x.payload.outcome, (x.payload.reason ?? "").slice(0, 13)])).toEqual([["fail", LOOSE_PREFIX.slice(0, 13)], ["pass", "skipped: pass"]]);
  expect(assessed(r)).toHaveLength(2);
  expect(assessed(r)[1]!.payload).toEqual({ candidates: [], pursued: [], dropped: [], skipped: "passes" });
  expect(asks(r)).toHaveLength(1);
  expect(r.ofType("stage.sent_back")).toHaveLength(1);
});

test("loose_ends_passes 0: the first pass is skipped too", async () => {
  const r = open([pick([A])], { flow: { caps: CAPS({ loose_ends_passes: 0, total_backedges: 4 }) }, runners: { research: injecting(["192.0.2.50"]) } });
  await drive(r);
  expect(only(r).payload).toEqual({ candidates: [], pursued: [], dropped: [], skipped: "passes" });
  expect(asks(r)).toHaveLength(0);
});

test("past soft_budget_fraction of the token budget an optional stage passes at once, 'skipped: budget', with no model call; a stage the loop does not name optional does not", async () => {
  const spent = { ...say(FRAME), usage: { input: 500000, output: 0 } };
  const r = open([pick([A])], { runners: { research: injecting(["192.0.2.50"]) } }, { orchestrator: [spent] });
  await drive(r);
  expect(loose(r).map((x) => [x.payload.outcome, x.payload.reason])).toEqual([["pass", "skipped: budget"]]);
  expect(only(r).payload).toEqual({ candidates: [], pursued: [], dropped: [], skipped: "budget" });
  expect(asks(r)).toHaveLength(0);
  r.close();
  rig = null;
  const plain = open([pick([A])], { flow: { caps: CAPS(), optional: null }, runners: { research: injecting(["192.0.2.50"]) } }, { orchestrator: [spent] });
  await drive(plain);
  expect(asks(plain)).toHaveLength(1);
  expect(only(plain).payload.pursued).toEqual([A]);
});

const stageList = (): unknown[] => (Bun.YAML.parse(readFileSync(join(LAYOUT, "loops", `${LOOP}.yaml`), "utf8")) as { stages: unknown[] }).stages;
const inline = (over: Record<string, unknown>) => ({ id: "loose-ends", title: "Loose ends", order: 4, phase: "analysis", runs: "agent", role: "loose-ends", gate: null, reviews: false, tools: [], schema: "loose-ends-output", model: { provider: "scripted", model: "sample-run", effort: null }, on_pass: "assemble", on_fail: "plan", ...over });
const swapped = (over: Record<string, unknown>) => stageList().map((s) => (s === "loose-ends" ? inline(over) : s));

test("a loose-ends stage that runs a script has no model: the best ranked up to the cap are followed", async () => {
  const r = open([], { stages: swapped({ runs: "script", model: null, schema: null }), runners: { research: injecting(["192.0.2.50"]) } });
  await drive(r);
  expect(asks(r)).toHaveLength(0);
  expect(only(r).payload.pursued).toEqual([A, V(50)]);
  expect(loose(r)[0]!.payload.outcome).toBe("fail");
});

test("load checks: no tool, no gate, a script or an agent only, a plan stage before it and on_fail to one", () => {
  const refused = (over: Record<string, unknown>, text: string) => expect(() => looseRig({}, { stages: swapped(over) })).toThrow(text);
  refused({ tools: ["run_query"] }, "a stage of role loose-ends has no tools: it runs no lookup");
  refused({ gate: "plan" }, "a loose-ends stage has no gate");
  refused({ runs: "human", model: null, schema: null }, "a stage of role loose-ends runs a script (the best ranked) or an agent (a pick)");
  refused({ runs: "script", model: { provider: "scripted", model: "sample-run", effort: null }, schema: null }, "a loose-ends stage that runs a script has no model or schema");
  refused({ on_fail: "research" }, 'the loose-ends stage "loose-ends" sends its work back to a plan stage: its on_fail must name one, not "research"');
  refused({ on_fail: null }, 'the loose-ends stage "loose-ends" sends its work back to a plan stage: its on_fail must name one, not null');
  const noPlan = [{ id: "frame", title: "Frame", order: 1, phase: "direction", runs: "agent", role: "frame", gate: null, reviews: false, tools: [], schema: "frame-output", model: { provider: "scripted", model: "sample-run", effort: null }, on_pass: "loose-ends", on_fail: null }, inline({ on_pass: null, on_fail: "frame" })];
  expect(() => looseRig({}, { stages: noPlan, flow: { pack: null, optional: null, caps: CAPS({ replans: 0, loose_ends_passes: 0, senior_data_requests: 0, adversarial_routebacks: 0, total_backedges: 0 }) } })).toThrow('the loose-ends stage "loose-ends" needs a plan stage before it');
});

test("the shipped cti-rollup-3 loop resolves, with the loose-ends stage between research and assemble and the edge counted against loose_ends_passes", () => {
  rig = looseRig({});
  const cur = rig.deps.loops!.current(LOOP)!;
  expect(cur.manifest.version).toBe(3);
  expect(cur.pipeline.stages.map((s) => s.id)).toEqual(["frame", "plan", "research", "loose-ends", "assemble", "checks", "evaluate", "challenge", "publish", "feedback"]);
  expect(cur.pipeline.flow!.edges["loose-ends>plan"]).toBe("loose_ends_passes");
  expect(cur.pipeline.flow!.optional).toEqual(["loose-ends"]);
  expect(cur.manifest.flow!.optional).toEqual(["loose-ends"]);
});
