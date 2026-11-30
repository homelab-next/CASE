// The fold of `clock.bound` (slice 20): the case runs on a simulated clock. Absent from the state until bound, so a ledger without one folds as it always
// did. Skipped, with a reason, when not by the engine, not in the first commit (a run, a plan, a query or a draft exists), a second one, or malformed.
import { isClockBound } from "../clock";
import type { Entry } from "../types";
import { malformed, recordSkip } from "./guards";
import type { CaseState } from "./types";

const ONCE = "a clock is bound by the workbench in a case's first commit, once";

export function applyClock(s: CaseState, entry: Entry): CaseState {
  if (entry.type !== "clock.bound") return s;
  const p = entry.payload as unknown;
  if (!isClockBound(p)) return malformed(s, entry);
  const first = s.meta !== null && s.run.status === "none" && s.plan.current === null && s.drafts.length === 0 && s.published.length === 0 && Object.keys(s.queries).length === 0;
  if (entry.actor.kind !== "system" || !first || s.clock !== undefined) return recordSkip(s, entry, ONCE);
  return { ...s, clock: { mode: "sim", start: p.start, seq: entry.seq } };
}
