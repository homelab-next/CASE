// Verifying registers (slice 21). Nothing is taken on the ledger's word: each `register.requested` is recomputed from the commit it sits in (the person's sign-off, the
// gate it passed and the decision it recorded), and each `register.entered` of the store is joined to the request it names, in the source case, when that case is loaded.
// What no ledger alone proves is in docs/registers.md: that the person who signed was the person they say, that the control and entities are what the case was handed,
// and that a source case that is not loaded here says the same as it did.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { canonical } from "./canonical";
import type { Json } from "./canonical";
import { REGISTERS_CHAIN } from "./regstore";
import { closureEvidenceOf } from "./criterion";
import { entryId, expiryProblem, foldRegister, isBody, isRegisterBound, isRequested, keyOf, REGISTER_LIMITS, snapshotOf } from "./register";
import type { RegisterName, RequestedPayload, SnapshotEntry } from "./register";
import { sha256Hex } from "./hash";
import { fold } from "./state";
import { isObj } from "./state/guards";
import type { Entry } from "./types";
import { blobOf, entriesOf, loopsOfRuns, verifyLedger } from "./verify";
import type { VerifyReport } from "./verify";

export interface RegisterReport {
  ok: boolean;
  /** False when there is nothing to say (a case with no register entry). */
  checked: boolean;
  lines: string[];
  problems: string[];
  /** Requests the check could not reach: a source or a store not loaded here. A failure under `strict`. */
  not_checked: string[];
  /** Requests a case made that the store has not entered yet: not a failure. */
  pending: string[];
}

const payloadId = (e: Entry): string | null => { const id = isObj(e.payload) ? (e.payload as Record<string, unknown>).id : undefined; return typeof id === "string" ? id : null; };
const isSubjectShape = (x: unknown): x is { control: string; entities: string[] } => isObj(x) && typeof x.control === "string" && Array.isArray(x.entities) && x.entities.every((e) => typeof e === "string");
const same = (a: unknown, b: unknown): boolean => canonical(a as Json) === canonical(b as Json);
const sameSet = (a: readonly string[], b: readonly string[]): boolean => same([...a].sort(), [...b].sort());

/**
 * What is wrong with the `register.requested` at index `i` of a case's entries, recomputed from its own commit: a sentence each, none when it is clean.
 * The commit is the person's gate.signed, then (all naming it as their cause, at its instant) gate.passed, decision.recorded and this entry.
 */
export function requestProblems(caseDir: string, entries: readonly Entry[], i: number): string[] {
  const e = entries[i]!;
  const p = e.payload as unknown;
  if (!isRequested(p)) return ["register.requested is not the shape a request has (a field of the wrong type, a missing or extra field, or a string over its limit)"];
  const bad: string[] = [];
  if (keyOf(p.body.subject) !== p.key) bad.push("its key is not the key of its subject");
  if (e.run === null || !p.id.startsWith(`${e.run}/${p.decl}/`)) bad.push("its id does not name its run and clause");
  const signed = entries.find((x) => x.seq === e.cause);
  if (signed === undefined || signed.type !== "gate.signed" || !isObj(signed.payload) || signed.payload.gate !== "publish") {
    return [...bad, "it is not in the commit of a publish gate's sign-off: no gate.signed is its cause"];
  }
  const commit = entries.filter((x) => x.ts === signed.ts && (x.seq === signed.seq || x.cause === signed.seq));
  const passed = commit.find((x) => x.type === "gate.passed");
  const decided = commit.find((x) => x.type === "decision.recorded");
  if (passed === undefined) bad.push("its commit holds no gate.passed");
  if (decided === undefined || !isObj(decided.payload)) return [...bad, "its commit holds no decision.recorded"];
  if (e.ts !== signed.ts) return [...bad, "it is not at the instant of the sign-off's commit"];
  const d = decided.payload as Record<string, unknown>;
  if (passed !== undefined && !same(e.actor, passed.actor)) bad.push("it is not by the signer who passed the gate");
  if (d.option !== p.option) bad.push(`it asks on option ${p.option} and the decision recorded ${String(d.option)}`);
  if (!same(d.expiry ?? null, p.body.expiry)) bad.push(`its expiry (${String(p.body.expiry)}) is not the decision's (${String(d.expiry ?? null)})`);
  if (!same(d.conditions, p.body.conditions)) bad.push("its conditions are not the decision's");
  const signedBy = Array.isArray(d.signed_by) ? d.signed_by.filter(isObj) : [];
  if (!sameSet([...new Set(signedBy.map((x) => String(x.seat)))], p.body.owner) || new Set(p.body.owner).size !== p.body.owner.length) bad.push("its owner seats are not the seats that signed the decision");
  const notes = signedBy.map((x) => entries.find((y) => y.seq === x.seq && y.type === "gate.signed")).map((y) => { const n = isObj(y?.payload) ? (y!.payload as Record<string, unknown>).note : undefined; return typeof n === "string" ? n : ""; });
  const reason = notes.map((n) => n.trim()).filter((n) => n !== "").join("\n");
  if (reason !== p.body.reason) bad.push("its reason is not the signers' note");
  if (p.body.at !== e.ts) bad.push("its decision instant is not the commit's");
  const why = expiryProblem(p.register, p.op, p.body.expiry, p.body.at);
  if (why !== null) bad.push(why);
  // who signed: a person, or a persona only with `simulated` and a synthetic org the engine bound
  const people = signedBy.map((x) => (isObj(x.signer) ? x.signer : {}));
  const persona = people.some((x) => typeof x.persona === "string");
  if (people.some((x) => typeof x.person !== "string" && typeof x.persona !== "string")) bad.push("a signer of its decision is neither a person nor a persona");
  if (persona !== (p.simulated === true)) bad.push(persona ? "a persona signed the decision and the request is not marked simulated" : "the request is marked simulated and no persona signed the decision");
  if (persona || p.simulated === true) {
    const org = entries.slice(0, i).find((x) => x.type === "org.bound" && isObj(x.payload) && x.payload.synthetic === true);
    if (org === undefined) bad.push("a simulated request is made in a synthetic org the run bound, and this case bound none");
  }
  // the gate the signers passed is this run's publish gate on the latest draft
  const before = fold(entries.slice(0, i));
  const draft = before.drafts.at(-1)?.hash ?? null;
  if (signed.payload.draft_hash !== draft || d.draft_hash !== draft) bad.push("the decision is not on the latest draft of this case");
  // the subject is the one its case was handed: the item of a fan-out per controls, the subject its delivered product names, or the subject a register event fired it for (never a model's).
  // Every carrier the case holds must agree with the request, and with the sender's own record when the sender is loaded.
  if (p.op !== "close" && p.op !== "reject") {
    const mine = canonical({ control: p.body.subject.control, entities: [...p.body.subject.entities].sort() } as unknown as Json);
    const norm = (x: unknown): string | null => (isSubjectShape(x) ? canonical({ control: x.control, entities: [...x.entities].sort() } as unknown as Json) : null);
    const rec = before.handoffs?.received;
    const carriers: [string, unknown][] = [];
    if (rec?.item !== undefined) carriers.push(["item", rec.item]);
    if (rec?.delivered !== undefined) {
      const bytes = blobOf(caseDir, rec.delivered);
      let held: unknown;
      try { held = bytes === null ? undefined : (JSON.parse(new TextDecoder().decode(bytes)) as { value?: { subject?: unknown }; subject?: unknown }); } catch { held = undefined; }
      const sub = isObj(held) ? (isObj(held.value) ? held.value.subject : held.subject) : undefined;
      if (sub !== undefined && sub !== null) carriers.push(["delivered product", sub]);
      // the sender, when loaded: the product delivered is the one its draft hash names, and the item is the one its inputs recorded
      const senderDir = join(dirname(caseDir), rec.sender.case);
      if (/^[A-Za-z0-9._-]{1,64}$/.test(rec.sender.case) && existsSync(join(senderDir, "ledger.sqlite"))) {
        const theirs = entriesOf(join(senderDir, "ledger.sqlite"));
        const made = theirs.find((x) => x.type === "handoff.made" && isObj(x.payload) && x.payload.id === rec.id)?.payload as Record<string, unknown> | undefined;
        if (isObj(made)) {
          if (bytes === null || !isObj(made.from) || made.from.draft_hash !== sha256Hex(bytes)) bad.push("the product its case was handed is not the one its sender recorded");
          else if (rec.item !== undefined) {
            const ib = isObj(made.inputs) ? blobOf(senderDir, made.inputs) : null;
            let theirItem: unknown;
            try { theirItem = ib === null ? undefined : (JSON.parse(new TextDecoder().decode(ib)) as { item?: unknown }).item; } catch { theirItem = undefined; }
            if (norm(theirItem) !== mine) bad.push("its subject is not the item its sender recorded");
          }
        }
      }
    }
    const fired = before.trigger?.fired?.register?.subject;
    if (fired !== undefined) carriers.push(["fired subject", fired]);
    for (const [what, x] of carriers) if (norm(x) !== mine) bad.push(what === "item" || what === "fired subject" ? "its subject is not the item its case was handed" : `its subject is not the subject its case was handed (${what})`);
  }
  // the clause the loop declared: the lock the run bound names it (a run with no loop bound has no lock to name it)
  const started = entries.slice(0, i).reverse().find((x) => x.type === "run.started");
  const lock = started === undefined ? undefined : loopsOfRuns(caseDir, entries).get(started.seq);
  if (lock !== undefined && isObj(lock.lock)) {
    const decls = Array.isArray(lock.lock.registers) ? lock.lock.registers : [];
    const decl = decls.find((x) => isObj(x) && x.id === p.decl);
    if (!isObj(decl) || decl.register !== p.register || decl.op !== p.op || decl.on_option !== p.option) bad.push(`the loop the run bound declares no registers clause ${p.decl} for ${p.register} ${p.op} on ${p.option}`);
  }
  bad.push(...closureCheck(caseDir, entries, i, p, reason, Array.isArray(d.conditions) ? d.conditions.map(String) : []).bad);
  return bad;
}

/**
 * A POA&M `close` or `reject` held to the closure evidence its own case holds (slice 21): the latest criterion card of the closure kind before the request, whose recorded
 * inputs name the claims (verifyCriterion recomputes that card from the case's queries; this reads what it says). A measured close needs the verdict conform, a reject needs
 * deviate or unknown and the evidence's cites, an attested close needs the signers' note and names its item as close:<key> in the decision's conditions. The item must be a claim
 * of the case and an open item of the snapshot the run was bound to. `overruled` is set for an attested close (flagged by the caller, never a failure).
 */
function closureCheck(caseDir: string, entries: readonly Entry[], i: number, p: RequestedPayload, reason: string, conditions: readonly string[]): { bad: string[]; overruled: string | null } {
  const none = { bad: [] as string[], overruled: null as string | null };
  if (p.register !== "poam" || (p.op !== "close" && p.op !== "reject")) return none;
  const bad: string[] = [];
  if (p.body.basis === undefined) bad.push("a close or reject of the poam register carries its basis, measured or attested");
  const before = fold(entries.slice(0, i));
  const cards = Object.values(before.cards).filter((c) => c.place !== "discarded" && c.derived?.by === "criterion").sort((a, b) => b.created_seq - a.created_seq);
  let evidence: ReturnType<typeof closureEvidenceOf> = null;
  for (const c of cards) {
    const bytes = blobOf(caseDir, c.derived!.inputs);
    evidence = closureEvidenceOf(c, bytes === null ? null : new TextDecoder().decode(bytes));
    if (evidence !== null) break;
  }
  if (evidence === null) return { bad: [...bad, "the case holds no closure evidence before this request"], overruled: null };
  const claim = evidence.claims.find((c) => c.key === p.key);
  if (claim === undefined) return { bad: [...bad, `it is about ${p.key}, which no claim of this case names`], overruled: null };
  if (!same({ control: claim.control, entities: [...claim.entities].sort() }, { control: p.body.subject.control, entities: [...p.body.subject.entities].sort() })) bad.push("it is not about the subject of its claim");
  const bound = entries.slice(0, i).findLast((x) => x.type === "register.bound");
  const bytes = bound === undefined || !isObj(bound.payload) ? null : blobOf(caseDir, bound.payload.blob);
  let held = false;
  if (bytes !== null) { try { const snap = JSON.parse(new TextDecoder().decode(bytes)) as { entries?: { id?: unknown; register?: unknown; op?: unknown }[] }; held = (snap.entries ?? []).some((x) => x.id === claim.entry && x.register === "poam" && x.op !== "close"); } catch { held = false; } }
  if (!held) bad.push("the claimed item is not an open item of the snapshot the run was bound to");
  const verdict = evidence.verdicts[p.key]!;
  const basis = p.body.basis;
  if (basis === "measured" || basis === undefined) {
    if (p.op === "close" && verdict.verdict !== "conform") bad.push(`a measured close needs the criterion's verdict conform; the evidence says ${verdict.verdict}`);
    if (p.op === "reject") {
      if (verdict.verdict === "conform") bad.push("a reject needs deviate or unknown; the evidence says conform");
      if (!same([...(p.body.cites ?? [])].sort(), [...new Set(verdict.cites)].sort())) bad.push("its cites are not the evidence's");
    }
  } else if (basis === "attested") {
    if (reason === "") bad.push("an attested closure needs the signers' note");
    if (!conditions.includes(`close:${p.key}`)) bad.push("an attested closure names its item as close:<key> in the decision's conditions");
    return { bad, overruled: `OVERRULED closure ${p.key}: attested by ${String((entries[i]!.actor as { id?: unknown }).id)}, evidence ${verdict.verdict}` };
  }
  return { bad, overruled: null };
}

function registerSkips(entries: readonly Entry[]): string[] {
  return fold([...entries]).skipped.filter((k) => k.type.startsWith("register.")).map((k) => `the fold skipped ${k.type} at seq ${k.seq}: ${k.reason}`);
}

interface Pair { caseId: string; row: Entry; payload: RequestedPayload }

/**
 * The register side of one case: every request recomputed from its commit; with the store loaded (`storeDir`), each is joined to the store's entry for it and each
 * `register.settled` mirror is checked against the store's own head. Under `strict` a store that is not here is a failure. Reads only.
 */
export function verifyRegisterRequests(caseDir: string, storeDir: string | null, opts: { strict?: boolean } = {}): RegisterReport {
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  const requests = entries.map((e, i) => ({ e, i })).filter((x) => x.e.type === "register.requested");
  const out: RegisterReport = { ok: true, checked: requests.length > 0 || entries.some((e) => e.type === "register.settled" || e.type === "register.bound"), lines: [], problems: [], not_checked: [], pending: [] };
  if (!out.checked) return out;
  for (const s of registerSkips(entries)) out.problems.push(s);
  const store = storeDir !== null && existsSync(join(storeDir, "ledger.sqlite")) ? entriesOf(join(storeDir, "ledger.sqlite")) : null;
  const state = store === null ? null : foldRegister(store);
  const settled = new Map(entries.filter((e) => e.type === "register.settled").map((e): [string, Entry] => [payloadId(e) ?? "", e]));
  for (const { e, i } of requests) {
    const id = payloadId(e) ?? `entry ${e.seq}`;
    const bad = requestProblems(caseDir, entries, i);
    for (const b of bad) out.problems.push(`register ${id}: ${b}`);
    if (bad.length > 0) { out.lines.push(`register ${id}: BROKEN: ${bad[0]}`); continue; }
    const mine = settled.get(id);
    if (state === null || store === null) {
      out.not_checked.push(id);
      out.lines.push(`register ${id}: requested${mine === undefined ? "" : ", settled"}; the register store is not loaded here, so NOT CHECKED`);
      continue;
    }
    const entered = state.entries.find((x) => x.source.case === e.case && x.source.seq === e.seq && x.source.hash === e.hash);
    if (entered === undefined) {
      if (mine !== undefined) { out.problems.push(`register ${id}: the case says the store entered it and the store holds no entry from this request`); out.lines.push(`register ${id}: BROKEN: settled, and the store holds no entry from it`); continue; }
      out.pending.push(id);
      out.lines.push(`register ${id}: PENDING, not yet entered in the register store`);
      continue;
    }
    const p = e.payload as unknown as RequestedPayload;
    const lie = joinProblem(entered, p);
    if (lie !== null) { out.problems.push(`register ${id}: ${lie}`); out.lines.push(`register ${id}: BROKEN: ${lie}`); continue; }
    if (mine !== undefined) {
      const m = mine.payload as unknown as { entry: string; head: { seq: number; hash: string } };
      const at = store.find((x) => x.seq === m.head.seq);
      if (m.entry !== entered.id || at === undefined || at.hash !== m.head.hash || at.type !== "register.entered" || (at.payload as { id?: unknown }).id !== m.entry) {
        const why = "its settled mirror names an entry or a head the store does not hold";
        out.problems.push(`register ${id}: ${why}`);
        out.lines.push(`register ${id}: BROKEN: ${why}`);
        continue;
      }
    }
    out.lines.push(`register ${id}: entered as ${entered.id}${mine === undefined ? ", not yet mirrored here" : ""}`);
  }
  // an attested closure is a person overruling the evidence: printed, never silent (and never a failure)
  for (const { e, i } of requests) {
    const p = e.payload as unknown;
    if (!isRequested(p) || requestProblems(caseDir, entries, i).length > 0) continue;
    const over = closureCheck(caseDir, entries, i, p, "x", []).overruled;
    if (over !== null) out.lines.push(over);
  }
  boundChecks(caseDir, entries, store, out);
  for (const [id, m] of settled) if (!requests.some((x) => payloadId(x.e) === id)) { out.problems.push(`register ${id}: settled with no request in this case`); void m; }
  if (opts.strict === true && out.not_checked.length > 0) out.problems.push(`${out.not_checked.length} register request(s) not checked: the store is not loaded (--strict)`);
  out.ok = out.problems.length === 0;
  return out;
}

/** What the store's entry says that the source's request does not, or null: the whole body, the register, op, key, option-free fields, and the simulated mark. */
function joinProblem(entered: { register: string; key: string; op: string; body: unknown; simulated: boolean; source: { request: string } }, p: RequestedPayload): string | null {
  if (entered.register !== p.register || entered.key !== p.key || entered.op !== p.op) return "the store's entry is not of the register, key and op the request asked for";
  if (!same(entered.body, p.body)) return "the store's entry holds a body that is not the request's body";
  if (entered.simulated !== (p.simulated === true)) return "the store's entry and the request disagree on simulated";
  if (entered.source.request !== p.id) return "the store's entry names another request";
  return null;
}

/**
 * The store: its chain and blobs, its fold (nothing skipped: gapless versions, the right transitions, the caps), and each entry joined to the request it names in
 * its source case under `casesDir`. A source case that is not there is NOT CHECKED (a failure under `strict`); one that is there must hold a request with the same body, in
 * a commit a person's sign-off made, and a `register.settled` that names this entry and a head the store holds. Reads only.
 */
export function verifyRegisters(storeDir: string, casesDir: string, opts: { strict?: boolean } = {}): RegisterReport & { chain: VerifyReport } {
  const ledger = join(storeDir, "ledger.sqlite");
  const chain = verifyLedger(ledger, join(storeDir, "blobs"));
  const out: RegisterReport & { chain: VerifyReport } = { ok: true, checked: true, lines: [], problems: [], not_checked: [], pending: [], chain };
  if (!chain.ok) out.problems.push("the register store's chain or blobs do not verify");
  if (chain.case !== REGISTERS_CHAIN) out.problems.push(`the ledger's chain id is ${chain.case}, not ${REGISTERS_CHAIN}`);
  const entries = entriesOf(ledger);
  const state = foldRegister(entries);
  out.problems.push(...state.skipped.map((k) => `the store: the fold skipped ${k.type} at seq ${k.seq}: ${k.reason}`));
  const cache = new Map<string, Entry[] | null>();
  const load = (id: string): Entry[] | null => {
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(id)) return null;
    if (!cache.has(id)) cache.set(id, existsSync(join(casesDir, id, "ledger.sqlite")) ? entriesOf(join(casesDir, id, "ledger.sqlite")) : null);
    return cache.get(id)!;
  };
  for (const en of state.entries) {
    const src = load(en.source.case);
    if (src === null) {
      // an entry with no source case to be found cannot be shown to come from a gated commit: a failure, not a pass (docs/registers.md)
      const why = `its source case ${en.source.case} is not loaded here, so no gated commit can be shown to have made it`;
      out.problems.push(`register ${en.id}: ${why}`);
      out.lines.push(`register ${en.id}: BROKEN: ${why}`);
      continue;
    }
    const at = src.findIndex((x) => x.seq === en.source.seq);
    const row = at < 0 ? undefined : src[at]!;
    const fail = (why: string): void => { out.problems.push(`register ${en.id}: ${why}`); out.lines.push(`register ${en.id}: BROKEN: ${why}`); };
    if (row === undefined || row.type !== "register.requested" || row.hash !== en.source.hash || !isObj(row.payload) || !isRequested(row.payload)) {
      fail(`no register.requested of ${en.source.case} at seq ${en.source.seq} has the hash it names`);
      continue;
    }
    const p = row.payload;
    const lie = joinProblem(en, p);
    if (lie !== null) { fail(lie); continue; }
    if (en.id !== entryId(p.register, p.key, en.n)) { fail("its id is not its register, key and version"); continue; }
    const bad = requestProblems(join(casesDir, en.source.case), src, at);
    if (bad.length > 0) { fail(`its source request is not clean: ${bad[0]}`); continue; }
    const mirror = src.find((x) => x.type === "register.settled" && payloadId(x) === p.id);
    if (mirror !== undefined) {
      const m = mirror.payload as unknown as { entry: string; head: { seq: number; hash: string } };
      const h = entries.find((x) => x.seq === m.head.seq);
      if (m.entry !== en.id || h === undefined || h.hash !== m.head.hash || h.type !== "register.entered" || (h.payload as { id?: unknown }).id !== en.id) { fail("the source's settled mirror names another head or entry than the store holds"); continue; }
    }
    out.lines.push(`register ${en.id}: from ${en.source.case} seq ${en.source.seq}, matches${mirror === undefined ? " (not yet mirrored there)" : ""}`);
  }
  if (opts.strict === true && out.not_checked.length > 0) out.problems.push(`${out.not_checked.length} register entr${out.not_checked.length === 1 ? "y" : "ies"} not checked: a source case is not loaded (--strict)`);
  out.ok = out.problems.length === 0;
  return out;
}

/** One line per request or entry, then each problem the lines do not already say. */
export const registerLines = (r: RegisterReport): string[] => (r.checked ? [...r.lines, ...r.problems.filter((p) => !r.lines.some((l) => l.includes(p.replace(/^register [^:]+: /, ""))))] : []);

// ---------- the register version a run was bound to (slice 21) ----------
const START_ENTRIES: ReadonlySet<string> = new Set(["loop.bound", "memory.bound", "register.bound", "org.bound"]);
const isSnapshotEntry = (x: unknown): x is SnapshotEntry =>
  isObj(x) && ["id", "register", "key", "n", "op", "body"].every((k) => Object.hasOwn(x, k)) && Object.keys(x).every((k) => ["id", "register", "key", "n", "op", "body", "simulated"].includes(k))
  && typeof x.id === "string" && typeof x.key === "string" && (x.register === "exceptions" || x.register === "poam") && Number.isSafeInteger(x.n) && (x.n as number) >= 1
  && typeof x.op === "string" && isBody(x.body) && (x.simulated === undefined || x.simulated === true);

/** Each `register.bound` of a case, recomputed: its shape, its start commit, its blob (canonical, within the caps, its hash the version, its entries its ids), each entry active at the bind's instant, and, with the store, the fold of the store up to the head it names. */
function boundChecks(caseDir: string, entries: readonly Entry[], store: readonly Entry[] | null, out: RegisterReport): void {
  for (const [i, e] of entries.entries()) {
    if (e.type !== "register.bound") continue;
    const say = (why: string): void => { out.problems.push(`register.bound at seq ${e.seq}: ${why}`); };
    const p = e.payload as unknown;
    if (!isRegisterBound(p)) { say("it is not the shape a register.bound has (a field of the wrong type, a missing or extra field, or a list over its cap)"); out.lines.push(`register.bound seq ${e.seq}: BROKEN: shape`); continue; }
    const before = out.problems.length;
    let j = i + 1;
    while (j < entries.length && entries[j]!.ts === e.ts && entries[j]!.type !== "run.started" && START_ENTRIES.has(entries[j]!.type)) j++;
    if (!(j < entries.length && entries[j]!.type === "run.started" && entries[j]!.ts === e.ts)) say("it is not in a run's start commit, right before its run.started");
    const bytes = blobOf(caseDir, p.blob);
    const text = bytes === null ? null : new TextDecoder().decode(bytes);
    let snap: Record<string, unknown> | null = null;
    try { const parsed: unknown = text === null ? null : JSON.parse(text); snap = isObj(parsed) ? parsed : null; } catch { snap = null; }
    if (bytes === null || text === null || !isObj(snap) || snap.format !== 1 || !Array.isArray(snap.entries) || Object.keys(snap).sort().join() !== "entries,format" || !snap.entries.every(isSnapshotEntry)) {
      say("its snapshot blob is missing or is not a register snapshot");
    } else {
      const list = snap.entries as SnapshotEntry[];
      if (canonical(snap as unknown as Json) !== text) say("its snapshot blob is not in canonical form");
      if (sha256Hex(bytes) !== p.version) say("its version is not the hash of the snapshot it binds");
      if (list.length > REGISTER_LIMITS.snapshot_entries || bytes.byteLength > REGISTER_LIMITS.snapshot_bytes) say(`its snapshot is over ${REGISTER_LIMITS.snapshot_entries} entries or ${REGISTER_LIMITS.snapshot_bytes} bytes`);
      if (canonical(list.map((x) => x.id) as unknown as Json) !== canonical(p.entries as unknown as Json)) say("its entries are not the snapshot's ids");
      for (const x of list) {
        if (x.id !== entryId(x.register, x.key, x.n) || keyOf(x.body.subject) !== x.key) say(`snapshot entry ${x.id} is not its register, key and version`);
        else if (x.register === "poam") {
          // C6: a plan-of-action item past its due instant is overdue and stays in the snapshot (an open obligation); so does an item whose latest version is a refused closure
          if (!((x.op === "open" && x.body.expiry !== null) || (x.op === "reject" && x.body.expiry === null))) say(`snapshot entry ${x.id} is not an open obligation at the bind's instant ${p.at}`);
        } else if (!["grant", "renew"].includes(x.op) || x.body.expiry === null || !(Date.parse(p.at) < Date.parse(x.body.expiry))) say(`snapshot entry ${x.id} is not active at the bind's instant ${p.at}`);
      }
      if (out.problems.length === before && store !== null) {
        const at = store.find((x) => x.seq === p.head.seq);
        const zero = p.head.seq === 0 && p.head.hash === "0".repeat(64);
        if (!zero && (at === undefined || at.hash !== p.head.hash)) { say("the store does not hold the head it names (not in the store)"); out.lines.push(`register.bound ${p.version.slice(0, 12)}: BROKEN: not in the store`); continue; }
        const state = foldRegister([...store], p.head.seq);
        const bound = loopsOfRuns(caseDir, entries).get(entries[j]?.seq ?? -1);
        const named = bound !== undefined && isObj(bound.lock) && Array.isArray(bound.lock.register_reads) ? (bound.lock.register_reads as RegisterName[]) : [...new Set(list.map((x) => x.register))];
        if (canonical(snapshotOf(state, p.at, named) as unknown as Json) !== text) { say("its snapshot is not what the store holds at the head it names (store differs)"); out.lines.push(`register.bound ${p.version.slice(0, 12)}: BROKEN: store differs`); continue; }
      }
    }
    out.lines.push(out.problems.length > before ? `register.bound ${p.version.slice(0, 12)}: BROKEN: ${out.problems[before]!.replace(/^register\.bound at seq \d+: /, "")}` : `register.bound ${p.version.slice(0, 12)}: ${store === null ? "store not loaded here, not checked against it" : "matches the store"}`);
  }
}
