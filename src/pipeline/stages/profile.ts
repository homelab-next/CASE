// Profile (slice 16): a script stage that proposes, in code, a plan of profile-pivot steps (one sub-goal per profiled source) and then waits
// at the plan gate like any plan. It issues no query and asks no model: the steps are ordinary plan steps that a person accepts (giving the
// costly ones a budget, or leaving them out) and that the Research stage runs through the runner, so custody, cost and budgets are the runner's.
// In a probe child, improve-probe accepts the free steps only (probeAcceptPlan), unchanged. Nothing here accepts a plan or passes a gate.
// A window of more buckets than a profile pivot's row limit returns (at the bucket size the compare rules read it in) is refused here, with a
// sentence, before any step runs: its result would be cut, and the buckets past the cut would read as holes.
import type { Json } from "../../core/canonical";
import { bucketCount, queryRowLimit, span } from "../../core/compare";
import type { Actor, Plan, Where } from "../../core/types";
import { proposeProfilePlan } from "../plans";
import { subgoalCapProblem } from "../../core/planned";
import type { StageEnd, StageEnv } from "../engine";
import { frameOf, titleOf } from "./agent";

const ENGINE: Actor = { kind: "system", id: "engine" };

/** The `where` of the provider chosen for the first stage whose role is research; null when it cannot be resolved (as the planner's warnings read it). */
function researchWhere(env: StageEnv): { where: Where } | null {
  const stage = env.deps.pipeline.stages.find((s) => s.role === "research");
  const choice = stage === undefined ? null : env.session.state.run.stages.find((s) => s.id === stage.id)?.model ?? null;
  const provider = choice === null ? null : env.deps.providers.get(choice.provider);
  return provider === null || provider === undefined ? null : { where: provider.where };
}

/**
 * Why the plan's window is longer than a profile pivot's row limit covers, or null. A compare rule that buckets a pivot's rows (gap,
 * duplicate) reads one row a bucket, so a window of more buckets than the pivot's row limit (the smaller of its query's `limit` and its
 * source's max_rows) would be cut, and the buckets past the cut read as holes; the profile refuses it before anything runs.
 */
function cutWindow(env: StageEnv, plan: Plan): string | null {
  const { deps } = env;
  const { from, to } = plan.window;
  if (from === null || to === null) return null;
  const w0 = Date.parse(from), w1 = Date.parse(to);
  const rules = deps.pipeline.stages.flatMap((s) => (s.role === "compare" && s.compare !== undefined ? s.compare.rules : []));
  for (const step of plan.steps) {
    const pivot = deps.registry.pivot(step.pivot);
    if (pivot === null) continue;
    const limits = [queryRowLimit(pivot.query), deps.registry.source(pivot.source)?.limits.max_rows ?? null].filter((n): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0);
    if (limits.length === 0) continue;
    const limit = Math.min(...limits);
    const sizes = [...new Set(rules.flatMap((r) => ((r.rule === "gap" || r.rule === "duplicate") && r.pivot === step.pivot ? [r.bucket_ms] : [])))].sort((a, b) => a - b);
    for (const ms of sizes) {
      const n = bucketCount(w0, w1, ms);
      if (n > limit) return `the window is ${n} buckets of ${span(ms)} for ${step.pivot}, more than the ${limit} rows its row limit returns; profile a window of at most ${span(limit * ms)}`;
    }
  }
  return null;
}

export async function profileRunner(env: StageEnv): Promise<StageEnd> {
  const { session, deps, stage } = env;
  const spec = stage.profile;
  if (spec === undefined) return { kind: "stalled", reason: `${titleOf(env)}: the stage does not say what it profiles` };
  const state = session.state;
  const frame = frameOf(env);
  const research = researchWhere(env);
  const built = proposeProfilePlan("", spec, deps, frame, research);
  if ("errors" in built) return { kind: "stalled", reason: `${titleOf(env)}: ${built.errors.join("; ")}` };
  const wide = subgoalCapProblem(built, deps.pipeline.flow);
  if (wide !== null) return { kind: "stalled", reason: `${titleOf(env)}: ${wide}` };
  const cut = cutWindow(env, built);
  if (cut !== null) return { kind: "stalled", reason: `${titleOf(env)}: ${cut}` };
  session.commit((s, ids) => {
    // a person stopped the run while the plan was built: nothing is proposed
    if (s.run.id !== state.run.id || s.run.status === "finished") return [];
    const plan = proposeProfilePlan(ids.next("plan"), spec, deps, frame, research);
    if ("errors" in plan) throw new Error(`the profile plan could not be built: ${plan.errors.join("; ")}`);
    return [{ type: "plan.proposed", actor: ENGINE, run: s.run.id, stage: stage.id, payload: { plan } }];
  });
  if (session.state.run.id !== state.run.id || session.state.run.status === "finished") return { kind: "stopped" };
  const output = { sources: built.subgoals.length, steps: built.steps.map((s) => ({ step: s.id, pivot: s.pivot, source: s.source, free: s.free })) } as unknown as Json;
  return { kind: "finished", outcome: "pass", draft_hash: null, output, reason: null };
}
