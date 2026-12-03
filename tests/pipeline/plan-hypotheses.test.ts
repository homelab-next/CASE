// CTI flow, task 2: the planner states hypotheses (H1..H6, 200 characters each) and what skills and personas it needs. Every value is compared EXACTLY against its canonical spelling:
// buildPlan, the planner's answer schema, the re-ask sentences and verify judge a plan by one shared function (src/core/hypotheses.ts). A plan without them has the hash it always had.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { Schema } from "../../src/core/schema";
import type { Plan } from "../../src/core/types";
import { schemaOf } from "../../src/agents/context";
import { loadConfig } from "../../src/modules/config";
import { DEFAULT_LIMITS } from "../../src/modules/seeker";
import { buildPlan } from "../../src/pipeline/plans";
import type { PlanOutput } from "../../src/pipeline/plans";
import { planChoices, planExplain, planSchema } from "../../src/pipeline/stages/plan";
import { fixture, START, WINDOW } from "../helpers/tools-fixture";
import type { Fixture } from "../helpers/tools-fixture";

let f: Fixture;
let dir: string;
beforeEach(() => { f = fixture(false); dir = mkdtempSync(join(tmpdir(), "plan-hyp-")); });
afterEach(() => { f.close(); rmSync(dir, { recursive: true, force: true }); });

const deps = () => ({ registry: f.sample.registry, seeker: f.sample.seeker, config: loadConfig({ env: {}, home: dir, repoRoot: dir }), runner: f.sample.deps });
const frame = { window: WINDOW, limits: DEFAULT_LIMITS };
const ALLOW = { personas: ["analyst", "osint-analyst"], skills: ["writing-guide", "sat-ach"] };
const hyp = (id: string, over: Record<string, unknown> = {}) => ({ id, statement: `statement ${id}`, assumptions: ["a1"], would_confirm: "c", would_refute: "r", ...over });
const base = (extra: Record<string, unknown> = {}, sub: Record<string, unknown> = {}): PlanOutput => ({
  goal: "who is behind the address",
  subgoals: [{ title: "Who uses it", question: "Which accounts?", have: [{ type: "address", value: START }], want: "account", route: ["address_to_asset", "asset_to_accounts"], ...sub }],
  ...extra,
} as unknown as PlanOutput);
const build = (o: PlanOutput, allow: typeof ALLOW | null = ALLOW) => buildPlan("plan-1", o, deps(), frame, null, allow ?? undefined);
const errorsOf = (o: PlanOutput, allow: typeof ALLOW | null = ALLOW): string[] => {
  const r = build(o, allow);
  expect("errors" in r ? "errors" : "plan").toBe("errors");
  return "errors" in r ? r.errors : [];
};

test("hypotheses are accepted and written into the plan; a plan without them has no such key and the hash it had before", () => {
  const withH = build(base({ hypotheses: [hyp("H1"), hyp("H2")] }, { tests: ["H1", "H2"] })) as Plan;
  expect(withH.hypotheses).toEqual([hyp("H1"), hyp("H2")]);
  expect(withH.subgoals[0]!.tests).toEqual(["H1", "H2"]);
  const without = build(base()) as Plan;
  expect(Object.keys(without)).toEqual(["id", "goal", "window", "subgoals", "steps"]);
  expect(Object.hasOwn(without.subgoals[0]!, "tests")).toBe(false);
  // the hash of a plan with none: the plan as buildPlan made it before this task (same keys, same values)
  const legacy = { id: "plan-1", goal: without.goal, window: without.window, subgoals: without.subgoals, steps: without.steps };
  expect(sha256Hex(canonical(without as unknown as Json))).toBe(sha256Hex(canonical(legacy as unknown as Json)));
  expect(sha256Hex(canonical(withH as unknown as Json))).not.toBe(sha256Hex(canonical(without as unknown as Json)));
});

test("a plan accepted with hypotheses replays with them: the folded plan holds exactly what the entry carried", () => {
  const plan = build(base({ hypotheses: [hyp("H1"), hyp("H3")], needs: { skills: ["sat-ach"], personas: ["analyst"] } }, { tests: ["H3"] })) as Plan;
  f.s.commit((_s, ids) => [{ type: "plan.proposed", actor: { kind: "agent", id: "planner", stage: "plan", profile: "p", model: "m", effort: null, where: "machine" }, payload: { plan: { ...plan, id: ids.next("plan") } } }]);
  expect(f.s.state.plan.current).toEqual({ ...plan, id: f.s.state.plan.current!.id });
  expect(f.s.state.plan.current!.hypotheses!.map((h) => h.id)).toEqual(["H1", "H3"]);
});

test("refused: a duplicate id; h1; H01; H1 padded; H7 (a seventh); every id that is not exactly H1..H6", () => {
  expect(errorsOf(base({ hypotheses: [hyp("H1"), hyp("H1")] }))[0]).toBe('hypothesis "H1" is stated twice: each id appears once');
  for (const bad of ["h1", "H01", "H1 ", " H1", "H1.", "Ｈ1", "H0", "H10", "1", "", "H"]) {
    expect(errorsOf(base({ hypotheses: [hyp(bad)] }))[0]).toBe(`a hypothesis id must be one of H1, H2, H3, H4, H5, H6 exactly as spelt, not ${JSON.stringify(bad)}`);
  }
  const seven = ["H1", "H2", "H3", "H4", "H5", "H6", "H7"].map((i) => hyp(i));
  expect(errorsOf(base({ hypotheses: seven }))[0]).toBe("a plan states at most 6 hypotheses, not 7");
  // a numeric id is not the string
  expect(errorsOf(base({ hypotheses: [hyp(1 as unknown as string)] }))[0]).toBe("a hypothesis id must be one of H1, H2, H3, H4, H5, H6 exactly as spelt, not 1");
});

test("caps at and one over: 6 hypotheses; a 200-character statement; 6 assumptions; 200-character would_confirm, would_refute and assumption", () => {
  const six = ["H1", "H2", "H3", "H4", "H5", "H6"].map((i) => hyp(i));
  expect(build(base({ hypotheses: six }))).not.toHaveProperty("errors");
  expect(build(base({ hypotheses: [hyp("H1", { statement: "s".repeat(200) })] }))).not.toHaveProperty("errors");
  expect(errorsOf(base({ hypotheses: [hyp("H1", { statement: "s".repeat(201) })] }))[0]).toBe("hypothesis H1's statement is 201 characters; the most is 200");
  expect(build(base({ hypotheses: [hyp("H1", { assumptions: ["a", "b", "c", "d", "e", "f"] })] }))).not.toHaveProperty("errors");
  expect(errorsOf(base({ hypotheses: [hyp("H1", { assumptions: ["a", "b", "c", "d", "e", "f", "g"] })] }))[0]).toBe("hypothesis H1 states 7 assumptions; the most is 6");
  expect(build(base({ hypotheses: [hyp("H1", { assumptions: ["x".repeat(200)], would_confirm: "c".repeat(200), would_refute: "r".repeat(200) })] }))).not.toHaveProperty("errors");
  expect(errorsOf(base({ hypotheses: [hyp("H1", { assumptions: ["x".repeat(201)] })] }))[0]).toBe("hypothesis H1's assumption 1 is 201 characters; the most is 200");
  expect(errorsOf(base({ hypotheses: [hyp("H1", { would_confirm: "c".repeat(201) })] }))[0]).toBe("hypothesis H1's would_confirm is 201 characters; the most is 200");
  expect(errorsOf(base({ hypotheses: [hyp("H1", { would_refute: "r".repeat(201) })] }))[0]).toBe("hypothesis H1's would_refute is 201 characters; the most is 200");
});

test("refused: an empty statement, a key a hypothesis may not have, a missing key, a wrong type", () => {
  expect(errorsOf(base({ hypotheses: [hyp("H1", { statement: "" })] }))[0]).toBe("hypothesis H1's statement is empty");
  expect(errorsOf(base({ hypotheses: [hyp("H1", { extra: 1 })] }))[0]).toBe('hypothesis H1 holds "extra", which is no part of a hypothesis (id, statement, assumptions, would_confirm, would_refute)');
  const { would_refute: _w, ...missing } = hyp("H1");
  expect(errorsOf(base({ hypotheses: [missing] }))[0]).toBe('hypothesis H1 lacks "would_refute"');
  expect(errorsOf(base({ hypotheses: [hyp("H1", { assumptions: "a" })] }))[0]).toBe("hypothesis H1's assumptions must be a list of text");
  expect(errorsOf(base({ hypotheses: [] }))[0]).toBe("a plan that states hypotheses states at least one");
  expect(errorsOf(base({ hypotheses: "H1" }))[0]).toBe("a plan's hypotheses must be a list");
});

test("tests: a sub-goal's tests name ids of the answer's own hypotheses, each once, exactly", () => {
  expect(errorsOf(base({ hypotheses: [hyp("H1")] }, { tests: ["H2"] }))[0]).toBe('sub-goal "Who uses it" tests "H2", which is not a hypothesis this plan states (H1)');
  expect(errorsOf(base({ hypotheses: [hyp("H1")] }, { tests: ["h1"] }))[0]).toBe('sub-goal "Who uses it" tests "h1", which is not a hypothesis this plan states (H1)');
  expect(errorsOf(base({ hypotheses: [hyp("H1")] }, { tests: ["H1", "H1"] }))[0]).toBe('sub-goal "Who uses it" tests "H1" twice');
  expect(errorsOf(base({}, { tests: ["H1"] }))[0]).toBe('sub-goal "Who uses it" tests "H1", which is not a hypothesis this plan states (none)');
  expect(errorsOf(base({ hypotheses: [hyp("H1")] }, { tests: "H1" }))[0]).toBe('sub-goal "Who uses it": tests must be a list of hypothesis ids');
});

test("needs: only ids in the loop's allow-lists, spelt exactly; no other key; none where the loop allows none", () => {
  const ok = build(base({ needs: { skills: ["sat-ach"], personas: ["osint-analyst"] } })) as Plan;
  expect(ok.needs).toEqual({ skills: ["sat-ach"], personas: ["osint-analyst"] });
  expect(errorsOf(base({ needs: { skills: ["Sat-Ach"] } }))[0]).toBe('needs.skills names "Sat-Ach", which this loop does not allow (writing-guide, sat-ach)');
  expect(errorsOf(base({ needs: { skills: ["sat-ach "] } }))[0]).toBe('needs.skills names "sat-ach ", which this loop does not allow (writing-guide, sat-ach)');
  expect(errorsOf(base({ needs: { personas: ["admin"] } }))[0]).toBe('needs.personas names "admin", which this loop does not allow (analyst, osint-analyst)');
  expect(errorsOf(base({ needs: { skills: ["sat-ach", "sat-ach"] } }))[0]).toBe('needs.skills lists "sat-ach" twice');
  // an extra key, a key spelt differently, a key in another place
  expect(errorsOf(base({ needs: { skills: [], tools: [] } }))[0]).toBe('needs holds "tools", which is no part of needs (skills, personas)');
  expect(errorsOf(base({ needs: { Skills: ["sat-ach"] } }))[0]).toBe('needs holds "Skills", which is no part of needs (skills, personas)');
  expect(errorsOf(base({}, { needs: { skills: ["sat-ach"] } }))[0]).toBe('sub-goal "Who uses it" holds "needs", which belongs to the plan and not to a sub-goal');
  expect(errorsOf(base({}, { hypotheses: [hyp("H1")] }))[0]).toBe('sub-goal "Who uses it" holds "hypotheses", which belongs to the plan and not to a sub-goal');
  expect(errorsOf(base({ needs: { skills: "sat-ach" } }))[0]).toBe("needs.skills must be a list of ids");
  expect(errorsOf(base({ needs: ["sat-ach"] }))[0]).toBe("a plan's needs must be a mapping of skills and personas");
  // a loop that allows none, and a build with no loop
  expect(errorsOf(base({ needs: { skills: ["sat-ach"] } }), null)[0]).toBe('needs.skills names "sat-ach", which this loop does not allow (none)');
  expect(errorsOf(base({ needs: { skills: ["sat-ach"] } }), { personas: [], skills: [] })[0]).toBe('needs.skills names "sat-ach", which this loop does not allow (none)');
});

test("planSchema gives the answer hypotheses, tests and needs, narrowed: ids H1..H6, 6 at most, 200 characters, needs to the loop's lists; the given schema is not changed", () => {
  const schema = schemaOf(f.sample.registry, "plan-output");
  const choices = planChoices(f.sample.registry, undefined, ALLOW);
  expect(choices).toMatchObject({ personas: ALLOW.personas, skills: ALLOW.skills });
  const s = planSchema(schema, choices);
  const hs = s.properties!.hypotheses!;
  expect(hs.maxItems).toBe(6);
  expect(hs.items!.properties!.id!.enum).toEqual(["H1", "H2", "H3", "H4", "H5", "H6"]);
  expect(hs.items!.properties!.statement!.maxLength).toBe(200);
  expect(hs.items!.properties!.assumptions!.maxItems).toBe(6);
  expect(s.properties!.subgoals!.items!.properties!.tests!.items!.enum).toEqual(["H1", "H2", "H3", "H4", "H5", "H6"]);
  expect(s.properties!.needs!.properties!.skills!.items!.enum).toEqual(ALLOW.skills);
  expect(s.properties!.needs!.properties!.personas!.items!.enum).toEqual(ALLOW.personas);
  expect(s.properties!.needs!.additionalProperties).toBe(false);
  // none to name: the property is left out, as an empty playbook list leaves out playbook
  const none = planSchema(schema, planChoices(f.sample.registry, undefined, { personas: [], skills: [] }));
  expect(none.properties!.needs).toBeUndefined();
  // the sample's schema file is not changed (every loop's hash holds it): the parts are added in code, and only where the loop has a flow
  expect(Object.hasOwn(schema.properties!, "hypotheses")).toBe(false);
  expect(Object.hasOwn(schema.properties!, "needs")).toBe(false);
  const plain = planSchema(schema, planChoices(f.sample.registry));
  expect(Object.keys(plain.properties!)).toEqual(["goal", "subgoals"]);
  expect(Object.hasOwn(plain.properties!.subgoals!.items!.properties!, "tests")).toBe(false);
});

test("planExplain re-asks with the sentence of the shared rule: a test of an id the answer does not state, a needs id outside the list", () => {
  const explain = planExplain(planChoices(f.sample.registry, undefined, ALLOW));
  expect(explain(base({ hypotheses: [hyp("H1")] }, { tests: ["H2"] }) as unknown as Json)).toContain('sub-goal "Who uses it" tests "H2", which is not a hypothesis this plan states (H1)');
  expect(explain(base({ needs: { skills: ["nope"] } }) as unknown as Json)).toContain('needs.skills names "nope", which this loop does not allow (writing-guide, sat-ach)');
  expect(explain(base({ hypotheses: [hyp("H1")] }, { tests: ["H1"] }) as unknown as Json)).toEqual([]);
});

test("the sample plan-output schema file is as it was: a flow's parts are added in code, so no loop's hash moves", () => {
  const schema: Schema = schemaOf(f.sample.registry, "plan-output");
  expect(Object.keys(schema.properties!)).toEqual(["goal", "subgoals"]);
  expect(schema.required).toEqual(["goal", "subgoals"]);
});
