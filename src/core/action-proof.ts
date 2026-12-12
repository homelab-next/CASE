// The case-side proof of an action (review fix): ONE recomputation of what lets an execution stand, used by the live execute command (before the connector is asked), by start-up recovery (before an execution a stop
// cut short is entered in the store or applied to the world) and by verify, so the three cannot diverge. From the case's entries and its blobs alone, trusting no recorded hash: the request is in the ledger and its hash is
// recomputed; each approval is the request's, written after it by a person who holds the seat (or a persona of that seat in a synthetic org, simulated), once per seat and once per signer; the rule is recomputed from the loop
// and the org the run bound (never read from the entry): one signer from each of its seat kinds (each_seat), as many approvals as it has seats; the execution's sign_hashes are the recomputed hashes in seat order; its
// instant is not before the request or an approval; it comes after no freeze; its target is spelled exactly and inside the scope signed before the request. It reads no store and no truth.
import { parseYamlBounded } from "./yaml-guard";
import { isActionEntryType, targetSpellingProblem, TARGET_TYPE } from "./actions";
import { fullPayloadProblem, signHashOf } from "./actions-hash";
import { eachSeatProblem, executeRule, qualifies, signerId, signerKey, SMALL_ORG_ID, sodVerdict } from "./org";
import type { EffectiveRule, Org, Signer, SodContext } from "./org";
import type { ScopeRecord } from "./scope";
import { fold, sodContextOf } from "./state";
import { isObj, isStr } from "./state/guards";
import type { Entry } from "./types";
import { canonical } from "./canonical";
import type { Json } from "./canonical";
import { GENESIS } from "./hash";
import { checkRow, entryHash } from "./ledger";
import type { LedgerRow } from "./ledger";
import { blobOf, entriesOf, loopsOfRuns } from "./verify";
import { join } from "node:path";
import { orgOfEntry, signOffProblems } from "./verify-evidence";

export interface ProofProblem { seq: number; why: string }
/** What the execution to be proven is: an entry already written (its payload's hashes are compared), or the one about to be (no payload yet; `seq` is the next). */
export interface ExecutionAt { seq: number; ts: string; actor: { kind: string; id?: string }; request_hash?: string; sign_hashes?: readonly string[] }

/** The execute stage's body as the run's lock names it (its bytes kept in the case), or a sentence. */
function executeStageOf(caseDir: string, lock: unknown): { id: string; body: Record<string, unknown> } | string {
  const items = isObj(lock) && Array.isArray(lock.items) ? lock.items : null;
  if (items === null) return "the lock its run bound is missing or is not a lock";
  const found: { id: string; body: Record<string, unknown> }[] = [];
  for (const it of items) {
    if (!isObj(it) || it.kind !== "stage" || !isStr(it.id) || !isStr(it.hash)) continue;
    const bytes = blobOf(caseDir, { blob: it.hash });
    if (bytes === null) continue;
    let body: unknown = null;
    try { body = parseYamlBounded(new TextDecoder().decode(bytes)); } catch { body = null; }
    if (isObj(body) && body.role === "execute") found.push({ id: it.id, body });
  }
  if (found.length === 0) return "the lock its run bound names no execute stage whose manifest the case keeps";
  if (found.length > 1) return "the lock its run bound names more than one execute stage";
  return found[0]!;
}

/** The scope signed before `seq`, as the plan gate recorded it; null when none. */
function scopeBefore(entries: readonly Entry[], seq: number): ScopeRecord | null {
  let scope: ScopeRecord | null = null;
  for (const e of entries) {
    if (e.seq >= seq) break;
    if (e.type === "plan.proposed") scope = null;
    if (e.type === "plan.accepted" && isObj(e.payload)) scope = isObj(e.payload.scope) ? (e.payload.scope as unknown as ScopeRecord) : null;
  }
  return scope;
}

const signerOf = (e: Entry): Signer => (e.actor.kind === "persona" ? { persona: (e.actor as { id: string }).id } : { person: (e.actor as { id: string }).id });
const seatOf = (e: Entry): string => (e.payload as unknown as { seat: string }).seat;
const idOf = (e: Entry): unknown => (e.payload as { id?: unknown }).id;

/** Look-alike letters (Cyrillic and Greek) read as the Latin letter they imitate, for comparing who is who. */
const LOOK_ALIKE: Readonly<Record<string, string>> = { "\u0430": "a", "\u0435": "e", "\u043e": "o", "\u0440": "p", "\u0441": "c", "\u0445": "x", "\u0443": "y", "\u0456": "i", "\u0458": "j", "\u0455": "s", "\u03bf": "o", "\u03b1": "a", "\u03b5": "e", "\u03b9": "i", "\u03ba": "k", "\u03bd": "v", "\u03c1": "p", "\u03c4": "t", "\u03c5": "u", "\u03c7": "x" };
/** An id as a person would read it: width and compatibility forms folded, lower case, no spaces or invisible characters, look-alike letters as the Latin letter. Only for asking whether two spellings are one signer. */
export const canonicalId = (id: string): string => [...id.normalize("NFKC").toLowerCase()].filter((ch) => !/[\s\p{Cf}\p{Cc}]/u.test(ch)).map((ch) => LOOK_ALIKE[ch] ?? ch).join("");

/**
 * The separation of duties the execute rule declares (`sod`: not-requester, not-author, not-same-team, as every gate's), for one approval of `id` by `signer` at `at`, from the entries before `beforeSeq`; a sentence or null.
 * The requester is whoever wrote `action.requested` for `id`; the authors are the case's (sodContextOf, the plan gate's signers among them). A persona is judged as itself and as the person who made it act (`played_by`);
 * a signer whose id reads as the requester's or an author's (case, padding, width, a look-alike letter) is that one. No clause, no check.
 */
export function actionSodProblem(org: Org, rule: EffectiveRule, entries: readonly Entry[], id: string, signer: Signer, playedBy: string | null, at: string, beforeSeq: number): string | null {
  if (rule.sod.length === 0) return null;
  const req = entries.find((x) => x.type === "action.requested" && x.seq < beforeSeq && isObj(x.payload) && x.payload.id === id && (x.actor.kind === "human"));
  if (req === undefined) return null;
  const base = sodContextOf(entries, beforeSeq);
  const variants: { who: Signer; via: string }[] = [{ who: signer, via: "" }, ...(playedBy === null ? [] : [{ who: { person: playedBy } as Signer, via: ` (${signerId(signer)} is played by ${playedBy})` }])];
  for (const v of variants) {
    const mine = canonicalId(signerId(v.who));
    const as = (s: Signer): Signer => (canonicalId(signerId(s)) === mine ? v.who : s);
    const ctx: SodContext = { requester: as({ person: (req.actor as { id: string }).id }), requested_at: req.ts, authors: base.authors.map((a) => ({ signer: as(a.signer), at: a.at })) };
    const verdict = sodVerdict(org, rule, v.who, at, ctx);
    if ("problem" in verdict) return `${verdict.problem.replace(/^separation of duties: /, `separation of duties: ${id}'s `)}${v.via}`;
  }
  return null;
}

/** The first fault of the hash chain over `entries` (which must start at entry 1): the seq it is at and a sentence; null when every row is the chain's (the ledger's own row check, entry by entry, from the genesis). O(entries). */
export function chainFault(entries: readonly Entry[]): { seq: number; why: string } | null {
  let prevSeq = 0, prevHash = GENESIS;
  for (const e of entries) {
    let fault: string | null;
    try {
      const row: LedgerRow = { seq: e.seq, ts: e.ts, actor: canonical(e.actor as unknown as Json), type: e.type as string, payload: canonical(e.payload as unknown as Json), cause: e.cause ?? null, run: e.run ?? null, stage: e.stage ?? null, job: e.job ?? null, prev_hash: e.prev_hash, hash: e.hash };
      fault = checkRow(row, e.case, prevSeq, prevHash);
    } catch { fault = "hash_mismatch"; }
    if (fault !== null) return { seq: e.seq, why: `the case's ledger chain is broken at entry ${e.seq} (${fault.replace(/_/g, " ")}): a proof rests only on a chain-verified prefix` };
    prevSeq = e.seq;
    prevHash = e.hash;
  }
  return null;
}

export interface ProofContext {
  entries: readonly Entry[];
  /** The first fault of the chain over the entries the proof reads (from entry 1), or null. */
  chain: { seq: number; why: string } | null;
  signed: Entry[];
  /** A sentence when the org of a run cannot be read. */
  orgProblem: string | null;
  orgOf: (e: Entry) => Org | null;
  /** The rule as the run bound it, at an entry: from the loop and the org the run bound, or a sentence. */
  ruleAt: (e: Entry) => { rule: EffectiveRule; org: Org } | string;
  state: ReturnType<typeof fold>;
}

export function proofContext(caseDir: string, entries: readonly Entry[], chain: { seq: number; why: string } | null | undefined = undefined): ProofContext {
  const { orgOf, problem } = orgOfEntry(caseDir, entries);
  const loops = (() => { try { return loopsOfRuns(caseDir, entries); } catch { return new Map<number, { loop: string; lock: unknown }>(); } })();
  const runStarts = entries.filter((e) => e.type === "run.started").map((e) => e.seq);
  const ruleAt = (e: Entry): { rule: EffectiveRule; org: Org } | string => {
    const org = orgOf(e);
    if (org === null) return "no org was bound to read the rule from";
    const at = runStarts.filter((s) => s < e.seq).pop();
    const bound = at === undefined ? undefined : loops.get(at);
    if (bound === undefined) return "no loop was bound to read the execute stage from";
    const st = executeStageOf(caseDir, bound.lock);
    if (typeof st === "string") return st;
    const r = executeRule({ signers: st.body.signers as never }, org.id === SMALL_ORG_ID ? null : org, bound.loop, st.id);
    return "problem" in r ? r.problem : { rule: r, org };
  };
  return { entries, chain: chain === undefined ? chainFault(entries) : chain, signed: entries.filter((e) => e.type === "action.signed" && isObj(e.payload)), orgProblem: problem, orgOf, ruleAt, state: fold(entries as Entry[]) };
}

/** The context as it stood before entry `seq`: the entries below it, their approvals and their fold. The org and loop readers are the whole context's (each looks only at entries before the entry it is asked about). */
function prefixOf(ctx: ProofContext, seq: number): ProofContext {
  const entries = ctx.entries.filter((e) => e.seq < seq);
  if (entries.length === ctx.entries.length) return ctx;
  return { ...ctx, entries, signed: ctx.signed.filter((e) => e.seq < seq), state: fold(entries as Entry[]) };
}

/** What is wrong with one approval, alone and with the approvals of its request up to it: the request's, held to the org and the rule as bound, each seat and each signer once. */
export function signProblems(ctx: ProofContext, e: Entry): ProofProblem[] {
  const out: ProofProblem[] = [];
  const bad = (why: string): void => { out.push({ seq: e.seq, why }); };
  for (const why of signOffProblems(e, ctx.orgOf(e))) bad(why);
  const p = e.payload as unknown as { id: string; seat: string; request_hash: string };
  const r = Object.hasOwn(ctx.state.actions?.requests ?? {}, p.id) ? ctx.state.actions!.requests[p.id] : undefined;
  if (r === undefined) bad(`an approval of ${p.id}, which was never requested`);
  else if (p.request_hash !== r.request_hash) bad(`the approval is for another request hash than ${p.id}'s`);
  else if (e.seq < r.seq) bad(`the approval comes before the request ${p.id}`);
  const got = ctx.ruleAt(e);
  if (typeof got === "string") { bad(got); return out; }
  const who: Signer | null = e.actor.kind === "human" ? { person: e.actor.id } : e.actor.kind === "persona" ? { persona: (e.actor as { id: string }).id } : null;
  if (who === null) return out;
  if (got.org.id !== SMALL_ORG_ID) { const q = qualifies(got.org, got.rule, who, p.seat, e.ts); if (q !== null) bad(q); }
  // the signers of one request, one from each seat kind, none twice (each_seat), as of this approval
  const mine = ctx.signed.filter((x) => x.seq <= e.seq && idOf(x) === p.id).map((x) => ({ signer: signerOf(x), seat: seatOf(x) }));
  const sod = actionSodProblem(got.org, got.rule, ctx.entries, p.id, who, isStr((e.payload as { played_by?: unknown }).played_by) ? (e.payload as unknown as { played_by: string }).played_by : null, e.ts, e.seq);
  if (sod !== null) bad(sod);
  const each = eachSeatProblem(got.org, got.rule, mine);
  if (each !== null) bad(each);
  if (new Set(mine.map((m) => signerKey(m.signer))).size !== mine.length) bad("one signer approved two seats of one action");
  return out;
}

/** Everything that must hold for `id` to be executed at `at`: the request, every approval before it, the quorum the rule asks, the hashes, the instants, the freeze, the target. Empty when the execution stands. */
export function executionProblems(whole: ProofContext, id: string, at: ExecutionAt): ProofProblem[] {
  const out: ProofProblem[] = [];
  const bad = (why: string): void => { out.push({ seq: at.seq, why }); };
  // PREFIX ONLY: an execution is judged from the entries BEFORE its own sequence number, never from one written after it. The ledger is append-only, so what is before is fixed for good: nothing appended later, by any
  // process, can change the verdict of an execution already recorded (no gap between a check and what is done on it). An entry after it is judged on its own (verify flags an approval written after the execution).
  const ctx = prefixOf(whole, at.seq);
  const { entries } = ctx;
  if (ctx.chain !== null && ctx.chain.seq <= at.seq) { bad(ctx.chain.why); return out; }
  if (at.actor.kind !== "human") bad("an action is executed by a person");
  const r = Object.hasOwn(ctx.state.actions?.requests ?? {}, id) ? ctx.state.actions!.requests[id] : undefined;
  if (r === undefined) { bad(`${id} is executed and was never requested`); return out; }
  const requested = entries.find((e) => e.seq === r.seq);
  if (requested === undefined || !isObj(requested.payload) || fullPayloadProblem("action.requested", requested.payload) !== null) bad(`the request ${id} is not a well-formed request`);
  if (at.request_hash !== undefined && at.request_hash !== r.request_hash) bad(`the execution is for another request hash than ${id}'s`);
  const before = ctx.signed.filter((x) => x.seq < at.seq && idOf(x) === id);
  for (const x of before) {
    const why = fullPayloadProblem("action.signed", x.payload as never);
    if (why !== null) bad(`the approval at entry ${x.seq}: ${why}`);
    for (const pr of signProblems(ctx, x)) out.push(pr);
  }
  // the approvals before it, recomputed from the entries themselves: each payload hashed here, in seat order
  const ordered = [...before].sort((x, y) => (seatOf(x) < seatOf(y) ? -1 : seatOf(x) > seatOf(y) ? 1 : 0)).map((x) => ({ seat: seatOf(x), signer: signerOf(x), hash: signHashOf(x.payload) }));
  if (at.sign_hashes !== undefined) {
    const want = ordered.map((x) => x.hash);
    if (want.length !== at.sign_hashes.length || want.some((h, i) => h !== at.sign_hashes![i])) bad("sign_hashes are not the hashes of the approvals before this execution, recomputed, in seat order");
  }
  const got = ctx.ruleAt({ seq: at.seq, type: "action.executed", actor: at.actor, ts: at.ts, payload: {} } as unknown as Entry);
  if (typeof got === "string") bad(got);
  else {
    const need = got.rule.seats.length;
    if (ordered.length < need) bad(`${id} is executed with ${ordered.length} approval${ordered.length === 1 ? "" : "s"} of the ${need} its rule needs (${got.rule.seats.join(", ")}), one signer from each seat`);
    const each = eachSeatProblem(got.org, got.rule, ordered.map((x) => ({ signer: x.signer, seat: x.seat })));
    if (each !== null) bad(each);
  }
  if (before.some((x) => x.ts > at.ts) || at.ts < r.ts) bad("the execution's instant is before the request or an approval it rests on");
  const freeze = entries.find((e) => e.type === "evidence.frozen");
  if (freeze !== undefined && freeze.seq < at.seq) bad(`an execution after the evidence freeze (first signed at entry ${freeze.seq}): a frozen matter changes nothing`);
  if (ctx.state.clock === undefined) bad("an action in a case that does not run on a simulated clock");
  const spelled = targetSpellingProblem(r.kind, r.target);
  if (spelled !== null) bad(spelled);
  const scope = scopeBefore(entries, r.seq);
  if (scope !== null && !(TARGET_TYPE[r.kind] === "host" ? scope.hosts : scope.accounts).includes(r.target)) bad(`${JSON.stringify(r.target)} is outside the scope signed before the request`);
  return out;
}

/** The first sentence that says an accepted execution of the case at `seq` does not stand, or null; the shared check at an entry already written. */
export function storedExecutionProblem(caseDir: string, entries: readonly Entry[], seq: number): string | null {
  const e = entries.find((x) => x.seq === seq);
  if (e === undefined || e.type !== "action.executed" || !isObj(e.payload)) return `no action.executed at entry ${seq}`;
  if (!isActionEntryType(e.type) || fullPayloadProblem("action.executed", e.payload) !== null) return `entry ${seq} is not a well-formed action.executed`;
  const p = e.payload as unknown as { id: string; request_hash: string; sign_hashes: string[] };
  // the proof reads the prefix only: the entries before this one (see executionProblems)
  // ... and over a chain-verified one: the hash chain is recomputed from entry 1 through the execution's own entry
  const ctx = proofContext(caseDir, entries.filter((x) => x.seq < e.seq), chainFault(entries.filter((x) => x.seq <= e.seq)));
  const found = executionProblems(ctx, p.id, { seq: e.seq, ts: e.ts, actor: e.actor, request_hash: p.request_hash, sign_hashes: p.sign_hashes });
  const first = found[0];
  return ctx.chain !== null ? ctx.chain.why : ctx.orgProblem !== null ? ctx.orgProblem : first === undefined ? null : `entry ${first.seq}: ${first.why}`;
}

/**
 * Why the execution a store entry names is not a source of it, read from the case's ledger on disk NOW (read-only, never a session's cached state): the entry is there with the hash the store names (recomputed, not the recorded one);
 * it is an `action.executed`; the case's own fold holds it as the accepted execution of that request (a later duplicate the fold skipped is none); its request is of the same kind and target; its instant and person are the entry's;
 * and the shared proof holds (storedExecutionProblem: the request, every approval, the quorum the rule asks, the hashes). A sentence, or null.
 */
export function executionSourceProblem(caseDir: string, source: { seq: number; hash: string }, req: { kind: string; target: string; at: string; actor: string }): string | null {
  let entries: Entry[];
  try { entries = entriesOf(join(caseDir, "ledger.sqlite")); } catch { return "the source case's ledger cannot be read"; }
  // the verdict is a function of a chain-verified prefix: the hash chain recomputed from entry 1 through the execution, before anything is read from it
  const broken = chainFault(entries.filter((x) => x.seq <= source.seq));
  if (broken !== null) return broken.why;
  const e = entries.find((x) => x.seq === source.seq);
  if (e === undefined || e.type !== "action.executed") return `the case holds no action.executed at entry ${source.seq}`;
  if (e.hash !== source.hash || entryHash({ ...e, prev_hash: e.prev_hash }) !== source.hash) return `the case's entry ${source.seq} does not have the hash the store names`;
  // the case as it stood at the execution (the entries up to it): what is written after it cannot change what it was
  const state = fold(entries.filter((y) => y.seq <= source.seq) as Entry[]);
  const x = Object.values(state.actions?.executed ?? {}).find((y) => y.seq === source.seq);
  const r = x === undefined ? undefined : state.actions!.requests[x.payload.id];
  if (x === undefined || r === undefined || x.payload.result !== "accepted") return `entry ${source.seq} is not the case's accepted execution of an action (its fold holds none there: a later duplicate or a refused one)`;
  if (r.kind !== req.kind || r.target !== req.target) return "the case's accepted execution there is of another kind or target";
  if (e.ts !== req.at || (e.actor as { id?: string }).id !== req.actor) return "the entry's instant or person is not its source execution's";
  return storedExecutionProblem(caseDir, entries, source.seq);
}
