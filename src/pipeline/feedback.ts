import { Refused } from "../core/refused";
import type { CaseSession } from "../core/session";
import type { CaseState } from "../core/state";
import type { Actor, Entry, EntryInput } from "../core/types";
import { boundTargets, computeFlowMops, computeMops, gapSentence } from "../core/mops";
import type { Registry } from "../modules/registry";

export { computeFlowMops, computeMops, FLOW_MOP_IDS, MOP_IDS } from "../core/mops";

const FEEDBACK: Actor = { kind: "system", id: "feedback" };

/** The numeric target the objective gives each measure of performance; empty with no objective, or one not loaded. */
export function objectiveTargets(registry: Registry, id: string | null): Record<string, number> {
  const list = id === null ? undefined : registry.get("objective", id)?.body.measures;
  return Object.fromEntries(!Array.isArray(list) ? [] : list.flatMap((x) => (typeof x === "object" && x !== null && !Array.isArray(x) && x.kind === "mop" && typeof x.id === "string" && typeof x.target === "number" ? [[x.id, x.target] as const] : [])));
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
    // the targets the run was bound with, never the objective file as it reads now
    const targets = opts.gaps === true ? boundTargets(entries, (hash) => session.blobs.text(hash)) : {};
    for (const m of [...computeMops(entries, state), ...(listed === null ? [] : computeFlowMops(entries))]) {
      if (done.has(m.measure) || (listed !== null && !listed.includes(m.measure))) continue;
      const gap = gapSentence(m.measure, m.value, Object.hasOwn(targets, m.measure) ? targets[m.measure] : undefined);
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
