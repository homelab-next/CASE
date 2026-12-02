// The legal hold (slice 24, ruling R6; its own commit so it can be dropped): hold.placed and hold.released, each signed by the authorizer and by counsel (two different signers). While a hold stands, the
// operations that remove a case (`store delete`, `unload`, the server's delete route) refuse it, with a sentence naming the hold. It refuses an OPERATION by the hold's state: never a read, never by who is asking,
// never by a label. There is no retention sweep in the workbench; `isHeld` is the hook one would call. Pure and browser-safe.
import { isObj, isStr } from "./state/guards";
import type { CaseState } from "./state/types";

/** At most 4 holds a case (a released hold still counts); a hold on exhibits names at most 16. */
export const HOLD_LIMITS = { holds: 4, ids: 16, text: 200 } as const;
/** Invented reason codes: the matter's own words for why a case or an exhibit is kept. No real law or authority is named. */
export const HOLD_REASONS = ["preservation-notice", "pending-referral", "counsel-direction"] as const;
export const HOLD_SEATS: readonly string[] = ["authorizer", "counsel"];
export const HOLD_SCOPES = ["case", "exhibit"] as const;
export type HoldEntryType = "hold.placed" | "hold.released";
export const isHoldType = (t: unknown): t is HoldEntryType => t === "hold.placed" || t === "hold.released";
const EXHIBIT_ID = /^EX-[0-9]{4}$/;
const KEYS: Record<HoldEntryType, readonly string[]> = { "hold.placed": ["hold", "scope", "ids", "reason_code", "seat"], "hold.released": ["hold", "seat"] };
const SIM = ["simulated", "played_by"];
const isCount = (x: unknown, lo: number, hi: number): x is number => Number.isSafeInteger(x) && (x as number) >= lo && (x as number) <= hi;

/** The sentence that refuses a payload that is not exactly the shape its entry type defines, or null. */
export function holdPayloadProblem(type: HoldEntryType, p: unknown): string | null {
  if (!isObj(p)) return `${type} is a mapping`;
  const extra = Object.keys(p).find((k) => ![...KEYS[type], ...SIM].includes(k));
  if (extra !== undefined) return `${type} has no "${extra}"`;
  const missing = KEYS[type].find((k) => !Object.hasOwn(p, k));
  if (missing !== undefined) return `${type} needs "${missing}"`;
  const hasSim = Object.hasOwn(p, "simulated"), hasBy = Object.hasOwn(p, "played_by");
  if (hasSim !== hasBy) return `${type}: simulated and played_by are given together`;
  if (hasSim && (p.simulated !== true || !isStr(p.played_by) || p.played_by === "" || p.played_by.length > HOLD_LIMITS.text || p.played_by !== p.played_by.trim())) return `${type}: a simulated sign-off is simulated: true with the person who made the persona act`;
  if (!isCount(p.hold, 1, HOLD_LIMITS.holds)) return `${type}'s hold is a whole number from 1 to ${HOLD_LIMITS.holds}`;
  if (!isStr(p.seat) || !HOLD_SEATS.includes(p.seat)) return `${type}'s seat is one of ${HOLD_SEATS.join(", ")}`;
  if (type === "hold.released") return null;
  if (!(HOLD_SCOPES as readonly unknown[]).includes(p.scope)) return `${type}'s scope is case or exhibit`;
  if (!(HOLD_REASONS as readonly unknown[]).includes(p.reason_code)) return `${type}'s reason_code is one of ${HOLD_REASONS.join(", ")}`;
  if (!Array.isArray(p.ids)) return `${type}'s ids are a list`;
  if (p.scope === "case" && p.ids.length !== 0) return `${type}: a hold on the case names no ids`;
  if (p.scope === "exhibit") {
    if (p.ids.length === 0) return `${type}: a hold on exhibits names at least one`;
    if (p.ids.length > HOLD_LIMITS.ids) return `${type}: a hold names at most ${HOLD_LIMITS.ids} exhibits`;
    if (!p.ids.every((x) => isStr(x) && EXHIBIT_ID.test(x))) return `${type}'s ids are exhibit ids (EX- and four digits)`;
    if (new Set(p.ids).size !== p.ids.length) return `${type} names an exhibit twice`;
  }
  return null;
}

/** Whether any hold stands: signed by both seats to place it, and not yet signed by both to release it. */
export function isHeld(state: Pick<CaseState, "holds">): boolean {
  return (state.holds?.holds ?? []).some((h) => h.placed_complete && !h.released_complete);
}

/** The sentence that refuses an operation that removes the case, or null when no hold stands. It names the hold, its reason and what it holds; it reads no label and no caller. */
export function heldRefusal(state: Pick<CaseState, "holds">): string | null {
  const stands = (state.holds?.holds ?? []).filter((h) => h.placed_complete && !h.released_complete);
  if (stands.length === 0) return null;
  const what = stands.map((h) => `hold ${h.n} (${h.reason_code}; ${h.scope === "case" ? "the case" : `exhibits ${h.ids.join(", ")}`})`).join(", ");
  return `this case is under a legal hold: ${what}; it is not deleted or unloaded while a hold stands`;
}
