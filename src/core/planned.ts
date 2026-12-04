// Planned research (`flow.research: planned`): code runs the lookups the accepted plan holds, and the researcher reads what came back. ONE shared module: the research tool that runs a planned step and verify judge a
// hop's source step, the values it may follow, the caps and the step's outcome by these functions. Pure.
import type { Plan, PlanStep, StepOutcome } from "./types";

/** The most values one hop of a route follows. A costly hop follows one: the plan's budget pays a step once. */
export const PLANNED_PER_HOP = 5;
/** The most lookups code runs for one sub-goal under one accepted plan. */
export const PLANNED_PER_SUBGOAL = 20;

/** Why a planned step ran no lookup: no earlier accepted step finds its type; that step returned no value of it; the sub-goal's cap is used up; its pivot changed since the plan was accepted; the lookup was refused before it started. */
export const PLANNED_UNRUN = ["no-earlier-step", "no-values", "cap", "pins", "refused"] as const;
export type PlannedUnrun = (typeof PLANNED_UNRUN)[number];
/** One value a planned step looked up: the query that answered it (null when nothing was sent), how it ended, and whether a recorded answer was read back. */
export interface PlannedLookup { value: string; query: string | null; outcome: "answered" | "empty" | "partial" | "failed" | "refused" | "needs_budget"; reused: boolean }
/** What a planned step's step.finished records. `from` names the earlier step, the columns and the cards the values were read from; null when the plan gives the value. `skipped` values were not of the type; `left` were over a cap. */
export interface PlannedRecord { plan: string; from: { step: string; columns: string[]; cards: string[] } | null; lookups: PlannedLookup[]; skipped: number; left: number; unrun: PlannedUnrun | null }

/** The accepted steps of the sub-goal that holds `step`, in the sub-goal's order. */
export function subgoalSteps(plan: Pick<Plan, "subgoals">, accepted: readonly string[], subgoal: string): string[] {
  return plan.subgoals.find((g) => g.id === subgoal)?.steps.filter((s) => accepted.includes(s)) ?? [];
}

/** The step whose result feeds a step with no value: the nearest earlier accepted step of its sub-goal that finds its type; null when none does. */
export function sourceStepOf(plan: Pick<Plan, "subgoals" | "steps">, accepted: readonly string[], step: PlanStep): PlanStep | null {
  const ids = subgoalSteps(plan, accepted, step.subgoal);
  for (let i = ids.indexOf(step.id) - 1; i >= 0; i--) {
    const s = plan.steps.find((x) => x.id === ids[i]);
    if (s !== undefined && s.to === step.from.type) return s;
  }
  return null;
}

/** The distinct non-empty strings of the named columns, table by table, row by row, column by column. */
export function candidatesOf(tables: readonly { columns: readonly string[]; rows: readonly (readonly unknown[])[] }[], columns: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const t of tables) {
    const at = t.columns.flatMap((c, i) => (columns.includes(c) ? [i] : []));
    for (const row of t.rows) for (const i of at) { const v = row[i]; if (typeof v === "string" && v !== "") seen.add(v); }
  }
  return [...seen];
}

/**
 * The most values a step may follow: its hop's cap, what is left of its sub-goal's after the `used` lookups already recorded, and `room`, what is left of the plan-wide cap (flow.caps.planned_lookups)
 * after the lookups of every other step recorded under the plan. Research runs the planned steps of one sub-goal at a time, so each record is made against the records before it.
 */
export const plannedCap = (step: Pick<PlanStep, "free">, used: number, room: number): number => Math.max(0, Math.min(step.free ? PLANNED_PER_HOP : 1, PLANNED_PER_SUBGOAL - used, room));

/** Why a plan of a loop with planned research has too many sub-goals (flow.caps.plan_subgoals), or null: every sub-goal is work code and a model will do. */
export function subgoalCapProblem(plan: { subgoals: readonly unknown[] }, flow: { research?: "planned"; caps?: { plan_subgoals?: number } } | undefined): string | null {
  const max = flow?.research === "planned" ? flow.caps?.plan_subgoals : undefined;
  return max === undefined || plan.subgoals.length <= max ? null : `the plan has ${plan.subgoals.length} sub-goals, and this loop's plan holds at most ${max} (flow.caps.plan_subgoals): keep the sub-goals the answer needs most`;
}

/** The `why` of a lookup code ran: a reader of the query or its card sees that code ran it under the signed plan. */
export const plannedWhy = (plan: string, step: string): string => `plan ${plan} step ${step}: run by code under the signed plan`;

/**
 * How a planned step finished, from its lookups and what was left over: answered or empty only when every value was looked up in full; rows found with something missing is partial; nothing found with something missing is
 * not an answer. One value looked up with nothing left ends as that lookup did, as run_step has it.
 */
export function plannedOutcome(lookups: readonly Pick<PlannedLookup, "outcome">[], left: number): StepOutcome {
  const done = lookups.filter((l) => l.outcome === "answered" || l.outcome === "empty" || l.outcome === "partial");
  if (done.length === 0) return lookups.some((l) => l.outcome === "failed") ? "failed" : "blocked";
  const found = done.some((l) => l.outcome === "answered");
  const whole = left === 0 && done.length === lookups.length && done.every((l) => l.outcome !== "partial");
  if (whole) return found ? "answered" : "empty";
  return found || done.some((l) => l.outcome === "partial") ? "partial" : "blocked";
}
