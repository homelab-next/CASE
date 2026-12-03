import { Refused } from "../core/refused";
import type { CaseSession } from "../core/session";
import { runUsage } from "../core/state";
import type { CaseState } from "../core/state";
import type { Actor, Entry, EntryInput } from "../core/types";
import { gapSentence, runEntries } from "../core/lessons-structured";
import { isPlainObject } from "../core/canonical";
import type { Registry } from "../modules/registry";

export const MOP_IDS = ["elapsed_seconds", "queries_run", "query_cost", "model_tokens", "steps_blocked", "send_backs", "checks_failed"] as const;

const FEEDBACK: Actor = { kind: "system", id: "feedback" };

/** Measures of performance from the entries of the current run (from its run.started), and the case's usage figures for the run. */
export function computeMops(entries: readonly Entry[], state: Readonly<CaseState>): { measure: string; value: number | string; note: string }[] {
  let from = 0;
  entries.forEach((e, i) => { if (e.type === "run.started") from = i; });
  const run = entries.slice(from);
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

/** The measures of performance of a flow (CTI flow, task 5); recorded only when the objective lists them. */
export const FLOW_MOP_IDS = ["back_edges_total", "passes_by_stage", "loose_ends_pursued", "challenges_blocking", "tokens_by_stage"] as const;

/** `name total` per stage, in the order the stages first appear. */
const byStage = (pairs: readonly [string, number][]): string => {
  const sum = new Map<string, number>();
  for (const [stage, n] of pairs) sum.set(stage, (sum.get(stage) ?? 0) + n);
  return sum.size === 0 ? "none" : [...sum].map(([stage, n]) => `${stage} ${n}`).join(", ");
};

/** The flow's measures of performance from the entries of the current run. */
export function computeFlowMops(entries: readonly Entry[]): { measure: string; value: number | string; note: string }[] {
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

/** The target the objective gives each measure of performance. */
function targetsOf(state: Readonly<CaseState>, registry: Registry): Map<string, unknown> {
  const id = state.meta?.objective ?? null;
  const list = id === null ? undefined : registry.get("objective", id)?.body.measures;
  return new Map(!Array.isArray(list) ? [] : list.flatMap((x) => (typeof x === "object" && x !== null && !Array.isArray(x) && x.kind === "mop" && typeof x.id === "string" ? [[x.id, x.target] as const] : [])));
}

/** The ids of the objective's measures of one kind; null when the case has no objective, or its manifest is not loaded. */
function measuresOf(state: Readonly<CaseState>, registry: Registry, kind: "mop" | "moe"): string[] | null {
  const id = state.meta?.objective ?? null;
  if (id === null) return null;
  const m = registry.get("objective", id);
  if (m === null) return null;
  const list = m.body.measures;
  if (!Array.isArray(list)) return [];
  return list.flatMap((x) => (typeof x === "object" && x !== null && !Array.isArray(x) && x.kind === kind && typeof x.id === "string" ? [x.id] : []));
}

/**
 * Records this run's measures of performance, once each, as the feedback stage. All seven when the case has no objective; a flow's measures only when the objective lists them.
 * With `gaps` (a loop with flow.lessons structured), a number past its target carries code's gap sentence at the end of its note.
 */
export function recordMops(session: CaseSession, registry: Registry, onError: (error: unknown) => void, opts: { gaps?: boolean } = {}): void {
  session.commit((state) => {
    const named = state.meta?.objective ?? null;
    if (named !== null && registry.get("objective", named) === null) onError(new Error(`the objective "${named}" is not loaded, so every measure of performance is recorded`));
    const listed = measuresOf(state, registry, "mop");
    const entries = session.entries();
    let from = 0;
    entries.forEach((e, i) => { if (e.type === "run.started") from = i; });
    const done = new Set(entries.slice(from).flatMap((e) => (e.type === "feedback.recorded" && e.payload.kind === "mop" ? [e.payload.measure] : [])));
    const out: EntryInput[] = [];
    const targets = opts.gaps === true ? targetsOf(state, registry) : new Map<string, unknown>();
    for (const m of [...computeMops(entries, state), ...(listed === null ? [] : computeFlowMops(entries))]) {
      if (done.has(m.measure) || (listed !== null && !listed.includes(m.measure))) continue;
      const gap = gapSentence(m.measure, m.value, targets.get(m.measure));
      out.push({ type: "feedback.recorded", actor: FEEDBACK, run: state.run.id, stage: "feedback", payload: { measure: m.measure, kind: "mop", value: m.value, note: gap === null ? m.note : `${m.note}; ${gap}` } });
    }
    return out;
  });
}

export class FeedbackRefused extends Refused {
  constructor(message: string) {
    super(message);
    this.name = "FeedbackRefused";
  }
}

/** A person's measure of effectiveness. It may be given after the run has finished. */
export function recordFeedback(session: CaseSession, registry: Registry, input: { measure: string; value: number | string; note: string; actor: Actor }): void {
  const { actor, measure, value, note } = input;
  if (actor.kind !== "human") throw new FeedbackRefused("only a person may record a measure of effectiveness");
  if (typeof value !== "string" && !(typeof value === "number" && Number.isFinite(value))) throw new FeedbackRefused("a measure's value must be a number or text");
  if (typeof note !== "string") throw new FeedbackRefused("a measure's note must be text");
  session.commit((state) => {
    const listed = measuresOf(state, registry, "moe");
    if (listed === null || !listed.includes(measure)) throw new FeedbackRefused(`${measure} is not a measure of effectiveness of this case's objective`);
    return [{ type: "feedback.recorded", actor, payload: { measure, kind: "moe", value, note } }];
  });
}
