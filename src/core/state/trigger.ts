// The fold of the three trigger entries (slice 20): what fired this case (`trigger.fired`, its first commit, once), that a later case followed it
// (`trigger.followed`) and the occurrences a still-open case made another one skip (`trigger.skipped`). All of it is optional on the state: a ledger with no
// trigger entry folds to the state it always did. `recurrenceLinks` derives the case's recurrence links, both sides, ids and status only.
import { isFired, isFollowed, isSkipped } from "../trigger";
import type { LinkRecord } from "../handoff";
import type { FiredPayload, FiredRegister } from "../trigger";
import type { BlobRef, Entry } from "../types";
import { malformed, recordSkip } from "./guards";
import type { CaseState } from "./types";

export interface FiredState extends FiredPayload { seq: number }
export interface TriggerState {
  fired: FiredState | null;
  followed: { id: string; next: string; seq: number; edge?: "reopens" }[];
  skipped: { id: string; occurrence: string; seq: number }[];
}
const empty = (): TriggerState => ({ fired: null, followed: [], skipped: [] });
const BY_CODE = "a trigger is recorded by the workbench";
const withT = (s: CaseState, t: TriggerState): CaseState => ({ ...s, trigger: t });
const copyRef = (r: BlobRef): BlobRef => (r.media === undefined ? { blob: r.blob, bytes: r.bytes } : { blob: r.blob, bytes: r.bytes, media: r.media });

/** trigger.fired, .followed and .skipped. Skipped, with a reason, when out of order, not by the engine, or malformed. */
export function applyTrigger(s: CaseState, entry: Entry): CaseState {
  const t = s.trigger ?? empty();
  switch (entry.type) {
    case "trigger.fired": {
      const p = entry.payload as unknown;
      if (!isFired(p)) return malformed(s, entry);
      const first = s.meta !== null && s.run.status === "none" && s.plan.current === null && s.drafts.length === 0 && s.published.length === 0 && Object.keys(s.queries).length === 0;
      if (entry.actor.kind !== "system" || !first || t.fired !== null) return recordSkip(s, entry, "what fired a case is recorded by the workbench in its first commit, once");
      return withT(s, { ...t, fired: { ...p, previous: p.previous === null ? null : { ...p.previous }, baseline: p.baseline === null ? null : copyRef(p.baseline), ...(p.register === undefined ? {} : { register: JSON.parse(JSON.stringify(p.register)) as FiredRegister }), seq: entry.seq } });
    }
    case "trigger.followed": {
      const p = entry.payload as unknown;
      if (!isFollowed(p)) return malformed(s, entry);
      if (entry.actor.kind !== "system") return recordSkip(s, entry, BY_CODE);
      if (t.followed.some((f) => f.id === p.id)) return recordSkip(s, entry, "a case is followed once for a firing");
      return withT(s, { ...t, followed: [...t.followed, { id: p.id, next: p.next, seq: entry.seq, ...(p.edge === undefined ? {} : { edge: p.edge }) }] });
    }
    case "trigger.skipped": {
      const p = entry.payload as unknown;
      if (!isSkipped(p)) return malformed(s, entry);
      if (entry.actor.kind !== "system") return recordSkip(s, entry, BY_CODE);
      if (t.skipped.some((k) => k.id === p.id)) return recordSkip(s, entry, "an occurrence is skipped once");
      return withT(s, { ...t, skipped: [...t.skipped, { id: p.id, occurrence: p.occurrence, seq: entry.seq }] });
    }
    default:
      return s;
  }
}

/** The case's recurrence links, both sides: ids, loop and status only, never content. */
export function recurrenceLinks(state: Readonly<CaseState>): LinkRecord[] {
  const t = state.trigger;
  if (t === undefined) return [];
  const out: LinkRecord[] = [];
  if (t.fired !== null && t.fired.previous !== null) out.push({ id: t.fired.id, edge: "recurrence", direction: "in", case: t.fired.previous.case, loop: t.fired.loop, status: "fired" });
  // slice 21: a case a register event fired reopens the case that wrote the entry; that case records it was reopened by the new one
  if (t.fired !== null && t.fired.register !== undefined) out.push({ id: t.fired.id, edge: "reopens", direction: "out", case: t.fired.register.source_case, loop: t.fired.loop, status: "fired" });
  for (const f of t.followed) {
    if (f.edge === "reopens") out.push({ id: f.id, edge: "reopens", direction: "in", case: f.next, loop: null, status: "reopened" });
    else out.push({ id: f.id, edge: "recurrence", direction: "out", case: f.next, loop: t.fired?.loop ?? null, status: "followed" });
  }
  return out;
}
