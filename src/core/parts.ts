// A known answer's parts (slice 16): a label, a set, an interval, a metric, and the one hard fail, forbid; and (slice 18) cost, which weighs a triage
// disposition against the whole task; and (CTI flow) calibration, which scores how far a likelihood term is from the band the evidence supports. Each reads one field of the
// product from a closed list and is scored in code alone: pure, browser-safe, integers only, every ratio through roundDiv. No model sees a
// part. The JSON shape is pivot's TruthPart. An answer without parts is scored by the slice 14 code, unchanged (src/core/score.ts).
import { CATEGORIES, CLAIM_ID, CLAIM_VERDICTS, DECONFLICTIONS, JUDGMENT_LIMITS, LIKELIHOOD_TERMS, TOPIC_ID, EFFECT_LABELS, ENTITY_ROLES, INQUIRIES, NOTIFY_OUTCOMES, REFERRALS, VERDICTS, kindOf } from "./envelope";
import { DISPOSITIONS, ROUTES } from "./triage";
import type { Disposition } from "./triage";
import type { CrItem, EntityRole, Interval } from "./envelope";
import { isObj, isOneOf, isStr } from "./state/guards";
import type { Product } from "./types";

export type { Interval } from "./envelope";
export { CLAIMS_MAX, CLAIM_VERDICTS, JUDGMENT_LIMITS, LIKELIHOOD_TERMS } from "./envelope";

// PART_SCORERS and PART_FIELDS are PATH's own lists (a test keeps them equal to PATH's); CASE's additions (slice 20) are listed beside them and are
// the ones validation and scoring use: `lead`, which scores how long before an impact a warning was given, and the fields `metrics` and `warned`.
export const PART_SCORERS = ["label", "set", "interval", "metric", "forbid", "cost", "timeline", "calibration"] as const;
export const CASE_PART_SCORERS = [...PART_SCORERS, "lead"] as const;
export type PartScorer = (typeof CASE_PART_SCORERS)[number];
export const PART_FIELDS = ["verdict", "entities", "window", "items", "coverage", "disposition", "route", "category", "inquiry", "deconfliction", "notify", "referral", "timeline", "claims", "judgments"] as const;
export const CASE_PART_FIELDS = [...PART_FIELDS, "metrics", "warned", "effect"] as const;
export type PartField = (typeof CASE_PART_FIELDS)[number];
/** Fields a later slice defines; none now (slice 18 defined disposition and route). */
export const RESERVED_PART_FIELDS: readonly string[] = [];
/** A timeline part (slice 24, PATH's own limits): at most `items` {key, at} pairs; `skew_ms` is the stack's own clock skew the match allows. */
export const TIMELINE_LIMITS = { items: 64, skew_ms: 3_600_000 } as const;
const TIMELINE_KEY = /^[a-z0-9][a-z0-9._-]*$/;
const ISO_Z = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;
export const PARTS_MAX = 8;
export const SET_TRUTH_MAX = 64;
export const KEY_MAX = 200;
export const FORBID_MAX = 16;
/** The least IoU, in thousandths, at which a produced item pairs a truth item that has an interval. */
export const IOU_MIN = 500;
export const PART_WEIGHT_MAX = 100;
export const CLAIMS_WEIGHT_MAX = 100;
export const BETA2 = [1, 2, 4] as const;
const PART_ID = /^[a-z][a-z0-9-]{0,31}$/;
const SCORE_MAX = 1000;

/** Which scorers may read each field. */
const FIELD_SCORERS: Record<PartField, readonly PartScorer[]> = {
  verdict: ["label", "forbid"], entities: ["set", "forbid"], window: ["interval"], items: ["set", "metric", "forbid"], coverage: ["metric"],
  disposition: ["cost", "forbid"], route: ["label", "forbid"], category: ["label", "forbid"], inquiry: ["label", "forbid"], deconfliction: ["label", "forbid"], notify: ["label", "forbid"], referral: ["label", "forbid"], timeline: ["timeline"], metrics: ["metric"], warned: ["lead"], effect: ["label", "forbid"],
  claims: ["label", "forbid"], judgments: ["calibration"],
};
/** What each label field's truth, credit and forbid values are drawn from. */
type LabelField = "verdict" | "route" | "disposition" | "category" | "inquiry" | "deconfliction" | "notify" | "referral" | "effect" | "claims";
const LABELS: Record<LabelField, readonly string[]> = { verdict: VERDICTS, route: ROUTES, disposition: DISPOSITIONS, category: CATEGORIES, inquiry: INQUIRIES, deconfliction: DECONFLICTIONS, notify: NOTIFY_OUTCOMES, referral: REFERRALS, effect: EFFECT_LABELS, claims: CLAIM_VERDICTS };
const LABEL_FIELDS: readonly string[] = Object.keys(LABELS);

export interface TimelineItem { key: string; at: string }
export interface SetItem { key: string; interval?: Interval }
export interface JudgmentTruth { topic: string; low: (typeof LIKELIHOOD_TERMS)[number]; high: (typeof LIKELIHOOD_TERMS)[number]; unknowable: boolean }
export type AnswerPart =
  | { id: string; scorer: "label"; field: "verdict" | "route" | "category" | "inquiry" | "deconfliction" | "notify" | "referral" | "effect"; weight: number; truth: string; credit?: Record<string, number> }
  /** (CTI flow) The verdict the product gives the claim `select` names. */
  | { id: string; scorer: "label"; field: "claims"; weight: number; select: string; truth: string; credit?: Record<string, number> }
  /** (CTI flow) Each topic's likelihood term against its band. */
  | { id: string; scorer: "calibration"; field: "judgments"; weight: number; truth: JudgmentTruth[] }
  | { id: string; scorer: "set"; field: "entities" | "items"; weight: number; truth: SetItem[]; role?: EntityRole; beta2?: 1 | 2 | 4; iou_min?: number }
  | { id: string; scorer: "interval"; field: "window"; weight: number; truth: Interval; slack_ms?: number }
  | { id: string; scorer: "metric"; field: "items" | "coverage"; weight: number; truth: number; tolerance: number; select?: string }
  | { id: string; scorer: "forbid"; field: "verdict" | "entities" | "items" | "disposition" | "route" | "category" | "inquiry" | "deconfliction" | "notify" | "referral" | "effect" | "claims"; values: string[]; role?: EntityRole }
  /** (slice 18) No weight: it multiplies the task. `costs` holds the cost, 0 to 1000, of each other disposition the product may state. */
  | { id: string; scorer: "cost"; field: "disposition"; truth: Disposition; costs: Record<string, number> }
  /** (slice 20) How long before the impact the warning was given: 0 when late or none, else 1000 * min(lead, full_ms) / full_ms. */
  | { id: string; scorer: "lead"; field: "warned"; weight: number; truth: { impact_at: string; full_ms: number } }
  /** (slice 24) The product's `timeline` against the truth's events: recall within `skew_ms`, times the share of matched pairs in the truth's order. */
  | { id: string; scorer: "timeline"; field: "timeline"; weight: number; truth: TimelineItem[]; skew_ms: number }
  /** (slice 20) A metric part on a status report's metrics reads the metric named by `select`. */
  | { id: string; scorer: "metric"; field: "metrics"; weight: number; truth: number; tolerance: number; select: string };

/** A part's row on an output's score: `hit` only for a forbid part the product hit. */
export interface PartScore { id: string; score: number; hit?: true }

/** What a product states in a field, read the way parts read it; null when it states nothing there (or not in the shape the field needs). */
export type Produced =
  | { kind: "label"; value: string }
  | { kind: "set"; items: { key: string; interval?: Interval; amount?: number }[] }
  | { kind: "interval"; value: Interval }
  | { kind: "number"; value: number }
  | { kind: "instant"; ms: number }
  | { kind: "timeline"; items: { key: string; ms: number }[] }
  | { kind: "metrics"; items: { id: string; value: number }[] }
  | { kind: "claims"; items: { id: string; verdict: string }[] }
  | { kind: "judgments"; items: { topic: string; likelihood: string }[] };

// ---------- integers ----------

/** round(num / den), a half rounded up, for whole numbers num ≥ 0 and den ≥ 1: in integers alone, so it is the same on every machine. */
export function roundDiv(num: number, den: number): number {
  const twice = 2 * num + den;
  return (twice - (twice % (2 * den))) / (2 * den);
}

/** [from, to) in ms; null when either end is unparsable or to is before from. */
function msOf(i: unknown): [number, number] | null {
  if (!isObj(i) || !isStr(i.from) || !isStr(i.to)) return null;
  const a = Date.parse(i.from), b = Date.parse(i.to);
  return Number.isFinite(a) && Number.isFinite(b) && a <= b ? [a, b] : null;
}

function iouMs(t: [number, number], p: [number, number]): number {
  const overlap = Math.max(0, Math.min(t[1], p[1]) - Math.max(t[0], p[0]));
  const union = Math.max(t[1], p[1]) - Math.min(t[0], p[0]);
  if (union === 0) return t[0] === p[0] && t[1] === p[1] ? SCORE_MAX : 0;
  return roundDiv(SCORE_MAX * overlap, union);
}

/** The IoU of two intervals in thousandths: overlap over union; a zero union is 1000 when the two are equal, else 0; 0 when either is no interval. */
export function iou(t: Interval, p: Interval): number {
  const a = msOf(t), b = msOf(p);
  return a === null || b === null ? 0 : iouMs(a, b);
}

// ---------- keys ----------

/** An entity's key: lower(type) ":" lower(trim(value)). */
export const entityKey = (type: string, value: string): string => `${type.toLowerCase()}:${value.trim().toLowerCase()}`;
/** A conformance item's key: lower(entity) "|" cause. */
export const itemKey = (entity: string, cause: string): string => `${entity.toLowerCase()}|${cause}`;
/** A key as a part's truth or values give it, normalised as the field's keys are, so a truth key compares with a produced one. */
function normKey(field: PartField, key: string): string {
  if (field === "entities") { const i = key.indexOf(":"); return i < 0 ? key.trim().toLowerCase() : entityKey(key.slice(0, i), key.slice(i + 1)); }
  if (field === "items") { const i = key.lastIndexOf("|"); return i < 0 ? key.toLowerCase() : itemKey(key.slice(0, i), key.slice(i + 1)); }
  return key;
}

// ---------- shapes ----------

const isInt = (x: unknown, lo: number, hi: number): x is number => Number.isSafeInteger(x) && (x as number) >= lo && (x as number) <= hi;
const isKey = (x: unknown): x is string => isStr(x) && x.trim() !== "" && x.length <= KEY_MAX;
const KEYS: Record<PartScorer, readonly string[]> = {
  label: ["id", "scorer", "field", "weight", "truth", "credit", "select"],
  calibration: ["id", "scorer", "field", "weight", "truth"],
  set: ["id", "scorer", "field", "weight", "truth", "role", "beta2", "iou_min"],
  interval: ["id", "scorer", "field", "weight", "truth", "slack_ms"],
  metric: ["id", "scorer", "field", "weight", "truth", "tolerance", "select"],
  forbid: ["id", "scorer", "field", "values", "role"],
  cost: ["id", "scorer", "field", "truth", "costs"],
  lead: ["id", "scorer", "field", "weight", "truth"],
  timeline: ["id", "scorer", "field", "weight", "truth", "skew_ms"],
};

/** Why one part is not a part, or null. */
function partProblem(x: unknown, n: number): string | null {
  const at = `part ${n}`;
  if (!isObj(x)) return `${at} is not an object`;
  if (!isStr(x.id) || !PART_ID.test(x.id)) return `${at}'s id is lower-case letters, digits and hyphens, a letter first, at most 32`;
  const name = `part "${x.id}"`;
  if (isOneOf(x.field, RESERVED_PART_FIELDS)) return `${name}: the field "${x.field}" is reserved for a later slice`;
  if (!isOneOf(x.field, CASE_PART_FIELDS)) return `${name}'s field is one of ${CASE_PART_FIELDS.join(", ")}`;
  if (!isOneOf(x.scorer, CASE_PART_SCORERS)) return `${name}'s scorer is one of ${CASE_PART_SCORERS.join(", ")}`;
  const field: PartField = x.field;
  if (!FIELD_SCORERS[field].includes(x.scorer)) return `${name}: the scorer "${x.scorer}" does not read the field "${field}" (it takes ${FIELD_SCORERS[field].join(", ")})`;
  const extra = Object.keys(x).find((k) => !KEYS[x.scorer as PartScorer].includes(k));
  if (extra !== undefined) return `${name}: a ${x.scorer} part has no "${extra}"`;
  if (x.scorer !== "forbid" && x.scorer !== "cost" && !isInt(x.weight, 1, PART_WEIGHT_MAX)) return `${name}'s weight is a whole number from 1 to ${PART_WEIGHT_MAX}`;
  if (Object.hasOwn(x, "role") && (field !== "entities" || !isOneOf(x.role, ENTITY_ROLES))) {
    return `${name}: a role is for entities, one of ${ENTITY_ROLES.join(", ")}`;
  }
  switch (x.scorer) {
    case "label": {
      if (field === "claims" && !(isStr(x.select) && CLAIM_ID.test(x.select))) return `${name}: a label on claims names the claim it reads with select`;
      if (field !== "claims" && Object.hasOwn(x, "select")) return `${name}: only a label on claims has a select`;
      const labels = LABELS[field as LabelField];
      if (!isOneOf(x.truth, labels)) return `${name}'s truth is one of ${labels.join(", ")}`;
      if (Object.hasOwn(x, "credit")) {
        const c = x.credit;
        if (!isObj(c)) return `${name}'s credit is an object of labels`;
        for (const [k, v] of Object.entries(c)) {
          if (!isOneOf(k, labels) || k === x.truth) return `${name}'s credit names another label than its truth, one of ${labels.join(", ")}`;
          if (!isInt(v, 0, SCORE_MAX)) return `${name}'s credit for "${k}" is a whole number from 0 to ${SCORE_MAX}`;
        }
      }
      return null;
    }
    case "set": {
      if (!Array.isArray(x.truth) || x.truth.length > SET_TRUTH_MAX) return `${name}'s truth is a list of at most ${SET_TRUTH_MAX} items`;
      for (const [i, t] of x.truth.entries()) {
        if (!isObj(t) || !isKey(t.key) || Object.keys(t).some((k) => k !== "key" && k !== "interval")) return `${name}'s item ${i + 1} is a key of at most ${KEY_MAX} characters`;
        if (Object.hasOwn(t, "interval") && msOf(t.interval) === null) return `${name}'s item ${i + 1}'s interval is two times, to not before from`;
      }
      if (Object.hasOwn(x, "beta2") && !(BETA2 as readonly unknown[]).includes(x.beta2)) return `${name}'s beta2 is one of ${BETA2.join(", ")}`;
      if (Object.hasOwn(x, "iou_min") && !isInt(x.iou_min, 0, SCORE_MAX)) return `${name}'s iou_min is a whole number from 0 to ${SCORE_MAX}`;
      return null;
    }
    case "interval":
      if (msOf(x.truth) === null || Object.keys(x.truth as object).some((k) => k !== "from" && k !== "to")) return `${name}'s truth is two times, to not before from`;
      if (Object.hasOwn(x, "slack_ms") && !isInt(x.slack_ms, 0, Number.MAX_SAFE_INTEGER)) return `${name}'s slack_ms is a whole number of 0 or more`;
      return null;
    case "metric":
      if (!Number.isSafeInteger(x.truth)) return `${name}'s truth is a whole number`;
      if (!isInt(x.tolerance, 0, Number.MAX_SAFE_INTEGER)) return `${name}'s tolerance is a whole number of 0 or more`;
      if ((field === "items" || field === "metrics") && !isKey(x.select)) return `${name}: a metric on ${field} names the ${field === "items" ? "item" : "metric"} it reads with select`;
      if (field === "coverage" && Object.hasOwn(x, "select")) return `${name}: a metric on coverage selects nothing`;
      return null;
    case "lead": {
      const t = x.truth;
      if (!isObj(t) || Object.keys(t).some((k) => k !== "impact_at" && k !== "full_ms") || !isStr(t.impact_at) || !Number.isFinite(Date.parse(t.impact_at))) return `${name}'s truth is { impact_at: an ISO time, full_ms }`;
      if (!isInt(t.full_ms, 1, Number.MAX_SAFE_INTEGER)) return `${name}'s full_ms is a positive whole number`;
      return null;
    }
    case "timeline": {
      if (!Array.isArray(x.truth) || x.truth.length > TIMELINE_LIMITS.items) return `${name}'s truth is a list of at most ${TIMELINE_LIMITS.items} items`;
      const seen = new Set<string>();
      for (const [i, t] of x.truth.entries()) {
        if (!isObj(t) || Object.keys(t).length !== 2 || !Object.hasOwn(t, "key") || !Object.hasOwn(t, "at")) return `${name}'s item ${i + 1} is { key, at }`;
        if (!isStr(t.key) || t.key.length > KEY_MAX || !TIMELINE_KEY.test(t.key)) return `${name}'s item ${i + 1}'s key is lower-case text of a-z, 0-9, dot, dash and underscore, at most ${KEY_MAX} characters`;
        if (!isStr(t.at) || !ISO_Z.test(t.at) || !Number.isFinite(Date.parse(t.at))) return `${name}'s item ${i + 1}'s at is an ISO time ending in Z`;
        if (seen.has(t.key)) return `${name}'s truth holds the key ${t.key} twice`;
        seen.add(t.key);
      }
      if (!isInt(x.skew_ms, 0, TIMELINE_LIMITS.skew_ms)) return `${name}'s skew_ms is a whole number from 0 to ${TIMELINE_LIMITS.skew_ms}`;
      return null;
    }
    case "forbid":
      if (!Array.isArray(x.values) || x.values.length === 0 || x.values.length > FORBID_MAX || !x.values.every(isKey)) {
        return `${name}'s values are 1 to ${FORBID_MAX} keys of at most ${KEY_MAX} characters`;
      }
      if (field !== "claims" && LABEL_FIELDS.includes(field)) {
        const labels = LABELS[field as LabelField];
        if (!x.values.every((v) => isOneOf(v, labels))) return `${name}'s values are labels, of ${labels.join(", ")}`;
      }
      return null;
    case "calibration": {
      if (!Array.isArray(x.truth) || x.truth.length === 0 || x.truth.length > JUDGMENT_LIMITS.items) return `${name}'s truth is a list of 1 to ${JUDGMENT_LIMITS.items} judgments`;
      const seen = new Set<string>();
      for (const [i, t] of x.truth.entries()) {
        const at = `${name}'s item ${i + 1}`;
        if (!isObj(t) || Object.keys(t).length !== 4 || !["topic", "low", "high", "unknowable"].every((k) => Object.hasOwn(t, k))) return `${at} is { topic, low, high, unknowable }`;
        if (!isStr(t.topic) || !TOPIC_ID.test(t.topic)) return `${at}'s topic is lower-case text of a-z, 0-9, dot, dash and underscore`;
        if (!isOneOf(t.low, LIKELIHOOD_TERMS) || !isOneOf(t.high, LIKELIHOOD_TERMS) || LIKELIHOOD_TERMS.indexOf(t.low) > LIKELIHOOD_TERMS.indexOf(t.high)) return `${at}'s low and high are likelihood terms, low not above high`;
        if (typeof t.unknowable !== "boolean") return `${at}'s unknowable is true or false`;
        if (seen.has(t.topic)) return `${name}'s truth holds the topic ${t.topic} twice`;
        seen.add(t.topic);
      }
      return null;
    }
    case "cost": {
      if (!isOneOf(x.truth, DISPOSITIONS)) return `${name}'s truth is one of ${DISPOSITIONS.join(", ")}`;
      const others = DISPOSITIONS.filter((d) => d !== x.truth);
      if (!isObj(x.costs)) return `${name}'s costs are an object of costs`;
      const keys = Object.keys(x.costs);
      if (keys.length !== others.length || !others.every((d) => Object.hasOwn(x.costs as object, d))) return `${name}'s costs name every other disposition: ${others.join(", ")}`;
      for (const k of keys) if (!isInt((x.costs as Record<string, unknown>)[k], 0, SCORE_MAX)) return `${name}'s cost for "${k}" is a whole number from 0 to ${SCORE_MAX}`;
      return null;
    }
  }
}

/**
 * Why an answer's parts and claims_weight are not ones it may hold, or null: both absent, or a list of 1 to PARTS_MAX parts with unique ids,
 * each a field and a scorer that go together, and a claims_weight from 0 to 100.
 */
export function partsProblem(parts: unknown, claims_weight: unknown): string | null {
  if (parts === undefined && claims_weight === undefined) return null;
  if (parts === undefined) return "claims_weight is given only with parts";
  if (claims_weight === undefined) return "parts are given with a claims_weight";
  if (!isInt(claims_weight, 0, CLAIMS_WEIGHT_MAX)) return `claims_weight is a whole number from 0 to ${CLAIMS_WEIGHT_MAX}`;
  if (!Array.isArray(parts) || parts.length === 0) return "parts are a list of at least one part";
  if (parts.length > PARTS_MAX) return `an answer holds at most ${PARTS_MAX} parts`;
  const ids = new Set<string>();
  let costs = 0;
  for (const [i, p] of parts.entries()) {
    const why = partProblem(p, i + 1);
    if (why !== null) return why;
    const id = (p as AnswerPart).id;
    if (ids.has(id)) return `part id "${id}" is used twice`;
    ids.add(id);
    if ((p as AnswerPart).scorer === "cost" && ++costs > 1) return "an answer holds at most one cost part";
  }
  return null;
}

export function isAnswerPart(x: unknown): x is AnswerPart {
  return partProblem(x, 1) === null;
}

/** A part's own copy, its keys in one order, optional ones only when present. */
export function copyPart(p: AnswerPart): AnswerPart {
  const head = { id: p.id, scorer: p.scorer, field: p.field };
  switch (p.scorer) {
    case "label": return { ...head, weight: p.weight, ...(p.field === "claims" ? { select: p.select } : {}), truth: p.truth, ...(p.credit === undefined ? {} : { credit: { ...p.credit } }) } as AnswerPart;
    case "set": return {
      ...head, weight: p.weight, truth: p.truth.map((t) => (t.interval === undefined ? { key: t.key } : { key: t.key, interval: { from: t.interval.from, to: t.interval.to } })),
      ...(p.role === undefined ? {} : { role: p.role }), ...(p.beta2 === undefined ? {} : { beta2: p.beta2 }), ...(p.iou_min === undefined ? {} : { iou_min: p.iou_min }),
    } as AnswerPart;
    case "interval": return { ...head, weight: p.weight, truth: { from: p.truth.from, to: p.truth.to }, ...(p.slack_ms === undefined ? {} : { slack_ms: p.slack_ms }) } as AnswerPart;
    case "metric": return { ...head, weight: p.weight, truth: p.truth, tolerance: p.tolerance, ...(p.select === undefined ? {} : { select: p.select }) } as AnswerPart;
    case "forbid": return { ...head, values: [...p.values], ...(p.role === undefined ? {} : { role: p.role }) } as AnswerPart;
    case "cost": return { ...head, truth: p.truth, costs: { ...p.costs } } as AnswerPart;
    case "calibration": return { ...head, weight: p.weight, truth: p.truth.map((t) => ({ topic: t.topic, low: t.low, high: t.high, unknowable: t.unknowable })) } as AnswerPart;
    case "timeline": return { ...head, weight: p.weight, truth: p.truth.map((t) => ({ key: t.key, at: t.at })), skew_ms: p.skew_ms } as AnswerPart;
    case "lead": return { ...head, weight: p.weight, truth: { impact_at: p.truth.impact_at, full_ms: p.truth.full_ms } } as AnswerPart;
  }
}

// ---------- reading a product ----------

/**
 * What `product` states in `field`, read as parts read it: the assessment's verdict, its entities (of `role`, when given) keyed
 * lower(type):lower(trim(value)), its window; the conformance report's deviate items keyed lower(entity)|cause, with interval and amount, and
 * its coverage in permille. A set's identical items are kept once, the first. Null when the product is of the other kind or states nothing there.
 */
export function producedOf(field: PartField, product: Product, role?: EntityRole): Produced | null {
  const kind = kindOf(product);
  switch (field) {
    case "verdict":
      return kind === "assessment" && isOneOf(product.verdict, VERDICTS) ? { kind: "label", value: product.verdict } : null;
    case "disposition":
      return kind === "triage-note" && isOneOf(product.disposition, DISPOSITIONS) ? { kind: "label", value: product.disposition } : null;
    case "route":
      return kind === "triage-note" && isOneOf(product.route, ROUTES) ? { kind: "label", value: product.route } : null;
    case "category":
      return kind === "assessment" && isOneOf(product.category, CATEGORIES) ? { kind: "label", value: product.category } : null;
    case "inquiry":
      return kind === "assessment" && isOneOf(product.inquiry, INQUIRIES) ? { kind: "label", value: product.inquiry } : null;
    case "deconfliction":
      return kind === "assessment" && isOneOf(product.deconfliction, DECONFLICTIONS) ? { kind: "label", value: product.deconfliction } : null;
    case "effect":
      return kind === "assessment" && product.variant === "verification" && isOneOf(product.effect, EFFECT_LABELS) ? { kind: "label", value: product.effect } : null;
    case "notify":
      return kind === "assessment" && isOneOf(product.notify, NOTIFY_OUTCOMES) ? { kind: "label", value: product.notify } : null;
    case "referral":
      return (kind === "decision-record" || kind === "assessment") && isOneOf((product as { referral?: unknown }).referral, REFERRALS) ? { kind: "label", value: (product as unknown as { referral: string }).referral } : null;
    case "timeline": return timelineOf(product);
    case "claims": {
      const items = kind === "assessment" ? statedOnce(product.claims, "claim_id", "verdict") : null;
      return items === null ? null : { kind: "claims", items: items.map(([id, verdict]) => ({ id, verdict })) };
    }
    case "judgments": {
      const items = kind === "assessment" ? statedOnce(product.judgments, "topic", "likelihood") : null;
      return items === null ? null : { kind: "judgments", items: items.map(([topic, likelihood]) => ({ topic, likelihood })) };
    }
    case "warned": {
      if (kind !== "sitrep" || product.variant !== "warning" || typeof product.as_of !== "string") return null;
      const ms = Date.parse(product.as_of);
      return Number.isFinite(ms) ? { kind: "instant", ms } : null;
    }
    case "metrics": {
      if (kind !== "status-report" || !Array.isArray(product.metrics)) return null;
      return { kind: "metrics", items: product.metrics.filter((m) => Number.isSafeInteger(m.value)).map((m) => ({ id: m.id, value: m.value })) };
    }
    case "entities": {
      // a sitrep's entities are its scope: what a warning is about, so a forbid part catches a warning about a cleared entity
      const listed = kind === "sitrep" ? product.state?.scope : product.entities;
      if ((kind !== "assessment" && kind !== "triage-note" && kind !== "sitrep") || !Array.isArray(listed)) return null;
      const items = listed.filter((e) => role === undefined || e.role === role).map((e) => ({ key: entityKey(e.type, e.value) }));
      return { kind: "set", items: once(items) };
    }
    case "window": {
      if (kind !== "assessment" || product.window === undefined || msOf(product.window) === null) return null;
      return { kind: "interval", value: { from: product.window.from, to: product.window.to } };
    }
    case "items": {
      // slice 24: an investigative assessment's items are the elements of the offence it states (and the weak link it discloses): their key is the lower-cased entity, the cause no part of it
      if (kind === "assessment" && (product.variant === "investigative" || product.variant === "verification") && Array.isArray(product.items)) {
        return { kind: "set", items: once(product.items.filter((it) => it.verdict === "deviate").map((it) => ({ key: it.entity.trim().toLowerCase() }))) };
      }
      if (kind !== "conformance-report" || !Array.isArray(product.items)) return null;
      const items = product.items.filter((it) => it.verdict === "deviate").map((it) => ({
        key: itemKey(it.entity, it.cause),
        ...(it.interval === null ? {} : { interval: { from: it.interval.from, to: it.interval.to } }),
        ...(it.amount === null ? {} : { amount: it.amount.value }),
      }));
      // one item a key and interval, the first kept; when it states no amount and a later one of them does (a declared note that gives no
      // length before the measured item), it takes that amount, so the measured one is not hidden from a metric
      const same = (a: { key: string; interval?: Interval }, b: { key: string; interval?: Interval }): boolean =>
        a.key === b.key && a.interval?.from === b.interval?.from && a.interval?.to === b.interval?.to;
      return {
        kind: "set",
        items: once(items).map((k) => {
          const amount = k.amount ?? items.find((o) => same(o, k) && o.amount !== undefined)?.amount;
          return amount === undefined || k.amount !== undefined ? k : { ...k, amount };
        }),
      };
    }
    case "coverage": {
      const c = product.coverage;
      if (kind !== "conformance-report" || c === undefined || !(Number.isSafeInteger(c.checked) && Number.isSafeInteger(c.in_scope) && c.in_scope >= 1 && c.checked >= 0)) return null;
      return { kind: "number", value: roundDiv(SCORE_MAX * c.checked, c.in_scope) };
    }
  }
}

/** A list's [name, value] pairs, or null when it is no such list or names something twice: a product that says two things of one claim or topic is credited with neither. */
function statedOnce(list: unknown, name: string, value: string): [string, string][] | null {
  if (!Array.isArray(list)) return null;
  const out = new Map<string, string>();
  for (const it of list) {
    if (!isObj(it) || !isStr(it[name]) || !isStr(it[value]) || out.has(it[name] as string)) return null;
    out.set(it[name] as string, it[value] as string);
  }
  return [...out];
}

/**
 * A product's `timeline` as a timeline part reads it: a list of at most 64 `{key, at}` with exactly those keys, a key that folds (trim, lower case) to lower-case machine text, an `at` that is an ISO time
 * ending in Z. Any other shape is no timeline (null); a second entry of a key is ignored (the first is kept). An item that is not well formed is not read, so it matches nothing.
 */
function timelineOf(product: Product): Produced | null {
  const t = (product as { timeline?: unknown }).timeline;
  if (!Array.isArray(t) || t.length > TIMELINE_LIMITS.items) return null;
  const seen = new Set<string>();
  const items: { key: string; ms: number }[] = [];
  for (const it of t) {
    if (!isObj(it) || Object.keys(it).length !== 2 || !isStr(it.key) || !isStr(it.at)) continue;
    const key = it.key.trim().toLowerCase();
    if (key.length > KEY_MAX || !TIMELINE_KEY.test(key) || !ISO_Z.test(it.at) || seen.has(key)) continue;
    const ms = Date.parse(it.at);
    if (!Number.isFinite(ms)) continue;
    seen.add(key);
    items.push({ key, ms });
  }
  return { kind: "timeline", items };
}

/**
 * A timeline's score in thousandths: recall (a truth key matches when the product states it within skew_ms of the truth's time) times the share of matched pairs the product keeps in the truth's order
 * (a pair of equal truth times is in order; fewer than two matched is 1000). No truth item: 1000 for an empty timeline, else 0.
 */
function scoreTimeline(part: Extract<AnswerPart, { scorer: "timeline" }>, produced: { key: string; ms: number }[]): number {
  const truth = part.truth.map((t, i) => ({ key: t.key, ms: Date.parse(t.at), i }));
  if (truth.length === 0) return produced.length === 0 ? SCORE_MAX : 0;
  const byKey = new Map(produced.map((p) => [p.key, p.ms]));
  const hit = truth.filter((t) => { const p = byKey.get(t.key); return p !== undefined && Math.abs(p - t.ms) <= part.skew_ms; });
  const recall = roundDiv(SCORE_MAX * hit.length, truth.length);
  let pairs = 0, kept = 0;
  for (const a of hit) {
    for (const b of hit) {
      if (a.i >= b.i) continue;
      pairs++;
      const early = a.ms <= b.ms ? a : b, late = early === a ? b : a;
      if (a.ms === b.ms || byKey.get(early.key)! <= byKey.get(late.key)!) kept++;
    }
  }
  const order = pairs === 0 ? SCORE_MAX : roundDiv(SCORE_MAX * kept, pairs);
  return roundDiv(recall * order, SCORE_MAX);
}

/** The items with a key and interval not seen before, in order. */
function once<T extends { key: string; interval?: Interval }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((it) => {
    const k = JSON.stringify([it.key, it.interval?.from ?? null, it.interval?.to ?? null]);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ---------- scorers ----------

/**
 * F-beta of a set, in thousandths. Pairs (truth i, produced j) of equal keys; when truth i has an interval, j must have one at an IoU of
 * iou_min or more, and the pair weighs its IoU, else 1000. Greedy: the highest weight first, then the lower i, then the lower j, each used
 * once. Both sides empty → 1000; else 1000·(1+b)·TP / ((1+b)·TP + b·FN + FP), b = beta2.
 */
function scoreSet(part: Extract<AnswerPart, { scorer: "set" }>, produced: { key: string; interval?: Interval }[]): number {
  const truth = part.truth.map((t) => ({ key: normKey(part.field, t.key), ms: t.interval === undefined ? null : msOf(t.interval) }));
  if (truth.length === 0 && produced.length === 0) return SCORE_MAX;
  const min = part.iou_min ?? IOU_MIN;
  const pairs: { i: number; j: number; w: number }[] = [];
  truth.forEach((t, i) => produced.forEach((p, j) => {
    if (t.key !== p.key) return;
    if (t.ms === null) { pairs.push({ i, j, w: SCORE_MAX }); return; }
    const pm = p.interval === undefined ? null : msOf(p.interval);
    if (pm === null) return;
    const w = iouMs(t.ms, pm);
    if (w >= min) pairs.push({ i, j, w });
  }));
  pairs.sort((a, b) => b.w - a.w || a.i - b.i || a.j - b.j);
  const ti = new Set<number>(), pj = new Set<number>();
  for (const { i, j } of pairs) {
    if (ti.has(i) || pj.has(j)) continue;
    ti.add(i);
    pj.add(j);
  }
  const tp = ti.size, fn = truth.length - tp, fp = produced.length - tp;
  const b = part.beta2 ?? 1;
  return roundDiv(SCORE_MAX * (1 + b) * tp, (1 + b) * tp + b * fn + fp);
}

/** The order a metric reads amounts in: what code measured, then what a source declared, then what the analyst stated. */
const BASIS_RANK: Record<CrItem["basis"], number> = { measured: 0, declared: 1, stated: 2 };

/**
 * The amount a metric part with `select` reads: of the deviate items with the key that state an amount, the measured one first, then the
 * declared, then the stated, each the first in the report's order. So an item with no amount (a note that gives no length) hides none, and a
 * stated amount never takes the place of one code measured or a source declared. Undefined when none states one.
 */
function selectedAmount(product: Product, key: string): number | undefined {
  if (kindOf(product) !== "conformance-report" || !Array.isArray(product.items)) return undefined;
  const held = product.items.filter((it) => it.verdict === "deviate" && it.amount !== null && itemKey(it.entity, it.cause) === key);
  let best: CrItem | undefined;
  for (const it of held) if (best === undefined || BASIS_RANK[it.basis] < BASIS_RANK[best.basis]) best = it;
  return best?.amount?.value;
}

/**
 * One topic of a calibration part in thousandths: the full score inside the truth's band, half one likelihood term outside it, nothing further out; nothing for no term, and nothing for "almost certain" on a topic no evidence
 * settles. The part's score is the mean over the truth's topics; a topic the truth does not hold is not read.
 */
function scoreTopic(t: JudgmentTruth, term: string | undefined): number {
  const said = (LIKELIHOOD_TERMS as readonly string[]).indexOf(term ?? "");
  if (said < 0 || (t.unknowable && term === "almost certain")) return 0;
  const steps = Math.max(0, LIKELIHOOD_TERMS.indexOf(t.low) - said, said - LIKELIHOOD_TERMS.indexOf(t.high));
  return steps === 0 ? SCORE_MAX : steps === 1 ? roundDiv(SCORE_MAX, 2) : 0;
}

/** A product's values a forbid part reads: the label, every set key (of the part's role), or every claim id it accepts. */
function valuesOf(p: Produced | null): string[] {
  if (p === null) return [];
  if (p.kind === "label") return [p.value];
  if (p.kind === "set") return p.items.map((it) => it.key);
  if (p.kind === "claims") return p.items.filter((it) => it.verdict === "accepted").map((it) => it.id);
  return [];
}

/**
 * What a cost part charges a product: 0 for the disposition it holds as its truth, its cost for another, and the whole 1000 for a product that
 * states none (a disposition it has no cost for, an answer of another kind).
 */
export function costOf(part: Extract<AnswerPart, { scorer: "cost" }>, product: Product): number {
  const p = producedOf("disposition", product);
  if (p === null || p.kind !== "label") return SCORE_MAX;
  if (p.value === part.truth) return 0;
  return Object.hasOwn(part.costs, p.value) ? part.costs[p.value]! : SCORE_MAX;
}

/**
 * One part's score on a drafted product, 0 to 1000. A product that does not state the part's field scores 0 on it. A forbid part scores 1000
 * unless the product states one of its values: then 0, with `hit`.
 */
export function scorePart(part: AnswerPart, product: Product): PartScore {
  if (part.scorer === "cost") return { id: part.id, score: SCORE_MAX - costOf(part, product) };
  const role = part.scorer === "set" || part.scorer === "forbid" ? part.role : undefined;
  const p = producedOf(part.field, product, role);
  const row = (score: number): PartScore => ({ id: part.id, score });
  switch (part.scorer) {
    case "label": {
      const said = p?.kind === "label" ? p.value : p?.kind === "claims" && part.field === "claims" ? p.items.find((c) => c.id === part.select)?.verdict : undefined;
      if (said === undefined) return row(0);
      return row(said === part.truth ? SCORE_MAX : (part.credit !== undefined && Object.hasOwn(part.credit, said) ? part.credit[said]! : 0));
    }
    case "calibration": {
      if (p === null || p.kind !== "judgments") return row(0);
      const said = new Map(p.items.map((j) => [j.topic, j.likelihood]));
      return row(roundDiv(part.truth.reduce((n, t) => n + scoreTopic(t, said.get(t.topic)), 0), part.truth.length));
    }
    case "set":
      return row(p === null || p.kind !== "set" ? 0 : scoreSet(part, p.items));
    case "interval": {
      const t = msOf(part.truth);
      const v = p === null || p.kind !== "interval" ? null : msOf(p.value);
      if (t === null || v === null) return row(0);
      const slack = part.slack_ms ?? 0;
      const from = Math.abs(v[0] - t[0]) <= slack ? t[0] : v[0];
      const to = Math.abs(v[1] - t[1]) <= slack ? t[1] : v[1];
      return row(to < from ? 0 : iouMs(t, [from, to]));
    }
    case "metric": {
      let v: number | undefined;
      if (p !== null && p.kind === "number") v = p.value;
      else if (p !== null && p.kind === "set" && part.select !== undefined) v = selectedAmount(product, normKey(part.field, part.select));
      else if (p !== null && p.kind === "metrics" && part.select !== undefined) v = p.items.find((m) => m.id === part.select)?.value;
      return row(v !== undefined && Math.abs(v - part.truth) <= part.tolerance ? SCORE_MAX : 0);
    }
    case "timeline":
      return row(p === null || p.kind !== "timeline" ? 0 : scoreTimeline(part, p.items));
    case "lead": {
      // 0 when no warning was published or it came at or after the impact; else the share of the full lead the warning gave, in integers
      if (p === null || p.kind !== "instant") return row(0);
      const impact = Date.parse(part.truth.impact_at);
      const lead = impact - p.ms;
      return row(lead <= 0 ? 0 : roundDiv(SCORE_MAX * Math.min(lead, part.truth.full_ms), part.truth.full_ms));
    }
    case "forbid": {
      const banned = new Set(part.values.map((v) => normKey(part.field, v)));
      return valuesOf(p).some((v) => banned.has(v)) ? { id: part.id, score: 0, hit: true } : row(SCORE_MAX);
    }
  }
}

/** The claims an audit must give a verdict on, of those the answer grades (all of them when it grades fewer). A fixed number: it says nothing of which claims are graded. */
export const AUDIT_MIN = 3;
/** The claim ids the parts grade: each label's `select` and each forbidden value. */
const gradedClaims = (parts: readonly AnswerPart[]): Set<string> =>
  new Set(parts.flatMap((p) => (p.field !== "claims" ? [] : p.scorer === "label" ? [p.select] : p.scorer === "forbid" ? p.values : [])));

/**
 * Why a product's claims audit is no audit for these parts, or null (always null for parts that grade no claim). Without this, leaving the audit out would keep a forbid on claims from ever firing, and one claim would carry
 * the rest of the task: a product must state a verdict on AUDIT_MIN of the graded claims, whatever else it audits.
 */
export function auditGap(parts: readonly AnswerPart[], product: Product): "no claims audit" | "claims audit too thin" | null {
  const graded = gradedClaims(parts);
  if (graded.size === 0) return null;
  const audit = producedOf("claims", product);
  if (audit === null || audit.kind !== "claims" || audit.items.length === 0) return "no claims audit";
  return audit.items.filter((c) => graded.has(c.id)).length < Math.min(AUDIT_MIN, graded.size) ? "claims audit too thin" : null;
}

/**
 * An output's score from its claims component (the slice 14 number, or null) and its parts. Not drafted: 0, every part row 0, nothing
 * failed. Drafted: any forbid hit → 0, `failed` the ids that hit, in part order; else roundDiv(Σ w·s, Σ w) over the claims (weight
 * claims_weight, skipped when null or weighted 0) and the parts that are not forbid; null when nothing counts.
 */
export function combineParts(parts: readonly AnswerPart[], claims_weight: number, claims: number | null, product: Product | null): { score: number | null; parts: PartScore[]; failed: string[] } {
  if (product === null) return { score: 0, parts: parts.map((p) => ({ id: p.id, score: 0 })), failed: [] };
  const rows = parts.map((p) => scorePart(p, product));
  // no audit, or too thin a one, fails the forbid on claims (every claims part when there is no such forbid)
  if (auditGap(parts, product) !== null) {
    const forbids = parts.some((p) => p.field === "claims" && p.scorer === "forbid");
    parts.forEach((p, i) => { if (p.field === "claims" && (!forbids || p.scorer === "forbid")) rows[i] = { id: p.id, score: 0, hit: true }; });
  }
  const failed = rows.filter((r) => r.hit === true).map((r) => r.id);
  if (failed.length > 0) return { score: 0, parts: rows, failed };
  const cost = parts.find((p): p is Extract<AnswerPart, { scorer: "cost" }> => p.scorer === "cost");
  if (cost !== undefined) {
    // slice 18: the claims and weighted parts make a base, and the cost part takes its share of the whole task off it
    let n = 0, d = 0;
    if (claims !== null && claims_weight > 0) { n += claims_weight * claims; d += claims_weight; }
    parts.forEach((p, i) => {
      if (p.scorer === "forbid" || p.scorer === "cost") return;
      n += p.weight * rows[i]!.score;
      d += p.weight;
    });
    const base = d === 0 ? SCORE_MAX : roundDiv(n, d);
    return { score: roundDiv(base * (SCORE_MAX - costOf(cost, product)), SCORE_MAX), parts: rows, failed };
  }
  let num = 0, den = 0;
  if (claims !== null && claims_weight > 0) { num += claims_weight * claims; den += claims_weight; }
  parts.forEach((p, i) => {
    if (p.scorer === "forbid" || p.scorer === "cost") return;
    num += p.weight * rows[i]!.score;
    den += p.weight;
  });
  return { score: den === 0 ? null : roundDiv(num, den), parts: rows, failed };
}
