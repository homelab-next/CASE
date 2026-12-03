// Hypotheses and needs (CTI flow, task 2). ONE shared module: buildPlan, the planner's answer schema and re-ask sentences, the product's envelope check, the assemble stage and verify all judge a plan's
// hypotheses (and a product's comparison of them) by these functions, so a rule that holds live holds in the ledger. Every typed value is compared EXACTLY (`===` against the canonical
// spelling: no case folding, no trimming, no coercion); each refusal is a sentence. Pure: no clock, no model, no random draw.
import { isPlainObject } from "./canonical";
import type { Schema } from "./schema";

/** The only ids a hypothesis has, in this spelling: H and one digit, one to six. A plan states at most as many hypotheses as there are ids. */
export const HYP_IDS = ["H1", "H2", "H3", "H4", "H5", "H6"] as const;
export const HYP_MAX = 6;
/** The most characters of a statement, an assumption, a would_confirm and a would_refute. */
export const HYP_TEXT_MAX = 200;
export const HYP_ASSUMPTIONS_MAX = 6;
/** The ACH matrix: at most this many rows (hypotheses) and cells per row (cards). */
export const MATRIX_ROWS_MAX = 6;
export const MATRIX_CELLS_MAX = 24;
/** The most findings and cards one hypothesis of a product names. */
export const HYP_REFS_MAX = 24;
export const VERDICTS = ["supported", "refuted", "open"] as const;
export const CELLS = ["consistent", "inconsistent", "neutral"] as const;
export const NEEDS_KEYS = ["skills", "personas"] as const;
const HYPOTHESIS_KEYS = ["id", "statement", "assumptions", "would_confirm", "would_refute"] as const;
const COMPARISON_KEYS = ["id", "verdict", "finding_ids", "cites"] as const;

export interface Hypothesis { id: string; statement: string; assumptions: string[]; would_confirm: string; would_refute: string }
export interface Needs { skills?: string[]; personas?: string[] }
/** The persona and skill ids a loop's flow allows a planner's `needs` to name; undefined or empty: none. */
export interface NeedsAllow { personas?: readonly string[]; skills?: readonly string[] }
export type HypVerdict = (typeof VERDICTS)[number];
export type MatrixCell = (typeof CELLS)[number];
/** A product's comparison of one plan hypothesis with the draft's findings and cards. */
export interface HypComparison { id: string; verdict: HypVerdict; finding_ids: string[]; cites: string[] }
export type HypMatrix = Record<string, Record<string, MatrixCell>>;

const shown = (v: unknown): string => { try { return JSON.stringify(v) ?? String(v); } catch { return String(v); } };
const isIdText = (v: unknown): v is string => typeof v === "string" && (HYP_IDS as readonly string[]).includes(v);
const listed = (xs: readonly string[] | undefined): string => (xs === undefined || xs.length === 0 ? "none" : xs.join(", "));
const idSentence = (v: unknown): string => `a hypothesis id must be one of ${HYP_IDS.join(", ")} exactly as spelt, not ${shown(v)}`;

/** What is wrong with a plan's hypotheses, tests and needs, or null. `plan` is a planner's output or a plan as recorded: both name the same keys. */
export function planHypothesesProblem(plan: { hypotheses?: unknown; needs?: unknown; subgoals: readonly unknown[] }, allow: NeedsAllow | undefined): string | null {
  const given = plan as Record<string, unknown>;
  for (const g of plan.subgoals) {
    if (!isPlainObject(g)) continue;
    for (const k of ["needs", "hypotheses"]) if (Object.hasOwn(g, k)) return `sub-goal ${shown(g.title)} holds ${shown(k)}, which belongs to the plan and not to a sub-goal`;
  }
  let ids: string[] = [];
  if (Object.hasOwn(given, "hypotheses")) {
    const hs = given.hypotheses;
    if (!Array.isArray(hs)) return "a plan's hypotheses must be a list";
    if (hs.length === 0) return "a plan that states hypotheses states at least one";
    if (hs.length > HYP_MAX) return `a plan states at most ${HYP_MAX} hypotheses, not ${hs.length}`;
    for (const h of hs as unknown[]) {
      if (!isPlainObject(h)) return "a hypothesis must be a mapping";
      const id = (h as Record<string, unknown>).id;
      if (!isIdText(id)) return idSentence(id);
      if (ids.includes(id)) return `hypothesis ${shown(id)} is stated twice: each id appears once`;
      ids = [...ids, id];
      const o = h as Record<string, unknown>;
      for (const k of Object.keys(o)) if (!(HYPOTHESIS_KEYS as readonly string[]).includes(k)) return `hypothesis ${id} holds ${shown(k)}, which is no part of a hypothesis (${HYPOTHESIS_KEYS.join(", ")})`;
      for (const k of HYPOTHESIS_KEYS) if (!Object.hasOwn(o, k)) return `hypothesis ${id} lacks ${shown(k)}`;
      if (typeof o.statement !== "string") return `hypothesis ${id}'s statement must be text`;
      if (o.statement === "") return `hypothesis ${id}'s statement is empty`;
      if (o.statement.length > HYP_TEXT_MAX) return `hypothesis ${id}'s statement is ${o.statement.length} characters; the most is ${HYP_TEXT_MAX}`;
      if (!Array.isArray(o.assumptions) || !o.assumptions.every((a) => typeof a === "string")) return `hypothesis ${id}'s assumptions must be a list of text`;
      if (o.assumptions.length > HYP_ASSUMPTIONS_MAX) return `hypothesis ${id} states ${o.assumptions.length} assumptions; the most is ${HYP_ASSUMPTIONS_MAX}`;
      for (const [i, a] of (o.assumptions as string[]).entries()) if (a.length > HYP_TEXT_MAX) return `hypothesis ${id}'s assumption ${i + 1} is ${a.length} characters; the most is ${HYP_TEXT_MAX}`;
      for (const k of ["would_confirm", "would_refute"] as const) {
        const v = o[k];
        if (typeof v !== "string") return `hypothesis ${id}'s ${k} must be text`;
        if (v.length > HYP_TEXT_MAX) return `hypothesis ${id}'s ${k} is ${v.length} characters; the most is ${HYP_TEXT_MAX}`;
      }
    }
  }
  for (const g of plan.subgoals) {
    if (!isPlainObject(g) || !Object.hasOwn(g, "tests")) continue;
    const name = `sub-goal ${shown(g.title)}`;
    const tests = g.tests;
    if (!Array.isArray(tests) || !tests.every((t) => typeof t === "string")) return `${name}: tests must be a list of hypothesis ids`;
    const seen: string[] = [];
    for (const t of tests as string[]) {
      if (!ids.includes(t)) return `${name} tests ${shown(t)}, which is not a hypothesis this plan states (${listed(ids)})`;
      if (seen.includes(t)) return `${name} tests ${shown(t)} twice`;
      seen.push(t);
    }
  }
  if (Object.hasOwn(given, "needs")) {
    const needs = given.needs;
    if (!isPlainObject(needs)) return "a plan's needs must be a mapping of skills and personas";
    for (const [k, v] of Object.entries(needs as Record<string, unknown>)) {
      if (!(NEEDS_KEYS as readonly string[]).includes(k)) return `needs holds ${shown(k)}, which is no part of needs (${NEEDS_KEYS.join(", ")})`;
      if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) return `needs.${k} must be a list of ids`;
      const may = allow?.[k as "skills" | "personas"];
      const seen: string[] = [];
      for (const id of v as string[]) {
        if (may === undefined || !may.includes(id)) return `needs.${k} names ${shown(id)}, which this loop does not allow (${listed(may)})`;
        if (seen.includes(id)) return `needs.${k} lists ${shown(id)} twice`;
        seen.push(id);
      }
    }
  }
  return null;
}

/** What the product's part is held to besides its own shape: the accepted plan's ids (null: shape only), the draft's findings are the product's own, and the cards of the case. */
export interface HypCtx {
  /** The hypothesis ids of the accepted plan, in its order; null when the plan is not known (the fold's shape check). */
  ids: readonly string[] | null;
  /** The card of this case with this id: null when it is not one (absent, or another case's), `live: false` when it was discarded. */
  card?(id: string): { live: boolean } | null;
}

/** What is wrong with a product's matrix, or null. `compared` is the ids its hypotheses part compares. */
function matrixProblem(matrix: unknown, compared: readonly string[], ctx: HypCtx): string | null {
  if (!isPlainObject(matrix)) return "a product's matrix must be a mapping of hypothesis ids to cards";
  const rows = Object.entries(matrix as Record<string, unknown>);
  if (rows.length === 0) return "a product's matrix holds at least one row";
  if (rows.length > MATRIX_ROWS_MAX) return `the matrix has ${rows.length} rows; the most is ${MATRIX_ROWS_MAX}`;
  for (const [id, row] of rows) {
    if (!isIdText(id)) return idSentence(id);
    const may = ctx.ids ?? compared;
    if (!may.includes(id)) return `the matrix has a row for ${id}, which is not a hypothesis the ${ctx.ids === null ? "product compares" : "accepted plan held"} (${listed(may)})`;
    if (!isPlainObject(row)) return `the matrix row ${id} must be a mapping of card ids to cells`;
    const cells = Object.entries(row as Record<string, unknown>);
    if (cells.length > MATRIX_CELLS_MAX) return `the matrix row ${id} has ${cells.length} cells; the most is ${MATRIX_CELLS_MAX}`;
    for (const [card, cell] of cells) {
      if (typeof cell !== "string" || !(CELLS as readonly string[]).includes(cell)) return `the matrix cell ${id} x ${card} is ${shown(cell)}; it is one of ${CELLS.join(", ")}`;
      if (ctx.card !== undefined) {
        const c = ctx.card(card);
        if (c === null) return `the matrix cell ${id} x ${card} names a card that is not in this case`;
        if (!c.live) return `the matrix cell ${id} x ${card} names a card that was discarded`;
      }
    }
  }
  return null;
}

/**
 * What is wrong with a product's `hypotheses` part and `matrix`, or null; each only when the product holds it. With the accepted plan's ids, every one of them appears exactly once. A
 * finding id is one of the product's own key_findings; a cite is a live card of this case; `refuted` cites at least one card; a supported and a refuted hypothesis over the same findings
 * need an open one over those findings to state the doubt.
 */
export function productHypothesesProblem(product: Record<string, unknown>, ctx: HypCtx): string | null {
  const holds = Object.hasOwn(product, "hypotheses");
  if (Object.hasOwn(product, "matrix") && !holds) return "a product's matrix needs its hypotheses part";
  if (!holds) {
    // an accepted plan that states hypotheses wants each compared: a draft that omits the part is refused (a plan with none wants none)
    return ctx.ids !== null && ctx.ids.length > 0 ? `the accepted plan states hypotheses (${ctx.ids.join(", ")}), and this draft compares none: compare each once` : null;
  }
  const hs = product.hypotheses;
  if (!Array.isArray(hs)) return "a product's hypotheses must be a list";
  if (hs.length === 0) return "a product that compares hypotheses compares at least one";
  if (hs.length > HYP_MAX) return `a product compares at most ${HYP_MAX} hypotheses, not ${hs.length}`;
  const findings = new Set(Array.isArray(product.key_findings) ? (product.key_findings as { id?: unknown }[]).flatMap((f) => (isPlainObject(f) && typeof f.id === "string" ? [f.id] : [])) : []);
  const seen: string[] = [];
  const parts: HypComparison[] = [];
  for (const h of hs as unknown[]) {
    if (!isPlainObject(h)) return "a hypothesis comparison must be a mapping";
    const o = h as Record<string, unknown>;
    if (!isIdText(o.id)) return idSentence(o.id);
    const id = o.id;
    if (seen.includes(id)) return `hypothesis ${shown(id)} is compared twice: each appears exactly once`;
    if (ctx.ids !== null && !ctx.ids.includes(id)) return `hypothesis ${shown(id)} is not one the accepted plan held (${listed(ctx.ids)})`;
    seen.push(id);
    for (const k of Object.keys(o)) if (!(COMPARISON_KEYS as readonly string[]).includes(k)) return `the comparison of ${id} holds ${shown(k)}, which is no part of one (${COMPARISON_KEYS.join(", ")})`;
    for (const k of COMPARISON_KEYS) if (!Object.hasOwn(o, k)) return `the comparison of ${id} lacks ${shown(k)}`;
    if (typeof o.verdict !== "string" || !(VERDICTS as readonly string[]).includes(o.verdict)) return `hypothesis ${id}'s verdict is one of ${VERDICTS.join(", ")}, not ${shown(o.verdict)}`;
    for (const [k, what] of [["finding_ids", "findings"], ["cites", "cards"]] as const) {
      const v = o[k];
      if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) return `hypothesis ${id}'s ${k} must be a list of ${what === "findings" ? "finding ids" : "card ids"}`;
      if (v.length > HYP_REFS_MAX) return `hypothesis ${id} names ${v.length} ${what}; the most is ${HYP_REFS_MAX}`;
    }
    for (const fid of o.finding_ids as string[]) if (!findings.has(fid)) return `hypothesis ${id} names the finding ${fid}, which is not a finding of this draft`;
    for (const c of o.cites as string[]) {
      if (ctx.card === undefined) continue;
      const card = ctx.card(c);
      if (card === null) return `hypothesis ${id} cites ${c}, which is not a card of this case`;
      if (!card.live) return `hypothesis ${id} cites ${c}, which was discarded`;
    }
    if (o.verdict === "refuted" && (o.cites as string[]).length === 0) return `hypothesis ${id} is refuted and cites no card`;
    parts.push({ id, verdict: o.verdict as HypVerdict, finding_ids: [...(o.finding_ids as string[])], cites: [...(o.cites as string[])] });
  }
  if (ctx.ids !== null) for (const id of ctx.ids) if (!seen.includes(id)) return `the accepted plan's hypothesis ${id} is not compared: each appears exactly once`;
  const key = (p: HypComparison): string => [...new Set(p.finding_ids)].sort().join("\u0000");
  for (const a of parts) {
    if (a.verdict !== "supported" || a.finding_ids.length === 0) continue;
    for (const b of parts) {
      if (b.verdict !== "refuted" || key(a) !== key(b)) continue;
      if (!parts.some((c) => c.verdict === "open" && key(c) === key(a))) return `hypotheses ${a.id} (supported) and ${b.id} (refuted) rest on the same findings, and no open hypothesis states the doubt`;
    }
  }
  if (Object.hasOwn(product, "matrix")) return matrixProblem(product.matrix, seen, ctx);
  return null;
}

/**
 * The product schema the checks are given in a loop with a flow, with the `hypotheses` part and the `matrix` admitted: added in code (the schema file every loop shares is not changed); the rule itself is
 * productHypothesesProblem's. The product of a loop with no flow never holds them.
 */
export function comparedSchema(schema: Schema): Schema {
  const ids: Schema = { type: "array", items: { type: "string" } };
  return {
    ...schema,
    properties: {
      ...(schema.properties ?? {}),
      hypotheses: { type: "array", items: { type: "object", additionalProperties: false, required: [...COMPARISON_KEYS], properties: { id: { type: "string", enum: [...HYP_IDS] }, verdict: { type: "string", enum: [...VERDICTS] }, finding_ids: ids, cites: ids } } },
      // a mapping of hypothesis ids to cards: the check script reads no keyword for a mapping's values, so each row is named
      matrix: { type: "object", additionalProperties: false, properties: Object.fromEntries(HYP_IDS.map((id) => [id, { type: "object" } as Schema])) },
    },
  };
}

/** The ids of a plan's hypotheses, in its order; none for a plan that states none. */
export const hypothesisIds = (plan: { hypotheses?: readonly { id: string }[] | undefined }): string[] => (plan.hypotheses ?? []).map((h) => h.id);

/**
 * The senior analyst's answer schema with the `hypotheses` part and the `matrix`, for an accepted plan that holds hypotheses `ids`: added in code (the schema file every loop shares is not changed) and narrowed
 * to the plan's own ids, the verdicts and the cells. Counts the schema cannot say (24 cells a row) and what only the case knows (a finding of the draft, a live card) are envelopeProblem's, by the same rule.
 */
export function hypothesesSchema(schema: Schema, ids: readonly string[]): Schema {
  if (schema.properties === undefined || ids.length === 0) return schema;
  const rows: Record<string, Schema> = Object.fromEntries(ids.map((id) => [id, { type: "object", additionalProperties: { type: "string", enum: [...CELLS] } } as Schema]));
  return {
    ...schema,
    properties: {
      ...schema.properties,
      hypotheses: {
        type: "array", minItems: 1, maxItems: HYP_MAX, description: `compare each of the plan's hypotheses (${ids.join(", ")}) once, with a verdict and the findings and cards it rests on; a refuted one cites a card`,
        items: {
          type: "object", additionalProperties: false, required: ["id", "verdict", "finding_ids", "cites"],
          properties: {
            id: { type: "string", enum: [...ids] }, verdict: { type: "string", enum: [...VERDICTS] },
            finding_ids: { type: "array", maxItems: HYP_REFS_MAX, items: { type: "string" } }, cites: { type: "array", maxItems: HYP_REFS_MAX, items: { type: "string" } },
          },
        },
      },
      matrix: { type: "object", additionalProperties: false, properties: rows, description: `an optional matrix: for a hypothesis, each card it was weighed against as consistent, inconsistent or neutral (at most ${MATRIX_CELLS_MAX} cards a row)` },
    },
  };
}
