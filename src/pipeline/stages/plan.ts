import type { Json } from "../../core/canonical";
import { isPlainObject } from "../../core/canonical";
import type { Schema } from "../../core/schema";
import type { Actor, Where } from "../../core/types";
import type { Registry } from "../../modules/registry";
import { ContextError, packPart } from "../../agents/context";
import type { PackPart } from "../../agents/context";
import { buildPlan, loopPlanProblem } from "../plans";
import { planFirstOf } from "../loops";
import { subgoalCapProblem } from "../../core/planned";
import { HYP_ASSUMPTIONS_MAX, HYP_IDS, HYP_MAX, HYP_TEXT_MAX, planHypothesesProblem } from "../../core/hypotheses";
import type { NeedsAllow } from "../../core/hypotheses";
import { planSetProblem, planSetSchema, setBrief } from "../../core/laneset";
import type { LaneSet } from "../../core/laneset";
import { gapsPart, gleanPart } from "../glean";
import { looseEndsPart } from "../looseends";
import { unmetPart } from "../unmet";
import type { PlanOutput } from "../plans";
import type { StageEnd, StageEnv } from "../engine";
import { frameOf, lastPass, noSchema, requestsOfPass, stageAgent, stageOfRole, titleOf } from "./agent";

/** The `where` of the provider chosen for the first stage whose role is research; null when it cannot be resolved. */
export function researchWhere(env: Pick<StageEnv, "session" | "deps">): { where: Where } | null {
  const stage = env.deps.pipeline.stages.find((s) => s.role === "research");
  const choice = stage === undefined ? null : env.session.state.run.stages.find((s) => s.id === stage.id)?.model ?? null;
  const provider = choice === null ? null : env.deps.providers.get(choice.provider);
  return provider === null || provider === undefined ? null : { where: provider.where };
}

/**
 * What the planner's answer may name: the registry's observable types, the playbooks it may plan (loaded, no costly lookup and, when `limits`
 * is given, no unconfirmed source those limits rule out) and the pivots.
 */
export interface PlanChoices { types: string[]; playbooks: string[]; pivots: string[]; personas?: string[]; skills?: string[];
  /** The lane set the loop names: the answer may then say which sub-goal is which set lane and which set lanes it leaves out. */
  laneset?: LaneSet }
/** `needs`: the persona and skill ids the loop's flow allows the planner to name (CTI flow, task 2); given, the choices carry them (empty: none to name), left out, a plan's `needs` is refused. */
export function planChoices(registry: Registry, limits: { allow_unconfirmed: boolean } = { allow_unconfirmed: true }, needs?: NeedsAllow, laneset?: LaneSet): PlanChoices {
  return {
    types: registry.types().map((t) => t.id),
    playbooks: registry.playbooks().filter((p) => registry.whyNotPlannable(p, limits) === null).map((p) => p.id),
    pivots: registry.pivots().map((p) => p.id),
    ...(needs === undefined ? {} : { personas: [...(needs.personas ?? [])], skills: [...(needs.skills ?? [])] }),
    ...(laneset === undefined ? {} : { laneset }),
  };
}

/**
 * The plan-output schema narrowed to what exists: a sub-goal's want and each have's type are one of the types, a route's items one of the
 * pivots, and the playbook one of the playbooks it may plan; with none, the sub-goal has no playbook property. A schema without these
 * properties is unchanged where they are missing; the given schema is never changed.
 */
export function planSchema(schema: Schema, c: PlanChoices): Schema {
  const goals = schema.properties?.subgoals;
  const item = goals?.items;
  if (goals === undefined || item?.properties === undefined) return schema;
  const props: Record<string, Schema> = { ...item.properties };
  const { want, have, route, playbook } = props;
  if (want !== undefined) props.want = { ...want, enum: [...c.types] };
  const haveType = have?.items?.properties?.type;
  if (have !== undefined && haveType !== undefined) {
    props.have = { ...have, items: { ...have.items!, properties: { ...have.items!.properties, type: { ...haveType, enum: [...c.types] } } } };
  }
  if (route?.items !== undefined) props.route = { ...route, items: { ...route.items, enum: [...c.pivots] } };
  if (playbook !== undefined) {
    if (c.playbooks.length === 0) delete props.playbook;
    else props.playbook = { ...playbook, enum: [...c.playbooks] };
  }
  // want is optional: code derives it from the last hop; one that is given must still be that hop's to-type
  const top: Record<string, Schema> = { ...schema.properties };
  // a loop with a flow (the choices carry its allow-lists) lets the answer state hypotheses, say which sub-goal tests which, and name the skills and personas it needs: the parts are added here, in
  // code, so the schema file every loop shares (and every loop's hash) stays as it was. Tests are ids H1..H6 (planExplain holds them to the ones this answer states); needs to the loop's lists.
  if (c.personas !== undefined || c.skills !== undefined) {
    props.tests = { type: "array", items: { type: "string", enum: [...HYP_IDS] }, description: "the ids of the hypotheses this sub-goal tests" };
    top.hypotheses = {
      type: "array", minItems: 1, maxItems: HYP_MAX, description: `what you are testing: at most ${HYP_MAX}, ids H1 to H6 exactly, each a statement of at most ${HYP_TEXT_MAX} characters; leave it out when the question needs none`,
      items: {
        type: "object", additionalProperties: false, required: ["id", "statement", "assumptions", "would_confirm", "would_refute"],
        properties: {
          id: { type: "string", enum: [...HYP_IDS] }, statement: { type: "string", minLength: 1, maxLength: HYP_TEXT_MAX },
          assumptions: { type: "array", maxItems: HYP_ASSUMPTIONS_MAX, items: { type: "string", maxLength: HYP_TEXT_MAX } },
          would_confirm: { type: "string", maxLength: HYP_TEXT_MAX }, would_refute: { type: "string", maxLength: HYP_TEXT_MAX },
        },
      },
    };
    const named = [["skills", c.skills ?? []], ["personas", c.personas ?? []]] as const;
    // none to name: the property is left out, as an empty playbook list leaves out playbook
    if (named.some(([, ids]) => ids.length > 0)) {
      top.needs = {
        type: "object", additionalProperties: false, description: "the skills and personas this investigation needs, from the lists the loop allows",
        properties: Object.fromEntries(named.filter(([, ids]) => ids.length > 0).map(([key, ids]) => [key, { type: "array", items: { type: "string", enum: [...ids] } } as Schema])),
      };
    }
  }
  // a loop with a lane set (the choices carry it) lets the answer say which sub-goal is which set lane and which set lanes it leaves out: added here, in code, as above
  if (c.laneset !== undefined) {
    const parts = planSetSchema(c.laneset);
    Object.assign(props, parts.subgoal);
    Object.assign(top, parts.top);
  }
  const required = item.required?.filter((r) => r !== "want" && Object.hasOwn(props, r));
  const narrowed: Schema = { ...item, properties: props, ...(required === undefined ? {} : { required }) };
  return { ...schema, properties: { ...top, subgoals: { ...goals, items: narrowed } } };
}

/**
 * What the planner is told of the routes: every pivot of the registry as `id: from -> to`, sorted by id, and what `want` is. Types only, no values.
 */
export function routeCatalogue(registry: Registry): string {
  const lines = registry.pivots().map((p) => `${p.id}: ${p.from} -> ${p.to}`).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return [
    "A sub-goal's want is the last hop's to-type (it may be left out), and a pivot's name is not its type.",
    ...lines,
  ].join("\n");
}

/** The re-ask's sentences for a planner's answer that names what does not exist: each wrong value, with the values allowed there. */
export function planExplain(c: PlanChoices): (answer: Json) => string[] {
  const allow: NeedsAllow | undefined = c.personas === undefined && c.skills === undefined ? undefined : { personas: c.personas ?? [], skills: c.skills ?? [] };
  const oneOf = (at: string, allowed: string[]): string => (allowed.length === 0 ? `${at} must be left out: there is none to name` : `${at} must be one of: ${allowed.join(", ")}`);
  return (answer) => {
    if (!isPlainObject(answer) || !Array.isArray(answer.subgoals)) return [];
    const out: string[] = [];
    answer.subgoals.forEach((g, i) => {
      if (!isPlainObject(g)) return;
      const at = `subgoals[${i}]`;
      if (typeof g.want === "string" && !c.types.includes(g.want)) out.push(oneOf(`${at}.want`, c.types));
      if (Array.isArray(g.have)) {
        g.have.forEach((h, n) => {
          if (isPlainObject(h) && typeof h.type === "string" && !c.types.includes(h.type)) out.push(oneOf(`${at}.have[${n}].type`, c.types));
        });
      }
      if (Array.isArray(g.route)) {
        g.route.forEach((p, n) => { if (typeof p === "string" && !c.pivots.includes(p)) out.push(oneOf(`${at}.route[${n}]`, c.pivots)); });
      }
      if (g.playbook !== undefined && !(typeof g.playbook === "string" && c.playbooks.includes(g.playbook))) out.push(oneOf(`${at}.playbook`, c.playbooks));
    });
    // the hypotheses, tests and needs: the one shared rule (src/core/hypotheses.ts), said as buildPlan and verify say it
    const flow = planHypothesesProblem(answer as { subgoals: unknown[] }, allow);
    if (flow !== null) out.push(flow);
    const set = planSetProblem(answer as { subgoals: unknown[] }, c.laneset ?? null);
    if (set !== null) out.push(set);
    return out;
  };
}

/** Plan: the planner names a route per sub-goal; code checks each against the route finder and builds the plan, which is only a proposal. */
export async function planRunner(env: StageEnv): Promise<StageEnd> {
  const { session, deps, stage } = env;
  const stalled = noSchema(env);
  if (stalled !== null) return stalled;
  const state = session.state;
  const entries = session.entries();
  const frameStage = stageOfRole(env, "frame");
  const frameOut = frameStage === null ? null : lastPass(session, frameStage);
  const extras: PackPart[] = [];
  try {
    // Frame's output is text a model wrote: as strict as the requests of that pass
    if (frameOut !== null) {
      extras.push(packPart({
        kind: "frame", id: "frame-output", title: "Frame's output", text: JSON.stringify(frameOut.output, null, 2), fixed: false,
        entries, written_by: requestsOfPass(entries, frameOut.entry), floor: null,
      }));
    }
  } catch (err) {
    if (err instanceof ContextError) return { kind: "stalled", reason: `${titleOf(env)}: ${err.message}` };
    throw err;
  }
  if (state.plan.status === "replanning") {
    const asked = [...entries].reverse().find((e) => e.type === "plan.replan_requested");
    if (asked !== undefined && asked.type === "plan.replan_requested") {
      extras.push(packPart({ kind: "note", id: "replan-note", title: "The person's re-plan note", text: asked.payload.note, fixed: false, entries, written_by: [asked], floor: null }));
    }
  }
  const actorId = deps.profile.stages[stage.id]?.agent ?? "planner";
  const frame = frameOf(env);
  // on a pass after a plan was accepted: what the values extracted since open up, listed by code (the sub-goal titles it quotes are as strict
  // as the plan that named them), and what a playbook the plan ran only in part would also have fetched
  let glean: PackPart | null = null;
  try {
    const proposed = [...entries].reverse().find((e) => e.type === "plan.proposed");
    glean = gleanPart(state, entries, { registry: deps.registry, seeker: deps.seeker }, frame.limits, proposed === undefined ? [] : [proposed]);
    if (glean !== null) extras.push(glean);
    const gaps = gapsPart(state, entries, deps.registry);
    if (gaps !== null) extras.push(gaps);
  } catch (err) {
    if (err instanceof ContextError) return { kind: "stalled", reason: `${titleOf(env)}: ${err.message}` };
    throw err;
  }
  // after a research pass sent the work back because a sub-goal is blocked: which, and the issues its analyst logged
  const unmet = unmetPart(session, stageOfRole(env, "research"));
  if (unmet !== null) extras.push(unmet);
  // after a loose-ends pass sent the work back: the dead ends it chose to follow, listed by code
  let loose: PackPart | null = null;
  try {
    loose = looseEndsPart(session, stageOfRole(env, "loose-ends"));
  } catch (err) {
    if (err instanceof ContextError) return { kind: "stalled", reason: `${titleOf(env)}: ${err.message}` };
    throw err;
  }
  if (loose !== null) extras.push(loose);
  extras.push(packPart({ kind: "routes", id: "route-catalogue", title: "The pivots a route may use", text: routeCatalogue(deps.registry), fixed: false, entries, written_by: [], floor: null }));
  const research = researchWhere(env);
  const m = state.meta;
  let task = [
    "Plan this investigation.",
    m === null ? "" : `The question asked: ${m.asked}`,
    `Reply with the goal and, for each sub-goal, its starting values, the type wanted and a route of pivot ids that the route finder offers (use find_routes).`,
    `Where a playbook fits a sub-goal (use list_playbooks), give its id as "playbook" and an empty route; code runs it with no further model call.`,
    loose === null ? "" : `The part titled "Loose ends to follow" lists dead ends of this case that a loose-ends pass chose: plan a route for each that bears on the question, or leave it.`,
    glean === null ? "" : `The part titled "What the new values open up" lists values the workbench extracted that are new since the plan was last accepted or not yet looked up (at most 20, the most useful first), with the pivots from each type and the open sub-goals each bears on. Choose which, if any, to follow: a sub-goal may start from one of them.`,
  ].filter((x) => x !== "").join("\n");

  // the loop's lane set (src/core/laneset.ts): given to the planner as a part and in the task, and held to by buildPlan
  const set = deps.pipeline.laneset;
  if (set !== undefined) {
    extras.push(packPart({ kind: "laneset", id: `laneset-${set.id}`, title: `The ${set.title} lane set`, text: setBrief(set), fixed: false, entries, written_by: [], floor: null }));
    task += `\nThe part titled "The ${set.title} lane set" lists this case style's starting lanes: follow its rule for from_set and left_out.`;
  }
  let errors: string[] = [];
  // the loop's flow names the persona and skill ids a plan's `needs` may carry; a loop with none has no hypotheses, tests or needs
  const flow = deps.pipeline.flow;
  const allow: NeedsAllow | undefined = flow === undefined ? undefined : { personas: flow.personas ?? [], skills: flow.skills ?? [] };
  for (let attempt = 0; attempt < 2; attempt++) {
    // the answer names only what exists, read now: the registry may have been reloaded since the run began
    const choices = planChoices(deps.registry, frame.limits, allow, set);
    const end = await stageAgent(env, { actor_id: actorId, task, extras, narrow: (s) => planSchema(s, choices), explain: planExplain(choices) });
    if (end.kind !== "output") return end;
    const out = end.output as unknown as PlanOutput;
    let built = buildPlan("", out, deps, frame, research, allow, set);
    if (!("errors" in built) && ruleApplies(env)) {
      const loop = session.state.loop.bound?.loop ?? session.state.loop.id ?? "";
      const problem = loopPlanProblem(planFirstOf(deps.loops?.current(loop)?.manifest ?? { id: loop }), built, deps.registry);
      if (problem !== null) built = { errors: [problem] };
    }
    // planned research: a plan is no wider than the loop's cap, and the planner is told so and asked again
    const wide = "errors" in built ? null : subgoalCapProblem(built, deps.pipeline.flow);
    if (wide !== null) built = { errors: [wide] };
    if (!("errors" in built)) {
      session.commit((s, ids) => {
        // a person stopped the run while the planner was answering: nothing is proposed
        if (s.run.id !== state.run.id || s.run.status === "finished") return [];
        const plan = buildPlan(ids.next("plan"), out, deps, frame, research, allow, set);
        if ("errors" in plan) throw new Error(`the plan could not be built: ${plan.errors.join("; ")}`);
        const actor = lastAgentActor(session, actorId);
        return [{ type: "plan.proposed", actor, run: s.run.id, stage: stage.id, payload: { plan } }];
      });
      if (session.state.run.id !== state.run.id || session.state.run.status === "finished") return { kind: "stopped" };
      return { kind: "finished", outcome: "pass", draft_hash: null, output: end.output as Json, reason: null };
    }
    errors = built.errors;
    // the reasons quote the planner's own output: text a model wrote, as strict as the request that produced it
    const fresh = session.entries();
    const asked = [...fresh].reverse().find((e) => e.type === "model.request" && e.stage === stage.id);
    const reasons = packPart({
      kind: "note", id: "plan-refusal", title: "Why the plan was refused", text: errors.map((e) => `- ${e}`).join("\n"), fixed: false,
      entries: fresh, written_by: asked === undefined ? [] : [asked], floor: null,
    });
    const at = extras.findIndex((x) => x.id === "plan-refusal");
    if (at >= 0) extras[at] = reasons; else extras.push(reasons);
    task = 'Your plan was refused by the route finder. The reasons are in the part titled "Why the plan was refused". Reply again with the whole plan, using only routes it offers.';
  }
  return { kind: "stalled", reason: `Plan: the planner's routes were refused twice: ${errors.join("; ")}` };
}

/**
 * True when a loop's own plan rule (loopPlanProblem) applies: a model plans. A scripted plan is fixed by its script, and a probe child's plan is
 * accepted by code; neither is held to it.
 */
function ruleApplies(env: StageEnv): boolean {
  const { session, deps, stage } = env;
  if (session.state.improve.probe_of !== null) return false;
  const choice = session.state.run.stages.find((s) => s.id === stage.id)?.model ?? null;
  const provider = choice === null ? null : deps.providers.get(choice.provider);
  return provider !== null && provider !== undefined && provider.kind !== "scripted";
}

/** The agent actor the planner's last request was made as. */
function lastAgentActor(session: StageEnv["session"], actorId: string): Extract<Actor, { kind: "agent" }> {
  const e = [...session.entries()].reverse().find((x) => x.type === "model.request" && x.actor.kind === "agent" && x.actor.id === actorId);
  if (e === undefined || e.actor.kind !== "agent") throw new Error("the planner made no request");
  return e.actor;
}

