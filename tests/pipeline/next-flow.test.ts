// CTI flow, task 1 (pure): nextStep reads `pipeline.flow`. Each cap binds at the cap and not one under it; the constant SEND_BACK_CAP (3) bounds a manifest cap that is
// higher; a person's resume sets the counters aside; a cap of 0 refuses the first send-back; and a back-edge with no new card and no new draft since the previous one on
// its edge is refused. Counters are folds of the ledger (`stage.sent_back` entries), never the number an entry carries.
import { expect, test } from "bun:test";
import type { Json } from "../../src/core/canonical";
import { canonical } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { flowTotals } from "../../src/core/flow";
import { fold } from "../../src/core/state";
import type { CaseState } from "../../src/core/state";
import type { Draft, Plan, Product, StageDef } from "../../src/core/types";
import { nextStep, SEND_BACK_CAP } from "../../src/pipeline/next";
import type { Pipeline, StageManifest } from "../../src/pipeline/manifests";
import { card, EntryBuilder } from "../helpers/entries";

const sm = (id: string, order: number, over: Partial<StageManifest> = {}): StageManifest => ({
  id, title: id[0]!.toUpperCase() + id.slice(1), phase: null, runs: "script", gate: null, reviews: false, model: null,
  hash: `h-${id}`, order, role: "checks", tools: [], schema: null, on_pass: null, on_fail: null, ...over,
});
const EDGES: Record<string, string | null> = {
  "research>plan": "replans", "assemble>research": "senior_data_requests", "challenge>research": "adversarial_routebacks", "challenge>assemble": "adversarial_routebacks",
  "checks>assemble": null, "evaluate>assemble": null, "publish>assemble": null,
};
const pipe = (caps: Record<string, number>, challengeFail = "assemble"): Pipeline => ({
  id: "default", hash: "ph",
  stages: [
    sm("frame", 1, { on_pass: "plan" }),
    sm("plan", 2, { gate: "plan", on_pass: "research" }),
    sm("research", 3, { on_pass: "assemble", on_fail: "plan" }),
    sm("assemble", 4, { on_pass: "checks", on_fail: "research" }),
    sm("checks", 5, { reviews: true, on_pass: "evaluate", on_fail: "assemble" }),
    sm("evaluate", 6, { reviews: true, on_pass: "challenge", on_fail: "assemble" }),
    sm("challenge", 7, { reviews: true, on_pass: "publish", on_fail: challengeFail }),
    sm("publish", 8, { gate: "publish", on_pass: "feedback", on_fail: "assemble" }),
    sm("feedback", 9),
  ],
  flow: { caps, edges: EDGES },
} as Pipeline);
const defs: StageDef[] = pipe({}).stages.map(({ id, title, phase, runs, gate, reviews, model }) => ({ id, title, phase, runs, gate, reviews, model }));

const product = (n: number): Product => ({
  objective: "o", question: "q", marking: "TLP:GREEN", summary: `s${n}`, key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "", sources: [], assumptions: [], change: "",
});
const draft = (n: number): Draft => {
  const p = product(n);
  return { n, hash: sha256Hex(canonical(p as unknown as Json)), author: { kind: "system", id: "t" }, product: p, reason: "r" };
};
const plan: Plan = { id: "plan-1", goal: "g", window: { from: null, to: null }, subgoals: [], steps: [] };

function run(go: (b: EntryBuilder) => void): CaseState {
  const b = new EntryBuilder();
  b.add("case.created", { id: "case-1", title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" });
  b.add("run.started", { run: "run-1", pipeline: "default", pipeline_hash: "ph", stages: defs, flow: true });
  go(b);
  return fold(b.entries);
}
const started = (b: EntryBuilder, stage: string) => b.add("stage.started", { stage, attempt: 1 });
const failed = (b: EntryBuilder, stage: string, reason = "no good") => { started(b, stage); b.add("stage.finished", { stage, attempt: 1, outcome: "fail", draft_hash: null, output: null, reason }); };
const sentBack = (b: EntryBuilder, edge: string, count: number) => { const [from, to] = edge.split(">"); b.add("stage.sent_back", { from: from!, to: to!, reason: "r", count }); };
/** `n` send-backs along each named edge, then `stage` fails: what the engine decides next. New cards and drafts are made between them, so the progress rule is quiet. */
const afterSendBacks = (stage: string, edges: Record<string, number>): ((b: EntryBuilder) => void) => (b) => {
  let k = 0;
  for (const [edge, n] of Object.entries(edges)) for (let i = 1; i <= n; i++) { b.add("card.created", { card: card(`c${++k}`) }); sentBack(b, edge, i); }
  b.add("card.created", { card: card(`c${++k}`) });
  failed(b, stage);
};
const PAUSE = (text: string, edge: string) => ({ kind: "pause" as const, reason: text, hold: { kind: "send_back" as const, edge } });

test("replans: research>plan at the cap of 2 pauses with the send_back hold; one under it starts", () => {
  const caps = { replans: 2 };
  expect(nextStep(run(afterSendBacks("research", { "research>plan": 1 })), pipe(caps))).toMatchObject({ kind: "start", stage: "plan", sent_back: { from: "research", to: "plan", count: 2 } });
  expect(nextStep(run(afterSendBacks("research", { "research>plan": 2 })), pipe(caps))).toEqual(
    PAUSE("Research has sent work back to Plan: the cap on replans is 2 and 2 are used. Last reason: no good", "research>plan"));
});

test("senior data requests: assemble>research at the cap of 1", () => {
  const caps = { senior_data_requests: 1 };
  expect(nextStep(run(afterSendBacks("assemble", {})), pipe(caps))).toMatchObject({ kind: "start", stage: "research", sent_back: { count: 1 } });
  expect(nextStep(run(afterSendBacks("assemble", { "assemble>research": 1 })), pipe(caps))).toEqual(
    PAUSE("Assemble has sent work back to Research: the cap on senior_data_requests is 1 and 1 are used. Last reason: no good", "assemble>research"));
});

test("adversarial route-backs: challenge>research and challenge>assemble count together against one cap", () => {
  const caps = { adversarial_routebacks: 2 };
  // one on each edge: two used, the cap of 2 binds whichever edge the next one takes
  const used = afterSendBacks("challenge", { "challenge>research": 1, "challenge>assemble": 1 });
  expect(nextStep(run(used), pipe(caps, "assemble"))).toEqual(
    PAUSE("Challenge has sent work back to Assemble: the cap on adversarial_routebacks is 2 and 2 are used. Last reason: no good", "challenge>assemble"));
  expect(nextStep(run(used), pipe(caps, "research"))).toMatchObject({ kind: "pause", hold: { kind: "send_back", edge: "challenge>research" } });
  // one used: one under the cap
  expect(nextStep(run(afterSendBacks("challenge", { "challenge>research": 1 })), pipe(caps, "assemble"))).toMatchObject({ kind: "start", stage: "assemble", sent_back: { count: 1 } });
});

test("total_backedges counts every edge: at 4 of 4 the next send-back on any edge pauses; at 3 it starts", () => {
  const caps = { total_backedges: 4 };
  const three = afterSendBacks("checks", { "research>plan": 1, "assemble>research": 1, "evaluate>assemble": 1 });
  expect(flowTotals(run(three).run)).toMatchObject({ total: 3 });
  expect(nextStep(run(three), pipe(caps))).toMatchObject({ kind: "start", stage: "assemble" });
  const four = afterSendBacks("checks", { "research>plan": 1, "assemble>research": 1, "evaluate>assemble": 1, "checks>assemble": 1 });
  expect(nextStep(run(four), pipe(caps))).toEqual(PAUSE("Checks has sent work back to Assemble: the cap on total_backedges is 4 and 4 are used. Last reason: no good", "checks>assemble"));
});

test("a person's resume at the pause sets the counters aside: a fresh allowance, and the next send-back starts", () => {
  const caps = { replans: 1, total_backedges: 1 };
  const state = run((b) => {
    afterSendBacks("research", { "research>plan": 1 })(b);
    b.add("run.paused", { reason: "x", hold: { kind: "send_back", edge: "research>plan" } });
    b.add("run.resumed", {}, { actor: { kind: "human", id: "analyst" } });
  });
  expect(nextStep(state, pipe(caps))).toMatchObject({ kind: "start", stage: "plan", sent_back: { from: "research", to: "plan", count: 2 } });
  // a resume by the engine sets nothing aside
  const forged = run((b) => {
    afterSendBacks("research", { "research>plan": 1 })(b);
    b.add("run.paused", { reason: "x", hold: { kind: "send_back", edge: "research>plan" } });
    b.add("run.resumed", {}, { actor: { kind: "system", id: "engine" } });
  });
  expect(nextStep(forged, pipe(caps))).toMatchObject({ kind: "pause" });
});

test("a cap of 0 refuses the first send-back", () => {
  expect(nextStep(run(afterSendBacks("research", {})), pipe({ replans: 0 }))).toEqual(
    PAUSE("Research has sent work back to Plan: the cap on replans is 0 and 0 are used. Last reason: no good", "research>plan"));
});

test("a manifest cap above the constant is bounded by the constant 3", () => {
  expect(SEND_BACK_CAP).toBe(3);
  const caps = { replans: 3, total_backedges: 8 };
  expect(nextStep(run(afterSendBacks("research", { "research>plan": 2 })), pipe(caps))).toMatchObject({ kind: "start", stage: "plan" });
  // a cap carried by something that parsed above the ceiling (a hand-built pipeline) is still bounded at 3
  expect(nextStep(run(afterSendBacks("research", { "research>plan": 3 })), pipe({ replans: 9 }))).toMatchObject({ kind: "pause", hold: { kind: "send_back", edge: "research>plan" } });
});

test("the counter is the ledger's: a send-back entry that carries a lower count does not lower it", () => {
  const state = run((b) => {
    for (const k of [1, 2]) { b.add("card.created", { card: card(`c${k}`) }); b.add("stage.sent_back", { from: "research", to: "plan", reason: "r", count: 1 }); }
    b.add("card.created", { card: card("c3") });
    failed(b, "research");
  });
  expect(flowTotals(state.run)).toMatchObject({ total: 2, byEdge: { "research>plan": 2 } });
  expect(nextStep(state, pipe({ replans: 2 }))).toMatchObject({ kind: "pause" });
});

test("a loop with no flow keeps the constant and no progress rule: two send-backs on one edge with nothing new in between are allowed", () => {
  const none: Pipeline = { ...pipe({}), flow: undefined } as Pipeline;
  delete (none as { flow?: unknown }).flow;
  const state = run((b) => { sentBack(b, "checks>assemble", 1); failed(b, "checks"); });
  expect(nextStep(state, none)).toMatchObject({ kind: "start", stage: "assemble", sent_back: { count: 2 } });
});

test("progress rule: a second send-back on an edge with no new card and no new draft since the first pauses, naming the edge", () => {
  const caps = { total_backedges: 6 };
  const stuck = run((b) => { b.add("draft.revised", { draft: draft(1) }); sentBack(b, "checks>assemble", 1); failed(b, "checks"); });
  expect(nextStep(stuck, pipe(caps))).toEqual(PAUSE("Checks has sent work back to Assemble again with no new card and no new draft since the last time (edge checks>assemble). Last reason: no good", "checks>assemble"));
  // a new draft is progress
  const drafted = run((b) => { b.add("draft.revised", { draft: draft(1) }); sentBack(b, "checks>assemble", 1); b.add("draft.revised", { draft: draft(2) }); failed(b, "checks"); });
  expect(nextStep(drafted, pipe(caps))).toMatchObject({ kind: "start", stage: "assemble", sent_back: { count: 2 } });
  // one new card is progress
  const carded = run((b) => { b.add("draft.revised", { draft: draft(1) }); sentBack(b, "checks>assemble", 1); b.add("card.created", { card: card("c1") }); failed(b, "checks"); });
  expect(nextStep(carded, pipe(caps))).toMatchObject({ kind: "start", stage: "assemble", sent_back: { count: 2 } });
  // the first send-back on an edge has no previous one
  expect(nextStep(run((b) => { b.add("draft.revised", { draft: draft(1) }); failed(b, "checks"); }), pipe(caps))).toMatchObject({ kind: "start", stage: "assemble", sent_back: { count: 1 } });
  // the rule is per edge: a send-back on another edge in between is not progress on this one but the other edge's first is fine
  const other = run((b) => { b.add("draft.revised", { draft: draft(1) }); sentBack(b, "checks>assemble", 1); failed(b, "evaluate"); });
  expect(nextStep(other, pipe(caps))).toMatchObject({ kind: "start", stage: "assemble", sent_back: { from: "evaluate", count: 1 } });
});

test("the progress rule bows to a person's resume: the pause it makes is lifted by one", () => {
  const caps = { total_backedges: 6 };
  const state = run((b) => {
    b.add("draft.revised", { draft: draft(1) }); sentBack(b, "checks>assemble", 1); failed(b, "checks");
    b.add("run.paused", { reason: "x", hold: { kind: "send_back", edge: "checks>assemble" } });
    b.add("run.resumed", {}, { actor: { kind: "human", id: "analyst" } });
  });
  expect(nextStep(state, pipe(caps))).toMatchObject({ kind: "start", stage: "assemble", sent_back: { count: 2 } });
});

test("allow_capped (a person's resume drives the first step) lets one more through a flow cap", () => {
  expect(nextStep(run(afterSendBacks("research", { "research>plan": 2 })), pipe({ replans: 2 }), { allow_capped: true })).toMatchObject({ kind: "start", stage: "plan", sent_back: { count: 3 } });
});
