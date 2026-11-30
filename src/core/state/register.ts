// The fold of the two register entries a case holds (slice 21): `register.requested` (by the person, or a persona in a synthetic setup, who passed the publish gate,
// in that gate's own commit) and `register.settled` (the engine's mirror of the entry the register store made). Both optional on the state: a ledger with neither
// folds as it always did. The commit rules (the same commit as gate.signed, gate.passed and decision.recorded; the body equal to the decision) are verify's to recompute.
// The register store's own entries (register.opened, register.entered) are a store's: a case fold ignores them.
import { isRegisterBound, isRegisterSettled, isRequested } from "../registerguards";
import type { BoundPayload, RequestedPayload, SettledPayload } from "../registerguards";
import type { Actor, Entry } from "../types";
import { malformed, recordSkip } from "./guards";
import type { CaseState } from "./types";

export interface RequestedState extends RequestedPayload { seq: number; actor: Actor; settled: { entry: string; head: { seq: number; hash: string }; seq: number } | null }
export interface RegistersState { requested: Record<string, RequestedState>; order: string[]; bound: (BoundPayload & { seq: number }) | null }
const empty = (): RegistersState => ({ requested: {}, order: [], bound: null });
const BY_PERSON = "a register entry is requested at a gate a person passes: by a person, or a persona in a synthetic setup";
const BY_CODE = "a register entry is mirrored by the workbench";
const withR = (s: CaseState, r: RegistersState): CaseState => ({ ...s, registers: r });

export function applyRegisters(s: CaseState, entry: Entry): CaseState {
  const r = s.registers ?? empty();
  switch (entry.type) {
    case "register.requested": {
      const p = entry.payload as unknown;
      if (!isRequested(p)) return malformed(s, entry);
      const persona = entry.actor.kind === "persona";
      if (entry.actor.kind !== "human" && !persona) return recordSkip(s, entry, BY_PERSON);
      if (persona !== (p.simulated === true)) return recordSkip(s, entry, "a request is simulated exactly when a persona made the decision");
      if (Object.hasOwn(r.requested, p.id)) return recordSkip(s, entry, "a request is made once");
      const draft = s.drafts.at(-1)?.hash ?? null;
      const decided = s.org.decisions.at(-1);
      if (draft === null || decided === undefined || decided.draft_hash !== draft || decided.option !== p.option || s.published.some((x) => x.draft_hash === draft)) {
        return recordSkip(s, entry, "a register entry is requested in the commit of the decision that names its option, before the draft is published");
      }
      const requested: RequestedState = { ...(JSON.parse(JSON.stringify(p)) as RequestedPayload), seq: entry.seq, actor: { ...entry.actor } as Actor, settled: null };
      return withR(s, { ...r, requested: { ...r.requested, [p.id]: requested }, order: [...r.order, p.id] });
    }
    case "register.settled": {
      const p = entry.payload as unknown;
      if (!isRegisterSettled(p)) return malformed(s, entry);
      if (entry.actor.kind !== "system") return recordSkip(s, entry, BY_CODE);
      const q = Object.hasOwn(r.requested, p.id) ? r.requested[p.id]! : null;
      if (q === null) return recordSkip(s, entry, "only a request this case made is settled");
      if (q.settled !== null) return recordSkip(s, entry, "a request is settled once");
      const settled: SettledPayload & { seq: number } = { ...p, head: { ...p.head }, seq: entry.seq };
      return withR(s, { ...r, requested: { ...r.requested, [p.id]: { ...q, settled: { entry: settled.entry, head: settled.head, seq: settled.seq } } } });
    }
    case "register.bound": {
      const p = entry.payload as unknown;
      if (!isRegisterBound(p)) return malformed(s, entry);
      if (entry.actor.kind === "agent" || entry.actor.kind === "persona") return recordSkip(s, entry, "a run's register version is bound by a person or the workbench");
      if (s.run.status !== "none" && s.run.status !== "finished") return recordSkip(s, entry, "a run binds its register version when it starts");
      return withR(s, { ...r, bound: { ...(JSON.parse(JSON.stringify(p)) as BoundPayload), seq: entry.seq } });
    }
    default:
      return s;
  }
}
