// Handoffs (slice 19), pure: the entries a handoff writes in a sender and a receiver, and the check of an acceptance at a seat's gate. Nothing here reads a
// file, a clock or a store: the workbench puts the blobs and writes the entries. A handoff never signs, accepts or publishes for anyone.
import { unionCompartments, withCompartments } from "../core/compartments";
import type { Compartment } from "../core/compartments";
import type { FailedValidation } from "../core/state/validation-mark";
import type { Json } from "../core/canonical";
import { canonical } from "../core/canonical";
import { sha256Hex } from "../core/hash";
import type { DecidedPayload, HandoffDecl, HandoffTo, MadePayload, ReceivedPayload } from "../core/handoff";
import { handoffId, HANDOFF_LIMITS } from "../core/handoff";
import { sameSigner, signerId, signingSeat, sodVerdict } from "../core/org";
import { isSubject } from "../core/registerguards";
import type { EffectiveRule, Org, Signer, SodClause } from "../core/org";
import { Refused } from "../core/refused";
import { depthOf, signerOf, caseLabels } from "../core/state";
import type { CaseState } from "../core/state";
import { strictest } from "../core/types";
import type { Actor, BlobRef, Marking, Product } from "../core/types";

export class HandoffRefused extends Refused {
  constructor(message: string) {
    super(message);
    this.name = "HandoffRefused";
  }
}

/** What firing one handoff takes: the sender's state and published product, the declaration, the item (an entity or a `to_change` entry, or null) and the slot. */
export interface MakeInput {
  sender: string; state: Readonly<CaseState>; decl: HandoffDecl; run: string; stage: string;
  product: Product; draft: { hash: string; n: number }; slot: number; item: Json | null;
  /** The inputs the declaration selected from the sender (already chosen; they cross as note cards later). */
  inputs: Record<string, Json>;
  /** The declaration's effective rule, for a request and an escalate; null for a spawn and a notify. */
  rule: EffectiveRule | null;
  /** Who signed the sender's publish gate: the requester of a request (`not-requester`). */
  requested_by: Signer | null;
  /** The seat a notify or an escalate names. */
  to: HandoffTo | null;
  /** The publication failed validation and a person resumed past it: both sides carry the mark. */
  failed_validation?: FailedValidation;
}

/** A handoff as entries: the blob texts to store first, and the payloads built from the blobs' references. */
export interface MadeHandoff {
  id: string;
  edge: HandoffDecl["edge"];
  inputs_text: string;
  delivered_text: string;
  floor: Marking;
  /** Slice 23: at least the sender case's labels and the product's; empty for none. */
  compartments: Compartment[];
  /** The sender's `handoff.made`, with the receiver it created (null for a notify or an escalate, which have none). */
  made(inputs: BlobRef, receiver: { case: string; origin: string } | null): MadePayload;
  /** The receiver's `handoff.received`; null for a handoff that creates no receiver. */
  received(delivered: BlobRef): ReceivedPayload | null;
}

/** The id of a handoff fired from a run, as the sender's ledger records it. */
export { handoffId };

/** The hash of what was handed: the selected inputs and the item. A retry of the same handoff has the same one. */
const inputHashOf = (inputs: Record<string, Json>, item: Json | null): string => sha256Hex(canonical({ inputs, item } as unknown as Json));

/** Builds one handoff from the sender's signed product and a declaration: a deterministic function of its input, so a replay builds the same one. */
export function makeHandoff(i: MakeInput): MadeHandoff {
  const { decl } = i;
  const hasRule = decl.edge === "request" || decl.edge === "escalate";
  if (hasRule && i.rule === null) throw new HandoffRefused(`handoff ${decl.id}: a ${decl.edge} needs the signers that accept it`);
  if (!hasRule && i.rule !== null) throw new HandoffRefused(`handoff ${decl.id}: a ${decl.edge} names no signers`);
  if (decl.fan_out !== undefined && i.slot >= decl.fan_out.cap) throw new HandoffRefused(`handoff ${decl.id}: slot ${i.slot} is past the cap of ${decl.fan_out.cap}`);
  if (i.slot >= HANDOFF_LIMITS.fan_out_max) throw new HandoffRefused(`handoff ${decl.id}: slot ${i.slot} is past the most a fan-out may have`);
  const id = handoffId(i.run, decl.id, i.slot);
  const delivered_text = canonical(i.product as unknown as Json);
  const product_hash = sha256Hex(delivered_text);
  if (product_hash !== i.draft.hash) throw new HandoffRefused(`handoff ${decl.id}: the product is not the draft ${i.draft.n} it is said to be`);
  const input_hash = inputHashOf(i.inputs, i.item);
  const meta = i.state.meta;
  if (meta === null) throw new HandoffRefused("the sender has not been made");
  // the receiver is marked at least as strictly as the sender's case and the product it is handed; nothing is lowered in place
  const floor = strictest(meta.marking, i.product.marking);
  const labels = unionCompartments(caseLabels(i.state), i.product.compartments);
  const rule = i.rule === null ? undefined : { seats: [...i.rule.seats], sod: [...i.rule.sod] as SodClause[] };
  const to = i.to === null ? null : { ...i.to };
  const marked = i.failed_validation === undefined ? {} : { failed_validation: { ...i.failed_validation } };
  return {
    id, edge: decl.edge, inputs_text: canonical({ inputs: i.inputs, item: i.item } as unknown as Json), delivered_text, floor, compartments: labels,
    made: (inputs, receiver) => ({
      id, edge: decl.edge, loop: decl.loop ?? null, slot: i.slot, to, from: { run: i.run, stage: i.stage, draft_hash: i.draft.hash, n: i.draft.n }, input_hash, inputs,
      depth: depthOf(i.state) + 1, floor, ...withCompartments(labels), receiver, ...(rule === undefined ? {} : { rule }), ...marked,
    }),
    received: (delivered) => (decl.edge === "spawn" || decl.edge === "request"
      ? {
        id, edge: decl.edge, sender: { case: i.sender, run: i.run, stage: i.stage }, product_hash, input_hash, floor, ...withCompartments(labels), requested: decl.edge === "request",
        requested_by: decl.edge === "request" ? i.requested_by : null, delivered, ...(rule === undefined ? {} : { rule }),
        // slice 21: the child of a fan-out per controls is handed its item (control and entities), the subject a register gate of its loop writes about
        ...(decl.fan_out?.per === "controls" && isSubject(i.item) ? { item: { control: i.item.control, entities: [...i.item.entities] } } : {}),
        ...marked,
      }
      : null),
  };
}

/** What an acceptance reads: the seat's organisation (null: a setup that declares none), who asked, and when. */
export interface AcceptCheck { org: Org | null; rule: EffectiveRule; requested_by: Signer | null; at: string }
export interface AcceptInput { seat?: string; note?: string }
export interface CheckedAccept { signer: Signer; seat: string; by_policy: SodClause[]; simulated: boolean }

/**
 * Whether `actor` may accept (or decline) a request at its seat's gate: a person, or a persona (only in a synthetic org, recorded `simulated`), who holds a
 * seat the rule names, and, where the setup's org declares seats, is not the requester when the rule says not-requester. A setup with no org has no seat
 * separation of duties, but a request's own not-requester rule always holds: the person who asked never decides it. Throws HandoffRefused; writes nothing.
 */
export function checkAccept(check: AcceptCheck, actor: Actor, input: AcceptInput): CheckedAccept {
  const signer = signerOf(actor);
  if (signer === null) throw new HandoffRefused("only a person, or a persona in a synthetic setup, accepts a handoff");
  const simulated = "persona" in signer;
  if (input.note !== undefined && (typeof input.note !== "string" || input.note.length > HANDOFF_LIMITS.note_chars)) {
    throw new HandoffRefused(`a note is at most ${HANDOFF_LIMITS.note_chars} characters`);
  }
  const { org, rule } = check;
  if (org === null) {
    if (simulated) throw new HandoffRefused("a persona accepts a handoff only in a synthetic setup with an org");
    if (rule.sod.includes("not-requester") && check.requested_by !== null && sameSigner(check.requested_by, signer)) throw new HandoffRefused(`not-requester: ${signerId(signer)} asked for the case, so another signs`);
    const seat = input.seat ?? rule.seats[0]!;
    if (!rule.seats.includes(seat)) throw new HandoffRefused(`${seat} is not one of the seats that accept this handoff (${rule.seats.join(", ")})`);
    return { signer, seat, by_policy: [], simulated: false };
  }
  if (simulated && !org.synthetic) throw new HandoffRefused("a persona accepts a handoff only in a synthetic setup");
  const seat = signingSeat(org, rule, signer, check.at, input.seat);
  if ("problem" in seat) throw new HandoffRefused(seat.problem);
  if (rule.sod.length > 0 && check.requested_by !== null) {
    const verdict = sodVerdict(org, rule, signer, check.at, { requester: check.requested_by, requested_at: check.at, authors: [] });
    if ("problem" in verdict) throw new HandoffRefused(`${verdict.problem} (the requester is ${signerId(check.requested_by)})`);
    return { signer, seat: seat.seat, by_policy: verdict.by_policy, simulated };
  }
  return { signer, seat: seat.seat, by_policy: [], simulated };
}

/** The payload of an acceptance or a refusal: each optional field only when it holds something; `played_by` names the person a persona acts for. */
export function decidedPayload(id: string, c: CheckedAccept, input: AcceptInput, played_by?: string): DecidedPayload {
  return {
    id, seat: c.seat,
    ...(input.note !== undefined && input.note !== "" ? { note: input.note } : {}),
    ...(c.simulated ? { simulated: true as const, ...(played_by === undefined ? {} : { played_by }) } : {}),
    ...(c.by_policy.length > 0 ? { by_policy: [...c.by_policy] } : {}),
  };
}

export const acceptHandoff = decidedPayload;
export const declineHandoff = decidedPayload;
