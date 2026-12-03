// CTI flow, task 3: verify holds a ledger's loose-ends assessments to the functions the stage used (src/core/looseends.ts). Each lie below is a ledger the chain accepts (the hashes are the ledger's own and recompute), so
// only verifyLooseEnds can name it: a pursued ref that is no candidate (or is spelt differently), a pick over the loop's per-pass cap, an assessment by an actor that is not the engine, two for one pass, one written after
// the stage finished, candidates that are not what the inputs make, inputs that are not what the ledger folds to, a skip the loop would not make (or a pass that ran when it should have been skipped), a finish that
// does not agree with its pass, and a send-back past the cap of the bound version (verifyFlow, which task 1 made and this pins).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { BlobStore } from "../../src/core/blobs";
import { Ledger } from "../../src/core/ledger";
import { looseEnds, LOOSE_PREFIX } from "../../src/core/looseends";
import type { CatPivot, LooseInput, LooseStep, LooseValue } from "../../src/core/looseends";
import type { Plan } from "../../src/core/types";
import { verifyCase, verifyFlow, verifyLooseEnds } from "../../src/core/verify";
import { card } from "../helpers/entries";
import { scratchDir } from "../helpers/scratch";

const sys = { kind: "system", id: "engine" } as const;
const person = { kind: "human", id: "analyst" } as const;
const analyst = { kind: "agent", id: "loose-ends-analyst", stage: "loose-ends", profile: "p", model: "m", effort: null, where: "machine" } as const;
const def = (id: string, gate: string | null = null, runs = "script") => ({ id, title: id, phase: null, runs, gate, reviews: false, model: null });
const STAGES = [def("frame", null, "agent"), def("plan", "plan", "agent"), def("research", null, "agent"), def("loose-ends", null, "agent")];
const WIN = { from: null, to: null };
const hyp = (id: string) => ({ id, statement: `statement ${id}`, assumptions: [], would_confirm: "c", would_refute: "r" });
const step = (id: string, subgoal: string, over: Record<string, unknown> = {}) => ({ id, subgoal, pivot: "p1", source: "s", from: { type: "address", value: "192.0.2.1" }, to: "asset", window: WIN, needs_window: false, free: true, weight: 0, estimate: null, empty_means: "not-seen", warnings: [], ...over });
const PLAN = {
  id: "plan-1", goal: "g", window: WIN, hypotheses: [hyp("H1"), hyp("H2")],
  steps: [step("s1", "g1"), step("s2", "g2", { pivot: "p2", weight: 5, free: false })],
  subgoals: [{ id: "g1", title: "t1", question: "q", steps: ["s1"], tests: ["H1"] }, { id: "g2", title: "t2", question: "q", steps: ["s2"], tests: ["H2"] }],
} as unknown as Plan;

let tmp: string;
let n = 0;
beforeAll(() => { tmp = scratchDir("loose-forgery-"); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

type Item = { type: string; payload: unknown | ((blobs: BlobStore) => unknown); actor?: unknown; stage?: string };
const FLOW = {
  caps: { loose_ends_passes: 1, loose_ends_per_pass: 3, soft_budget_fraction: 0.8, token_budget: 100000, total_backedges: 5, replans: 2, adversarial_routebacks: 2, senior_data_requests: 0 },
  edges: { "loose-ends>plan": "loose_ends_passes", "research>plan": "replans" }, optional: ["loose-ends"],
};
function make(entries: Item[], opts: { flow?: unknown | null } = {}): string {
  const caseId = "CASE-1";
  n += 1;
  const dir = join(tmp, `r${n}`, caseId);
  mkdirSync(dir, { recursive: true });
  const blobs = new BlobStore(join(dir, "blobs"));
  let tick = 0;
  const ledger = Ledger.open(join(dir, "ledger.sqlite"), caseId, { now: () => new Date(Date.UTC(2026, 9, 1, 0, 0, tick++)).toISOString() });
  const flow = opts.flow === undefined ? FLOW : opts.flow;
  const lock = blobs.put(JSON.stringify({ loop: "cti", items: [], ...(flow === null ? {} : { flow }) }), "application/json");
  ledger.append({ type: "case.created", payload: { id: caseId, title: "t", asked: "a", why: "w", starting: [], window: WIN, objective: null, marking: "TLP:AMBER" }, actor: sys } as never);
  ledger.append({ type: "loop.bound", payload: { loop: "cti", version: 3, hash: "b".repeat(64), lock }, actor: sys } as never);
  ledger.append({ type: "run.started", run: "run-1", payload: { run: "run-1", pipeline: "cti", pipeline_hash: "b".repeat(64), stages: STAGES, ...(flow === null ? {} : { flow: true }) }, actor: sys } as never);
  for (const e of entries) ledger.append({ actor: sys, run: "run-1", ...e, payload: typeof e.payload === "function" ? (e.payload as (b: BlobStore) => unknown)(blobs) : e.payload } as never);
  ledger.close();
  return dir;
}
const problems = (dir: string): string[] => verifyLooseEnds(dir).problems;

const val = (value: string, over: Partial<LooseValue> = {}): LooseValue => ({ type: "address", value, card: "c1", visited: false, discarded: false, starting: false, route: ["p3"], weight: 0, grade: 1, bears: ["H2"], reaches: ["g2"], ...over });
const stp = (id: string, subgoal: string, status: string, over: Partial<LooseStep> = {}): LooseStep => ({ id, subgoal, status, empty_means: "not-seen", route: ["p1"], weight: 0, grade: 0, bears: [], ...over });
/** The registry's pivots as the pass recorded them: p1 and p2 are the plan's own (the ledger holds their weight and types); p3 is the value's route (address to asset, which g2 wants), weight 0, grade 1. */
const CAT = (): CatPivot[] => [
  { id: "p1", hash: "a".repeat(64), from: "address", to: "asset", weight: 0, grade: 0 },
  { id: "p2", hash: "b".repeat(64), from: "address", to: "asset", weight: 5, grade: 0 },
  { id: "p3", hash: "c".repeat(64), from: "address", to: "asset", weight: 0, grade: 1 },
];
/** What the honest case below folds to: c1 gave 192.0.2.50, s1 answered, s2 (the costly one) blocked; g2 is open and tests H2. */
const INPUT = (over: Partial<LooseInput> = {}): LooseInput => ({
  format: 1, values: [val("192.0.2.50")],
  steps: [stp("s1", "g1", "answered"), stp("s2", "g2", "blocked", { route: ["p2"], weight: 5, bears: ["H2"] })],
  goals: [{ id: "g1", answered: true, reached: true, route: ["p1"], weight: 0, grade: 0, bears: [] }, { id: "g2", answered: false, reached: true, route: ["p2"], weight: 5, grade: 0, bears: ["H2"] }],
  catalogue: CAT(), remaining: { weight: null, tokens: 100000 }, ...over,
});
const B = "blocked:s2";
const V = "value:address:192.0.2.50";
const payloadOf = (input: LooseInput, pursued: string[] | null = null, extra: Record<string, unknown> = {}) => {
  const r = looseEnds(input);
  return { candidates: r.candidates.map((c) => c.ref), pursued: pursued ?? r.candidates.map((c) => c.ref).slice(0, 3), dropped: r.dropped, inputs: input, ...extra };
};
const planItems = (): Item[] => [
  { type: "budget.set", payload: { tokens: 100000 } },
  { type: "plan.proposed", actor: analyst, payload: { plan: PLAN } },
  { type: "plan.accepted", actor: person, payload: { plan: "plan-1", steps: ["s1", "s2"], budgets: {} } },
  { type: "card.created", payload: { card: card("c1", { marking: "TLP:GREEN", made_by: "system", extracted: [{ type: "address", value: "192.0.2.50", column: "a", rule: "r", row: 0, by: "code" }] }) } },
  { type: "step.started", payload: { step: "s1", by: "workbench" } },
  { type: "step.finished", payload: { step: "s1", outcome: "answered", cards: ["c1"], note: "n" } },
  { type: "step.started", payload: { step: "s2", by: "workbench" } },
  { type: "step.finished", payload: { step: "s2", outcome: "blocked", cards: [], note: "no budget" } },
];
const started = (attempt = 1): Item => ({ type: "stage.started", stage: "loose-ends", payload: { stage: "loose-ends", attempt } });
const assessedItem = (payload: unknown, over: Partial<Item> = {}): Item => ({ type: "looseends.assessed", stage: "loose-ends", payload, ...over });
const finished = (outcome: "pass" | "fail", reason: string | null = null, attempt = 1): Item => ({ type: "stage.finished", stage: "loose-ends", payload: { stage: "loose-ends", attempt, outcome, draft_hash: null, output: null, reason } });
const BASE = planItems().length + 3;
const AT = BASE + 2;
/** One honest pass: it starts, assesses (the payload given) and finishes as its pick says. */
const endFor = (payload: unknown): Item => ((payload as { pursued: unknown[] }).pursued.length > 0 ? finished("fail", `${LOOSE_PREFIX}: blocked s2 and a value.`) : finished("pass"));
const HONEST = (payload: unknown = payloadOf(INPUT()), end: Item = endFor(payload)): Item[] => [...planItems(), started(), assessedItem(payload), end];

test("an honest case verifies: the chain, the assessment recomputed from its inputs, its inputs from the fold; a case with none is not checked", () => {
  const dir = make(HONEST());
  expect(verifyCase(dir).ok).toBe(true);
  expect(verifyLooseEnds(dir)).toEqual({ ok: true, checked: true, problems: [] });
  expect(looseEnds(INPUT()).candidates.map((c) => c.ref)).toEqual([B, V]);
  const plain = make(planItems());
  expect(verifyLooseEnds(plain)).toEqual({ ok: true, checked: false, problems: [] });
});

test("a pursued ref that is not a candidate, or is spelt differently, is named; at the loop's per-pass cap it is fine, one over it is not", () => {
  for (const [bad, text] of [["goal:g9", 'pursued names "goal:g9", which is not a candidate (the candidates are blocked:s2, value:address:192.0.2.50)'], ["Blocked:s2", 'pursued names "Blocked:s2", which is not a candidate (the candidates are blocked:s2, value:address:192.0.2.50)'], [` ${V}`, `pursued names " ${V}", which is not a candidate (the candidates are blocked:s2, value:address:192.0.2.50)`]] as const) {
    const dir = make(HONEST(payloadOf(INPUT(), [bad]), finished("fail", `${LOOSE_PREFIX}: x.`)));
    expect(verifyCase(dir).ok).toBe(true);
    expect(problems(dir)).toEqual([`entry ${AT}: ${text}`]);
  }
  expect(problems(make(HONEST(payloadOf(INPUT(), [B, B]))))).toEqual([`entry ${AT}: pursued names "blocked:s2" twice`]);
  const many = INPUT({ values: [1, 2, 3, 4].map((k) => val(`192.0.2.${60 + k}`)) });
  const refs = looseEnds(many).candidates.map((c) => c.ref);
  const four = (pursued: string[]): Item[] => [
    ...planItems().map((it) => (it.type === "card.created" ? { type: "card.created", payload: { card: card("c1", { marking: "TLP:GREEN", made_by: "system", extracted: [1, 2, 3, 4].map((k, row) => ({ type: "address", value: `192.0.2.${60 + k}`, column: "a", rule: "r", row, by: "code" })) }) } } : it)),
    started(), assessedItem(payloadOf(many, pursued)), finished("fail", `${LOOSE_PREFIX}: values.`),
  ];
  expect(refs).toHaveLength(5);
  expect(problems(make(four(refs.slice(0, 3))))).toEqual([]);
  expect(problems(make(four(refs.slice(0, 4))))).toEqual([`entry ${AT}: pursued lists 4 refs, and the loop this run bound allows 3 a pass (flow.caps.loose_ends_per_pass)`]);
});

test("an assessment by an actor that is not the engine is named, whoever it is", () => {
  for (const [who, name] of [[person, "human analyst"], [analyst, "agent loose-ends-analyst of the stage loose-ends"], [{ kind: "persona", id: "p", seat: "s" }, "persona p"], [{ kind: "system", id: "other" }, "system other"]] as const) {
    const dir = make(HONEST(payloadOf(INPUT()), finished("fail", `${LOOSE_PREFIX}: x.`)).map((e) => (e.type === "looseends.assessed" ? { ...e, actor: who } : e)));
    expect(problems(dir)).toEqual([`entry ${AT}: looseends.assessed was written by the ${name}; only the engine (system engine) writes one`]);
  }
});

test("two assessments for one pass, one written after the stage finished, one with no pass open, one under another stage's name are named", () => {
  const twice = make([...planItems(), started(), assessedItem(payloadOf(INPUT())), assessedItem(payloadOf(INPUT())), finished("fail", `${LOOSE_PREFIX}: x.`)]);
  expect(problems(twice)).toEqual([`entry ${AT + 1}: the stage loose-ends already assessed this pass (entry ${AT})`]);
  const late = make([...planItems(), started(), assessedItem(payloadOf(INPUT())), finished("fail", `${LOOSE_PREFIX}: x.`), assessedItem(payloadOf(INPUT()))]);
  expect(verifyCase(late).ok).toBe(true);
  expect(problems(late)).toEqual([`entry ${AT + 2}: looseends.assessed was written when the stage loose-ends had no pass open (it had finished or never started)`]);
  const none = make([...planItems(), assessedItem(payloadOf(INPUT()))]);
  expect(problems(none)).toEqual([`entry ${BASE + 1}: looseends.assessed was written when the stage loose-ends had no pass open (it had finished or never started)`]);
  const other = make([...planItems(), started(), assessedItem(payloadOf(INPUT()), { stage: "research" }), finished("fail", `${LOOSE_PREFIX}: x.`)]);
  expect(problems(other)).toContain(`entry ${AT}: looseends.assessed names the stage research, which is not the loop's loose-ends stage (loose-ends)`);
});

test("a case whose bound loop has no loose-ends stage cannot hold an assessment", () => {
  const dir = make(HONEST(), { flow: { caps: { replans: 2 }, edges: { "research>plan": "replans" } } });
  expect(problems(dir)).toContain(`entry ${AT}: looseends.assessed is written by a loose-ends stage, and the loop this run bound declares none`);
  expect(problems(make(HONEST(), { flow: null }))).toContain(`entry ${AT}: looseends.assessed is written by a loose-ends stage, and the loop this run bound declares none`);
});

test("candidates that are not what the inputs make, and dropped ones that are not, are named; so is a refused pick that pursued something", () => {
  const fewer = { ...payloadOf(INPUT()), candidates: [V] };
  expect(problems(make(HONEST({ ...fewer, pursued: [V] })))).toEqual([`entry ${AT}: its candidates (${V}) are not what its inputs make (${B}, ${V})`]);
  const dropped = payloadOf(INPUT({ remaining: { weight: 4, tokens: 100000 } }));
  expect(dropped.dropped).toEqual([{ ref: B, reason: "over-budget" }]);
  // the ledger's frame holds no weight limit, so these inputs are also not the case's: the candidates are judged first
  const hid = { ...payloadOf(INPUT()), dropped: [{ ref: B, reason: "over-budget" }] };
  expect(problems(make(HONEST(hid)))).toEqual([`entry ${AT}: its dropped (${B} over-budget) are not what its inputs make (none)`]);
  // a refused pick pursues nothing: a pass that records a refusal and follows something is a lie
  const refused = payloadOf(INPUT(), [B], { refused: ["goal:g9"] });
  expect(problems(make(HONEST(refused)))).toEqual([`entry ${AT}: its pick was refused, and it pursued 1`]);
  expect(problems(make(HONEST(payloadOf(INPUT(), [], { refused: ["goal:g9"] }), finished("pass"))))).toEqual([]);
});

test("inputs that are not what the ledger folds to are named: a value marked visited, a status changed, a goal marked answered, a limit or a token count that is not the run's", () => {
  const forge = (input: LooseInput) => problems(make(HONEST(payloadOf(input))));
  expect(forge(INPUT({ values: [val("192.0.2.50", { visited: true })] }))).toEqual([`entry ${AT}: its inputs' values are not the case's at the start of the pass`]);
  expect(forge(INPUT({ values: [] }))).toEqual([`entry ${AT}: its inputs' values are not the case's at the start of the pass`]);
  expect(forge(INPUT({ values: [val("192.0.2.50"), val("192.0.2.51")] }))).toEqual([`entry ${AT}: its inputs' values are not the case's at the start of the pass`]);
  expect(forge(INPUT({ steps: [stp("s1", "g1", "answered"), stp("s2", "g2", "answered", { route: ["p2"], weight: 5, bears: ["H2"] })] }))).toEqual([`entry ${AT}: its inputs' steps are not the case's at the start of the pass`]);
  expect(forge(INPUT({ goals: [{ id: "g1", answered: true, reached: true, route: ["p1"], weight: 0, grade: 0, bears: [] }, { id: "g2", answered: true, reached: true, route: ["p2"], weight: 5, grade: 0, bears: ["H2"] }] }))).toEqual([`entry ${AT}: its inputs' goals are not the case's at the start of the pass`]);
  expect(forge(INPUT({ remaining: { weight: 1, tokens: 100000 } }))).toEqual([`entry ${AT}: its inputs' remaining.weight is 1, and the frame's limit at the start of the pass was none`]);
  expect(forge(INPUT({ remaining: { weight: null, tokens: 5 } }))).toEqual([`entry ${AT}: its inputs' remaining.tokens is 5, and the run had 100000 left at the start of the pass`]);
  expect(forge(INPUT({ remaining: { weight: null, tokens: null } }))).toEqual([`entry ${AT}: its inputs' remaining.tokens is null, and the run had 100000 left at the start of the pass`]);
});

test("a payload that is not exactly an assessment is named by the same sentences the stage uses: an unknown key, a wrong type, inputs of another shape", () => {
  expect(problems(make(HONEST({ ...payloadOf(INPUT()), extra: 1 })))).toEqual([`entry ${AT}: a looseends.assessed payload holds "extra", which is no part of it (candidates, pursued, dropped, inputs, skipped, refused)`]);
  expect(problems(make(HONEST({ ...payloadOf(INPUT()), pursued: [3] })))).toEqual([`entry ${AT}: pursued must be a list of refs`]);
  expect(problems(make(HONEST({ ...payloadOf(INPUT()), inputs: { ...INPUT(), format: 2 } })))).toEqual([`entry ${AT}: inputs: a loose-ends input's format must be 1, not 2`]);
  expect(problems(make(HONEST({ ...payloadOf(INPUT()), skipped: "Budget" })))).toEqual([`entry ${AT}: skipped must be one of budget, passes, not "Budget"`]);
});

/** A first pass that sent the work back, a replan, then a second pass: `second` is that pass's assessment. */
const TWICE = (second: unknown): Item[] => [
  ...HONEST(),
  { type: "stage.sent_back", payload: { from: "loose-ends", to: "plan", reason: `${LOOSE_PREFIX}: x.`, count: 1 } },
  started(2), assessedItem(second), finished("pass", null, 2),
];
test("a skip the loop would not make, and a pass that ran when the loop would have skipped it, are named", () => {
  const skipped = (why: string) => ({ candidates: [], pursued: [], dropped: [], skipped: why });
  // the second pass is skipped as passes (1 of 1 used): honest
  expect(problems(make(TWICE(skipped("passes"))))).toEqual([]);
  // ran, though the run had used its passes
  expect(problems(make(TWICE(payloadOf(INPUT(), []))))).toEqual([`entry ${AT + 4}: the pass is recorded as run, and the loop this run bound skips it as passes`]);
  // skipped as budget, though none of it was used; skipped as passes on the first pass
  expect(problems(make(TWICE(skipped("budget"))))).toEqual([`entry ${AT + 4}: the pass is recorded as skipped as budget, and the loop this run bound skips it as passes`]);
  expect(problems(make([...planItems(), started(), assessedItem(skipped("passes")), finished("pass", "skipped: passes")]))).toEqual([`entry ${AT}: the pass is recorded as skipped as passes, and the loop this run bound does not skip it`]);
  expect(problems(make([...planItems(), started(), assessedItem(skipped("budget")), finished("pass", "skipped: budget")]))).toEqual([`entry ${AT}: the pass is recorded as skipped as budget, and the loop this run bound does not skip it`]);
  // past the soft budget (80000 of 100000 used) the optional stage skips; a pass that ran is named; a loop that does not name it optional does not skip
  const spent: Item = { type: "model.response", actor: analyst, payload: (blobs: BlobStore) => ({ request: "r1", response: blobs.put("x", "application/json"), stop: "end", usage: { input: 80000, output: 0, reasoning: 0 }, served_by: "m", reasoning: null }) };
  const budget = [...planItems(), spent, started()];
  const withBudget = (flow: unknown, pass: unknown, end: Item) => make([...budget, assessedItem(pass), end], { flow });
  expect(problems(withBudget(FLOW, skipped("budget"), finished("pass", "skipped: budget")))).toEqual([]);
  expect(problems(withBudget(FLOW, payloadOf(INPUT({ remaining: { weight: null, tokens: 20000 } })), finished("fail", `${LOOSE_PREFIX}: x.`)))).toEqual([`entry ${AT + 1}: the pass is recorded as run, and the loop this run bound skips it as budget`]);
});

test("a finish that does not agree with its pass is named: sent back with nothing pursued, passed with something pursued, finished without assessing", () => {
  expect(problems(make(HONEST(payloadOf(INPUT(), []), finished("fail", `${LOOSE_PREFIX}: x.`))))).toEqual([`entry ${AT + 1}: the stage loose-ends sent the work back as loose ends, and its pass pursued nothing`]);
  expect(problems(make(HONEST(payloadOf(INPUT()), finished("pass"))))).toEqual([`entry ${AT + 1}: the stage loose-ends passed, and its pass pursued 2`]);
  expect(problems(make([...planItems(), started(), finished("pass")]))).toEqual([`entry ${BASE + 2}: the stage loose-ends finished without assessing its pass`]);
  // a declined stage has not finished its work
  expect(problems(make([...planItems(), started(), { ...finished("pass"), payload: { stage: "loose-ends", attempt: 1, outcome: "declined", draft_hash: null, output: null, reason: "r" } }]))).toEqual([]);
});

test("a send-back from loose-ends past the loop's loose_ends_passes is named by verify, from the bound lock and not from the entry", () => {
  const back = (count: number): Item => ({ type: "stage.sent_back", payload: { from: "loose-ends", to: "plan", reason: "r", count } });
  const ok = make([...HONEST(), back(1)]);
  expect(verifyFlow(ok).problems).toEqual([]);
  const over = make([...HONEST(), back(1), back(2)]);
  expect(verifyCase(over).ok).toBe(true);
  expect(verifyFlow(over).problems).toEqual([`entry ${AT + 3}: the send-back loose-ends>plan is the 2nd on loose_ends_passes, and the loop this run bound caps it at 1`]);
  const carried = make([...HONEST(), { type: "stage.sent_back", payload: { from: "loose-ends", to: "plan", reason: "r", count: 1, cap: 9 } }]);
  expect(verifyFlow(carried).problems[0]).toContain('carries "cap"');
});

test("a value's registry data is re-derived from the recorded catalogue and the fold: a forged weight, route, grade or bears is named (the hashes recompute, so only verify can)", () => {
  const forge = (v: Partial<LooseValue>, cat?: CatPivot[]) => problems(make(HONEST(payloadOf(INPUT({ values: [val("192.0.2.50", v)], ...(cat === undefined ? {} : { catalogue: cat }) })))));
  expect(forge({})).toEqual([]);
  expect(forge({ weight: 3 })).toEqual([`entry ${AT}: its inputs' value address 192.0.2.50: its weight is 3, and its route weighs 0`]);
  expect(forge({ route: ["p9"] })).toEqual([`entry ${AT}: its inputs' value address 192.0.2.50: its route names "p9", which the recorded catalogue does not hold`]);
  expect(forge({ route: ["p2"], weight: 5 })).toEqual([`entry ${AT}: its inputs' value address 192.0.2.50: its grade is 1, and its route's is 0`]);
  expect(forge({ grade: 0 })).toEqual([`entry ${AT}: its inputs' value address 192.0.2.50: its grade is 0, and its route's is 1`]);
  expect(forge({ bears: ["H1"] })).toEqual([`entry ${AT}: its inputs' value address 192.0.2.50: it bears on H1, and the sub-goals it reaches test H2`]);
  expect(forge({ bears: [], reaches: ["g1"] })).toEqual([`entry ${AT}: its inputs' value address 192.0.2.50: it reaches "g1", which is no open sub-goal`]);
  expect(forge({ route: [], weight: 0, grade: 0 })).toEqual([`entry ${AT}: its inputs' value address 192.0.2.50: its route does not end at the type a sub-goal it reaches wants`]);
  // a catalogue that contradicts the plan's own step (p2 ran at weight 5), and a step grade the slice does not give
  expect(forge({}, CAT().map((c) => (c.id === "p2" ? { ...c, weight: 0 } : c)))[0]).toContain("the recorded pivot p2 (address to asset, weight 0) is not the pivot the plan's step s2 ran");
  const g = problems(make(HONEST(payloadOf(INPUT({ steps: [stp("s1", "g1", "answered", { grade: 3 }), stp("s2", "g2", "blocked", { route: ["p2"], weight: 5, bears: ["H2"] })] })))));
  expect(g).toEqual([`entry ${AT}: its inputs' step s1's grade is 3, and its route's is 0`]);
});
