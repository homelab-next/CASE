// Measures of performance, computed from the ledger. ONE shared module: the feedback stage records what these functions make, and verify and the structured lessons compute them again from the entries before each
// recording, so a recorded figure is never trusted. Pure: no clock, no model, no random draw.
import { isPlainObject } from "./canonical";
import { fold, runUsage } from "./state";
import type { CaseState } from "./state";
import type { Entry } from "./types";

export const MOP_IDS = ["elapsed_seconds", "queries_run", "query_cost", "model_tokens", "steps_blocked", "send_backs", "checks_failed"] as const;
/** The measures of performance of a flow (CTI flow, task 5); recorded only when the objective lists them. */
export const FLOW_MOP_IDS = ["back_edges_total", "passes_by_stage", "loose_ends_pursued", "challenges_blocking", "tokens_by_stage"] as const;
export interface Mop { measure: string; value: number | string; note: string }

/** The entries of the current run: from the last run.started. */
export function runEntries(entries: readonly Entry[]): readonly Entry[] {
  let from = 0;
  entries.forEach((e, i) => { if (e.type === "run.started") from = i; });
  return entries.slice(from);
}

/** Measures of performance from the entries of the current run (from its run.started), and the case's usage figures for the run. */
export function computeMops(entries: readonly Entry[], state: Readonly<CaseState>): Mop[] {
  const run = runEntries(entries);
  const started = run.find((e) => e.type === "run.started");
  const published = [...run].reverse().find((e) => e.type === "product.published");
  const end = published ?? run.at(-1);
  const seconds = started === undefined || end === undefined ? 0 : Math.max(0, Math.floor((Date.parse(end.ts) - Date.parse(started.ts)) / 1000));
  const count = (pick: (e: Entry) => boolean): number => run.filter(pick).length;
  const cost = new Map<string, number>();
  for (const e of run) if (e.type === "query.result" && e.payload.cost !== null) cost.set(e.payload.cost.unit, (cost.get(e.payload.cost.unit) ?? 0) + e.payload.cost.amount);
  const spent = cost.size === 0 ? "0" : [...cost].map(([unit, amount]) => `${amount} ${unit}`).join(", ");
  const { usage } = runUsage(state as CaseState);
  return [
    { measure: "elapsed_seconds", value: seconds, note: "from the start of the run to the product being published" },
    { measure: "queries_run", value: count((e) => e.type === "query.issued"), note: "queries issued in this run" },
    { measure: "query_cost", value: spent, note: "the cost the sources reported, by unit" },
    { measure: "model_tokens", value: usage.input + usage.output, note: "input and output tokens of this run" },
    { measure: "steps_blocked", value: count((e) => e.type === "step.finished" && (e.payload.outcome === "blocked" || e.payload.outcome === "failed")), note: "plan steps that ended blocked or failed" },
    { measure: "send_backs", value: count((e) => e.type === "stage.sent_back"), note: "times work was sent back to an earlier stage" },
    { measure: "checks_failed", value: count((e) => e.type === "check.run" && !e.payload.pass), note: "check results that did not pass" },
  ];
}

/** `name total` per stage, in the order the stages first appear. */
const byStage = (pairs: readonly [string, number][]): string => {
  const sum = new Map<string, number>();
  for (const [stage, n] of pairs) sum.set(stage, (sum.get(stage) ?? 0) + n);
  return sum.size === 0 ? "none" : [...sum].map(([stage, n]) => `${stage} ${n}`).join(", ");
};

/** The flow's measures of performance from the entries of the current run. */
export function computeFlowMops(entries: readonly Entry[]): Mop[] {
  const run = runEntries(entries);
  const pursued = run.reduce((n, e) => n + (e.type === "looseends.assessed" ? e.payload.pursued.length : 0), 0);
  const blocking = run.filter((e) => e.type === "challenge.raised" && isPlainObject(e.payload.challenge) && e.payload.challenge.severity === "must_address").length;
  return [
    { measure: "back_edges_total", value: run.filter((e) => e.type === "stage.sent_back").length, note: "back edges the run took" },
    { measure: "passes_by_stage", value: byStage(run.flatMap((e): [string, number][] => (e.type === "stage.started" ? [[e.payload.stage, 1]] : []))), note: "starts of each stage" },
    { measure: "loose_ends_pursued", value: pursued, note: "loose ends the loose-ends stage chose to follow" },
    { measure: "challenges_blocking", value: blocking, note: "challenges raised that had to be addressed" },
    { measure: "tokens_by_stage", value: byStage(run.flatMap((e): [string, number][] => (e.type === "model.response" && e.stage !== null ? [[e.stage, e.payload.usage.input + e.payload.usage.output]] : []))), note: "input and output tokens of each stage" },
  ];
}

/** Code's gap sentence for a measure past its target (a target is the most the measure should be); null at or under it, or when either is not a number. */
export function gapSentence(measure: string, value: unknown, target: unknown): string | null {
  return typeof value === "number" && typeof target === "number" && value > target ? `${measure} ${value} vs target ${target}` : null;
}

/** The numeric targets the run's loop was bound with (the lock's objective_targets, the latest loop.bound); empty when it was bound with none. `text` reads a blob of the case. */
export function boundTargets(entries: readonly Entry[], text: (hash: string) => string | null): Record<string, number> {
  const bound = entries.findLast((e) => e.type === "loop.bound");
  if (bound === undefined || bound.type !== "loop.bound") return {};
  let lock: unknown = null;
  try { const body = text(bound.payload.lock.blob); lock = body === null ? null : JSON.parse(body); } catch { lock = null; }
  const targets = isPlainObject(lock) && isPlainObject(lock.objective_targets) ? lock.objective_targets : {};
  return Object.fromEntries(Object.entries(targets).filter((x): x is [string, number] => typeof x[1] === "number"));
}

/** Each recorded measure of performance of these entries with what the ledger before its recording makes of it (null: no measure code computes). One commit records a batch, so a batch is computed from before its first. */
export function recomputedMops(entries: readonly Entry[]): { entry: Extract<Entry, { type: "feedback.recorded" }>; made: Mop | null }[] {
  const out: { entry: Extract<Entry, { type: "feedback.recorded" }>; made: Mop | null }[] = [];
  let batch: Mop[] | null = null;
  entries.forEach((e, i) => {
    if (e.type !== "feedback.recorded" || e.payload.kind !== "mop") { batch = null; return; }
    if (batch === null) { const before = entries.slice(0, i); batch = [...computeMops(before, fold(before)), ...computeFlowMops(before)]; }
    out.push({ entry: e, made: batch.find((m) => m.measure === e.payload.measure) ?? null });
  });
  return out;
}

/** The current run's gaps, from the figures computed again and the bound targets: nothing a row says of its own value or target is used. */
export function gapsRecorded(entries: readonly Entry[], targets: Readonly<Record<string, number>>): { measure: string; sentence: string }[] {
  const from = entries.findLastIndex((e) => e.type === "run.started");
  const seen = new Set<string>();
  return recomputedMops(entries).flatMap(({ entry, made }) => {
    if (entry.seq <= (entries[from]?.seq ?? 0) || made === null || seen.has(made.measure)) return [];
    seen.add(made.measure);
    const sentence = gapSentence(made.measure, made.value, Object.hasOwn(targets, made.measure) ? targets[made.measure] : undefined);
    return sentence === null ? [] : [{ measure: made.measure, sentence }];
  });
}
