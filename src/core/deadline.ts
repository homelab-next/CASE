// Deadline clocks (slice 20), pure and browser-safe: what a loop declares (the manifest key `deadlines`), its check, and the three entries one writes. A deadline
// starts at a trigger's firing or at a signed gate, is met by a published product of its kind at or before its due time, and, past it with no such product, lapses:
// a lapse notifies (a declared handoff) and writes nothing else. It signs nothing, publishes nothing, closes nothing.
import { isPlainObject } from "./canonical";
import { PRODUCT_KINDS } from "./envelope";
import { ID_PATTERN } from "./org";
import { isObj, isOneOf, isStr } from "./state/guards";

export const MINUTE_MS = 60_000;
export const DEADLINE_MAX_DAYS = 400;
export const DEADLINE_WITHIN = `within is a whole number of minutes, hours or days (30m, 36h, 2d), from 1 minute to ${DEADLINE_MAX_DAYS} days`;

/** A deadline a loop declares. `starts`: "fired" (the case's trigger fired) or a signed gate of a stage; `product`: what meets it; `on_lapse`: the handoff it fires. */
export interface DeadlineDecl {
  id: string;
  starts: "fired" | { signed: string };
  within: string;
  product: { kind: string; variant?: string };
  on_lapse?: string;
}
const KEYS = ["id", "starts", "within", "product", "on_lapse"] as const;

/** `within` in milliseconds, or null when it is not a whole number of minutes, hours or days from one minute to 400 days. */
export function withinMs(text: unknown): number | null {
  if (!isStr(text)) return null;
  const m = /^([1-9][0-9]{0,6})([mhd])$/.exec(text);
  if (m === null) return null;
  const ms = Number(m[1]) * (m[2] === "m" ? MINUTE_MS : m[2] === "h" ? 3_600_000 : 86_400_000);
  return ms >= MINUTE_MS && ms <= DEADLINE_MAX_DAYS * 86_400_000 ? ms : null;
}

/** Why a deadline declaration cannot be used, or null. */
export function deadlineProblem(decl: unknown): string | null {
  if (!isPlainObject(decl)) return "a deadline is a mapping";
  const at = `deadline ${isStr(decl.id) ? decl.id : "?"}`;
  const stray = Object.keys(decl).find((k) => !(KEYS as readonly string[]).includes(k));
  if (stray !== undefined) return `${at} has an unknown key "${stray}"`;
  if (!isStr(decl.id) || !ID_PATTERN.test(decl.id)) return `a deadline's id matches ${ID_PATTERN.source}`;
  const s = decl.starts;
  if (!(s === "fired" || (isObj(s) && Object.keys(s).length === 1 && isStr(s.signed) && s.signed !== ""))) return `${at}: starts is "fired" or { signed: <stage> }`;
  if (withinMs(decl.within) === null) return `${at}: ${DEADLINE_WITHIN}`;
  const p = decl.product;
  if (!isObj(p) || !isStr(p.kind) || p.kind === "" || (p.variant !== undefined && !isStr(p.variant)) || Object.keys(p).some((k) => k !== "kind" && k !== "variant")) return `${at}: product is a kind and an optional variant`;
  if (!isOneOf(p.kind, PRODUCT_KINDS)) return `${at}: ${p.kind} is not a product kind (${PRODUCT_KINDS.join(", ")})`;
  if (decl.on_lapse !== undefined && !(isStr(decl.on_lapse) && ID_PATTERN.test(decl.on_lapse))) return `${at}: on_lapse names a handoff id`;
  return null;
}

// ---------- the three entries, all by the engine ----------
export interface StartedPayload { id: string; due: string; started_by: { kind: "fired" | "signed"; seq: number } }
export interface MetPayload { id: string; draft_hash: string }
export interface LapsedPayload { id: string; at: string }
const isId = (x: unknown): x is string => isStr(x) && x !== "";
export const isStarted = (x: unknown): x is StartedPayload =>
  isObj(x) && isId(x.id) && isId(x.due) && isObj(x.started_by) && isOneOf(x.started_by.kind, ["fired", "signed"] as const) && Number.isInteger(x.started_by.seq) && (x.started_by.seq as number) >= 1;
export const isMet = (x: unknown): x is MetPayload => isObj(x) && isId(x.id) && isId(x.draft_hash);
export const isLapsed = (x: unknown): x is LapsedPayload => isObj(x) && isId(x.id) && isId(x.at);
