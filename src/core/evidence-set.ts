// The hashes of evidence objects (slice 24): a lookup's, a result's, a frozen set's, and the set's own shape check (which recomputes its hash). Split from src/core/evidence.ts, which is browser-safe and hashes nothing.
import { canonical } from "./canonical";
import type { Json } from "./canonical";
import { byCard, CARD_ID, EVIDENCE_LIMITS, HEX64, ITEM_KEYS, PLAIN_TEXT } from "./evidence";
import type { FrozenItem, FrozenQuery, FrozenSet, QueryAsk } from "./evidence";
import { sha256Hex } from "./hash";
import { isObj, isStr } from "./state/guards";

const PLAIN = PLAIN_TEXT;
const isCount = (x: unknown, lo: number, hi: number): x is number => Number.isSafeInteger(x) && (x as number) >= lo && (x as number) <= hi;

// ---------- hashes ----------
/** What a lookup asked: its source, its text as sent, the values it was bound to and the window it used. */
export const queryHashOf = (q: QueryAsk): string => sha256Hex(canonical({ source: q.source, text: q.text, bound: q.bound, window: q.window } as unknown as Json));
/** sha256Hex(canonical({ columns, rows })): the rows_hash a query.result records (src/modules/runner.ts keeps the same formula). */
export const rowsHashOf = (columns: string[], rows: Json[][]): string => sha256Hex(canonical({ columns, rows } as unknown as Json));
export const setHashOf = (items: readonly FrozenItem[]): string => sha256Hex(canonical(items as unknown as Json));

// ---------- the frozen set ----------

/** A set of these items: sorted by card id, with its hash. */
export function makeFrozenSet(items: readonly FrozenItem[]): FrozenSet {
  const sorted = items.map((i) => ({ card: i.card, query_hash: i.query_hash, rows_hash: i.rows_hash, source: i.source, row_count: i.row_count })).sort(byCard);
  return { format: 1, items: sorted, set_hash: setHashOf(sorted) };
}

/** The sentence that refuses a blob that is not exactly a frozen set (key set, types, caps, order, hash), or null. */
export function frozenSetProblem(x: unknown): string | null {
  if (!isObj(x)) return "a frozen set is a mapping of format, items and set_hash";
  const keys = Object.keys(x);
  if (keys.length !== 3 || !keys.includes("format") || !keys.includes("items") || !keys.includes("set_hash")) return "a frozen set has exactly format, items and set_hash";
  if (x.format !== 1) return "a frozen set's format is 1";
  if (!Array.isArray(x.items)) return "a frozen set's items are a list";
  if (x.items.length === 0) return "a frozen set holds at least one item";
  if (x.items.length > EVIDENCE_LIMITS.items) return `a frozen set holds at most ${EVIDENCE_LIMITS.items} items`;
  for (const [i, it] of x.items.entries()) {
    if (!isObj(it) || Object.keys(it).length !== ITEM_KEYS.length || !ITEM_KEYS.every((k) => Object.hasOwn(it, k))) return `item ${i + 1} has exactly ${ITEM_KEYS.join(", ")}`;
    if (!isStr(it.card) || !CARD_ID.test(it.card)) return `item ${i + 1}'s card is a card id`;
    if (!isStr(it.query_hash) || !HEX64.test(it.query_hash) || !isStr(it.rows_hash) || !HEX64.test(it.rows_hash)) return `item ${i + 1}'s hashes are 64 lower-case hex digits`;
    if (!PLAIN(it.source, EVIDENCE_LIMITS.text)) return `item ${i + 1}'s source is a trimmed text of at most ${EVIDENCE_LIMITS.text} characters`;
    if (!isCount(it.row_count, 0, Number.MAX_SAFE_INTEGER)) return `item ${i + 1}'s row_count is a whole number of 0 or more`;
  }
  const items = x.items as FrozenItem[];
  for (let i = 1; i < items.length; i++) {
    if (items[i - 1]!.card === items[i]!.card) return `the card ${items[i]!.card} is in the set twice`;
    if (byCard(items[i - 1]!, items[i]!) > 0) return "a frozen set's items are sorted by card";
  }
  if (x.set_hash !== setHashOf(items)) return "the set's hash is not the hash of its items";
  return null;
}


/**
 * The items a freeze holds: one for each finished lookup of a catalogue pivot (never an estimate or a verify) that made a card, sorted by card. The one function the writer builds the set with and verify
 * rebuilds it with, so a set that omits a card or holds another is told by comparing. A lookup the scope record does not cover is the scope's to refuse (verifyScope), and the writer refuses a freeze outside it.
 */
export function expectedItems(queries: readonly FrozenQuery[]): FrozenItem[] {
  const items: FrozenItem[] = [];
  for (const q of queries) {
    if (q.status !== "done" || q.pivot === null || q.card === null || q.rows === null || q.rows_hash === null) continue;
    if (q.purpose !== "result" && q.purpose !== "playbook") continue;
    items.push({ card: q.card, query_hash: queryHashOf(q.ask), rows_hash: q.rows_hash, source: q.source, row_count: q.rows });
  }
  return items.sort(byCard);
}

