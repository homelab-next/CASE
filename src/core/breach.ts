// The counts of a breach assessment (slice 23, #35), pure and browser-safe: computed in code, never by a model, from the rows of the stores-touched lookup (the stores and shares an account's actions touched, joined to the data
// inventory). The records are those the actions touched in stores the inventory marks personal; the stores are those, counted once each; the categories are the personal data they hold, sorted and unique. At most 64
// categories and 64 stores: one over is refused with a sentence, never cut. The compute stage records what it read and verify runs this again over the stored rows.
import { isObj, isStr } from "./state/guards";

export const BREACH_LIMITS = { categories: 64, stores: 64 } as const;
export interface BreachCounts { records: number; stores: number; categories: string[] }
/** What the compute stage records, once: the pivot it counted, each result it read (as compare's results are) and the output. */
export interface BreachInputs { format: 1; pivot: string; results: { card: string; step: string; pivot: string; blob: string; partial?: string; limit?: number }[]; output: BreachCounts | null }

const NEEDED = ["store", "share", "data_class", "pii_categories", "records_touched"] as const;

/** The counts over several results as one: the same store and share in two results is one store. A sentence when a column is missing, a count is not a whole number of 0 or more, or a cap is passed. */
export function breachCountsOf(sets: readonly { columns: readonly string[]; rows: readonly unknown[][] }[]): BreachCounts | string {
  let records = 0;
  const stores = new Set<string>();
  const categories = new Set<string>();
  for (const set of sets) {
    const at: Record<string, number> = {};
    for (const k of NEEDED) {
      const i = set.columns.indexOf(k);
      if (i < 0) return `the result has no ${k} column`;
      at[k] = i;
    }
    for (const r of set.rows) {
      if (r[at.data_class!] !== "personal") continue;
      const touched = r[at.records_touched!];
      if (touched !== null && !(typeof touched === "number" && Number.isSafeInteger(touched) && touched >= 0)) return "a records_touched is not a whole number of 0 or more";
      records += touched === null ? 0 : touched;
      stores.add(`${String(r[at.store!])}\0${String(r[at.share!])}`);
      const cats = r[at.pii_categories!];
      if (typeof cats === "string" && cats !== "") for (const c of cats.split(",")) if (c.trim() !== "") categories.add(c.trim());
    }
  }
  if (categories.size > BREACH_LIMITS.categories) return `the stores hold ${categories.size} categories of personal data; at most ${BREACH_LIMITS.categories} categories are counted`;
  if (stores.size > BREACH_LIMITS.stores) return `${stores.size} personal stores were touched; at most ${BREACH_LIMITS.stores} stores are counted`;
  if (!Number.isSafeInteger(records)) return "the records touched are not a safe integer";
  return { records, stores: stores.size, categories: [...categories].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)) };
}

export const breachCounts = (columns: readonly string[], rows: readonly unknown[][]): BreachCounts | string => breachCountsOf([{ columns, rows }]);

/** Why an output is not exactly `{ records, stores, categories }`, or null. */
export function breachOutputProblem(x: unknown): string | null {
  if (!isObj(x)) return "a breach count is a mapping of records, stores and categories";
  const extra = Object.keys(x).find((k) => !["records", "stores", "categories"].includes(k));
  if (extra !== undefined) return `a breach count has no "${extra}"`;
  if (!Number.isSafeInteger(x.records) || (x.records as number) < 0) return "a breach count's records is a whole number of 0 or more";
  if (!Number.isSafeInteger(x.stores) || (x.stores as number) < 0 || (x.stores as number) > BREACH_LIMITS.stores) return `a breach count's stores is a whole number from 0 to ${BREACH_LIMITS.stores}`;
  const c = x.categories;
  if (!Array.isArray(c) || !c.every((v) => isStr(v) && v !== "")) return "a breach count's categories are a list of texts";
  if (c.length > BREACH_LIMITS.categories) return `a breach count holds at most ${BREACH_LIMITS.categories} categories`;
  if (c.some((v, i) => i > 0 && !((c[i - 1] as string) < (v as string)))) return "a breach count's categories are sorted and unique";
  return null;
}
