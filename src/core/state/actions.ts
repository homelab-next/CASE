// The fold of an action's case-side entries (slice 25, src/core/actions.ts): a person's request, each seat's sign-off, and the one execution. Every entry whose payload is not exactly the shape its type defines,
// or that the rules below refuse (an id out of order, a hash that is not the request's, a second sign-off of a seat or by one signer, a second execution, a ninth request), is skipped with a reason and changes
// nothing. Whether a signer HOLDS the seat, and whether the signs are the quorum the stage's rule asks, are the org's and the stage's, which verify reads again; the fold counts signers. Absent until an
// action entry is applied, so a ledger without one folds as it always did.
import { ACTION_LIMITS, actionPayloadProblem, isActionEntryType, nextRequestId, signHashOf } from "../actions";
import type { ExecutedPayload, RequestedPayload, SignedPayload } from "../actions";
import type { EffectAction } from "../effects";
import type { Signer } from "../org";
import { signerKey } from "../org";
import type { Entry } from "../types";
import { signerOfActor } from "./evidence";
import { recordSkip } from "./guards";
import type { CaseState } from "./types";

export interface ActionSign { seq: number; ts: string; seat: string; signer: Signer; hash: string; simulated?: true }
export interface ActionExecuted { seq: number; ts: string; by: string; payload: ExecutedPayload }
export interface ActionRequestState { id: string; kind: EffectAction; target: string; reason: string; request_hash: string; seq: number; ts: string; by: string }
export interface ActionsState {
  /** Request ids in the order they were made. */
  order: string[];
  requests: Record<string, ActionRequestState>;
  signs: Record<string, ActionSign[]>;
  executed: Record<string, ActionExecuted>;
}
const EMPTY: ActionsState = { order: [], requests: {}, signs: {}, executed: {} };

/** The sign-offs of a request in seat order (the seat ids sorted): the order the execution's `sign_hashes` follow. */
export const signsInSeatOrder = (signs: readonly ActionSign[]): ActionSign[] => [...signs].sort((a, b) => (a.seat < b.seat ? -1 : a.seat > b.seat ? 1 : 0));

export function applyActions(s: CaseState, entry: Entry): CaseState {
  if (!isActionEntryType(entry.type)) return s;
  const skip = (why: string): CaseState => recordSkip(s, entry, why);
  const type = entry.type;
  if (actionPayloadProblem(type, entry.payload) !== null) return skip(`malformed ${type}`);
  const a = s.actions ?? EMPTY;
  const put = (next: ActionsState): CaseState => ({ ...s, actions: next });
  const who = signerOfActor(entry.actor);

  if (type === "action.requested") {
    if (entry.actor.kind !== "human") return skip("an action is requested by a person");
    const p = entry.payload as unknown as RequestedPayload;
    if (a.order.length >= ACTION_LIMITS.per_case) return skip(`a case makes at most ${ACTION_LIMITS.per_case} action requests`);
    if (p.id !== nextRequestId(a.order.length)) return skip(`request ${p.id} is not the next request of the case (${nextRequestId(a.order.length)})`);
    const r: ActionRequestState = { id: p.id, kind: p.kind, target: p.target, reason: p.reason, request_hash: p.request_hash, seq: entry.seq, ts: entry.ts, by: entry.actor.id };
    return put({ ...a, order: [...a.order, p.id], requests: { ...a.requests, [p.id]: r }, signs: { ...a.signs, [p.id]: [] } });
  }
  const p = entry.payload as unknown as SignedPayload & ExecutedPayload;
  const req = Object.hasOwn(a.requests, p.id) ? a.requests[p.id]! : undefined;
  if (req === undefined) return skip(`${type} names ${p.id}, which was never requested`);
  if (p.request_hash !== req.request_hash) return skip(`${type} is for another request hash than ${p.id}'s`);
  if (Object.hasOwn(a.executed, p.id)) return skip(`${p.id} is executed already`);
  if (type === "action.signed") {
    if (who === null) return skip("an action is signed by a person, or by a persona in a synthetic setup");
    const signs = a.signs[p.id]!;
    if (signs.length >= ACTION_LIMITS.signs_per_action) return skip(`an action has at most ${ACTION_LIMITS.signs_per_action} sign-offs`);
    if (signs.some((x) => x.seat === p.seat)) return skip(`the ${p.seat} has signed ${p.id} already`);
    if (signs.some((x) => signerKey(x.signer) === signerKey(who))) return skip("one signer cannot sign two seats of an action");
    const sign: ActionSign = { seq: entry.seq, ts: entry.ts, seat: p.seat, signer: who, hash: signHashOf(entry.payload), ...(p.simulated === true ? { simulated: true as const } : {}) };
    return put({ ...a, signs: { ...a.signs, [p.id]: [...signs, sign] } });
  }
  if (entry.actor.kind !== "human") return skip("an action is executed by a person's command");
  const have = signsInSeatOrder(a.signs[p.id]!).map((x) => x.hash);
  if (have.length === 0) return skip(`${p.id} is executed with no sign-off`);
  if (have.length !== p.sign_hashes.length || have.some((h, i) => h !== p.sign_hashes[i])) return skip(`${p.id}'s sign_hashes are not the hashes of its sign-offs, in seat order`);
  return put({ ...a, executed: { ...a.executed, [p.id]: { seq: entry.seq, ts: entry.ts, by: entry.actor.id, payload: p } } });
}

/**
 * The phase of a card, COMPUTED from the ledger's order (never read from a field): PRE when the card's lookup finished (its `query.result`) before the case's accepted `action.executed` (or the one named by
 * `action`), POST when it finished after it, "none" when the case executed nothing or the card has no finished lookup. A claim by a product or a stage of a phase is ignored.
 */
export function phaseOf(entries: readonly Entry[], state: Readonly<CaseState>, card: string, action?: string): "pre" | "post" | "none" {
  const ex = Object.values(state.actions?.executed ?? {}).filter((x) => x.payload.result === "accepted" && (action === undefined || x.payload.id === action)).sort((x, y) => x.seq - y.seq)[0];
  if (ex === undefined) return "none";
  const c = Object.hasOwn(state.cards, card) ? state.cards[card] : undefined;
  if (c === undefined || c.query === null) return "none";
  const done = entries.find((e) => e.type === "query.result" && (e.payload as { query?: unknown }).query === c.query);
  if (done === undefined) return "none";
  return done.seq < ex.seq ? "pre" : "post";
}
