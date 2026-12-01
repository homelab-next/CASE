// The status path of Assemble (slice 20): a status report's numbers computed in code from the case's kept result cards of each metric's pivot, the
// baseline (the previous case's last published product, bound into this case by the trigger) and the case window. Everything it reads is the ledger's
// (the cards, the stored result blobs, the baseline blob), so a replay computes the same numbers and `verify` recomputes them (src/core/verify.ts).
import type { Json } from "../../core/canonical";
import { canonical } from "../../core/canonical";
import type { CaseSession } from "../../core/session";
import { queryRowLimit } from "../../core/compare";
import { baselineValues, computeMetrics, STATUS_CARD_TITLE, STATUS_COLUMNS, statusRow } from "../../core/status";
import type { ComputedMetric, MetricSpec, ResultRows, StatusInputs } from "../../core/status";
import type { Actor, Card, EntryInput, Marking } from "../../core/types";
import { unionCompartments, withCompartments } from "../../core/compartments";
import { strictest } from "../../core/types";
import type { StatusDraftBasis } from "../../agents/draft";
import { storedRows } from "../../modules/reuse";
import type { StageEnv } from "../engine";
import { boundManifest } from "./compare";
import { titleOf } from "./agent";

const ENGINE: Actor = { kind: "system", id: "engine" };
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The baseline this case was fired with: its blob and the earlier product it holds; null when the case was not fired with one. */
export function baselineOf(session: Pick<CaseSession, "state" | "blobs">): { blob: string; product: unknown } | null {
  const ref = session.state.trigger?.fired?.baseline ?? null;
  if (ref === null) return null;
  try {
    return { blob: ref.blob, product: JSON.parse(session.blobs.text(ref.blob)) };
  } catch {
    return null;
  }
}

/** What a status draft is made from: the draft basis, and what the status card records of it. */
export interface StatusMade { basis: StatusDraftBasis; specs: MetricSpec[]; results: StatusInputs["results"]; baseline: string | null; read: Card[] }

/** The metrics of the stage, computed from the kept cards now; a sentence when they cannot be (no kept card of a pivot, a column missing, an open window). */
export function statusOf(env: StageEnv): StatusMade | string {
  const { session, deps, stage } = env;
  const title = titleOf(env);
  const specs = stage.metrics;
  const m = session.state.meta;
  if (specs === undefined || stage.variant === undefined || m === null) return `${title}: the stage does not say what its metrics are`;
  if (m.window.from === null || m.window.to === null) return `${title}: the case window is open; a status report needs both ends`;
  const state = session.state;
  const pivots = new Set(specs.map((s) => s.from.pivot));
  const results: StatusInputs["results"] = [];
  const read: Card[] = [];
  const rows = new Map<string, ResultRows[]>();
  const cards = Object.values(state.cards).filter((c) => c.place !== "discarded" && c.query !== null).sort((a, b) => a.created_seq - b.created_seq);
  for (const c of cards) {
    const q = Object.hasOwn(state.queries, c.query!) ? state.queries[c.query!]! : null;
    if (q === null || q.status !== "done" || q.purpose !== "result" || q.result === null || q.pivot === null || !pivots.has(q.pivot)) continue;
    // a result cut short (partial coverage) would give a count that is too small: never a number from one
    if (q.coverage !== null && q.coverage.kind === "partial") return `${title}: the result of card ${c.id} is partial (${q.coverage.reason}), so a count over it would be short`;
    const back = storedRows(session, deps.registry, q.result.blob);
    if (back === null) return `${title}: the result of card ${c.id} cannot be read back from its stored blob`;
    // rows at the row limit (the smaller of the query's own and its source's) are a cut some connectors make silently: a count over them would be short
    const limits = [queryRowLimit(q.text), deps.registry.source(q.source)?.limits.max_rows ?? null].filter((n): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0);
    if (limits.length > 0 && back.rows.length >= Math.min(...limits)) return `${title}: the result of card ${c.id} holds ${back.rows.length} rows, its row limit, so a count over it would be short`;
    results.push({ card: c.id, pivot: q.pivot, blob: q.result.blob });
    read.push(c);
    rows.set(q.pivot, [...(rows.get(q.pivot) ?? []), back]);
  }
  const base = baselineOf(session);
  const metrics = computeMetrics(specs, rows, base === null ? null : baselineValues(base.product));
  if (typeof metrics === "string") return `${title}: ${metrics}`;
  return {
    basis: { variant: stage.variant, period: { from: m.window.from, to: m.window.to }, metrics, cards: read.map((c) => c.id) },
    specs: specs.map((s) => ({ id: s.id, definition: s.definition, from: { ...s.from }, ...(s.members === undefined ? {} : { members: s.members }) })),
    results, baseline: base === null ? null : base.blob, read,
  };
}

/**
 * The status card and the blob of its inputs, for a draft whose hash is known: written in the draft's own commit, so a draft is never without the record
 * of what its numbers were computed from. `id` is the card's id from the commit's allocator.
 */
export function statusCardEntry(env: StageEnv, made: StatusMade, draftHash: string, runId: string | null, id: string): EntryInput {
  const { session, stage } = env;
  const inputs: StatusInputs = { format: 1, draft: draftHash, variant: made.basis.variant, period: made.basis.period, metrics: made.specs, results: made.results, baseline: made.baseline };
  const ref = session.blobs.put(canonical(inputs as unknown as Json));
  const bytes = boundManifest(env);
  const manifest = bytes === null ? null : session.blobs.put(bytes);
  const marking: Marking = strictest(...made.read.map((c) => c.marking));
  const metrics: ComputedMetric[] = made.basis.metrics;
  const card: Card = {
    id, title: STATUS_CARD_TITLE,
    body: `${metrics.length} metrics computed in code over ${made.basis.period.from} to ${made.basis.period.to}, from ${made.results.length} result cards${made.baseline === null ? "" : " and the baseline"}.`,
    kind: "result", made_by: "system", query: null, columns: [...STATUS_COLUMNS], column_types: STATUS_COLUMNS.map(() => null),
    rows: metrics.map(statusRow), row_count: metrics.length, coverage: null, empty: null, marking, ...withCompartments(unionCompartments(...made.read.map((c) => c.compartments))), source: null, step: null, subgoal: null,
    why: `status computed in code for draft ${draftHash}`, event_time: null, quality_notes: [],
    derived: { by: "status", inputs: ref, from: [...new Set(made.results.map((r) => r.card))].sort(byText), ...(manifest === null ? {} : { manifest }) },
  };
  return { type: "card.created", actor: ENGINE, run: runId, stage: stage.id, payload: { card } };
}
