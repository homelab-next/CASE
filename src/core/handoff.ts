// Handoffs (slice 19): the vocabulary, the shapes of the six ledger entries they write, the declaration a loop manifest makes, and the check of that
// declaration. Browser-safe: no runtime imports but the pure org model and the shared shape checks. A handoff never signs, accepts or publishes for anyone.
import { isPlainObject } from "./canonical";
import { isCompartments } from "./compartments";
import { INQUIRIES } from "./envelope";
import type { Compartment } from "./compartments";
import { DECISION_LIMITS, ID_PATTERN, REQUESTER, signersProblem } from "./org";
import { isSubject } from "./registerguards";
import type { RegisterSubject } from "./registerguards";
import type { SodClause } from "./org";
import { isBool, isObj, isOneOf, isStr, isStrList } from "./state/guards";
import { isBlobRefShape, isCount } from "./state/shapes";
import { isFailedValidation } from "./state/validation-mark";
import type { FailedValidation } from "./state/validation-mark";
import { isMarking } from "./types";
import type { BlobRef, Marking } from "./types";

/** The cross-case and queue edges (`child` and `child-async` are stage edges of a loop's own run). */
export const HANDOFF_EDGES = ["spawn", "request", "notify", "escalate"] as const;
export type HandoffEdge = (typeof HANDOFF_EDGES)[number];
export const HANDOFF_LIMITS = { fan_out_max: 64, note_chars: DECISION_LIMITS.note_chars } as const;
export const FAN_OUT_PER = ["entities", "to_change", "controls"] as const;
export type FanOutPer = (typeof FAN_OUT_PER)[number];
/** The one separation-of-duties clause a handoff accepts: the requester is the signer of the sender's publish gate. */
export const HANDOFF_SOD: readonly SodClause[] = ["not-requester"];

/** A handoff a loop declares (the manifest key `handoffs`). Every field but `id` and `edge` is optional; the edge decides which are needed. */
export interface HandoffDecl {
  id: string;
  edge: HandoffEdge;
  /** The receiver's loop (spawn, request); never on an escalate (same case). */
  loop?: string;
  inputs?: Record<string, string>;
  returns?: Record<string, unknown>;
  signers?: { seats?: string[]; quorum?: number; sod?: string[]; seats_from?: string };
  on_product?: { kind: string; variant?: string };
  /** Fired by a deadline of the loop that lapsed (slice 20): a notify or an escalate only, instead of `on_product`. */
  on_deadline?: string;
  /** Equality on a triage note's `disposition` and `route`, or (slice 23) an assessment's `inquiry`. */
  when?: { disposition?: string; route?: string; inquiry?: string };
  fan_out?: { per: FanOutPer; roles?: string[]; cap: number };
  question?: string;
  owner_seat?: string;
}

const KEYS = ["id", "edge", "loop", "inputs", "returns", "signers", "on_product", "on_deadline", "when", "fan_out", "question", "owner_seat"] as const;

/**
 * Why a handoff declaration cannot be used, or null. A request needs signers (seats, quorum 1, and no clause but not-requester); a spawn and a
 * notify refuse them; an escalate is the same case, so it names no loop. `maxFanOut` is the setup's `loops.max_fan_out`; `seatKinds` the roles
 * index's, when the caller has it.
 */
export function handoffProblem(decl: unknown, seatKinds: ReadonlySet<string> | null, maxFanOut: number = HANDOFF_LIMITS.fan_out_max): string | null {
  if (!isPlainObject(decl)) return "a handoff is a mapping";
  const at = `handoff ${isStr(decl.id) ? decl.id : "?"}`;
  const stray = Object.keys(decl).find((k) => !(KEYS as readonly string[]).includes(k));
  if (stray !== undefined) return `${at} has an unknown key "${stray}"`;
  if (!isStr(decl.id) || !ID_PATTERN.test(decl.id)) return `a handoff's id matches ${ID_PATTERN.source}`;
  if (!isOneOf(decl.edge, HANDOFF_EDGES)) return `${at}: edge is one of ${HANDOFF_EDGES.join(", ")}`;
  const edge = decl.edge;
  if (edge === "escalate" && decl.loop !== undefined) return `${at}: an escalate stays in its case, so it names no loop`;
  if ((edge === "spawn" || edge === "request") && !(isStr(decl.loop) && decl.loop !== "")) return `${at}: a ${edge} names the loop it starts`;
  if (decl.signers !== undefined) {
    if (edge === "spawn" || edge === "notify") return `${at}: a ${edge} names no signers`;
    const s = decl.signers;
    if (!isObj(s)) return `${at}: signers is a mapping`;
    const { seats_from, ...rest } = s;
    if (seats_from !== undefined && seats_from !== "owner" && seats_from !== "unit") return `${at}: seats_from is owner or unit`;
    const bad = signersProblem(at, rest, seatKinds);
    if (bad !== null) return bad;
    if (seats_from === undefined && (!Array.isArray(rest.seats) || rest.seats.length === 0)) return `${at}: signers names the seats that decide`;
    if (seats_from !== undefined && rest.seats !== undefined) return `${at}: signers names seats or seats_from, not both`;
    if (rest.quorum !== undefined && rest.quorum !== 1) return `${at}: a handoff is accepted by one signer (quorum 1)`;
    const clause = (Array.isArray(rest.sod) ? rest.sod : []).find((c) => !HANDOFF_SOD.includes(c as SodClause));
    if (clause !== undefined) return `${at}: the only separation-of-duties clause a handoff takes is not-requester, not ${JSON.stringify(clause)}`;
  } else if (edge === "request" || edge === "escalate") return `${at}: a ${edge} names the signers that accept it`;
  if (decl.inputs !== undefined && !(isObj(decl.inputs) && Object.values(decl.inputs).every(isStr))) return `${at}: inputs maps names to selectors`;
  if (decl.on_product !== undefined) {
    const p = decl.on_product;
    if (!isObj(p) || !isStr(p.kind) || p.kind === "" || (p.variant !== undefined && !isStr(p.variant))) return `${at}: on_product is a kind and an optional variant`;
  }
  if (decl.on_deadline !== undefined) {
    if (!isStr(decl.on_deadline) || !ID_PATTERN.test(decl.on_deadline)) return `${at}: on_deadline names a deadline of this loop`;
    if (edge !== "notify" && edge !== "escalate") return `${at}: a deadline fires a notify or an escalate, not a ${edge}`;
    if (decl.on_product !== undefined) return `${at}: a handoff is fired by on_deadline or on_product, not both`;
    if (decl.fan_out !== undefined || decl.when !== undefined) return `${at}: a deadline-fired handoff has no fan-out and no when`;
  }
  if (decl.when !== undefined) {
    const w = decl.when;
    if (!isObj(w) || Object.keys(w).length === 0 || Object.keys(w).some((k) => k !== "disposition" && k !== "route" && k !== "inquiry") || !Object.values(w).every(isStr)) return `${at}: when is an equality on disposition, route or inquiry`;
    if (w.inquiry !== undefined && !(INQUIRIES as readonly string[]).includes(w.inquiry as string)) return `${at}: when.inquiry is one of ${INQUIRIES.join(", ")}`;
  }
  if (decl.fan_out !== undefined) {
    const f = decl.fan_out;
    if (!isObj(f)) return `${at}: fan_out is a mapping of per, roles and cap`;
    if (!isOneOf(f.per, FAN_OUT_PER)) return `${at}: fan_out per is one of ${FAN_OUT_PER.join(", ")}`;
    const cap = Math.min(maxFanOut, HANDOFF_LIMITS.fan_out_max);
    if (!(Number.isInteger(f.cap) && (f.cap as number) >= 1)) return `${at}: a fan-out declares a cap of 1 or more`;
    if ((f.cap as number) > cap) return `${at}: the cap ${f.cap as number} is over the most a fan-out may have (${cap})`;
    if (f.roles !== undefined && !(isStrList(f.roles) && f.per === "entities")) return `${at}: roles is a list, and only for entities`;
  }
  if (decl.question !== undefined && !isStr(decl.question)) return `${at}: question is a text`;
  if (decl.owner_seat !== undefined && !isStr(decl.owner_seat)) return `${at}: owner_seat is a seat kind`;
  if (isStr(decl.owner_seat) && decl.owner_seat === REQUESTER) return `${at}: requester signs nothing`;
  return null;
}

// ---------- the six entries ----------
export interface HandoffTo { seat?: string; queue?: string }
export interface HandoffRuleRecord { seats: string[]; sod: SodClause[] }
export interface HandoffFrom { run: string; stage: string; draft_hash: string; n: number }
export type HandoffOutcome = "accepted" | "declined";

export interface MadePayload {
  id: string; edge: HandoffEdge; loop: string | null; slot: number; to: HandoffTo | null; from: HandoffFrom; input_hash: string; inputs: BlobRef;
  depth: number; floor: Marking; compartments?: Compartment[]; receiver: { case: string; origin: string } | null; rule?: HandoffRuleRecord;
  /** Only for a handoff of a publication that failed validation and a person resumed past (src/core/state/publication-hold.ts). */
  failed_validation?: FailedValidation;
}
export interface ReceivedPayload {
  id: string; edge: HandoffEdge; sender: { case: string; run: string; stage: string }; product_hash: string; input_hash: string; floor: Marking; compartments?: Compartment[];
  requested: boolean; requested_by: { person: string } | { persona: string } | null; delivered: BlobRef; rule?: HandoffRuleRecord;
  /** Slice 21, only on the child of a fan-out per controls: the item it was handed (the control and its entities), which the register gate reads its subject from. */
  item?: RegisterSubject;
  /** The sender's mark, as its handoff.made carries it. */
  failed_validation?: FailedValidation;
}
export interface DecidedPayload { id: string; seat: string; note?: string; simulated?: true; played_by?: string; by_policy?: SodClause[] }
export interface SettledPayload { id: string; outcome: HandoffOutcome; head: { seq: number; hash: string } }
export interface CappedPayload { handoff: string; run: string; offered: number; kept: number }

const isId = (x: unknown): x is string => isStr(x) && x !== "";
const isSigner = (x: unknown): boolean => isObj(x) && Object.keys(x).length === 1 && ((isStr(x.person) && x.person !== "") || (isStr(x.persona) && x.persona !== ""));
const isRule = (x: unknown): boolean => isObj(x) && isStrList(x.seats) && Array.isArray(x.sod) && x.sod.every((c) => (HANDOFF_SOD as readonly unknown[]).includes(c));
const isTo = (x: unknown): boolean => isObj(x) && Object.keys(x).every((k) => k === "seat" || k === "queue") && Object.values(x).every(isId);
const isFrom = (x: unknown): boolean => isObj(x) && isId(x.run) && isId(x.stage) && isStr(x.draft_hash) && isCount(x.n);

export const isMade = (x: unknown): x is MadePayload =>
  isObj(x) && isId(x.id) && isOneOf(x.edge, HANDOFF_EDGES) && (x.loop === null || isId(x.loop)) && isCount(x.slot) && (x.to === null || isTo(x.to)) && isFrom(x.from)
  && isStr(x.input_hash) && isBlobRefShape(x.inputs) && isCount(x.depth) && isMarking(x.floor) && (x.compartments === undefined || isCompartments(x.compartments))
  && (x.receiver === null || (isObj(x.receiver) && isId(x.receiver.case) && isStr(x.receiver.origin))) && (x.rule === undefined || isRule(x.rule)) && (x.failed_validation === undefined || isFailedValidation(x.failed_validation));
export const isReceived = (x: unknown): x is ReceivedPayload =>
  isObj(x) && isId(x.id) && isOneOf(x.edge, HANDOFF_EDGES) && isObj(x.sender) && isId(x.sender.case) && isId(x.sender.run) && isId(x.sender.stage)
  && isStr(x.product_hash) && isStr(x.input_hash) && isMarking(x.floor) && (x.compartments === undefined || isCompartments(x.compartments)) && isBool(x.requested) && (x.requested_by === null || isSigner(x.requested_by))
  && isBlobRefShape(x.delivered) && (x.rule === undefined || isRule(x.rule)) && (x.item === undefined || isSubject(x.item)) && (x.failed_validation === undefined || isFailedValidation(x.failed_validation));
export const isDecided = (x: unknown): x is DecidedPayload =>
  isObj(x) && isId(x.id) && isId(x.seat) && (x.note === undefined || (isStr(x.note) && x.note.length <= HANDOFF_LIMITS.note_chars))
  && (x.simulated === undefined || x.simulated === true) && (x.played_by === undefined || isId(x.played_by))
  && (x.by_policy === undefined || (Array.isArray(x.by_policy) && x.by_policy.every((c) => (HANDOFF_SOD as readonly unknown[]).includes(c))));
export const isSettled = (x: unknown): x is SettledPayload =>
  isObj(x) && isId(x.id) && isOneOf(x.outcome, ["accepted", "declined"] as const) && isObj(x.head) && isCount(x.head.seq) && isStr(x.head.hash);
export const isCapped = (x: unknown): x is CappedPayload => isObj(x) && isId(x.handoff) && isId(x.run) && isCount(x.offered) && isCount(x.kept) && x.kept <= x.offered;

/** The id of a handoff: `<run>/<handoff>/<slot>`. */
export const handoffId = (run: string, handoff: string, slot: number): string => `${run}/${handoff}/${slot}`;

// ---------- the link record ----------
export type LinkDirection = "out" | "in";
/** What `case.links` shows: ids, loops, edge and status only, never content. */
export interface LinkRecord { id: string; edge: string; direction: LinkDirection; case: string | null; loop: string | null; status: string }
