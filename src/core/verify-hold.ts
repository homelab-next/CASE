// verify for the legal hold (slice 24, src/core/hold.ts; its own commit): every hold entry's payload is exactly its shape, an entry the fold skipped is named, every sign-off is a person who holds the seat or a
// persona in a synthetic setup recorded simulated, a hold on exhibits names exhibits the case registered, and a case with no hold entry prints nothing. Reads the case folder alone.
import { join } from "node:path";
import { holdPayloadProblem, isHoldType } from "./hold";
import { isObj } from "./state/guards";
import { entriesOf, foldOfLedger } from "./verify";
import { orgOfEntry, signOffProblems } from "./verify-evidence";

export interface HoldReport { ok: boolean; checked: boolean; problems: string[] }

export function verifyHolds(caseDir: string): HoldReport {
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  const holds = entries.filter((e) => isHoldType(e.type));
  if (holds.length === 0) return { ok: true, checked: false, problems: [] };
  const problems: string[] = [];
  const state = foldOfLedger(join(caseDir, "ledger.sqlite"));
  const seqs = new Set(holds.map((e) => e.seq));
  for (const e of holds) {
    const why = isObj(e.payload) ? holdPayloadProblem(e.type as never, e.payload) : "the payload is not a mapping";
    if (why !== null) problems.push(`entry ${e.seq}: ${why}`);
  }
  for (const sk of state.skipped) if (seqs.has(sk.seq)) problems.push(`entry ${sk.seq}: the fold skipped this entry: ${sk.reason}`);
  const { orgOf, problem } = orgOfEntry(caseDir, entries);
  if (problem !== null) problems.push(problem);
  const registered = new Set(Object.values(state.evidence?.exhibits ?? {}).map((x) => x.exhibit));
  for (const e of holds) {
    for (const why of signOffProblems(e, orgOf(e))) problems.push(`entry ${e.seq}: ${why}`);
    const p = e.payload as unknown as { scope?: string; ids?: unknown };
    if (e.type === "hold.placed" && p.scope === "exhibit" && Array.isArray(p.ids)) for (const id of p.ids) if (!registered.has(String(id))) problems.push(`entry ${e.seq}: the hold names ${String(id)}, which is no exhibit this case registered`);
  }
  return { ok: problems.length === 0, checked: true, problems };
}

/** No line for a case with no hold; else `hold: ok, ...` or `hold: BROKEN: <the first difference>`. */
export function holdLines(r: HoldReport): string[] {
  if (!r.checked) return [];
  return [r.ok ? "hold: ok, the sign-offs of every hold and release recompute" : `hold: BROKEN: ${r.problems[0] ?? "it differs"}`];
}
