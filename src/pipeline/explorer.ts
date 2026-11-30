// Slice 19: the explorer's two mappings. prefillOf derives what the explorer holds from the plan a stage proposed (the planner's output and
// prompt are unchanged); planFromEdit builds a plan from what a person's explorer holds. The client sends identifiers alone: every hop is rebuilt
// here from the registry, and every pick is checked against the route finder. Nothing here writes; the caller commits.
import type { NodeRef } from "pivot/plan/explorer-types";
import { aType, explore, EXPLORE_CAPS } from "pivot/plan/explore";
import type { ExploreLimits } from "pivot/plan/explore";
import { assemblePlan, goalKey } from "pivot/plan/finalplan";
import type { DraftGoal, DraftHop, DraftPick, DraftStart, PlanDraft } from "pivot/plan/finalplan";
import { explorerGraph } from "pivot/plan/graph";
import { hopFor } from "pivot/plan/search";
import { VERSION } from "pivot/version";
import type { ExplorerEdit, ExplorerPickIn, ExplorerPrefill, ExplorerStartIn } from "../core/explorer";
import type { Plan, PlanStep, SubGoal, TimeWindow, Where } from "../core/types";
import { isObj, isStr } from "../core/state/guards";
import type { SeekLimits } from "../modules/seeker";
import type { EngineDeps } from "./engine";
import { hopStep } from "./plans";

/** The explorer's limits for the case's frame: the frame's own hop and weight bounds and its unconfirmed rule, and the explorer's route count. */
export function exploreLimits(limits: SeekLimits): ExploreLimits {
  return { max_hops: Math.max(1, Math.min(limits.max_hops, EXPLORE_CAPS.max_hops)), max_routes: EXPLORE_CAPS.max_routes, max_weight: limits.max_weight, allow_unconfirmed: limits.allow_unconfirmed };
}

const typeKey = (type: string): string => `type:${type}`;
const nodeKey = (n: NodeRef): string => (n.kind === "type" ? typeKey(n.type) : `column:${n.column}`);
const nodeOfKey = (key: string): NodeRef => (key.startsWith("column:") ? { kind: "column", column: key.slice(7) } : { kind: "type", type: key.slice(5) });
const lastOf = <T>(xs: readonly T[]): T => xs[xs.length - 1]!;

/** The explorer drawn from a proposed plan (ruling R3): its starts, goals and picks, and its playbook sub-goals, which it shows locked. */
export function prefillOf(plan: Plan, frame: { window: TimeWindow; limits: SeekLimits }): ExplorerPrefill {
  const note = plan.explorer;
  const noteGoals = (note?.goals ?? []).map(nodeOfKey);
  const stepById = new Map(plan.steps.map((s) => [s.id, s]));
  const opaque: ExplorerPrefill["opaque"] = [];
  const chains: { steps: PlanStep[] }[] = [];
  for (const g of plan.subgoals) {
    const steps = g.steps.flatMap((id) => (stepById.has(id) ? [stepById.get(id)!] : []));
    const playbook = steps.find((s) => s.playbook !== undefined)?.playbook;
    if (steps.length === 0 || playbook !== undefined) {
      opaque.push({ subgoal: g.id, title: g.title, playbook: playbook?.id ?? "" });
      continue;
    }
    chains.push({ steps });
  }
  // starts: what the plan's own note kept (columns, unused starts), then each value a chain begins from
  const starts: ExplorerStartIn[] = (note?.starts ?? []).map((s) => ({ type: s.column === null ? s.type : null, column: s.column, value: s.value }));
  const covered = (type: string, value: string): boolean => (note?.starts ?? []).some((s) => s.type === type && s.value === value) || starts.some((s) => s.type === type && s.value === value);
  for (const { steps } of chains) {
    const first = steps[0]!;
    if (first.from.value !== "" && !covered(first.from.type, first.from.value)) starts.push({ type: first.from.type, column: null, value: first.from.value });
  }
  const goals: NodeRef[] = [...noteGoals];
  const picks: ExplorerPickIn[] = [];
  const sameType = (type: string): number => starts.filter((s) => (s.type ?? startTypeOf(s, note?.starts ?? [])) === type).length;
  for (const { steps } of chains) {
    const end = lastOf(steps);
    const reached = note === undefined ? null : noteGoals.find((g) => (g.kind === "type" ? g.type === end.to : (end.via?.out ?? []).includes(g.column))) ?? null;
    const first = steps[0]!;
    if (note !== undefined && reached === null) {
      // a hop the person added by itself: each hop is its own waypoint
      for (const s of steps) picks.push({ goal: null, hops: [s.pivot], ...valueOf(s, sameType) });
      continue;
    }
    const goal: NodeRef = reached ?? { kind: "type", type: end.to };
    if (!goals.some((g) => nodeKey(g) === nodeKey(goal))) goals.push(goal);
    picks.push({ goal: nodeKey(goal), hops: steps.map((s) => s.pivot), ...valueOf(first, sameType) });
  }
  const edit: ExplorerEdit = { basis: plan.id, starts, goals, picks };
  return { plan: plan.id, edit, agent_picks: structuredClone(picks), opaque, window: { ...frame.window }, limits: exploreLimits(frame.limits) };
}
const startTypeOf = (s: ExplorerStartIn, kept: { type: string | null; column: string | null }[]): string | null => kept.find((k) => k.column !== null && k.column === s.column)?.type ?? null;
/** The value a pick's first hop takes, named only when more than one start has its type. */
const valueOf = (first: PlanStep, sameType: (type: string) => number): { value?: string } => (first.from.value !== "" && sameType(first.from.type) > 1 ? { value: first.from.value } : {});


/** The edit as the server reads it, or what is wrong with its shape. */
function editOf(x: unknown): ExplorerEdit | string {
  const bad = "the explorer's edit is not in the shape the server reads: ";
  if (!isObj(x) || !isStr(x.basis) || !Array.isArray(x.starts) || !Array.isArray(x.goals) || !Array.isArray(x.picks)) return `${bad}it needs a basis, starts, goals and picks`;
  if (!x.starts.every((s) => isObj(s) && (s.type === null || isStr(s.type)) && (s.column === null || isStr(s.column)) && isStr(s.value) && (s.type === null) !== (s.column === null))) {
    return `${bad}each start needs a value and exactly one of a type and a column`;
  }
  if (!x.goals.every((g) => isObj(g) && ((g.kind === "type" && isStr(g.type)) || (g.kind === "column" && isStr(g.column))))) return `${bad}each goal is a type or a column`;
  if (!x.picks.every((p) => isObj(p) && (p.goal === null || isStr(p.goal)) && Array.isArray(p.hops) && p.hops.every(isStr) && (p.value === undefined || isStr(p.value)))) {
    return `${bad}each pick needs a goal (or null for a waypoint) and a list of pivot ids`;
  }
  return x as unknown as ExplorerEdit;
}

type Frame = { window: TimeWindow; limits: SeekLimits };

/**
 * The plan for a person's explorer, or every reason it cannot be built. Starts carry values of their type; a pick is a route the route finder
 * offers from the starts to its goal (hop by hop, as the person chose it) or a waypoint, one hop that applies to what the plan has. A goal's
 * picks each become a sub-goal; a waypoint becomes a sub-goal of its own (ruling C1: every hop the person adds is a step). Playbook sub-goals
 * of `prior` are kept as they are, after the others. `research` is where the Research stage's model runs, for the warnings.
 */
export function planFromEdit(
  id: string, input: unknown, prior: Plan, deps: Pick<EngineDeps, "registry" | "config" | "runner">, frame: Frame, research: { where: Where } | null,
): Plan | { errors: string[] } {
  const edit = editOf(input);
  if (typeof edit === "string") return { errors: [edit] };
  if (edit.basis !== prior.id) return { errors: [`the explorer was built on ${edit.basis}, not on the plan being edited (${prior.id})`] };
  const { registry } = deps;
  const graph = explorerGraph(registry);
  const pivotNote = new Map(graph.pivots.map((p) => [p.id, p]));
  const typeIds = new Set(graph.types.map((t) => t.id));
  const columnOf = new Map(graph.columns.map((c) => [c.key, c]));
  const errors: string[] = [];

  // starts
  const starts: { start: ExplorerStartIn; type: string }[] = [];
  edit.starts.forEach((s, i) => {
    const n = `start ${i + 1}`;
    let type: string | null;
    if (s.column !== null) {
      const c = columnOf.get(s.column);
      if (c === undefined) return void errors.push(`${n}: there is no column ${s.column}`);
      if (c.type === null) return void errors.push(`${n}: the column ${s.column} carries no type`);
      type = c.type;
    } else {
      type = s.type;
      if (type === null || !typeIds.has(type)) return void errors.push(`${n}: there is no type ${String(type)}`);
    }
    if (s.value === "") return void errors.push(`${n}: a start needs a value`);
    if (!deps.runner.observables.matches(type, s.value)) return void errors.push(`${n}: "${s.value}" is not ${aType(type)}`);
    starts.push({ start: s, type });
  });
  // goals
  const goals: NodeRef[] = [];
  edit.goals.forEach((g, i) => {
    const bad = g.kind === "type" ? (typeIds.has(g.type) ? null : `there is no type ${g.type}`) : columnOf.has(g.column) ? null : `there is no column ${g.column}`;
    if (bad !== null) errors.push(`goal ${i + 1}: ${bad}`);
    else if (!goals.some((x) => nodeKey(x) === nodeKey(g))) goals.push(g);
  });
  if (edit.picks.length === 0) errors.push("pick at least one route or hop");
  if (errors.length > 0) return { errors };

  const limits = exploreLimits(frame.limits);
  const exploreStarts = starts.map(({ start, type }) => ({ type, value: start.value }));
  const startFor = (type: string, value: string | undefined): ExplorerStartIn | undefined =>
    (value === undefined ? undefined : starts.find((s) => s.type === type && s.start.value === value)?.start) ?? starts.find((s) => s.type === type)?.start;
  const startTypes = [...new Set(starts.map((s) => s.type))];
  const reachedBy = new Set(startTypes);

  // picks
  const routes: { pick: ExplorerPickIn; goal: NodeRef | null; hops: string[] }[] = [];
  edit.picks.forEach((p, i) => {
    const n = `pick ${i + 1}`;
    if (p.hops.length === 0) return void errors.push(`${n}: it has no hop`);
    const gone = p.hops.find((h) => !pivotNote.has(h));
    if (gone !== undefined) return void errors.push(`${n}: there is no pivot ${gone}`);
    const rule = p.hops.find((h) => !pivotNote.get(h)!.confirmed && !limits.allow_unconfirmed);
    if (rule !== undefined) return void errors.push(`${n}: ${rule} uses the unconfirmed source ${pivotNote.get(rule)!.source}, which the case's limits rule out`);
    if (p.goal === null) {
      if (p.hops.length !== 1) return void errors.push(`${n}: a waypoint is one hop`);
      return void routes.push({ pick: p, goal: null, hops: p.hops });
    }
    const goal = goals.find((g) => nodeKey(g) === p.goal);
    if (goal === undefined) return void errors.push(`${n}: the goal ${p.goal} is not one of the goals`);
    const key = nodeKey(goal);
    const route = p.hops.join(", ");
    const offered = `${n}: the route ${route} is not one the explorer offers from ${startTypes.join(", ")} to ${key}`;
    let found: ReturnType<typeof explore>;
    try {
      // the hops before the last are taken (each must apply to what the starts and the hops before reached); the last must arrive at the goal
      found = explore(registry, deps.runner.observables, { starts: exploreStarts, goals: [goal], window: frame.window, taken: p.hops.slice(0, -1), limits });
    } catch (err) {
      if (err instanceof RangeError) return void errors.push(`${n}: ${err.message}`);
      throw err;
    }
    if (found.goals[0]?.status === "reached") return void errors.push(`${n}: the route ${route} goes past its goal ${key}`);
    if (!found.routes.some((r) => r.hops.length === 1 && r.hops[0]!.pivot === lastOf(p.hops) && r.goals.includes(key))) return void errors.push(offered);
    routes.push({ pick: p, goal, hops: p.hops });
  });
  if (errors.length > 0) return { errors };

  // each route's first hop takes a start's value; a waypoint that no start feeds takes what an earlier hop reaches
  for (const r of routes) if (r.goal !== null) for (const h of r.hops) for (const t of pivotNote.get(h)!.reaches) reachedBy.add(t);
  const waypoints = routes.filter((r) => r.goal === null);
  let pending = waypoints.map((w) => w);
  while (pending.length > 0) {
    const left = pending.filter((w) => !reachedBy.has(pivotNote.get(w.hops[0]!)!.from));
    if (left.length === pending.length) break;
    for (const w of pending) if (!left.includes(w)) for (const t of pivotNote.get(w.hops[0]!)!.reaches) reachedBy.add(t);
    pending = left;
  }
  for (const w of pending) {
    const hop = w.hops[0]!;
    errors.push(`pick ${edit.picks.indexOf(w.pick) + 1}: ${hop} takes ${aType(pivotNote.get(hop)!.from)}, which the plan does not have`);
  }
  if (errors.length > 0) return { errors };

  // the sub-goals and steps
  const usedTitles = new Set<string>();
  const priorBy = (type: string): SubGoal | undefined => {
    const stepOf = new Map(prior.steps.map((s) => [s.id, s]));
    return prior.subgoals.find((g) => !usedTitles.has(g.id) && g.steps.length > 0 && stepOf.get(lastOf(g.steps))?.to === type && stepOf.get(g.steps[0]!)?.playbook === undefined);
  };
  const subgoals: SubGoal[] = [];
  const steps: PlanStep[] = [];
  const draftPicks: DraftPick[] = [];
  const from = startTypes.join(", ");
  const hopOf = (pivot: string): DraftHop => {
    const p = pivotNote.get(pivot)!;
    return {
      pivot: p.id, title: p.title, pivot_hash: p.hash, source: p.source, from: p.from, reaches: [...p.reaches], in_columns: [...p.in_columns], out_columns: [...p.out_columns],
      evidence: p.evidence, cost_class: p.cost_class, weight: p.weight, unit: p.unit, needs_window: p.needs_window, gate: [...p.gate], inventory: p.inventory,
    };
  };
  for (const r of routes) {
    const goalId = `g${subgoals.length + 1}`;
    const ids: string[] = [];
    r.hops.forEach((pivot, n) => {
      const hop = hopFor(registry, pivot)!;
      const note = pivotNote.get(pivot)!;
      const given = n === 0 ? startFor(hop.from, r.pick.value) : undefined;
      const stepId = `s${steps.length + 1}`;
      ids.push(stepId);
      const step = hopStep(stepId, goalId, hop, given === undefined ? "" : given.value, deps, frame.window, research);
      steps.push({ ...step, via: { in: [...note.in_columns], out: [...note.out_columns], evidence: note.evidence, cost_class: note.cost_class, gate: [...note.gate] } });
    });
    const wanted = lastOf(r.hops);
    if (r.goal === null) {
      // the pivot's id, not its title: a title is catalogue text
      subgoals.push({ id: goalId, title: `Look up ${wanted}`, question: `What does ${wanted} find from ${pivotNote.get(r.hops[0]!)!.from}?`, steps: ids });
    } else {
      const reused = priorBy(pivotNote.get(wanted)!.to);
      if (reused !== undefined) usedTitles.add(reused.id);
      const key = nodeKey(r.goal);
      const label = r.goal.kind === "type" ? r.goal.type : r.goal.column;
      subgoals.push({
        id: goalId, title: reused?.title ?? `Reach ${label}`, question: reused?.question ?? `What can be found for ${label} from ${from}?`, steps: ids,
      });
      draftPicks.push({ goal: key, hops: r.hops.map(hopOf) });
      continue;
    }
    draftPicks.push({ goal: null, hops: r.hops.map(hopOf) });
  }
  // playbook sub-goals of the prior plan are the planner's and stay as they were, numbered after the others
  const stepOf = new Map(prior.steps.map((s) => [s.id, s]));
  for (const g of prior.subgoals) {
    const mine = g.steps.flatMap((s) => (stepOf.has(s) ? [stepOf.get(s)!] : []));
    if (!mine.some((s) => s.playbook !== undefined)) continue;
    const goalId = `g${subgoals.length + 1}`;
    const ids = mine.map((s) => {
      const stepId = `s${steps.length + 1}`;
      steps.push({ ...structuredClone(s), id: stepId, subgoal: goalId });
      return stepId;
    });
    subgoals.push({ id: goalId, title: g.title, question: g.question, steps: ids });
  }

  // the final plan, as PATH sums it up
  const draftStarts: DraftStart[] = [];
  for (const { start, type } of starts) {
    const d: DraftStart = start.column === null ? { kind: "type", type } : { kind: "column", column: start.column, type };
    if (!draftStarts.some((x) => (x.kind === "type" ? `type:${x.type}` : `column:${x.column}`) === (d.kind === "type" ? `type:${d.type}` : `column:${d.column}`))) draftStarts.push(d);
  }
  const draft: PlanDraft = { starts: draftStarts, goals: goals as DraftGoal[], picks: draftPicks };
  let summary;
  try {
    summary = assemblePlan(draft).summary;
  } catch (err) {
    if (err instanceof RangeError) return { errors: [err.message] };
    throw err;
  }
  const explorer = {
    format: "path-plan" as const, version: 1 as const, path_version: VERSION, basis: edit.basis,
    starts: starts.map(({ start, type }) => ({ key: start.column === null ? typeKey(type) : `column:${start.column}`, type, column: start.column, value: start.value })),
    goals: goals.map((g) => goalKey(g)), summary,
  };
  return { id, goal: prior.goal, window: { ...frame.window }, subgoals, steps, explorer };
}
