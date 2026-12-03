// CTI flow, task 5: the flow's measures of performance, hand-counted on a fixture ledger, recorded only when the objective lists them, once; and the gap sentence code writes against a target.
import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gapSentence, gapsRecorded } from "../../src/core/lessons-structured";
import { Workbench } from "../../src/core/workbench";
import type { Entry } from "../../src/core/types";
import { loadRegistry } from "../../src/modules/registry-record";
import { computeFlowMops, FLOW_MOP_IDS, recordMops } from "../../src/pipeline/feedback";
import { EntryBuilder } from "../helpers/entries";
import { sampleRoot } from "../helpers/sample-root";

const START = { run: "run-1", pipeline: "p", pipeline_hash: "h", stages: [] };
const usage = (input: number, output: number) => ({ request: "r", response: { blob: "0".repeat(64), bytes: 0 }, stop: "end" as const, usage: { input, output, reasoning: 0 }, served_by: "m", reasoning: null });
const raised = (id: string, severity: string) => ({ challenge: { id, draft_hash: "d", severity, text: "t" } }) as never;

function ledger(): Entry[] {
  const b = new EntryBuilder();
  b.add("run.started", { ...START, run: "run-0" });
  b.add("stage.started", { stage: "plan", attempt: 1 }, { stage: "plan" });
  b.add("stage.sent_back", { from: "a", to: "b", reason: "r", count: 1 });
  b.add("run.finished", { outcome: "stopped" });
  b.add("run.started", START);
  for (const stage of ["frame", "plan", "research", "plan", "research"]) b.add("stage.started", { stage, attempt: 1 }, { stage });
  b.add("model.response", usage(10, 5), { stage: "frame" });
  b.add("model.response", usage(20, 10), { stage: "plan" });
  b.add("model.response", usage(1, 2), { stage: "plan" });
  b.add("looseends.assessed", { candidates: ["L1", "L2", "L3"], pursued: ["L1", "L2"], dropped: [] }, { stage: "loose-ends" });
  b.add("looseends.assessed", { candidates: ["L3"], pursued: ["L3"], dropped: [] }, { stage: "loose-ends" });
  b.add("challenge.raised", raised("ch1", "must_address"));
  b.add("challenge.raised", raised("ch2", "consider"));
  b.add("challenge.raised", raised("ch3", "must_address"));
  b.add("stage.sent_back", { from: "challenge", to: "assemble", reason: "r", count: 1 });
  b.add("stage.sent_back", { from: "research", to: "plan", reason: "r", count: 1 });
  return b.entries;
}

test("the five flow measures equal the hand counts of the current run", () => {
  const got = Object.fromEntries(computeFlowMops(ledger()).map((m) => [m.measure, m.value]));
  expect(got).toEqual({ back_edges_total: 2, passes_by_stage: "frame 1, plan 2, research 2", loose_ends_pursued: 3, challenges_blocking: 2, tokens_by_stage: "frame 15, plan 33" });
  expect(computeFlowMops(ledger()).map((m) => m.measure)).toEqual([...FLOW_MOP_IDS]);
  expect([...FLOW_MOP_IDS]).toHaveLength(5);
});

test("a gap sentence is code's: past the target, none at the target, none with no number to hold it to", () => {
  expect(gapSentence("send_backs", 5, 2)).toBe("send_backs 5 vs target 2");
  expect(gapSentence("send_backs", 2, 2)).toBeNull();
  expect(gapSentence("send_backs", 1, 2)).toBeNull();
  expect(gapSentence("send_backs", 5, undefined)).toBeNull();
  expect(gapSentence("passes_by_stage", "plan 2", 2)).toBeNull();
  expect(gapSentence("send_backs", 5, "2")).toBeNull();
});

test("recorded once, only what the objective lists, with the gap in the note when asked for", () => {
  const dir = mkdtempSync(join(tmpdir(), "mops-flow-"));
  const sample = sampleRoot(dir);
  const file = join(sample.root, "context", "objective.yaml");
  writeFileSync(file, readFileSync(file, "utf8").replace(/measures:[\s\S]*$/, "measures:\n  - { id: queries_run, kind: mop, title: Queries, target: 20 }\n  - { id: back_edges_total, kind: mop, title: Back edges, target: 0 }\n  - { id: loose_ends_pursued, kind: mop, title: Loose ends }\n  - { id: challenges_blocking, kind: mop, title: Blocking, target: 0 }\n"));
  const registry = loadRegistry([{ path: sample.root, trusted: true, credentials: [] }]);
  const wb = Workbench.open(join(dir, "wb"), { onError: () => {} });
  try {
    const person = { kind: "human" as const, id: "analyst" };
    const s = wb.createCase({ title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: "sample-objective", marking: "TLP:GREEN" }, person);
    const targets = { queries_run: 20, back_edges_total: 0, challenges_blocking: 0 };
    const lock = s.blobs.put(JSON.stringify({ loop: "l", items: [], objective_targets: targets }));
    s.commit(() => [{ type: "loop.bound", actor: person, payload: { loop: "investigation", version: 1, hash: "b".repeat(64), lock } }]);
    s.commit((_st, ids) => [{ type: "run.started", actor: person, payload: { ...START, run: ids.next("run") } }]);
    s.commit((st) => [{ type: "stage.sent_back", actor: person, run: st.run.id, payload: { from: "checks", to: "assemble", reason: "r", count: 1 } }]);
    recordMops(s, registry, () => {}, { gaps: true });
    recordMops(s, registry, () => {}, { gaps: true });
    const mops = s.entries().flatMap((e) => (e.type === "feedback.recorded" ? [e.payload] : []));
    expect(mops.map((m) => m.measure)).toEqual(["queries_run", "back_edges_total", "loose_ends_pursued", "challenges_blocking"]);
    expect(mops[0]!.note).toBe("queries issued in this run");
    expect(mops[1]!.note).toEndWith("; back_edges_total 1 vs target 0");
    expect(mops[2]!.note).not.toContain("vs target");
    expect(mops[3]!.note).not.toContain("vs target");
    expect(gapsRecorded(s.entries(), targets)).toEqual([{ measure: "back_edges_total", sentence: "back_edges_total 1 vs target 0" }]);
  } finally {
    wb.close();
    sample.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
