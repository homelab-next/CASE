// The fold of the standing-budget entries (slice 20): `standing.granted` (a person's, in the grantor's ledger), `.bound` (the engine's, in a fired case's first commit),
// `.drew` (a person's acceptance of a plan, in the drawing case), `.settled` (the engine's mirror in the grantor's ledger) and `.revoked` (a person's). All optional on
// the state: a ledger with none folds as it always did. The commit rules (granted and drew in the plan.accepted commit) are verify's to recompute.
import { isBound, isDrew, isGranted, isRevoked, isSettled } from "../standing";
import type { BoundPayload, DrewPayload, GrantedPayload, SettledPayload } from "../standing";
import type { Entry } from "../types";
import { malformed, recordSkip } from "./guards";
import type { CaseState } from "./types";

export interface StandingState {
  granted: (GrantedPayload & { seq: number })[];
  bound: (BoundPayload & { seq: number }) | null;
  drew: (DrewPayload & { seq: number })[];
  settled: (SettledPayload & { seq: number })[];
  revoked: { id: string; reason: string; seq: number }[];
}
const empty = (): StandingState => ({ granted: [], bound: null, drew: [], settled: [], revoked: [] });
const BY_PERSON = "a standing budget is granted and revoked by a person";
const BY_CODE = "a standing budget is bound and settled by the workbench";
const withS = (s: CaseState, t: StandingState): CaseState => ({ ...s, standing: t });

export function applyStanding(s: CaseState, entry: Entry): CaseState {
  const t = s.standing ?? empty();
  switch (entry.type) {
    case "standing.granted": {
      const p = entry.payload as unknown;
      if (!isGranted(p)) return malformed(s, entry);
      if (entry.actor.kind !== "human") return recordSkip(s, entry, BY_PERSON);
      if (t.granted.some((g) => g.id === p.id)) return recordSkip(s, entry, "a plan grants one standing budget");
      return withS(s, { ...t, granted: [...t.granted, { ...p, steps: [...p.steps], seq: entry.seq }] });
    }
    case "standing.bound": {
      const p = entry.payload as unknown;
      if (!isBound(p)) return malformed(s, entry);
      const first = s.meta !== null && s.run.status === "none" && s.plan.current === null && s.drafts.length === 0 && s.published.length === 0 && Object.keys(s.queries).length === 0;
      if (entry.actor.kind !== "system" || !first || t.bound !== null || s.trigger?.fired === null || s.trigger?.fired === undefined) return recordSkip(s, entry, "a grant is bound by the workbench in a fired case's first commit, once");
      return withS(s, { ...t, bound: { grant: { ...p.grant }, terms: { ...p.terms, steps: [...p.terms.steps] }, seq: entry.seq } });
    }
    case "standing.drew": {
      const p = entry.payload as unknown;
      if (!isDrew(p)) return malformed(s, entry);
      if (entry.actor.kind !== "human") return recordSkip(s, entry, BY_PERSON);
      if (t.bound === null || t.bound.grant.id !== p.grant.id || t.bound.grant.case !== p.grant.case) return recordSkip(s, entry, "a draw names the grant this case was bound to");
      if (t.drew.some((d) => d.plan === p.plan)) return recordSkip(s, entry, "a plan draws once");
      return withS(s, { ...t, drew: [...t.drew, { ...p, steps: { ...p.steps }, seq: entry.seq }] });
    }
    case "standing.settled": {
      const p = entry.payload as unknown;
      if (!isSettled(p)) return malformed(s, entry);
      if (entry.actor.kind !== "system") return recordSkip(s, entry, BY_CODE);
      if (!t.granted.some((g) => g.id === p.id)) return recordSkip(s, entry, "a draw is settled in the case that holds its grant");
      if (t.settled.some((x) => x.id === p.id && x.case === p.case && x.plan === p.plan)) return recordSkip(s, entry, "a draw is settled once");
      return withS(s, { ...t, settled: [...t.settled, { ...p, head: { ...p.head }, seq: entry.seq }] });
    }
    case "standing.revoked": {
      const p = entry.payload as unknown;
      if (!isRevoked(p)) return malformed(s, entry);
      if (entry.actor.kind !== "human") return recordSkip(s, entry, BY_PERSON);
      if (!t.granted.some((g) => g.id === p.id)) return recordSkip(s, entry, "only a grant of this case is revoked here");
      if (t.revoked.some((r) => r.id === p.id)) return recordSkip(s, entry, "a grant is revoked once");
      return withS(s, { ...t, revoked: [...t.revoked, { id: p.id, reason: p.reason, seq: entry.seq }] });
    }
    default:
      return s;
  }
}
