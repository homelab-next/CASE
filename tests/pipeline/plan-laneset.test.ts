import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Json } from "../../src/core/canonical";
import type { Entry, Plan } from "../../src/core/types";
import { loadProfile, schemaOf } from "../../src/agents/context";
import { Providers } from "../../src/agents/providers";
import { ScriptedProvider } from "../../src/agents/providers/scripted";
import type { ScriptReply } from "../../src/agents/providers/scripted";
import { loadConfig } from "../../src/modules/config";
import { Registry } from "../../src/modules/registry";
import { loadRegistry } from "../../src/modules/registry-record";
import { cheapestSeeker, DEFAULT_LIMITS } from "../../src/modules/seeker";
import { Engine } from "../../src/pipeline/engine";
import type { EngineDeps, StageEnd, StageRunner } from "../../src/pipeline/engine";
import { loadPipeline } from "../../src/pipeline/manifests";
import type { Role } from "../../src/pipeline/manifests";
import { frameRunner } from "../../src/pipeline/stages/frame";
import { planChoices, planSchema, planRunner, routeCatalogue } from "../../src/pipeline/stages/plan";
import type { Schema } from "../../src/core/schema";
import { researchRunner } from "../../src/pipeline/stages/research";
import { buildPlan } from "../../src/pipeline/plans";
import { frameOf, lastOutput } from "../../src/pipeline/stages/agent";
import { fixture, person, START, WINDOW } from "../helpers/tools-fixture";
import { runPivot } from "../../src/modules/pivots";
import { GLEAN_PREFIX, gleanOf, gleanSendBack } from "../../src/pipeline/glean";
import type { Fixture } from "../helpers/tools-fixture";

let f: Fixture;
let dir: string;
beforeEach(() => { afterTurn = null; formats.length = 0; f = fixture(false); dir = mkdtempSync(join(tmpdir(), "front-")); });
afterEach(() => {
  expect(f.s.state.skipped).toEqual([]);
  f.close();
  rmSync(dir, { recursive: true, force: true });
});

const ASSET = "ws-17.example.net";
const FRAME = {
  goals: [{ title: "Explain the traffic", question: "What is the address?", want: "account" }],
  window: { from: "2026-11-17T00:00:00.000Z", to: "2026-11-24T00:00:00.000Z" },
  limits: { allow_unconfirmed: false, max_weight: null }, notes: "n",
};
/** g1 is free (address, asset, account); g2 is the costly reputation lookup. `from` is what g1 starts from. */
const planOut = (from = "192.0.2.17", route1 = ["address_to_asset", "asset_to_accounts"]) => ({
  goal: "who is behind the address",
  subgoals: [
    { title: "Who uses it", question: "Which accounts?", have: [{ type: "address", value: from }], want: "account", route: route1 },
    { title: "Reputation", question: "What is known?", have: [{ type: "address", value: "198.51.100.77" }], want: "verdict", route: ["address_to_verdict"] },
  ],
});
const say = (x: unknown): ScriptReply => ({ content: JSON.stringify(x) });
const call = (tool: string, args: Record<string, Json>): { tool: string; args: Record<string, Json> } => ({ tool, args: { why: "w", ...args } });
const calls = (...c: { tool: string; args: Record<string, Json> }[]): ScriptReply => ({ tool_calls: c });
const answered = (note = "done"): ScriptReply => say({ outcome: "answered", found: [], note });
const G1: ScriptReply[] = [calls(call("run_step", { step: "s1" }), call("run_step", { step: "s2", value: ASSET })), answered("accounts found")];
const G2: ScriptReply[] = [calls(call("run_step", { step: "s3" })), answered("verdict asked for")];

const hooked = (p: ScriptedProvider): ScriptedProvider => {
  const real = p.turn.bind(p);
  p.turn = async (req) => { formats.push({ actor: req.key, format: req.response_format ?? null }); const got = await real(req); afterTurn?.(req.key); return got; };
  return p;
};
interface Rig { engine: Engine; deps: EngineDeps }
/** A scripted provider that says it is on the network, as a model a person could choose for a stage. */
class NetworkProvider extends ScriptedProvider {
  override readonly where = "network" as const;
}
/** Called after each answer the scripted provider gives, with the asking actor; a test uses it to act while a model is answering. */
let afterTurn: ((actor: string) => void) | null = null;
/** The response_format of each request the scripted provider was sent, with the asking actor. */
const formats: { actor: string; format: { name: string; schema: Schema } | null }[] = [];
function rig(replies: Record<string, ScriptReply[]>, opts: { parallel?: number; runners?: Partial<Record<Role, StageRunner>>; network?: boolean } = {}): Rig {
  const registry = f.sample.registry;
  const { pipeline, problems } = loadPipeline(registry);
  if (pipeline === null) throw new Error(problems.join("; "));
  const turns = Object.entries(replies).flatMap(([actor, rs]) => rs.map((reply) => ({ actor, reply })));
  const base = loadConfig({ env: {}, home: dir, repoRoot: dir });
  const deps: EngineDeps = {
    config: { ...base, research: { parallel: opts.parallel ?? base.research.parallel } }, registry, runner: f.sample.deps, seeker: f.sample.seeker,
    providers: new Providers([hooked(new ScriptedProvider({ id: "scripted", scripts: [{ id: "sample-run", turns }] })), ...(opts.network === true ? [new NetworkProvider({ id: "net", scripts: [{ id: "sample-run", turns }] })] : [])]),
    pipeline, profile: loadProfile(registry, "investigation"),
  };
  return { engine: new Engine(f.s, deps, opts.runners === undefined ? {} : { runners: opts.runners }), deps };
}

import { laneSetOf } from "../../src/core/laneset";
import type { LaneSet } from "../../src/core/laneset";

const SET = laneSetOf({ kind: "laneset", id: "demo", title: "Demo", version: 1, lanes: [
  { id: "owner", title: "Owner", goal: "Whose device it is." }, { id: "activity", title: "Activity", goal: "What it did." }, { id: "risk", title: "Risk", goal: "Whether it is known bad." },
] }) as LaneSet;
const sub = (title: string, over: Record<string, unknown> = {}) => ({ title, question: `${title}?`, have: [{ type: "address", value: "192.0.2.17" }], want: "account", route: ["address_to_asset", "asset_to_accounts"], ...over });
const setPlan = (subgoals: unknown[], left_out?: unknown) => ({ goal: "who is behind the address", subgoals, ...(left_out === undefined ? {} : { left_out }) });
const withSet = (r: Rig, set: LaneSet | undefined): Rig => { if (set !== undefined) r.deps.pipeline = { ...r.deps.pipeline, laneset: set }; return r; };
const ofType = <T extends Entry["type"]>(t: T): Extract<Entry, { type: T }>[] => f.s.entries().filter((e): e is Extract<Entry, { type: T }> => e.type === t);
async function toGate(r: Rig): Promise<void> {
  r.engine.start(person);
  const sum = await r.engine.advance();
  expect(sum).toMatchObject({ status: "waiting", waiting: "plan" });
}
const planned = () => ofType("model.request").filter((e) => e.actor.id === "planner");
const seen: string[] = ["plan.proposed", "plan.accepted", "lane.created", "gate.passed"];

test("a scripted Plan stage given a set proposes set lanes plus one extra and leaves one out with a reason; acceptance writes lane.created for the accepted sub-goals and nothing else new", async () => {
  const answer = setPlan([sub("Whose device", { from_set: "owner" }), sub("Is it known bad", { from_set: "risk" }), sub("Extra: who else talked to it")], [{ lane: "activity", why: "The traffic is the question itself." }]);
  const r = withSet(rig({ orchestrator: [say(FRAME)], planner: [say(answer)] }), SET);
  await toGate(r);
  const plan = f.s.state.plan.current!;
  expect(plan.subgoals.map((g) => g.from_set)).toEqual(["owner", "risk", undefined]);
  expect(Object.hasOwn(plan.subgoals[2]!, "from_set")).toBe(false);
  expect(plan.laneset).toEqual({ id: "demo", title: "Demo", left_out: [{ lane: "activity", title: "Activity", why: "The traffic is the question itself." }] });
  // the planner was given the set as a part and as a narrowed answer schema
  expect(f.s.blobs.text(planned()[0]!.payload.messages.blob)).toContain("- owner: Owner. Whose device it is.");
  const base = schemaOf(f.sample.registry, "plan-output");
  const fmt = planSchema(base, planChoices(f.sample.registry, undefined, undefined, SET));
  expect(fmt.properties!.left_out!.items!.properties!.lane!.enum).toEqual(["owner", "activity", "risk"]);
  expect(fmt.properties!.subgoals!.items!.properties!.from_set!.enum).toEqual(["owner", "activity", "risk"]);
  // the shared schema file is not changed: a loop without a set sees the schema it always did
  expect(JSON.stringify(planSchema(base, planChoices(f.sample.registry)))).not.toContain("from_set");
  expect(Object.keys(base.properties!.subgoals!.items!.properties!)).not.toContain("from_set");
  const before = f.s.entries().length;
  r.engine.acceptPlan({ actor: person, steps: ["s1", "s2", "s3", "s4", "s5", "s6"].filter((s) => plan.steps.some((x) => x.id === s)) });
  const after = f.s.entries().slice(before);
  expect(after.filter((e) => e.type === "lane.created").map((e) => (e.type === "lane.created" ? e.payload.title : ""))).toEqual(["Whose device", "Is it known bad", "Extra: who else talked to it"]);
  // nothing about the set is a new kind of entry: only the entries a plan acceptance has always written
  expect(new Set(after.map((e) => e.type)).size).toBe(new Set(after.map((e) => e.type).filter((t) => seen.includes(t))).size);
  expect(f.s.state.lanes.map((l) => l.title)).toEqual(["Whose device", "Is it known bad", "Extra: who else talked to it"]);
});

test("a plan can leave every set lane out", async () => {
  const answer = setPlan([sub("Own question one"), sub("Own question two")], SET.lanes.map((l) => ({ lane: l.id, why: `${l.title} does not fit this case.` })));
  const r = withSet(rig({ orchestrator: [say(FRAME)], planner: [say(answer)] }), SET);
  await toGate(r);
  const plan = f.s.state.plan.current!;
  expect(plan.subgoals.every((g) => !Object.hasOwn(g, "from_set"))).toBe(true);
  expect(plan.laneset!.left_out.map((x) => x.lane)).toEqual(["owner", "activity", "risk"]);
  r.engine.acceptPlan({ actor: person });
  expect(f.s.state.lanes.map((l) => l.subgoal)).toEqual(["g1", "g2"]);
});

test("a set lane the plan neither uses nor leaves out is refused and the planner is asked again with the reason", async () => {
  const bad = setPlan([sub("Whose device", { from_set: "owner" })], [{ lane: "activity", why: "not needed" }]);
  const good = setPlan([sub("Whose device", { from_set: "owner" })], [{ lane: "activity", why: "not needed" }, { lane: "risk", why: "not asked" }]);
  const r = withSet(rig({ orchestrator: [say(FRAME)], planner: [say(bad), say(good)] }), SET);
  await toGate(r);
  expect(planned()).toHaveLength(2);
  expect(f.s.blobs.text(planned()[1]!.payload.messages.blob)).toContain("the demo set's lane risk is neither the from_set of a sub-goal nor in left_out with a reason");
});

test("a loop without a set: the plan has no laneset key and no sub-goal key, and from_set is refused", async () => {
  const r = rig({ orchestrator: [say(FRAME)], planner: [say(setPlan([sub("Whose device")]))] });
  await toGate(r);
  const plan = f.s.state.plan.current!;
  expect(Object.hasOwn(plan, "laneset")).toBe(false);
  expect(Object.hasOwn(plan.subgoals[0]!, "from_set")).toBe(false);
});
test("a plan output with no from_set (the old shape) still validates and replays", () => {
  const out = setPlan([sub("Whose device")]);
  const built = buildPlan("plan-1", out as never, { registry: f.sample.registry, seeker: f.sample.seeker, config: loadConfig({ env: {}, home: dir, repoRoot: dir }), runner: f.sample.deps }, { window: WINDOW, limits: DEFAULT_LIMITS }, null);
  expect("errors" in built).toBe(false);
  f.s.commit((_s, ids) => [{ type: "plan.proposed", actor: { kind: "agent", id: "planner", stage: "plan", profile: "p", model: "m", effort: null, where: "machine" }, payload: { plan: { ...(built as Plan), id: ids.next("plan") } } }]);
  expect(f.s.state.plan.current!.subgoals).toHaveLength(1);
});
