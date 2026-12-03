// CTI flow, task 3: the pure loose-ends function (src/core/looseends.ts). No I/O: input in, candidates out. Every typed value (a candidate ref, a skip reason, a drop reason) is compared exactly.
import { expect, test } from "bun:test";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import {
  assessedProblem, cutPick, LOOSE_MAX, LOOSE_POOL_MAX, LOOSE_REFUSED_CHARS, LOOSE_REFUSED_MAX, LOOSE_TOKEN_COST, looseEnds, looseInputProblem, maxWeightOf, pickProblem, pursue, skipReason,
} from "../../src/core/looseends";
import type { LooseGoal, LooseInput, LooseStep, LooseValue } from "../../src/core/looseends";

const val = (value: string, over: Partial<LooseValue> = {}): LooseValue => ({ type: "address", value, card: "c1", visited: false, discarded: false, starting: false, route: ["address_to_asset"], weight: 0, grade: 1, bears: [], reaches: [], ...over });
const step = (id: string, status: string, over: Partial<LooseStep> = {}): LooseStep => ({ id, subgoal: "g1", status, empty_means: "not-seen", route: ["p1"], weight: 0, grade: 0, bears: [], ...over });
const goal = (id: string, over: Partial<LooseGoal> = {}): LooseGoal => ({ id, answered: false, reached: false, route: [], weight: 0, grade: 0, bears: [], ...over });
const input = (over: Partial<LooseInput> = {}): LooseInput => ({ format: 1, values: [], steps: [], goals: [], catalogue: [], remaining: { weight: null, tokens: null }, ...over });
const refs = (i: LooseInput): string[] => looseEnds(i).candidates.map((c) => c.ref);

/** One fixture holding every kind: ranked by bears-on-open-hypotheses (most first), then evidence grade (strongest first), then weight (cheapest first), then ref. */
const FIXTURE = (): LooseInput => input({
  values: [val("192.0.2.10", { bears: ["H1"], grade: 1 }), val("ws-17.example.net", { type: "asset", card: "c2", route: ["asset_to_accounts"], grade: 0 })],
  steps: [
    step("s1", "empty", { bears: ["H1"] }), step("s2", "partial", { route: ["p2"], weight: 2, grade: 2 }), step("s3", "blocked", { route: ["address_to_verdict"], weight: 5, grade: 1, bears: ["H1", "H2"] }),
    step("s4", "answered"), step("s5", "empty", { empty_means: "proven-negative" }),
  ],
  goals: [goal("g1", { answered: true }), goal("g2", { bears: ["H2"] }), goal("g3", { reached: true })],
});

test("each kind of candidate, ranked: more open hypotheses first, then the stronger evidence, then the cheaper, then by ref", () => {
  const r = looseEnds(FIXTURE());
  expect(r.candidates.map((c) => [c.ref, c.kind])).toEqual([
    ["blocked:s3", "blocked"], ["empty:s1", "empty-not-proof"], ["goal:g2", "goal-unreached"], ["value:address:192.0.2.10", "unvisited-value"], ["value:asset:ws-17.example.net", "unvisited-value"], ["partial:s2", "partial"],
  ]);
  expect(r.dropped).toEqual([]);
  expect(r.candidates[0]).toMatchObject({ route: ["address_to_verdict"], weight: 5, grade: 1, bears: ["H1", "H2"] });
  expect(r.candidates[3]).toMatchObject({ card: "c1" });
  expect(r.candidates[1]).toMatchObject({ subgoal: "g1" });
});

test("an empty graph gives no candidate and drops nothing", () => {
  expect(looseEnds(input())).toEqual({ candidates: [], dropped: [] });
});

test("no candidate for a value a query was bound to, a value on a discarded card, a starting value, or a value no pivot starts from; an answered step and a proven-negative empty are no dead end", () => {
  const i = input({ values: [val("192.0.2.1", { visited: true }), val("192.0.2.2", { discarded: true }), val("192.0.2.3", { starting: true }), val("192.0.2.4", { route: [] }), val("192.0.2.5")] });
  expect(refs(i)).toEqual(["value:address:192.0.2.5"]);
  expect(refs(input({ steps: [step("s1", "answered"), step("s2", "empty", { empty_means: "proven-negative" }), step("s3", "pending"), step("s4", "running")] }))).toEqual([]);
  // a failed step is as blocked as a blocked one; a goal that is answered, or has been reached, is not unreached
  expect(refs(input({ steps: [step("s1", "failed")], goals: [goal("g1", { answered: true }), goal("g2", { reached: true })] }))).toEqual(["blocked:s1"]);
});

test("over-budget: a candidate above the frame's weight, or any when the tokens left are under the price of one, is dropped with the reason; at the line it stays, one over it goes", () => {
  const i = (remaining: LooseInput["remaining"]) => input({ steps: [step("s1", "blocked", { weight: 5 })], values: [val("192.0.2.9", { weight: 2 })], remaining });
  expect(looseEnds(i({ weight: 5, tokens: null })).dropped).toEqual([]);
  expect(looseEnds(i({ weight: 4, tokens: null }))).toMatchObject({ dropped: [{ ref: "blocked:s1", reason: "over-budget" }] });
  expect(refs(i({ weight: 4, tokens: null }))).toEqual(["value:address:192.0.2.9"]);
  expect(looseEnds(i({ weight: null, tokens: LOOSE_TOKEN_COST })).dropped).toEqual([]);
  const short = looseEnds(i({ weight: null, tokens: LOOSE_TOKEN_COST - 1 }));
  expect(short.candidates).toEqual([]);
  expect(short.dropped).toEqual([{ ref: "blocked:s1", reason: "over-budget" }, { ref: "value:address:192.0.2.9", reason: "over-budget" }]);
});

test("at most 20 candidates: 20 are all kept, the 21st, the worst ranked, is dropped as over-limit", () => {
  const many = (n: number): LooseInput => input({ values: Array.from({ length: n }, (_, k) => val(`192.0.2.${k + 1}`, { weight: k })) });
  expect(looseEnds(many(LOOSE_MAX))).toMatchObject({ dropped: [] });
  expect(looseEnds(many(LOOSE_MAX)).candidates).toHaveLength(20);
  const over = looseEnds(many(LOOSE_MAX + 1));
  expect(over.candidates).toHaveLength(20);
  expect(over.dropped).toEqual([{ ref: "value:address:192.0.2.21", reason: "over-limit" }]);
  expect(over.candidates[0]!.ref).toBe("value:address:192.0.2.1");
});

test("loose_ends_per_pass: pursue takes the best ranked up to the cap, at it and one over it", () => {
  const five = looseEnds(input({ values: [1, 2, 3, 4, 5].map((k) => val(`192.0.2.${k}`, { weight: k })) })).candidates;
  expect(pursue(five.slice(0, 3), 3)).toEqual(["value:address:192.0.2.1", "value:address:192.0.2.2", "value:address:192.0.2.3"]);
  expect(pursue(five.slice(0, 4), 3)).toEqual(["value:address:192.0.2.1", "value:address:192.0.2.2", "value:address:192.0.2.3"]);
  expect(pursue(five.slice(0, 2), 3)).toEqual(["value:address:192.0.2.1", "value:address:192.0.2.2"]);
  expect(pursue([], 3)).toEqual([]);
  expect(pursue(five, 0)).toEqual([]);
  expect(cutPick(["a", "b", "c"], 3)).toEqual(["a", "b", "c"]);
  expect(cutPick(["a", "b", "c", "d"], 3)).toEqual(["a", "b", "c"]);
  expect(cutPick(["a"], 0)).toEqual([]);
});

test("deterministic: the same input twice is byte-equal, and the order the facts come in changes nothing (ties break by ref)", () => {
  const a = looseEnds(FIXTURE());
  const b = looseEnds(FIXTURE());
  expect(canonical(a as unknown as Json)).toBe(canonical(b as unknown as Json));
  const f = FIXTURE();
  const flipped = input({ values: [...f.values].reverse(), steps: [...f.steps].reverse(), goals: [...f.goals].reverse() });
  expect(canonical(looseEnds(flipped) as unknown as Json)).toBe(canonical(a as unknown as Json));
  const ties = input({ values: ["192.0.2.3", "192.0.2.1", "192.0.2.2"].map((v) => val(v)) });
  expect(refs(ties)).toEqual(["value:address:192.0.2.1", "value:address:192.0.2.2", "value:address:192.0.2.3"]);
});

test("a pick is exact: each ref is a candidate spelt as listed, once; every alias is refused with a sentence", () => {
  const have = ["blocked:s3", "value:address:192.0.2.10", "goal:g2"];
  expect(pickProblem(have, [])).toBeNull();
  expect(pickProblem(have, ["blocked:s3", "goal:g2"])).toBeNull();
  const lookalike = "blocked:s3".replace("o", "о");
  for (const bad of [["Blocked:s3"], [" blocked:s3"], ["blocked:s3 "], ["blocked:s3."], [lookalike], ["blocked:S3"], ["s3"], [3], [null], ["blocked:s3", "blocked:s3"], ["value:address:192.0.2.010"], ["value:address:192.0.2.99"]]) {
    expect(pickProblem(have, bad)).not.toBeNull();
  }
  expect(pickProblem(have, "blocked:s3")).toBe("the pick must be a list of candidate refs");
  expect(pickProblem(have, ["goal:g9"])).toBe('the pick names "goal:g9", which is not a candidate (the candidates are blocked:s3, value:address:192.0.2.10, goal:g2)');
  expect(pickProblem(have, ["goal:g2", "goal:g2"])).toBe('the pick names "goal:g2" twice');
  expect(pickProblem(have, Array.from({ length: LOOSE_MAX + 1 }, () => "goal:g2"))).toContain("at most 20");
  expect(pickProblem([], ["goal:g2"])).toContain("no candidate");
});

test("the input is exact: a wrong format, an unknown key, a key in another place, a wrong type, a duplicate value and a pool over its cap are each refused with a sentence", () => {
  expect(looseInputProblem(FIXTURE())).toBeNull();
  const bad = (mutate: (i: Record<string, unknown>) => void): string | null => { const i = JSON.parse(JSON.stringify(FIXTURE())) as Record<string, unknown>; mutate(i); return looseInputProblem(i); };
  expect(bad((i) => { i.format = 2; })).toContain("format");
  expect(bad((i) => { i.extra = 1; })).toContain('"extra"');
  expect(bad((i) => { ((i.values as Record<string, unknown>[])[0]!).extra = 1; })).toContain('"extra"');
  expect(bad((i) => { ((i.steps as Record<string, unknown>[])[0]!).visited = true; })).toContain('"visited"');
  expect(bad((i) => { ((i.values as Record<string, unknown>[])[0]!).weight = "0"; })).toContain("weight");
  expect(bad((i) => { ((i.values as Record<string, unknown>[])[0]!).visited = 0; })).toContain("visited");
  expect(bad((i) => { ((i.values as Record<string, unknown>[])[0]!).type = "a:b"; })).toContain("type");
  expect(bad((i) => { ((i.steps as Record<string, unknown>[])[0]!).bears = ["h1"]; })).toContain("bears");
  expect(bad((i) => { (i.values as unknown[]).push((i.values as unknown[])[0]); })).toContain("twice");
  expect(bad((i) => { (i.remaining as Record<string, unknown>).tokens = "9"; })).toContain("remaining");
  expect(bad((i) => { delete (i.remaining as Record<string, unknown>).weight; })).toContain("remaining");
  expect(bad((i) => { i.values = Array.from({ length: LOOSE_POOL_MAX }, (_, k) => val(`192.0.2.${k}`)); })).toBeNull();
  expect(bad((i) => { i.values = Array.from({ length: LOOSE_POOL_MAX + 1 }, (_, k) => val(`192.0.2.${k}`)); })).toContain("200");
  expect(looseInputProblem(null)).not.toBeNull();
  expect(looseInputProblem([])).not.toBeNull();
});

const ASSESSED = { candidates: ["blocked:s3", "goal:g2"], pursued: ["blocked:s3"], dropped: [{ ref: "partial:s2", reason: "over-budget" }], inputs: FIXTURE() };

test("an assessed payload is exact: its keys, its lists, the reasons, the refused list at its caps and one over", () => {
  expect(assessedProblem(ASSESSED)).toBeNull();
  expect(assessedProblem({ ...ASSESSED, refused: ["goal:g9"] })).toBeNull();
  expect(assessedProblem({ candidates: [], pursued: [], dropped: [], skipped: "budget" })).toBeNull();
  expect(assessedProblem({ ...ASSESSED, skipped: "Budget" })).not.toBeNull();
  expect(assessedProblem({ ...ASSESSED, extra: 1 })).toContain('"extra"');
  expect(assessedProblem({ ...ASSESSED, dropped: [{ ref: "partial:s2", reason: "Over-budget" }] })).not.toBeNull();
  expect(assessedProblem({ ...ASSESSED, dropped: [{ ref: "partial:s2", reason: "over-budget", why: "x" }] })).toContain('"why"');
  expect(assessedProblem({ ...ASSESSED, pursued: [3] })).not.toBeNull();
  expect(assessedProblem({ candidates: ASSESSED.candidates, pursued: ASSESSED.pursued, dropped: ASSESSED.dropped })).not.toBeNull();
  expect(assessedProblem({ ...ASSESSED, candidates: Array.from({ length: LOOSE_MAX }, (_, k) => `goal:g${k}`), pursued: [] })).toBeNull();
  expect(assessedProblem({ ...ASSESSED, candidates: Array.from({ length: LOOSE_MAX + 1 }, (_, k) => `goal:g${k}`), pursued: [] })).toContain("20");
  expect(assessedProblem({ ...ASSESSED, refused: Array.from({ length: LOOSE_REFUSED_MAX }, () => "x") })).toBeNull();
  expect(assessedProblem({ ...ASSESSED, refused: Array.from({ length: LOOSE_REFUSED_MAX + 1 }, () => "x") })).toContain("refused");
  expect(assessedProblem({ ...ASSESSED, refused: ["x".repeat(LOOSE_REFUSED_CHARS)] })).toBeNull();
  expect(assessedProblem({ ...ASSESSED, refused: ["x".repeat(LOOSE_REFUSED_CHARS + 1)] })).toContain("refused");
  expect(assessedProblem(null)).not.toBeNull();
  expect(assessedProblem([])).not.toBeNull();
});

test("a pass is skipped when its passes are used (at the cap), or, for an optional stage, when the soft budget is reached; passes are judged first", () => {
  const base = { cap: 1, optional: true, fraction: 0.8, budget: 1000, used: 0, passes: 0 };
  expect(skipReason(base)).toBeNull();
  expect(skipReason({ ...base, passes: 1 })).toBe("passes");
  expect(skipReason({ ...base, cap: 0 })).toBe("passes");
  expect(skipReason({ ...base, cap: 2, passes: 1 })).toBeNull();
  expect(skipReason({ ...base, cap: undefined, passes: 2 })).toBeNull();
  expect(skipReason({ ...base, cap: undefined, passes: 3 })).toBe("passes");
  expect(skipReason({ ...base, used: 799 })).toBeNull();
  expect(skipReason({ ...base, used: 800 })).toBe("budget");
  expect(skipReason({ ...base, used: 800, optional: false })).toBeNull();
  expect(skipReason({ ...base, used: 800, budget: null })).toBeNull();
  expect(skipReason({ ...base, used: 800, fraction: undefined })).toBeNull();
  expect(skipReason({ ...base, used: 900, passes: 1 })).toBe("passes");
});

test("the frame's weight limit is a number the frame output gives, as written; nothing else is one", () => {
  expect(maxWeightOf({ limits: { max_weight: 7 } })).toBe(7);
  expect(maxWeightOf({ limits: { max_weight: 0 } })).toBe(0);
  for (const v of [null, "7", undefined, Number.NaN, Infinity, [], {}]) expect(maxWeightOf({ limits: { max_weight: v } })).toBeNull();
  expect(maxWeightOf(null)).toBeNull();
  expect(maxWeightOf({})).toBeNull();
  expect(maxWeightOf({ limits: null })).toBeNull();
});
