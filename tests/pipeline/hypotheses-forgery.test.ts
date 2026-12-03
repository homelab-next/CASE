// CTI flow, task 2: verify holds a ledger's hypotheses to the same functions the engine used (src/core/hypotheses.ts, src/pipeline/unmet.ts). Each lie below is a ledger the chain accepts (the hashes
// are the ledger's own and recompute), so only verifyHypotheses can name it: a product that compares a hypothesis the accepted plan did not hold (or leaves one out, or spells one differently), a plan
// accepted for other hypotheses than the product compares (the accepted plan's hash is recomputed), a hypotheses part written by an actor that is not the assemble stage's agent, a plan whose own
// hypotheses, tests or needs break the rule, a research output whose issues do, and an unmet send-back from a loop with no replans.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { BlobStore } from "../../src/core/blobs";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { Ledger } from "../../src/core/ledger";
import type { Plan, Product } from "../../src/core/types";
import { verifyCase, verifyHypotheses } from "../../src/core/verify";
import { UNMET_PREFIX } from "../../src/pipeline/unmet";
import { card } from "../helpers/entries";
import { scratchDir } from "../helpers/scratch";

const sys = { kind: "system", id: "engine" } as const;
const person = { kind: "human", id: "analyst" } as const;
const assembler = { kind: "agent", id: "analyst", stage: "assemble", profile: "p", model: "m", effort: null, where: "machine" } as const;
const def = (id: string, gate: string | null = null) => ({ id, title: id, phase: null, runs: "script", gate, reviews: false, model: null });
const STAGES = [def("frame"), def("plan"), def("research"), { ...def("assemble"), runs: "agent" }];
const WIN = { from: null, to: null };

let tmp: string;
let n = 0;
beforeAll(() => { tmp = scratchDir("hyp-forgery-"); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

type Item = { type: string; payload: unknown; actor?: unknown; stage?: string };
const hyp = (id: string, over: Record<string, unknown> = {}) => ({ id, statement: `statement ${id}`, assumptions: [], would_confirm: "c", would_refute: "r", ...over });
const step = (id: string, subgoal: string) => ({ id, subgoal, pivot: "p", source: "s", from: { type: "address", value: "192.0.2.1" }, to: "asset", window: WIN, needs_window: false, free: true, weight: 0, estimate: null, empty_means: "not-seen", warnings: [] });
const planOf = (id: string, extra: Record<string, unknown> = {}, sub: Record<string, unknown> = {}): Plan => ({
  id, goal: "g", window: WIN, steps: [step("s1", "g1")], subgoals: [{ id: "g1", title: "t1", question: "q", steps: ["s1"], ...sub }], ...extra,
} as unknown as Plan);
const proposed = (plan: Plan): Item => ({ type: "plan.proposed", actor: assembler, payload: { plan } });
const accepted = (plan: string): Item => ({ type: "plan.accepted", actor: person, payload: { plan, steps: ["s1"], budgets: {} } });
const cardItem = (id: string): Item => ({ type: "card.created", actor: sys, payload: { card: card(id, { marking: "TLP:GREEN" }) } });
const finding = (id: string) => ({ id, statement: "s", likelihood: "likely", confidence: "low", confidence_basis: "b", cites: ["c1"], assumptions: [], reasoning: "r" });
const comparison = (id: string, over: Record<string, unknown> = {}) => ({ id, verdict: "supported", finding_ids: ["f1"], cites: ["c1"], ...over });
const productOf = (extra: Record<string, unknown>): Product => ({
  objective: "o", question: "q", marking: "TLP:AMBER", summary: "s", key_findings: [finding("f1")], gaps_and_limits: "", alternatives: "", assessment: "", sources: [], assumptions: [], change: "", ...extra,
} as unknown as Product);
const draftItem = (product: Product, actor: unknown = assembler, over: Record<string, unknown> = {}, k = 1): Item => ({
  type: "draft.revised", actor, stage: "assemble", payload: { draft: { n: k, hash: sha256Hex(canonical(product as unknown as Json)), author: actor, product, reason: "first draft", cited: ["c1"], ...over } },
});
/** The two ids the honest case holds. */
const H = (id: string, verdict = "supported") => comparison(id, verdict === "open" ? { verdict, finding_ids: [], cites: [] } : { verdict });
const P1 = planOf("plan-1", { hypotheses: [hyp("H1"), hyp("H2")] }, { tests: ["H1"] });
const P1_HASH = sha256Hex(canonical(P1 as unknown as Json));
const HONEST = (): Item[] => [proposed(P1), accepted("plan-1"), cardItem("c1")];

function make(entries: Item[], opts: { flow?: unknown } = {}): string {
  const caseId = "CASE-1";
  n += 1;
  const dir = join(tmp, `r${n}`, caseId);
  mkdirSync(dir, { recursive: true });
  const blobs = new BlobStore(join(dir, "blobs"));
  let tick = 0;
  const ledger = Ledger.open(join(dir, "ledger.sqlite"), caseId, { now: () => new Date(Date.UTC(2026, 9, 1, 0, 0, tick++)).toISOString() });
  const lock = blobs.put(JSON.stringify({ loop: "cti", items: [], ...(opts.flow === undefined ? {} : { flow: opts.flow }) }), "application/json");
  ledger.append({ type: "case.created", payload: { id: caseId, title: "t", asked: "a", why: "w", starting: [], window: WIN, objective: null, marking: "TLP:AMBER" }, actor: sys } as never);
  ledger.append({ type: "loop.bound", payload: { loop: "cti", version: 1, hash: "b".repeat(64), lock }, actor: sys } as never);
  ledger.append({ type: "run.started", payload: { run: "run-1", pipeline: "cti", pipeline_hash: "b".repeat(64), stages: STAGES, ...(opts.flow === undefined ? {} : { flow: true }) }, actor: sys } as never);
  for (const e of entries) ledger.append({ actor: sys, ...e } as never);
  ledger.close();
  return dir;
}
const FLOW = { caps: { replans: 2 }, edges: { "research>plan": "replans", "assemble>research": "senior_data_requests" }, personas: ["analyst"], skills: ["sat-ach"] };
const problems = (dir: string): string[] => verifyHypotheses(dir).problems;

test("an honest case verifies: the plan's hypotheses, the product's comparison of them, the chain; a case with none is not checked", () => {
  const dir = make([...HONEST(), draftItem(productOf({ hypotheses: [H("H1"), H("H2", "open")] }))], { flow: FLOW });
  expect(verifyCase(dir).ok).toBe(true);
  expect(verifyHypotheses(dir)).toEqual({ ok: true, checked: true, problems: [] });
  const plain = make([cardItem("c1"), draftItem(productOf({}))]);
  expect(verifyHypotheses(plain)).toEqual({ ok: true, checked: false, problems: [] });
});

test("a product that cites a hypothesis the accepted plan did not hold, one that leaves one out, one that spells one differently", () => {
  const invented = make([...HONEST(), draftItem(productOf({ hypotheses: [H("H1"), H("H3", "open")] }))]);
  expect(verifyCase(invented).ok).toBe(true);
  expect(problems(invented)).toEqual([`entry 7: draft 1: hypothesis "H3" is not one the accepted plan held (H1, H2); the plan accepted before it is plan-1, hash ${P1_HASH}`]);
  const left = make([...HONEST(), draftItem(productOf({ hypotheses: [H("H1")] }))]);
  expect(problems(left)).toEqual([`entry 7: draft 1: the accepted plan's hypothesis H2 is not compared: each appears exactly once; the plan accepted before it is plan-1, hash ${P1_HASH}`]);
  const spelt = make([...HONEST(), draftItem(productOf({ hypotheses: [H("H1"), H("h2", "open")] }))]);
  expect(problems(spelt)).toEqual(['entry 7: draft 1: a hypothesis id must be one of H1, H2, H3, H4, H5, H6 exactly as spelt, not "h2"']);
});

test("a finding the draft does not hold, a card of no case, a refuted verdict with no cite", () => {
  const f = make([...HONEST(), draftItem(productOf({ hypotheses: [H("H1", "open"), comparison("H2", { finding_ids: ["f7"] })] }))]);
  expect(problems(f)).toEqual(["entry 7: draft 1: hypothesis H2 names the finding f7, which is not a finding of this draft"]);
  const c = make([...HONEST(), draftItem(productOf({ hypotheses: [H("H1", "open"), comparison("H2", { cites: ["c77"] })] }))]);
  expect(problems(c)).toEqual(["entry 7: draft 1: hypothesis H2 cites c77, which is not a card of this case"]);
  const r = make([...HONEST(), draftItem(productOf({ hypotheses: [H("H1", "open"), comparison("H2", { verdict: "refuted", cites: [] })] }))]);
  expect(problems(r)).toEqual(["entry 7: draft 1: hypothesis H2 is refuted and cites no card"]);
});

test("a plan accepted for different hypotheses than the product compares: the accepted plan's hash is recomputed and named", () => {
  const p1 = planOf("plan-1", { hypotheses: [hyp("H1"), hyp("H2")] });
  const p2 = planOf("plan-2", { hypotheses: [hyp("H1"), hyp("H3")] });
  const dir = make([proposed(p1), proposed(p2), accepted("plan-2"), cardItem("c1"), draftItem(productOf({ hypotheses: [H("H1"), H("H2", "open")] }))]);
  expect(verifyCase(dir).ok).toBe(true);
  const hash = sha256Hex(canonical(p2 as unknown as Json));
  expect(problems(dir)).toEqual([`entry 8: draft 1: hypothesis "H2" is not one the accepted plan held (H1, H3); the plan accepted before it is plan-2, hash ${hash}`]);
});

test("a hypotheses part with no plan accepted before it is named", () => {
  const dir = make([cardItem("c1"), draftItem(productOf({ hypotheses: [H("H1")] }))]);
  expect(problems(dir)).toEqual(['entry 5: draft 1: hypothesis "H1" is not one the accepted plan held (none); there is no accepted plan before it']);
});

test("a draft stating a hypotheses part written by an actor that is not the assemble stage's agent is named; a person's edit that keeps the part is not", () => {
  const body = productOf({ hypotheses: [H("H1"), H("H2", "open")] });
  for (const [who, name] of [[person, "human analyst"], [sys, "system engine"], [{ kind: "persona", id: "p", seat: "s" }, "persona p"], [{ ...assembler, stage: "research" }, "agent analyst of the stage research"]] as const) {
    const dir = make([...HONEST(), draftItem(body, who)]);
    expect(problems(dir)).toEqual([`entry 7: draft 1: its hypotheses part was written by the ${name}; only the assemble stage's agent states one`]);
  }
  const edited = productOf({ hypotheses: [H("H1"), H("H2", "open")], summary: "edited by a person" });
  const kept = make([...HONEST(), draftItem(body), draftItem(edited, person, { reason: "edited" }, 2)]);
  expect(problems(kept)).toEqual([]);
  const changed = productOf({ hypotheses: [H("H1", "open"), H("H2", "open")] });
  const forged = make([...HONEST(), draftItem(body), draftItem(changed, person, { reason: "edited" }, 2)]);
  expect(problems(forged)).toEqual(["entry 8: draft 2: its hypotheses part was written by the human analyst; only the assemble stage's agent states one"]);
});

test("a plan.proposed whose hypotheses, tests or needs break the rule is named, by the sentence buildPlan uses; needs are held to the bound lock's allow-lists", () => {
  const bad = (extra: Record<string, unknown>, sub: Record<string, unknown> = {}, flow: unknown = FLOW) => problems(make([proposed(planOf("plan-1", extra, sub))], flow === null ? {} : { flow }));
  expect(bad({ hypotheses: [hyp("h1")] })).toEqual(['entry 4: plan plan-1: a hypothesis id must be one of H1, H2, H3, H4, H5, H6 exactly as spelt, not "h1"']);
  expect(bad({ hypotheses: [hyp("H1", { statement: "s".repeat(201) })] })).toEqual(["entry 4: plan plan-1: hypothesis H1's statement is 201 characters; the most is 200"]);
  expect(bad({ hypotheses: ["H1", "H2", "H3", "H4", "H5", "H6", "H7"].map((i) => hyp(i)) })).toEqual(["entry 4: plan plan-1: a plan states at most 6 hypotheses, not 7"]);
  expect(bad({ hypotheses: [hyp("H1")] }, { tests: ["H2"] })).toEqual(['entry 4: plan plan-1: sub-goal "t1" tests "H2", which is not a hypothesis this plan states (H1)']);
  expect(bad({ needs: { skills: ["Sat-Ach"] } })).toEqual(['entry 4: plan plan-1: needs.skills names "Sat-Ach", which this loop does not allow (sat-ach)']);
  expect(bad({ needs: { personas: ["admin"] } })).toEqual(['entry 4: plan plan-1: needs.personas names "admin", which this loop does not allow (analyst)']);
  expect(bad({ needs: { skills: ["sat-ach"], personas: ["analyst"] } })).toEqual([]);
  // a bound version with no flow allows no needs
  expect(bad({ needs: { skills: ["sat-ach"] } }, {}, null)).toEqual(['entry 4: plan plan-1: needs.skills names "sat-ach", which this loop does not allow (none)']);
});

const researchOut = (subgoals: unknown[]) => (blobs: BlobStore): unknown => blobs.put(JSON.stringify({ subgoals, requested: [] }), "application/json");
function withResearch(subgoals: unknown[], flowIn: unknown = FLOW, reason: string | null = null, outcome: "pass" | "fail" = "pass"): string {
  const flow = flowIn === null ? undefined : flowIn;
  const caseId = "CASE-1";
  n += 1;
  const dir = join(tmp, `r${n}`, caseId);
  mkdirSync(dir, { recursive: true });
  const blobs = new BlobStore(join(dir, "blobs"));
  const output = researchOut(subgoals)(blobs);
  let tick = 0;
  const ledger = Ledger.open(join(dir, "ledger.sqlite"), caseId, { now: () => new Date(Date.UTC(2026, 9, 1, 0, 0, tick++)).toISOString() });
  const lock = blobs.put(JSON.stringify({ loop: "cti", items: [], ...(flow === undefined ? {} : { flow }) }), "application/json");
  ledger.append({ type: "case.created", payload: { id: caseId, title: "t", asked: "a", why: "w", starting: [], window: WIN, objective: null, marking: "TLP:AMBER" }, actor: sys } as never);
  ledger.append({ type: "loop.bound", payload: { loop: "cti", version: 1, hash: "b".repeat(64), lock }, actor: sys } as never);
  ledger.append({ type: "run.started", payload: { run: "run-1", pipeline: "cti", pipeline_hash: "b".repeat(64), stages: STAGES, ...(flow === undefined ? {} : { flow: true }) }, actor: sys } as never);
  ledger.append({ type: "plan.proposed", payload: { plan: planOf("plan-1") }, actor: assembler } as never);
  ledger.append({ ...accepted("plan-1"), actor: person } as never);
  ledger.append({ type: "stage.started", payload: { stage: "research", attempt: 1 }, actor: sys } as never);
  ledger.append({ type: "stage.finished", payload: { stage: "research", attempt: 1, outcome, draft_hash: null, output, reason }, actor: sys } as never);
  ledger.close();
  return dir;
}
const sub = (over: Record<string, unknown>) => ({ id: "g1", title: "t1", outcome: "answered", cards: [], note: "n", ...over });
const issue = (over: Record<string, unknown> = {}) => ({ kind: "gap", text: "a gap", ...over });

test("a research output whose issues break the rule is named: an unknown kind, nine issues, a step of another sub-goal, a text of 301 characters", () => {
  expect(problems(withResearch([sub({ issues: [issue()] })]))).toEqual([]);
  expect(problems(withResearch([sub({ issues: Array.from({ length: 8 }, () => issue({ text: "x".repeat(300) })) })]))).toEqual([]);
  expect(problems(withResearch([sub({ issues: [issue({ kind: "Gap" })] })]))).toEqual(['entry 7: research output, sub-goal g1: issue 1\'s kind must be one of blocked, gap, conflict, weak-source, not "Gap"']);
  expect(problems(withResearch([sub({ issues: Array.from({ length: 9 }, () => issue()) })]))).toEqual(["entry 7: research output, sub-goal g1: a sub-goal logs at most 8 issues, not 9"]);
  expect(problems(withResearch([sub({ issues: [issue({ step: "s9" })] })]))).toEqual(['entry 7: research output, sub-goal g1: issue 1 names the step "s9", which is not a step of this sub-goal (s1)']);
  expect(problems(withResearch([sub({ issues: [issue({ text: "x".repeat(301) })] })]))).toEqual(["entry 7: research output, sub-goal g1: issue 1's text must be 1 to 300 characters, not 301"]);
});

test("an unmet send-back from a loop that declares no replans, or with no blocked sub-goal in its output, is named", () => {
  const reason = `${UNMET_PREFIX}: g1 "t1". Re-plan a route for it, or leave it.`;
  expect(problems(withResearch([sub({ outcome: "blocked" })], FLOW, reason, "fail"))).toEqual([]);
  expect(problems(withResearch([sub({ outcome: "blocked" })], { caps: {}, edges: { "research>plan": "replans" } }, reason, "fail"))).toEqual(["entry 7: the stage research sent the work back as unmet, and the loop this run bound declares no replans"]);
  expect(problems(withResearch([sub({ outcome: "blocked" })], { caps: { replans: 0 }, edges: { "research>plan": "replans" } }, reason, "fail"))).toEqual(["entry 7: the stage research sent the work back as unmet, and the loop this run bound declares no replans"]);
  expect(problems(withResearch([sub({ outcome: "blocked" })], null, reason, "fail"))).toEqual(["entry 7: the stage research sent the work back as unmet, and the loop this run bound declares no replans"]);
  expect(problems(withResearch([sub({ outcome: "answered" })], FLOW, reason, "fail"))).toEqual(["entry 7: the stage research sent the work back as unmet, and its output holds no blocked sub-goal"]);
});

test("a draft by the assemble agent that omits the part, under an accepted plan that states hypotheses, is named; a person's edit, a plan with none and a loop with no flow are not", () => {
  const bare = productOf({});
  const dir = make([...HONEST(), draftItem(bare)], { flow: FLOW });
  expect(verifyCase(dir).ok).toBe(true);
  expect(problems(dir)).toEqual([`entry 7: draft 1: the accepted plan states hypotheses (H1, H2), and this draft compares none: compare each once; the plan accepted before it is plan-1, hash ${P1_HASH}`]);
  expect(problems(make([...HONEST(), draftItem(bare, person)], { flow: FLOW }))).toEqual([]);
  expect(problems(make([proposed(planOf("plan-1")), accepted("plan-1"), cardItem("c1"), draftItem(bare)], { flow: FLOW }))).toEqual([]);
  expect(problems(make([...HONEST(), draftItem(bare)]))).toEqual([]);
});
