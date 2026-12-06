// verify for evidence objects (slice 24, src/core/evidence.ts): from the case folder alone it recomputes what the writers recorded. The frozen set (its blob's hash and shape, every item against the case's own
// lookups and cards, its rows hashes, no lookup after it, a signed scope before it, reading only inside that scope); every exhibit (the register's row, the hash computed over the host's artifact rows, the
// match flag, the rows counted); every sign-off (a person holds the seat they sign as, a persona signs only in a synthetic setup, simulated and played by a person, in its own seat); the transfers' chain; and
// the custody of every evidence product (lineageProblems). A case with no evidence entry is not checked and prints nothing. What no ledger alone proves: that the register's rows are the register's.
import { exhibitHash } from "pivot/synth/evidence/exhibit";
import { join } from "node:path";
import type { Json } from "./canonical";
import { FREEZE_KINDS, evidencePayloadProblem, isEvidenceType, lineageProblems, registerRowOf } from "./evidence";
import type { FrozenQuery, FrozenSet } from "./evidence";
import { expectedItems, frozenSetProblem, rowsHashOf } from "./evidence-set";
import { SMALL_ORG_ID, seatsHeld } from "./org";
import type { Org, Signer } from "./org";
import { scopeRefusal } from "./scope";
import type { ScopeRecord } from "./scope";
import { fold } from "./state";
import { isObj } from "./state/guards";
import type { Entry } from "./types";
import { blobOf, entriesOf, orgsOfRuns, rowsBack, foldOfLedger } from "./verify";
import { smallOrg } from "./org";
import { isStr } from "./state/guards";

export interface EvidenceReport { ok: boolean; checked: boolean; problems: string[] }
const rowObjects = (columns: string[], rows: Json[][]): Record<string, Json>[] => rows.map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i]!])));

/** The set a blob holds, or null when it is missing or not JSON. */
function readSet(caseDir: string, ref: unknown): unknown {
  const bytes = blobOf(caseDir, ref);
  if (bytes === null) return null;
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; }
}

export function verifyEvidence(caseDir: string): EvidenceReport {
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  const evidence = entries.filter((e) => isEvidenceType(e.type));
  if (evidence.length === 0) return { ok: true, checked: false, problems: [] };
  const problems: string[] = [];
  const bad = (e: Entry, why: string): void => { problems.push(`entry ${e.seq}: ${why}`); };
  const state = foldOfLedger(join(caseDir, "ledger.sqlite"));

  // every payload is exactly the shape its type defines; an entry the fold refused is a lie too
  for (const e of evidence) {
    const why = isObj(e.payload) ? evidencePayloadProblem(e.type as never, e.payload) : "the payload is not a mapping";
    if (why !== null) bad(e, why);
  }
  const evSeqs = new Set(evidence.map((e) => e.seq));
  for (const sk of state.skipped) if (evSeqs.has(sk.seq)) bad(entries.find((x) => x.seq === sk.seq)!, `the fold skipped this entry: ${sk.reason}`);

  // the org each entry was written under: the one its run bound (the latest run that had started), else the small org of the person
  const { orgOf, problem: orgProblem } = orgOfEntry(caseDir, entries);
  if (orgProblem !== null) problems.push(orgProblem);

  // every sign-off: who signed, in which seat, with which flag
  for (const e of evidence) {
    if (e.type !== "evidence.frozen" && e.type !== "exhibit.transferred") continue;
    for (const why of signOffProblems(e, orgOf(e))) bad(e, why);
  }

  // ---- the frozen set ----
  const freezes = evidence.filter((e) => e.type === "evidence.frozen");
  if (freezes.length > 0) {
    const first = freezes[0]!;
    const fp = first.payload as unknown as { set_hash: string; count: number; blob: unknown };
    for (const f of freezes.slice(1)) {
      const q = f.payload as unknown as { set_hash: string; count: number; blob: { blob?: string } };
      if (q.set_hash !== fp.set_hash || q.count !== fp.count || q.blob?.blob !== (fp.blob as { blob?: string }).blob) bad(f, "this freeze sign-off names another set than the first freeze sign-off");
    }
    const raw = readSet(caseDir, fp.blob);
    const why = raw === null ? "the frozen set's blob is missing, corrupt or not JSON" : frozenSetProblem(raw);
    if (why !== null) bad(first, why);
    else {
      const set = raw as FrozenSet;
      if (set.set_hash !== fp.set_hash) bad(first, "the freeze records a set hash other than the set's own");
      if (set.items.length !== fp.count) bad(first, `the freeze says ${fp.count} cards and the set holds ${set.items.length}`);
      // the cards of the case's own lookups, as they stood when the freeze was first signed
      // judged against the lookups that had FINISHED before it: the ledger as it stood at the entry before the first sign-off
      const before = fold(entries.filter((x) => x.seq < first.seq));
      const queries: FrozenQuery[] = Object.values(before.queries).map((q) => {
        const issued = entries.find((x) => x.seq === q.issued_seq);
        const pl = (issued?.payload ?? {}) as unknown as { bound?: Record<string, Json>; text?: string; window?: { from: string | null; to: string | null } };
        return { id: q.id, card: q.card, source: q.source, pivot: q.pivot, purpose: q.purpose, status: q.status, rows: q.rows, rows_hash: q.rows_hash, ask: { source: q.source, text: q.text, bound: pl.bound ?? {}, window: pl.window ?? q.window } };
      });
      const want = expectedItems(queries);
      for (const w of want) {
        const got = set.items.find((i) => i.card === w.card);
        if (got === undefined) bad(first, `the case read the card ${w.card} before the freeze and the set omits it`);
        else for (const k of ["query_hash", "rows_hash", "source", "row_count"] as const) if (got[k] !== w[k]) bad(first, `the set's ${k} for the card ${w.card} is not the one the case's own lookup recorded`);
      }
      for (const i of set.items) if (!want.some((w) => w.card === i.card)) bad(first, `the set holds the card ${i.card}, which is no card of a lookup the case made`);
      // every item's rows hash again, from the rows themselves: the stored result, else the card when it shows every row
      for (const i of set.items) {
        const q = Object.values(state.queries).find((x) => x.card === i.card);
        const card = state.cards[i.card];
        if (q === undefined || card === undefined) continue;
        const back = rowsBack(caseDir, entries, q);
        if (back !== null && rowsHashOf(back.columns, back.rows) !== i.rows_hash) bad(first, `the rows of the card ${i.card} hash differently from the set's rows_hash`);
        else if (back === null && card.rows.length === card.row_count && rowsHashOf(card.columns, card.rows) !== i.rows_hash) bad(first, `the rows of the card ${i.card} hash differently from the set's rows_hash`);
        if (card.row_count !== i.row_count) bad(first, `the card ${i.card} has ${card.row_count} rows and the set says ${i.row_count}`);
      }
      // a freeze reads only inside the signed scope
      let scope: ScopeRecord | null = null;
      for (const e of entries) {
        if (e.seq >= first.seq) break;
        if (e.type === "plan.proposed") scope = null;
        if (e.type === "plan.accepted" && isObj(e.payload)) scope = isObj(e.payload.scope) ? (e.payload.scope as unknown as ScopeRecord) : null;
      }
      if (scope === null) bad(first, "the set was frozen with no signed scope: a frozen set reads only inside the scope its plan gate signed");
      else {
        for (const w of want) {
          const q = queries.find((x) => x.card === w.card)!;
          const why = scopeRefusal(scope, { source: q.source, window: q.ask.window, bound: q.ask.bound, made: 0 });
          if (why !== null) bad(first, `the card ${w.card} is outside the signed scope: ${why}`);
        }
      }
    }
    for (const e of entries) {
      if (e.type === "query.issued" && e.seq > first.seq) bad(e, `a lookup was issued after the freeze (the set was first signed at entry ${first.seq}): a case with a frozen set asks nothing more`);
      if ((e.type === "query.result" || e.type === "query.failed") && e.seq > first.seq) bad(e, `a lookup finished after the freeze (the set was first signed at entry ${first.seq}): a freeze is signed when every lookup of the case has finished, and a case with a frozen set asks nothing more`);
    }
  }

  // ---- the exhibits ----
  for (const x of Object.values(state.evidence?.exhibits ?? {})) {
    const key = `${x.exhibit} copy ${x.copy}`;
    const regEntry = entries.find((e) => e.seq === x.seq)!;
    const regCard = state.cards[x.card];
    if (regCard === undefined) bad(regEntry, `${key}: the register's card ${x.card} is no card of the case`);
    else {
      const regQ = regCard.query === null ? undefined : state.queries[regCard.query];
      const back = regQ === undefined ? null : rowsBack(caseDir, entries, regQ);
      const columns = back?.columns ?? regCard.columns;
      const rows = back?.rows ?? regCard.rows;
      const found = registerRowOf(rowObjects(columns, rows), x.exhibit, x.copy);
      if (!("row" in found)) bad(regEntry, `${key}: the register's card ${x.card} holds no row for this copy${found.why === "" ? "" : ` (copy_no: ${found.why})`}`);
      else {
        const row = found.row;
        for (const [col, mine] of [["claimed_hash", x.claimed_hash], ["bytes", x.bytes], ["condition", x.condition]] as const) {
          if (Object.hasOwn(row, col) && row[col] !== mine) bad(regEntry, `${key}: the register's row says ${col} ${JSON.stringify(row[col])}, not ${JSON.stringify(mine)}`);
        }
      }
    }
    const v = x.verified;
    if (v === null) continue;
    const vEntry = entries.find((e) => e.seq === v.seq)!;
    const card = state.cards[v.card];
    if (card === undefined) { bad(vEntry, `${key}: the rows' card ${v.card} is no card of the case`); continue; }
    const q = card.query === null ? undefined : state.queries[card.query];
    const back = q === undefined ? null : rowsBack(caseDir, entries, q);
    if (back === null) { bad(vEntry, `${key}: the rows of the card ${v.card} cannot be read back from the stored result`); continue; }
    const objs = rowObjects(back.columns, back.rows);
    const computed = exhibitHash(objs as never);
    if (computed !== v.computed_hash) bad(vEntry, `${key}: the hash recomputed over the card's rows is ${computed.slice(0, 12)}..., not the ${v.computed_hash.slice(0, 12)}... recorded`);
    if (v.rows !== back.rows.length) bad(vEntry, `${key}: the record says ${v.rows} rows and the card's result holds ${back.rows.length}`);
    if (v.match !== (v.computed_hash === x.claimed_hash)) bad(vEntry, `${key}: the match flag (${v.match}) is not whether the computed hash equals the claimed one`);
    if (objs.some((r) => Object.hasOwn(r, "host") && r.host !== x.host)) bad(vEntry, `${key}: the rows are another host's than ${x.host}`);
  }

  // ---- custody ----
  let frozenCards: Set<string> | null = null;
  if (state.evidence?.frozen?.complete === true) {
    const raw = readSet(caseDir, state.evidence.frozen.blob);
    frozenCards = raw !== null && frozenSetProblem(raw) === null ? new Set((raw as FrozenSet).items.map((i) => i.card)) : null;
  }
  for (const why of lineageProblems(state, { frozenCards })) problems.push(why);
  return { ok: problems.length === 0, checked: true, problems };
}


/**
 * Why one signed entry (a freeze, a transfer or a hold sign-off) is not a sign-off the bound org allows: a person holds the seat they sign as at the entry's time; a persona signs only in a synthetic org, is
 * recorded simulated with the person who made it act, is in the org and plays the seat it signs; no other actor signs; a freeze seat acts as the kind it must. [] for a sign-off that holds.
 */
export function signOffProblems(e: Entry, org: Org | null): string[] {
  const p = e.payload as unknown as Record<string, unknown>;
  if (!isStr(p.seat)) return [];
  const out: string[] = [];
  const a = e.actor;
  if (a.kind === "human") {
    if (Object.hasOwn(p, "simulated")) out.push("a person's sign-off is not simulated");
    if (org === null) return [...out, "no org was bound to read the seat from"];
    if (org.id !== SMALL_ORG_ID && !seatsHeld(org, { person: a.id }, e.ts).some((s) => s.id === p.seat)) out.push(`${a.id} does not hold the seat ${p.seat} at ${e.ts}`);
  } else if (a.kind === "persona") {
    if (org === null || org.synthetic !== true) return [`a persona signs only in a synthetic setup (${a.id}); this case's org is ${org === null ? "none" : "not synthetic"}`];
    if (p.simulated !== true || !isStr(p.played_by)) out.push("a persona's sign-off is recorded simulated, with the person who made it act");
    const persona = org.personas.find((x) => x.id === a.id);
    if (persona === undefined) out.push(`the persona ${a.id} is not in the org the run bound`);
    else if (persona.seat !== p.seat || a.seat !== p.seat) out.push(`the persona ${a.id} plays the seat ${persona.seat}, not ${String(p.seat)}`);
  } else {
    return [`an actor of kind ${a.kind} signs nothing; only a person, or a persona in a synthetic setup, signs`];
  }
  if (e.type === "evidence.frozen" && org !== null && org.id !== SMALL_ORG_ID) {
    const seat = org.seats.find((s) => s.id === p.seat);
    const kind = FREEZE_KINDS[p.seat as string];
    if (seat !== undefined && kind !== undefined && !seat.acts_as.includes(kind)) out.push(`the seat ${String(p.seat)} does not act as ${kind}`);
  }
  return out;
}

/** The org an entry was written under: the one the latest run before it bound, else the small org of the person who wrote it. */
export function orgOfEntry(caseDir: string, entries: readonly Entry[]): { orgOf: (e: Entry) => Org | null; problem: string | null } {
  let orgs = new Map<number, Org>();
  let problem: string | null = null;
  try { orgs = orgsOfRuns(caseDir, entries); } catch (err) { problem = `the org of a run cannot be read: ${(err as Error).message}`; }
  const runStarts = entries.filter((e) => e.type === "run.started").map((e) => e.seq);
  return {
    problem,
    orgOf: (e) => {
      const at = runStarts.filter((s) => s < e.seq).pop();
      if (at !== undefined) return orgs.get(at) ?? null;
      return e.actor.kind === "human" ? smallOrg(e.actor.id) : null;
    },
  };
}

/** No line for a case with no evidence; else `evidence: ok, ...` or `evidence: BROKEN: <the first difference>`. */
export function evidenceLines(r: EvidenceReport): string[] {
  if (!r.checked) return [];
  return [r.ok ? "evidence: ok, the frozen set, the exhibits' hashes and custody, and the sign-offs recompute" : `evidence: BROKEN: ${r.problems[0] ?? "it differs"}`];
}
