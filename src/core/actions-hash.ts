// The hashes that chain an action's case entries (slice 25): the request hash (sha256 of the canonical {id, kind, target, reason}) and the hash of each sign-off's payload. Not browser-safe (it hashes): the fold (src/core/state/actions.ts)
// is, and counts; the writers and verify recompute here and trust no recorded hash.
import { actionPayloadProblem } from "./actions";
import type { ActionEntryType } from "./actions";
import { canonical } from "./canonical";
import type { Json } from "./canonical";
import { sha256Hex } from "./hash";

export const requestHashOf = (r: { id: string; kind: string; target: string; reason: string }): string => sha256Hex(canonical({ id: r.id, kind: r.kind, target: r.target, reason: r.reason } as unknown as Json));
export const signHashOf = (payload: unknown): string => sha256Hex(canonical(payload as Json));

/** The shape problem of a payload, and for a request also whether its request_hash is the hash of what it says. */
export function fullPayloadProblem(type: ActionEntryType, p: unknown): string | null {
  const bad = actionPayloadProblem(type, p);
  if (bad !== null || type !== "action.requested") return bad;
  const q = p as { id: string; kind: string; target: string; reason: string; request_hash: string };
  return requestHashOf(q) === q.request_hash ? null : `${type}'s request_hash is not the hash of its id, kind, target and reason`;
}
