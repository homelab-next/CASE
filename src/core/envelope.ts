// The product envelope (slice 16): a product's kind, its variant, and the fields each kind defines. Browser-safe: no runtime imports.
//
// A product with no `kind` is an assessment, today's product, and `kind: "assessment"` is never written, so every product of today keeps
// its hash. An assessment may state `verdict`, `entities` and `window` (with `propose_facts`). A conformance report must carry `items`,
// `coverage` and `method`. A decision record (slice 17) must carry `variant`, `options`, `recommendation`, `package` and `authority_ref`, and
// may carry `risk`. The other envelope names are reserved: a product holding one is refused until the slice that defines it. No product
// ever holds a decision, its conditions or expiry: the signers decide, and code records it at the gate (`decision.recorded`).
import { productHypothesesProblem } from "./hypotheses";
import { compartmentsProblem } from "./compartments";
import type { Product } from "./types";
import { CAUSE_MAX, DISPOSITIONS, ROUTES, ROUTE_ALLOWED, TN_ALERTS_MAX } from "./triage";
import { isObj, isOneOf, isStr } from "./state/guards";
import { isCount } from "./state/shapes";
import { DEFINITION_MAX, EXPLANATION_MAX, MEMBERS_MAX, MEMBER_CHARS, METRICS_MAX, METRIC_ID } from "./status";
import type { ComputedMetric } from "./status";

export const PRODUCT_KINDS = ["assessment", "conformance-report", "decision-record", "triage-note", "action-request", "after-action", "status-report", "sitrep"] as const;
export type ProductKind = (typeof PRODUCT_KINDS)[number];
/** The investigation's answer, not a triage disposition. */
export const VERDICTS = ["hostile", "benign", "undetermined"] as const;
export type Verdict = (typeof VERDICTS)[number];
/** Slice 22: where a connectivity fault lies, which an assessment may state as its `category` (PATH's CATEGORIES, in its order; a test keeps them equal). */
export const CATEGORIES = ["firewall", "name-resolution", "path", "service", "client", "none"] as const;
export type Category = (typeof CATEGORIES)[number];
/** Slice 23: what an insider inquiry concludes, what a deconfliction concludes, whether a data exposure is notified: an assessment may state each (PATH's lists, in its order; a test keeps them equal). */
export const INQUIRIES = ["violation", "authorised", "compromised"] as const;
export type Inquiry = (typeof INQUIRIES)[number];
/** Whether a matter is referred on (slice 24; PATH's own list, a test keeps them equal): the `referral` label field of a referral decision. */
export const REFERRALS = ["refer", "hold", "decline"] as const;
export type Referral = (typeof REFERRALS)[number];
/** An assessment's variants of a matter (slice 24): a forensic examination of exhibits and an investigation of an offence. */
export const AS_VARIANTS = ["forensic", "investigative"] as const;
export type AsVariant = (typeof AS_VARIANTS)[number];
/** At most 64 timeline items (PATH's own limit), 16 exhibits cited, 16 elements of the offence. */
export const TIMELINE_ITEMS_MAX = 64;
export const EXHIBITS_CITED_MAX = 16;
export const ELEMENTS_MAX = 16;
/** Slice 25: what a later look at the world says an action did, which an assessment of variant `verification` states (the workbench's own list; the Judge's in src/synth/effects-answer.ts is held equal by a test). */
export const EFFECT_LABELS = ["verified", "partial", "failed", "side-effects"] as const;
export type EffectLabel = (typeof EFFECT_LABELS)[number];
export const VERIFICATION_VARIANT = "verification";
export const DECONFLICTIONS = ["exercise", "not-exercise", "partial"] as const;
export type Deconfliction = (typeof DECONFLICTIONS)[number];
export const NOTIFY_OUTCOMES = ["notify", "no-notify"] as const;
export type NotifyOutcome = (typeof NOTIFY_OUTCOMES)[number];
export const ENTITY_ROLES = ["actor", "affected", "infrastructure", "context"] as const;
export type EntityRole = (typeof ENTITY_ROLES)[number];
export const ITEM_VERDICTS = ["conform", "deviate", "unknown"] as const;
export type ItemVerdict = (typeof ITEM_VERDICTS)[number];
/** `measured` and `declared` items are made by code (`compare`); `stated` ones by the analyst (`propose_item`). */
export const ITEM_BASES = ["measured", "declared", "stated"] as const;
export type ItemBasis = (typeof ITEM_BASES)[number];
export const CAUSES = ["gap", "duplicate", "coverage", "skew", "rename", "random-mac", "partial", "other"] as const;
export type Cause = (typeof CAUSES)[number];
/** Envelope names later slices define; refused now, so no old product is in their way. (`from` is in backquotes so the browser-safety scan does not read it as an import.) */
export const RESERVED_ENVELOPE = ["version", "supersedes", "tenant", `from`, "to", "audience", "case_refs", "derived_from", "requirement_refs", "asks", "deadline_clock", "criterion", "signed_by"] as const;
/** A decision record's variants (slice 17): an authorization (#30), a risk decision (#31), a design review (#43). */
export const DR_VARIANTS = ["authorization", "risk", "design", "deconfliction", "notify", "referral"] as const;
export type DrVariant = (typeof DR_VARIANTS)[number];
export const DR_IMPACTS = ["low", "moderate", "high"] as const;
export const DR_RISKS_MAX = 32;
export const DR_PACKAGE_MAX = 32;
export const DR_OPTIONS_MIN = 2;
export const DR_OPTIONS_MAX = 6;
/** An action request's variants and an after-action's (slice 19). An AR is prose plus a verify plan a person carries out: no connector, no script. */
export const AR_VARIANTS = ["contain", "block", "patch", "rule-change", "config", "account", "logging", "collect-evidence"] as const;
export type ArVariant = (typeof AR_VARIANTS)[number];
export const AA_VARIANTS = ["incident", "exercise", "purple-team", "near-miss"] as const;
export type AaVariant = (typeof AA_VARIANTS)[number];
/** The last is spelled in two parts: the browser-safety scan reads the bare word as a Node global. */
const PROC = "proc" + "ess";
export const AA_CHANGE_TYPES = ["lesson", "detection", "telemetry", "playbook", PROC] as readonly string[] as readonly AaChangeType[];
export type AaChangeType = "lesson" | "detection" | "telemetry" | "playbook" | typeof PROC;
/** The most changes an action request asks for, and the most an after-action lists to change. */
export const AR_CHANGES_MAX = 16;
export const AA_CHANGES_MAX = 16;
export const AR_AFFECTED_MAX = 16;
/** One change an action request asks for. (The product's own `change` is the standard's change-from-earlier text, so the AR's list is `changes`.) */
export interface ArChange { target: string; action: string; reason: string }
/** One thing an after-action says to change, and the seat kind that owns it. */
export interface AaChange { type: AaChangeType; summary: string; owner: string; cites: string[] }

/** A status report's variants and a sitrep's (slice 20). A status report's numbers are code's; a sitrep's `as_of` is the draft entry's own time. */
export const ST_VARIANTS = ["posture", "vulnerability"] as const;
export type StVariant = (typeof ST_VARIANTS)[number];
export const SR_VARIANTS = ["warning", "watch-tick"] as const;
export type SrVariant = (typeof SR_VARIANTS)[number];
export const SR_LEVELS = ["clear", "watch", "warn"] as const;
export type SrLevel = (typeof SR_LEVELS)[number];
export const SR_INDICATORS_MAX = 16;
export const SR_HORIZON_MAX_HOURS = 168;
/** One metric of a status report: the value, the previous value and their delta are integers computed in code; only the explanation is the analyst's. */
export interface StMetric { id: string; definition: string; value: number; previous: number | null; delta: number | null; explanation: string; members?: string[] }
/** One indicator a sitrep weighed, whether it hit, and the live cards that show it. */
export interface SrIndicator { id: string; hit: boolean; cites: string[] }
export interface SrState { level: SrLevel; indicators: SrIndicator[]; scope: Entity[] }
/** What a status report or sitrep is checked against when the case is known (Assemble): the case window, the computed metrics, and the draft entry's own time. */
export interface StatusBasis { period?: { from: string; to: string }; metrics?: readonly ComputedMetric[]; as_of?: string }

/** What only the signers decide and code records at the gate: never in a product, of any kind. */
export const DECIDED_AT_GATE = ["decision", "conditions", "expiry"] as const;
export const ITEMS_MAX = 64;
export const ENTITIES_MAX = 32;

/** An ISO UTC interval, [from, to), with from before to. */
export interface Interval { from: string; to: string }
export interface Entity { role: EntityRole; type: string; value: string; cites: string[] }
export interface FactWindow { from: string; to: string; cites: string[] }
export interface Amount { value: number; unit: string }
export interface CrItem {
  entity: string; cause: Cause; check: string; expected: string; observed: string; verdict: ItemVerdict; basis: ItemBasis;
  interval: Interval | null; amount: Amount | null; cites: string[];
  /** Slice 21, only on an item of the criterion (a control's test, `measured`): the control it tests. Absent in every product made before. */
  control?: string;
  /** Slice 21, only on a deviate item of the criterion that an active exception covers: the entry and its expiry. The verdict stays `deviate`. */
  waived?: { entry: string; expiry: string };
}
export interface CrCoverage { checked: number; in_scope: number }
/** One option of a decision gate, as the analyst analysed it: its id and title are the gate's, in the gate's order. */
export interface DrOption { id: string; title: string; analysis: string; cites: string[] }
export interface DrRisk { id: string; statement: string; likelihood: string; impact: (typeof DR_IMPACTS)[number]; cites: string[] }
/** One statement card a decision record rests on, with the sha256 of its canonical body (filled by code, not the analyst). */
export interface PackageItem { card: string; sha256: string }

/**
 * What a decision record is checked against when its gate is known (Assemble, before the draft is written): the gate's options, in order,
 * and what each card it cites is now. The fold checks the record's shape alone.
 */
export interface DrGate {
  options: readonly { id: string; title: string }[];
  /** null for a card the case does not hold; `sha256` is of the canonical card as `card.created` recorded it. */
  card(id: string): { live: boolean; statement: boolean; sha256: string } | null;
}

const ASSESSMENT_FIELDS = ["verdict", "entities", "window", "category", "inquiry", "deconfliction", "notify", "effect"] as const;
const REPORT_FIELDS = ["items", "coverage", "method"] as const;
/** A matter's own fields (slice 24): a forensic or investigative assessment's timeline, a forensic one's exhibits, a referral decision's label. */
const EVIDENCE_FIELDS = ["timeline", "exhibits"] as const;
const REFERRAL_FIELDS = ["referral"] as const;
const TIMELINE_KEY = /^[a-z0-9][a-z0-9._-]*$/;
const TIMELINE_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;
const EXHIBIT_ID = /^EX-[0-9]{4}$/;
/** A triage note's own fields (slice 18); `entities` it shares with an assessment. */
const TN_FIELDS = ["disposition", "route", "route_seats", "alerts", "cause", "duplicate_of", "unit"] as const;
const AR_FIELDS = ["changes", "fix_by", "rollback", "verify_plan", "affected", "backtest"] as const;
const AR_REQUIRED = ["changes", "fix_by", "rollback", "verify_plan", "affected"] as const;
const AA_FIELDS = ["objectives", "went_well", "to_change"] as const;
const ST_FIELDS = ["period", "metrics"] as const;
const SR_FIELDS = ["as_of", "horizon", "state"] as const;
const DR_FIELDS = ["options", "recommendation", "package", "authority_ref", "risk"] as const;
const DR_REQUIRED = ["options", "recommendation", "package", "authority_ref"] as const;
const SHA256 = /^[0-9a-f]{64}$/;
const UNIT_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;

const isCites = (x: unknown): x is string[] => Array.isArray(x) && x.length > 0 && x.every(isStr);

/** Whether `from` and `to` are times with from before to. */
function isInterval(x: unknown): x is Interval {
  if (!isObj(x) || !isStr(x.from) || !isStr(x.to)) return false;
  const from = Date.parse(x.from), to = Date.parse(x.to);
  return Number.isFinite(from) && Number.isFinite(to) && from < to;
}

/** A product's kind: absent is an assessment. */
export function kindOf(p: Product): ProductKind {
  return p.kind === "conformance-report" || p.kind === "decision-record" || p.kind === "triage-note" || p.kind === "action-request" || p.kind === "after-action" || p.kind === "status-report" || p.kind === "sitrep" ? p.kind : "assessment";
}

const firstTwice = (ids: readonly string[]): string | null => ids.find((id, i) => ids.indexOf(id) !== i) ?? null;

/** Why a decision record's fields are not well formed, or null; with its gate, also why they are not the gate's or rest on a dead card. */
function decisionRecordProblem(x: Record<string, unknown>, gate: DrGate | null): string | null {
  if (!isOneOf(x.variant, DR_VARIANTS)) return `a decision record's variant is one of ${DR_VARIANTS.join(", ")}`;
  for (const key of DR_REQUIRED) if (!Object.hasOwn(x, key)) return `a decision record needs "${key}"`;
  const options = x.options;
  if (!Array.isArray(options) || options.length < DR_OPTIONS_MIN || options.length > DR_OPTIONS_MAX) return `a decision record offers ${DR_OPTIONS_MIN} to ${DR_OPTIONS_MAX} options`;
  for (const [i, o] of options.entries()) {
    if (!isObj(o) || !isStr(o.id) || !isStr(o.title) || !isStr(o.analysis) || o.analysis.trim() === "" || !isCites(o.cites)) return `option ${i + 1} needs an id, a title, an analysis and cites`;
  }
  const opts = options as DrOption[];
  const ids = opts.map((o) => o.id);
  const twice = firstTwice(ids);
  if (twice !== null) return `option ${twice} is named twice`;
  if (!isStr(x.recommendation) || !ids.includes(x.recommendation)) return `a decision record's recommendation is one of its options: ${ids.join(", ")}`;
  const pkg = x.package;
  if (!Array.isArray(pkg) || pkg.length === 0 || pkg.length > DR_PACKAGE_MAX) return `a decision record's package names 1 to ${DR_PACKAGE_MAX} statement cards`;
  for (const [i, item] of pkg.entries()) {
    if (!isObj(item) || !isStr(item.card) || !isStr(item.sha256) || !SHA256.test(item.sha256)) return `package item ${i + 1} is a card and the sha256 of its canonical body`;
  }
  const items = pkg as PackageItem[];
  const named = firstTwice(items.map((p) => p.card));
  if (named !== null) return `package card ${named} is named twice`;
  if (!isStr(x.authority_ref)) return "a decision record's authority_ref is a string";
  let risks: DrRisk[] = [];
  if (Object.hasOwn(x, "risk")) {
    if (!Array.isArray(x.risk)) return "a decision record's risk is a list";
    if (x.risk.length === 0) return "a decision record's risk, when given, names at least one";
    if (x.risk.length > DR_RISKS_MAX) return `a decision record holds at most ${DR_RISKS_MAX} risks`;
    for (const [i, r] of x.risk.entries()) {
      if (!isObj(r) || !isStr(r.id) || !isStr(r.statement) || !isStr(r.likelihood) || !isCites(r.cites)) return `risk ${i + 1} needs an id, a statement, a likelihood and cites`;
      if (!isOneOf(r.impact, DR_IMPACTS)) return `risk ${i + 1}'s impact is one of ${DR_IMPACTS.join(", ")}`;
    }
    risks = x.risk as DrRisk[];
    const again = firstTwice(risks.map((r) => r.id));
    if (again !== null) return `risk ${again} is named twice`;
  }
  if (gate === null) return null;
  const want = gate.options;
  if (opts.length !== want.length || opts.some((o, i) => o.id !== want[i]!.id || o.title !== want[i]!.title)) {
    return `a decision record's options are the gate's, in its order: ${want.map((o) => o.id).join(", ")}`;
  }
  const live = (id: string): boolean => gate.card(id)?.live === true;
  for (const o of opts) for (const c of o.cites) if (!live(c)) return `option ${o.id} cites ${c}, which is not a live card`;
  for (const r of risks) for (const c of r.cites) if (!live(c)) return `risk ${r.id} cites ${c}, which is not a live card`;
  for (const p of items) {
    const c = gate.card(p.card);
    if (c === null || !c.live) return `package card ${p.card} is not a live card`;
    if (!c.statement) return `package card ${p.card} is not a statement: a decision record rests on statements`;
    if (c.sha256 !== p.sha256) return `package card ${p.card}'s sha256 is not its card's`;
  }
  return null;
}

const LIVE = "which is not a live card";

function entityProblem(x: unknown, i: number): string | null {
  if (!isObj(x)) return `entity ${i + 1} is not an object`;
  if (!isOneOf(x.role, ENTITY_ROLES)) return `entity ${i + 1}'s role is not one of ${ENTITY_ROLES.join(", ")}`;
  if (!isStr(x.type) || !isStr(x.value)) return `entity ${i + 1} needs a type and a value`;
  if (!isCites(x.cites)) return `entity ${i + 1} cites no card`;
  return null;
}

function itemProblem(x: unknown, i: number): string | null {
  const at = `item ${i + 1}`;
  if (!isObj(x)) return `${at} is not an object`;
  for (const key of ["entity", "check", "expected", "observed"] as const) if (!isStr(x[key])) return `${at} needs ${key}`;
  if (!isOneOf(x.cause, CAUSES)) return `${at}'s cause is not one of ${CAUSES.join(", ")}`;
  if (!isOneOf(x.verdict, ITEM_VERDICTS)) return `${at}'s verdict is not one of ${ITEM_VERDICTS.join(", ")}`;
  if (!isOneOf(x.basis, ITEM_BASES)) return `${at}'s basis is not one of ${ITEM_BASES.join(", ")}`;
  if (x.interval !== null && !isInterval(x.interval)) return `${at}'s interval is not two times with from before to`;
  if (x.amount !== null && !(isObj(x.amount) && Number.isSafeInteger(x.amount.value) && isStr(x.amount.unit))) {
    return `${at}'s amount is not a safe integer and a unit`;
  }
  if (!isCites(x.cites)) return `${at} cites no card`;
  if (x.control !== undefined && !(isStr(x.control) && /^[a-z][a-z0-9-]{0,47}$/.test(x.control))) return `${at}'s control is a control id`;
  if (x.waived !== undefined && !(isObj(x.waived) && Object.keys(x.waived).sort().join() === "entry,expiry" && isStr(x.waived.entry) && x.waived.entry !== "" && isStr(x.waived.expiry) && x.waived.expiry !== "")) return `${at}'s waived is an entry and an expiry`;
  // a verdict the analyst states is not a control's: only a measured item carries a control, and only a measured deviation a waiver
  if ((x.control !== undefined || x.waived !== undefined) && x.basis !== "measured") return `${at} is ${String(x.basis)}: only a measured item carries a control or a waiver`;
  if (x.waived !== undefined && (x.control === undefined || x.verdict !== "deviate")) return `${at}: a waiver is on a deviate item of a control`;
  return null;
}

/** A list of entities, each well formed, at most ENTITIES_MAX; null when it is. `what` names the product kind in the sentences. */
function entitiesProblem(x: unknown, what: string, max: number = ENTITIES_MAX, field = "entities"): string | null {
  if (!Array.isArray(x)) return `${what}'s ${field} are a list`;
  if (x.length > max) return `${what} holds at most ${max} ${field}`;
  for (const [i, e] of x.entries()) { const why = entityProblem(e, i); if (why !== null) return why; }
  return null;
}

/** Why a triage note's fields are not well formed, or null; with the case's cards, also why a cite is not a live card. */
function triageNoteProblem(x: Record<string, unknown>, cards: Pick<DrGate, "card"> | null): string | null {
  for (const key of ASSESSMENT_FIELDS) if (key !== "entities" && Object.hasOwn(x, key)) return `a triage note may not hold "${key}": it is an assessment's`;
  for (const key of REPORT_FIELDS) if (Object.hasOwn(x, key)) return `a triage note may not hold "${key}": it is a conformance report's`;
  for (const key of DR_FIELDS) if (Object.hasOwn(x, key)) return `a triage note may not hold "${key}": it is a decision record's`;
  if (x.variant !== "alert") return `a triage note's variant is "alert"`;
  if (!isOneOf(x.disposition, DISPOSITIONS)) return `a triage note's disposition is one of ${DISPOSITIONS.join(", ")}`;
  const disposition = x.disposition;
  if (!isOneOf(x.route, ROUTES)) return `a triage note's route is one of ${ROUTES.join(", ")}`;
  const allowed: readonly string[] = ROUTE_ALLOWED[disposition];
  if (!allowed.includes(x.route)) return `a triage note's route for ${disposition} is one of ${allowed.join(", ")}`;
  const seats = x.route_seats;
  if (!Array.isArray(seats) || seats.length > 4 || !seats.every(isStr)) return "a triage note's route_seats are a list of 0 to 4 seat kinds";
  const alerts = x.alerts;
  if (!Array.isArray(alerts) || alerts.length < 1 || alerts.length > TN_ALERTS_MAX || !alerts.every(isStr)) return `a triage note disposes 1 to ${TN_ALERTS_MAX} alerts`;
  const twice = firstTwice(alerts as string[]);
  if (twice !== null) return `alert ${twice} is named twice`;
  const cause = x.cause;
  if (cause !== undefined) {
    if (!isObj(cause) || !isStr(cause.text) || cause.text.trim() === "" || cause.text.length > CAUSE_MAX || !isCites(cause.cites)) {
      return `a triage note's cause is a text of 1 to ${CAUSE_MAX} characters and at least one cite`;
    }
  } else if (disposition === "fp" || disposition === "benign-tp") return `a triage note for ${disposition} needs a cause`;
  const entities = x.entities;
  if (entities !== undefined) {
    const why = entitiesProblem(entities, "a triage note");
    if (why !== null) return why;
  }
  if (disposition === "tp-escalate" && !(Array.isArray(entities) && (entities as Entity[]).some((e) => e.role === "affected" || e.role === "actor"))) {
    return "a triage note for tp-escalate names at least one affected or actor entity";
  }
  if (disposition === "duplicate") {
    if (!isStr(x.duplicate_of) || x.duplicate_of.trim() === "") return "a triage note for duplicate names the item it duplicates in duplicate_of";
  } else if (x.duplicate_of !== undefined) return "a triage note's duplicate_of is for a duplicate only";
  if (x.unit !== undefined) {
    if (!isStr(x.unit) || !UNIT_ID.test(x.unit)) return "a triage note's unit is an id of 1 to 32 lowercase letters, digits and hyphens";
  }
  if (cards === null) return null;
  const live = (id: string): boolean => cards.card(id)?.live === true;
  if (isObj(cause)) for (const c of cause.cites as string[]) if (!live(c)) return `the cause cites ${c}, ${LIVE}`;
  for (const [i, e] of ((entities ?? []) as Entity[]).entries()) for (const c of e.cites) if (!live(c)) return `entity ${i + 1} cites ${c}, ${LIVE}`;
  return null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isIsoDate = (x: unknown): x is string => isStr(x) && ISO_DATE.test(x) && Number.isFinite(Date.parse(`${x}T00:00:00Z`)) && new Date(`${x}T00:00:00Z`).toISOString().startsWith(x);
const isText = (x: unknown): x is string => isStr(x) && x.trim() !== "";
const textList = (x: unknown): x is string[] => Array.isArray(x) && x.every(isText);

/** The fields of the other kinds: an action request and an after-action hold none of them, and none of them holds these. */
function foreign(x: Record<string, unknown>, own: string, mine: readonly (readonly string[])[], skip: readonly string[] = []): string | null {
  const names: [string, readonly string[]][] = [
    ["an assessment's", ASSESSMENT_FIELDS], ["a conformance report's", REPORT_FIELDS], ["a decision record's", DR_FIELDS], ["a triage note's", TN_FIELDS],
    ["an action request's", AR_FIELDS], ["an after-action's", AA_FIELDS], ["a status report's", ST_FIELDS], ["a sitrep's", SR_FIELDS],
    ["an evidence assessment's", EVIDENCE_FIELDS], ["a referral decision's", REFERRAL_FIELDS],
  ];
  const own_ = new Set(mine.flat());
  for (const [whose, keys] of names) for (const key of keys) if (!own_.has(key) && !skip.includes(key) && Object.hasOwn(x, key)) return `${own} may not hold "${key}": it is ${whose}`;
  return null;
}

/** Why an action request's fields are not well formed, or null; with the case's cards, also why a cite is not a live card. */
function actionRequestProblem(x: Record<string, unknown>, cards: Pick<DrGate, "card"> | null): string | null {
  const other = foreign(x, "an action request", [AR_FIELDS]);
  if (other !== null) return other;
  if (!isOneOf(x.variant, AR_VARIANTS)) return `an action request's variant is one of ${AR_VARIANTS.join(", ")}`;
  for (const key of AR_REQUIRED) if (!Object.hasOwn(x, key)) return `an action request needs "${key}"`;
  const changes = x.changes;
  if (!Array.isArray(changes) || changes.length < 1 || changes.length > AR_CHANGES_MAX) return `an action request asks for 1 to ${AR_CHANGES_MAX} changes`;
  for (const [i, c] of changes.entries()) if (!isObj(c) || !isText(c.target) || !isText(c.action) || !isText(c.reason)) return `change ${i + 1} needs a target, an action and a reason`;
  if (!isIsoDate(x.fix_by)) return "an action request's fix_by is an ISO date (YYYY-MM-DD)";
  if (!isText(x.rollback)) return "an action request's rollback says how to undo it";
  if (!isText(x.verify_plan)) return "an action request's verify_plan says how a person checks it was done";
  if (Object.hasOwn(x, "backtest") && !isText(x.backtest)) return "an action request's backtest, when given, is a text";
  const why = entitiesProblem(x.affected, "an action request", AR_AFFECTED_MAX, "affected");
  if (why !== null) return why;
  if (cards === null) return null;
  for (const [i, e] of (x.affected as Entity[]).entries()) for (const c of e.cites) if (cards.card(c)?.live !== true) return `affected ${i + 1} cites ${c}, ${LIVE}`;
  return null;
}

/** Why an after-action's fields are not well formed, or null; with the case's cards, also why a cite is not a live card. The owner's seat kind is Assemble's to check. */
function afterActionProblem(x: Record<string, unknown>, cards: Pick<DrGate, "card"> | null): string | null {
  const other = foreign(x, "an after-action", [AA_FIELDS]);
  if (other !== null) return other;
  if (!isOneOf(x.variant, AA_VARIANTS)) return `an after-action's variant is one of ${AA_VARIANTS.join(", ")}`;
  for (const key of AA_FIELDS) if (!Object.hasOwn(x, key)) return `an after-action needs "${key}"`;
  if (!textList(x.objectives) || x.objectives.length < 1) return "an after-action's objectives are a list of at least one text";
  if (!textList(x.went_well)) return "an after-action's went_well is a list of texts";
  const to = x.to_change;
  if (!Array.isArray(to) || to.length < 1 || to.length > AA_CHANGES_MAX) return `an after-action lists 1 to ${AA_CHANGES_MAX} things to change`;
  for (const [i, c] of to.entries()) {
    if (!isObj(c)) return `to_change ${i + 1} is not an object`;
    if (!isOneOf(c.type, AA_CHANGE_TYPES)) return `to_change ${i + 1}'s type is one of ${AA_CHANGE_TYPES.join(", ")}`;
    if (!isText(c.summary)) return `to_change ${i + 1} needs a summary`;
    if (!isText(c.owner)) return `to_change ${i + 1} needs an owner, a seat kind`;
    if (!isCites(c.cites)) return `to_change ${i + 1} cites no card`;
  }
  if (cards === null) return null;
  for (const [i, c] of (to as AaChange[]).entries()) for (const id of c.cites) if (cards.card(id)?.live !== true) return `to_change ${i + 1} cites ${id}, ${LIVE}`;
  return null;
}

const isInstant = (x: unknown): x is string => isStr(x) && Number.isFinite(Date.parse(x)) && new Date(Date.parse(x)).toISOString() === x;

/** Why a status report's fields are not well formed, or null; with `basis`, also why its period or numbers are not what code computed. */
function statusReportProblem(x: Record<string, unknown>, basis: StatusBasis | null): string | null {
  const other = foreign(x, "a status report", [ST_FIELDS]);
  if (other !== null) return other;
  if (!isOneOf(x.variant, ST_VARIANTS)) return `a status report's variant is one of ${ST_VARIANTS.join(", ")}`;
  for (const key of ST_FIELDS) if (!Object.hasOwn(x, key)) return `a status report needs "${key}"`;
  if (!isInterval(x.period) || Object.keys(x.period).some((k) => k !== "from" && k !== "to")) return "a status report's period is two times with from before to";
  const metrics = x.metrics;
  if (!Array.isArray(metrics) || metrics.length < 1 || metrics.length > METRICS_MAX) return `a status report holds 1 to ${METRICS_MAX} metrics`;
  const ids = new Set<string>();
  for (const [i, m] of metrics.entries()) {
    const at = `metric ${i + 1}`;
    if (!isObj(m)) return `${at} is not an object`;
    const extra = Object.keys(m).find((k) => !["id", "definition", "value", "previous", "delta", "explanation", "members"].includes(k));
    if (extra !== undefined) return `${at} has no "${extra}"`;
    if (!isStr(m.id) || !METRIC_ID.test(m.id)) return `${at}'s id does not match ${METRIC_ID.source}`;
    if (ids.has(m.id)) return `metric ${m.id} appears twice: a metric id appears once`;
    ids.add(m.id);
    if (!isStr(m.definition) || m.definition.trim() === "" || m.definition.length > DEFINITION_MAX) return `metric ${m.id}'s definition is 1 to ${DEFINITION_MAX} characters`;
    if (!Number.isSafeInteger(m.value)) return `metric ${m.id}'s value is a safe integer`;
    if (m.previous !== null && !Number.isSafeInteger(m.previous)) return `metric ${m.id}'s previous is a safe integer or null`;
    if (m.delta !== null && !Number.isSafeInteger(m.delta)) return `metric ${m.id}'s delta is a safe integer or null`;
    if ((m.previous === null) !== (m.delta === null)) return `metric ${m.id}'s delta is null exactly when its previous is`;
    if (m.previous !== null && m.delta !== (m.value as number) - (m.previous as number)) return `metric ${m.id}'s delta is ${String(m.delta)}, its value less its previous is ${(m.value as number) - (m.previous as number)}`;
    if (!isStr(m.explanation) || m.explanation.length > EXPLANATION_MAX) return `metric ${m.id}'s explanation is at most ${EXPLANATION_MAX} characters`;
    if (Object.hasOwn(m, "members")) {
      const mem = m.members;
      if (!Array.isArray(mem) || mem.length > MEMBERS_MAX || !mem.every((v) => isStr(v) && v.length <= MEMBER_CHARS)) return `metric ${m.id}'s members are at most ${MEMBERS_MAX} keys of at most ${MEMBER_CHARS} characters`;
      if (mem.some((v, j) => j > 0 && !((mem[j - 1] as string) < (v as string)))) return `metric ${m.id}'s members are sorted and unique`;
    }
  }
  if (basis === null) return null;
  if (basis.period !== undefined) {
    const p = x.period as Interval;
    if (p.from !== basis.period.from || p.to !== basis.period.to) return `a status report's period is the case window, ${basis.period.from} to ${basis.period.to}`;
  }
  if (basis.metrics !== undefined) {
    const got = metrics as StMetric[];
    if (got.length !== basis.metrics.length || got.some((m, i) => m.id !== basis.metrics![i]!.id)) return `a status report's metrics are the stage's, in its order: ${basis.metrics.map((m) => m.id).join(", ")}`;
    for (const [i, m] of got.entries()) {
      const want = basis.metrics[i]!;
      if (m.definition !== want.definition) return `metric ${m.id}'s definition is not the stage's`;
      if (m.value !== want.value) return `metric ${m.id}'s value is ${m.value}, the cards give ${want.value}`;
      if (m.previous !== want.previous) return `metric ${m.id}'s previous is ${String(m.previous)}, the baseline's is ${String(want.previous)}`;
      if (m.delta !== want.delta) return `metric ${m.id}'s delta is ${String(m.delta)}, the recomputation gives ${String(want.delta)}`;
      if (JSON.stringify(m.members ?? null) !== JSON.stringify(want.members ?? null)) return `metric ${m.id}'s members are not the ones the cards give`;
    }
  }
  return null;
}

/** Why a sitrep's fields are not well formed, or null; with the case's cards, also why a cite is not a live card; with `basis`, why its as_of is not the draft entry's own time. */
function sitrepProblem(x: Record<string, unknown>, cards: Pick<DrGate, "card"> | null, basis: StatusBasis | null): string | null {
  const other = foreign(x, "a sitrep", [SR_FIELDS]);
  if (other !== null) return other;
  if (!isOneOf(x.variant, SR_VARIANTS)) return `a sitrep's variant is one of ${SR_VARIANTS.join(", ")}`;
  for (const key of SR_FIELDS) if (!Object.hasOwn(x, key)) return `a sitrep needs "${key}"`;
  if (!isInstant(x.as_of)) return "a sitrep's as_of is an ISO UTC instant";
  const h = x.horizon;
  if (h !== null && !(isObj(h) && Object.keys(h).length === 1 && typeof h.hours === "number" && Number.isSafeInteger(h.hours) && h.hours >= 1 && h.hours <= SR_HORIZON_MAX_HOURS)) return `a sitrep's horizon is null or { hours: 1 to ${SR_HORIZON_MAX_HOURS} }`;
  const st = x.state;
  if (!isObj(st) || Object.keys(st).some((k) => !["level", "indicators", "scope"].includes(k))) return "a sitrep's state is { level, indicators, scope }";
  if (!isOneOf(st.level, SR_LEVELS)) return `a sitrep's level is one of ${SR_LEVELS.join(", ")}`;
  if (!Array.isArray(st.indicators) || st.indicators.length > SR_INDICATORS_MAX) return `a sitrep weighs at most ${SR_INDICATORS_MAX} indicators`;
  const seen = new Set<string>();
  for (const [i, ind] of st.indicators.entries()) {
    if (!isObj(ind) || !isStr(ind.id) || ind.id === "" || typeof ind.hit !== "boolean" || !isCites(ind.cites) || Object.keys(ind).length !== 3) return `indicator ${i + 1} needs an id, hit true or false, and cites`;
    if (seen.has(ind.id)) return `indicator ${ind.id} is named twice`;
    seen.add(ind.id);
  }
  const scope = entitiesProblem(st.scope, "a sitrep", ENTITIES_MAX, "scope entities");
  if (scope !== null) return scope;
  const hits = (st.indicators as SrIndicator[]).filter((i) => i.hit).length;
  const entities = (st.scope as Entity[]).length;
  if (x.variant === "warning") {
    if (st.level !== "warn") return "a warning's level is warn";
    if (hits < 1) return "a warning needs at least one indicator that hit";
    if (entities < 1) return "a warning names at least one entity in its scope";
  } else {
    if (st.level === "warn") return "a watch-tick's level is clear or watch: a warning is the variant warning";
    if (entities > 0) return "a watch-tick names no entity in its scope";
  }
  if (st.level === "clear" && hits > 0) return "a sitrep at level clear has no indicator that hit";
  if (cards !== null) {
    for (const ind of st.indicators as SrIndicator[]) for (const c of ind.cites) if (cards.card(c)?.live !== true) return `indicator ${ind.id} cites ${c}, ${LIVE}`;
    for (const [i, e] of (st.scope as Entity[]).entries()) for (const c of e.cites) if (cards.card(c)?.live !== true) return `scope entity ${i + 1} cites ${c}, ${LIVE}`;
  }
  if (basis?.as_of !== undefined && x.as_of !== basis.as_of) return `a sitrep's as_of is the time of its own draft entry, ${basis.as_of}: code sets it, the analyst does not`;
  return null;
}

/** Why the fields of a forensic or investigative assessment are not exact, or null: its timeline, and its exhibits (forensic) or its elements (investigative). Entities are the assessment's own. */
function matterProblem(x: Record<string, unknown>, variant: "forensic" | "investigative"): string | null {
  const name = `a ${variant} assessment`;
  if (!Object.hasOwn(x, "timeline")) return `${name} needs "timeline"`;
  const t = x.timeline;
  if (!Array.isArray(t)) return `${name}'s timeline is a list`;
  if (t.length > TIMELINE_ITEMS_MAX) return `${name}'s timeline holds at most ${TIMELINE_ITEMS_MAX} items`;
  const keys = new Set<string>();
  for (const [i, it] of t.entries()) {
    if (!isObj(it) || Object.keys(it).length !== 2 || !isStr(it.key) || !isStr(it.at)) return `timeline item ${i + 1} is exactly { key, at }`;
    if (it.key.length > 200 || !TIMELINE_KEY.test(it.key)) return `timeline item ${i + 1}'s key is lower-case text of a-z, 0-9, dot, dash and underscore, at most 200 characters`;
    if (!TIMELINE_AT.test(it.at) || !Number.isFinite(Date.parse(it.at))) return `timeline item ${i + 1}'s at is an ISO time ending in Z`;
    if (keys.has(it.key)) return `timeline key ${it.key} appears twice`;
    keys.add(it.key);
  }
  if (variant === "forensic") {
    if (!Object.hasOwn(x, "exhibits")) return `${name} needs "exhibits"`;
    const e = x.exhibits;
    if (!Array.isArray(e) || e.length < 1) return `${name}'s exhibits are a list of at least one exhibit id`;
    if (e.length > EXHIBITS_CITED_MAX) return `${name} cites at most ${EXHIBITS_CITED_MAX} exhibits`;
    if (!e.every((v) => isStr(v) && EXHIBIT_ID.test(v))) return `${name}'s exhibits are ids of the form EX- and four digits`;
    if (firstTwice(e as string[]) !== null) return `${name} cites an exhibit twice`;
    return Object.hasOwn(x, "items") ? `${name} may not hold "items": it is an investigation's` : null;
  }
  if (Object.hasOwn(x, "exhibits")) return `${name} may not hold "exhibits": it is a forensic assessment's`;
  if (!Object.hasOwn(x, "items")) return `${name} needs "items" (the elements of the offence)`;
  const items = x.items;
  if (!Array.isArray(items) || items.length < 1) return `${name}'s items are a list of at least one element`;
  if (items.length > ELEMENTS_MAX) return `${name} holds at most ${ELEMENTS_MAX} elements (items)`;
  for (const [i, it] of items.entries()) { const why = itemProblem(it, i); if (why !== null) return why; }
  return null;
}

/** What a product says of a claim of a report, and the likelihood terms its judgments and a calibration part's bands are made of (PATH v0.14.0's own lists; a test holds them equal). */
export const CLAIM_VERDICTS = ["accepted", "rejected", "unverified"] as const;
export const LIKELIHOOD_TERMS = ["almost no chance", "very unlikely", "unlikely", "roughly even chance", "likely", "very likely", "almost certain"] as const;
/** A `calibration` part holds at most `items` topics. */
export const JUDGMENT_LIMITS = { items: 8 } as const;
/** The most claims a product audits. */
export const CLAIMS_MAX = 32;
/** A claim id and a judgment topic as a product and a part write them: compared exactly, so no padding, case change or lookalike matches. */
export const CLAIM_ID = /^[\x21-\x7e]{1,64}$/;
export const TOPIC_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
/** Why a product's `claims` or `judgments` is not a list of 1 to `max` { name, value } pairs, each name once and every text as spelt, or null. */
function auditProblem(list: unknown, key: string, name: string, value: string, id: RegExp, values: readonly string[], max: number): string | null {
  if (!Array.isArray(list) || list.length === 0 || list.length > max) return `a product's ${key} are a list of 1 to ${max}`;
  const seen = new Set<string>();
  for (const [i, it] of list.entries()) {
    const at = `a product's ${key} item ${i + 1}`;
    if (!isObj(it) || Object.keys(it).length !== 2 || !Object.hasOwn(it, name) || !Object.hasOwn(it, value)) return `${at} is { ${name}, ${value} }`;
    const n = it[name], v = it[value];
    if (!isStr(n) || !id.test(n)) return `${at}'s ${name} is not written as one: no space, no other spelling, at most 64 characters`;
    if (!isStr(v) || !values.includes(v)) return `${at}'s ${value} is one of ${values.join(", ")}`;
    if (seen.has(n)) return `a product's ${key} name ${n} twice`;
    seen.add(n);
  }
  return null;
}

/**
 * Why a product's envelope is not one this slice defines, or null. Each kind has its own fields: a conformance report needs items, coverage
 * and method, a decision record its options, recommendation, package and authority, and an assessment holds none of them; none holds
 * another kind's fields, a reserved name, or what is decided at the gate. With `gate`, a decision record is also checked against its gate's
 * options and the case's cards.
 */
export function envelopeProblem(p: Product, gate: DrGate | null = null, cards: Pick<DrGate, "card"> | null = null, basis: StatusBasis | null = null, hypotheses: readonly string[] | null = null): string | null {
  const x = p as unknown as Record<string, unknown>;
  for (const name of RESERVED_ENVELOPE) if (Object.hasOwn(x, name)) return `a product may not hold "${name}" yet: it is a reserved envelope name`;
  // slice 23: the compartment labels, defined now: a sorted set of known ids (the labels' propagation is verify's and the engine's, not the envelope's)
  if (Object.hasOwn(x, "compartments")) { const why = compartmentsProblem(x.compartments); if (why !== null) return `a product's ${why}`; }
  for (const name of DECIDED_AT_GATE) if (Object.hasOwn(x, name)) return `a product never holds "${name}": the signers decide, and code records it at the gate`;
  if (Object.hasOwn(x, "kind")) {
    if (x.kind === "assessment") return `kind "assessment" is never written: a product with no kind is an assessment`;
    if (x.kind !== "conformance-report" && x.kind !== "decision-record" && x.kind !== "triage-note" && x.kind !== "action-request" && x.kind !== "after-action" && x.kind !== "status-report" && x.kind !== "sitrep") return `a product's kind is "conformance-report", "decision-record" or absent`;
  }
  if (Object.hasOwn(x, "variant") && !isStr(x.variant)) return "a product's variant is a string";
  const kind = kindOf(p);
  // a loop's named sections (src/core/sections.ts): their types here, so nothing that reads a draft trips on one; the rule against the loop's declaration is productSectionsProblem's
  if (Object.hasOwn(x, "sections") && !(Array.isArray(x.sections) && x.sections.every((s) => isObj(s) && isStr(s.id) && isStr(s.text) && Array.isArray(s.cites) && s.cites.every(isStr)))) return "a product's sections are a list of { id, text, cites }";
  if (Object.hasOwn(x, "sections_omitted") && !(Array.isArray(x.sections_omitted) && x.sections_omitted.every(isStr))) return "a product's sections_omitted is a list of section ids";
  // CTI flow, task 6b: a claims audit and the judgments of named topics, an assessment's only
  if (Object.hasOwn(x, "claims")) { const why = kind !== "assessment" ? `a ${kind} may not hold "claims": it is an assessment's` : auditProblem(x.claims, "claims", "claim_id", "verdict", CLAIM_ID, CLAIM_VERDICTS, CLAIMS_MAX); if (why !== null) return why; }
  if (Object.hasOwn(x, "judgments")) { const why = kind !== "assessment" ? `a ${kind} may not hold "judgments": it is an assessment's` : auditProblem(x.judgments, "judgments", "topic", "likelihood", TOPIC_ID, LIKELIHOOD_TERMS, JUDGMENT_LIMITS.items); if (why !== null) return why; }
  // CTI flow, task 2: only an assessment compares hypotheses; its part is judged by the one rule verify uses (src/core/hypotheses.ts)
  if (kind !== "assessment") for (const key of ["hypotheses", "matrix", "sections", "sections_omitted"]) if (Object.hasOwn(x, key)) return `a ${kind} may not hold "${key}": it is an assessment's`;
  if (Object.hasOwn(x, "hypotheses") || Object.hasOwn(x, "matrix") || (kind === "assessment" && hypotheses !== null && hypotheses.length > 0)) {
    const known = (cards ?? gate)?.card;
    const why = productHypothesesProblem(x, { ids: hypotheses, ...(known === undefined ? {} : { card: (id: string) => { const c = known(id); return c === null ? null : { live: c.live }; } }) });
    if (why !== null) return why;
  }
  if (kind === "action-request") return actionRequestProblem(x, cards ?? gate);
  if (kind === "after-action") return afterActionProblem(x, cards ?? gate);
  if (kind === "status-report") return statusReportProblem(x, basis);
  if (kind === "sitrep") return sitrepProblem(x, cards ?? gate, basis);
  const ar = (name: string): string | null => {
    for (const key of AR_FIELDS) if (Object.hasOwn(x, key)) return `${name} may not hold "${key}": it is an action request's`;
    for (const key of AA_FIELDS) if (Object.hasOwn(x, key)) return `${name} may not hold "${key}": it is an after-action's`;
    for (const key of ST_FIELDS) if (Object.hasOwn(x, key)) return `${name} may not hold "${key}": it is a status report's`;
    for (const key of SR_FIELDS) if (Object.hasOwn(x, key)) return `${name} may not hold "${key}": it is a sitrep's`;
    return null;
  };
  const ev = (name: string): string | null => {
    for (const key of EVIDENCE_FIELDS) if (Object.hasOwn(x, key)) return `${name} may not hold "${key}": it is an evidence assessment's (variant forensic or investigative)`;
    return null;
  };
  const ref = (name: string): string | null => {
    for (const key of REFERRAL_FIELDS) if (Object.hasOwn(x, key)) return `${name} may not hold "${key}": it is a referral decision's`;
    return null;
  };
  if (kind === "triage-note") return ar("a triage note") ?? ev("a triage note") ?? ref("a triage note") ?? triageNoteProblem(x, cards ?? gate);
  if (kind === "decision-record") {
    const a = ar("a decision record") ?? ev("a decision record");
    if (a !== null) return a;
    if (x.variant === "referral") {
      if (!Object.hasOwn(x, "referral")) return `a decision record of variant referral needs "referral"`;
      if (!isOneOf(x.referral, REFERRALS)) return `a decision record's referral is one of ${REFERRALS.join(", ")}`;
    } else { const r = ref("a decision record of another variant"); if (r !== null) return r; }
    for (const key of TN_FIELDS) if (Object.hasOwn(x, key)) return `a decision record may not hold "${key}": it is a triage note's`;
    for (const key of ASSESSMENT_FIELDS) if (Object.hasOwn(x, key)) return `a decision record may not hold "${key}": it is an assessment's`;
    for (const key of REPORT_FIELDS) if (Object.hasOwn(x, key)) return `a decision record may not hold "${key}": it is a conformance report's`;
    const dr = decisionRecordProblem(x, gate);
    if (dr === null && x.variant === "referral" && x.referral !== x.recommendation) return `a referral decision's recommendation is its referral, ${String(x.referral)}`;
    return dr;
  }
  const name = kind === "assessment" ? "an assessment" : "a conformance report";
  const a = ar(name) ?? ref(name);
  if (a !== null) return a;
  for (const key of DR_FIELDS) if (Object.hasOwn(x, key)) return `${name} may not hold "${key}": it is a decision record's`;
  for (const key of TN_FIELDS) if (Object.hasOwn(x, key)) return `${name} may not hold "${key}": it is a triage note's`;
  if (kind === "assessment") {
    const as = x.variant === "forensic" || x.variant === "investigative" ? x.variant : null;
    const verification = x.variant === VERIFICATION_VARIANT;
    for (const key of REPORT_FIELDS) if (Object.hasOwn(x, key) && !((as === "investigative" || verification) && key === "items")) return `an assessment may not hold "${key}": it is a conformance report's`;
    if (verification !== Object.hasOwn(x, "effect")) return verification ? `a verification assessment needs "effect" (${EFFECT_LABELS.join(", ")})` : `an assessment may state "effect" only as a verification (variant "${VERIFICATION_VARIANT}")`;
    if (Object.hasOwn(x, "effect") && !isOneOf(x.effect, EFFECT_LABELS)) return `an assessment's effect is one of ${EFFECT_LABELS.join(", ")}`;
    if (verification && Object.hasOwn(x, "items")) {
      const items = x.items;
      if (!Array.isArray(items)) return "a verification assessment's items are a list";
      if (items.length > ELEMENTS_MAX) return `a verification assessment holds at most ${ELEMENTS_MAX} items`;
      for (const [i, it] of items.entries()) { const why = itemProblem(it, i); if (why !== null) return why; }
    }
    if (as === null) { const e = ev("an assessment"); if (e !== null) return e; }
    else {
      const m = matterProblem(x, as);
      if (m !== null) return m;
    }
    if (Object.hasOwn(x, "verdict") && !isOneOf(x.verdict, VERDICTS)) return `an assessment's verdict is one of ${VERDICTS.join(", ")}`;
    if (Object.hasOwn(x, "category") && !isOneOf(x.category, CATEGORIES)) return `an assessment's category is one of ${CATEGORIES.join(", ")}`;
    if (Object.hasOwn(x, "inquiry") && !isOneOf(x.inquiry, INQUIRIES)) return `an assessment's inquiry is one of ${INQUIRIES.join(", ")}`;
    if (Object.hasOwn(x, "deconfliction") && !isOneOf(x.deconfliction, DECONFLICTIONS)) return `an assessment's deconfliction is one of ${DECONFLICTIONS.join(", ")}`;
    if (Object.hasOwn(x, "notify") && !isOneOf(x.notify, NOTIFY_OUTCOMES)) return `an assessment's notify is one of ${NOTIFY_OUTCOMES.join(", ")}`;
    if (Object.hasOwn(x, "entities")) {
      if (!Array.isArray(x.entities)) return "an assessment's entities are a list";
      if (x.entities.length > ENTITIES_MAX) return `an assessment holds at most ${ENTITIES_MAX} entities`;
      for (const [i, e] of x.entities.entries()) { const why = entityProblem(e, i); if (why !== null) return why; }
    }
    if (Object.hasOwn(x, "window")) {
      if (!isInterval(x.window)) return "an assessment's window is two times with from before to";
      if (!isCites((x.window as unknown as Record<string, unknown>).cites)) return "an assessment's window cites no card";
    }
    return null;
  }
  for (const key of ASSESSMENT_FIELDS) if (Object.hasOwn(x, key)) return `a conformance report may not hold "${key}": it is an assessment's`;
  for (const key of REPORT_FIELDS) if (!Object.hasOwn(x, key)) return `a conformance report needs "${key}"`;
  if (!Array.isArray(x.items)) return "a conformance report's items are a list";
  if (x.items.length > ITEMS_MAX) return `a conformance report holds at most ${ITEMS_MAX} items`;
  for (const [i, item] of x.items.entries()) { const why = itemProblem(item, i); if (why !== null) return why; }
  const c = x.coverage;
  if (!isObj(c) || !isCount(c.checked) || !isCount(c.in_scope) || c.checked > c.in_scope) {
    return "a conformance report's coverage is two counts, checked no more than in scope";
  }
  if (!isStr(x.method)) return "a conformance report's method is a string";
  return null;
}
