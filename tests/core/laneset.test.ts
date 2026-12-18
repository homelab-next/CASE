// Lane sets: a file of 1 to 9 lanes; a bad one fails with the field named. The shared plan rule (planSetProblem) and the decisions that live in one place.
import { expect, test } from "bun:test";
import { LANESET_LANES_MAX, LEFT_OUT_STAYS, SET_APPLIED_BY, laneSetOf, lanesetProblem, planSetOf, planSetProblem, planSetSchema, setBrief } from "../../src/core/laneset";
import type { LaneSet } from "../../src/core/laneset";
import { validate } from "../../src/core/schema";

const lane = (id: string, over: Record<string, unknown> = {}) => ({ id, title: id.toUpperCase(), goal: `What ${id} means here.`, ...over });
const file = (over: Record<string, unknown> = {}) => ({ kind: "laneset", id: "demo", title: "Demo", version: 1, about: "a demo", lanes: [lane("a"), lane("b")], ...over });
const set = (): LaneSet => laneSetOf(file()) as LaneSet;
const sg = (title: string, over: Record<string, unknown> = {}) => ({ title, question: "q", have: [], route: [], ...over });

test("a lane set loads", () => {
  expect(lanesetProblem(file())).toBeNull();
  expect(laneSetOf(file())).toEqual({ id: "demo", title: "Demo", version: 1, about: "a demo", lanes: [lane("a"), lane("b")] });
  expect(laneSetOf(file({ lanes: Array.from({ length: LANESET_LANES_MAX }, (_, i) => lane(`l${i}`)) }))).toHaveProperty("lanes");
});

test("a bad lane set fails with the field named: 0 lanes, 10 lanes, a duplicate id, a missing goal", () => {
  expect(lanesetProblem(file({ lanes: [] }))).toContain("lanes");
  const ten = Array.from({ length: 10 }, (_, i) => lane(`l${i}`));
  expect(lanesetProblem(file({ lanes: ten }))).toContain("lanes");
  expect(lanesetProblem(file({ lanes: [lane("a"), lane("a")] }))).toBe('lanes[1].id: "a" is used twice; a lane id is unique in the set');
  const { goal: _g, ...noGoal } = lane("b");
  expect(lanesetProblem(file({ lanes: [lane("a"), noGoal] }))).toBe("$.lanes[1]: missing required property: goal");
  expect(lanesetProblem(file({ lanes: [lane("a", { goal: "" })] }))).toContain("lanes[0].goal");
  expect(lanesetProblem(file({ lanes: [lane("A B")] }))).toContain("lanes[0].id");
  expect(lanesetProblem(file({ title: "" }))).toContain("title");
  expect(lanesetProblem(file({ lanes: undefined }))).toContain("lanes");
  expect(laneSetOf(file({ lanes: [] }))).toStartWith("the lane set is not usable: ");
});

test("the planner's schema parts name the set's lanes, and a plan that uses them is accepted by the schema", () => {
  const parts = planSetSchema(set());
  expect(parts.subgoal.from_set!.enum).toEqual(["a", "b"]);
  const top = { type: "object", properties: parts.top } as const;
  expect(validate(top, { left_out: [{ lane: "a", why: "no" }] })).toEqual([]);
  expect(validate(top, { left_out: [{ lane: "z", why: "no" }] }).length).toBeGreaterThan(0);
  expect(setBrief(set())).toContain("- a: A. What a means here.");
});

test("a plan may use a set lane, add its own, and leave another out with a reason", () => {
  const plan = { subgoals: [sg("S1", { from_set: "a" }), sg("Extra")], left_out: [{ lane: "b", why: "no second message" }] };
  expect(planSetProblem(plan, set())).toBeNull();
  expect(planSetOf(plan, set())).toEqual({ id: "demo", title: "Demo", left_out: [{ lane: "b", title: "B", why: "no second message" }] });
});

test("a plan can leave every set lane out", () => {
  const plan = { subgoals: [sg("Own one"), sg("Own two")], left_out: [{ lane: "a", why: "not this case" }, { lane: "b", why: "not this case either" }] };
  expect(planSetProblem(plan, set())).toBeNull();
  expect(planSetOf(plan, set()).left_out.map((x) => x.lane)).toEqual(["a", "b"]);
});

test("refused: a set lane neither used nor left out; a reason missing; an unknown lane; a lane twice; used and left out", () => {
  expect(planSetProblem({ subgoals: [sg("S1", { from_set: "a" })] }, set())).toBe("the demo set's lane b is neither the from_set of a sub-goal nor in left_out with a reason");
  expect(planSetProblem({ subgoals: [sg("S")], left_out: [{ lane: "a", why: "x" }] }, set())).toContain("lane b is neither");
  expect(planSetProblem({ subgoals: [sg("S")], left_out: [{ lane: "a", why: " " }, { lane: "b", why: "x" }] }, set())).toContain("needs a reason");
  expect(planSetProblem({ subgoals: [sg("S", { from_set: "z" })], left_out: [] }, set())).toContain("is not a lane of the demo set");
  expect(planSetProblem({ subgoals: [sg("S1", { from_set: "a" }), sg("S2", { from_set: "a" })], left_out: [{ lane: "b", why: "x" }] }, set())).toContain("a set lane starts one sub-goal");
  expect(planSetProblem({ subgoals: [sg("S", { from_set: "a" })], left_out: [{ lane: "a", why: "x" }, { lane: "b", why: "x" }] }, set())).toContain("both a sub-goal's from_set and left out");
  expect(planSetProblem({ subgoals: [sg("S")], left_out: [{ lane: "a", why: "x" }, { lane: "a", why: "x" }, { lane: "b", why: "x" }] }, set())).toContain("twice");
  expect(planSetProblem({ subgoals: [sg("S")], left_out: "a" }, set())).toBe("left_out must be a list of { lane, why }");
});

test("without a set a plan names neither from_set nor left_out, and a plan that names neither is as it was", () => {
  expect(planSetProblem({ subgoals: [sg("S")] }, null)).toBeNull();
  expect(planSetProblem({ subgoals: [sg("S", { from_set: "a" })] }, null)).toContain("this loop has no lane set");
  expect(planSetProblem({ subgoals: [sg("S")], left_out: [] }, null)).toContain("this loop has no lane set");
});

test("the open decisions are one value each, and the suggested answers are built", () => {
  expect(SET_APPLIED_BY).toBe("loop");
  expect(LEFT_OUT_STAYS).toBe(true);
});
