// The writers of evidence objects (slice 24, src/core/evidence.ts). Each checks what the entry will say, then commits it; verify recomputes the same facts from the case alone. A freeze is signed by two seats
// (the custodian and the authorizer) and takes effect for the runner from the first sign-off; an exhibit is registered from the register's row, verified in code and moved by two-person transfers. A
// person, or a persona the person made act in a synthetic setup, signs; a persona's sign-off is recorded `simulated`. No code path signs for anyone: every function here is called by a person's command.
import { exhibitHash } from "pivot/synth/evidence/exhibit";
import { rowsOfBlob } from "pivot/connectors/rows";
import type { SourceManifest } from "pivot/catalogue/manifests";
import { canonical } from "../core/canonical";
import type { Json } from "../core/canonical";
import { EVIDENCE_LIMITS, FREEZE_KINDS, FREEZE_SEATS, evidencePayloadProblem, lineageProblems, registerRowOf } from "../core/evidence";
import type { FrozenQuery, FrozenSet } from "../core/evidence";
import { expectedItems, frozenSetProblem, makeFrozenSet, rowsHashOf } from "../core/evidence-set";
import { smallOrg, SMALL_ORG_ID, seatsHeld } from "../core/org";
import type { Org } from "../core/org";
import { Refused } from "../core/refused";
import { scopeRefusal } from "../core/scope";
import type { CaseSession } from "../core/session";
import { exhibitKey } from "../core/state/evidence";
import type { Actor, Draft, EntryInput } from "../core/types";
import { scoreOutput } from "../core/score";
import { CUSTODY_CHARS, CUSTODY_MAX } from "../core/state/improve";
import type { AnswerCopy, OutputScore, ProbeOutput } from "../core/state/improve";
import { boundOrg } from "./signoff";

export class EvidenceRefused extends Refused {
  constructor(message: string) {
    super(message);
    this.name = "EvidenceRefused";
  }
}
export const refuse = (why: string): never => { throw new EvidenceRefused(why); };

const ARTIFACT_COLUMNS = ["ts", "host", "kind", "name", "location_class", "account", "detail"];
const orgOf = (session: CaseSession, actor: Actor): Org => boundOrg(session) ?? smallOrg(actor.id);

/**
 * Whether `actor` may sign as `seat` now: a person who holds the seat, or a persona of that seat in a synthetic org, made to act by a person (`played_by`). Throws EvidenceRefused naming the reason; returns the
 * payload fields that say a persona signed.
 */
export function signing(session: CaseSession, actor: Actor, seat: string, at: string, playedBy: string | undefined): { simulated?: true; played_by?: string } {
  const org = orgOf(session, actor);
  if (actor.kind === "human") {
    if (org.id !== SMALL_ORG_ID && !seatsHeld(org, { person: actor.id }, at).some((s) => s.id === seat)) refuse(`${actor.id} does not hold the seat ${seat} at ${at}`);
    return {};
  }
  if (actor.kind === "persona") {
    if (!org.synthetic) refuse(`a persona signs only in a synthetic setup; this case's org (${org.id}) is not synthetic`);
    const persona = org.personas.find((p) => p.id === actor.id);
    if (persona === undefined) refuse(`the persona ${actor.id} is not in the org this case's run bound`);
    else if (persona.seat !== seat || actor.seat !== seat) refuse(`the persona ${actor.id} plays the seat ${persona.seat}, not ${seat}`);
    if (playedBy === undefined || playedBy.trim() === "") refuse("a persona's sign-off names the person who made it act (played_by)");
    return { simulated: true, played_by: playedBy as string };
  }
  return refuse("only a person, or a persona in a synthetic setup, signs");
}
export const isSigner = (actor: Actor): boolean => actor.kind === "human" || actor.kind === "persona";
const writes = (actor: Actor): boolean => actor.kind === "human" || actor.kind === "system";

/** The full columns and rows of a finished query's stored result, read back as verify reads them (the connector's reader, then the rows hash the query recorded); null when they do not read back. */
function rowsOfQuery(session: CaseSession, queryId: string): { columns: string[]; rows: Json[][] } | null {
  const q = session.state.queries[queryId];
  if (q === undefined || q.status !== "done" || q.result === null || q.rows === null) return null;
  const issued = session.entries(q.issued_seq - 1, 1)[0];
  if (issued === undefined || issued.seq !== q.issued_seq || issued.type !== "query.issued") return null;
  try {
    const back = rowsOfBlob({ limits: { max_rows: q.rows } } as unknown as SourceManifest, issued.payload as never, session.blobs.get(q.result.blob), q.rows);
    return back !== null && rowsHashOf(back.columns, back.rows) === q.rows_hash ? back : null;
  } catch {
    return null;
  }
}
const asObjects = (columns: string[], rows: Json[][]): Record<string, Json>[] => rows.map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i]!])));

// ---------- the freeze ----------
export interface FreezeInput { actor: Actor; seat: string; played_by?: string }
export interface FreezeResult { set_hash: string; count: number; complete: boolean }

/** The lookups of the case as a freeze reads them. */
function frozenQueries(session: CaseSession): FrozenQuery[] {
  return Object.values(session.state.queries).map((q) => {
    const issued = session.entries(q.issued_seq - 1, 1)[0];
    const pl = (issued?.type === "query.issued" ? issued.payload : null) as { bound?: Record<string, Json>; window?: { from: string | null; to: string | null } } | null;
    return { id: q.id, card: q.card, source: q.source, pivot: q.pivot, purpose: q.purpose, status: q.status, rows: q.rows, rows_hash: q.rows_hash, ask: { source: q.source, text: q.text, bound: pl?.bound ?? {}, window: pl?.window ?? q.window } };
  });
}

/**
 * One seat's sign-off of the set of cards the case has read. The first builds the set (the cards of the case's finished catalogue lookups, at most 64, every one inside the signed scope) and writes it as one blob;
 * the second, in the other seat by another signer, signs the same set and completes the freeze. From the first sign-off the runner refuses every lookup of the case.
 */
export function freezeEvidence(session: CaseSession, input: FreezeInput): FreezeResult {
  const { actor, seat } = input;
  if (!isSigner(actor)) refuse("only a person, or a persona in a synthetic setup, signs a freeze");
  if (!FREEZE_SEATS.includes(seat)) refuse(`the seat ${seat} is not a freeze seat (${FREEZE_SEATS.join(", ")})`);
  const done = session.state.evidence?.frozen ?? null;
  if (done !== null && done.signs.some((x) => x.seat === seat)) refuse(`the ${seat} has signed this freeze already`);
  const at = session.now();
  const sim = signing(session, actor, seat, at, input.played_by);
  const org = orgOf(session, actor);
  const seatDef = org.seats.find((s) => s.id === seat);
  if (org.id !== SMALL_ORG_ID && seatDef !== undefined && !seatDef.acts_as.includes(FREEZE_KINDS[seat]!)) refuse(`the seat ${seat} does not act as ${FREEZE_KINDS[seat]}`);
  const state = session.state;
  const cur = state.evidence?.frozen ?? null;
  let payload: EntryInput["payload"];
  if (cur === null) {
    // a freeze waits for every lookup of the case: one still running, or one waiting for a person's budget, would finish into a case that asks nothing more
    const flying = Object.values(state.queries).filter((q) => q.status === "running").map((q) => q.id);
    const waiting = Object.values(state.proposals).filter((p) => p.kind === "costly_query" && p.status === "open").map((p) => p.id);
    if (flying.length > 0) return refuse(`${flying.length === 1 ? "a lookup is" : "lookups are"} still running (${flying.slice(0, 5).join(", ")}): a freeze is signed when every lookup of the case has finished`);
    if (waiting.length > 0) return refuse(`a costly lookup waits for a budget (${waiting.slice(0, 5).join(", ")}): a freeze is signed when no lookup of the case is waiting or running; run or reject it first`);
    const scope = state.plan.scope;
    if (scope === undefined || state.plan.status !== "accepted") return refuse("a frozen set reads only inside the scope its plan gate signed, and no plan is signed with one");
    const queries = frozenQueries(session);
    const items = expectedItems(queries);
    if (items.length === 0) return refuse("the case has read nothing to freeze (no finished catalogue lookup made a card)");
    if (items.length > EVIDENCE_LIMITS.items) return refuse(`the case read ${items.length} cards; a frozen set holds at most ${EVIDENCE_LIMITS.items}`);
    for (const it of items) {
      const q = queries.find((x) => x.card === it.card)!;
      const why = scopeRefusal(scope.record, { source: q.source, window: q.ask.window, bound: q.ask.bound, made: 0 });
      if (why !== null) refuse(`the card ${it.card} is outside the signed scope: ${why}`);
    }
    const set = makeFrozenSet(items);
    const blob = session.blobs.put(canonical(set as unknown as Json), "application/json");
    payload = { set_hash: set.set_hash, count: items.length, blob, seat, ...sim };
  } else {
    if (cur.signs.some((x) => x.seat === seat)) return refuse(`the ${seat} has signed this freeze already`);
    const me = actor.kind === "human" ? `person:${actor.id}` : `persona:${actor.id}`;
    if (cur.signs.some((x) => ("person" in x.signer ? `person:${x.signer.person}` : `persona:${x.signer.persona}`) === me)) return refuse("one signer cannot sign both seats of a freeze");
    payload = { set_hash: cur.set_hash, count: cur.count, blob: cur.blob, seat, ...sim };
  }
  const bad = evidencePayloadProblem("evidence.frozen", payload);
  if (bad !== null) return refuse(bad);
  session.commit(() => [{ type: "evidence.frozen", actor, payload } as EntryInput], { at });
  const f = session.state.evidence?.frozen;
  if (f === undefined || f === null) return refuse("the freeze was not accepted into the case record");
  return { set_hash: f.set_hash, count: f.count, complete: f.complete };
}

// ---------- exhibits ----------
export interface RegisterInput { actor: Actor; card: string; exhibit: string; copy: number }
/** Registers a copy of an exhibit from the register's row, which the case read (the card holds it). */
export function registerExhibit(session: CaseSession, input: RegisterInput): { exhibit: string; copy: number } {
  const { actor, card, exhibit, copy } = input;
  if (!writes(actor)) refuse("an exhibit is registered by a person or by code, never by an agent or a persona");
  const state = session.state;
  const c = state.cards[card];
  if (c === undefined) return refuse(`there is no card ${card} in the case`);
  const key = exhibitKey(exhibit, copy);
  if (Object.hasOwn(state.evidence?.exhibits ?? {}, key)) return refuse(`${key} is already registered`);
  const ids = new Set(Object.values(state.evidence?.exhibits ?? {}).map((x) => x.exhibit));
  if (!ids.has(exhibit) && ids.size >= EVIDENCE_LIMITS.exhibits) return refuse(`a case holds at most ${EVIDENCE_LIMITS.exhibits} exhibits`);
  const back = c.query === null ? null : rowsOfQuery(session, c.query);
  const rows = asObjects(back?.columns ?? c.columns, back?.rows ?? c.rows);
  const found = registerRowOf(rows, exhibit, copy);
  if (!("row" in found)) return refuse(`the register's card ${card} has no row for ${exhibit} copy ${copy}${found.why === "" ? "" : `: ${found.why}`}`);
  const row = found.row;
  const q = c.query === null ? undefined : state.queries[c.query];
  const host = q?.value;
  if (typeof host !== "string" || host === "") return refuse(`the register's card ${card} was not read for one host (its lookup is bound to no host)`);
  const payload = { exhibit, copy, host, claimed_hash: row.claimed_hash, bytes: row.bytes, condition: row.condition, card };
  const bad = evidencePayloadProblem("exhibit.registered", payload);
  if (bad !== null) return refuse(`the register's row cannot be registered: ${bad}`);
  session.commit(() => [{ type: "exhibit.registered", actor, payload } as EntryInput]);
  return { exhibit, copy };
}

export interface VerifyInput { actor: Actor; exhibit: string; copy: number; card: string }
/** Verifies a registered copy in code: PATH's exhibitHash over the host's artifact rows the card holds, compared with the claimed hash. A copy that differs is recorded match:false. */
export function verifyExhibit(session: CaseSession, input: VerifyInput): { computed_hash: string; match: boolean; rows: number } {
  const { actor, exhibit, copy, card } = input;
  if (!writes(actor)) refuse("an exhibit is verified by a person or by code, never by an agent or a persona");
  const state = session.state;
  const key = exhibitKey(exhibit, copy);
  const x = state.evidence?.exhibits[key];
  if (x === undefined) return refuse(`${key} is not registered`);
  if (x.verified !== null) return refuse(`${key} is already verified`);
  const c = state.cards[card];
  if (c === undefined) return refuse(`there is no card ${card} in the case`);
  const back = c.query === null ? null : rowsOfQuery(session, c.query);
  if (back === null) return refuse(`the rows of the card ${card} cannot be read back from the stored result`);
  if (!ARTIFACT_COLUMNS.every((k) => back.columns.includes(k))) return refuse(`the card ${card} does not hold a host's artifact rows (${ARTIFACT_COLUMNS.join(", ")})`);
  const objs = asObjects(back.columns, back.rows);
  if (objs.some((r) => r.host !== x.host)) return refuse(`the card ${card} holds another host's rows than ${x.host}`);
  const computed = exhibitHash(objs as never);
  const payload = { exhibit, copy, computed_hash: computed, match: computed === x.claimed_hash, card, rows: back.rows.length };
  const bad = evidencePayloadProblem("exhibit.verified", payload);
  if (bad !== null) return refuse(bad);
  session.commit(() => [{ type: "exhibit.verified", actor, payload } as EntryInput]);
  return { computed_hash: computed, match: payload.match, rows: payload.rows };
}

export interface TransferInput { actor: Actor; exhibit: string; copy: number; to: string; seat: string; terms: string; from?: string; played_by?: string }
/**
 * One seat's sign-off of the next transfer of an exhibit's copy. The first sign-off of a transfer names it (from the holder, to a seat, on terms); the second, by the other seat and another signer, signs the same
 * transfer, and the copy moves. At most 8 transfers of an exhibit.
 */
export function transferExhibit(session: CaseSession, input: TransferInput): { n: number; complete: boolean } {
  const { actor, exhibit, copy, to, seat, terms } = input;
  if (!isSigner(actor)) refuse("only a person, or a persona in a synthetic setup, signs a transfer");
  const state = session.state;
  const key = exhibitKey(exhibit, copy);
  const x = state.evidence?.exhibits[key];
  if (x === undefined) return refuse(`${key} is not registered`);
  const open = x.transfers.find((t) => !t.complete);
  const n = open?.n ?? x.transfers.length + 1;
  const from = open?.from ?? input.from ?? x.holder;
  if (open === undefined && from !== x.holder) return refuse(`${key} is held by ${x.holder}: a transfer goes from the holder`);
  if (open !== undefined && (open.to !== to || open.terms !== terms || (input.from !== undefined && input.from !== open.from))) return refuse(`transfer ${n} of ${key} was begun on other terms (from, to or terms differ)`);
  const at = session.now();
  const payloadBase = { exhibit, copy, n, from, to, terms, seat };
  const bad = evidencePayloadProblem("exhibit.transferred", payloadBase);
  if (bad !== null) return refuse(bad);
  const sim = signing(session, actor, seat, at, input.played_by);
  if (open !== undefined) {
    if (open.signs.some((s) => s.seat === seat)) return refuse(`the ${seat} has signed transfer ${n} of ${key} already`);
    const me = actor.kind === "human" ? `person:${actor.id}` : `persona:${actor.id}`;
    if (open.signs.some((s) => ("person" in s.signer ? `person:${s.signer.person}` : `persona:${s.signer.persona}`) === me)) return refuse("one signer cannot sign both seats of a transfer");
  }
  const payload = { ...payloadBase, ...sim };
  session.commit(() => [{ type: "exhibit.transferred", actor, payload } as EntryInput], { at });
  const done = session.state.evidence?.exhibits[key]?.transfers.find((t) => t.n === n);
  if (done === undefined) return refuse("the transfer was not accepted into the case record");
  return { n, complete: done.complete };
}

// ---------- the publish check ----------
/** The cards of the frozen set, read from its blob; null when the freeze is complete and the blob cannot be read. An empty set when no freeze is complete. */
export function frozenCardsOf(session: CaseSession): Set<string> | null {
  const f = session.state.evidence?.frozen;
  if (f === undefined || f === null || !f.complete) return new Set();
  try {
    const raw = JSON.parse(session.blobs.text(f.blob.blob)) as unknown;
    return frozenSetProblem(raw) === null ? new Set((raw as FrozenSet).items.map((i) => i.card)) : null;
  } catch {
    return null;
  }
}
/** Why a draft may not be published for the evidence it rests on (lineageProblems: the frozen set and the custody chain), as one sentence naming the cards; null when it may. */
export function evidenceProblem(session: CaseSession, draft: Draft): string | null {
  const why = lineageProblems(session.state as never, { draft, frozenCards: frozenCardsOf(session) });
  return why.length === 0 ? null : why.join("; ");
}

// ---------- the Judge's custody hard-fail (slice 24, task 5) ----------
/** The custody problems of one draft's evidence (the very function verify and the publish check read), bounded to what an output carries: at most 16 sentences of at most 300 characters. [] when the chain holds. */
export function custodyOf(session: CaseSession, draft: Draft): string[] {
  return lineageProblems(session.state as never, { draft, frozenCards: frozenCardsOf(session) }).slice(0, CUSTODY_MAX).map((c) => (c.length > CUSTODY_CHARS ? `${c.slice(0, CUSTODY_CHARS - 3)}...` : c));
}
/** The output the Judge scores for a matter's draft: the draft's product, and the custody problems its ledger shows (a ledger fact, never truth). */
export function matterOutput(session: CaseSession, draft: Draft): ProbeOutput {
  const custody = custodyOf(session, draft);
  return {
    format: 1, outcome: "drafted", reason: "", draft_hash: draft.hash, product: draft.product, stats: { lookups: Object.keys(session.state.queries).length, tokens: 0, model_calls: 0, stages: [] },
    ...(custody.length === 0 ? {} : { custody }),
  };
}
/** A matter's draft scored against a known answer: 0 with the reason `custody` when its evidence breaks the chain, else the parts' score. */
export function scoreMatter(session: CaseSession, draft: Draft, answer: AnswerCopy, scale: readonly string[]): OutputScore {
  return scoreOutput({ probe: session.id, candidate: "matter", task: session.id }, matterOutput(session, draft), answer, scale);
}
