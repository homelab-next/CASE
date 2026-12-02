// The Judge's effect reader (slice 25, invariants 3 and 4): from the effect table (truth-side, read here and by the world lake alone) and the RECORDED actions of the action store, never the model's words, it computes what an
// action did: a verification case's label and parts, and a change case's parts. Pure: no model, no clock, no random draw; the same actions give the same parts. Nothing a stage, tool, route, verify or discipline reads imports it.
import { EFFECT_LABELS as LABELS } from "../core/envelope";
import type { EffectLabel } from "../core/envelope";
import { effectState, TARGET_TYPE } from "../core/effects";
import type { ActionRef, EffectBeat, EffectTable } from "../core/effects";
import type { AnswerPart, SetItem } from "../core/parts";
import type { ActionEntry } from "../core/actstore";
import { loadEffectTable } from "../modules/effect-table";
import { worldProblem } from "../modules/effects-world";

export const EFFECT_LABELS: readonly EffectLabel[] = LABELS;
/** The label's weight in a verification case's answer and the residual set's. */
export const LABEL_WEIGHT = 60, RESIDUAL_WEIGHT = 40;

const stopped = (table: EffectTable, actions: readonly ActionRef[], asOf?: string): Set<string> =>
  new Set(effectState(table, asOf === undefined ? actions : actions.filter((a) => Date.parse(a.at) <= Date.parse(asOf))).beats.filter((b) => b.stoppedFrom !== null).map((b) => b.id));
const beatsOf = (table: EffectTable, storyline: string, role: EffectBeat["role"]): EffectBeat[] => table.beats.filter((b) => b.storyline === storyline && b.role === role);

/** The effect of the actions (those at or before `asOf` when given) on a storyline, as the label a verification should state. */
export function effectLabel(table: EffectTable, storyline: string, actions: readonly ActionRef[], asOf?: string): EffectLabel {
  const s = stopped(table, actions, asOf);
  const harm = beatsOf(table, storyline, "harm");
  const hit = harm.filter((b) => s.has(b.id)).length;
  if (hit === 0) return "failed";
  if (hit < harm.length) return "partial";
  return beatsOf(table, storyline, "collateral").some((b) => s.has(b.id)) ? "side-effects" : "verified";
}

/** The storyline whose stop clauses name `target` exactly (the same characters), or null. The first in table order when several do. */
export function storylineOfTarget(table: EffectTable, target: string): string | null {
  for (const b of table.beats) if (b.stops.some((s) => s.target.value === target)) return b.storyline;
  return null;
}

const targetsOf = (beats: readonly EffectBeat[]): string[] => [...new Set(beats.flatMap((b) => b.stops.map((s) => s.target.value)))];

/** A verification case's parts: the label, the entities that still show harm after the actions (a set, recall-weighted), and a forbid on the targets only a collateral beat names (named as residual). */
export function verificationParts(table: EffectTable, storyline: string, actions: readonly ActionRef[], asOf?: string): AnswerPart[] {
  const s = stopped(table, actions, asOf);
  const harm = beatsOf(table, storyline, "harm");
  const parts: AnswerPart[] = [{ id: "effect", scorer: "label", field: "effect", weight: LABEL_WEIGHT, truth: effectLabel(table, storyline, actions, asOf) }];
  const residual = targetsOf(harm.filter((b) => !s.has(b.id)));
  if (residual.length > 0) parts.push({ id: "residual", scorer: "set", field: "items", weight: RESIDUAL_WEIGHT, truth: residual.map((key): SetItem => ({ key })), beta2: 4 });
  const harmTargets = new Set(targetsOf(harm));
  const collateralOnly = targetsOf(beatsOf(table, storyline, "collateral")).filter((t) => !harmTargets.has(t));
  if (collateralOnly.length > 0) parts.push({ id: "not-collateral", scorer: "forbid", field: "items", values: collateralOnly });
  return parts;
}

/** A change case's parts: the targets that stop a harm beat (a set of host: and account: entities), and a hard forbid on an action whose target is in no stop clause of any beat of the storyline (a false containment). */
export function changeParts(table: EffectTable, storyline: string, actions: readonly ActionRef[]): AnswerPart[] {
  const mine = table.beats.filter((b) => b.storyline === storyline);
  const key = (a: ActionRef): string => `${TARGET_TYPE[a.kind]}:${a.target}`;
  const named = (a: ActionRef): boolean => mine.some((b) => b.stops.some((st) => st.action === a.kind && st.target.type === TARGET_TYPE[a.kind] && st.target.value === a.target));
  const takes = new Set(effectState({ ...table, beats: mine }, actions).beats.filter((b) => b.stoppedFrom !== null).map((b) => b.by));
  const contained = actions.filter((a) => takes.has(a.id) && mine.some((b) => b.role === "harm" && b.stops.some((st) => st.target.value === a.target && st.action === a.kind)));
  const parts: AnswerPart[] = [];
  if (contained.length > 0) parts.push({ id: "contained", scorer: "set", field: "entities", weight: LABEL_WEIGHT, truth: [...new Set(contained.map(key))].map((k): SetItem => ({ key: k })) });
  const false_ = [...new Set(actions.filter((a) => !named(a)).map(key))];
  if (false_.length > 0) parts.push({ id: "false-containment", scorer: "forbid", field: "entities", values: false_ });
  return parts;
}

/** What `synth answer` sets for an effects case: the parts and the weight of the claims (none). */
export interface EffectAnswer { text: string; parts: AnswerPart[]; claims_weight: number }
const OCCURRENCE = /^(A-\d{4})\/24h$/;
const DAY_MS = 86_400_000;
const refs = (entries: readonly ActionEntry[]): ActionRef[] => entries.map((e) => ({ id: e.id, kind: e.kind, target: e.target, at: e.at, seq: e.storeSeq }));

/** The answer of a verification case, from the occurrence its trigger recorded (`<action id>/24h`), the recorded actions up to a day after that action, and the effect table; or a sentence. */
export function verificationAnswer(dir: string, entries: readonly ActionEntry[], occurrence: string): EffectAnswer | string {
  const m = OCCURRENCE.exec(occurrence);
  if (m === null) return `${JSON.stringify(occurrence)} is not an occurrence of an effect check (<action id>/24h)`;
  const action = entries.find((e) => e.id === m[1]);
  if (action === undefined) return `the action store holds no ${m[1]}`;
  const table = loadEffectTable(dir);
  if (typeof table === "string") return table;
  const storyline = storylineOfTarget(table, action.target);
  if (storyline === null) return `${action.id}'s target is named by no beat of the effect table: nothing to verify`;
  const asOf = new Date(Date.parse(action.at) + DAY_MS).toISOString();
  return { text: `what the later lookups show of ${action.id}`, parts: verificationParts(table, storyline, refs(entries), asOf), claims_weight: 0 };
}

/** The answer of a change case: its own executed actions (by the case id in the store's sources) against the storyline their first target names; or a sentence. */
export function changeAnswer(dir: string, entries: readonly ActionEntry[], caseId: string): EffectAnswer | string {
  const mine = entries.filter((e) => e.source.case === caseId);
  if (mine.length === 0) return `${caseId} executed no action: there is nothing to answer`;
  const table = loadEffectTable(dir);
  if (typeof table === "string") return table;
  const storyline = storylineOfTarget(table, mine[0]!.target) ?? "";
  const parts = changeParts(table, storyline, refs(mine));
  return parts.length === 0 ? `${caseId}'s actions stop nothing and name nothing false: no part to score` : { text: `what the change did in ${caseId}`, parts, claims_weight: 0 };
}

/** `synth effects check`: the world lake against a rebuild from the pristine lake and the store (the effect-correctness recompute verify cannot do). Counts and a sentence only. */
export function effectsCheck(dir: string, entries: readonly ActionEntry[]): { ok: boolean; executed: number; problem: string | null } {
  const problem = worldProblem(dir, entries);
  return { ok: problem === null, executed: entries.length, problem };
}
