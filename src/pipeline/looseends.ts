// Loose ends (CTI flow, task 3), the CASE side: the pure function and every check live in src/core/looseends.ts (shared with verify); this file builds a pass's input from the case and the registry the run read, and
// the planner's part. Pure but for the registry reads: no model call, clock read or random draw, no truth reader, no connector.
export * from "../core/looseends";
import { GRADES } from "pivot/plan/explorer-types";
import { gradeOf } from "pivot/plan/grade";
import { catalogueOf } from "pivot/catalogue/views";
import { bearsOf, looseEnds, looseFacts, LOOSE_PREFIX, tokensLeft } from "../core/looseends";
import type { Candidate, LooseGoal, LooseInput, LooseStep, LooseValue } from "../core/looseends";
import type { CaseSession } from "../core/session";
import { subgoalAnswered } from "../core/state";
import type { CaseState } from "../core/state";
import { strictest } from "../core/types";
import type { Marking } from "../core/types";
import { packPart } from "../agents/context";
import type { PackPart } from "../agents/context";
import type { Registry } from "../modules/registry";
import type { Seeker, SeekLimits } from "../modules/seeker";

const WEAKEST = GRADES.length - 1;
const lt = (a: string, b: string): number => (a < b ? -1 : b < a ? 1 : 0);

/** The grade (0 strongest) of the weakest pivot of a route; a route of no pivot, or of an id the registry does not know as a pivot (a playbook), is as weak as a grade goes in the second case and 0 in the first. */
function gradeOfRoute(registry: Registry, route: readonly string[]): number {
  let worst = 0;
  for (const id of route) {
    const p = registry.pivot(id);
    worst = Math.max(worst, p === null ? WEAKEST : GRADES.indexOf(gradeOf(registry, p).evidence));
  }
  return worst;
}

/**
 * What one pass reads, built from the fold and the registry: the facts (`looseFacts`, which verify recomputes from the ledger) and, for each, what the registry says of its route. A value's route is the cheapest route the seeker offers
 * from its type to the want of an open sub-goal (and the value bears on the hypotheses those sub-goals test), else the cheapest pivot that starts from its type; with none, no route (it is not a candidate).
 */
export function looseInputOf(state: Readonly<CaseState>, deps: { registry: Registry; seeker: Seeker }, limits: SeekLimits, maxWeight: number | null): LooseInput {
  const facts = looseFacts(state);
  const plan = state.plan.current;
  const open = plan === null ? [] : plan.subgoals.filter((g) => !subgoalAnswered(state as CaseState, g)).flatMap((g) => {
    const last = plan.steps.find((s) => s.id === g.steps[g.steps.length - 1]);
    return last === undefined ? [] : [{ id: g.id, want: last.to }];
  });
  const pivots = catalogueOf(deps.registry).pivots;
  const values = facts.values.map((f): LooseValue => {
    const reaching = open.flatMap((g) => { const r = deps.seeker.routes([f.type], g.want, limits)[0]; return r === undefined ? [] : [{ goal: g.id, route: r.hops.map((h) => h.pivot), weight: r.weight }]; });
    let route: string[] = [];
    let weight = 0;
    if (reaching.length > 0) {
      const best = reaching.reduce((a, b) => (b.weight < a.weight ? b : a));
      route = best.route;
      weight = best.weight;
    } else {
      const lead = pivots.filter((p) => p.from === f.type).map((p) => ({ id: p.id, weight: p.free ? 0 : p.weight })).sort((a, b) => a.weight - b.weight || lt(a.id, b.id))[0];
      if (lead !== undefined) { route = [lead.id]; weight = lead.weight; }
    }
    return { ...f, route, weight, grade: gradeOfRoute(deps.registry, route), bears: bearsOf(state, reaching.map((r) => r.goal)) };
  });
  const steps = facts.steps.map((s): LooseStep => ({ ...s, grade: gradeOfRoute(deps.registry, s.route) }));
  const goals = facts.goals.map((g): LooseGoal => ({ ...g, grade: gradeOfRoute(deps.registry, g.route) }));
  return { format: 1, values, steps, goals, remaining: { weight: maxWeight, tokens: tokensLeft(state) } };
}

/** The type and value a value candidate's ref holds ("value:<type>:<value>"). */
const valueOf = (ref: string): { type: string; value: string } => {
  const rest = ref.slice("value:".length);
  const at = rest.indexOf(":");
  return { type: rest.slice(0, at), value: rest.slice(at + 1) };
};

/** One candidate as a line of text, from code-made facts only (ids, types, values, pivot ids, weights): nothing a model wrote. */
export function candidateLine(c: Candidate): string {
  const where = `route ${c.route.length === 0 ? "none known" : c.route.join(", ")}, weight ${c.weight}${c.bears.length === 0 ? "" : `, bears on ${c.bears.join(", ")}`}`;
  switch (c.kind) {
    case "unvisited-value": { const v = valueOf(c.ref); return `- ${c.ref}: the ${v.type} ${v.value} (card ${c.card}) was never looked up; ${where}`; }
    case "empty-not-proof": return `- ${c.ref}: step ${c.ref.slice("empty:".length)} of sub-goal ${c.subgoal} came back empty, and an empty result from its source proves nothing; ${where}`;
    case "partial": return `- ${c.ref}: step ${c.ref.slice("partial:".length)} of sub-goal ${c.subgoal} came back partial; ${where}`;
    case "blocked": return `- ${c.ref}: blocked step ${c.ref.slice("blocked:".length)} of sub-goal ${c.subgoal}; ${where}`;
    case "goal-unreached": return `- ${c.ref}: sub-goal ${c.subgoal} has no step that was reached; ${where}`;
  }
}

/** The most restrictive marking of the cards the value candidates came from; null when there is none. */
export function floorOf(state: Readonly<CaseState>, candidates: readonly Candidate[]): Marking | null {
  const marks = candidates.flatMap((c) => (c.card !== undefined && Object.hasOwn(state.cards, c.card) ? [state.cards[c.card]!.marking] : []));
  return marks.length === 0 ? null : strictest(...marks);
}

/**
 * The planner's part "Loose ends to follow": the candidates the latest loose-ends pass of the stage chose, from that pass's recorded inputs (recomputed by looseEnds); null when the stage's latest finish was not a send-back with
 * LOOSE_PREFIX. Every word is code's (ids, values the sources gave, pivot ids), so the part is as strict as the cards the values came from.
 */
export function looseEndsPart(session: CaseSession, stage: string | null): PackPart | null {
  if (stage === null) return null;
  const entries = session.entries();
  const last = [...entries].reverse().find((e) => e.type === "stage.finished" && e.payload.stage === stage && e.payload.outcome !== "declined");
  if (last === undefined || last.type !== "stage.finished" || last.payload.outcome !== "fail" || typeof last.payload.reason !== "string" || !last.payload.reason.startsWith(LOOSE_PREFIX)) return null;
  const a = [...entries].reverse().find((e) => e.type === "looseends.assessed" && e.stage === stage && e.seq < last.seq);
  if (a === undefined || a.type !== "looseends.assessed" || a.payload.inputs === undefined) return null;
  const made = looseEnds(a.payload.inputs as unknown as LooseInput).candidates;
  const chosen = a.payload.pursued.flatMap((ref) => made.filter((c) => c.ref === ref));
  if (chosen.length === 0) return null;
  const text = [
    "Dead ends of this case that the last loose-ends pass chose to follow (listed by code from the case's own records: a value no query was bound to, an empty, partial or blocked step, a sub-goal no step reached).",
    ...chosen.map(candidateLine),
    "Plan a route for each that bears on the question, starting a sub-goal from the value where there is one, or leave it.",
  ].join("\n");
  return packPart({ kind: "loose-ends", id: "loose-ends", title: "Loose ends to follow", text, fixed: false, entries, written_by: [], floor: floorOf(session.state, chosen) });
}
