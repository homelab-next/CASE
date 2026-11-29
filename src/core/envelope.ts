// The product envelope (slice 16): a product's kind, its variant, and the fields each kind defines. Browser-safe: no runtime imports.
//
// A product with no `kind` is an assessment, today's product, and `kind: "assessment"` is never written, so every product of today keeps
// its hash. An assessment may state `verdict`, `entities` and `window` (with `propose_facts`). A conformance report must carry `items`,
// `coverage` and `method`. The other envelope names are reserved: a product holding one is refused until the slice that defines it.
import type { Product } from "./types";
import { isObj, isOneOf, isStr } from "./state/guards";
import { isCount } from "./state/shapes";

export const PRODUCT_KINDS = ["assessment", "conformance-report", "decision-record"] as const;
export type ProductKind = (typeof PRODUCT_KINDS)[number];
/** The investigation's answer, not a triage disposition. */
export const VERDICTS = ["hostile", "benign", "undetermined"] as const;
export type Verdict = (typeof VERDICTS)[number];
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
export const RESERVED_ENVELOPE = ["version", "supersedes", "compartments", "tenant", `from`, "to", "audience", "case_refs", "derived_from", "requirement_refs", "asks", "deadline_clock", "criterion", "signed_by"] as const;
/** A decision record's variants (slice 17): an authorization (#30), a risk decision (#31), a design review (#43). */
export const DR_VARIANTS = ["authorization", "risk", "design"] as const;
export type DrVariant = (typeof DR_VARIANTS)[number];
export const DR_IMPACTS = ["low", "moderate", "high"] as const;
export const DR_RISKS_MAX = 32;
export const DR_PACKAGE_MAX = 32;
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
}
export interface CrCoverage { checked: number; in_scope: number }
/** One option of a decision gate, as the analyst analysed it: its id and title are the gate's, in the gate's order. */
export interface DrOption { id: string; title: string; analysis: string; cites: string[] }
export interface DrRisk { id: string; statement: string; likelihood: string; impact: (typeof DR_IMPACTS)[number]; cites: string[] }
/** One statement card a decision record rests on, with the sha256 of its canonical body (filled by code, not the analyst). */
export interface PackageItem { card: string; sha256: string }

const ASSESSMENT_FIELDS = ["verdict", "entities", "window"] as const;
const REPORT_FIELDS = ["items", "coverage", "method"] as const;

const isCites = (x: unknown): x is string[] => Array.isArray(x) && x.length > 0 && x.every(isStr);

/** Whether `from` and `to` are times with from before to. */
function isInterval(x: unknown): x is Interval {
  if (!isObj(x) || !isStr(x.from) || !isStr(x.to)) return false;
  const from = Date.parse(x.from), to = Date.parse(x.to);
  return Number.isFinite(from) && Number.isFinite(to) && from < to;
}

/** A product's kind: absent is an assessment. */
export function kindOf(p: Product): ProductKind {
  return p.kind === "conformance-report" ? "conformance-report" : p.kind === "decision-record" ? "decision-record" : "assessment";
}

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
  return null;
}

/**
 * Why a product's envelope is not one this slice defines, or null. Each kind has its own fields: a conformance report needs items, coverage
 * and method, and an assessment holds none of them; neither holds the other's facts or a reserved name.
 */
export function envelopeProblem(p: Product): string | null {
  const x = p as unknown as Record<string, unknown>;
  for (const name of RESERVED_ENVELOPE) if (Object.hasOwn(x, name)) return `a product may not hold "${name}" yet: it is a reserved envelope name`;
  if (Object.hasOwn(x, "kind")) {
    // a decision record (slice 17) is typed and folded, but refused here until its checks are written (Task 3): no draft may hold one yet
    if (x.kind === "assessment") return `kind "assessment" is never written: a product with no kind is an assessment`;
    if (x.kind !== "conformance-report") return `a product's kind is "conformance-report" or absent`;
  }
  if (Object.hasOwn(x, "variant") && !isStr(x.variant)) return "a product's variant is a string";
  if (kindOf(p) === "assessment") {
    for (const key of REPORT_FIELDS) if (Object.hasOwn(x, key)) return `an assessment may not hold "${key}": it is a conformance report's`;
    if (Object.hasOwn(x, "verdict") && !isOneOf(x.verdict, VERDICTS)) return `an assessment's verdict is one of ${VERDICTS.join(", ")}`;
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
