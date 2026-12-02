// Effects (slice 25): the format and limits of the effect table (PATH v0.13.0's, kept here and held equal by tests/core/effects-equal.test.ts), the types of its beats,
// and the PURE rule that says which beats an executed action stops and which rows the world lake then hides or shows. Nothing here reads a clock, a file or a lake:
// the same actions give the same state, byte for byte (the state's hash is the proof). The table itself is truth-side and is read only by src/modules/effects-world.ts
// (the world lake) and the Judge (src/synth/effects-answer.ts); this module is handed one.
import { canonical } from "./canonical";
import type { Json } from "./canonical";
import { sha256Hex } from "./hash";

export const EFFECT_FORMAT = 1;
export const EFFECT_ACTIONS = ["isolate_host", "disable_account"] as const;
export const EFFECT_ROLES = ["harm", "collateral", "response"] as const;
export type EffectAction = (typeof EFFECT_ACTIONS)[number];
export const EFFECTS_LIMITS = { beats_per_storyline: 8, rows_per_beat: 2000, stops_per_beat: 4, file_bytes: 256 * 1024, storylines: 32 } as const;
/** An effects setup's lake is copied into a world lake, so the disk doubles: a build projected over this is refused. */
export const EFFECTS_MAX_LAKE_BYTES = 1_200_000_000;
/** The workbench's own caps on acting (slice 25, global constraint 6). */
export const ACTION_LIMITS = { per_case: 8, per_setup: 64, target_chars: 64, reason_chars: 200, signs_per_action: 4, world_rows_per_action: 5000 } as const;

export interface EffectStop { action: EffectAction; target: { type: "host" | "account"; value: string }; until: string }
export interface EffectRow { table: string; rowid: number; ts: string }
export interface EffectBeat { id: string; storyline: string; role: (typeof EFFECT_ROLES)[number]; stops: EffectStop[]; revealed_by: string | null; rows: EffectRow[] }
export interface EffectTable { format: 1; lake_digest: string; beats: EffectBeat[] }

/** The type of target each kind of action takes. */
export const TARGET_TYPE: Readonly<Record<EffectAction, "host" | "account">> = { isolate_host: "host", disable_account: "account" };
export const isEffectAction = (x: unknown): x is EffectAction => typeof x === "string" && (EFFECT_ACTIONS as readonly string[]).includes(x);

/** An executed action as the fold takes it, in store order. `target` is the exact name; its type is the kind's. */
export interface ActionRef { id: string; kind: EffectAction; target: string; at: string; seq: number }
export interface BeatState { id: string; stoppedFrom: string | null; by: string | null }
export interface EffectState { beats: BeatState[] }
export interface RowRef { table: string; rowid: number }
export interface RowEffects { delete: RowRef[]; restore: RowRef[]; hidden: RowRef[] }

const ms = (iso: string): number => Date.parse(iso);

/**
 * Takes / does not take. A beat with stops is STOPPED from T by the first action (store order) whose kind equals a stop's action, whose target equals that stop's target
 * EXACTLY (the kind's type, the same characters: no case change, no padding), and whose instant is at or before the stop's `until`. A response beat is stopped when the
 * harm beat it names is, by the same action. Otherwise the beat still happens. Pure: the actions are the whole input.
 */
export function effectState(table: Readonly<EffectTable>, actions: readonly ActionRef[]): EffectState {
  const stopped = new Map<string, ActionRef>();
  for (const b of table.beats) {
    if (b.role === "response") continue;
    for (const a of actions) {
      const hit = b.stops.some((s) => s.action === a.kind && s.target.type === TARGET_TYPE[a.kind] && s.target.value === a.target && ms(a.at) <= ms(s.until));
      if (hit) { stopped.set(b.id, a); break; }
    }
  }
  return {
    beats: table.beats.map((b) => {
      const a = stopped.get(b.role === "response" ? (b.revealed_by ?? "") : b.id);
      return { id: b.id, stoppedFrom: a === undefined ? null : a.at, by: a === undefined ? null : a.id };
    }),
  };
}

const byRow = (x: RowRef, y: RowRef): number => (x.table < y.table ? -1 : x.table > y.table ? 1 : x.rowid - y.rowid);

/**
 * The rows the world lake changes, from a state: a stopped harm or collateral beat loses its rows strictly after the action's instant (`delete`); a response beat's rows
 * strictly after it appear (`restore`); every response row starts absent (`hidden`, the world's starting point, which `restore` is taken from). Sorted, so the same state is the
 * same list.
 */
export function rowEffects(table: Readonly<EffectTable>, state: Readonly<EffectState>): RowEffects {
  const del: RowRef[] = [], restore: RowRef[] = [], hidden: RowRef[] = [];
  for (const b of table.beats) {
    const s = state.beats.find((x) => x.id === b.id);
    for (const r of b.rows) {
      if (b.role === "response") {
        hidden.push({ table: r.table, rowid: r.rowid });
        if (s?.stoppedFrom != null && ms(r.ts) > ms(s.stoppedFrom)) restore.push({ table: r.table, rowid: r.rowid });
      } else if (s?.stoppedFrom != null && ms(r.ts) > ms(s.stoppedFrom)) del.push({ table: r.table, rowid: r.rowid });
    }
  }
  return { delete: del.sort(byRow), restore: restore.sort(byRow), hidden: hidden.sort(byRow) };
}

/** The rows one action changes alone (its own stops): at most ACTION_LIMITS.world_rows_per_action, which the world refuses beyond. */
export function rowsOfAction(table: Readonly<EffectTable>, before: readonly ActionRef[], action: ActionRef): number {
  const a = rowEffects(table, effectState(table, before));
  const b = rowEffects(table, effectState(table, [...before, action]));
  return b.delete.length - a.delete.length + (b.restore.length - a.restore.length);
}

/** The hash of a state: replay equals live when two folds of the same actions give the same one. */
export const stateHash = (s: EffectState): string => sha256Hex(canonical(s as unknown as Json));
