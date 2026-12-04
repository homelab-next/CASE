// Planned research (`flow.research: planned`): the manifest key and the pure rules the runner and verify share.
import { expect, test } from "bun:test";
import { flowProblem, flowSaveProblem } from "../../src/core/flow";
import { candidatesOf, plannedCap, plannedOutcome, PLANNED_PER_HOP, PLANNED_PER_SUBGOAL, sourceStepOf } from "../../src/core/planned";
import type { Plan, PlanStep } from "../../src/core/types";

const ids = ["frame", "plan", "research"];
const stage = (id: string) => ({ role: id, on_fail: null });

test("flow.research is `planned` or left out, spelt exactly", () => {
  expect(flowProblem({ research: "planned" }, ids, "frame", { stage })).toEqual({ flow: { research: "planned" } });
  for (const bad of ["Planned", "planned ", "code", true, null, ["planned"]]) {
    expect(flowProblem({ research: bad }, ids, "frame", { stage }), JSON.stringify(bad)).toBe(`the loop's flow.research is ${JSON.stringify(bad)}; it is planned or left out`);
  }
});

test("a loop with no research stage cannot declare it", () => {
  expect(flowProblem({ research: "planned" }, ["frame", "plan"], "frame", { stage })).toBe("the loop's flow.research is planned, and the loop has no research stage");
});

test("the improve loop may not add or drop it", () => {
  const allow = { personas: [], skills: [] };
  expect(flowSaveProblem({ research: "planned" }, {}, allow)).toContain("not its research");
  expect(flowSaveProblem({}, { research: "planned" }, allow)).toContain("not its research");
});

const step = (id: string, subgoal: string, from: string, to: string, value = ""): PlanStep => ({
  id, subgoal, pivot: `${from}_to_${to}`, source: "x", from: { type: from, value }, to, window: { from: null, to: null }, needs_window: false, free: true, weight: 0, estimate: null, empty_means: "not-seen", warnings: [],
});
const plan: Plan = { id: "plan-1", goal: "g", window: { from: null, to: null }, subgoals: [{ id: "g1", title: "t", question: "q", steps: ["s1", "s2", "s3"] }, { id: "g2", title: "t", question: "q", steps: ["s4"] }],
  steps: [step("s1", "g1", "nation", "report", "n"), step("s2", "g1", "report", "domain"), step("s3", "g1", "domain", "address"), step("s4", "g2", "domain", "address")] };

test("a later hop's source step is the nearest earlier accepted step of its sub-goal that finds its type", () => {
  const all = ["s1", "s2", "s3", "s4"];
  expect(sourceStepOf(plan, all, plan.steps[1]!)?.id).toBe("s1");
  expect(sourceStepOf(plan, all, plan.steps[2]!)?.id).toBe("s2");
  expect(sourceStepOf(plan, ["s1", "s3"], plan.steps[2]!)).toBeNull(); // s2 was not accepted
  expect(sourceStepOf(plan, all, plan.steps[3]!)).toBeNull(); // another sub-goal's steps never feed it
});

test("the candidates are the distinct strings of the named columns, table by table, row by row", () => {
  const a = { columns: ["x", "other"], rows: [["b", "z"], ["a", "z"], ["b", "z"], [null, "z"], [7, "z"], ["", "z"]] };
  const b = { columns: ["other", "x"], rows: [["z", "c"], ["z", "a"]] };
  expect(candidatesOf([a, b], ["x"])).toEqual(["b", "a", "c"]);
  expect(candidatesOf([a], ["absent"])).toEqual([]);
});

test("the caps: 5 a hop, 1 for a costly hop, 20 a sub-goal", () => {
  expect([PLANNED_PER_HOP, PLANNED_PER_SUBGOAL]).toEqual([5, 20]);
  expect([0, 14, 15, 17, 20, 25].map((used) => plannedCap({ free: true }, used))).toEqual([5, 5, 5, 3, 0, 0]);
  expect([0, 20].map((used) => plannedCap({ free: false }, used))).toEqual([1, 0]);
});

test("a step is answered or empty only when every value was looked up in full", () => {
  const of = (...o: string[]) => o.map((outcome) => ({ outcome })) as never;
  expect(plannedOutcome(of("answered", "empty"), 0)).toBe("answered");
  expect(plannedOutcome(of("empty", "empty"), 0)).toBe("empty");
  expect(plannedOutcome(of("answered"), 3)).toBe("partial");
  expect(plannedOutcome(of("empty"), 3)).toBe("blocked");
  expect(plannedOutcome(of("empty", "refused"), 0)).toBe("blocked");
  expect(plannedOutcome(of("partial"), 0)).toBe("partial");
  expect(plannedOutcome(of("failed", "refused"), 0)).toBe("failed");
  expect(plannedOutcome(of("needs_budget"), 0)).toBe("blocked");
  expect(plannedOutcome([], 0)).toBe("blocked");
});
