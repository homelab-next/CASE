// The fold of the evidence entries (slice 24, src/core/evidence.ts): the set of cards a case froze and the exhibits it registered, verified and moved. Every entry whose payload is not the shape its type
// defines, or that the rules below refuse (a second set, a seat that signed, one signer twice, a chain that skips a holder, an over-cap count), is skipped with a reason and changes nothing. Whether a
// signer HOLDS a seat is the org's, which verify reads again; the fold counts signers. Absent until an evidence entry is applied.
import { CUSTODY_START, EVIDENCE_LIMITS, FREEZE_SEATS, evidencePayloadProblem, isEvidenceType } from "../evidence";
import type { Signer } from "../org";
import { signerKey } from "../org";
import type { BlobRef, Entry, Payloads } from "../types";
import { isObj, recordSkip } from "./guards";
import type { CaseState } from "./types";

/** One sign-off of a freeze or a transfer, as the fold reads it from the entry that made it. */
export interface EvidenceSign { seq: number; ts: string; seat: string; signer: Signer; simulated?: true }
export interface FrozenState { set_hash: string; count: number; blob: BlobRef; seq: number; ts: string; signs: EvidenceSign[]; complete: boolean }
export interface TransferState { n: number; from: string; to: string; terms: string; signs: EvidenceSign[]; complete: boolean; seq: number }
export interface ExhibitState {
  exhibit: string; copy: number; host: string; claimed_hash: string; bytes: number; condition: string; card: string; seq: number;
  verified: null | { computed_hash: string; match: boolean; card: string; rows: number; seq: number };
  /** Who holds the copy: the custodian until a transfer is complete, then the seat of its last complete transfer's receiver. */
  holder: string;
  transfers: TransferState[];
}
export interface EvidenceState { frozen: FrozenState | null; exhibits: Record<string, ExhibitState> }

export const exhibitKey = (exhibit: string, copy: number): string => `${exhibit}#${copy}`;
const EMPTY: EvidenceState = { frozen: null, exhibits: {} };

/** The signer an entry's actor is: a person, or a persona; null for any other actor, which signs nothing. */
export function signerOfActor(actor: Entry["actor"]): Signer | null {
  if (actor.kind === "human") return { person: actor.id };
  if (actor.kind === "persona") return { persona: actor.id };
  return null;
}

const holderOf = (x: ExhibitState): string => {
  let holder = CUSTODY_START;
  for (const t of x.transfers) if (t.complete) holder = t.to;
  return holder;
};

/** A freeze or transfer sign-off is acceptable when its signer differs from every other signer of the same gate. */
const sameSigner = (signs: readonly EvidenceSign[], who: Signer): boolean => signs.some((x) => signerKey(x.signer) === signerKey(who));

export function applyEvidence(s: CaseState, entry: Entry): CaseState {
  if (!isEvidenceType(entry.type)) return s;
  const skip = (why: string): CaseState => recordSkip(s, entry, why);
  const type = entry.type;
  const bad = evidencePayloadProblem(type, entry.payload);
  if (bad !== null) return skip(`malformed ${type}`);
  const ev: EvidenceState = s.evidence ?? EMPTY;
  const put = (next: EvidenceState): CaseState => ({ ...s, evidence: next });
  const p = entry.payload as unknown as Record<string, unknown>;
  const who = signerOfActor(entry.actor);

  if (type === "exhibit.registered" || type === "exhibit.verified") {
    // recorded by code or by a person from the register's rows and the host's: an agent or a persona writes neither
    if (entry.actor.kind !== "human" && entry.actor.kind !== "system") return skip(`${type} is written by a person or by code`);
    const q = p as unknown as Payloads["exhibit.registered"];
    const key = exhibitKey(q.exhibit, q.copy);
    if (type === "exhibit.registered") {
      if (Object.hasOwn(ev.exhibits, key)) return skip(`${key} is already registered`);
      const ids = new Set(Object.values(ev.exhibits).map((x) => x.exhibit));
      if (!ids.has(q.exhibit) && ids.size >= EVIDENCE_LIMITS.exhibits) return skip(`a case holds at most ${EVIDENCE_LIMITS.exhibits} exhibits`);
      const x: ExhibitState = { exhibit: q.exhibit, copy: q.copy, host: q.host, claimed_hash: q.claimed_hash, bytes: q.bytes, condition: q.condition, card: q.card, seq: entry.seq, verified: null, holder: CUSTODY_START, transfers: [] };
      return put({ ...ev, exhibits: { ...ev.exhibits, [key]: x } });
    }
    const v = p as unknown as Payloads["exhibit.verified"];
    const x = ev.exhibits[exhibitKey(v.exhibit, v.copy)];
    if (x === undefined) return skip(`${exhibitKey(v.exhibit, v.copy)} is verified before it is registered`);
    if (x.verified !== null) return skip(`${exhibitKey(v.exhibit, v.copy)} is already verified`);
    return put({ ...ev, exhibits: { ...ev.exhibits, [exhibitKey(v.exhibit, v.copy)]: { ...x, verified: { computed_hash: v.computed_hash, match: v.match, card: v.card, rows: v.rows, seq: entry.seq } } } });
  }

  // the two signed entries: the signer is the entry's actor
  if (who === null) return skip(`${type} is signed by a person, or by a persona in a synthetic setup`);
  const sign = (seat: string): EvidenceSign => ({ seq: entry.seq, ts: entry.ts, seat, signer: who, ...(p.simulated === true ? { simulated: true as const } : {}) });
  if (type === "evidence.frozen") {
    const f = p as unknown as Payloads["evidence.frozen"];
    const cur = ev.frozen;
    if (cur === null) {
      return put({ ...ev, frozen: { set_hash: f.set_hash, count: f.count, blob: f.blob, seq: entry.seq, ts: entry.ts, signs: [sign(f.seat)], complete: false } });
    }
    if (cur.set_hash !== f.set_hash || cur.count !== f.count || cur.blob.blob !== f.blob.blob) return skip("a freeze names another set than the first sign-off did");
    if (cur.signs.some((x) => x.seat === f.seat)) return skip(`the ${f.seat} has signed this freeze already`);
    if (sameSigner(cur.signs, who)) return skip("one signer cannot sign both seats of a freeze");
    const signs = [...cur.signs, sign(f.seat)];
    return put({ ...ev, frozen: { ...cur, signs, complete: FREEZE_SEATS.every((seat) => signs.some((x) => x.seat === seat)) } });
  }
  const t = p as unknown as Payloads["exhibit.transferred"];
  const key = exhibitKey(t.exhibit, t.copy);
  const x = ev.exhibits[key];
  if (x === undefined) return skip(`${key} is transferred before it is registered`);
  const done = x.transfers.filter((y) => y.complete).length;
  const open = x.transfers.find((y) => y.n === t.n);
  if (open === undefined) {
    if (t.n !== x.transfers.length + 1 || done !== x.transfers.length) return skip(`transfer ${t.n} of ${key} is not the next one (a transfer is signed by both seats before the next begins)`);
    if (t.from !== x.holder) return skip(`${key} is held by ${x.holder}: a transfer goes from the holder`);
    const next: TransferState = { n: t.n, from: t.from, to: t.to, terms: t.terms, signs: [sign(t.seat)], complete: false, seq: entry.seq };
    return put({ ...ev, exhibits: { ...ev.exhibits, [key]: { ...x, transfers: [...x.transfers, next] } } });
  }
  if (open.from !== t.from || open.to !== t.to || open.terms !== t.terms) return skip(`transfer ${t.n} of ${key} was signed on other terms (from, to or terms differ)`);
  if (open.signs.some((y) => y.seat === t.seat)) return skip(`the ${t.seat} has signed transfer ${t.n} of ${key} already`);
  if (sameSigner(open.signs, who)) return skip("one signer cannot sign both seats of a transfer");
  const signs = [...open.signs, sign(t.seat)];
  const complete = signs.some((y) => y.seat === open.from) && signs.some((y) => y.seat === open.to);
  const transfers = x.transfers.map((y) => (y === open ? { ...open, signs, complete } : y));
  const moved: ExhibitState = { ...x, transfers };
  return put({ ...ev, exhibits: { ...ev.exhibits, [key]: { ...moved, holder: holderOf(moved) } } });
}

export const isEvidenceState = (x: unknown): x is EvidenceState => isObj(x) && Object.hasOwn(x, "exhibits");
