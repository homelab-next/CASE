// Triggers (slice 20), pure and browser-safe: the vocabulary a loop declares (the manifest key `triggers`, the agent-file design's kinds), its check, and the
// OnCalendar subset that says when a schedule fires. UTC only; integers only; nothing here reads a clock or a file. A trigger starts a case and runs it to its
// first gate: it never passes, signs, accepts or publishes anything.
import { isFailedValidation } from "./state/validation-mark";
import type { FailedValidation } from "./state/validation-mark";
import { isPlainObject } from "./canonical";
import { ID_PATTERN } from "./org";
import { isBool, isObj, isOneOf, isStr } from "./state/guards";
import { isMarking } from "./types";
import type { BlobRef, Marking } from "./types";
import { isBlobRefShape, isCount } from "./state/shapes";
import { isCaseId, isRegisterKey, isSubject, REGISTERS } from "./registerguards";
import type { RegisterName, RegisterSubject } from "./registerguards";
import type { Signer } from "./org";

export const TRIGGER_KINDS = ["schedule", "event", "inbox", "manual"] as const;
/** The subjects an `event` trigger may name: a queue item has closed (`alert.item`), a register entry's expiry passed or a claim was made (slice 21), a leave took effect in the HR table (`hr.leave`, slice 22, a synthetic org setup's only source), and, reserved with no source yet, a product was published. */
export const EVENT_SUBJECTS = ["alert.item", "product.published", "register.expiry", "register.claim", "hr.leave", "action.followup"] as const;
/** Slice 21: why a register event fires: an entry's expiry (or due) instant passed unrenewed, or a claim that a POA&M item is fixed. */
export const REGISTER_REASONS = ["expiry", "claim"] as const;
/** The occurrence of a register event: it fires once for this name. */
export const registerOccurrence = (register: string, key: string, n: number, reason: string): string => `${register}/${key}/${n}/${reason}`;
export const OVERLAPS = ["skip", "allow"] as const;
export const OCCURRENCES_MAX = 1000;
export const SCHEDULE_SPAN_MAX_DAYS = 400;
export const TRIGGER_QUESTION_MAX = 2000;

/** A trigger a loop declares. Exactly one of `schedule`, `event`, `inbox` (accepted by the vocabulary, refused at load) or `manual`. */
export interface TriggerDecl {
  id: string;
  schedule?: { oncalendar: string; priority?: string; coalesce?: boolean };
  event?: string;
  inbox?: string;
  manual?: true;
  overlap?: "skip" | "allow";
  question?: string;
  window?: { last: string };
  marking?: Marking;
  link?: { baseline: "previous" };
  /** The objective (a registry id) the case it makes carries, so its checks have one to hold a product to; none when not given. */
  objective?: string;
}
const KEYS = ["id", "schedule", "event", "inbox", "manual", "overlap", "question", "window", "marking", "link", "objective"] as const;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const FORM = "OnCalendar is hourly, daily, weekly, or [Dow,Dow ]*-*-* HH:MM[:SS]";

type Calendar = { every: "hour" } | { days: number[] | null; at: number };
const CALENDAR_LINE = /^(?:([A-Za-z]+(?:,[A-Za-z]+)*) )?\*-\*-\* (\d{2}):(\d{2})(?::(\d{2}))?$/;

function parseCalendar(spec: string): Calendar | { problem: string } {
  if (spec === "hourly") return { every: "hour" };
  if (spec === "daily") return { days: null, at: 0 };
  if (spec === "weekly") return { days: [1], at: 0 };
  const m = typeof spec === "string" ? CALENDAR_LINE.exec(spec) : null;
  if (m === null) return { problem: `${FORM}; not ${JSON.stringify(spec)}` };
  const days: number[] = [];
  for (const d of m[1] === undefined ? [] : m[1].split(",")) {
    const i = (DAYS as readonly string[]).indexOf(d);
    if (i < 0) return { problem: `OnCalendar day ${JSON.stringify(d)} is not ${DAYS.slice(1).join(", ")} or ${DAYS[0]}` };
    if (days.includes(i)) return { problem: `OnCalendar names the day ${d} twice` };
    days.push(i);
  }
  const [h, mi, s] = [Number(m[2]), Number(m[3]), Number(m[4] ?? 0)];
  if (h > 23 || mi > 59 || s > 59) return { problem: `OnCalendar time ${m[2]}:${m[3]}${m[4] === undefined ? "" : `:${m[4]}`} is not a time of day (HH 00 to 23, MM and SS 00 to 59)` };
  return { days: days.length === 0 ? null : days, at: (h * 3600 + mi * 60 + s) * 1000 };
}

/** Why an OnCalendar text is not in the subset (R4); null when it is. */
export function calendarProblem(spec: string): string | null {
  const c = parseCalendar(spec);
  return "problem" in c ? c.problem : null;
}

const HOUR = 3_600_000;
const DAY = 86_400_000;

/**
 * The instants after `afterExclusive` and up to `untilInclusive` at which an OnCalendar text fires, ascending, as ledger timestamps, at most OCCURRENCES_MAX of the
 * first ones. A text outside the subset gives none (a loop that declares one is refused at load).
 */
export function occurrences(spec: string, afterExclusive: string, untilInclusive: string): string[] {
  const c = parseCalendar(spec);
  const a = Date.parse(afterExclusive), u = Date.parse(untilInclusive);
  if ("problem" in c || Number.isNaN(a) || Number.isNaN(u) || u <= a) return [];
  const out: string[] = [];
  if ("every" in c) {
    for (let t = (Math.floor(a / HOUR) + 1) * HOUR; t <= u && out.length < OCCURRENCES_MAX; t += HOUR) out.push(new Date(t).toISOString());
    return out;
  }
  for (let day = Math.floor(a / DAY) * DAY; day <= u && out.length < OCCURRENCES_MAX; day += DAY) {
    if (c.days !== null && !c.days.includes(new Date(day).getUTCDay())) continue;
    const t = day + c.at;
    if (t > a && t <= u) out.push(new Date(t).toISOString());
  }
  return out;
}

const SPAN = /^([1-9][0-9]{0,5})([mhdw])$/;
const UNIT: Record<string, number> = { m: 60_000, h: HOUR, d: DAY, w: 7 * DAY };
/** `30m`, `12h`, `7d` or `1w` in milliseconds, within 1 minute to 400 days; null for anything else. */
export function spanMs(text: string): number | null {
  const m = typeof text === "string" ? SPAN.exec(text) : null;
  if (m === null) return null;
  const ms = Number(m[1]) * UNIT[m[2]!]!;
  return ms >= 60_000 && ms <= SCHEDULE_SPAN_MAX_DAYS * DAY ? ms : null;
}

/** Why a trigger declaration cannot be used, or null. */
export function triggerProblem(decl: unknown): string | null {
  if (!isPlainObject(decl)) return "a trigger is a mapping";
  if (!isStr(decl.id) || !ID_PATTERN.test(decl.id)) return `a trigger's id matches ${ID_PATTERN.source}`;
  const at = `trigger ${decl.id}`;
  const stray = Object.keys(decl).find((k) => !(KEYS as readonly string[]).includes(k));
  if (stray !== undefined) return `${at} has an unknown key ${JSON.stringify(stray)}${stray === "cron" ? " (cron is not accepted; give schedule.oncalendar)" : ""}`;
  const kinds = TRIGGER_KINDS.filter((k) => decl[k] !== undefined);
  if (kinds.length !== 1) return `${at} names exactly one of schedule, event, inbox or manual`;
  if (kinds[0] === "inbox") return `${at}: CASE has no inbox lane`;
  if (kinds[0] === "manual" && decl.manual !== true) return `${at}: manual is true`;
  if (kinds[0] === "event" && !isOneOf(decl.event, EVENT_SUBJECTS)) return `${at}: event is one of ${EVENT_SUBJECTS.join(", ")}`;
  if (kinds[0] === "schedule") {
    const s = decl.schedule;
    if (!isObj(s) || !isStr(s.oncalendar)) return `${at}: schedule names an oncalendar`;
    const extra = Object.keys(s).find((k) => k !== "oncalendar" && k !== "priority" && k !== "coalesce");
    if (extra !== undefined) return `${at}: schedule has an unknown key ${JSON.stringify(extra)}`;
    const bad = calendarProblem(s.oncalendar);
    if (bad !== null) return `${at}: ${bad}`;
    if (s.priority !== undefined && !isStr(s.priority)) return `${at}: priority is a string`;
    if (s.coalesce !== undefined && !isBool(s.coalesce)) return `${at}: coalesce is true or false`;
  }
  if (decl.overlap !== undefined && !isOneOf(decl.overlap, OVERLAPS)) return `${at}: overlap is skip or allow`;
  if (decl.question !== undefined && !(isStr(decl.question) && decl.question.length >= 1 && decl.question.length <= TRIGGER_QUESTION_MAX)) return `${at}: question is a text of 1 to ${TRIGGER_QUESTION_MAX} characters`;
  if (decl.window !== undefined) {
    // slice 21: a manual trigger may name a window too (a control test over the last week); an event carries its own
    if (kinds[0] !== "schedule" && kinds[0] !== "manual") return `${at}: window is for a schedule or a manual trigger`;
    const w = decl.window;
    if (!isObj(w) || Object.keys(w).join() !== "last" || !isStr(w.last) || spanMs(w.last) === null) return `${at}: window.last is a span like 12h or 7d (1 minute to ${SCHEDULE_SPAN_MAX_DAYS} days)`;
  }
  if (decl.objective !== undefined && !(isStr(decl.objective) && ID_PATTERN.test(decl.objective))) return `${at}: objective is the id of an objective (${ID_PATTERN.source})`;
  if (decl.marking !== undefined && !isMarking(decl.marking)) return `${at}: marking is one of the TLP markings`;
  if (decl.link !== undefined && !(isObj(decl.link) && Object.keys(decl.link).join() === "baseline" && decl.link.baseline === "previous")) return `${at}: link.baseline is previous`;
  return null;
}

// ---------- the three entries ----------
export type FiredKind = "schedule" | "event" | "manual";
/**
 * Slice 21, on a firing by a register event: which entry (`<register>/<key>/<n>`), why (`expiry` or `claim`), the case that wrote the entry (the one a `reopens` link names),
 * the subject (control and 1 to 16 entities) the new case is about, and, for a claim, who claimed.
 */
export interface FiredRegister { register: RegisterName; key: string; n: number; reason: "expiry" | "claim"; source_case: string; subject: RegisterSubject; claimed_by?: Signer }
/** In the new case's first commit, by the engine: what fired it. `at` is the entry's own time; `oncalendar` the calendar the trigger declared (null unless a schedule). */
export interface FiredPayload {
  id: string; loop: string; trigger: string; kind: FiredKind; occurrence: string; at: string; mode: "sim" | "wall"; oncalendar: string | null;
  previous: { case: string; product_hash: string } | null; baseline: BlobRef | null; coalesced: number;
  /** Only on an event firing made by a register event (slice 21). */
  register?: FiredRegister;
  /** Only when the publication it was made from failed validation and a person resumed past it (src/core/state/publication-hold.ts). */
  failed_validation?: FailedValidation;
  /** Only when the source's loop has a validate stage: the source ledger's last entry as the firing judged it; verify judges exactly that prefix. */
  judged?: { seq: number; hash: string };
}
/** In the previous case (or, with `edge: "reopens"`, the case that wrote a register entry), by the engine: the firing that followed it. */
export interface FollowedPayload { id: string; next: string; edge?: "reopens" }
/** In an open previous case, by the engine: an occurrence it made a trigger skip. */
export interface SkippedPayload { id: string; occurrence: string; reason: "previous run open" }

const isId = (x: unknown): x is string => isStr(x) && x !== "";
const FIRED_KEYS = ["id", "loop", "trigger", "kind", "occurrence", "at", "mode", "oncalendar", "previous", "baseline", "coalesced", "register", "failed_validation", "judged"];
const hasOnly = (x: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(x).every((k) => keys.includes(k));
export const isSigner = (x: unknown): x is Signer => isObj(x) && Object.keys(x).length === 1 && ((isStr(x.person) && ID_PATTERN.test(x.person)) || (isStr(x.persona) && ID_PATTERN.test(x.persona)));
export const isFiredRegister = (x: unknown): x is FiredRegister =>
  isObj(x) && hasOnly(x, ["register", "key", "n", "reason", "source_case", "subject", "claimed_by"]) && isOneOf(x.register, REGISTERS) && isRegisterKey(x.key) && isCount(x.n) && x.n >= 1
  && isOneOf(x.reason, REGISTER_REASONS) && isCaseId(x.source_case) && isSubject(x.subject)
  // a claim names who claimed, and nothing else does; a claim is on a POA&M item
  && (x.reason === "claim" ? x.register === "poam" && isSigner(x.claimed_by) : x.claimed_by === undefined);
export const isFired = (x: unknown): x is FiredPayload =>
  isObj(x) && hasOnly(x, FIRED_KEYS) && isId(x.id) && isId(x.loop) && isId(x.trigger) && isOneOf(x.kind, ["schedule", "event", "manual"] as const) && isId(x.occurrence) && isId(x.at)
  && isOneOf(x.mode, ["sim", "wall"] as const) && (x.oncalendar === null || isId(x.oncalendar))
  && (x.previous === null || (isObj(x.previous) && isId(x.previous.case) && isId(x.previous.product_hash))) && (x.baseline === null || isBlobRefShape(x.baseline)) && isCount(x.coalesced)
  && (x.register === undefined || (x.kind === "event" && isFiredRegister(x.register) && x.occurrence === registerOccurrence(x.register.register, x.register.key, x.register.n, x.register.reason) && x.id === `${x.loop}/${x.trigger}/${x.occurrence}`))
  && (x.failed_validation === undefined || isFailedValidation(x.failed_validation))
  && (x.judged === undefined || (isObj(x.judged) && hasOnly(x.judged, ["seq", "hash"]) && isCount(x.judged.seq) && x.judged.seq >= 1 && isId(x.judged.hash)));
export const isFollowed = (x: unknown): x is FollowedPayload => isObj(x) && hasOnly(x, ["id", "next", "edge"]) && isId(x.id) && isId(x.next) && (x.edge === undefined || x.edge === "reopens");
export const isSkipped = (x: unknown): x is SkippedPayload => isObj(x) && isId(x.id) && isId(x.occurrence) && x.reason === "previous run open";
