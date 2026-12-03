// The fold of the six handoff entries (slice 19): what a case made for others (`made`), what it was handed (`received`) and the cap records. All of it
// is optional on the state: a ledger with no handoff entry folds to the state it always did. `linksOf` derives the case's links, both directions, from
// this and from the sub-loops: ids, loops, edge and status, never content. Browser-safe: no runtime imports but the shared shape checks.
import { isCapped, isDecided, isMade, isReceived, isSettled } from "../handoff";
import type { HandoffEdge, HandoffRuleRecord, HandoffTo, HandoffFrom, LinkRecord } from "../handoff";
import type { Compartment } from "../compartments";
import type { Signer } from "../org";
import type { FailedValidation } from "./validation-mark";
import type { BlobRef, Entry, Marking } from "../types";
import { recordSkip, malformed } from "./guards";
import { signerOf } from "./org";
import { recurrenceLinks } from "./trigger";
import type { CaseState } from "./types";

export type HandoffStatus = "made" | "requested" | "received" | "accepted" | "declined";
export interface MadeState {
  id: string; edge: HandoffEdge; loop: string | null; slot: number; to: HandoffTo | null; from: HandoffFrom; input_hash: string; inputs: BlobRef; depth: number; floor: Marking; compartments?: Compartment[];
  receiver: { case: string; origin: string } | null; rule: HandoffRuleRecord | null; status: HandoffStatus; seq: number;
  failed_validation?: FailedValidation;
}
export interface DecisionRecord { seq: number; outcome: "accepted" | "declined"; seat: string; signer: Signer; simulated: boolean; played_by: string | null; by_policy: string[]; note: string | null }
export interface ReceivedState {
  id: string; edge: HandoffEdge; sender: { case: string; run: string; stage: string }; product_hash: string; input_hash: string; floor: Marking; compartments?: Compartment[]; requested: boolean;
  requested_by: Signer | null; delivered: BlobRef; rule: HandoffRuleRecord | null; status: HandoffStatus; decided: DecisionRecord | null; seq: number;
  /** Slice 21: the item a fan-out per controls handed this child; absent on every other receiver. */
  item?: { control: string; entities: string[] };
  failed_validation?: FailedValidation;
}
export interface HandoffsState {
  made: Record<string, MadeState>;
  received: ReceivedState | null;
  capped: { handoff: string; run: string; offered: number; kept: number; seq: number }[];
}
const empty = (): HandoffsState => ({ made: {}, received: null, capped: [] });
const BY_CODE = "a handoff is recorded by the workbench";
const copyRef = (r: BlobRef): BlobRef => (r.media === undefined ? { blob: r.blob, bytes: r.bytes } : { blob: r.blob, bytes: r.bytes, media: r.media });
const withH = (s: CaseState, h: HandoffsState): CaseState => ({ ...s, handoffs: h });

/** handoff.made, .received, .accepted, .declined, .settled and .capped. Skipped, with a reason, when out of order, not by the right kind of actor, or malformed. */
export function applyHandoffs(s: CaseState, entry: Entry): CaseState {
  const h = s.handoffs ?? empty();
  switch (entry.type) {
    case "handoff.made": {
      const p = entry.payload as unknown;
      if (!isMade(p)) return malformed(s, entry);
      if (entry.actor.kind !== "system") return recordSkip(s, entry, BY_CODE);
      if (Object.hasOwn(h.made, p.id)) return recordSkip(s, entry, "a handoff is made once");
      const made: MadeState = {
        id: p.id, edge: p.edge, loop: p.loop, slot: p.slot, to: p.to === null ? null : { ...p.to }, from: { ...p.from }, input_hash: p.input_hash, inputs: copyRef(p.inputs),
        depth: p.depth, floor: p.floor, ...(p.compartments === undefined ? {} : { compartments: [...p.compartments] }), receiver: p.receiver === null ? null : { ...p.receiver }, rule: p.rule === undefined ? null : { seats: [...p.rule.seats], sod: [...p.rule.sod] },
        status: p.edge === "escalate" ? "requested" : "made", seq: entry.seq, ...(p.failed_validation === undefined ? {} : { failed_validation: { ...p.failed_validation } }),
      };
      return withH(s, { ...h, made: { ...h.made, [p.id]: made } });
    }
    case "handoff.received": {
      const p = entry.payload as unknown;
      if (!isReceived(p)) return malformed(s, entry);
      if (entry.actor.kind !== "system" || entry.seq > 4 || s.meta === null || s.run.status !== "none" || h.received !== null) {
        return recordSkip(s, entry, "what a case was handed is recorded by the workbench in its first commit, once");
      }
      const received: ReceivedState = {
        id: p.id, edge: p.edge, sender: { ...p.sender }, product_hash: p.product_hash, input_hash: p.input_hash, floor: p.floor, ...(p.compartments === undefined ? {} : { compartments: [...p.compartments] }), requested: p.requested,
        requested_by: p.requested_by === null ? null : { ...p.requested_by } as Signer, delivered: copyRef(p.delivered),
        rule: p.rule === undefined ? null : { seats: [...p.rule.seats], sod: [...p.rule.sod] }, status: p.requested ? "requested" : "received", decided: null, seq: entry.seq,
        ...(p.item === undefined ? {} : { item: { control: p.item.control, entities: [...p.item.entities] } }),
        ...(p.failed_validation === undefined ? {} : { failed_validation: { ...p.failed_validation } }),
      };
      return withH(s, { ...h, received });
    }
    case "handoff.accepted":
    case "handoff.declined": {
      const p = entry.payload as unknown;
      if (!isDecided(p)) return malformed(s, entry);
      const signer = signerOf(entry.actor);
      if (signer === null) return recordSkip(s, entry, "a handoff is accepted by a person, or a persona in a synthetic setup");
      const outcome = entry.type === "handoff.accepted" ? "accepted" : "declined";
      const decided: DecisionRecord = {
        seq: entry.seq, outcome, seat: p.seat, signer, simulated: p.simulated === true, played_by: p.played_by ?? null, by_policy: [...(p.by_policy ?? [])], note: p.note ?? null,
      };
      const r = h.received;
      if (r !== null && r.id === p.id) {
        if (!r.requested) return recordSkip(s, entry, "only a request waits for acceptance");
        if (r.status !== "requested") return recordSkip(s, entry, "a request is decided once");
        if (s.run.status !== "none") return recordSkip(s, entry, "a request is decided before the receiver's run starts");
        return withH(s, { ...h, received: { ...r, status: outcome, decided } });
      }
      const m = Object.hasOwn(h.made, p.id) ? h.made[p.id]! : null;
      if (m !== null && m.edge === "escalate") {
        if (m.status !== "requested") return recordSkip(s, entry, "an escalation is decided once");
        return withH(s, { ...h, made: { ...h.made, [p.id]: { ...m, status: outcome } } });
      }
      return recordSkip(s, entry, "no such handoff awaits a decision here");
    }
    case "handoff.settled": {
      const p = entry.payload as unknown;
      if (!isSettled(p)) return malformed(s, entry);
      if (entry.actor.kind !== "system") return recordSkip(s, entry, BY_CODE);
      const m = Object.hasOwn(h.made, p.id) ? h.made[p.id]! : null;
      if (m === null || m.edge !== "request") return recordSkip(s, entry, "only a request this case made is settled");
      if (m.status !== "made") return recordSkip(s, entry, "a request is settled once");
      return withH(s, { ...h, made: { ...h.made, [p.id]: { ...m, status: p.outcome } } });
    }
    case "handoff.capped": {
      const p = entry.payload as unknown;
      if (!isCapped(p)) return malformed(s, entry);
      if (entry.actor.kind !== "system") return recordSkip(s, entry, BY_CODE);
      return withH(s, { ...h, capped: [...h.capped, { handoff: p.handoff, run: p.run, offered: p.offered, kept: p.kept, seq: entry.seq }] });
    }
    default:
      return s;
  }
}

/** The case's links, both directions, from its handoffs and its sub-loops: ids, loops, edge and status, never content. */
export function linksOf(state: Readonly<CaseState>): LinkRecord[] {
  const out: LinkRecord[] = [];
  const parent = state.loop.parent;
  if (parent !== null) out.push({ id: `${parent.run}/${parent.stage}/${parent.attempt}`, edge: "child", direction: "in", case: parent.case, loop: parent.loop, status: "started" });
  for (const c of Object.values(state.loop.children)) out.push({ id: c.key, edge: "child", direction: "out", case: c.child, loop: c.loop, status: c.finished === null ? "running" : c.finished.outcome });
  out.push(...recurrenceLinks(state));
  const h = state.handoffs;
  if (h === undefined) return out;
  for (const m of Object.values(h.made)) out.push({ id: m.id, edge: m.edge, direction: "out", case: m.receiver?.case ?? null, loop: m.loop, status: m.status });
  if (h.received !== null) out.push({ id: h.received.id, edge: h.received.edge, direction: "in", case: h.received.sender.case, loop: state.loop.id, status: h.received.status });
  return out;
}
