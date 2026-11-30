// A status report's numbers (slice 20), computed in code and recomputed by `verify`: a metric's value from the case's kept result cards of one
// pivot, its previous value from the baseline (the earlier case's last published product), and the delta between them. Pure and browser-safe: no
// runtime imports but types and canonical, integers only. The analyst writes only each metric's explanation, never a number.
import type { Json } from "./canonical";
import { canonical } from "./canonical";
import { isObj, isOneOf, isStr } from "./state/guards";

export const METRIC_AGGS = ["count", "sum", "max", "distinct"] as const;
export type MetricAgg = (typeof METRIC_AGGS)[number];
export const METRICS_MAX = 24;
export const MEMBERS_MAX = 200;
export const MEMBER_CHARS = 200;
export const EXPLANATION_MAX = 300;
export const DEFINITION_MAX = 300;
export const METRIC_ID = /^[a-z0-9][a-z0-9_.-]{0,63}$/;

/** One metric a status-report stage declares: what to count, from which pivot's kept result cards, and optionally a column whose values are its members. */
export interface MetricSpec { id: string; definition: string; from: { pivot: string; agg: MetricAgg; field?: string }; members?: string }
/** A metric as code computes it: the product's metric without the analyst's explanation. `previous` and `delta` are null with no baseline metric of the id. */
export interface ComputedMetric { id: string; definition: string; value: number; previous: number | null; delta: number | null; members?: string[] }
/** The rows of one result, in full (a stored result blob read back, never a card's preview). */
export interface ResultRows { columns: readonly string[]; rows: readonly (readonly Json[])[] }
/**
 * What a status draft's numbers were computed from, recorded in one blob the draft's status card names: the draft's own hash, the stage's variant, the
 * period, the specs, each result (its card, pivot and stored blob) and the baseline blob (null when the case has none).
 */
export interface StatusInputs {
  format: 1; draft: string; variant: string; period: { from: string; to: string }; metrics: MetricSpec[];
  results: { card: string; pivot: string; blob: string }[]; baseline: string | null;
}
/** The status card's columns, and a computed metric as its row. */
export const STATUS_COLUMNS = ["metric", "value", "previous", "delta"] as const;
export const statusRow = (m: ComputedMetric): Json[] => [m.id, m.value, m.previous, m.delta];
export const STATUS_CARD_TITLE = "Status computed in code";

const isInt = (x: unknown): x is number => Number.isSafeInteger(x);
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Why a list of metric specs is not one a stage may declare, or null. */
export function metricSpecsProblem(x: unknown): string | null {
  if (!Array.isArray(x) || x.length < 1 || x.length > METRICS_MAX) return `metrics: a status-report stage declares 1 to ${METRICS_MAX} metrics`;
  const seen = new Set<string>();
  for (const [i, m] of x.entries()) {
    const at = `metric ${i + 1}`;
    if (!isObj(m)) return `metrics: ${at} is not a mapping`;
    const extra = Object.keys(m).find((k) => !["id", "definition", "from", "members"].includes(k));
    if (extra !== undefined) return `metrics: ${at} has an unknown key "${extra}"`;
    if (!isStr(m.id) || !METRIC_ID.test(m.id)) return `metrics: ${at}'s id does not match ${METRIC_ID.source}`;
    if (seen.has(m.id)) return `metrics: the id ${m.id} is used twice`;
    seen.add(m.id);
    if (!isStr(m.definition) || m.definition.trim() === "" || m.definition.length > DEFINITION_MAX) return `metrics: ${m.id} needs a definition of 1 to ${DEFINITION_MAX} characters`;
    const f = m.from;
    if (!isObj(f) || !isStr(f.pivot) || f.pivot === "") return `metrics: ${m.id} says which pivot it reads: from: { pivot, agg }`;
    const bad = Object.keys(f).find((k) => !["pivot", "agg", "field"].includes(k));
    if (bad !== undefined) return `metrics: ${m.id}'s from has an unknown key "${bad}"`;
    if (!isOneOf(f.agg, METRIC_AGGS)) return `metrics: ${m.id}'s agg is one of ${METRIC_AGGS.join(", ")}`;
    if (f.agg === "count" && f.field !== undefined) return `metrics: ${m.id} counts rows and reads no field`;
    if (f.agg !== "count" && !(isStr(f.field) && f.field !== "")) return `metrics: ${m.id}'s ${f.agg} needs the column it reads (field)`;
    if (m.members !== undefined && !(isStr(m.members) && m.members !== "")) return `metrics: ${m.id}'s members is a column name`;
  }
  return null;
}

/** The whole number a result cell holds (a number, or a string of digits); null when it is neither. */
function wholeNumber(v: Json | undefined): number | null {
  if (isInt(v)) return v;
  if (typeof v === "string" && /^-?\d{1,15}$/.test(v.trim())) return Number(v.trim());
  return null;
}

/** The index of a named column of a result, or a sentence. */
function columnOf(spec: MetricSpec, r: ResultRows, name: string): number | string {
  const i = r.columns.indexOf(name);
  return i < 0 ? `metric ${spec.id}: the column "${name}" is not in the pivot ${spec.from.pivot}'s result (${r.columns.join(", ")})` : i;
}

/** One metric's value (and members) over the full rows of every kept result of its pivot; a sentence when it cannot be computed. */
export function aggregate(spec: MetricSpec, results: readonly ResultRows[]): { value: number; members?: string[] } | string {
  let value = 0;
  const seen = new Set<string>();
  const members = new Set<string>();
  let any = false;
  for (const r of results) {
    const fieldAt = spec.from.field === undefined ? -1 : columnOf(spec, r, spec.from.field);
    if (typeof fieldAt === "string") return fieldAt;
    const memberAt = spec.members === undefined ? -1 : columnOf(spec, r, spec.members);
    if (typeof memberAt === "string") return memberAt;
    for (const [n, row] of r.rows.entries()) {
      if (memberAt >= 0) {
        const m = row[memberAt];
        if (m !== null && m !== undefined) members.add(typeof m === "string" ? m : canonical(m));
      }
      switch (spec.from.agg) {
        case "count": value += 1; break;
        case "sum": case "max": {
          const v = wholeNumber(row[fieldAt]);
          if (v === null) return `metric ${spec.id}: row ${n + 1} of ${spec.from.field}'s column is not a whole number`;
          if (spec.from.agg === "sum") { value += v; if (!isInt(value)) return `metric ${spec.id}: the sum is too large`; } else { value = any ? Math.max(value, v) : v; any = true; }
          break;
        }
        case "distinct": {
          const v = row[fieldAt];
          if (v !== null && v !== undefined) seen.add(typeof v === "string" ? v : canonical(v));
          break;
        }
      }
    }
  }
  if (spec.from.agg === "distinct") value = seen.size;
  if (spec.members === undefined) return { value };
  const sorted = [...members].sort(byText);
  if (sorted.length > MEMBERS_MAX) return `metric ${spec.id}: ${sorted.length} members, at most ${MEMBERS_MAX}`;
  const long = sorted.find((m) => m.length > MEMBER_CHARS);
  if (long !== undefined) return `metric ${spec.id}: a member is longer than ${MEMBER_CHARS} characters`;
  return { value, members: sorted };
}

/**
 * Every metric of a status report, from the full rows of the kept results of each pivot and the baseline's values by metric id (null: no baseline).
 * A metric whose pivot has no kept result is a sentence, never a zero. `previous` is the baseline's value of the id, or null; `delta` is value - previous.
 */
export function computeMetrics(specs: readonly MetricSpec[], byPivot: ReadonlyMap<string, readonly ResultRows[]>, baseline: ReadonlyMap<string, number> | null): ComputedMetric[] | string {
  const out: ComputedMetric[] = [];
  for (const spec of specs) {
    const results = byPivot.get(spec.from.pivot) ?? [];
    if (results.length === 0) return `metric ${spec.id}: no kept result card of the pivot ${spec.from.pivot}`;
    const made = aggregate(spec, results);
    if (typeof made === "string") return made;
    const previous = baseline !== null && baseline.has(spec.id) ? baseline.get(spec.id)! : null;
    out.push({ id: spec.id, definition: spec.definition, value: made.value, previous, delta: previous === null ? null : made.value - previous, ...(made.members === undefined ? {} : { members: made.members }) });
  }
  return out;
}

/** The baseline's metric values by id, from the earlier product's `metrics`; an entry that is not a whole number is left out. */
export function baselineValues(product: unknown): Map<string, number> {
  const out = new Map<string, number>();
  const metrics = isObj(product) && Array.isArray(product.metrics) ? product.metrics : [];
  for (const m of metrics) if (isObj(m) && isStr(m.id) && isInt(m.value)) out.set(m.id, m.value);
  return out;
}

/** The baseline's members of one metric, from the earlier product, for diffing in code (new and gone); empty when it has none. */
export function baselineMembers(product: unknown, id: string): string[] {
  const metrics = isObj(product) && Array.isArray(product.metrics) ? product.metrics : [];
  const m = metrics.find((x) => isObj(x) && x.id === id);
  return isObj(m) && Array.isArray(m.members) ? m.members.filter(isStr) : [];
}

export const isStatusInputs = (x: unknown): x is StatusInputs =>
  isObj(x) && x.format === 1 && isStr(x.draft) && isStr(x.variant) && isObj(x.period) && isStr(x.period.from) && isStr(x.period.to) && metricSpecsProblem(x.metrics) === null
  && Array.isArray(x.results) && x.results.every((r) => isObj(r) && isStr(r.card) && isStr(r.pivot) && isStr(r.blob)) && (x.baseline === null || isStr(x.baseline));
