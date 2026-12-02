// The writers of the legal hold (slice 24, src/core/hold.ts, its own commit). The authorizer's and counsel's sign-offs, two different signers, place or release a hold; each writes one entry and the fold counts
// the signers. A person, or a persona the person made act in a synthetic setup, signs; no code path signs for anyone. A hold refuses an operation (delete, unload) by its state, never a read.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { HOLD_LIMITS, HOLD_SEATS, heldRefusal, holdPayloadProblem } from "../core/hold";
import { signerKey } from "../core/org";
import type { CaseSession } from "../core/session";
import { fold } from "../core/state";
import { entriesOf } from "../core/verify";
import type { Actor, EntryInput } from "../core/types";
import { isSigner, refuse, signing } from "./evidence";

export interface PlaceInput { actor: Actor; seat: string; scope: "case" | "exhibit"; ids: string[]; reason_code: string; played_by?: string }
export interface ReleaseInput { actor: Actor; seat: string; hold: number; played_by?: string }
const me = (actor: Actor): string => signerKey(actor.kind === "human" ? { person: actor.id } : { persona: actor.id });

/** One seat's sign-off of a hold on the case or on registered exhibits: the first names it (the next number, its scope, ids and reason code), the second, by the other seat and another signer, signs the same. */
export function placeHold(session: CaseSession, input: PlaceInput): { hold: number; complete: boolean } {
  const { actor, seat, scope, ids, reason_code } = input;
  if (!isSigner(actor)) refuse("only a person, or a persona in a synthetic setup, signs a hold");
  if (!HOLD_SEATS.includes(seat)) refuse(`the seat ${seat} does not place a hold (${HOLD_SEATS.join(", ")})`);
  const holds = session.state.holds?.holds ?? [];
  const open = holds.find((h) => !h.placed_complete);
  const n = open?.n ?? holds.length + 1;
  if (open === undefined && holds.length >= HOLD_LIMITS.holds) refuse(`a case holds at most ${HOLD_LIMITS.holds} holds (a released hold still counts)`);
  const payloadBase = { hold: n, scope, ids: [...ids], reason_code, seat };
  const bad = holdPayloadProblem("hold.placed", payloadBase);
  if (bad !== null) return refuse(bad);
  if (open !== undefined) {
    if (open.placed.some((x) => x.seat === seat)) return refuse(`the ${seat} has signed hold ${n} already`);
    if (open.scope !== scope || open.reason_code !== reason_code || open.ids.length !== ids.length || open.ids.some((x, i) => x !== ids[i])) return refuse(`hold ${n} was begun for another reason, scope or exhibits`);
  }
  if (scope === "exhibit") for (const id of ids) if (!Object.values(session.state.evidence?.exhibits ?? {}).some((x) => x.exhibit === id)) return refuse(`${id} is not registered in this case`);
  const at = session.now();
  const sim = signing(session, actor, seat, at, input.played_by);
  if (open !== undefined && open.placed.some((x) => signerKey(x.signer) === me(actor))) return refuse("one signer cannot sign both seats of a hold");
  const payload = { ...payloadBase, ...sim };
  session.commit(() => [{ type: "hold.placed", actor, payload } as EntryInput], { at });
  const done = session.state.holds?.holds.find((h) => h.n === n);
  if (done === undefined) return refuse("the hold was not accepted into the case record");
  return { hold: n, complete: done.placed_complete };
}

/** One seat's sign-off of the release of a standing hold; the hold ends when both seats, two different signers, have signed. */
export function releaseHold(session: CaseSession, input: ReleaseInput): { hold: number; complete: boolean } {
  const { actor, seat, hold } = input;
  if (!isSigner(actor)) refuse("only a person, or a persona in a synthetic setup, signs a release");
  if (!HOLD_SEATS.includes(seat)) refuse(`the seat ${seat} does not release a hold (${HOLD_SEATS.join(", ")})`);
  const h = session.state.holds?.holds.find((x) => x.n === hold);
  if (h === undefined || !h.placed_complete) return refuse(`hold ${hold} does not stand: it is released only once both seats have signed it`);
  if (h.released_complete) return refuse(`hold ${hold} is released already`);
  if (h.released.some((x) => x.seat === seat)) return refuse(`the ${seat} has signed the release of hold ${hold} already`);
  const payloadBase = { hold, seat };
  const bad = holdPayloadProblem("hold.released", payloadBase);
  if (bad !== null) return refuse(bad);
  const at = session.now();
  const sim = signing(session, actor, seat, at, input.played_by);
  if (h.released.some((x) => signerKey(x.signer) === me(actor))) return refuse("one signer cannot sign both seats of a release");
  const payload = { ...payloadBase, ...sim };
  session.commit(() => [{ type: "hold.released", actor, payload } as EntryInput], { at });
  const done = session.state.holds?.holds.find((x) => x.n === hold);
  return { hold, complete: done?.released_complete === true };
}

/**
 * The sentence that refuses removing the stored file of a case whose working copy stands under a hold, or null: read from the working copy's ledger alone, so `store delete` works while the server runs. A case
 * not in the working set is not held here (an unload is refused while a hold stands, so no file of a held case is made); a ledger that exists and cannot be read refuses, as it cannot be shown to be free.
 */
export function heldCaseRefusal(dataDir: string, id: string): string | null {
  if (!/^CASE-[0-9]+$/.test(id)) return null;
  const file = join(dataDir, "cases", id, "ledger.sqlite");
  if (!existsSync(file)) return null;
  try {
    return heldRefusal(fold(entriesOf(file)));
  } catch {
    return `the working copy of ${id} could not be read to see whether a legal hold stands; nothing is deleted`;
  }
}
