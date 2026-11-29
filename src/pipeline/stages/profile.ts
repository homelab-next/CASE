// Profile (slice 16): a script stage that proposes, in code, a plan of profile-pivot steps (one sub-goal per profiled source) and then waits
// at the plan gate like any plan. It issues no query and asks no model: the steps are ordinary plan steps that a person accepts (giving the
// costly ones a budget, or leaving them out) and that the Research stage runs through the runner, so custody, cost and budgets are the runner's.
// In a probe child, improve-probe accepts the free steps only (probeAcceptPlan), unchanged. Nothing here accepts a plan or passes a gate.
import type { Json } from "../../core/canonical";
import type { Actor, Where } from "../../core/types";
import { proposeProfilePlan } from "../plans";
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

export async function profileRunner(env: StageEnv): Promise<StageEnd> {
  const { session, deps, stage } = env;
  const spec = stage.profile;
  if (spec === undefined) return { kind: "stalled", reason: `${titleOf(env)}: the stage does not say what it profiles` };
  const state = session.state;
  const frame = frameOf(env);
  const research = researchWhere(env);
  const built = proposeProfilePlan("", spec, deps, frame, research);
  if ("errors" in built) return { kind: "stalled", reason: `${titleOf(env)}: ${built.errors.join("; ")}` };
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
