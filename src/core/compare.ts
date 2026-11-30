// compare (slice 16): profile results and declared quality notes in, conformance items out. Pure and deterministic: no model, no clock,
// no I/O beyond the `rowsOf` callback, which reads a stored result blob (the full rows, never a card's preview). verify runs the same code
// over the same recorded blobs, so a replay, a live run and a recomputation give the same items.
//
// Rule kinds:
// - gap: over the window's buckets (on UTC bucket boundaries, as the profile pivots' labels are), each maximal run of buckets whose count is
//   under `min` (a missing bucket counts 0) is a deviate item, clipped to the window; a bucket the window cuts short needs `min` pro-rated to
//   its part inside the window (roundDiv), and one whose share is 0 is not checked; with no run, one conform item. With `from_hour` and
//   `to_hour`, only the buckets that start in those UTC hours of the day are checked (a source quiet at night by design has no gap at night),
//   and a run ends where they end.
// - coverage: each value of the expected result's key with no observed row is a deviate item (past COVERAGE_ITEMS_MAX, one item listing
//   them, their count its amount in `values`); with none, one conform item.
// - duplicate: over the window's buckets (aligned as a gap's), each maximal run of buckets whose count of rows written more than once is
//   over 0 is a deviate item over those buckets; with none, one conform item. The profile pivot counts per bucket (pivot v0.4.1's
//   dns_duplicate_keys gives one row per hour), so no duplicate is lost to a row limit however many there are.
// - no-rows (slice 21): every row of the pivot's result is a deviate item keyed by a named column (the control for critical findings); none gives one conform item.
// - max (slice 21): per value of a key column, an aggregate (status.ts's `aggregate`) of a column at most N; each value over it is a deviate item.
// - baseline (slice 21): the members a bound baseline declares of a kind against the values of a key column observed: a declared member not observed is a deviate
//   item of cause coverage, an observed one not declared of cause other. The three give at most RULE_ITEMS_MAX items; past it, one merged item counts the rest.
// Declared notes with a kind are declared deviate items; a dated one only when it overlaps the window, clipped to it. A rule whose result did
// not finish, or may be cut (partial, or as many rows as its row limit), gives an unknown item with cause other.
import type { Json } from "./canonical";
import { CAUSES } from "./envelope";
import type { Cause, CrCoverage, CrItem, Interval } from "./envelope";
import { roundDiv } from "./score";
import { isObj, isStr } from "./state/guards";
import { aggregate, METRIC_AGGS } from "./status";
import type { MetricAgg } from "./status";

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

export type CompareRule =
  | { rule: "gap"; pivot: string; entity: string; bucket: string; count: string; bucket_ms: number; min: number; from_hour?: number; to_hour?: number }
  | { rule: "coverage"; pivot: string; entity: string; key: string; count: string; expected_pivot: string; expected_key: string }
  | { rule: "duplicate"; pivot: string; entity: string; bucket: string; count: string; bucket_ms: number }
  /** Slice 21: every row of the pivot's result is a deviate item keyed by `key`; none gives one conform item (the control for critical findings). */
  | { rule: "no-rows"; pivot: string; entity: string; key: string }
  /** Slice 21: per value of `key`, the aggregate `agg` of `column` is at most `max`. */
  | { rule: "max"; pivot: string; entity: string; key: string; column: string; agg: MetricAgg; max: number }
  /** Slice 21: the members the bound baseline declares of `kind` against the values of `key` the pivot observed. */
  | { rule: "baseline"; pivot: string; entity: string; key: string; baseline: string; kind: string };
export const RULE_KINDS = ["gap", "coverage", "duplicate", "no-rows", "max", "baseline"] as const;
/** The most items one no-rows, max or baseline rule gives; past it, one merged item names the first of them and counts the rest (slice 21). */
export const RULE_ITEMS_MAX = 16;
/** The rule kinds a compare stage takes (slice 16): the three of its report. The others (slice 21) are a control's test, run by the criterion. */
export const COMPARE_STAGE_KINDS = ["gap", "coverage", "duplicate"] as const;
/** A baseline a rule reads, recorded with the inputs: its id, its content hash and what it declares. */
export interface BaselineInput { id: string; hash: string; declared: { kind: string; members: string[] }[] }
/** The most items one coverage rule gives one a missing value; past it, the rule gives one item listing them, their count its amount. */
export const COVERAGE_ITEMS_MAX = 8;
/** The most missing values that one merged coverage item names; the rest are counted. */
const COVERAGE_NAMED_MAX = 32;

/** A source's quality note as compare reads it: pivot's QualityNote (v0.4.0), whose kind, amount and unit are present only when stated. */
export interface QualityNoteLike { id: string; text: string; from: string | null; to: string | null; kind?: string; amount?: number; unit?: string }
/**
 * One profile result compare read. `partial` is the reason its query's coverage gave when it was partial; `limit` is the most rows it could
 * hold (the smaller of its query's own `limit` and its source's max_rows), written when known. Each is present only when it holds something.
 */
export interface CompareResult { card: string; step: string; pivot: string; blob: string; partial?: string; limit?: number }

/** How many buckets of `bucket_ms` on UTC bucket boundaries the window [from, to) in ms touches, as compare counts them. */
export function bucketCount(from: number, to: number, bucket_ms: number): number {
  return Math.ceil((to - Math.floor(from / bucket_ms) * bucket_ms) / bucket_ms);
}

/** The row limit a query's text sets with a final `limit N`, or null when it sets none. */
export function queryRowLimit(text: string): number | null {
  const m = /\blimit\s+(\d{1,15})\s*;?\s*$/i.exec(text);
  return m === null ? null : Number(m[1]);
}
/** What compare read, recorded in one blob the compare card names. */
export interface CompareInputs {
  format: 1; rules: CompareRule[]; declared: { source: string; note: QualityNoteLike }[]; window: { from: string; to: string };
  results: CompareResult[];
  /** Only when a rule reads one (slice 21). */
  baseline?: BaselineInput;
}
export type RowsOf = (blob: string) => { columns: string[]; rows: Json[][] } | null;

const RULE_KEYS: Record<CompareRule["rule"], readonly string[]> = {
  gap: ["pivot", "entity", "bucket", "count", "bucket_ms", "min"],
  coverage: ["pivot", "entity", "key", "count", "expected_pivot", "expected_key"],
  duplicate: ["pivot", "entity", "bucket", "count", "bucket_ms"],
  "no-rows": ["pivot", "entity", "key"],
  max: ["pivot", "entity", "key", "column", "agg", "max"],
  baseline: ["pivot", "entity", "key", "baseline", "kind"],
};
/** Keys a rule of that kind may leave out. */
const OPTIONAL_KEYS: Record<CompareRule["rule"], readonly string[]> = { gap: ["from_hour", "to_hour"], coverage: [], duplicate: [], "no-rows": [], max: [], baseline: [] };
const INTEGER_KEYS = new Set(["bucket_ms", "min", "from_hour", "to_hour", "max"]);

/** Why `x` is not a list of compare rules, or null. */
export function compareRulesProblem(x: unknown, kinds: readonly string[] = RULE_KINDS): string | null {
  if (!Array.isArray(x)) return "compare rules are a list";
  for (const [i, r] of x.entries()) {
    const at = `rule ${i + 1}`;
    if (!isObj(r)) return `${at} is not an object`;
    if (!(kinds as readonly unknown[]).includes(r.rule)) return `${at}'s kind is not one of ${kinds.join(", ")}`;
    const keys = RULE_KEYS[r.rule as CompareRule["rule"]];
    const optional = OPTIONAL_KEYS[r.rule as CompareRule["rule"]];
    for (const key of Object.keys(r)) if (key !== "rule" && !keys.includes(key) && !optional.includes(key)) return `${at} has an unknown key "${key}"`;
    for (const key of keys) {
      if (!Object.hasOwn(r, key)) return `${at} needs ${key}`;
      if (!INTEGER_KEYS.has(key) && !(isStr(r[key]) && r[key] !== "")) return `${at}'s ${key} is a name`;
    }
    if (r.rule === "max") {
      if (!(METRIC_AGGS as readonly unknown[]).includes(r.agg)) return `${at}'s agg is one of ${METRIC_AGGS.join(", ")}`;
      if (!(Number.isSafeInteger(r.max) && (r.max as number) >= 0)) return `${at}'s max is a whole number of at least 0`;
    }
    if (r.rule === "gap" || r.rule === "duplicate") {
      const ms = r.bucket_ms;
      if (!(Number.isSafeInteger(ms) && (ms as number) > 0 && (HOUR_MS % (ms as number) === 0 || (ms as number) % HOUR_MS === 0))) {
        return `${at}'s bucket_ms is a positive whole number of ms that divides an hour or is a whole number of hours`;
      }
    }
    if (r.rule === "gap") {
      const ms = r.bucket_ms;
      if (!(Number.isSafeInteger(r.min) && (r.min as number) >= 1)) return `${at}'s min is a whole number of at least 1`;
      if (Object.hasOwn(r, "from_hour") !== Object.hasOwn(r, "to_hour")) return `${at} gives from_hour and to_hour together, or neither`;
      if (Object.hasOwn(r, "from_hour")) {
        const a = r.from_hour, b = r.to_hour;
        if (!(Number.isSafeInteger(a) && Number.isSafeInteger(b) && (a as number) >= 0 && (a as number) < (b as number) && (b as number) <= 24)) {
          return `${at}'s from_hour and to_hour are whole hours of the day, 0 to 24, from before to`;
        }
        if (HOUR_MS % (ms as number) !== 0) return `${at} checks hours of the day, so its bucket_ms divides an hour`;
      }
    }
  }
  return null;
}

const iso = (ms: number): string => new Date(ms).toISOString();
const lt = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * A cell as a time in ms, or null. A bucket label without a zone is UTC, and a short one is the start of its hour, day or minute
 * ("2026-01-05T13" is 13:00Z), since profile pivots bucket with substr over ISO UTC times.
 */
function timeOf(v: Json): number | null {
  if (!isStr(v)) return null;
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2})(?::(\d{2})(?::(\d{2}(?:\.\d+)?))?)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(v);
  if (m === null) return null;
  const text = `${m[1]}T${m[2] ?? "00"}:${m[3] ?? "00"}:${m[4] ?? "00"}${m[5] ?? "Z"}`;
  const t = Date.parse(text);
  return Number.isFinite(t) ? t : null;
}

/** A cell as a count (a whole number ≥ 0, or its digits), or null. */
function countOf(v: Json): number | null {
  if (typeof v === "number") return Number.isSafeInteger(v) && v >= 0 ? v : null;
  if (isStr(v) && /^\d{1,15}$/.test(v)) return Number(v);
  return null;
}

const keyOf = (v: Json): string | null => (isStr(v) ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : null);

/** A length of time in the unit it is whole in: hours when it is a whole number of them, else minutes (rounded). */
function amountOf(ms: number): { value: number; unit: string } {
  return ms % HOUR_MS === 0 ? { value: ms / HOUR_MS, unit: "hours" } : { value: roundDiv(ms, MINUTE_MS), unit: "minutes" };
}
/** A length of time in words, in the unit it is whole in ("1 hour", "60 hours", "15 minutes"). */
export const span = (ms: number): string => {
  const a = amountOf(ms);
  return `${a.value} ${a.value === 1 ? a.unit.slice(0, -1) : a.unit}`;
};

/** A result as compare read it; `cut` says why its rows may not be all there were (partial, or as many as its row limit), or null. */
interface Read { result: CompareResult; columns: string[]; rows: Json[][]; cut: string | null }

function cutOf(result: CompareResult, rows: number): string | null {
  if (result.partial !== undefined) return `the result is partial (${result.partial})`;
  if (result.limit !== undefined && rows >= result.limit) return `the result holds ${rows} rows, its row limit, so rows past it may be cut`;
  return null;
}

/** The UTC hours of the day a gap rule checks, as words (", from 07:00 to 19:00 UTC"), or "" for every hour; the earlier text unchanged. */
const twoDigits = (h: number): string => `${String(h).padStart(2, "0")}:00`;
function hoursOf(rule: Extract<CompareRule, { rule: "gap" }>): string {
  return rule.from_hour === undefined || rule.to_hour === undefined ? "" : ` from ${twoDigits(rule.from_hour)} to ${twoDigits(rule.to_hour)} UTC`;
}

function checkOf(rule: CompareRule): string {
  return rule.rule === "coverage" ? `coverage on ${rule.pivot} against ${rule.expected_pivot}` : rule.rule === "baseline" ? `baseline ${rule.baseline} on ${rule.pivot}` : `${rule.rule} on ${rule.pivot}`;
}

function expectedOf(rule: CompareRule, window: Interval): string {
  switch (rule.rule) {
    case "gap": { const h = hoursOf(rule); return `at least ${rule.min} rows in each ${span(rule.bucket_ms)}${h === "" ? "" : `${h},`} from ${window.from} to ${window.to}`; }
    case "coverage": return `a row for each ${rule.expected_key} of ${rule.expected_pivot}`;
    case "duplicate": return "no row more than once";
    case "no-rows": return `no row for any ${rule.key}`;
    case "max": return `${rule.agg} of ${rule.column} at most ${rule.max} for each ${rule.key}`;
    case "baseline": return `each ${rule.kind} the baseline ${rule.baseline} declares observed, and no other`;
  }
}

function item(rule: CompareRule, window: Interval, over: Pick<CrItem, "observed" | "verdict" | "interval" | "amount" | "cites"> & { cause?: Cause }): CrItem {
  return {
    entity: rule.entity, cause: over.cause ?? (rule.rule === "gap" || rule.rule === "coverage" || rule.rule === "duplicate" ? rule.rule : "other"), check: checkOf(rule), expected: expectedOf(rule, window), observed: over.observed,
    verdict: over.verdict, basis: "measured", interval: over.interval, amount: over.amount, cites: over.cites,
  };
}

const unknown = (rule: CompareRule, window: Interval, observed: string, cites: string[]): CrItem =>
  item(rule, window, { cause: "other", observed, verdict: "unknown", interval: null, amount: null, cites });

/**
 * The window's buckets on UTC bucket boundaries (multiples of bucket_ms from the epoch, as a profile pivot's UTC labels are): the first starts at
 * or before the window's start, and each bucket's part inside the window is [from, to). The rows' counts are summed into the bucket their label
 * starts; a missing bucket counts 0. An unknown item when a label is not a time or a count is not a count.
 */
interface Buckets { start: number; from: (i: number) => number; to: (i: number) => number; counts: number[] }
function bucketsOf(rule: Extract<CompareRule, { rule: "gap" | "duplicate" }>, read: Read, w0: number, w1: number, window: Interval): Buckets | CrItem {
  const cites = [read.result.card];
  const ms = rule.bucket_ms;
  const start = Math.floor(w0 / ms) * ms;
  const n = bucketCount(w0, w1, ms);
  const b = read.columns.indexOf(rule.bucket), c = read.columns.indexOf(rule.count);
  const counts = new Array<number>(n).fill(0);
  for (const row of read.rows) {
    const t = timeOf(row[b] ?? null), k = countOf(row[c] ?? null);
    if (t === null) return unknown(rule, window, `the result's ${rule.bucket} holds a value that is not a time`, cites);
    if (k === null) return unknown(rule, window, `the result's ${rule.count} holds a value that is not a count`, cites);
    const at = Math.floor((t - start) / ms);
    if (at >= 0 && at < n) counts[at]! += k;
  }
  return { start, from: (i) => Math.max(start + i * ms, w0), to: (i) => Math.min(start + (i + 1) * ms, w1), counts };
}

function gapItems(rule: Extract<CompareRule, { rule: "gap" }>, read: Read, w0: number, w1: number, window: Interval): CrItem[] {
  const cites = [read.result.card];
  const got = bucketsOf(rule, read, w0, w1, window);
  if (!("counts" in got)) return [got];
  const { counts } = got;
  const n = counts.length;
  // a bucket outside the rule's hours of the day is not checked: it is never a hole, and a run of holes ends at it
  const DAY_MS = 24 * HOUR_MS;
  const inHours = (i: number): boolean => {
    if (rule.from_hour === undefined || rule.to_hour === undefined) return true;
    const t = got.start + i * rule.bucket_ms;
    const hour = Math.floor((((t % DAY_MS) + DAY_MS) % DAY_MS) / HOUR_MS);
    return hour >= rule.from_hour && hour < rule.to_hour;
  };
  // a bucket the window cuts short (its first or last) needs min pro-rated to the part inside the window; one whose share rounds to 0 is not checked
  const minOf = (i: number): number => {
    const len = got.to(i) - got.from(i);
    return len === rule.bucket_ms ? rule.min : roundDiv(rule.min * len, rule.bucket_ms);
  };
  const hole = (i: number): boolean => inHours(i) && minOf(i) > 0 && counts[i]! < minOf(i);
  const out: CrItem[] = [];
  for (let i = 0; i < n; ) {
    if (!hole(i)) { i++; continue; }
    let j = i;
    while (j < n && hole(j)) j++;
    const from = got.from(i), to = got.to(j - 1);
    out.push(item(rule, window, {
      observed: `fewer than ${rule.min} rows in each ${span(rule.bucket_ms)} from ${iso(from)} to ${iso(to)}`,
      verdict: "deviate", interval: { from: iso(from), to: iso(to) }, amount: amountOf(to - from), cites,
    }));
    i = j;
  }
  if (out.length === 0) out.push(item(rule, window, { observed: `at least ${rule.min} rows in every bucket${hoursOf(rule)}`, verdict: "conform", interval: null, amount: null, cites }));
  return out;
}

function coverageItems(rule: Extract<CompareRule, { rule: "coverage" }>, read: Read, expected: Read, window: Interval): CrItem[] {
  const cites = [...new Set([read.result.card, expected.result.card])].sort(lt);
  const k = read.columns.indexOf(rule.key), c = read.columns.indexOf(rule.count), e = expected.columns.indexOf(rule.expected_key);
  const seen = new Set<string>();
  for (const row of read.rows) {
    const key = keyOf(row[k] ?? null), n = countOf(row[c] ?? null);
    if (n === null) return [unknown(rule, window, `the result's ${rule.count} holds a value that is not a count`, cites)];
    if (key !== null && n > 0) seen.add(key);
  }
  const want = new Set<string>();
  for (const row of expected.rows) { const key = keyOf(row[e] ?? null); if (key !== null) want.add(key); }
  const missing = [...want].filter((key) => !seen.has(key)).sort(lt);
  if (missing.length === 0) return [item(rule, window, { observed: `a row for every ${rule.expected_key} (${want.size})`, verdict: "conform", interval: null, amount: null, cites })];
  if (missing.length <= COVERAGE_ITEMS_MAX) {
    return missing.map((key) => item(rule, window, { observed: `no row for ${rule.expected_key} ${key}`, verdict: "deviate", interval: null, amount: null, cites }));
  }
  // past the cap, one item: a root with many sites still fits a report's ITEMS_MAX, and a part reads one key here either way
  const named = missing.slice(0, COVERAGE_NAMED_MAX).join(", ");
  const more = missing.length > COVERAGE_NAMED_MAX ? `, and ${missing.length - COVERAGE_NAMED_MAX} more` : "";
  return [item(rule, window, {
    observed: `no row for ${missing.length} ${rule.expected_key} values: ${named}${more}`, verdict: "deviate", interval: null, amount: { value: missing.length, unit: "values" }, cites,
  })];
}

function duplicateItems(rule: Extract<CompareRule, { rule: "duplicate" }>, read: Read, w0: number, w1: number, window: Interval): CrItem[] {
  const cites = [read.result.card];
  const got = bucketsOf(rule, read, w0, w1, window);
  if (!("counts" in got)) return [got];
  const { counts } = got;
  const n = counts.length;
  const out: CrItem[] = [];
  for (let i = 0; i < n; ) {
    if (counts[i] === 0) { i++; continue; }
    let j = i, rows = 0;
    while (j < n && counts[j]! > 0) rows += counts[j++]!;
    const from = got.from(i), to = got.to(j - 1);
    out.push(item(rule, window, {
      observed: `${rows} rows written more than once from ${iso(from)} to ${iso(to)}`,
      verdict: "deviate", interval: { from: iso(from), to: iso(to) }, amount: null, cites,
    }));
    i = j;
  }
  if (out.length === 0) out.push(item(rule, window, { observed: "no row more than once", verdict: "conform", interval: null, amount: null, cites }));
  return out;
}

/** Past RULE_ITEMS_MAX values, one merged item: the first named, the rest counted (its amount is the count). */
function merged(rule: CompareRule, window: Interval, values: string[], what: string, cites: string[], over: { cause?: Cause } = {}): CrItem {
  const named = values.slice(0, COVERAGE_NAMED_MAX).join(", ");
  const more = values.length > COVERAGE_NAMED_MAX ? `, and ${values.length - COVERAGE_NAMED_MAX} more` : "";
  return item(rule, window, { ...over, observed: `${what} ${values.length} ${(rule as { key: string }).key} values: ${named}${more}`, verdict: "deviate", interval: null, amount: { value: values.length, unit: "values" }, cites });
}

function noRowsItems(rule: Extract<CompareRule, { rule: "no-rows" }>, read: Read, window: Interval): CrItem[] {
  const cites = [read.result.card];
  const k = read.columns.indexOf(rule.key);
  const keys = new Set<string>();
  for (const row of read.rows) {
    const key = keyOf(row[k] ?? null);
    if (key === null) return [unknown(rule, window, `the result's ${rule.key} holds a value that is not a name`, cites)];
    keys.add(key);
  }
  if (keys.size === 0) return [item(rule, window, { observed: "no rows", verdict: "conform", interval: null, amount: null, cites })];
  const sorted = [...keys].sort(lt);
  if (sorted.length > RULE_ITEMS_MAX) return [merged(rule, window, sorted, "a row for", cites, { cause: "other" })];
  return sorted.map((key) => ({ ...item(rule, window, { cause: "other", observed: `a row for ${rule.key} ${key}`, verdict: "deviate", interval: null, amount: null, cites }), entity: key }));
}

function maxItems(rule: Extract<CompareRule, { rule: "max" }>, read: Read, window: Interval): CrItem[] {
  const cites = [read.result.card];
  const k = read.columns.indexOf(rule.key);
  const groups = new Map<string, Json[][]>();
  for (const row of read.rows) {
    const key = keyOf(row[k] ?? null);
    if (key === null) return [unknown(rule, window, `the result's ${rule.key} holds a value that is not a name`, cites)];
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const over: { key: string; value: number }[] = [];
  for (const key of [...groups.keys()].sort(lt)) {
    const made = aggregate({ id: "max", definition: "max", from: { pivot: rule.pivot, agg: rule.agg, field: rule.column } }, [{ columns: read.columns, rows: groups.get(key)! }]);
    if (typeof made === "string") return [unknown(rule, window, `the result's ${rule.column} holds a value that is not a whole number`, cites)];
    if (made.value > rule.max) over.push({ key, value: made.value });
  }
  if (over.length === 0) return [item(rule, window, { observed: `${rule.agg} of ${rule.column} at most ${rule.max} for every ${rule.key} (${groups.size})`, verdict: "conform", interval: null, amount: null, cites })];
  if (over.length > RULE_ITEMS_MAX) return [merged(rule, window, over.map((o) => o.key), `${rule.agg} of ${rule.column} over ${rule.max} for`, cites, { cause: "other" })];
  return over.map((o) => ({ ...item(rule, window, { cause: "other", observed: `${rule.agg} of ${rule.column} is ${o.value}, over ${rule.max}`, verdict: "deviate", interval: null, amount: { value: o.value, unit: rule.column }, cites }), entity: o.key }));
}

function baselineItems(rule: Extract<CompareRule, { rule: "baseline" }>, read: Read, baseline: BaselineInput | undefined, window: Interval): CrItem[] {
  const cites = [read.result.card];
  const declared = baseline !== undefined && baseline.id === rule.baseline ? baseline.declared.find((d) => d.kind === rule.kind) : undefined;
  if (declared === undefined) return [unknown(rule, window, `not measured: no baseline ${rule.baseline} declaring ${rule.kind} is bound`, cites)];
  const k = read.columns.indexOf(rule.key);
  const seen = new Set<string>();
  for (const row of read.rows) {
    const key = keyOf(row[k] ?? null);
    if (key === null) return [unknown(rule, window, `the result's ${rule.key} holds a value that is not a name`, cites)];
    seen.add(key);
  }
  const want = new Set(declared.members);
  const missing = [...want].filter((m) => !seen.has(m)).sort(lt);
  const extra = [...seen].filter((m) => !want.has(m)).sort(lt);
  if (missing.length === 0 && extra.length === 0) return [item(rule, window, { observed: `every ${rule.kind} declared was observed, and no other (${want.size})`, verdict: "conform", interval: null, amount: null, cites })];
  const out: CrItem[] = [];
  if (missing.length > RULE_ITEMS_MAX) out.push(merged(rule, window, missing, `declared ${rule.kind} not observed:`, cites, { cause: "coverage" }));
  else for (const m of missing) out.push({ ...item(rule, window, { cause: "coverage", observed: `declared ${rule.kind} ${m} was not observed`, verdict: "deviate", interval: null, amount: null, cites }), entity: m });
  if (extra.length > RULE_ITEMS_MAX) out.push(merged(rule, window, extra, `observed ${rule.kind} not declared:`, cites, { cause: "other" }));
  else for (const m of extra) out.push({ ...item(rule, window, { cause: "other", observed: `observed ${rule.kind} ${m} is not declared`, verdict: "deviate", interval: null, amount: null, cites }), entity: m });
  return out;
}

/**
 * The declared item of a note over the window, or null when the note is dated and its [from, to) does not overlap the window. A dated note is
 * clipped to the window (an end inside it is the note's own text, an end outside it is the window's); an undated one is as the note gives it.
 */
function declaredItem(source: string, note: QualityNoteLike, cites: string[], w0: number, w1: number, window: Interval): CrItem | null {
  const cause: Cause = (CAUSES as readonly string[]).includes(note.kind!) ? (note.kind as Cause) : "other";
  const from = note.from === null ? NaN : Date.parse(note.from), to = note.to === null ? NaN : Date.parse(note.to);
  let interval: Interval | null = null;
  if (Number.isFinite(from) && Number.isFinite(to) && from < to) {
    if (!(from < w1 && to > w0)) return null;
    interval = { from: from >= w0 ? note.from! : window.from, to: to <= w1 ? note.to! : window.to };
  }
  const amount = Number.isSafeInteger(note.amount) && isStr(note.unit) ? { value: note.amount!, unit: note.unit } : null;
  return {
    entity: source, cause, check: `declared note ${note.id}`, expected: `no ${note.kind} declared`,
    observed: `the source declares a ${note.kind}${amount === null ? "" : ` of ${amount.value} ${amount.unit}`}`,
    verdict: "deviate", basis: "declared", interval, amount, cites,
  };
}

const startOf = (i: CrItem): number => (i.interval === null ? -Infinity : Date.parse(i.interval.from));
/** The order compare gives its items: entity, cause, interval start, then basis, check and observed, each with `<`. */
export function byItem(a: CrItem, b: CrItem): number {
  return lt(a.entity, b.entity) || lt(a.cause, b.cause) || (startOf(a) < startOf(b) ? -1 : startOf(a) > startOf(b) ? 1 : 0)
    || lt(a.basis, b.basis) || lt(a.check, b.check) || lt(a.observed, b.observed);
}

/**
 * The conformance items of `inputs` and their coverage: checked is the entities with a measured item that is not unknown, in scope the
 * entities the rules name. Throws when the rules or the window are not ones compare can read (the stage checks them before it runs).
 */
export function compareRows(inputs: CompareInputs, rowsOf: RowsOf): { items: CrItem[]; coverage: CrCoverage } {
  const problem = compareRulesProblem(inputs.rules);
  if (problem !== null) throw new Error(`compare: ${problem}`);
  const w0 = Date.parse(inputs.window.from), w1 = Date.parse(inputs.window.to);
  if (!(Number.isFinite(w0) && Number.isFinite(w1) && w0 < w1)) throw new Error("compare: the window is two times with from before to");
  const window = { from: inputs.window.from, to: inputs.window.to };

  const reads = new Map<string, Read | null>();
  const readOf = (pivot: string): Read | null => {
    if (!reads.has(pivot)) {
      let found: Read | null = null;
      for (const result of inputs.results) {
        if (result.pivot !== pivot) continue;
        const got = rowsOf(result.blob);
        if (got !== null) { found = { result, columns: got.columns, rows: got.rows, cut: cutOf(result, got.rows.length) }; break; }
      }
      reads.set(pivot, found);
    }
    return reads.get(pivot)!;
  };
  const columnsOf = (rule: CompareRule): string[] =>
    rule.rule === "coverage" ? [rule.key, rule.count]
      : rule.rule === "no-rows" || rule.rule === "baseline" ? [rule.key]
      : rule.rule === "max" ? [rule.key, rule.column]
      : [rule.bucket, rule.count];

  const items: CrItem[] = [];
  const citesBy = new Map<string, Set<string>>();
  for (const rule of inputs.rules) {
    const read = readOf(rule.pivot);
    const expected = rule.rule === "coverage" ? readOf(rule.expected_pivot) : null;
    if (read === null || (rule.rule === "coverage" && expected === null)) { items.push(unknown(rule, window, "not measured", [])); continue; }
    const cites = citesBy.get(rule.entity) ?? new Set<string>();
    citesBy.set(rule.entity, cites);
    cites.add(read.result.card);
    if (expected !== null) cites.add(expected.result.card);
    // a result that may lack rows is no measure: a missing bucket past a cut is not a gap, a missing value not a coverage hole
    const cut = read.cut ?? expected?.cut ?? null;
    if (cut !== null) {
      items.push(unknown(rule, window, `not measured: ${cut}`, rule.rule === "coverage" ? [...new Set([read.result.card, expected!.result.card])].sort(lt) : [read.result.card]));
      continue;
    }
    const lacking = columnsOf(rule).find((col) => !read.columns.includes(col))
      ?? (rule.rule === "coverage" && !expected!.columns.includes(rule.expected_key) ? rule.expected_key : undefined);
    if (lacking !== undefined) {
      const lackingCites = rule.rule === "coverage" ? [...new Set([read.result.card, expected!.result.card])].sort(lt) : [read.result.card];
      items.push(unknown(rule, window, `the result has no column ${lacking}`, lackingCites));
      continue;
    }
    if (rule.rule === "gap") items.push(...gapItems(rule, read, w0, w1, window));
    else if (rule.rule === "coverage") items.push(...coverageItems(rule, read, expected!, window));
    else if (rule.rule === "duplicate") items.push(...duplicateItems(rule, read, w0, w1, window));
    else if (rule.rule === "no-rows") items.push(...noRowsItems(rule, read, window));
    else if (rule.rule === "max") items.push(...maxItems(rule, read, window));
    else items.push(...baselineItems(rule, read, inputs.baseline, window));
  }
  for (const { source, note } of inputs.declared) {
    if (note.kind === undefined) continue;
    const made = declaredItem(source, note, [...(citesBy.get(source) ?? [])].sort(lt), w0, w1, window);
    if (made !== null) items.push(made);
  }
  items.sort(byItem);

  const inScope = new Set(inputs.rules.map((r) => r.entity));
  const checked = new Set(items.filter((i) => i.basis === "measured" && i.verdict !== "unknown").map((i) => i.entity));
  return { items, coverage: { checked: checked.size, in_scope: inScope.size } };
}

/** The compare card's columns, one row per item. */
export const COMPARE_COLUMNS = ["entity", "cause", "check", "expected", "observed", "verdict", "basis", "from", "to", "amount", "unit", "cites"] as const;
/** The cites of an item as one cell: card ids joined by ", " (a card id holds no comma). */
export const CITES_JOIN = ", ";

/** One item as a row of the compare card, in COMPARE_COLUMNS order (the stage writes it, verify recomputes it). */
export function itemRow(i: CrItem): Json[] {
  return [i.entity, i.cause, i.check, i.expected, i.observed, i.verdict, i.basis, i.interval?.from ?? null, i.interval?.to ?? null,
    i.amount?.value ?? null, i.amount?.unit ?? null, i.cites.join(CITES_JOIN)];
}
