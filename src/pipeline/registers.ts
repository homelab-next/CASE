// The register entries a publish gate writes (slice 21), by code, from what the person signed: the clause the loop declares, the signed decision, and the
// subject the case was handed. Nothing here signs, closes, renews or revokes for anyone: it builds the `register.requested` entries that go into the SAME commit
// as the person's gate.signed, gate.passed and decision.recorded, or the sentence that refuses the gate when the decision cannot make a clean entry.
import { canonical, parseJson } from "../core/canonical";
import type { Json } from "../core/canonical";
import type { Decision } from "../core/org";
import { closureEvidenceOf } from "../core/criterion";
import type { ClosureEvidence } from "../core/criterion";
import { bodyOf, isSubject, keyOf, REGISTER_LIMITS, versionOf } from "../core/register";
import type { RegisterDecl, RegisterName, RegisterSubject, RequestedPayload, Snapshot } from "../core/register";
import type { CaseState, SignOffState } from "../core/state";
import type { Actor, EntryInput } from "../core/types";
import type { CaseSession } from "../core/session";

/** What reads a blob's text (a case's blob store). */
export interface TextOf { text(hash: string): string }

/**
 * The subject a case was handed: the `item` of its received handoff (a fan-out per controls), else the `subject` its received handoff's delivered blob names ({ control, entities[] }), or, for a case a register event fired, the subject
 * its `trigger.fired.register` carries (the engine's, from the entry the event is about); null for a case with none or one that is not well formed.
 */
export function subjectOf(state: Readonly<CaseState>, blobs: TextOf): RegisterSubject | null {
  // the item a fan-out per controls handed this child (slice 21, C7): the sender's own, bound by verify to what the sender recorded
  const item = state.handoffs?.received?.item;
  if (item !== undefined) return isSubject(item) ? { control: item.control, entities: [...item.entities] } : null;
  const ref = state.handoffs?.received?.delivered;
  if (ref === undefined) {
    const fired = state.trigger?.fired?.register?.subject;
    return fired === undefined || !isSubject(fired) ? null : { control: fired.control, entities: [...fired.entities] };
  }
  let text: string;
  try { text = blobs.text(ref.blob); } catch { return null; }
  const parsed = parseJson(text);
  if (parsed === null || typeof parsed.value !== "object" || parsed.value === null || Array.isArray(parsed.value)) return null;
  const subject = (parsed.value as Record<string, unknown>).subject;
  return isSubject(subject) ? { control: subject.control, entities: [...subject.entities] } : null;
}

/**
 * The closure evidence a case holds: the latest criterion card of the closure kind (its inputs name the claims) that is not discarded, and what it says of each claim.
 * Null when the case holds none. The card is the stage's own, which verify recomputes from its recorded inputs.
 */
export function closureEvidence(state: Readonly<CaseState>, blobs: TextOf): ClosureEvidence | null {
  const cards = Object.values(state.cards).filter((c) => c.place !== "discarded" && c.derived?.by === "criterion").sort((a, b) => b.created_seq - a.created_seq);
  for (const c of cards) {
    let text: string | null = null;
    try { text = blobs.text(c.derived!.inputs.blob); } catch { text = null; }
    const made = closureEvidenceOf(c, text);
    if (made !== null) return made;
  }
  return null;
}
const ATTEST = /^close:(.+)$/;

export interface RegisterRequestInput {
  decls: readonly RegisterDecl[] | undefined;
  decision: Decision;
  /** The sign-offs that counted toward the decision. */
  signoffs: readonly SignOffState[];
  state: Readonly<CaseState>;
  blobs: TextOf;
  actor: Actor;
  run: string;
  /** The instant of the gate's commit. */
  at: string;
}
export class RegisterRefusal extends Error {}

/**
 * The requests a closure clause (`subject: claims`) makes from the case's closure evidence. A `measured` close is made for each claimed item the criterion measured
 * `conform`; a `reject` for each other (with the deviation's cites): unknown never closes. An `attested` close is made for the items the decision's conditions name as
 * `close:<key>`, whatever the evidence says (a person may overrule; verify prints it). Throws RegisterRefusal, with the sentence, when the case holds no evidence or an
 * attestation names what no claim holds.
 */
function claimRequests(decl: RegisterDecl, i: RegisterRequestInput, notes: readonly string[], seats: readonly string[], simulated: boolean): EntryInput[] {
  const evidence = closureEvidence(i.state, i.blobs);
  if (evidence === null) throw new RegisterRefusal(`${decl.id}: this case holds no closure evidence (a criterion card over the items it claimed), so the gate cannot be passed on ${decl.on_option}`);
  let picked: ClosureEvidence["claims"];
  if (decl.basis === "attested") {
    const named: string[] = [];
    for (const c of i.decision.conditions) {
      const m = ATTEST.exec(c);
      if (m === null) throw new RegisterRefusal(`${decl.id}: each condition of an attested closure names an item as close:<key>; "${c.slice(0, 80)}" does not`);
      if (named.includes(m[1]!)) throw new RegisterRefusal(`${decl.id}: the closure names ${m[1]} twice`);
      if (!evidence.claims.some((x) => x.key === m[1])) throw new RegisterRefusal(`${decl.id}: ${m[1]} is not an item this case claimed`);
      named.push(m[1]!);
    }
    if (named.length === 0) throw new RegisterRefusal(`${decl.id}: an attested closure names at least one item as close:<key> in the decision's conditions`);
    picked = evidence.claims.filter((x) => named.includes(x.key));
  } else {
    picked = evidence.claims.filter((x) => (evidence.verdicts[x.key]!.verdict === "conform") === (decl.op === "close"));
  }
  return picked.map((claim) => {
    const subject = { control: claim.control, entities: claim.entities };
    const made = bodyOf({
      decision: i.decision, notes, decl, subject, owner: seats, at: i.at, basis: decl.basis!,
      ...(decl.op === "reject" ? { cites: evidence.verdicts[claim.key]!.cites } : {}),
    });
    if ("problem" in made) throw new RegisterRefusal(`${decl.id}: ${made.problem}`);
    const slot = evidence.claims.findIndex((x) => x.key === claim.key);
    const payload: RequestedPayload = {
      id: `${i.run}/${decl.id}/${slot}`, decl: decl.id, register: "poam", op: decl.op, option: decl.on_option, key: keyOf(made.subject), body: made, ...(simulated ? { simulated: true as const } : {}),
    };
    return { type: "register.requested", actor: i.actor, run: i.run, payload } as EntryInput;
  });
}

/**
 * The `register.requested` entries a signed decision asks for: one for each clause of the loop whose option is the one the signers chose, none when the loop
 * declares none or they chose another option. Throws RegisterRefusal, with the sentence, when a clause fires and the decision cannot make a clean entry: no
 * subject, no note, an expiry out of bounds. The caller refuses the gate and writes nothing.
 */
export function registerRequests(i: RegisterRequestInput): EntryInput[] {
  const out: EntryInput[] = [];
  const hit = (i.decls ?? []).filter((d) => d.on_option === i.decision.option);
  if (hit.length === 0) return out;
  const subject = hit.some((d) => d.subject === "inputs") ? subjectOf(i.state, i.blobs) : null;
  const seats = [...new Set(i.decision.signed_by.map((x) => x.seat))];
  const notes = i.decision.signed_by.map((x) => i.signoffs.find((s) => s.seq === x.seq)?.note ?? "");
  const simulated = i.actor.kind === "persona" || i.decision.signed_by.some((x) => x.simulated === true);
  hit.forEach((decl, slot) => {
    if (decl.subject === "claims") {
      out.push(...claimRequests(decl, i, notes, seats, simulated));
      return;
    }
    if (subject === null) throw new RegisterRefusal(`${decl.id}: this case was handed no control and entities to write a ${decl.register} entry about, so the gate cannot be passed on ${decl.on_option}`);
    const body = bodyOf({ decision: i.decision, notes, decl, subject, owner: seats, at: i.at });
    if ("problem" in body) throw new RegisterRefusal(`${decl.id}: ${body.problem}`);
    const payload: RequestedPayload = {
      id: `${i.run}/${decl.id}/${slot}`, decl: decl.id, register: decl.register, op: decl.op, option: decl.on_option, key: keyOf(body.subject), body, ...(simulated ? { simulated: true as const } : {}),
    };
    out.push({ type: "register.requested", actor: i.actor, run: i.run, payload });
  });
  return out;
}

// ---------- what a run reads of a register (slice 21) ----------
/** How a run reads the register store: the version of `registers` as of `at` (the case's now). The host's: the workbench's `registerVersion`. */
export interface RegisterHost {
  version(at: string, registers: readonly RegisterName[]): { version: string; head: { seq: number; hash: string }; snapshot: Snapshot };
}
export class RegisterBindRefused extends Error {}
const EMPTY_HEAD = { seq: 0, hash: "0".repeat(64) };

/**
 * The register.bound a run of a loop that reads registers starts with: the snapshot of the active entries at the case's now, put in the case's blobs, and the
 * version (its hash), the store's head, the instant and the entry ids. Null when the loop reads none. A snapshot of more than 200 entries or 256 KiB refuses the
 * start with a sentence (RegisterBindRefused) before anything is put in the case. A case reads a register only through this blob, so a replay and a live run agree.
 */
export function registerBinding(session: CaseSession, pipeline: { register_reads?: RegisterName[] }, deps: { registers?: RegisterHost }, actor: Actor): EntryInput | null {
  const reads = pipeline.register_reads;
  if (reads === undefined || reads.length === 0) return null;
  const at = session.now();
  const made = deps.registers === undefined ? null : deps.registers.version(at, reads);
  const snapshot: Snapshot = made === null ? { format: 1, entries: [] } : made.snapshot;
  const text = canonical(snapshot as unknown as Json);
  if (snapshot.entries.length > REGISTER_LIMITS.snapshot_entries) throw new RegisterBindRefused(`the registers this loop reads hold ${snapshot.entries.length} active entries; a run is bound to at most ${REGISTER_LIMITS.snapshot_entries}, so it does not start`);
  if (new TextEncoder().encode(text).byteLength > REGISTER_LIMITS.snapshot_bytes) throw new RegisterBindRefused(`the registers this loop reads are over ${REGISTER_LIMITS.snapshot_bytes} bytes as a snapshot, so the run does not start`);
  const blob = session.blobs.put(text);
  return { type: "register.bound", actor, payload: { version: made === null ? versionOf(snapshot) : made.version, head: made === null ? { ...EMPTY_HEAD } : { ...made.head }, blob, at, entries: snapshot.entries.map((e) => e.id) } };
}
