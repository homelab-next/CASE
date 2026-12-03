// CTI flow, task 6b: the measures of a case's run, from the LEDGER ONLY (a view of its entries and blobs): passes and tokens by stage, back-edges by edge, caps hit, pauses and stalls. The discipline sheet adds them for the
// loops with a flow only when asked (a cti setup). Synthetic only.
import { expect, test } from "bun:test";
import * as discipline from "../../src/synth/discipline";
import type { LedgerView } from "../../src/synth/discipline";

const LOCK = "a".repeat(64);
const entry = (seq: number, type: string, payload: Record<string, unknown>, stage: string | null = null) => ({ seq, ts: "2026-10-02T08:00:00.000Z", type, payload, stage });
const view = (id: string, loop: string, entries: ReturnType<typeof entry>[], flow = true): LedgerView => ({
  id, loop, own: [], blobText: (b: string) => (b === LOCK ? JSON.stringify(flow ? { flow: { caps: {} } } : {}) : null),
  entries: [entry(1, "case.created", {}), entry(2, "loop.bound", { loop, lock: { blob: LOCK, bytes: 1 } }), ...entries],
});
const started = (seq: number, stage: string) => entry(seq, "stage.started", { stage, attempt: 1 }, stage);
const answered = (seq: number, stage: string, input: number, output: number) => entry(seq, "model.response", { usage: { input, output, reasoning: 5 } }, stage);
const back = (seq: number, from: string, to: string) => entry(seq, "stage.sent_back", { from, to, reason: "r", count: 1 });
const paused = (seq: number, reason: string, hold?: Record<string, unknown>) => entry(seq, "run.paused", { reason, ...(hold === undefined ? {} : { hold }) });

const run = [
  started(3, "plan"), answered(4, "plan", 10, 1), started(5, "research"), started(6, "assemble"), answered(7, "assemble", 100, 20), back(8, "challenge", "assemble"), started(9, "assemble"), answered(10, "assemble", 150, 30),
  back(11, "challenge", "assemble"),
  paused(12, "Challenge has sent work back to Assemble: the cap on adversarial_routebacks is 2 and 2 are used. Last reason: no", { kind: "send_back", edge: "challenge->assemble" }),
  paused(13, "Research has sent work back to Plan 3 times. Last reason: no", { kind: "send_back", edge: "research->plan" }),
  paused(14, "Assemble has run 5 times", { kind: "stage_runs", stage: "assemble" }),
  paused(15, "The model budget for this run is used up (620000 of 600000 tokens). Raise it and resume."),
  paused(16, "Assemble's output failed its schema twice: x"),
  paused(17, "waiting on child CASE-9: x", { kind: "child", stage: "s", child: "CASE-9" }),
];

test("the facts of a run: passes and tokens by stage, back-edges by edge, caps hit, pauses and stalls, the assemble stages' input tokens", () => {
  const facts = (discipline as unknown as { flowFactsOf?: (v: LedgerView) => unknown }).flowFactsOf?.(view("CASE-1", "cti-rollup-5", run));
  expect(facts).toEqual({
    passes: { plan: 1, research: 1, assemble: 2 },
    back_edges: { "challenge->assemble": 2 },
    caps_hit: { adversarial_routebacks: 1, send_back: 1, stage_runs: 1, token_budget: 1 },
    tokens: { plan: { input: 10, output: 1, reasoning: 5 }, assemble: { input: 250, output: 50, reasoning: 10 } },
    assemble_input_tokens: 250,
    pauses: 5,
    stalls: 2,
  });
});

test("the sheet adds the flow loops' cases only when asked, and a sheet not asked is as it was", () => {
  const views = [view("CASE-1", "cti-rollup-5", run), view("CASE-2", "intake-triage", [started(3, "plan")], false)];
  const plain = discipline.disciplineOf(views, null);
  expect(Object.keys(plain).sort()).toEqual(["cases", "format", "totals"]);
  expect(plain.cases).toEqual([]);
  const sheet = (discipline.disciplineOf as (v: readonly LedgerView[], r: null, o: { flow: boolean }) => unknown)(views, null, { flow: true }) as { cases: unknown[]; flow?: { cases: { case: string; loop: string; passes: Record<string, number> }[]; totals: unknown } };
  expect(sheet.cases).toEqual([]);
  expect(sheet.flow?.cases.map((c) => [c.case, c.loop])).toEqual([["CASE-1", "cti-rollup-5"]]);
  expect(sheet.flow?.totals).toEqual({ cases: 1, passes: 4, back_edges: 2, caps_hit: 4, pauses: 5, stalls: 2, tokens_input: 260, tokens_output: 51 });
});

test("a cap is read from what held the pause, never from a text a model wrote into a reason", () => {
  const forged = [
    paused(3, "Assemble's output failed its schema twice: x: the cap on replans is 1 and 1 are used"),
    paused(4, "Challenge has sent work back to Assemble 3 times. Last reason: the cap on replans is 1 and 1 are used", { kind: "send_back", edge: "challenge->assemble" }),
  ];
  expect(discipline.flowFactsOf(view("CASE-3", "cti-lite", forged))).toMatchObject({ caps_hit: { send_back: 1 }, pauses: 2, stalls: 1 });
});
