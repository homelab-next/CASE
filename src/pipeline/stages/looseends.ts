// The loose-ends stage (CTI flow, task 3): code lists the dead ends of the case, prices them against what is left of the budget and ranks them (src/core/looseends.ts); an optional short model pick chooses among them by ref
// (a ref that is not a candidate is refused: the stage asks once more, then passes with nothing pursued); code cuts the pick at flow.caps.loose_ends_per_pass and decides. The stage has no tool and runs no lookup:
// what it chooses goes to Plan (the plan gate stays) as the planner's part. One looseends.assessed entry per pass, written by the engine; the counters (passes used) are derived from the ledger. No clock, no random draw.
import type { Json } from "../../core/canonical";
import {
  assessedProblem, cutPick, LOOSE_PER_PASS_DEFAULT, LOOSE_PREFIX, LOOSE_REFUSED_CHARS, LOOSE_REFUSED_MAX, looseEnds, looseInputProblem, maxWeightOf, passesUsed, pickProblem, pursue, skipReason, usedTokens,
} from "../../core/looseends";
import type { Candidate } from "../../core/looseends";
import type { Actor } from "../../core/types";
import { ContextError, packPart } from "../../agents/context";
import type { StageEnd, StageEnv } from "../engine";
import { candidateLine, floorOf, looseInputOf } from "../looseends";
import { frameOf, lastOutput, stageAgent, titleOf } from "./agent";

const ENGINE: Actor = { kind: "system", id: "engine" };
const shown = (v: unknown): string => { try { return JSON.stringify(v) ?? String(v); } catch { return String(v); } };

/** The picks code refused, clipped for the record: each entry that is not exactly a candidate ref, or repeats one; at most LOOSE_REFUSED_MAX, each at most LOOSE_REFUSED_CHARS characters. */
function refusedOf(refs: readonly string[], given: unknown): string[] {
  if (!Array.isArray(given)) return [shown(given).slice(0, LOOSE_REFUSED_CHARS)];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of given as unknown[]) {
    const ok = typeof x === "string" && refs.includes(x) && !seen.has(x);
    if (typeof x === "string") seen.add(x);
    if (!ok) out.push((typeof x === "string" ? x : shown(x)).slice(0, LOOSE_REFUSED_CHARS));
  }
  return out.slice(0, LOOSE_REFUSED_MAX);
}

export async function looseEndsRunner(env: StageEnv): Promise<StageEnd> {
  const { session, deps, stage } = env;
  const title = titleOf(env);
  const state = session.state;
  const entries = session.entries();
  const flow = deps.pipeline.flow;
  const run = state.run.id;
  if (run === null) return { kind: "stopped" };
  const perPass = flow?.caps.loose_ends_per_pass ?? LOOSE_PER_PASS_DEFAULT;

  /** The one assessment of this pass, by the engine; not ok when the shape is wrong (a problem sentence) or the run moved on while the pass was being made (no problem). */
  const record = (payload: Record<string, Json>): { ok: true } | { ok: false; problem: string | null } => {
    const bad = assessedProblem(payload);
    if (bad !== null) return { ok: false, problem: bad };
    const written = session.commit((s) => (s.run.id !== run || s.run.status === "finished" ? [] : [{ type: "looseends.assessed" as const, actor: ENGINE, run: s.run.id, stage: stage.id, payload: payload as never }]));
    return written.length === 0 ? { ok: false, problem: null } : { ok: true };
  };

  // a pass the loop would skip: its passes are used, or, for an optional stage, the soft budget is reached. Nothing is read or asked.
  const skip = skipReason({
    cap: flow?.caps.loose_ends_passes, optional: flow?.optional?.includes(stage.id) === true, fraction: flow?.caps.soft_budget_fraction,
    budget: state.run.budget_tokens, used: usedTokens(state), passes: passesUsed(entries, stage.id, run),
  });
  if (skip !== null) {
    const r = record({ candidates: [], pursued: [], dropped: [], skipped: skip });
    if (!r.ok) return r.problem === null ? { kind: "stopped" } : { kind: "stalled", reason: `${title}: ${r.problem}` };
    return { kind: "finished", outcome: "pass", draft_hash: null, output: { candidates: [], pursued: [], skipped: skip }, reason: `skipped: ${skip}` };
  }

  // the frame's limit on a route's weight, as the frame stage recorded it (the run's first stage)
  const first = state.run.stages[0]?.id ?? null;
  const frameOut = first === null ? null : lastOutput(session, first);
  const input = looseInputOf(state, { registry: deps.registry, seeker: deps.seeker }, frameOf(env).limits, maxWeightOf(frameOut));
  const badInput = looseInputProblem(input);
  if (badInput !== null) return { kind: "stalled", reason: `${title}: ${badInput}` };
  const { candidates, dropped } = looseEnds(input);
  const refs = candidates.map((c) => c.ref);

  let pursued: string[] = [];
  let refused: string[] | null = null;
  if (candidates.length > 0 && stage.runs === "script") pursued = pursue(candidates, perPass);
  else if (candidates.length > 0) {
    const picked = await pick(env, candidates, refs, perPass);
    if ("end" in picked) return picked.end;
    pursued = picked.pursued;
    refused = picked.refused;
  }

  const payload: Record<string, Json> = { candidates: refs, pursued, dropped: dropped as unknown as Json, inputs: input as unknown as Json, ...(refused === null ? {} : { refused }) };
  const r = record(payload);
  if (!r.ok) return r.problem === null ? { kind: "stopped" } : { kind: "stalled", reason: `${title}: ${r.problem}` };
  const output = { candidates: refs, pursued, ...(refused === null ? {} : { refused }) } as unknown as Json;
  if (pursued.length === 0) return { kind: "finished", outcome: "pass", draft_hash: null, output, reason: null };
  const them = pursued.length === 1 ? "it" : "them";
  return { kind: "finished", outcome: "fail", draft_hash: null, output, reason: `${LOOSE_PREFIX}: ${pursued.join("; ")}. Re-plan to follow ${them}, or leave ${them}.` };
}

/** The model's pick among the candidates: asked once, and once more when a ref is not exactly a candidate's; a second bad answer pursues nothing and is recorded as refused. Cut at the per-pass cap by code. */
async function pick(env: StageEnv, candidates: readonly Candidate[], refs: readonly string[], perPass: number): Promise<{ pursued: string[]; refused: string[] | null } | { end: StageEnd }> {
  const { session, deps, stage } = env;
  const title = titleOf(env);
  const entries = session.entries();
  const actorId = deps.profile.stages[stage.id]?.agent ?? "loose-ends-analyst";
  let part;
  try {
    part = packPart({
      kind: "loose-ends", id: "loose-ends", title: "Loose ends", fixed: false, entries, written_by: [], floor: floorOf(session.state, candidates),
      text: ["Dead ends of this case, listed by code from its records, ranked (most open hypotheses first, then the stronger evidence, then the cheaper):", ...candidates.map(candidateLine)].join("\n"),
    });
  } catch (err) {
    if (err instanceof ContextError) return { end: { kind: "stalled", reason: `${title}: ${err.message}` } };
    throw err;
  }
  const task = [
    `Pick at most ${perPass} of the loose ends in the part titled "Loose ends" that are worth another look, and say why in one line.`,
    "Reply with JSON: pick is a list of their refs, each exactly as listed and each once (a ref that is not listed is refused); you may pick none. Code decides what is followed.",
  ].join("\n");
  let given: unknown = null;
  let why: string | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const end = await stageAgent(env, { actor_id: actorId, task: attempt === 0 ? task : `${task}\nYour last answer was refused: ${why}. Answer again.`, extras: [part] });
    if (end.kind !== "output") return { end };
    given = end.output !== null && typeof end.output === "object" && !Array.isArray(end.output) ? (end.output as Record<string, Json>).pick : undefined;
    why = pickProblem(refs, given);
    if (why === null) return { pursued: cutPick(given as string[], perPass), refused: null };
  }
  return { pursued: [], refused: refusedOf(refs, given) };
}
