// Lane sets on the pages: a lane that came from a set is marked "from <set> set", and the set lanes a plan left out stay as dimmed slots (decision 2).
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { laneSetOf } from "../../src/core/laneset";
import type { LaneSet } from "../../src/core/laneset";
import { loadConfig } from "../../src/modules/config";
import { DEFAULT_LIMITS } from "../../src/modules/seeker";
import { buildPlan } from "../../src/pipeline/plans";
import type { PlanOutput } from "../../src/pipeline/plans";
import { setMarkOf } from "../../src/web/derive";
import { EXPLAIN, NODE_KINDS, SET_WORDS } from "../../src/web/explain";
import { kindOf, modelOf } from "../../src/web/orbitmodel";
import { fixture, person, START, WINDOW } from "../helpers/tools-fixture";
import type { Fixture } from "../helpers/tools-fixture";
import type { Plan } from "../../src/core/types";

let f: Fixture;
let dir: string;
beforeEach(() => { f = fixture(false); dir = mkdtempSync(join(tmpdir(), "set-marks-")); });
afterEach(() => { f.close(); rmSync(dir, { recursive: true, force: true }); });

const SET = laneSetOf({ kind: "laneset", id: "demo", title: "Demo", version: 1, lanes: [
  { id: "owner", title: "Owner", goal: "Whose device it is." }, { id: "risk", title: "Risk", goal: "Whether it is known bad." },
] }) as LaneSet;
const agent = { kind: "agent", id: "planner", stage: "plan", profile: "p", model: "m", effort: null, where: "machine" } as const;

/** The plan accepted, a lane for each sub-goal, as writeAcceptance writes them. */
function accepted(output: Record<string, unknown>, set: LaneSet | undefined): void {
  const deps = { registry: f.sample.registry, seeker: f.sample.seeker, config: loadConfig({ env: {}, home: dir, repoRoot: dir }), runner: f.sample.deps };
  const plan = buildPlan("plan-1", output as unknown as PlanOutput, deps, { window: WINDOW, limits: DEFAULT_LIMITS }, null, undefined, set) as Plan;
  expect(plan).not.toHaveProperty("errors");
  f.s.commit((_s, ids) => [{ type: "plan.proposed", actor: agent, payload: { plan: { ...plan, id: ids.next("plan") } } }]);
  f.s.commit((s, ids) => [
    { type: "plan.accepted", actor: person, payload: { plan: s.plan.current!.id, steps: s.plan.current!.steps.map((x) => x.id), budgets: {} } },
    ...s.plan.current!.subgoals.map((g) => ({ type: "lane.created" as const, actor: person, payload: { lane: ids.next("lane"), title: g.title, subgoal: g.id } })),
  ]);
}
const sub = (title: string, over: Record<string, unknown> = {}) => ({ title, question: `${title}?`, have: [{ type: "address", value: START }], want: "account", route: ["address_to_asset", "asset_to_accounts"], ...over });
const view = { sort: "recent" } as never;

test("a lane that came from the set carries the mark; an added lane does not; the left-out set lane is a dimmed slot with its reason", () => {
  accepted({ goal: "g", subgoals: [sub("Whose device", { from_set: "owner" }), sub("Added by the agent")], left_out: [{ lane: "risk", why: "Nothing to rate yet." }] }, SET);
  const s = f.s.state;
  expect(s.lanes.map((l) => setMarkOf(s, l.subgoal))).toEqual(["Demo", null]);
  expect(SET_WORDS.mark("Demo")).toBe("from Demo set");
  const m = modelOf(s, view);
  expect(m.lanes.map((l) => l.set)).toEqual(["Demo", null]);
  expect(m.leftOut).toEqual([{ key: "leftout:risk", lane: "risk", title: "Risk", why: "Nothing to rate yet.", set: "Demo" }]);
  expect(kindOf(m, "leftout:risk")).toBe("leftout");
  expect(kindOf(m, "leftout:nothing")).toBeNull();
});

test("a plan with no set has no marks and no slots, as before", () => {
  accepted({ goal: "g", subgoals: [sub("Whose device")] }, undefined);
  const s = f.s.state;
  expect(s.lanes.map((l) => setMarkOf(s, l.subgoal))).toEqual([null]);
  expect(modelOf(s, view).leftOut).toEqual([]);
});

test("the explain words cover the left-out slot and the set marks", () => {
  expect(NODE_KINDS).toContain("leftout");
  expect(EXPLAIN.leftout.says).toContain("left it out");
  expect(SET_WORDS.markSays).toContain("lane set");
  expect(SET_WORDS.slotSays).toContain("dimmed");
});
