// verify for actions (slice 25, task 4): from the case folder alone (and, when it is beside the cases or named, the action store) it recomputes what the writers recorded, trusting no recorded hash. Every payload is exactly the
// shape its type defines (ids `A-` and four digits, the exact kinds and spellings, no extra key); the request hash and each sign-off's hash are recomputed; the signers are held to the bound org (a person holds the seat, a persona
// signs only in a synthetic org, simulated, in its own seat) and to the execute stage's rule as the run bound it (each_seat, one signer from each seat kind, none twice); an execution comes after the last approval by sequence, names the
// connector `simulator`, and its before and after are the fold of the store; every `query.issued` of an effects case carries the world head it saw, a prefix of the store; no entry follows a freeze; the store's mirror of each execution
// is joined to its case entry and back. A case with no action entry and no world head is not checked and prints nothing. It reads no truth: whether an action TOOK is the Judge's (`synth effects check`), not verify's.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isActionEntryType, isWorld, targetStateAfter, targetStateBefore, TARGET_TYPE } from "./actions";
import { fullPayloadProblem, signHashOf } from "./actions-hash";
import type { ExecutedPayload, RequestedPayload } from "./actions";
import { foldActions, ACTIONS_CHAIN } from "./actstore";
import { GENESIS } from "./hash";
import { eachSeatProblem, executeRule, qualifies, signerKey, SMALL_ORG_ID } from "./org";
import type { EffectiveRule, Org, Signer } from "./org";
import type { ScopeRecord } from "./scope";
import { fold } from "./state";
import { isObj, isStr } from "./state/guards";
import type { Entry } from "./types";
import { executionProblems, proofContext, signProblems, storedExecutionProblem } from "./action-proof";
import { entriesOf, verifyLedger, foldOfLedger } from "./verify";

export interface ActionsReport { ok: boolean; checked: boolean; problems: string[]; notChecked: string[] }
export interface Inventory { hosts: ReadonlySet<string>; accounts: ReadonlySet<string> }
export interface ActionsOptions { /** The action store's folder, when it is to be read. */ store?: string | null; strict?: boolean; /** The public inventory (names the lake's assets hold), when it is to be read. */ inventory?: Inventory | null }

const NO_STORE = "the action store is not loaded";
const headOf = (entries: readonly Entry[], seq: number): string | null => (seq === 0 ? GENESIS : entries.find((e) => e.seq === seq)?.hash ?? null);

export function verifyActions(caseDir: string, opts: ActionsOptions = {}): ActionsReport {
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  const acts = entries.filter((e) => isActionEntryType(e.type));
  const worldQueries = entries.filter((e) => e.type === "query.issued" && isObj(e.payload) && Object.hasOwn(e.payload, "world"));
  const state = foldOfLedger(join(caseDir, "ledger.sqlite"));
  const verifications = state.published.flatMap((p) => { const d = state.drafts.find((x) => x.hash === p.draft_hash); return d !== undefined && d.product.variant === "verification" ? [{ n: p.n, product: d.product }] : []; });
  if (acts.length === 0 && worldQueries.length === 0 && verifications.length === 0) return { ok: true, checked: false, problems: [], notChecked: [] };
  const problems: string[] = [], notChecked: string[] = [];
  const bad = (e: Entry, why: string): void => { problems.push(`entry ${e.seq}: ${why}`); };
  const caseId = entries[0]?.case ?? "";

  // ---- shapes, ids, hashes ----
  for (const e of acts) {
    const why = isObj(e.payload) ? fullPayloadProblem(e.type as never, e.payload) : "the payload is not a mapping";
    if (why !== null) bad(e, why);
  }
  const actSeqs = new Set(acts.map((e) => e.seq));
  for (const sk of state.skipped) if (actSeqs.has(sk.seq)) bad(entries.find((x) => x.seq === sk.seq)!, `the fold skipped this entry: ${sk.reason}`);
  const requested = acts.filter((e) => e.type === "action.requested");
  const ids = requested.map((e) => (e.payload as { id?: unknown }).id);
  ids.forEach((id, i) => { if (ids.indexOf(id) !== i) bad(requested[i]!, `the request id ${String(id)} is used twice`); });
  const executes = acts.filter((e) => e.type === "action.executed");
  // an approval of a request written after the request's execution is ignored by the proof (which reads only what is before the execution) and flagged here, on its own entry
  for (const e of acts) {
    if (e.type !== "action.signed" || !isObj(e.payload)) continue;
    const id = (e.payload as { id?: unknown }).id;
    const done = executes.find((x) => isObj(x.payload) && (x.payload as { id?: unknown }).id === id && x.seq < e.seq);
    if (done !== undefined) bad(e, `an approval of ${String(id)} written after its execution (entry ${done.seq}): the proof ignores it`);
  }
  executes.forEach((e, i) => { const id = (e.payload as { id?: unknown }).id; if (executes.findIndex((x) => (x.payload as { id?: unknown }).id === id) !== i) bad(e, `${String(id)} is executed twice`); });
  // a person writes a request and an execution; a person or a persona an approval; nothing else
  for (const e of acts) {
    const k = e.actor?.kind;
    if (e.type === "action.signed" ? k !== "human" && k !== "persona" : k !== "human") bad(e, `${e.type} is not written by ${k === undefined ? "an unreadable actor" : `an actor of kind ${String(k)}`}`);
  }

  // ---- the case's own order: a clock, no entry after a freeze, an execution after its approvals ----
  if (acts.length > 0 && state.clock === undefined) bad(acts[0]!, "an action in a case that does not run on a simulated clock");
  const firstFreeze = entries.find((e) => e.type === "evidence.frozen");
  if (firstFreeze !== undefined) for (const e of acts) if (e.seq > firstFreeze.seq) bad(e, `an action entry after the evidence freeze (first signed at entry ${firstFreeze.seq}): a frozen matter changes nothing`);

  // ---- the signers, against the bound org and the execute stage's rule (the shared proof, src/core/action-proof.ts) ----
  const ctx = proofContext(caseDir, entries);
  if (ctx.chain !== null) problems.push(ctx.chain.why);
  if (ctx.orgProblem !== null) problems.push(ctx.orgProblem);
  const signed = ctx.signed;
  const reqState = state.actions?.requests ?? {};
  for (const e of signed) for (const pr of signProblems(ctx, e)) bad(entries.find((x) => x.seq === pr.seq)!, pr.why);

  // ---- each execution: after the quorum, hashes, connector, the target's states, the scope, the inventory ----
  const stateExec = state.actions?.executed ?? {};
  let store: ReturnType<typeof foldActions> | null = null;
  let storeEntries: Entry[] = [];
  if (opts.store !== undefined && opts.store !== null && existsSync(join(opts.store, "ledger.sqlite"))) {
    storeEntries = entriesOf(join(opts.store, "ledger.sqlite"));
    store = foldActions(storeEntries);
  }
  for (const e of executes) {
    if (!isObj(e.payload) || fullPayloadProblem("action.executed", e.payload) !== null) continue;
    const p = e.payload as unknown as ExecutedPayload;
    const r = Object.hasOwn(reqState, p.id) ? reqState[p.id] : undefined;
    if (r === undefined) { bad(e, `${p.id} is executed and was never requested`); continue; }
    if (p.request_hash !== r.request_hash) bad(e, `the execution is for another request hash than ${p.id}'s`);
    // the shared proof: approvals, quorum, hashes, instants, freeze, target spelling and scope
    for (const pr of executionProblems(ctx, p.id, { seq: e.seq, ts: e.ts, actor: e.actor, request_hash: p.request_hash, sign_hashes: p.sign_hashes })) bad(entries.find((x) => x.seq === pr.seq) ?? e, pr.why);
    // the target: the exact spelling, a member of the inventory (when it is read), inside the signed scope when a scope was signed before the request
    if (opts.inventory !== undefined && opts.inventory !== null) {
      const names = TARGET_TYPE[r.kind] === "host" ? opts.inventory.hosts : opts.inventory.accounts;
      if (!names.has(r.target)) bad(e, `${JSON.stringify(r.target)} is no ${TARGET_TYPE[r.kind]} of the public inventory, spelled exactly as it is there`);
    }
    // the target's states: the fold of the store's earlier entries (when it is loaded)
    if (store === null) { notChecked.push(`${p.id}: before/after, world head and the store's mirror (${NO_STORE})`); continue; }
    const mine = store.entries.find((x) => x.source.case === caseId && x.source.seq === e.seq && x.source.hash === e.hash);
    const priors = mine === undefined ? store.entries : store.entries.filter((x) => x.storeSeq < mine.storeSeq);
    if (p.result === "accepted") {
      if (mine === undefined) bad(e, `the action store holds no entry for this execution (${caseId} seq ${e.seq}): not entered, or a stop cut it short`);
      else {
        if (mine.kind !== r.kind || mine.target !== r.target) bad(e, "the action store's entry names another kind or target than the execution's request");
        if (mine.at !== e.ts) bad(e, `the action store's entry is at ${mine.at}, the execution at ${e.ts}`);
        if (mine.actor !== (e.actor as { id: string }).id) bad(e, "the action store's entry names another person than the one who executed");
      }
      if (p.before !== targetStateBefore(r.kind, r.target, priors) || p.after !== targetStateAfter(r.kind)) bad(e, `before and after (${String(p.before)} to ${String(p.after)}) are not the fold of the store's earlier actions (${targetStateBefore(r.kind, r.target, priors)} to ${targetStateAfter(r.kind)})`);
    } else {
      if (mine !== undefined) bad(e, "a refused execution has an entry in the action store");
      if (p.after !== p.before) bad(e, "a refused execution leaves the target as it was (before and after equal)");
    }
    const h = p.world.head;
    const at = headOf(storeEntries, h.seq);
    if (at === null || at !== h.hash) bad(e, `the world head (${h.seq}) is not a prefix of the action store`);
    else if (mine !== undefined && h.seq >= mine.storeSeq) bad(e, "the world head the execution saw is not before its own store entry");
  }

  // ---- every lookup of an effects case carries the world head it saw: a prefix of the store, never going back ----
  const issued = entries.filter((e) => e.type === "query.issued" && isObj(e.payload));
  let last = -1;
  for (const e of issued) {
    const w = (e.payload as { world?: unknown }).world;
    if (w === undefined) { bad(e, "a lookup of a case in an effects setup carries no world head"); continue; }
    if (!isWorld(w)) { bad(e, "the lookup's world is not { head: { seq, hash } }"); continue; }
    if (w.head.seq < last) bad(e, `the lookup's world head (${w.head.seq}) goes back from an earlier lookup's (${last})`);
    last = Math.max(last, w.head.seq);
    if (store === null) continue;
    const at = headOf(storeEntries, w.head.seq);
    if (at === null || at !== w.head.hash) bad(e, `the lookup's world head (${w.head.seq}) is not a prefix of the action store`);
  }
  if (store === null && worldQueries.length > 0) notChecked.push(`${worldQueries.length} lookup world head(s) against the store (${NO_STORE})`);
  // after an accepted execution (in the ledger's order) a lookup saw at least the head the execution saw
  for (const x of Object.values(stateExec)) {
    for (const e of issued) if (e.seq > x.seq && isWorld((e.payload as { world?: unknown }).world) && ((e.payload as { world: { head: { seq: number } } }).world.head.seq < x.payload.world.head.seq)) bad(e, `a lookup after ${x.payload.id} saw an older world than the execution did`);
  }
  verificationProblems(entries, state, verifications, store, storeEntries, problems, notChecked);
  if (opts.strict === true && notChecked.length > 0) problems.push(`${notChecked.length} check(s) not run: ${NO_STORE} (--strict)`);
  const unique = [...new Set(problems)];
  return { ok: unique.length === 0, checked: true, problems: unique, notChecked };
}

/** No line for a case with no action; else the first difference, or ok with what could not be checked said. */
export function actionLines(r: ActionsReport): string[] {
  if (!r.checked) return [];
  const out = [r.ok ? "actions: ok, the requests, approvals, executions and world heads recompute" : `actions: BROKEN: ${r.problems[0] ?? "it differs"}`];
  if (r.notChecked.length > 0) out.push(`actions: NOT CHECKED: ${r.notChecked.slice(0, 3).join("; ")}${r.notChecked.length > 3 ? `; and ${r.notChecked.length - 3} more` : ""}`);
  return out;
}

// ---------- the store's own chain and fold, joined to the cases ----------
export interface ActionStoreReport { ok: boolean; entries: number; head: string; problems: string[]; notChecked: string[]; lines: string[] }
/** The store's chain, its fold (no entry skipped) and each of its entries joined to the case entry it comes from (when the case is in `casesDir`), and each case execution to its store entry. A case not loaded is NOT CHECKED, a failure under `strict`. */
export function verifyActionStore(storeDir: string, casesDir: string | null, opts: { strict?: boolean } = {}): ActionStoreReport {
  const chain = verifyLedger(join(storeDir, "ledger.sqlite"), join(storeDir, "blobs"));
  const out: ActionStoreReport = { ok: true, entries: chain.entries, head: chain.head, problems: [], notChecked: [], lines: [] };
  if (!chain.ok) out.problems.push("the action store's chain or blobs do not verify");
  if (chain.case !== ACTIONS_CHAIN) out.problems.push(`the ledger's chain id is ${chain.case}, not ${ACTIONS_CHAIN}`);
  const entries = entriesOf(join(storeDir, "ledger.sqlite"));
  const state = foldActions(entries);
  for (const k of state.skipped) out.problems.push(`the store: the fold skipped ${k.type} at seq ${k.seq}: ${k.reason}`);
  if (state.synthetic !== true) out.problems.push("the action store is not stamped synthetic");
  const cache = new Map<string, Entry[] | null>();
  const load = (id: string): Entry[] | null => {
    if (casesDir === null || !/^[A-Za-z0-9._-]{1,64}$/.test(id)) return null;
    if (!cache.has(id)) cache.set(id, existsSync(join(casesDir, id, "ledger.sqlite")) ? entriesOf(join(casesDir, id, "ledger.sqlite")) : null);
    return cache.get(id)!;
  };
  for (const en of state.entries) {
    const src = load(en.source.case);
    if (src === null) { out.notChecked.push(`${en.id}: its source case ${en.source.case} is not loaded`); continue; }
    const row = src.find((x) => x.seq === en.source.seq);
    const fail = (why: string): void => { out.problems.push(`action ${en.id}: ${why}`); out.lines.push(`action ${en.id}: BROKEN: ${why}`); };
    if (row === undefined || row.type !== "action.executed" || row.hash !== en.source.hash || !isObj(row.payload)) { fail(`no action.executed of ${en.source.case} at seq ${en.source.seq} has the hash it names`); continue; }
    const p = row.payload as unknown as ExecutedPayload;
    const req = fold(src).actions?.requests[p.id];
    if (p.result !== "accepted" || req === undefined || req.kind !== en.kind || req.target !== en.target) { fail("its source execution is not an accepted one of the same kind and target"); continue; }
    if (row.ts !== en.at || (row.actor as { id?: string }).id !== en.actor) { fail("its instant or actor is not its source execution's"); continue; }
    // the shared proof: the source execution stands on the case's own record (the request, every approval, the quorum the rule asks), as the live command and recovery recompute it
    const proof = storedExecutionProblem(join(casesDir!, en.source.case), src, en.source.seq);
    if (proof !== null) { fail(`its source execution does not stand on the case's own record: ${proof}`); continue; }
    out.lines.push(`action ${en.id}: from ${en.source.case} seq ${en.source.seq}, matches`);
  }
  // and each case execution has its store entry
  if (casesDir !== null && existsSync(casesDir)) {
    for (const name of readdirSync(casesDir)) {
      const src = load(name);
      if (src === null) continue;
      for (const x of src) {
        if (x.type !== "action.executed" || !isObj(x.payload) || (x.payload as { result?: unknown }).result !== "accepted") continue;
        if (!state.entries.some((e) => e.source.case === name && e.source.seq === x.seq && e.source.hash === x.hash)) { const why = `${name} seq ${x.seq}: an accepted execution the store has no entry for`; out.problems.push(why); out.lines.push(`action: BROKEN: ${why}`); }
      }
    }
  }
  if (opts.strict === true && out.notChecked.length > 0) out.problems.push(`${out.notChecked.length} store entr${out.notChecked.length === 1 ? "y" : "ies"} not checked: a source case is not loaded (--strict)`);
  out.ok = out.problems.length === 0;
  return out;
}


const citesOf = (xs: unknown): string[] => (Array.isArray(xs) ? xs.filter((c): c is string => typeof c === "string") : []);
/**
 * A verification product (slice 25): the phase of each card it cites is COMPUTED here, from the world head its lookup recorded and the instant it was issued, against the action the case was fired for (the
 * occurrence `<action id>/24h` of its trigger, read in the store): POST when the head includes the action, PRE when it does not. The product must cite at least one POST card; what it says remains (its items) rests
 * on POST cards only; a lookup that claims a world with the action in it before the action's instant is a forgery. A claim of a phase anywhere is never read.
 */
function verificationProblems(
  entries: readonly Entry[], state: ReturnType<typeof fold>, products: { n: number; product: { key_findings: { cites: string[] }[]; entities?: { cites: string[] }[]; window?: { cites: string[] }; items?: { cites: string[] }[] } }[],
  store: ReturnType<typeof foldActions> | null, storeEntries: readonly Entry[], problems: string[], notChecked: string[],
): void {
  if (products.length === 0) return;
  const fired = state.trigger?.fired ?? null;
  const m = fired !== null && fired.kind === "event" ? /^(A-\d{4})\/24h$/.exec(fired.occurrence) : null;
  if (m === null) { problems.push("a verification product is made in a case an action.followup fired (its occurrence is <action id>/24h); this case's trigger does not say so"); return; }
  if (store === null) { notChecked.push(`phase of the cards a verification product cites (${NO_STORE})`); return; }
  const action = store.entries.find((e) => e.id === m[1]);
  if (action === undefined) { problems.push(`the action store holds no ${m[1]}, the action this verification case was fired for`); return; }
  void storeEntries;
  const issued = (card: string): Entry | undefined => {
    const q = Object.hasOwn(state.cards, card) ? state.cards[card]?.query ?? null : null;
    return q === null ? undefined : entries.find((e) => e.type === "query.issued" && isObj(e.payload) && (e.payload as { query?: unknown }).query === q);
  };
  const headSeq = (e: Entry | undefined): number | null => { const w = e !== undefined && isObj(e.payload) ? (e.payload as { world?: unknown }).world : undefined; return isWorld(w) ? w.head.seq : null; };
  // no lookup of the case claims a world with the action in it before the action's instant
  for (const e of entries) {
    if (e.type !== "query.issued") continue;
    const h = headSeq(e);
    if (h !== null && h >= action.storeSeq && e.ts < action.at) problems.push(`entry ${e.seq}: the lookup claims a world that holds ${action.id} before the action's instant (${action.at})`);
  }
  const phase = (card: string): "pre" | "post" => { const h = headSeq(issued(card)); return h !== null && h >= action.storeSeq ? "post" : "pre"; };
  for (const { n, product } of products) {
    const cited = [...product.key_findings.flatMap((f) => citesOf(f.cites)), ...(product.entities ?? []).flatMap((x) => citesOf(x.cites)), ...citesOf(product.window?.cites), ...(product.items ?? []).flatMap((x) => citesOf(x.cites))];
    if (!cited.some((c) => phase(c) === "post")) problems.push(`product ${n} cites no POST card: a verification rests on at least one lookup made after ${action.id}`);
    for (const c of (product.items ?? []).flatMap((x) => citesOf(x.cites))) if (phase(c) === "pre") problems.push(`product ${n} cites the PRE card ${c} as evidence of what remains: a lookup made before ${action.id} cannot show it`);
  }
}
