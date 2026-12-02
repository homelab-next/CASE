// The fold of the legal hold's entries (slice 24, src/core/hold.ts). A hold stands once both seats (authorizer and counsel, two different signers) have signed it; it is released once both have signed the release.
// An entry that is not the shape its type defines, or that the rules refuse, is skipped with a reason and changes nothing. Absent until a hold entry is applied.
import { HOLD_LIMITS, HOLD_SEATS, holdPayloadProblem, isHoldType } from "../hold";
import { signerKey } from "../org";
import type { Entry, Payloads } from "../types";
import { recordSkip } from "./guards";
import type { EvidenceSign } from "./evidence";
import { signerOfActor } from "./evidence";
import type { CaseState } from "./types";

export interface HoldState {
  n: number; scope: "case" | "exhibit"; ids: string[]; reason_code: string; seq: number;
  placed: EvidenceSign[]; placed_complete: boolean; released: EvidenceSign[]; released_complete: boolean;
}
export interface HoldsState { holds: HoldState[] }

const complete = (signs: readonly EvidenceSign[]): boolean => HOLD_SEATS.every((seat) => signs.some((x) => x.seat === seat));

export function applyHold(s: CaseState, entry: Entry): CaseState {
  if (!isHoldType(entry.type)) return s;
  const skip = (why: string): CaseState => recordSkip(s, entry, why);
  if (holdPayloadProblem(entry.type, entry.payload) !== null) return skip(`malformed ${entry.type}`);
  const who = signerOfActor(entry.actor);
  if (who === null) return skip(`${entry.type} is signed by a person, or by a persona in a synthetic setup`);
  const holds = s.holds?.holds ?? [];
  const put = (next: HoldState[]): CaseState => ({ ...s, holds: { holds: next } });
  const p = entry.payload as unknown as Payloads["hold.placed"];
  const sign: EvidenceSign = { seq: entry.seq, ts: entry.ts, seat: p.seat, signer: who, ...((p as { simulated?: true }).simulated === true ? { simulated: true as const } : {}) };
  const same = (signs: readonly EvidenceSign[]): boolean => signs.some((x) => signerKey(x.signer) === signerKey(who));
  const at = holds.find((h) => h.n === p.hold);
  if (entry.type === "hold.placed") {
    if (at === undefined) {
      if (p.hold !== holds.length + 1 || holds.length >= HOLD_LIMITS.holds) return skip(`hold ${p.hold} is not the next hold (a case holds at most ${HOLD_LIMITS.holds}, each numbered in turn)`);
      return put([...holds, { n: p.hold, scope: p.scope, ids: [...p.ids], reason_code: p.reason_code, seq: entry.seq, placed: [sign], placed_complete: false, released: [], released_complete: false }]);
    }
    if (at.scope !== p.scope || at.reason_code !== p.reason_code || at.ids.length !== p.ids.length || at.ids.some((x, i) => x !== p.ids[i])) return skip(`hold ${p.hold} was begun for another reason, scope or exhibits`);
    if (at.placed.some((x) => x.seat === p.seat)) return skip(`the ${p.seat} has signed hold ${p.hold} already`);
    if (same(at.placed)) return skip("one signer cannot sign both seats of a hold");
    const placed = [...at.placed, sign];
    return put(holds.map((h) => (h === at ? { ...h, placed, placed_complete: complete(placed) } : h)));
  }
  if (at === undefined || !at.placed_complete) return skip(`hold ${p.hold} is released before it stands`);
  if (at.released_complete) return skip(`hold ${p.hold} is released already`);
  if (at.released.some((x) => x.seat === p.seat)) return skip(`the ${p.seat} has signed the release of hold ${p.hold} already`);
  if (same(at.released)) return skip("one signer cannot sign both seats of a release");
  const released = [...at.released, sign];
  return put(holds.map((h) => (h === at ? { ...h, released, released_complete: complete(released) } : h)));
}
