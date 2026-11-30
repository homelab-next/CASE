// The fold of the three deadline entries (slice 20): `deadline.started`, `.met` and `.lapsed`, all by the engine. Optional on the state: a ledger with none folds as it
// always did. Skipped, with a reason, when not by the engine, out of order (met or lapsed with no start), twice, or both met and lapsed. Whether a due time or a
// lapse is TRUE (against the loop version the case bound and the published products) is verify's to recompute.
import { isLapsed, isMet, isStarted } from "../deadline";
import type { LapsedPayload, MetPayload, StartedPayload } from "../deadline";
import type { Entry } from "../types";
import { malformed, recordSkip } from "./guards";
import type { CaseState } from "./types";

export interface DeadlineState {
  started: (StartedPayload & { seq: number; ts: string })[];
  met: (MetPayload & { seq: number })[];
  lapsed: (LapsedPayload & { seq: number })[];
}
const empty = (): DeadlineState => ({ started: [], met: [], lapsed: [] });
const BY_CODE = "a deadline is recorded by the workbench";
const withD = (s: CaseState, d: DeadlineState): CaseState => ({ ...s, deadline: d });

export function applyDeadline(s: CaseState, entry: Entry): CaseState {
  const d = s.deadline ?? empty();
  switch (entry.type) {
    case "deadline.started": {
      const p = entry.payload as unknown;
      if (!isStarted(p)) return malformed(s, entry);
      if (entry.actor.kind !== "system") return recordSkip(s, entry, BY_CODE);
      if (d.started.some((x) => x.id === p.id)) return recordSkip(s, entry, "a deadline starts once");
      return withD(s, { ...d, started: [...d.started, { ...p, started_by: { ...p.started_by }, seq: entry.seq, ts: entry.ts }] });
    }
    case "deadline.met": {
      const p = entry.payload as unknown;
      if (!isMet(p)) return malformed(s, entry);
      if (entry.actor.kind !== "system") return recordSkip(s, entry, BY_CODE);
      if (!d.started.some((x) => x.id === p.id)) return recordSkip(s, entry, "a deadline is met after it starts");
      if (d.met.some((x) => x.id === p.id) || d.lapsed.some((x) => x.id === p.id)) return recordSkip(s, entry, "a deadline is met or lapsed, once");
      return withD(s, { ...d, met: [...d.met, { ...p, seq: entry.seq }] });
    }
    case "deadline.lapsed": {
      const p = entry.payload as unknown;
      if (!isLapsed(p)) return malformed(s, entry);
      if (entry.actor.kind !== "system") return recordSkip(s, entry, BY_CODE);
      if (!d.started.some((x) => x.id === p.id)) return recordSkip(s, entry, "a deadline lapses after it starts");
      if (d.met.some((x) => x.id === p.id) || d.lapsed.some((x) => x.id === p.id)) return recordSkip(s, entry, "a deadline is met or lapsed, once");
      return withD(s, { ...d, lapsed: [...d.lapsed, { ...p, seq: entry.seq }] });
    }
    default:
      return s;
  }
}
