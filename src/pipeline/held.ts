// The host's side of src/core/state/publication-hold.ts: a case session's entries and lock blobs, given to the one shared answer.
import type { CaseSession } from "../core/session";
import { publicationStanding } from "../core/state/publication-hold";
import type { LockText, PublicationStanding } from "../core/state/publication-hold";
import type { Entry } from "../core/types";

export const lockTextOf = (session: CaseSession): LockText => (ref) => {
  try { return session.blobs.text((ref as { blob: string }).blob); } catch { return null; }
};
export const standingOf = (session: CaseSession, published: Entry, entries: readonly Entry[] = session.entries()): PublicationStanding => publicationStanding(entries, published, lockTextOf(session));
