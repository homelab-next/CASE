// Loose ends (CTI flow, task 3). ONE shared module: the loose-ends stage, its planner part and verify all judge by these functions, so a rule that holds live holds in the ledger. `looseEnds()` is pure:
// facts in (what the case holds, as `LooseInput`), candidates out; no model call, clock read or random draw. A candidate is a dead end of the case worth another look: a value an extract rule gave that no query
// was bound to, an empty result that proves nothing, a partial one, a blocked step, a goal no step has reached. Every typed value (a ref, a reason, a skip) is compared EXACTLY with `===`: no case folding,
// no trimming, no coercion; each refusal is a sentence. The facts an input holds are derived from the ledger's own fold (`looseFacts`), so verify recomputes them; the route, weight and grade of a VALUE come
// from the registry the run read, which no ledger alone proves (verify says so).
import { isPlainObject } from "./canonical";
import { FLOW_EDGE_CONSTANT } from "./flow";
import { HYP_IDS } from "./hypotheses";
import { runUsage, subgoalAnswered } from "./state";
import { isStrList } from "./state/guards";
import type { CaseState } from "./state";

/** The start of a loose-ends stage's reason when it sends the work back to Plan; the loose_ends_passes cap counts these. */
export const LOOSE_PREFIX = "Loose ends worth following";
export const LOOSE_KINDS = ["unvisited-value", "empty-not-proof", "partial", "blocked", "goal-unreached"] as const;
export type LooseKind = (typeof LOOSE_KINDS)[number];
export const DROP_REASONS = ["over-budget", "over-limit"] as const;
export type DropReason = (typeof DROP_REASONS)[number];
/** At most this many candidates a pass lists; the rest are dropped as over-limit. */
export const LOOSE_MAX = 20;
/** At most this many values, steps and goals each an input holds (the facts a pass reads are cut at it, in order). */
export const LOOSE_POOL_MAX = 200;
/** What one pursued candidate is priced at, in tokens: with fewer tokens left than this, every candidate is over-budget. */
export const LOOSE_TOKEN_COST = 4000;
export const LOOSE_PER_PASS_DEFAULT = 3;
/** The refused picks a pass records: at most this many, each at most this many characters (a model wrote them; they are clipped). */
export const LOOSE_REFUSED_MAX = 20;
export const LOOSE_REFUSED_CHARS = 120;
export const SKIPS = ["budget", "passes"] as const;
export type Skip = (typeof SKIPS)[number];

const STEP_STATUSES = ["pending", "running", "answered", "empty", "partial", "blocked", "failed"] as const;
const EMPTY_MEANS_VALUES = ["proven-negative", "not-seen"] as const;
const VALUE_KEYS = ["type", "value", "card", "visited", "discarded", "starting", "route", "weight", "grade", "bears", "reaches"] as const;
const CAT_KEYS = ["id", "hash", "from", "to", "weight", "grade"] as const;
/** At most this many pivots the recorded catalogue slice holds. */
export const LOOSE_CATALOGUE_MAX = 400;
const STEP_KEYS = ["id", "subgoal", "status", "empty_means", "route", "weight", "grade", "bears"] as const;
const GOAL_KEYS = ["id", "answered", "reached", "route", "weight", "grade", "bears"] as const;
const INPUT_KEYS = ["format", "values", "steps", "goals", "catalogue", "remaining"] as const;
const ASSESSED_KEYS = ["candidates", "pursued", "dropped", "inputs", "skipped", "refused"] as const;
const GRADE_MAX = 3;

export interface LooseValue { type: string; value: string; card: string; visited: boolean; discarded: boolean; starting: boolean; route: string[]; weight: number; grade: number; bears: string[];
  /** The open sub-goals the route reaches (ids): what `bears` is derived from. */ reaches: string[] }
export interface LooseStep { id: string; subgoal: string; status: string; empty_means: string; route: string[]; weight: number; grade: number; bears: string[] }
export interface LooseGoal { id: string; answered: boolean; reached: boolean; route: string[]; weight: number; grade: number; bears: string[] }
/** `remaining.weight`: the frame's limit on a route's weight (null: none); `remaining.tokens`: the tokens the run's budget has left (null: no budget). */
/** A pivot of the registry as a pass read it: its manifest hash, the types it takes and gives, its weight (0 when free) and evidence grade (0 strongest). Recorded in the input so a route can be re-derived from it. */
export interface CatPivot { id: string; hash: string; from: string; to: string; weight: number; grade: number }
export interface LooseInput { format: 1; values: LooseValue[]; steps: LooseStep[]; goals: LooseGoal[]; catalogue: CatPivot[]; remaining: { weight: number | null; tokens: number | null } }
export interface Candidate { ref: string; kind: LooseKind; route: string[]; weight: number; grade: number; bears: string[]; card?: string; subgoal?: string }
export interface Dropped { ref: string; reason: DropReason }

const shown = (v: unknown): string => { try { return JSON.stringify(v) ?? String(v); } catch { return String(v); } };
const lt = (a: string, b: string): boolean => a < b;
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

// ---------- the function ----------

/**
 * The dead ends of a case, priced and ranked. A value is a candidate unless a query was bound to it, it sits on a discarded card, it is a starting value, or no pivot starts from its type; a step is one
 * when it finished empty (the source's empty is not proof of absence), partial, blocked or failed; a goal when it is unanswered and no step of it has been reached. A candidate above the frame's weight
 * limit, or any with fewer tokens left than LOOSE_TOKEN_COST, is dropped as over-budget. The rest are ranked (most open hypotheses it bears on first, then the stronger evidence, then the cheaper, then
 * by ref) and cut at LOOSE_MAX (the rest dropped as over-limit). The result does not depend on the order the facts come in.
 */
export function looseEnds(input: LooseInput): { candidates: Candidate[]; dropped: Dropped[] } {
  const all: Candidate[] = [];
  for (const v of input.values) {
    if (v.visited || v.discarded || v.starting || v.route.length === 0) continue;
    all.push({ ref: `value:${v.type}:${v.value}`, kind: "unvisited-value", route: [...v.route], weight: v.weight, grade: v.grade, bears: [...v.bears], card: v.card });
  }
  for (const s of input.steps) {
    const kind: LooseKind | null = s.status === "empty" && s.empty_means === "not-seen" ? "empty-not-proof" : s.status === "partial" ? "partial" : s.status === "blocked" || s.status === "failed" ? "blocked" : null;
    if (kind === null) continue;
    const prefix = kind === "empty-not-proof" ? "empty" : kind === "partial" ? "partial" : "blocked";
    all.push({ ref: `${prefix}:${s.id}`, kind, route: [...s.route], weight: s.weight, grade: s.grade, bears: [...s.bears], subgoal: s.subgoal });
  }
  for (const g of input.goals) {
    if (g.answered || g.reached) continue;
    all.push({ ref: `goal:${g.id}`, kind: "goal-unreached", route: [...g.route], weight: g.weight, grade: g.grade, bears: [...g.bears], subgoal: g.id });
  }
  const { weight: limit, tokens } = input.remaining;
  const priced = (c: Candidate): boolean => !((limit !== null && c.weight > limit) || (tokens !== null && tokens < LOOSE_TOKEN_COST));
  const over = all.filter((c) => !priced(c)).map((c) => c.ref).sort((a, b) => (lt(a, b) ? -1 : lt(b, a) ? 1 : 0));
  const ranked = all.filter(priced).sort((a, b) => b.bears.length - a.bears.length || a.grade - b.grade || a.weight - b.weight || (lt(a.ref, b.ref) ? -1 : lt(b.ref, a.ref) ? 1 : 0));
  return {
    candidates: ranked.slice(0, LOOSE_MAX),
    dropped: [...over.map((ref): Dropped => ({ ref, reason: "over-budget" })), ...ranked.slice(LOOSE_MAX).map((c): Dropped => ({ ref: c.ref, reason: "over-limit" }))],
  };
}

/** The refs of the best ranked candidates, up to `perPass` (flow.caps.loose_ends_per_pass). */
export function pursue(candidates: readonly Candidate[], perPass: number): string[] {
  return candidates.slice(0, Math.max(0, perPass)).map((c) => c.ref);
}

/** A model's pick, cut by code at `perPass`, in the order it gave. */
export function cutPick(pick: readonly string[], perPass: number): string[] {
  return pick.slice(0, Math.max(0, perPass));
}

/** What is wrong with a pick (or with the refs a pass recorded as pursued), or null: a list of refs, each exactly one of the candidates' refs, each once. */
export function pickProblem(candidates: readonly string[], pick: unknown): string | null {
  if (!Array.isArray(pick)) return "the pick must be a list of candidate refs";
  if (pick.length > LOOSE_MAX) return `the pick names ${pick.length} refs, and a pass lists at most ${LOOSE_MAX} candidates`;
  const seen = new Set<string>();
  for (const ref of pick as unknown[]) {
    if (typeof ref !== "string") return `the pick holds ${shown(ref)}, which is not a candidate ref`;
    if (seen.has(ref)) return `the pick names ${shown(ref)} twice`;
    seen.add(ref);
    if (!candidates.includes(ref)) return candidates.length === 0 ? `the pick names ${shown(ref)}, and there is no candidate` : `the pick names ${shown(ref)}, which is not a candidate (the candidates are ${candidates.join(", ")})`;
  }
  return null;
}

// ---------- the shape of an input and of the entry that records it ----------

const unknownKey = (what: string, o: Record<string, unknown>, keys: readonly string[]): string | null => {
  const k = Object.keys(o).find((x) => !keys.includes(x));
  return k === undefined ? null : `${what} holds ${shown(k)}, which is no part of it (${keys.join(", ")})`;
};
const missingKey = (what: string, o: Record<string, unknown>, keys: readonly string[]): string | null => {
  const k = keys.find((x) => !Object.hasOwn(o, x));
  return k === undefined ? null : `${what} has no ${k}`;
};
const bearsProblem = (at: string, v: unknown): string | null =>
  Array.isArray(v) && v.every((x) => typeof x === "string" && (HYP_IDS as readonly string[]).includes(x)) && new Set(v).size === v.length ? null : `${at}.bears must be a list of hypothesis ids (${HYP_IDS.join(", ")}) exactly as spelt, each once`;
const commonProblem = (at: string, o: Record<string, unknown>): string | null => {
  if (!isStrList(o.route)) return `${at}.route must be a list of pivot ids`;
  if (!isCount(o.weight)) return `${at}.weight must be a number, 0 or more`;
  if (!(typeof o.grade === "number" && Number.isInteger(o.grade) && o.grade >= 0 && o.grade <= GRADE_MAX)) return `${at}.grade must be a whole number from 0 to ${GRADE_MAX}`;
  return bearsProblem(at, o.bears);
};

/** What is wrong with a loose-ends input, or null: exactly its keys, each of its type; every list at its cap; no value or step or goal twice. */
export function looseInputProblem(x: unknown): string | null {
  if (!isPlainObject(x)) return "a loose-ends input must be a mapping";
  const o = x as Record<string, unknown>;
  const bad = unknownKey("a loose-ends input", o, INPUT_KEYS) ?? missingKey("a loose-ends input", o, INPUT_KEYS);
  if (bad !== null) return bad;
  if (o.format !== 1) return `a loose-ends input's format must be 1, not ${shown(o.format)}`;
  for (const [name, keys] of [["values", VALUE_KEYS], ["steps", STEP_KEYS], ["goals", GOAL_KEYS]] as const) {
    const list = o[name];
    if (!Array.isArray(list)) return `a loose-ends input's ${name} must be a list`;
    if (list.length > LOOSE_POOL_MAX) return `a loose-ends input holds at most ${LOOSE_POOL_MAX} ${name}, not ${list.length}`;
    const seen = new Set<string>();
    for (const [i, item] of (list as unknown[]).entries()) {
      const at = `${name}[${i}]`;
      if (!isPlainObject(item)) return `${at} must be a mapping`;
      const it = item as Record<string, unknown>;
      const b = unknownKey(at, it, keys) ?? missingKey(at, it, keys);
      if (b !== null) return b;
      const c = commonProblem(at, it);
      if (c !== null) return c;
      let id: string;
      if (name === "values") {
        if (typeof it.type !== "string" || !/^[^:\s]+$/.test(it.type)) return `${at}.type must be a type id with no colon or space`;
        if (typeof it.value !== "string" || it.value === "") return `${at}.value must be a text`;
        if (typeof it.card !== "string") return `${at}.card must be a card id`;
        for (const f of ["visited", "discarded", "starting"] as const) if (typeof it[f] !== "boolean") return `${at}.${f} must be true or false`;
        if (!isStrList(it.reaches)) return `${at}.reaches must be a list of sub-goal ids`;
        id = `${it.type}|${it.value}`;
      } else if (name === "steps") {
        if (typeof it.id !== "string" || it.id === "" || typeof it.subgoal !== "string") return `${at}.id and ${at}.subgoal must be ids`;
        if (typeof it.status !== "string" || !(STEP_STATUSES as readonly string[]).includes(it.status)) return `${at}.status must be one of ${STEP_STATUSES.join(", ")}`;
        if (typeof it.empty_means !== "string" || !(EMPTY_MEANS_VALUES as readonly string[]).includes(it.empty_means)) return `${at}.empty_means must be one of ${EMPTY_MEANS_VALUES.join(", ")}`;
        id = it.id;
      } else {
        if (typeof it.id !== "string" || it.id === "") return `${at}.id must be an id`;
        if (typeof it.answered !== "boolean" || typeof it.reached !== "boolean") return `${at}.answered and ${at}.reached must be true or false`;
        id = it.id;
      }
      if (seen.has(id)) return `a loose-ends input holds the ${name.slice(0, -1)} ${shown(id)} twice`;
      seen.add(id);
    }
  }
  if (!Array.isArray(o.catalogue)) return "a loose-ends input's catalogue must be a list";
  if (o.catalogue.length > LOOSE_CATALOGUE_MAX) return `a loose-ends input's catalogue holds at most ${LOOSE_CATALOGUE_MAX} pivots, not ${o.catalogue.length}`;
  const ids = new Set<string>();
  for (const [i, c] of (o.catalogue as unknown[]).entries()) {
    const at = `catalogue[${i}]`;
    if (!isPlainObject(c)) return `${at} must be a mapping`;
    const cc = c as Record<string, unknown>;
    const b = unknownKey(at, cc, CAT_KEYS) ?? missingKey(at, cc, CAT_KEYS);
    if (b !== null) return b;
    if (typeof cc.id !== "string" || cc.id === "" || typeof cc.hash !== "string" || typeof cc.from !== "string" || typeof cc.to !== "string") return `${at}.id, hash, from and to must be texts`;
    if (!isCount(cc.weight) || !(typeof cc.grade === "number" && Number.isInteger(cc.grade) && cc.grade >= 0 && cc.grade <= GRADE_MAX)) return `${at}.weight and ${at}.grade must be numbers in range`;
    if (ids.has(cc.id)) return `a loose-ends input's catalogue holds the pivot ${shown(cc.id)} twice`;
    ids.add(cc.id);
  }
  const r = o.remaining;
  if (!isPlainObject(r)) return "a loose-ends input's remaining must be a mapping";
  const rem = r as Record<string, unknown>;
  const rb = unknownKey("remaining", rem, ["weight", "tokens"]) ?? missingKey("remaining", rem, ["weight", "tokens"]);
  if (rb !== null) return rb;
  if (!(rem.weight === null || isCount(rem.weight)) || !(rem.tokens === null || isCount(rem.tokens))) return "remaining.weight and remaining.tokens must each be a number, 0 or more, or null";
  return null;
}

/** What is wrong with the payload of a looseends.assessed entry, or null: exactly its keys; its refs, reasons and refused picks at their caps; the inputs by looseInputProblem (a skipped pass holds none). */
export function assessedProblem(p: unknown): string | null {
  if (!isPlainObject(p)) return "a looseends.assessed payload must be a mapping";
  const o = p as Record<string, unknown>;
  const bad = unknownKey("a looseends.assessed payload", o, ASSESSED_KEYS) ?? missingKey("a looseends.assessed payload", o, ["candidates", "pursued", "dropped"]);
  if (bad !== null) return bad;
  if (!isStrList(o.candidates)) return "candidates must be a list of refs";
  if (o.candidates.length > LOOSE_MAX) return `candidates lists at most ${LOOSE_MAX} refs, not ${o.candidates.length}`;
  if (!isStrList(o.pursued)) return "pursued must be a list of refs";
  if (!Array.isArray(o.dropped) || o.dropped.length > 3 * LOOSE_POOL_MAX) return "dropped must be a list of { ref, reason }";
  for (const d of o.dropped as unknown[]) {
    if (!isPlainObject(d)) return "each dropped must be { ref, reason }";
    const dd = d as Record<string, unknown>;
    const b = unknownKey("a dropped entry", dd, ["ref", "reason"]) ?? missingKey("a dropped entry", dd, ["ref", "reason"]);
    if (b !== null) return b;
    if (typeof dd.ref !== "string") return "a dropped ref must be a text";
    if (typeof dd.reason !== "string" || !(DROP_REASONS as readonly string[]).includes(dd.reason)) return `a dropped reason must be one of ${DROP_REASONS.join(", ")}, not ${shown(dd.reason)}`;
  }
  if (Object.hasOwn(o, "skipped")) {
    if (typeof o.skipped !== "string" || !(SKIPS as readonly string[]).includes(o.skipped)) return `skipped must be one of ${SKIPS.join(", ")}, not ${shown(o.skipped)}`;
    if (Object.hasOwn(o, "inputs") || o.candidates.length > 0 || o.pursued.length > 0 || o.dropped.length > 0 || Object.hasOwn(o, "refused")) return "a skipped pass holds no inputs, candidates, pursued, dropped or refused";
  } else {
    if (!Object.hasOwn(o, "inputs")) return "a pass that was not skipped records its inputs";
    const why = looseInputProblem(o.inputs);
    if (why !== null) return `inputs: ${why}`;
  }
  if (Object.hasOwn(o, "refused")) {
    if (!Array.isArray(o.refused) || o.refused.length > LOOSE_REFUSED_MAX || !o.refused.every((x) => typeof x === "string" && x.length <= LOOSE_REFUSED_CHARS)) return `refused must be a list of at most ${LOOSE_REFUSED_MAX} texts of at most ${LOOSE_REFUSED_CHARS} characters`;
  }
  return null;
}

// ---------- passes, budgets, the frame ----------

/**
 * Why a pass is skipped, or null. `passes`: the passes this run used up (stage.finished fails with LOOSE_PREFIX) have reached the cap (flow.caps.loose_ends_passes; the engine's edge constant when the loop
 * names none). `budget`: the stage is optional, the loop names a soft fraction and a budget, and the run's tokens used have reached that fraction of it. Passes are judged first.
 */
export function skipReason(c: { cap: number | undefined; optional: boolean; fraction: number | undefined; budget: number | null; used: number; passes: number }): Skip | null {
  if (c.passes >= (c.cap ?? FLOW_EDGE_CONSTANT)) return "passes";
  if (c.optional && c.fraction !== undefined && c.budget !== null && c.used >= c.fraction * c.budget) return "budget";
  return null;
}

/** The passes of this run that sent the work back to Plan: its stage.finished fails whose reason starts with LOOSE_PREFIX. Counted from the ledger's own entries. */
export function passesUsed(entries: readonly { type: string; payload: unknown; run?: unknown }[], stage: string, run: string): number {
  let n = 0;
  for (const e of entries) {
    if (e.type !== "stage.finished" || e.run !== run || !isPlainObject(e.payload)) continue;
    const p = e.payload as Record<string, unknown>;
    if (p.stage === stage && p.outcome === "fail" && typeof p.reason === "string" && p.reason.startsWith(LOOSE_PREFIX)) n++;
  }
  return n;
}

/** The frame's limit on a route's weight from its output, as written (a finite number); null when it has none. */
export function maxWeightOf(frame: unknown): number | null {
  if (!isPlainObject(frame)) return null;
  const limits = (frame as Record<string, unknown>).limits;
  if (!isPlainObject(limits)) return null;
  const w = (limits as Record<string, unknown>).max_weight;
  return typeof w === "number" && Number.isFinite(w) ? w : null;
}

/** The tokens the current run has used (input and output, as the stall for a spent budget counts them). */
export const usedTokens = (state: Readonly<CaseState>): number => { const u = runUsage(state as CaseState).usage; return u.input + u.output; };
/** The tokens the run's budget has left, or null when it has none. */
export const tokensLeft = (state: Readonly<CaseState>): number | null => (state.run.budget_tokens === null ? null : Math.max(0, state.run.budget_tokens - usedTokens(state)));

// ---------- the facts, from the ledger's fold ----------

export interface FactValue { type: string; value: string; card: string; visited: boolean; discarded: boolean; starting: boolean }
export interface FactStep { id: string; subgoal: string; status: string; empty_means: string; route: string[]; weight: number; bears: string[] }
export interface FactGoal { id: string; answered: boolean; reached: boolean; route: string[]; weight: number; bears: string[] }

/** The hypotheses of the plan that the open sub-goals among `goals` test, sorted, each once. */
export function bearsOf(state: Readonly<CaseState>, goals: readonly string[]): string[] {
  const plan = state.plan.current;
  if (plan === null) return [];
  const known = new Set((plan.hypotheses ?? []).map((h) => h.id));
  const out = new Set<string>();
  for (const g of plan.subgoals) {
    if (!goals.includes(g.id) || subgoalAnswered(state, g)) continue;
    for (const t of g.tests ?? []) if (known.has(t)) out.add(t);
  }
  return [...out].sort((a, b) => (lt(a, b) ? -1 : lt(b, a) ? 1 : 0));
}

/**
 * What the fold holds that a pass reads: each (type, value) an extract rule gave on any card, once, in the order of the cards (the first live card that carries it, else the first card), cut at LOOSE_POOL_MAX;
 * the accepted steps of the current plan with their status; its sub-goals. All derived from the fold, so verify recomputes them from the ledger. The route, weight and grade of a value are not here.
 */
export function looseFacts(state: Readonly<CaseState>): { values: FactValue[]; steps: FactStep[]; goals: FactGoal[] } {
  const starting = new Set((state.meta?.starting ?? []).map((o) => `${o.type}|${o.value}`));
  const queried = new Set(Object.values(state.queries).flatMap((q) => (q.value === null ? [] : [q.value])));
  const cards = Object.values(state.cards).sort((a, b) => a.created_seq - b.created_seq || (lt(a.id, b.id) ? -1 : lt(b.id, a.id) ? 1 : 0));
  const values = new Map<string, FactValue>();
  for (const c of cards) {
    for (const x of c.extracted ?? []) {
      const key = `${x.type}|${x.value}`;
      const seen = values.get(key);
      const discarded = c.place === "discarded";
      if (seen === undefined) values.set(key, { type: x.type, value: x.value, card: c.id, visited: queried.has(x.value), discarded, starting: starting.has(key) });
      else if (seen.discarded && !discarded) values.set(key, { ...seen, card: c.id, discarded: false });
    }
  }
  const plan = state.plan.current;
  const accepted = plan === null ? [] : plan.steps.filter((s) => state.plan.accepted_steps.includes(s.id));
  const statusOf = (id: string): string => (Object.hasOwn(state.plan.steps, id) ? state.plan.steps[id]!.status : "pending");
  const steps = accepted.map((s): FactStep => ({ id: s.id, subgoal: s.subgoal, status: statusOf(s.id), empty_means: s.empty_means, route: [s.playbook?.id ?? s.pivot], weight: s.weight, bears: bearsOf(state, [s.subgoal]) }));
  const goals = (plan === null ? [] : plan.subgoals).map((g): FactGoal => {
    const own = accepted.filter((s) => g.steps.includes(s.id));
    const route = [...new Set(own.map((s) => s.playbook?.id ?? s.pivot))];
    return {
      id: g.id, answered: subgoalAnswered(state, g), reached: own.some((s) => statusOf(s.id) !== "pending" && statusOf(s.id) !== "running"),
      route, weight: own.reduce((n, s) => n + s.weight, 0), bears: bearsOf(state, [g.id]),
    };
  });
  return { values: [...values.values()].slice(0, LOOSE_POOL_MAX), steps: steps.slice(0, LOOSE_POOL_MAX), goals: goals.slice(0, LOOSE_POOL_MAX) };
}

/** The fact fields of an input, for comparing with `looseFacts`: what the registry gave (a value's route, weight, grade and bears; every grade) is left out. */
export function factsOfInput(input: LooseInput): { values: FactValue[]; steps: FactStep[]; goals: FactGoal[] } {
  return {
    values: input.values.map((v) => ({ type: v.type, value: v.value, card: v.card, visited: v.visited, discarded: v.discarded, starting: v.starting })),
    steps: input.steps.map((s) => ({ id: s.id, subgoal: s.subgoal, status: s.status, empty_means: s.empty_means, route: [...s.route], weight: s.weight, bears: [...s.bears] })),
    goals: input.goals.map((g) => ({ id: g.id, answered: g.answered, reached: g.reached, route: [...g.route], weight: g.weight, bears: [...g.bears] })),
  };
}

/** Why the pursued refs of a pass are not allowed, or null: each one of the candidates, once, spelt as listed, and no more than the per-pass cap. */
export function pursuedProblem(candidates: readonly string[], pursued: readonly string[], perPass: number): string | null {
  const why = pickProblem(candidates, pursued);
  if (why !== null) return why.replace(/^the pick/, "pursued");
  return pursued.length > perPass ? `pursued lists ${pursued.length} refs, and the loop this run bound allows ${perPass} a pass (flow.caps.loose_ends_per_pass)` : null;
}

// ---------- the registry's part, re-derived from a recorded catalogue slice ----------

/** The open sub-goals of the plan and the type each wants (the `to` of its last accepted step). */
export function openWants(state: Readonly<CaseState>): { id: string; want: string }[] {
  const plan = state.plan.current;
  if (plan === null) return [];
  return plan.subgoals.filter((g) => !subgoalAnswered(state, g)).flatMap((g) => {
    const last = plan.steps.find((s) => s.id === g.steps[g.steps.length - 1]);
    return last === undefined ? [] : [{ id: g.id, want: last.to }];
  });
}

/** The weight of a route over the recorded catalogue: the sum of its pivots' weights (an unknown pivot counts 0; valueProblem refuses it). */
export const weightOfRoute = (route: readonly string[], cat: readonly CatPivot[]): number => route.reduce((n, id) => n + (cat.find((c) => c.id === id)?.weight ?? 0), 0);
/** The grade of a route: its weakest pivot's; a route with no pivot is 0, and an id the catalogue does not hold (a playbook) is as weak as a grade goes. */
export const gradeOfRoute = (route: readonly string[], cat: readonly CatPivot[]): number => route.reduce((n, id) => Math.max(n, cat.find((c) => c.id === id)?.grade ?? GRADE_MAX), 0);

/**
 * Why a value's route, weight, grade and bears are not what the recorded catalogue and the fold make of them, or null: the route is a chain of catalogue pivots from the value's type; it ends at the want of a sub-goal the value
 * reaches (an open one); a value that reaches none has at most one pivot, from its type; weight and grade are the route's; bears are the hypotheses the reached sub-goals test. The cheapest-ness of the route is not judged.
 */
export function valueProblem(v: LooseValue, cat: readonly CatPivot[], state: Readonly<CaseState>): string | null {
  const wants = openWants(state);
  const hops = v.route.map((id) => cat.find((c) => c.id === id));
  const miss = v.route.find((_, i) => hops[i] === undefined);
  if (miss !== undefined) return `its route names ${shown(miss)}, which the recorded catalogue does not hold`;
  const chain = hops as CatPivot[];
  for (const [i, h] of chain.entries()) if (h.from !== (i === 0 ? v.type : chain[i - 1]!.to)) return `its route breaks at ${h.id}: it takes ${h.from}`;
  for (const g of v.reaches) if (!wants.some((w) => w.id === g)) return `it reaches ${shown(g)}, which is no open sub-goal`;
  if (v.reaches.length > 0) {
    if (chain.length === 0 || !v.reaches.some((g) => wants.find((w) => w.id === g)!.want === chain[chain.length - 1]!.to)) return "its route does not end at the type a sub-goal it reaches wants";
  } else if (chain.length > 1) return "it reaches no sub-goal, and its route has more than one pivot";
  const w = weightOfRoute(v.route, cat);
  if (v.weight !== w) return `its weight is ${v.weight}, and its route weighs ${w}`;
  const g = gradeOfRoute(v.route, cat);
  if (v.grade !== g) return `its grade is ${v.grade}, and its route's is ${g}`;
  const b = bearsOf(state, v.reaches);
  if (canonicalList(v.bears) !== canonicalList(b)) return `it bears on ${noneOr(v.bears)}, and the sub-goals it reaches test ${noneOr(b)}`;
  return null;
}
const canonicalList = (xs: readonly string[]): string => JSON.stringify(xs);
const noneOr = (xs: readonly string[]): string => (xs.length === 0 ? "none" : xs.join(", "));

/** Why the recorded catalogue contradicts the plan the ledger holds: a pivot a plan step runs, recorded with another weight or other types than the step's. Null when it does not. */
export function catalogueProblem(cat: readonly CatPivot[], state: Readonly<CaseState>): string | null {
  const plan = state.plan.current;
  if (plan === null) return null;
  for (const c of cat) {
    const st = plan.steps.find((s) => s.pivot === c.id);
    if (st !== undefined && (st.weight !== c.weight || st.from.type !== c.from || st.to !== c.to)) return `the recorded pivot ${c.id} (${c.from} to ${c.to}, weight ${c.weight}) is not the pivot the plan's step ${st.id} ran (${st.from.type} to ${st.to}, weight ${st.weight})`;
  }
  return null;
}

/** Why a step's or goal's grade is not its route's over the recorded catalogue, or null. */
export const gradeProblem = (what: string, route: readonly string[], grade: number, cat: readonly CatPivot[]): string | null => {
  const g = gradeOfRoute(route, cat);
  return grade === g ? null : `${what}'s grade is ${grade}, and its route's is ${g}`;
};
