// Compare (slice 16): a script stage that turns the accepted profile steps' stored results and the profiled sources' declared quality notes
// into conformance items, in code. What it reads is recorded first, in one canonical-JSON inputs blob the compare card names (the rules, the
// declared notes, the window, and each result's card, step, pivot and blob); the full rows come from the stored result blobs (pivot's
// rowsOfBlob through storedRows, never a card's preview). verify and a replay run compareRows over the same recorded blobs and get the same card. It passes no
// gate and asks no model.
import type { Json } from "../../core/canonical";
import { canonical } from "../../core/canonical";
import { compareRows } from "../../core/compare";
import type { CompareInputs, CompareResult, QualityNoteLike, RowsOf } from "../../core/compare";
import type { CrItem } from "../../core/envelope";
import type { CaseSession } from "../../core/session";
import type { Actor, Card, Marking } from "../../core/types";
import { strictest } from "../../core/types";
import { storedRows } from "../../modules/reuse";
import type { Registry } from "../../modules/registry";
import type { StageEnd, StageEnv } from "../engine";
import { titleOf } from "./agent";

const ENGINE: Actor = { kind: "system", id: "engine" };
/** A step whose result compare may read: it finished with rows, or empty. */
const READ = new Set(["answered", "empty", "partial"]);

/** The compare card's columns, one row per item. */
export const COMPARE_COLUMNS = ["entity", "cause", "check", "expected", "observed", "verdict", "basis", "from", "to", "amount", "unit", "cites"] as const;
/** The cites of an item as one cell: card ids joined by ", " (a card id holds no comma). */
export const CITES_JOIN = ", ";

/** One item as a row of the compare card, in COMPARE_COLUMNS order. */
export function itemRow(i: CrItem): Json[] {
  return [i.entity, i.cause, i.check, i.expected, i.observed, i.verdict, i.basis, i.interval?.from ?? null, i.interval?.to ?? null,
    i.amount?.value ?? null, i.amount?.unit ?? null, i.cites.join(CITES_JOIN)];
}

/**
 * Reads a stored result blob back to its full columns and rows, by the connector's own reader, for the query whose result it is. Null when no
 * finished query of the case has that blob, its source is not loaded, or the rows do not hash to what the query recorded.
 */
export function compareRowsOf(session: CaseSession, registry: Pick<Registry, "source">): RowsOf {
  return (blob) => storedRows(session, registry, blob);
}

/** The notes of a source with a kind, as compare reads them: only the fields the note states. */
function declaredOf(registry: Pick<Registry, "source">, source: string): { source: string; note: QualityNoteLike }[] {
  const s = registry.source(source);
  if (s === null) return [];
  return (s.quality_notes as QualityNoteLike[]).filter((n) => typeof n.kind === "string").map((n) => ({
    source,
    note: {
      id: n.id, text: n.text, from: n.from, to: n.to, kind: n.kind,
      ...(n.amount === undefined ? {} : { amount: n.amount }), ...(n.unit === undefined ? {} : { unit: n.unit }),
    },
  }));
}

export async function compareRunner(env: StageEnv): Promise<StageEnd> {
  const { session, deps, stage } = env;
  const title = titleOf(env);
  const spec = stage.compare;
  if (spec === undefined) return { kind: "stalled", reason: `${title}: the stage does not say what it compares` };
  const state = session.state;
  const plan = state.plan;
  if (plan.current === null || plan.status !== "accepted") return { kind: "stalled", reason: `${title}: there is no accepted plan` };
  const current = plan.current;
  const { from, to } = current.window;
  if (from === null || to === null) return { kind: "stalled", reason: `${title}: the plan's window is open; compare needs both ends` };

  // each accepted step of a pivot a rule names that finished, with the finished lookup that ran it and its card, in plan order
  const named = new Set(spec.rules.flatMap((r) => (r.rule === "coverage" ? [r.pivot, r.expected_pivot] : [r.pivot])));
  const results: CompareResult[] = [];
  const read: Card[] = [];
  for (const step of current.steps) {
    if (!named.has(step.pivot) || !plan.accepted_steps.includes(step.id)) continue;
    const st = Object.hasOwn(plan.steps, step.id) ? plan.steps[step.id]! : null;
    if (st === null || !READ.has(st.status)) continue;
    const q = Object.values(state.queries)
      .filter((x) => x.step === step.id && x.pivot === step.pivot && x.purpose === "result" && x.status === "done" && x.result !== null && x.card !== null && st.cards.includes(x.card))
      .sort((a, b) => b.issued_seq - a.issued_seq)[0];
    if (q === undefined) continue;
    const card = Object.hasOwn(state.cards, q.card!) ? state.cards[q.card!]! : null;
    if (card === null) continue;
    results.push({ card: card.id, step: step.id, pivot: step.pivot, blob: q.result!.blob });
    read.push(card);
  }
  // the profiled sources: those the plan's steps profile, in id order
  const sources = [...new Set(current.steps.map((s) => s.source))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const declared = spec.declared ? sources.flatMap((s) => declaredOf(deps.registry, s)) : [];
  const inputs: CompareInputs = { format: 1, rules: spec.rules, declared, window: { from, to }, results };
  // recorded before it is used: a replay and verify read this blob, never the manifest or the registry again
  const ref = session.blobs.put(canonical(inputs as unknown as Json));
  const recorded = JSON.parse(session.blobs.text(ref.blob)) as CompareInputs;
  let made: ReturnType<typeof compareRows>;
  try {
    made = compareRows(recorded, compareRowsOf(session, deps.registry));
  } catch (err) {
    return { kind: "stalled", reason: `${title}: ${(err instanceof Error ? err.message : String(err)).split("\n")[0]}` };
  }
  // a floor: the strictest of the cards it read and of the sources whose declared notes it quotes
  const declaredMarkings = [...new Set(declared.map((d) => d.source))].map((s) => deps.registry.source(s)?.marking ?? null);
  const marking: Marking = strictest(...read.map((c) => c.marking), ...declaredMarkings.filter((m) => m !== null));
  const count = (v: CrItem["verdict"]): number => made.items.filter((i) => i.verdict === v).length;
  const written = session.commit((s, ids) => {
    if (s.run.id !== state.run.id || s.run.status === "finished") return [];
    const card: Card = {
      id: ids.next("card"),
      title: `Conformance: ${count("deviate")} deviate, ${count("unknown")} unknown, ${count("conform")} conform`,
      body: `Compared in code over ${from} to ${to}: ${made.coverage.checked} of ${made.coverage.in_scope} sources measured, from ${results.length} profile results${declared.length === 0 ? "" : ` and ${declared.length} declared notes`}.`,
      kind: "result", made_by: "system", query: null, columns: [...COMPARE_COLUMNS], column_types: COMPARE_COLUMNS.map(() => null),
      rows: made.items.map(itemRow), row_count: made.items.length, coverage: null, empty: null, marking, source: null, step: null, subgoal: null,
      why: `compare over the accepted steps of ${current.id}`, event_time: null, quality_notes: [],
      derived: { by: "compare", inputs: ref, from: [...new Set(read.map((c) => c.id))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)) },
    };
    return [{ type: "card.created", actor: ENGINE, run: s.run.id, stage: stage.id, payload: { card } }];
  });
  if (written.length === 0) return { kind: "stopped" };
  return { kind: "finished", outcome: "pass", draft_hash: null, output: { items: made.items, coverage: made.coverage } as unknown as Json, reason: null };
}
