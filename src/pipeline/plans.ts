import { Refused } from "../core/refused";
import { scopeProblem } from "../core/scope";
import type { ScopeRecord } from "../core/scope";
import { scopeHashOf, scopeRequired } from "../modules/scope";
import type { CaseSession } from "../core/session";
import type { Actor, Cost, EntryInput, Payloads, Plan, PlanStep, TimeWindow, Where } from "../core/types";
import { mayGo } from "../agents/pack";
import { runPivot } from "../modules/pivots";
import { stepPins } from "../modules/pins";
import { handedOn, searchStopped, STOPPED_EARLY } from "../modules/route-types";
import { reachOf } from "pivot/plan/pivots";
import type { Registry } from "../modules/registry";
import { playbookProblem } from "../modules/playbook-run";
import { runProposal } from "../modules/proposals";
import type { RunnerDeps, RunQueryResult } from "../modules/runner";
import type { Hop, SeekLimits } from "../modules/seeker";
import type { EngineDeps } from "./engine";
import { planFromEdit } from "./explorer";
import { subgoalCapProblem } from "../core/planned";
import type { ProfileSpec } from "./manifests";
import { ClockBehindError } from "../core/ledger";
import { planTerms } from "../core/plan-terms";
import { planSetOf, planSetProblem } from "../core/laneset";
import type { LaneSet } from "../core/laneset";
import { planHypothesesProblem } from "../core/hypotheses";
import type { NeedsAllow } from "../core/hypotheses";
import { latestSignOffs, sameSigner, signerId } from "../core/org";
import type { EffectiveRule } from "../core/org";
import { IdAllocator } from "../core/ids";
import { grantProblem, STANDING_MAX_DAYS, DAY_MS, STANDING_DEFAULT_STEP_MAX } from "../core/standing";
import type { GrantedPayload } from "../core/standing";
import { signerOf } from "../core/state";
import type { SignOffState } from "../core/state";
import { checkSignoff, currentSignOffs, gateRule, NO_SEATS, orgAt, quorumAfter, signedCommit, signedPayload, signOffOf, signsAnything } from "./signoff";
import { SignRefused } from "./signoff";
import type { GateDeps } from "./signoff";
import { pivotWeight } from "../modules/manifests";
import type { PivotManifest } from "../modules/manifests";

/**
 * What the planner's output says: sub-goals with a starting set, a wanted type and either a route of pivot ids or a playbook (with an
 * empty route). Code builds the plan from it.
 */
export interface PlanOutput {
  goal: string;
  subgoals: { title: string; question: string; have: { type: string; value: string }[]; want?: string; route: string[]; playbook?: string; tests?: string[]; from_set?: string }[];
  /** Lane sets: each set lane the planner leaves out, with one line why. */
  left_out?: { lane: string; why: string }[];
  /** CTI flow, task 2: what the planner states it is testing, and the skills and personas it needs; each checked by src/core/hypotheses.ts. */
  hypotheses?: Plan["hypotheses"];
  needs?: Plan["needs"];
}

export class PlanRefused extends Refused {
  constructor(message: string) {
    super(message);
    this.name = "PlanRefused";
  }
}

const isText = (x: unknown): x is string => typeof x === "string";
const isPlainRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** What is wrong with the shape of the planner's output, if anything. buildPlan reads only what this has checked. */
function shapeProblem(o: unknown): string | null {
  const bad = "the plan output is not in the required shape: ";
  if (!isPlainRecord(o) || !isText(o.goal) || !Array.isArray(o.subgoals) || o.subgoals.length === 0) return `${bad}it needs a goal and at least one sub-goal`;
  for (const g of o.subgoals) {
    if (!isPlainRecord(g) || !isText(g.title) || !isText(g.question) || (g.want !== undefined && !isText(g.want)) || !Array.isArray(g.have) || !Array.isArray(g.route)
      || !g.route.every(isText) || !g.have.every((h) => isPlainRecord(h) && isText(h.type) && isText(h.value))) {
      return `${bad}each sub-goal needs a title, question, have list and a route of pivot ids (want, if given, a type)`;
    }
    const byRoute = g.playbook === undefined && g.route.length > 0;
    const byPlaybook = isText(g.playbook) && g.route.length === 0;
    if (!byRoute && !byPlaybook) return `${bad}each sub-goal needs a route of pivot ids, or a playbook and an empty route`;
  }
  return null;
}

/** The most routes a refusal lists. */
const MAX_OFFERED = 5;

/** What is wrong with a route's chaining, said with what each pivot goes from and to; or that its hops chain and the finder still does not offer it. */
function chainProblem(registry: Pick<EngineDeps["registry"], "pivot">, route: string[], held: string[]): string {
  let at: { id: string; to: string; reach: string[] } | null = null;
  for (const id of route) {
    const p = registry.pivot(id);
    if (p === null) return `${id} is not a pivot`;
    if (at === null && !held.includes(p.from)) return `${id} goes from ${p.from} to ${p.to}, which is not a type held (${held.join(", ")})`;
    if (at !== null && !at.reach.includes(p.from)) return `${id} goes from ${p.from} to ${p.to}, but ${at.id} before it gives ${at.to}, not ${p.from}`;
    at = { id, to: p.to, reach: reachOf(p) };
  }
  return "its hops chain, but the finder does not offer them within the limits";
}

/**
 * What a refused "have" is told: only a value known now, and how to look up what another lookup finds. The example, when there is one, is a
 * route the finder offers from the plan's own valid values to the refused type, followed by the refused sub-goal's route.
 */
function haveAdvice(output: PlanOutput, type: string, route: string[], deps: Pick<EngineDeps, "registry" | "seeker" | "runner">, limits: SeekLimits): string {
  const known = [...new Set(output.subgoals.flatMap((g) => g.have.filter((h) => deps.runner.observables.matches(h.type, h.value)).map((h) => h.type)))];
  const first = known.length === 0 ? undefined : deps.seeker.routes(known, type, limits)[0]?.hops;
  let example = "";
  if (first !== undefined && first.length > 0) {
    const reach = first.map((h) => h.pivot);
    const last = route.length === 0 ? null : deps.registry.pivot(route[route.length - 1]!);
    const longer = [...reach, ...route];
    const whole = last !== null && deps.seeker.routes(known, last.to, limits).some((r) => r.hops.length === longer.length && r.hops.every((h, n) => h.pivot === longer[n]));
    example = ` (from ${first[0]!.from}: ${(whole ? longer : reach).join(", ")})`;
  }
  return 'A "have" value must be a value you know now (one the question or the case already names), never a placeholder or a reference to what an earlier step or sub-goal will find. '
    + `To look up what another lookup finds, make one sub-goal from a value you know with a route of several pivots in order${example}, or name a playbook; otherwise leave the lookup out. `
    + 'Do not send a sub-goal with an empty "have" or an empty "route".';
}

/**
 * The plan for the planner's output, or every reason it cannot be built. A route must be one the route finder offers for the
 * starting types, the wanted type and the frame's limits. `research` is where the Research stage's model runs, for the warnings.
 */
export function buildPlan(
  id: string, output: PlanOutput, deps: Pick<EngineDeps, "registry" | "seeker" | "config" | "runner">,
  frame: { window: TimeWindow; limits: SeekLimits }, research: { where: Where } | null,
  /** The persona and skill ids the loop's flow allows a plan's `needs` to name (none given: none allowed). */
  allow?: NeedsAllow,
  /** The lane set the loop names; none: the answer names neither from_set nor left_out. */
  set?: LaneSet,
): Plan | { errors: string[] } {
  const shape = shapeProblem(output);
  if (shape !== null) return { errors: [shape] };
  const flowShape = planHypothesesProblem(output, allow);
  if (flowShape !== null) return { errors: [flowShape] };
  const setShape = planSetProblem(output, set ?? null);
  if (setShape !== null) return { errors: [setShape] };
  const errors: string[] = [];
  const subgoals: Plan["subgoals"] = [];
  const steps: PlanStep[] = [];
  for (const [i, sg] of output.subgoals.entries()) {
    const name = `sub-goal "${sg.title}"`;
    const wrong = sg.have.find((h) => !deps.runner.observables.matches(h.type, h.value));
    if (wrong !== undefined) {
      errors.push(`${name}: "${wrong.value}" is not a ${wrong.type}. ${haveAdvice(output, wrong.type, sg.route, deps, frame.limits)}`);
      continue;
    }
    if (sg.playbook !== undefined) {
      const built = playbookStep(sg.playbook, sg, name, `s${steps.length + 1}`, `g${i + 1}`, deps, frame);
      if (typeof built === "string") {
        errors.push(built);
        continue;
      }
      steps.push(built);
      subgoals.push({ id: built.subgoal, title: sg.title, question: sg.question, steps: [built.id], ...(sg.tests === undefined ? {} : { tests: [...sg.tests] }), ...(sg.from_set === undefined ? {} : { from_set: sg.from_set }) });
      continue;
    }
    const types = [...new Set(sg.have.map((h) => h.type))];
    const last = deps.registry.pivot(sg.route[sg.route.length - 1]!);
    const want = sg.want ?? last?.to;
    if (want === undefined) {
      errors.push(`${name}: the route ${sg.route.join(", ")} names a pivot that does not exist`);
      continue;
    }
    const finder = deps.seeker.routes(types, want, frame.limits);
    const listed = finder.slice(0, MAX_OFFERED).map((r) => r.hops.map((h) => h.pivot).join(", "));
    const routes = `Routes offered from ${types.join(", ")} to ${want}: ${listed.length === 0 ? "none" : listed.join("; ")}${searchStopped(deps.registry as Registry, types, want, frame.limits) ? ` (${STOPPED_EARLY})` : ""}`;
    if (sg.want !== undefined && last !== null && !reachOf(last).includes(sg.want)) {
      errors.push(`${name}: the route ${sg.route.join(", ")} is not one the route finder offers from ${types.join(", ")} to ${sg.want}: the last hop, ${last.id}, goes from ${last.from} to ${last.to}, so the want must be ${last.to}. ${routes}`);
      continue;
    }
    const offered = finder.find((r) => r.hops.length === sg.route.length && r.hops.every((h, n) => h.pivot === sg.route[n]));
    if (offered === undefined) {
      errors.push(`${name}: the route ${sg.route.join(", ")} is not one the route finder offers from ${types.join(", ")} to ${want}: ${chainProblem(deps.registry, sg.route, types)}. ${routes}`);
      continue;
    }
    const goalId = `g${i + 1}`;
    const ids: string[] = [];
    handedOn(offered.hops, want).forEach((hop: Hop, n) => {
      const stepId = `s${steps.length + 1}`;
      ids.push(stepId);
      steps.push(hopStep(stepId, goalId, hop, n === 0 ? sg.have.find((h) => h.type === hop.from)!.value : "", deps, frame.window, research));
    });
    subgoals.push({ id: goalId, title: sg.title, question: sg.question, steps: ids, ...(sg.tests === undefined ? {} : { tests: [...sg.tests] }), ...(sg.from_set === undefined ? {} : { from_set: sg.from_set }) });
  }
  if (errors.length > 0) return { errors };
  // written only when stated: a plan without them has the keys, and the hash, it always had
  return {
    id, goal: output.goal, window: { ...frame.window }, subgoals, steps,
    ...(output.hypotheses === undefined ? {} : { hypotheses: output.hypotheses.map((h) => ({ id: h.id, statement: h.statement, assumptions: [...h.assumptions], would_confirm: h.would_confirm, would_refute: h.would_refute })) }),
    ...(set === undefined ? {} : { laneset: planSetOf(output, set) }),
    ...(output.needs === undefined ? {} : { needs: { ...(output.needs.skills === undefined ? {} : { skills: [...output.needs.skills] }), ...(output.needs.personas === undefined ? {} : { personas: [...output.needs.personas] }) } }),
  };
}

/** The plan step for one hop of a route: its value (empty when an earlier step finds it), the window, the registry's free and weight, no estimate yet, and its pins. */
export function hopStep(id: string, subgoal: string, hop: Hop, value: string, deps: Pick<EngineDeps, "registry" | "config">, window: TimeWindow, research: { where: Where } | null): PlanStep {
  const warnings: string[] = [];
  if (!hop.confirmed) warnings.push("unconfirmed source");
  if (research !== null && !mayGo(hop.marking, research.where, deps.config.marking_policy)) {
    warnings.push(`this source is marked ${hop.marking}, which the Research stage's model may not receive`);
  }
  return {
    id, subgoal, pivot: hop.pivot, source: hop.source, from: { type: hop.from, value }, to: hop.to,
    window: { ...window }, needs_window: hop.needs_window, free: hop.free, weight: hop.weight, estimate: null, empty_means: hop.empty_means, warnings,
    // a hop names a loaded pivot, so the pins can be computed
    pins: stepPins(deps.registry, { pivot: hop.pivot })!,
  };
}

/** The observable type a profile step starts from: the source it profiles. */
export const SOURCE_TYPE = "source";

/**
 * True for a pivot a profile stage profiles: one the registry marks `profile: true` (pivot v0.4.0), or one the stage's spec names (the pinned
 * pivot before v0.4.0 cannot mark one).
 */
export function isProfilePivot(p: PivotManifest, spec: ProfileSpec): boolean {
  return (p as PivotManifest & { profile?: unknown }).profile === true || (spec.pivots ?? []).includes(p.id);
}

/**
 * The plan a profile stage proposes, built in code: one sub-goal per profiled source ("Profile <source title>"), one step per profile
 * pivot of that source from { type: source, value: <source id> } over the window, with the registry's free and weight and no estimate, through
 * the same step builder as the planner's routes. Every reason it cannot be built otherwise. It is only a proposal: a person accepts it.
 */
export function proposeProfilePlan(
  id: string, spec: ProfileSpec, deps: Pick<EngineDeps, "registry" | "config" | "runner">, frame: { window: TimeWindow }, research: { where: Where } | null,
): Plan | { errors: string[] } {
  const { registry } = deps;
  if (frame.window.from === null || frame.window.to === null) return { errors: ["a profile runs over a bounded window; the case's window is open"] };
  const errors: string[] = [];
  for (const named of spec.pivots ?? []) {
    const p = registry.pivot(named);
    if (p === null) errors.push(`there is no pivot ${named}`);
    else if (p.from !== SOURCE_TYPE || p.to !== SOURCE_TYPE) errors.push(`the pivot ${named} is not a profile pivot: it does not go from a source to a source`);
  }
  if (errors.length > 0) return { errors };
  const profiled = registry.pivots().filter((p) => isProfilePivot(p, spec) && p.from === SOURCE_TYPE && p.to === SOURCE_TYPE);
  const ids = spec.sources === "all"
    ? [...new Set(profiled.map((p) => p.source))].filter((s) => registry.source(s) !== null).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    : [...new Set(spec.sources)];
  if (ids.length === 0) return { errors: ["no source has a profile pivot"] };
  const subgoals: Plan["subgoals"] = [];
  const steps: PlanStep[] = [];
  ids.forEach((sourceId) => {
    const source = registry.source(sourceId);
    if (source === null) { errors.push(`there is no source ${sourceId}`); return; }
    const pivots = profiled.filter((p) => p.source === sourceId);
    if (pivots.length === 0) { errors.push(`the source ${sourceId} has no profile pivot`); return; }
    if (!deps.runner.observables.matches(SOURCE_TYPE, sourceId)) { errors.push(`"${sourceId}" is not a ${SOURCE_TYPE}`); return; }
    const goalId = `g${subgoals.length + 1}`;
    const made = pivots.map((p) => {
      const weight = pivotWeight(p, source);
      const hop: Hop = {
        pivot: p.id, title: p.title, source: source.id, from: p.from, to: p.to, free: weight === 0, weight, needs_window: p.needs_window,
        empty_means: p.empty_means, confirmed: source.confirmed, marking: source.marking, unit: source.cost.unit, inventory: p.inventory,
      };
      const step = hopStep(`s${steps.length + 1}`, goalId, hop, sourceId, deps, frame.window, research);
      steps.push(step);
      return step.id;
    });
    subgoals.push({ id: goalId, title: `Profile ${source.title}`, question: `Is ${source.title} complete, unique and on time over the window, and where is it not?`, steps: made });
  });
  if (errors.length > 0) return { errors };
  return { id, goal: "Profile the sources over the case's window", window: { ...frame.window }, subgoals, steps };
}

/**
 * The one plan step a playbook sub-goal becomes, or the reason it cannot: the playbook must exist, have no costly lookup (a person starts
 * one of those), take the sub-goal's values over the frame's window, find the wanted type, and use no unconfirmed source the frame rules out.
 */
function playbookStep(
  id: string, sg: PlanOutput["subgoals"][number], name: string, stepId: string, goalId: string,
  deps: Pick<EngineDeps, "registry" | "runner">, frame: { window: TimeWindow; limits: SeekLimits },
): PlanStep | string {
  const p = deps.registry.playbook(id);
  if (p === null) return `${name}: there is no playbook ${id}`;
  const costly = deps.registry.costlyPivots(p);
  if (costly.length > 0) return `${name}: the playbook ${id} has costly lookups (${costly.join(", ")}); a person can start it from the Pivot panel`;
  const have = sg.have.map((h) => ({ type: h.type, value: h.value }));
  const problem = playbookProblem(deps.runner, p, have, frame.window);
  if (problem !== null) return `${name}: ${problem}`;
  // the registry loads a playbook only when every pivot it names is loaded
  const pivots = p.steps.map((s) => deps.registry.pivot(s.pivot)!);
  const ends = p.end.map((e) => deps.registry.pivot(p.steps.find((s) => s.id === e)!.pivot)!);
  // a sub-goal without a want takes the type its playbook's end steps find
  const want = sg.want ?? ends[0]!.to;
  if (ends.some((x) => x.to !== want)) {
    const types = [...new Set(ends.map((x) => x.to))];
    return `${name}: the playbook ${id} ends on steps that find ${types.join(" and ")}; a plan step needs every end step to find ${want}`;
  }
  const unconfirmed = [...new Set(pivots.map((x) => x.source))].filter((src) => deps.registry.source(src)?.confirmed === false);
  if (!frame.limits.allow_unconfirmed && unconfirmed.length > 0) return `${name}: the playbook ${id} uses the unconfirmed source ${unconfirmed[0]!}`;
  // as for a route step, the gate says which unconfirmed sources the playbook asks
  const warnings = unconfirmed.map((src) => `uses the unconfirmed source ${src}`);
  const first = have.find((h) => h.type === p.inputs[0]!.type)!;
  return {
    id: stepId, subgoal: goalId, pivot: "", source: "", from: { ...first }, to: want, window: { ...frame.window },
    needs_window: pivots.some((x) => x.needs_window), free: true, weight: 0, estimate: null,
    // an empty answer is a proven negative only when every end step says so
    empty_means: ends.every((x) => x.empty_means === "proven-negative") ? "proven-negative" : "not-seen", warnings,
    playbook: { id: p.id, hash: p.hash, inputs: have },
    // the playbook and every pivot it names are loaded (checked above), so the pins can be computed
    pins: stepPins(deps.registry, { pivot: "", playbook: { id: p.id, hash: p.hash, inputs: have } })!,
  };
}

function proposedPlan(session: CaseSession): Plan {
  const { plan, run } = session.state;
  if (run.id === null || run.status === "none" || run.status === "finished") throw new PlanRefused("there is no run in progress");
  if (run.waiting !== "plan") throw new PlanRefused("the run is not waiting at the plan gate");
  if (plan.status !== "proposed" || plan.current === null) throw new PlanRefused("there is no proposed plan");
  return plan.current;
}
function onlyAPerson(actor: Actor, what = "decide on a plan"): void {
  if (actor.kind !== "human") throw new PlanRefused(`only a person may ${what}`);
}
const link = (session: CaseSession): { run?: string } => (session.state.run.id === null ? {} : { run: session.state.run.id });

/** The accepted steps and their budgets an acceptance or a sign-off names, checked against `plan`. Throws PlanRefused. */
function termsOf(plan: Plan, input: { steps?: string[]; budgets?: Record<string, number> }): { steps: string[]; budgets: Record<string, number> } {
  const known = new Set(plan.steps.map((s) => s.id));
  const steps = input.steps === undefined ? plan.steps.map((s) => s.id) : [...new Set(input.steps)];
  if (steps.length === 0) throw new PlanRefused("a plan with no accepted step cannot be accepted; deny it instead");
  const unknown = steps.find((s) => !known.has(s));
  if (unknown !== undefined) throw new PlanRefused(`unknown step: ${unknown}`);
  const budgets: Record<string, number> = {};
  for (const [step, budget] of Object.entries(input.budgets ?? {})) {
    const s = plan.steps.find((x) => x.id === step);
    if (s === undefined || !steps.includes(step)) throw new PlanRefused(`a budget names ${step}, which is not an accepted step`);
    if (s.free) throw new PlanRefused(`step ${step} is free and needs no budget`);
    if (typeof budget !== "number" || !Number.isFinite(budget) || budget <= 0) throw new PlanRefused(`the budget for ${step} must be a number above zero`);
    budgets[step] = budget;
  }
  return { steps, budgets };
}

/**
 * A person accepts the proposed plan. At a plan gate with a rule the person signs it as a seat, judged at the commit's time, and the
 * sign-off is written in the acceptance's commit; at a gate with none, a seat or a note is refused and nothing changes from before.
 */
export function acceptPlan(
  session: CaseSession, input: { steps?: string[]; budgets?: Record<string, number>; actor: Actor; seat?: string; note?: string; standing?: StandingGrantInput; use_standing?: boolean; scope?: unknown }, deps: GateDeps,
  /** A person's own explorer plan, proposed in the same commit: it names the plan and the plan.proposed that carries it, and is built again on each attempt. */
  explorer?: () => { plan: Plan; lead: EntryInput },
): PlanSigned {
  onlyAPerson(input.actor);
  if ((input.standing !== undefined || input.use_standing === true) && input.actor.kind !== "human") throw new PlanRefused("only a person may grant or draw on a standing budget");
  // A plan gate of more than one signer takes no standing budget and no plan of the person's own: each is one signer's act
  if ((input.standing !== undefined || input.use_standing === true || explorer !== undefined) && quorumNow(session, deps) > 1) throw new PlanRefused(SINGLE_SIGNER_ONLY);
  const fixed = explorer === undefined ? proposedPlan(session) : null;
  for (let attempt = 0; attempt < SIGN_ATTEMPTS; attempt++) {
    const { plan, lead } = fixed !== null ? { plan: fixed, lead: undefined } : explorer!();
    const { steps, budgets } = termsOf(plan, input);
    // A standing budget drawn supplies the budgets a person would type for the steps it covers; one granted is written in this commit
    const standing = input.use_standing === true ? drawOf(session, plan, steps, budgets, deps) : null;
    if (standing !== null) for (const [k, v] of Object.entries(standing.steps)) budgets[k] = v;
    const granted = input.standing === undefined ? null : grantOf(session, plan, steps, input.standing, deps);
    // A loop that requires a scope signs one with the plan (what the case may query); a loop that does not takes none
    const scope = scopeOfAcceptance(session, input.scope);
    const sign = { ...(input.seat === undefined ? {} : { seat: input.seat }), ...(input.note === undefined ? {} : { note: input.note }) };
    // the rule from the run's bound stage and org, whatever the run's status: a paused gate keeps its rule
    const rule = gateRule(session, deps);
    if (rule === null) {
      if (signsAnything(sign)) throw new PlanRefused(NO_SEATS);
      try {
        writeAcceptance(session, plan, steps, budgets, input.actor, undefined, lead, { granted, drew: standing }, scope);
      } catch (err) {
        if (err instanceof StaleSign) continue;
        throw err;
      }
      return { complete: true, accepted: true };
    }
    // A plan gate of more than one signer: every signer signs the same terms, and a sign-off short of the quorum is recorded alone
    const multi = rule.quorum > 1 ? planQuorum(session, rule, plan, steps, budgets, scope, input.actor) : null;
    if (multi !== null && multi.met) {
      // personas' sign-offs completed the quorum: the person accepts the plan on those terms, signing nothing more
      if (sign.seat !== undefined || sign.note !== undefined) throw new PlanRefused("the quorum of this plan gate is complete: accept the plan without a seat or a note");
      try {
        writeAcceptance(session, plan, steps, budgets, input.actor, undefined, lead, { granted, drew: standing }, scope);
      } catch (err) {
        if (err instanceof StaleSign) continue;
        throw err;
      }
      return { complete: true, accepted: true };
    }
    // judged at the time the commit carries; another writer first means judging again at a later time, on the newer ledger
    const at = session.now();
    const checked = checkSignoff(session, orgAt(session, input.actor.id), input.actor, sign, at, rule);
    const signed: EntryInput = { type: "gate.signed", actor: input.actor, ...link(session), payload: { ...signedPayload(checked, sign, { draft_hash: null, plan: plan.id }), ...(multi === null ? {} : { terms: multi.terms }) } };
    if (multi !== null && !quorumAfter(session.state, rule, signOffOf(session.state.seq + 1, checked.signer, signed.payload as Payloads["gate.signed"], at)).complete) {
      const head = session.state.seq;
      try {
        session.commit((st) => {
          if (st.seq !== head) throw new StaleSign();
          return [signed];
        }, { at });
      } catch (err) {
        if (err instanceof ClockBehindError || err instanceof StaleSign) continue;
        throw err;
      }
      return { complete: false, accepted: false };
    }
    try {
      writeAcceptance(session, plan, steps, budgets, input.actor, { signed, at, head: session.state.seq }, lead, { granted, drew: standing }, scope);
      return { complete: true, accepted: true };
    } catch (err) {
      if (err instanceof ClockBehindError || err instanceof StaleSign) continue;
      throw err;
    }
  }
  throw new PlanRefused("the case kept changing while the plan was being signed; try again");
}

/** What a plan gate's command reports: whether the quorum is complete, and whether the plan was accepted and the gate passed (a sign-off short of the quorum, or a persona's, leaves the gate waiting). */
export interface PlanSigned { complete: boolean; accepted: boolean }
const SINGLE_SIGNER_ONLY = "a standing budget and a plan of the person's own are accepted at a single-signer plan gate; this gate names more than one signer";

/** The quorum of the plan gate the run waits at, or 1 when it has no rule or the rule cannot be used (acceptPlan then says why, as it always did). */
function quorumNow(session: CaseSession, deps: GateDeps): number {
  try { return gateRule(session, deps)?.quorum ?? 1; } catch { return 1; }
}

/**
 * What a plan gate of more than one signer needs before a sign-off or an acceptance, on the machinery of a signed publish gate: the terms every signer signs (the accepted steps in the plan's
 * order, their budgets and the scope's hash) and whether the sign-offs already recorded complete the quorum. Throws SignRefused when the terms differ from those another signer signed, or from those the
 * quorum signed (so an acceptance is on the very terms that were signed).
 */
function planQuorum(session: CaseSession, rule: EffectiveRule, plan: Plan, steps: string[], budgets: Record<string, number>, scope: { hash: string } | null, actor: Actor): { terms: string; met: boolean } {
  const state = session.state;
  const ordered = plan.steps.map((s) => s.id).filter((s) => steps.includes(s));
  const terms = planTerms(ordered, budgets, scope === null ? null : scope.hash);
  const me = signerOf(actor);
  const counted = latestSignOffs(currentSignOffs(state, rule)) as SignOffState[];
  const clash = counted.find((x) => (me === null || !sameSigner(x.signer, me)) && x.terms !== terms);
  if (clash !== undefined) throw new SignRefused(`the terms differ from those ${signerId(clash.signer)} signed as ${clash.seat} (the accepted steps, their budgets and the scope are the same for every signer)`);
  return { terms, met: counted.length >= rule.quorum };
}

/**
 * In a synthetic setup, a persona signs a seat of the plan gate the run waits at, made to by the person (`played_by`): a plan gate of more than one signer only, on the same terms as every
 * other signer. The caller (the engine) has checked the setup, the org and the persona; this checks the rule, the seat and separation of duties as a person's sign-off is, and records it alone. It
 * never accepts the plan and never passes the gate: the person does, once the quorum is complete. Throws PlanRefused or SignRefused, writing nothing.
 */
export function signPlanAsPersona(
  session: CaseSession, input: { steps?: string[]; budgets?: Record<string, number>; actor: Actor; played_by: string; seat?: string; note?: string; scope?: unknown }, deps: GateDeps,
): PlanSigned {
  if (input.actor.kind !== "persona") throw new PlanRefused("only a persona is made to sign");
  const plan = proposedPlan(session);
  for (let attempt = 0; attempt < SIGN_ATTEMPTS; attempt++) {
    const { steps, budgets } = termsOf(plan, input);
    const scope = scopeOfAcceptance(session, input.scope);
    const rule = gateRule(session, deps);
    if (rule === null || rule.quorum < 2) throw new SignRefused("a persona signs a plan gate only when it names more than one signer");
    const sign = { ...(input.seat === undefined ? {} : { seat: input.seat }), ...(input.note === undefined ? {} : { note: input.note }) };
    const multi = planQuorum(session, rule, plan, steps, budgets, scope, input.actor);
    if (multi.met) throw new SignRefused("the quorum of this plan gate is complete; the person accepts the plan");
    const at = session.now();
    const checked = checkSignoff(session, orgAt(session, input.actor.id), input.actor, sign, at, rule);
    const signed: EntryInput = { type: "gate.signed", actor: input.actor, ...link(session), payload: { ...signedPayload(checked, sign, { draft_hash: null, plan: plan.id }, input.played_by), terms: multi.terms } };
    const head = session.state.seq;
    const after = quorumAfter(session.state, rule, signOffOf(head + 1, checked.signer, signed.payload as Payloads["gate.signed"], at));
    try {
      session.commit((st) => {
        if (st.seq !== head) throw new StaleSign();
        return [signed];
      }, { at });
    } catch (err) {
      if (err instanceof ClockBehindError || err instanceof StaleSign) continue;
      throw err;
    }
    return { complete: after.complete, accepted: false };
  }
  throw new PlanRefused("the case kept changing while the plan was being signed; try again");
}

/** What a person asks to grant at a plan gate: the pivots, the most per step, the uses, and when it ends (null: 400 days). */
export interface StandingGrantInput { steps: string[]; per_step: number; total: number; uses: number; until: string | null }
interface DrawPlan { grant: { case: string; id: string; hash: string }; steps: Record<string, number>; uses_after: number }

/** The grant a person writes with this acceptance, or why not: only on a case a trigger fired, within the limits, over accepted non-free steps. */
function grantOf(session: CaseSession, plan: Plan, accepted: string[], g: StandingGrantInput, deps: GateDeps): { loop: string; trigger: string; steps: string[]; per_step: number; total: number; uses: number; until: string } {
  const fired = session.state.trigger?.fired;
  if (fired === undefined || fired === null) throw new PlanRefused("a standing budget is granted for a trigger's runs, at the plan gate of a case a trigger fired; this case was not");
  if (!Array.isArray(g.steps) || g.steps.some((x) => typeof x !== "string")) throw new PlanRefused("a standing budget names its steps (pivot ids) as a list");
  const steps = [...new Set(g.steps)];
  const at = session.now();
  const until = g.until === null ? new Date(Date.parse(at) + STANDING_MAX_DAYS * DAY_MS).toISOString() : g.until;
  const stepMax = deps.config.limits?.standing_step_max ?? STANDING_DEFAULT_STEP_MAX;
  const problem = grantProblem({ steps, per_step: g.per_step, total: g.total, uses: g.uses, until }, at, stepMax);
  if (problem !== null) throw new PlanRefused(problem);
  for (const pivot of steps) {
    const covered = plan.steps.filter((s) => s.pivot === pivot && accepted.includes(s.id));
    if (covered.length === 0) throw new PlanRefused(`a standing budget names ${pivot}, which no accepted step of this plan uses`);
    if (covered.every((s) => s.free)) throw new PlanRefused(`${pivot} is free and needs no standing budget`);
  }
  return { loop: fired.loop, trigger: fired.trigger, steps, per_step: g.per_step, total: g.total, uses: g.uses, until };
}

/** What a draw on this case's bound grant pays for this plan, or why it cannot be made. The person still accepts the plan; this only supplies the budgets. */
function drawOf(session: CaseSession, plan: Plan, accepted: string[], typed: Record<string, number>, deps: GateDeps): DrawPlan {
  const bound = session.state.standing?.bound;
  if (bound === undefined || bound === null) throw new PlanRefused("no standing budget is bound to this case");
  const host = deps.standing;
  if (host === undefined) throw new PlanRefused("this host holds no standing budgets");
  const now = session.now();
  const status = host.status(bound.grant);
  if (status.revoked) throw new PlanRefused("the standing budget was revoked");
  if (bound.terms.until <= now) throw new PlanRefused("the standing budget has expired");
  if (status.used >= bound.terms.uses) throw new PlanRefused(`the standing budget's ${bound.terms.uses} uses are spent`);
  const steps: Record<string, number> = {};
  for (const s of plan.steps) {
    if (!accepted.includes(s.id) || s.free || !bound.terms.steps.includes(s.pivot) || Object.hasOwn(typed, s.id)) continue;
    // priced by the plan itself, or by the estimate a person asked for at this gate (recorded beside the plan: a profile stage's steps carry none)
    const priced = s.estimate ?? (Object.hasOwn(session.state.plan.estimates, s.id) ? session.state.plan.estimates[s.id]! : null);
    if (priced === null || !(priced.amount > 0) || priced.amount > bound.terms.per_step) continue;
    steps[s.id] = priced.amount;
  }
  if (Object.keys(steps).length === 0) throw new PlanRefused("no step of this plan can draw on the standing budget: each is outside it, unpriced or over its per-step amount");
  const sum = Object.values(steps).reduce((a, b) => a + b, 0);
  if (status.drawn + sum > bound.terms.total) throw new PlanRefused(`the standing budget's total of ${bound.terms.total} would be exceeded (${status.drawn} drawn, this plan asks ${sum})`);
  return { grant: { ...bound.grant }, steps, uses_after: status.used + 1 };
}

/** The scope record this acceptance signs and its hash: required (and checked) for a loop that declared `scope: required`, refused for one that did not; null when neither. Throws PlanRefused. */
function scopeOfAcceptance(session: CaseSession, given: unknown): { record: ScopeRecord; hash: string } | null {
  const required = scopeRequired(session);
  if (!required) {
    if (given !== undefined) throw new PlanRefused("this loop takes no scope: leave it out");
    return null;
  }
  if (given === undefined) throw new PlanRefused("this loop requires a scope at its plan gate: name the accounts, hosts and sources, the window and the most lookups it may make");
  const problem = scopeProblem(given);
  if (problem !== null) throw new PlanRefused(problem);
  const record = structuredClone(given) as ScopeRecord;
  return { record, hash: scopeHashOf(record) };
}

const SIGN_ATTEMPTS = 3;
class StaleSign extends Error {}

/**
 * plan.accepted for `steps` (in the plan's order), a lane for each sub-goal that has one and no lane yet, and the plan gate passed: one commit.
 * A sign-off, when the gate has a rule, comes first in it, and the commit carries the time it was judged at. `lead`, a person's own plan.proposed
 *, is written first of all, and the sign-off's bounds begin after it.
 */
function writeAcceptance(
  session: CaseSession, plan: Plan, steps: string[], budgets: Record<string, number>, actor: Actor, sign?: { signed: EntryInput; at: string; head: number }, lead?: EntryInput,
  standing: { granted: Omit<GrantedPayload, "plan_seq" | "id"> | null; drew: DrawPlan | null } = { granted: null, drew: null },
  scope: { record: ScopeRecord; hash: string } | null = null,
): void {
  const ordered = plan.steps.map((s) => s.id).filter((s) => steps.includes(s));
  session.commit((state, ids) => {
    // a sign-off is judged on the ledger as it was: an entry since then is judged again
    if (sign !== undefined && state.seq !== sign.head) throw new StaleSign();
    if (lead !== undefined) {
      // the plan being accepted is the next one: nothing else was proposed, and the plan the person edited is still the one at the gate
      if (ids.next("plan") !== plan.id) throw new StaleSign();
    }
    const out: EntryInput[] = [{ type: "plan.accepted", actor, ...link(session), payload: { plan: plan.id, steps: ordered, budgets, ...(scope === null ? {} : { scope: scope.record, scope_hash: scope.hash }) } }];
    for (const g of plan.subgoals) {
      if (!g.steps.some((s) => steps.includes(s))) continue;
      if (session.state.lanes.some((l) => l.subgoal === g.id)) continue;
      out.push({ type: "lane.created", actor, ...link(session), payload: { lane: ids.next("lane"), title: g.title, subgoal: g.id } });
    }
    out.push({ type: "gate.passed", actor, ...link(session), payload: { gate: "plan" } });
    const head = lead === undefined ? [] : [lead];
    // The grant or the draw is written in this very commit, after the acceptance it belongs to, so a stop cannot leave one without the other
    const firstSeq = state.seq + 1 + head.length + (sign === undefined ? 0 : 1);
    if (standing.drew !== null) out.push({ type: "standing.drew", actor, ...link(session), payload: { grant: { ...standing.drew.grant }, plan: plan.id, steps: { ...standing.drew.steps }, uses_after: standing.drew.uses_after } });
    if (standing.granted !== null) {
      const g = standing.granted;
      out.push({ type: "standing.granted", actor, ...link(session), payload: { id: `${session.id}/${plan.id}`, loop: g.loop, trigger: g.trigger, steps: [...g.steps], per_step: g.per_step, total: g.total, uses: g.uses, until: g.until, plan_seq: firstSeq } });
    }
    return [...head, ...(sign === undefined ? out : signedCommit([sign.signed, ...out], state.seq + 1 + head.length))];
  }, sign === undefined ? {} : { at: sign.at });
}

/** The improve loop's Probe stage, the one actor besides a person whose plan acceptance the fold reads, and only in a probe child. */
export const PROBE_ACTOR: Actor = { kind: "system", id: "improve-probe" };

/**
 * Accepts the proposed plan of a probe child whose policy is accept: every free step, no budget, the lanes, the gate. False, writing nothing,
 * when the plan has no free step. Throws PlanRefused anywhere else. It is the only place code passes a gate: a costly step is never accepted,
 * so spendPlanBudget, which pays only a person's acceptance, never runs one.
 */
export function probeAcceptPlan(session: CaseSession): boolean {
  if (session.state.improve.probe_of?.plan_gate !== "accept") throw new PlanRefused("only a probe child whose improve loop says so has its plan accepted by code");
  const plan = proposedPlan(session);
  const steps = plan.steps.filter((s) => s.free).map((s) => s.id);
  if (steps.length === 0) return false;
  writeAcceptance(session, plan, steps, {}, PROBE_ACTOR);
  return true;
}

/**
 * What a person's explorer holds, built into a plan on the plan proposed now, or why not. Only a person, only at the plan gate with a
 * proposed plan, never in a probe child (its plan is accepted by code and nothing here widens that), and only on the plan the explorer was
 * drawn from. The result is a plan with the next plan id and the proposal that carries it; nothing is written.
 */
function explorerProposal(
  session: CaseSession, input: { edit: unknown; actor: Actor }, deps: Pick<EngineDeps, "registry" | "config" | "runner">,
  frame: { window: TimeWindow; limits: SeekLimits }, research: { where: Where } | null, what: string,
): { prior: Plan; make: (id: string) => Plan } {
  onlyAPerson(input.actor, what);
  const prior = proposedPlan(session);
  if (session.state.improve.probe_of !== null) throw new PlanRefused("a probe child's plan is accepted by code; the explorer edits no plan there");
  const basis = isPlainRecord(input.edit) ? input.edit.basis : undefined;
  if (basis !== undefined && basis !== prior.id) throw new PlanRefused("a newer plan arrived; review it before editing");
  return {
    prior,
    make: (id) => {
      const built = planFromEdit(id, input.edit, prior, deps, frame, research);
      if ("errors" in built) throw new PlanRefused(built.errors.join("; "));
      const wide = subgoalCapProblem(built, (deps as { pipeline?: EngineDeps["pipeline"] }).pipeline?.flow);
      if (wide !== null) throw new PlanRefused(wide);
      return built;
    },
  };
}
/** The stage the plan now at the gate was proposed by: the person's edit is proposed by the same stage. */
const proposedBy = (session: CaseSession): { stage?: string } => {
  const e = [...session.entries()].reverse().find((x) => x.type === "plan.proposed");
  return e === undefined || typeof e.stage !== "string" ? {} : { stage: e.stage };
};

/** A person proposes the plan their explorer built (ruling R4): one plan.proposed in their name, which they then accept as any plan. Returns the plan. */
export function proposeExplorerPlan(
  session: CaseSession, input: { edit: unknown; actor: Actor }, deps: Pick<EngineDeps, "registry" | "config" | "runner">,
  frame: { window: TimeWindow; limits: SeekLimits }, research: { where: Where } | null,
): Plan {
  const { make } = explorerProposal(session, input, deps, frame, research, "propose a plan");
  const { actor } = input;
  const by = proposedBy(session);
  const entries = session.commit((_state, ids) => [{ type: "plan.proposed", actor, ...link(session), ...by, payload: { plan: make(ids.next("plan")) } }]);
  return (entries[0] as Extract<typeof entries[number], { type: "plan.proposed" }>).payload.plan;
}

/**
 * "Accept edited plan" (controller ruling C2): the person's explorer plan and its acceptance in one commit by that person, under every rule of
 * acceptPlan (a seat and its sign-off where the gate has a rule, separation of duties, budgets). `budgets` is by pivot id, since the steps do
 * not exist until the plan is built: each applies to every step of that pivot, and a free pivot or one not in the plan is refused.
 */
export function acceptExplorerPlan(
  session: CaseSession, input: { edit: unknown; budgets?: Record<string, number>; actor: Actor; seat?: string; note?: string }, deps: Pick<EngineDeps, "registry" | "config" | "runner">,
  frame: { window: TimeWindow; limits: SeekLimits }, research: { where: Where } | null, gate: GateDeps,
): void {
  const { make, prior } = explorerProposal(session, input, deps, frame, research, "decide on a plan");
  const by = proposedBy(session);
  const { actor } = input;
  acceptPlan(session, { actor, ...(input.seat === undefined ? {} : { seat: input.seat }), ...(input.note === undefined ? {} : { note: input.note }), budgets: byPivot(prior, input.budgets, make) }, gate, () => {
    // the plan that would be the next one, rebuilt on each attempt so its id is the ledger's next
    const plan = make(new IdAllocator(session.state).next("plan"));
    if (session.state.plan.current?.id !== prior.id || session.state.plan.status !== "proposed") throw new PlanRefused("a newer plan arrived; review it before editing");
    return { plan, lead: { type: "plan.proposed", actor, ...link(session), ...by, payload: { plan } } };
  });
}
/** A budget by pivot id as budgets by step id, on the plan the explorer would build. */
function byPivot(prior: Plan, budgets: Record<string, number> | undefined, make: (id: string) => Plan): Record<string, number> {
  const out: Record<string, number> = {};
  if (budgets === undefined || Object.keys(budgets).length === 0) return out;
  const plan = make(`${prior.id}-preview`);
  for (const [pivot, budget] of Object.entries(budgets)) {
    const steps = plan.steps.filter((s) => s.pivot === pivot);
    if (steps.length === 0) throw new PlanRefused(`a budget names ${pivot}, which is not a lookup of the plan`);
    for (const s of steps) out[s.id] = budget;
  }
  return out;
}

/** `anchor` is called once the denial is written: closing a run is anchored, and the caller says how. */
export function denyPlan(session: CaseSession, input: { reason: string; actor: Actor }, anchor: () => void): void {
  onlyAPerson(input.actor);
  const plan = proposedPlan(session);
  const { actor } = input;
  session.commit(() => [
    { type: "plan.denied", actor, ...link(session), payload: { plan: plan.id, reason: input.reason } },
    { type: "run.finished", actor, ...link(session), payload: { outcome: "stopped" } },
  ]);
  anchor();
}

/** The gate is passed with the request, so the plan stage runs again: the plan stays "replanning" until the planner proposes another. */
export function requestReplan(session: CaseSession, input: { note: string; actor: Actor }): void {
  onlyAPerson(input.actor);
  const plan = proposedPlan(session);
  const { actor } = input;
  // the gate passed names the request as its cause, as a sign-off's commit does (signedCommit): verify reads the commit's bounds, not its time
  session.commit((state) => [
    { type: "plan.replan_requested", actor, ...link(session), payload: { plan: plan.id, note: input.note } },
    { type: "gate.passed", actor, ...link(session), cause: state.seq + 1, payload: { gate: "plan" } },
  ]);
}

/**
 * Runs the proposal a costly step raised, once per step under this plan's acceptance (checked from the ledger: a proposal.accepted it caused),
 * with the budget the person gave that step when accepting the plan and in that person's name. Null when the step has no budget, the proposal is not open or not for that step, or the step's budget was used.
 */
export async function spendPlanBudget(session: CaseSession, deps: RunnerDeps, proposal: string, step: string | null, planned?: { plan: string }): Promise<RunQueryResult | null> {
  const { plan } = session.state;
  if (step === null || plan.current === null || plan.status !== "accepted") return null;
  const planId = plan.current.id;
  const accepted = [...session.entries()].reverse().find((e) => e.type === "plan.accepted" && e.payload.plan === planId);
  if (accepted === undefined || accepted.type !== "plan.accepted" || accepted.actor.kind !== "human") return null;
  if (!accepted.payload.steps.includes(step) || !Object.hasOwn(accepted.payload.budgets, step)) return null;
  const p = Object.hasOwn(session.state.proposals, proposal) ? session.state.proposals[proposal]! : null;
  if (p === null || p.kind !== "costly_query" || p.status !== "open" || p.step !== step) return null;
  // paid once per step under this acceptance: an earlier plan, or an earlier run, used its own budget, not this one
  const spent = session.entries().some((e) => {
    if (e.type !== "proposal.accepted" || e.cause !== accepted.seq) return false;
    const earlier = Object.hasOwn(session.state.proposals, e.payload.proposal) ? session.state.proposals[e.payload.proposal]! : null;
    return earlier !== null && earlier.kind === "costly_query" && earlier.step === step;
  });
  if (spent) return null;
  // the run as it is now: if it is stopped, paused or replaced before the query is priced, nothing is accepted in the person's name
  const run0 = session.state.run.id;
  const guard = (): string | null => {
    const now = session.state.run;
    if (now.id !== run0) return "the run changed while the query was being priced";
    if (now.status === "finished" || now.status === "paused") return `the run is ${now.status}`;
    return null;
  };
  return runProposal(session, deps, { proposal, budget: accepted.payload.budgets[step]!, actor: accepted.actor, cause: accepted.seq, guard, ...(planned === undefined ? {} : { planned }) });
}

/**
 * A person asks what a costly step would cost, before accepting the plan. The step is priced through the runner, which records an estimate
 * query when the source has to be asked and runs nothing else; the figure is then recorded as step.estimated. Null when no price could be had.
 */
export function checkEstimate(session: CaseSession, input: { step: string; actor: Actor }): PlanStep {
  onlyAPerson(input.actor, "ask for an estimate");
  const plan = proposedPlan(session);
  const step = plan.steps.find((s) => s.id === input.step);
  if (step === undefined) throw new PlanRefused(`there is no step ${input.step}`);
  if (step.free) throw new PlanRefused(`step ${step.id} is free and needs no estimate`);
  if (step.from.value === "") throw new PlanRefused(`step ${step.id} starts from what an earlier step finds; it can be priced only after that step has run`);
  return step;
}

export async function estimateStep(session: CaseSession, deps: RunnerDeps, input: { step: string; actor: Actor }): Promise<Cost | null> {
  const step = checkEstimate(session, input);
  const plan = session.state.plan.current!;
  const began = session.state.seq;
  const { actor } = input;
  const result = await runPivot(session, deps, {
    pivot: step.pivot, value: step.from.value, window: step.window, why: `estimate for plan step ${step.id}`, actor, step: step.id, budget: null,
    ...(session.state.run.id === null ? {} : { run: session.state.run.id }),
  });
  if (result.status === "refused") throw new PlanRefused(result.reasons.join("; "));
  if (result.status !== "needs_budget") throw new PlanRefused("this step is no longer priced as the plan says");
  // the plan may have been decided while the source was asked; the write below is one synchronous commit, so nothing can come between this look and it
  const { run } = session.state;
  if (session.state.plan.current?.id !== plan.id || session.state.plan.status !== "proposed" || run.status === "finished" || run.status === "none" || run.waiting !== "plan") throw new PlanRefused("the plan was decided while the estimate was being made");
  const issued = Object.values(session.state.queries).filter((q) => q.purpose === "estimate" && q.step === step.id && q.issued_seq > began).sort((a, b) => b.issued_seq - a.issued_seq)[0];
  session.commit(() => [{ type: "step.estimated", actor, ...link(session), payload: { step: step.id, estimate: result.estimate, query: issued?.id ?? null } }]);
  return result.estimate;
}

/**
 * Why a plan is refused for its loop alone, or null: a loop that names a pivot its plan must run (`plan_runs_first`, see planFirstOf) refuses
 * a plan with no step that runs it. The triage loops name the alert's detail, since the alert's process, destination and account live there
 * and a plan of context lookups alone never sees them. A registry without that pivot (a setup with no alert index) is not asked for it.
 */
export function loopPlanProblem(first: string | null, plan: { steps: { pivot: string }[] }, registry: { pivot(id: string): unknown }): string | null {
  if (first === null || registry.pivot(first) === null || registry.pivot(first) === undefined) return null;
  if (plan.steps.some((s) => s.pivot === first)) return null;
  return `a triage plan must have a step that runs ${first} on the item's alert ids (a sub-goal that starts from the alerts and reads their detail, before any lookup of the host's context); this plan has none`;
}
