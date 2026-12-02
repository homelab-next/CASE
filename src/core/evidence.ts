// Evidence objects (slice 24, P11): the pure rules, browser-safe. A frozen set of the cards a case has read (one blob and a hash), exhibits (the modelled images of a host: registered from the
// lake's register, verified by code, moved by two-person transfers) and the one lineage function that says whether a product rests on them. Labels only: nothing here refuses a READ, or looks at who
// is asking. Every count has a per-item and a total cap; every typed input has one spelling.
import { cardRefs } from "./state/cites";
import { isObj, isStr } from "./state/guards";
import type { CaseState } from "./state/types";
import type { Json } from "./canonical";
import { SECTIONS } from "./types";
import type { Draft, Section } from "./types";

/** PATH's own limits of a truth's statements (what a simulated witness may say); a test keeps them equal. */
export const STATEMENT_LIMITS = { items: 32, text: 300, id: 32 } as const;
/** Items in a frozen set 64; exhibits in a case 16 (each with at most two copies); transfers of an exhibit 8; holds on a case 4; terms of a transfer 500 characters. */
export const EVIDENCE_LIMITS = { items: 64, exhibits: 16, transfers: 8, holds: 4, copies: 2, terms: 500, text: 200 } as const;
/** The seat that holds an exhibit when it is registered: the first transfer goes from it. */
export const CUSTODY_START = "custodian";
/** The seats whose sign-offs freeze a set (ids in the evidence overlay's org; verify also holds each to the seat kind it must act as). */
export const FREEZE_SEATS: readonly string[] = ["custodian", "authorizer"];
/** The seat kind each freeze seat must act as. */
export const FREEZE_KINDS: Readonly<Record<string, string>> = { custodian: "custodian", authorizer: "authorizer" };
/** The seats that read an exhibit (the kind `evidence-examiner`); the custody chain of an exhibit a product rests on ends at one of them. */
export const EXAMINER_SEATS: readonly string[] = ["examiner", "second-examiner"];
export const EXHIBIT_CONDITIONS = ["original", "re-imaged", "superseded"] as const;

export const PLAIN_TEXT = (x: unknown, max: number): x is string => isStr(x) && x !== "" && x.length <= max && x === x.trim();
const PLAIN = PLAIN_TEXT;
export const EXHIBIT_ID = /^EX-[0-9]{4}$/;
const SEAT_ID = /^[a-z][a-z0-9-]{0,47}$/;
const isCount = (x: unknown, lo: number, hi: number): x is number => Number.isSafeInteger(x) && (x as number) >= lo && (x as number) <= hi;

/**
 * The register's row for one copy of an exhibit, compared EXACTLY: the id is the canonical `EX-` and four digits, the copy number is the integer itself (a JSON 1.0 is the integer 1; the strings "1", "01", "1.0", " 1" are
 * aliases and are not coerced). Either `row`, or `why`: the sentence for a row that names this exhibit in some other spelling, or "" when the register has no such row.
 */
export function registerRowOf<R extends Record<string, unknown>>(rows: readonly R[], exhibit: string, copy: number): { row: R } | { why: string } {
  const row = rows.find((r) => r.exhibit_id === exhibit && r.copy_no === copy);
  if (row !== undefined) return { row };
  const alias = rows.find((r) => isStr(r.exhibit_id) && r.exhibit_id.trim().toUpperCase() === exhibit && r.exhibit_id !== exhibit);
  if (alias !== undefined) return { why: `the register writes the exhibit as ${JSON.stringify(alias.exhibit_id)}, not the canonical ${exhibit}` };
  const odd = rows.find((r) => r.exhibit_id === exhibit && !Number.isSafeInteger(r.copy_no) && String(r.copy_no).trim().replace(/^[+0]+/, "").replace(/\.0+$/, "") === String(copy));
  if (odd !== undefined) return { why: `the register's copy_no for ${exhibit} is ${JSON.stringify(odd.copy_no)}, an alias: a copy number is the whole number ${copy} itself` };
  return { why: "" };
}

// ---------- the frozen set's shapes (its hashes are src/core/evidence-set.ts's: this file is browser-safe and hashes nothing) ----------
export interface QueryAsk { source: string; text: string; bound: Record<string, Json>; window: { from: string | null; to: string | null } }
export interface FrozenItem { card: string; query_hash: string; rows_hash: string; source: string; row_count: number }
export interface FrozenSet { format: 1; items: FrozenItem[]; set_hash: string }
/** What a finished lookup of the case is, as a freeze reads it. */
export interface FrozenQuery { id: string; card: string | null; source: string; pivot: string | null; purpose: string; status: string; rows: number | null; rows_hash: string | null; ask: QueryAsk }
export const HEX64 = /^[0-9a-f]{64}$/;
export const CARD_ID = /^c[0-9]{1,9}$/;
export const ITEM_KEYS = ["card", "query_hash", "rows_hash", "source", "row_count"];
export const byCard = (a: FrozenItem, b: FrozenItem): number => (a.card < b.card ? -1 : a.card > b.card ? 1 : 0);

// ---------- the four ledger entries ----------
export type EvidenceEntryType = "evidence.frozen" | "exhibit.registered" | "exhibit.verified" | "exhibit.transferred";
export const EVIDENCE_ENTRY_TYPES: readonly EvidenceEntryType[] = ["evidence.frozen", "exhibit.registered", "exhibit.verified", "exhibit.transferred"];
/** A sign-off's own fields (a gate.signed's): `simulated: true` and `played_by` together, only for a persona's, in a synthetic setup. */
const SIM = ["simulated", "played_by"];
const KEYS: Record<EvidenceEntryType, readonly string[]> = {
  "evidence.frozen": ["set_hash", "count", "blob", "seat"],
  "exhibit.registered": ["exhibit", "copy", "host", "claimed_hash", "bytes", "condition", "card"],
  "exhibit.verified": ["exhibit", "copy", "computed_hash", "match", "card", "rows"],
  "exhibit.transferred": ["exhibit", "copy", "n", "from", "to", "terms", "seat"],
};
const SIGNED: ReadonlySet<EvidenceEntryType> = new Set(["evidence.frozen", "exhibit.transferred"]);
export const isEvidenceType = (t: unknown): t is EvidenceEntryType => (EVIDENCE_ENTRY_TYPES as readonly unknown[]).includes(t);

/** The sentence that refuses a payload that is not exactly the shape its entry type defines (key set, types, caps, enums), or null. */
export function evidencePayloadProblem(type: EvidenceEntryType, p: unknown): string | null {
  if (!isObj(p)) return `${type} is a mapping`;
  const allowed = SIGNED.has(type) ? [...KEYS[type], ...SIM] : KEYS[type];
  const extra = Object.keys(p).find((k) => !allowed.includes(k));
  if (extra !== undefined) return `${type} has no "${extra}"`;
  const missing = KEYS[type].find((k) => !Object.hasOwn(p, k));
  if (missing !== undefined) return `${type} needs "${missing}"`;
  if (SIGNED.has(type)) {
    const hasSim = Object.hasOwn(p, "simulated"), hasBy = Object.hasOwn(p, "played_by");
    if (hasSim !== hasBy) return `${type}: simulated and played_by are given together`;
    if (hasSim && (p.simulated !== true || !PLAIN(p.played_by, EVIDENCE_LIMITS.text))) return `${type}: a simulated sign-off is simulated: true with the person who made the persona act`;
  }
  const hex = (k: string): string | null => (isStr(p[k]) && HEX64.test(p[k] as string) ? null : `${type}'s ${k} is 64 lower-case hex digits`);
  const exhibit = (): string | null => (isStr(p.exhibit) && EXHIBIT_ID.test(p.exhibit) ? (isCount(p.copy, 1, EVIDENCE_LIMITS.copies) ? null : `${type}'s copy is 1 or 2`) : `${type}'s exhibit is EX- and four digits`);
  const cardId = (): string | null => (isStr(p.card) && CARD_ID.test(p.card) ? null : `${type}'s card is a card id`);
  switch (type) {
    case "evidence.frozen":
      return hex("set_hash") ?? (isCount(p.count, 1, EVIDENCE_LIMITS.items) ? null : `${type}'s count is a whole number from 1 to ${EVIDENCE_LIMITS.items}`)
        ?? (isObj(p.blob) && isStr(p.blob.blob) && HEX64.test(p.blob.blob) && isCount(p.blob.bytes, 0, Number.MAX_SAFE_INTEGER) && Object.keys(p.blob).every((k) => k === "blob" || k === "bytes" || k === "media") ? null : `${type}'s blob is a blob ref`)
        ?? (FREEZE_SEATS.includes(p.seat as string) ? null : `${type}'s seat is one of ${FREEZE_SEATS.join(", ")}`);
    case "exhibit.registered":
      return exhibit() ?? (PLAIN(p.host, EVIDENCE_LIMITS.text) ? null : `${type}'s host is a trimmed text of at most ${EVIDENCE_LIMITS.text} characters`) ?? hex("claimed_hash")
        ?? (isCount(p.bytes, 0, Number.MAX_SAFE_INTEGER) ? null : `${type}'s bytes is a whole number of 0 or more`)
        ?? ((EXHIBIT_CONDITIONS as readonly unknown[]).includes(p.condition) ? null : `${type}'s condition is one of ${EXHIBIT_CONDITIONS.join(", ")}`) ?? cardId();
    case "exhibit.verified":
      return exhibit() ?? hex("computed_hash") ?? (typeof p.match === "boolean" ? null : `${type}'s match is true or false`) ?? cardId()
        ?? (isCount(p.rows, 0, Number.MAX_SAFE_INTEGER) ? null : `${type}'s rows is a whole number of 0 or more`);
    case "exhibit.transferred":
      return exhibit() ?? (isCount(p.n, 1, EVIDENCE_LIMITS.transfers) ? null : `${type}'s n is a whole number from 1 to ${EVIDENCE_LIMITS.transfers}`)
        ?? (isStr(p.from) && SEAT_ID.test(p.from) && isStr(p.to) && SEAT_ID.test(p.to) ? null : `${type}'s from and to are seat ids`)
        ?? (p.from === p.to ? `${type}: an exhibit goes from one seat to another` : null)
        ?? (PLAIN(p.terms, EVIDENCE_LIMITS.terms) ? null : `${type}'s terms are a trimmed text of 1 to ${EVIDENCE_LIMITS.terms} characters`)
        ?? (p.seat === p.from || p.seat === p.to ? null : `${type}'s seat is the giver's (from) or the receiver's (to)`);
  }
}

// ---------- lineage ----------
/** The variants of a product that rest on the frozen set and the custody chain: a forensic examination and an investigation. */
export const EVIDENCE_VARIANTS: readonly string[] = ["forensic", "investigative"];
export const isEvidenceProduct = (p: { variant?: unknown }): boolean => isStr(p.variant) && EVIDENCE_VARIANTS.includes(p.variant);
const NARRATIVE = SECTIONS.filter((k): k is Exclude<Section, "key_findings"> => k !== "key_findings");
/** Every card a draft cites: its findings' cites, the narrative's, and the cards its text names. Sorted. */
export function citesOfDraft(d: Draft): string[] {
  const ids = new Set<string>([...d.product.key_findings.flatMap((f) => f.cites), ...(d.cited ?? [])]);
  for (const k of NARRATIVE) for (const id of cardRefs(d.product[k])) ids.add(id);
  return [...ids].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}
export interface LineageOptions {
  /** Check this draft (the one about to be published) instead of every published product. */
  draft?: Draft;
  /** The card ids of the frozen set (read from its blob), or null when it cannot be read. Without a complete freeze the set is empty. */
  frozenCards?: ReadonlySet<string> | null;
  /** The seats that read an exhibit; the chain of an exhibit a product rests on ends at one of them. */
  examiners?: readonly string[];
}
/** The cards a card rests on: itself, or (a card code derived) the cards it was derived from, all the way down. */
function leaves(state: CaseState, id: string, seen = new Set<string>()): string[] {
  if (seen.has(id)) return [];
  seen.add(id);
  const c = state.cards[id];
  const from = c?.derived?.from;
  return from !== undefined && from.length > 0 ? from.flatMap((f) => leaves(state, f, seen)) : [id];
}
/**
 * Why the evidence products of a case (or one draft) do not rest on evidence they may rest on: [] for a custody chain that holds. Pure: one function for verify, the publish check and the scorer. A product of
 * a forensic or investigative variant must cite only cards in the frozen set (directly, or derived from members), and every card read from an exhibit's copy must come from a copy that is verified, whose
 * computed hash matches the claimed one, and whose chain of complete transfers ends at an examiner seat. Each sentence names the card and what it rests on.
 */
export function lineageProblems(state: CaseState, opts: LineageOptions = {}): string[] {
  const drafts = opts.draft !== undefined ? [opts.draft] : state.published.flatMap((p) => { const d = state.drafts.find((x) => x.hash === p.draft_hash); return d === undefined ? [] : [d]; });
  const ev = state.evidence;
  const examiners = opts.examiners ?? EXAMINER_SEATS;
  const frozen = ev?.frozen !== undefined && ev.frozen !== null && ev.frozen.complete ? (opts.frozenCards ?? null) : new Set<string>();
  const out: string[] = [];
  for (const d of drafts) {
    if (!isEvidenceProduct(d.product)) continue;
    const where = `product of draft ${d.hash.slice(0, 8)}`;
    for (const cite of citesOfDraft(d)) {
      if (!Object.hasOwn(state.cards, cite)) { out.push(`custody: ${where} cites ${cite}, which is not a card of the case`); continue; }
      for (const leaf of leaves(state, cite)) {
        if (frozen === null) { out.push(`custody: ${where} cites ${cite}, and the frozen set it rests on cannot be read`); continue; }
        if (!frozen.has(leaf)) out.push(`custody: ${where} cites ${cite}${leaf === cite ? "" : ` (derived from ${leaf})`}, which is not in the frozen evidence set${ev?.frozen?.complete === true ? "" : " (no set is frozen and signed by both seats)"}`);
        for (const x of Object.values(ev?.exhibits ?? {})) {
          if (x.verified === null || x.verified.card !== leaf) continue;
          const copy = `${x.exhibit} copy ${x.copy}`;
          if (!x.verified.match) out.push(`custody: ${where} cites ${cite}, read from ${copy}, whose computed hash does not match the claimed one`);
          const last = x.transfers.filter((t) => t.complete).length;
          if (last === 0 || !examiners.includes(x.holder)) out.push(`custody: ${where} cites ${cite}, read from ${copy}, whose custody chain ends at ${x.holder}, not at an examiner seat`);
        }
      }
    }
    // the exhibits a forensic product names are exhibits the case registered, and at least one copy of each was verified and matches its claimed hash
    for (const id of d.product.variant === "forensic" ? d.product.exhibits ?? [] : []) {
      const copies = Object.values(ev?.exhibits ?? {}).filter((x) => x.exhibit === id);
      if (copies.length === 0) out.push(`custody: ${where} names the exhibit ${id}, which the case never registered`);
      else if (!copies.some((x) => x.verified !== null && x.verified.match)) out.push(`custody: ${where} names the exhibit ${id}, no copy of which was verified to match its claimed hash`);
    }
    // a copy registered and never verified has no rows card of its own: a product that cites its register's rows rests on an exhibit nobody checked
    const cited = citesOfDraft(d).flatMap((c) => leaves(state, c));
    for (const x of Object.values(ev?.exhibits ?? {})) {
      if (x.verified === null && cited.includes(x.card)) out.push(`custody: ${where} cites the register's rows of ${x.exhibit} copy ${x.copy}, which was never verified`);
    }
  }
  return [...new Set(out)];
}

/** The refusal of every lookup once a set is being frozen (from the first sign-off): the reason names the set. Null for a case with no freeze. Nothing here reads who is asking or a label. */
export function frozenRefusal(state: CaseState): string | null {
  const f = state.evidence?.frozen;
  if (f === undefined || f === null) return null;
  return `this case's evidence set is frozen (set ${f.set_hash.slice(0, 12)}, ${f.count} ${f.count === 1 ? "card" : "cards"}, first signed at entry ${f.seq}): it asks nothing more, and later stages read only the set's cards`;
}
