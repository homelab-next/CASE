import { reachOf } from "pivot/plan/pivots";
import type { Json } from "../../core/canonical";
import { candidatesOf, plannedCap, plannedOutcome, plannedWhy, PLANNED_PER_HOP, PLANNED_PER_SUBGOAL, sourceStepOf, subgoalSteps } from "../../core/planned";
import type { PlannedRecord, PlannedUnrun } from "../../core/planned";
import type { CaseSession } from "../../core/session";
import type { Marking, Plan, PlanStep, StepOutcome, TimeWindow } from "../../core/types";
import { strictest } from "../../core/types";
import { pivotWeight } from "../../modules/manifests";
import { pinsHold } from "../../modules/pins";
import { bindPivot, runPivot, yielded } from "../../modules/pivots";
import { answeredBefore, reuseNote, storedRows } from "../../modules/reuse";
import type { Reused } from "../../modules/reuse";
import type { PivotManifest } from "../../modules/registry";
import { previewCell, runQuery } from "../../modules/runner";
import type { RunQueryResult } from "../../modules/runner";
import { cardBrief, scrubCoverage } from "./cards";
import type { ToolContext, ToolDef, ToolResult } from "./index";
import { extractedView } from "../context";
import { idArg, json, MAX_BOUND_KEYS, MAX_BOUND_VALUE, MAX_TEXT, params, scrub, str, ToolError, VIEW_ROWS } from "./kit";

/** What a finished query says in plain words. A partial result is never called a negative. */
function describe(r: Extract<RunQueryResult, { status: "done" }>, empty: string | null): string {
  const partial = r.coverage.kind === "partial" ? `partial: ${r.coverage.reason}` : null;
  if (r.rows === 0) {
    const meaning = empty === "proven-negative" && partial === null ? "proven negative" : "not seen (not proof of absence)";
    return ["no rows", partial, meaning].filter((x) => x !== null).join(" · ");
  }
  return `${r.rows === 1 ? "1 row" : `${r.rows} rows`} · ${partial ?? "full coverage"}`;
}

/** The one view `run_pivot`, `run_step` and `run_query` share. `marking` is the source's when anything ran. */
export function resultOf(ctx: ToolContext, r: RunQueryResult, pivot: PivotManifest | null, sourceId: string): ToolResult {
  const source = ctx.deps.registry.source(sourceId);
  const hide = (t: string): string => scrub(ctx.deps.registry, t);
  const none = { outcome: null, card: null, rows: null, coverage: null, empty: null, columns: null, data: null, found: null, proposal: null, estimate: null, reasons: null };
  switch (r.status) {
    case "done": {
      const card = r.card !== null && Object.hasOwn(ctx.session.state.cards, r.card) ? ctx.session.state.cards[r.card]! : null;
      const empty = card === null ? null : card.empty;
      const reused = "reused" in r ? (r as Reused) : null;
      const view = {
        ...none, ...(reused === null ? {} : { reused: { query: reused.reused.query, at: reused.reused.at } }), status: r.status, outcome: r.outcome, card: card === null ? null : [cardBrief(ctx.deps.registry, card)], rows: r.rows, coverage: scrubCoverage(ctx.deps.registry, r.coverage), empty,
        columns: r.columns, data: r.data.slice(0, VIEW_ROWS).map((row) => row.map(previewCell)),
        found: pivot === null ? null : yielded(pivot, r, ctx.deps.observables).map((o) => o.value),
        // the values the field notes' rules pulled out of the cells, by code: things to pivot from
        ...(card === null ? {} : extractedView(card)),
      };
      const said = describe(r, empty);
      return { ok: true, summary: reused === null ? said : `${reuseNote(reused)} · ${said}`, view: json(view), marking: source === null ? null : source.marking };
    }
    case "failed":
      return {
        ok: false, summary: hide(`the query failed: ${r.error}`), view: json({ ...none, status: r.status, reasons: [hide(r.error)] }),
        marking: source === null ? null : source.marking,
      };
    case "needs_budget":
      return {
        ok: true, summary: r.proposal === null ? "waiting for a person's budget" : `waiting for a person's budget (proposal ${r.proposal})`,
        view: json({ ...none, status: r.status, proposal: r.proposal, estimate: r.estimate }), marking: null,
      };
    case "refused":
      return { ok: false, summary: hide(r.reasons.join("; ")), view: json({ ...none, status: r.status, reasons: r.reasons.map(hide) }), marking: null };
  }
}

function acceptedPlan(session: CaseSession): NonNullable<CaseSession["state"]["plan"]["current"]> {
  const p = session.state.plan;
  if (p.status !== "accepted" || p.current === null) throw new ToolError("the plan has not been accepted");
  return p.current;
}

/**
 * The recorded answer to this pivot on this value over this window, when the case already has one that can stand for it (see answeredBefore);
 * null when the value is not one the pivot takes (the runner then refuses it) or nothing can be reused.
 */
function reusable(ctx: ToolContext, pivot: PivotManifest | null, value: string, window: TimeWindow): Reused | null {
  if (pivot === null || !ctx.deps.observables.matches(pivot.from, value)) return null;
  return answeredBefore(ctx.session, ctx.deps, pivot, bindPivot(pivot, value, ctx.deps.observables).bound, window);
}

async function runPivotTool(ctx: ToolContext, args: Record<string, Json>): Promise<ToolResult> {
  const id = str(args.pivot);
  const pivot = ctx.deps.registry.pivot(id);
  if (pivot === null) throw new ToolError(`unknown pivot: ${id}`);
  const source = ctx.deps.registry.source(pivot.source);
  if (source === null || pivotWeight(pivot, source) !== 0) throw new ToolError(`${id} is costly; it must be a plan step`);
  const plan = acceptedPlan(ctx.session);
  const stepById = new Map(plan.steps.map((s) => [s.id, s]));
  let subgoals = plan.subgoals;
  if (ctx.subgoal !== null) {
    subgoals = plan.subgoals.filter((g) => g.id === ctx.subgoal);
    if (subgoals.length === 0) throw new ToolError(`unknown sub-goal: ${ctx.subgoal}`);
  }
  const goals = subgoals.map((g) => stepById.get(g.steps[g.steps.length - 1] ?? "")?.to).filter((t): t is string => t !== undefined);
  const reach = reachOf(pivot);
  const leads = goals.some((goal) => reach.includes(goal) || ctx.seeker.routes(reach, goal, ctx.limits).length > 0);
  if (!leads) throw new ToolError(`${id} does not lead to this sub-goal`);
  // the same lookup answered before in this case is read back, not sent to the source again
  const before = reusable(ctx, pivot, str(args.value), ctx.window);
  if (before !== null) return resultOf(ctx, before, pivot, pivot.source);
  const r = await runPivot(ctx.session, ctx.deps, {
    pivot: id, value: str(args.value), window: ctx.window, why: str(args.why), actor: ctx.actor, subgoal: ctx.subgoal, ...ctx.link,
  });
  return resultOf(ctx, r, pivot, pivot.source);
}

/** A step as the researcher's part lists it, after its id: pivot, source, the value it starts from and the type it finds. */
export function stepLine(s: PlanStep): string {
  if (s.playbook !== undefined) return `playbook ${s.playbook.id}, from ${s.from.type} ${s.from.value} to ${s.to}`;
  return `${s.pivot} on ${s.source}, from ${s.from.type} ${s.from.value === "" ? "(the value an earlier step found)" : s.from.value} to ${s.to}`;
}

/**
 * The step a model named: by its id, by its line as the researcher's part lists it (with or without the leading "- <id>: " and the
 * trailing " (costly)"), or by its pivot when one step of the sub-goal uses it. Anything else is refused with the steps it may name.
 */
function stepNamed(ctx: ToolContext, plan: Plan, name: string): PlanStep {
  const exact = plan.steps.find((s) => s.id === name);
  if (exact !== undefined) return exact;
  const mine = plan.steps.filter((s) => ctx.subgoal === null || s.subgoal === ctx.subgoal);
  const listed = `${ctx.subgoal === null ? "the plan's" : "this sub-goal's"} steps are ${mine.length === 0 ? "none" : mine.map((s) => `${s.id} (${s.playbook === undefined ? s.pivot : `playbook ${s.playbook.id}`})`).join(", ")}`;
  const line = name.trim().replace(/^-\s*/, "").replace(/\s*\(costly\)$/, "");
  const byLine = mine.find((s) => line === stepLine(s) || line === `${s.id}: ${stepLine(s)}`);
  if (byLine !== undefined) return byLine;
  if (ctx.deps.registry.pivot(name) !== null) {
    const using = mine.filter((s) => s.pivot === name);
    if (using.length === 1) return using[0]!;
    throw new ToolError(using.length === 0 ? `${name} is a pivot, not a step; ${listed}` : `${name} is a pivot of more than one step; ${listed}`);
  }
  throw new ToolError(`unknown step: ${name}; ${listed}`);
}

async function runStepTool(ctx: ToolContext, args: Record<string, Json>): Promise<ToolResult> {
  const plan = acceptedPlan(ctx.session);
  const step = stepNamed(ctx, plan, str(args.step));
  const id = step.id;
  if (step.playbook !== undefined) throw new ToolError(`step ${id} is a playbook; the engine runs it`);
  if (!ctx.session.state.plan.accepted_steps.includes(id)) throw new ToolError(`step ${id} was not accepted`);
  const had = Object.hasOwn(ctx.session.state.plan.steps, id) ? ctx.session.state.plan.steps[id]! : null;
  const by = ctx.in_code === true ? { by: "workbench" as const } : {};
  if (had !== null && had.status !== "pending" && had.status !== "running") {
    // a step finished before (by the workbench at the start of the job, or by an earlier call) is read back, not run again
    const cards = had.cards.flatMap((c) => (Object.hasOwn(ctx.session.state.cards, c) ? [ctx.session.state.cards[c]!] : []));
    const summary = `this step has already run${had.note === "" ? "" : `: ${scrub(ctx.deps.registry, had.note)}`}`;
    const view = { status: "already_run", step: id, outcome: had.status, note: summary, card: cards.map((c) => cardBrief(ctx.deps.registry, c)) };
    // the note is the tools' words on what the source returned: as strict as that source, and as its cards
    const sourceId = ctx.deps.registry.pivot(step.pivot)?.source ?? step.source;
    const markings = [...cards.map((c) => c.marking), ...[ctx.deps.registry.source(sourceId)?.marking].filter((m) => m !== undefined)];
    return { ok: true, summary, view: json(view), marking: markings.length === 0 ? null : strictest(...markings) };
  }
  if (ctx.subgoal !== null && step.subgoal !== ctx.subgoal) throw new ToolError(`step ${id} belongs to sub-goal ${step.subgoal}, not ${ctx.subgoal}`);
  // a step recorded with pins runs only on the pivot and inventory the person accepted; one that changed (or cannot be pinned now) blocks it
  if (step.pins !== undefined && !pinsHold(ctx.deps.registry, step, step.pins)) {
    const note = `the pivot ${step.pivot} changed since the plan was accepted; re-plan to use it`;
    ctx.session.commit(() => [
      { type: "step.started", actor: ctx.actor, ...ctx.link, payload: { step: id, ...by } },
      { type: "step.finished", actor: ctx.actor, ...ctx.link, payload: { step: id, outcome: "blocked", cards: [], note, ...(ctx.planned === undefined ? {} : { planned: unrunRecord(ctx.planned.plan, "pins") }) } },
    ]);
    return { ok: true, summary: note, view: { status: "blocked", step: id, note }, marking: null };
  }
  if (ctx.planned !== undefined) return runPlannedStep(ctx, plan, step);
  const value = step.from.value !== "" ? step.from.value : str(args.value);
  if (value === "") throw new ToolError("this step needs a value from an earlier step");
  // a value the model gives for a later hop may not draw on the person's plan budget unless the case holds it: it is not the model's to make up
  if (step.from.value === "" && Object.hasOwn(ctx.session.state.plan.budgets, id) && !heldValues(ctx, plan, step).includes(value)) {
    throw new ToolError(`step ${id} spends a person's budget, so its value is one an earlier step found, or one the case starts from`);
  }
  const pivot = ctx.deps.registry.pivot(step.pivot);
  const earlier = had === null ? [] : had.cards;

  const before = reusable(ctx, pivot, value, step.window);
  if (before !== null) {
    // nothing is run: the step finishes on the recorded answer, citing its query and card
    const note = reuseNote(before);
    const cards = before.card === null || earlier.includes(before.card) ? earlier : [...earlier, before.card];
    ctx.session.commit(() => [
      { type: "step.started", actor: ctx.actor, ...ctx.link, payload: { step: id, ...by } },
      { type: "step.finished", actor: ctx.actor, ...ctx.link, cause: before.reused.card_seq, payload: { step: id, outcome: before.outcome, cards, note, reused: before.query } },
    ]);
    return resultOf(ctx, before, pivot, pivot === null ? step.source : pivot.source);
  }

  ctx.session.commit(() => [{ type: "step.started", actor: ctx.actor, ...ctx.link, payload: { step: id, ...by } }]);
  const finish = (outcome: StepOutcome, cards: string[], note: string): void => {
    ctx.session.commit(() => [{ type: "step.finished", actor: ctx.actor, ...ctx.link, payload: { step: id, outcome, cards, note } }]);
  };
  try {
    let r = await runPivot(ctx.session, ctx.deps, {
      pivot: step.pivot, value, window: step.window, why: str(args.why), actor: ctx.actor, step: id, subgoal: step.subgoal, ...ctx.link,
    });
    if (r.status === "needs_budget" && r.proposal !== null && ctx.onNeedsBudget !== undefined) {
      const paid = await ctx.onNeedsBudget(r.proposal, id);
      if (paid !== null) r = paid;
    }
    // the marking is that of the pivot that ran, which the runner took from the registry, not of the source the step names
    const result = resultOf(ctx, r, pivot, pivot === null ? step.source : pivot.source);
    const outcome: StepOutcome = r.status === "done" ? r.outcome : r.status === "failed" ? "failed" : "blocked";
    const cards = r.status === "done" && r.card !== null ? [...earlier, r.card] : earlier;
    finish(outcome, cards, result.summary);
    return result;
  } catch (err) {
    // the step is never left running: one failed finish, in its own try, whatever went wrong above
    try {
      finish("failed", earlier, scrub(ctx.deps.registry, (err instanceof Error ? err.message : String(err)).split("\n")[0]!));
    } catch {
      // the record refused it as well; the original error is what the model is told
    }
    throw err;
  }
}

/** The values a later hop may be given from the case: what the earlier step of its sub-goal found for it, and the case's starting values of its type. */
function heldValues(ctx: ToolContext, plan: Plan, step: PlanStep): string[] {
  const type = step.from.type;
  const source = sourceStepOf(plan, ctx.session.state.plan.accepted_steps, step);
  const starting = (ctx.session.state.meta?.starting ?? []).filter((o) => o.type === type).map((o) => o.value);
  return [...starting, ...(source === null ? [] : plannedValues(ctx, source, type).values)];
}

const unrunRecord = (plan: string, unrun: PlannedUnrun): PlannedRecord => ({ plan, from: null, lookups: [], skipped: 0, left: 0, unrun });

/** The lookups already recorded under this plan for steps other than `step`: all of them, or those of `steps`. */
function plannedUsed(ctx: ToolContext, plan: string, step: string, steps?: readonly string[]): number {
  return ctx.session.entries().reduce((n, e) => (e.type === "step.finished" && e.payload.planned?.plan === plan && e.payload.step !== step && (steps === undefined || steps.includes(e.payload.step)) ? n + e.payload.planned.lookups.length : n), 0);
}

/**
 * The values an earlier step found for a later hop: the columns its pivot yields that type in, read from every row of its cards. A card a person discarded, or whose
 * marking may not reach the Research stage's model (that model could not have passed its values on), is not followed.
 */
function plannedValues(ctx: ToolContext, source: PlanStep, type: string): { columns: string[]; cards: string[]; withheld: number; values: string[] } {
  const pivot = ctx.deps.registry.pivot(source.pivot);
  const columns = pivot === null ? [] : Object.keys(pivot.yields).filter((c) => pivot.yields[c] === type);
  const state = ctx.session.state;
  const found = Object.hasOwn(state.plan.steps, source.id) ? state.plan.steps[source.id]!.cards : [];
  const cards = found.filter((c) => Object.hasOwn(state.cards, c) && !state.discarded.includes(c) && (ctx.planned?.follows(state.cards[c]!.marking) ?? true));
  const tables = cards.map((c) => {
    const card = state.cards[c]!;
    const q = card.query !== null && Object.hasOwn(state.queries, card.query) ? state.queries[card.query]! : null;
    return (q?.result == null ? null : storedRows(ctx.session, ctx.deps.registry, q.result.blob)) ?? { columns: card.columns, rows: card.rows };
  });
  return { columns, cards, withheld: found.length - cards.length, values: candidatesOf(tables, columns) };
}

const stoppedRun = (ctx: ToolContext): boolean => ctx.session.state.run.status === "paused" || ctx.session.state.run.status === "finished";

/**
 * One accepted step of a plan run by code (flow.research planned): every value the plan gives, or the earlier step found, up to the caps, each through the same lookup a model's run_step
 * makes (a recorded answer read back, else runPivot; a costly one spends only the plan's budget). The step finishes once, with its cards and the record of what ran and what did not.
 * A run paused or finished part way leaves the step running: the next attempt reads the answered values back.
 */
async function runPlannedStep(ctx: ToolContext, plan: Plan, step: PlanStep): Promise<ToolResult> {
  const { plan: planId, max } = ctx.planned!;
  const id = step.id;
  const accepted = ctx.session.state.plan.accepted_steps;
  const had = Object.hasOwn(ctx.session.state.plan.steps, id) ? ctx.session.state.plan.steps[id]! : null;
  const earlier = had === null ? [] : had.cards;
  const pivot = ctx.deps.registry.pivot(step.pivot);
  const sourceId = pivot === null ? step.source : pivot.source;
  const type = step.from.type;
  const record: PlannedRecord = { plan: planId, from: null, lookups: [], skipped: 0, left: 0, unrun: null };
  const cards = [...earlier];
  const reasons: string[] = [];
  let said: string | null = null;
  let reused: { query: string; card_seq: number } | null = null;

  let values: string[] = [];
  let why = "";
  const source = step.from.value !== "" ? null : sourceStepOf(plan, accepted, step);
  if (step.from.value === "" && source === null) {
    record.unrun = "no-earlier-step";
    why = `not run: no earlier accepted step of this sub-goal finds a ${type}`;
  } else {
    let candidates = [step.from.value];
    let withheld = 0;
    if (source !== null) {
      const found = plannedValues(ctx, source, type);
      candidates = found.values;
      withheld = found.withheld;
      record.from = { step: source.id, columns: found.columns, cards: found.cards };
    }
    const matching = candidates.filter((v) => ctx.deps.observables.matches(type, v));
    const used = plannedUsed(ctx, planId, id, subgoalSteps(plan, accepted, step.subgoal));
    const room = max - plannedUsed(ctx, planId, id);
    const cap = plannedCap(step, used, room);
    values = matching.slice(0, cap);
    record.skipped = candidates.length - matching.length;
    record.left = matching.length - values.length;
    if (matching.length === 0) {
      record.unrun = "no-values";
      why = source === null ? `not run: the plan's value is not a ${type}` : `not run: step ${source.id} before it returned no ${type} to look up${withheld === 0 ? "" : ` (${withheld} of its cards may not be followed)`}`;
    } else if (values.length === 0) {
      record.unrun = "cap";
      why = `not run: the cap of ${room <= 0 ? `${max} lookups a plan` : `${PLANNED_PER_SUBGOAL} lookups a sub-goal`} is used up (${record.left} ${record.left === 1 ? "value" : "values"} left)`;
    }
  }

  ctx.session.commit(() => [{ type: "step.started", actor: ctx.actor, ...ctx.link, payload: { step: id, by: "workbench" } }]);
  const finish = (outcome: StepOutcome, note: string): void => {
    ctx.session.commit(() => [{
      type: "step.finished", actor: ctx.actor, ...ctx.link, ...(reused === null ? {} : { cause: reused.card_seq }),
      payload: { step: id, outcome, cards, note, ...(reused === null ? {} : { reused: reused.query }), planned: record },
    }]);
  };
  const markings = (): Marking | null => {
    const found = [ctx.deps.registry.source(sourceId)?.marking, ...cards.map((c) => ctx.session.state.cards[c]?.marking)].filter((m) => m !== undefined);
    return found.length === 0 ? null : strictest(...found);
  };
  try {
    for (const value of values) {
      if (stoppedRun(ctx)) return { ok: true, summary: "stopped", view: { status: "stopped", step: id }, marking: null };
      const before = reusable(ctx, pivot, value, step.window);
      let r: RunQueryResult = before ?? await runPivot(ctx.session, ctx.deps, {
        pivot: step.pivot, value, window: step.window, why: plannedWhy(planId, id), actor: ctx.actor, step: id, subgoal: step.subgoal, planned: { plan: planId }, ...ctx.link,
      });
      if (r.status === "needs_budget" && r.proposal !== null && ctx.onNeedsBudget !== undefined) {
        const paid = await ctx.onNeedsBudget(r.proposal, id);
        if (paid !== null) r = paid;
      }
      const result = resultOf(ctx, r, pivot, sourceId);
      said = before === null ? result.summary : `${reuseNote(before)}`;
      if (values.length === 1 && before !== null) reused = { query: before.query, card_seq: before.reused.card_seq };
      record.lookups.push({
        value, query: r.status === "done" || r.status === "failed" ? r.query : null,
        outcome: r.status === "done" ? r.outcome : r.status, reused: before !== null,
      });
      if (r.status === "done") { if (r.card !== null && !cards.includes(r.card)) cards.push(r.card); } else reasons.push(result.summary);
    }
  } catch (err) {
    // the record still accounts for every value: the ones not reached count as not sent
    record.lookups.push(...values.slice(record.lookups.length).map((value) => ({ value, query: null, outcome: "refused" as const, reused: false })));
    try {
      finish(plannedOutcome(record.lookups, record.left), scrub(ctx.deps.registry, (err instanceof Error ? err.message : String(err)).split("\n")[0]!));
    } catch {
      // the record refused it as well; the original error is what is told
    }
    throw err;
  }
  // a run stopped while the last value was being priced or sent leaves the step running too
  if (stoppedRun(ctx) && record.lookups.some((l) => l.outcome === "needs_budget" || l.outcome === "refused")) return { ok: true, summary: "stopped", view: { status: "stopped", step: id }, marking: null };

  const outcome = plannedOutcome(record.lookups, record.left);
  let note = why;
  if (record.unrun === null) {
    if (values.length === 1 && record.left === 0) note = said!;
    else {
      const counts = (["answered", "empty", "partial", "failed", "refused", "needs_budget"] as const)
        .flatMap((o) => { const n = record.lookups.filter((l) => l.outcome === o).length; return n === 0 ? [] : [`${n} ${o === "needs_budget" ? "waiting for a budget" : o}`]; });
      note = [`looked up ${record.lookups.length} ${type} ${record.lookups.length === 1 ? "value" : "values"}${source === null ? "" : ` from ${source.id}`}: ${counts.join(", ")}`,
        ...(reasons.length === 0 ? [] : [reasons[0]!]),
        ...(record.left === 0 ? [] : [`${record.left} more not looked up (${step.free ? `the cap is ${PLANNED_PER_HOP} a hop, ${PLANNED_PER_SUBGOAL} a sub-goal and ${max} a plan` : "a costly step follows one value: the plan's budget pays once"})`])].join("; ");
    }
  }
  finish(outcome, note);
  return { ok: true, summary: note, view: { status: outcome, step: id, note }, marking: markings() };
}

async function runQueryTool(ctx: ToolContext, args: Record<string, Json>): Promise<ToolResult> {
  const source = str(args.source);
  const bound = (args.bound ?? {}) as Record<string, string | number | null>;
  if (Object.keys(bound).length > MAX_BOUND_KEYS) throw new ToolError(`bound may have at most ${MAX_BOUND_KEYS} values`);
  if (Object.values(bound).some((v) => typeof v === "string" && [...v].length > MAX_BOUND_VALUE)) throw new ToolError(`a bound value may be at most ${MAX_BOUND_VALUE} characters`);
  const r = await runQuery(ctx.session, ctx.deps, {
    source, text: str(args.text), bound, window: ctx.window, why: str(args.why),
    actor: ctx.actor, pivot: null, subgoal: ctx.subgoal, ...ctx.link,
  });
  return resultOf(ctx, r, null, source);
}

export const RESEARCH_TOOLS: ToolDef[] = [
  {
    name: "run_step", description: "Run one accepted step of the plan. A later hop needs the value an earlier step found.",
    parameters: params({ step: idArg, value: idArg }, ["step"]), call: runStepTool,
  },
  {
    name: "run_pivot", description: "Run one free pivot on a value, if it leads to your sub-goal. Costly pivots must be plan steps.",
    parameters: params({ pivot: idArg, value: idArg }, ["pivot", "value"]), call: runPivotTool,
  },
  {
    name: "run_query", description: "Run a query you wrote, on a source that allows it. The bound values are strings, numbers or null.",
    parameters: params({
      source: idArg, text: { type: "string", minLength: 1, maxLength: MAX_TEXT },
      bound: { type: "object", additionalProperties: { type: ["string", "number", "null"] } },
    }, ["source", "text"]),
    call: runQueryTool,
  },
];
