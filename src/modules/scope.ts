// The scope of an inquiry at the plan gate (slice 23, ruling R5): whether the case's loop requires one, what it signed, and the runner's refusal. The pure rule is src/core/scope.ts's, the one
// verify applies again. This is about what a CASE may query; nothing here reads who is asking.
import { parseJson } from "../core/canonical";
import type { Json } from "../core/canonical";
import { canonical } from "../core/canonical";
import { sha256Hex } from "../core/hash";
import type { CaseSession } from "../core/session";
import type { CaseState } from "../core/state";
import { NO_SCOPE, scopeRefusal } from "../core/scope";
import type { ScopeRecord } from "../core/scope";

/** True when the loop the case's run is bound to declared `scope: required` (read from the lock the run bound, a blob of the case). */
export function scopeRequired(session: Pick<CaseSession, "state" | "blobs">): boolean {
  const bound = session.state.loop.bound;
  if (bound === null) return false;
  try {
    const parsed = parseJson(session.blobs.text(bound.lock.blob));
    return parsed !== null && typeof parsed.value === "object" && parsed.value !== null && (parsed.value as { scope?: unknown }).scope === "required";
  } catch {
    return false;
  }
}

/** The sha256 of a record's canonical form: what plan.accepted records beside it. */
export const scopeHashOf = (record: ScopeRecord): string => sha256Hex(canonical(record as unknown as Json));

/** The sentence that refuses this lookup for a case whose loop requires a scope, or null (also for a case whose loop requires none). */
export function runnerScopeRefusal(session: Pick<CaseSession, "state" | "blobs">, ask: { source: string; window: { from: string | null; to: string | null }; value: string | null }): string | null {
  if (!scopeRequired(session)) return null;
  const state = session.state as Readonly<CaseState>;
  const signed = state.plan.scope;
  if (signed === undefined || state.plan.status !== "accepted") return NO_SCOPE;
  return scopeRefusal(signed.record, { ...ask, made: Object.keys(state.queries).length });
}
