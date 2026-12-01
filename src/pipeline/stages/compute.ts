// The compute stage (slice 23, #35): a script stage that counts, in code, the records and the categories of personal data an account's actions touched, from the stored result of the stores-touched lookup the plan's accepted
// steps ran (src/core/breach.ts). What it reads is recorded first, in one canonical-JSON inputs blob the card names (the pivot, each result's card, step and blob, and the output); verify and a replay run the same code over the
// same stored rows and get the same card. A result cut short (a partial coverage, a row limit reached) is refused, never counted short. No model states a number, and the stage passes no gate.
import type { Json } from "../../core/canonical";
import { canonical } from "../../core/canonical";
import { breachCountsOf, breachOutputProblem } from "../../core/breach";
import type { BreachInputs } from "../../core/breach";
import { unionCompartments, withCompartments } from "../../core/compartments";
import type { Actor, Card, Marking } from "../../core/types";
import { strictest } from "../../core/types";
import { storedRows } from "../../modules/reuse";
import type { StageEnd, StageEnv } from "../engine";
import { titleOf } from "./agent";
import { acceptedResults } from "./compare";

const ENGINE: Actor = { kind: "system", id: "engine" };
export const COMPUTE_CARD_TITLE = "Breach counts computed in code";
export const COMPUTE_COLUMNS = ["records", "stores", "categories"] as const;

export async function computeRunner(env: StageEnv): Promise<StageEnd> {
  const { session, deps, stage } = env;
  const title = titleOf(env);
  const spec = stage.compute;
  if (spec === undefined) return { kind: "stalled", reason: `${title}: the stage does not say which pivot it counts` };
  const state = session.state;
  const found = acceptedResults(session, deps, new Set([spec.pivot]));
  if (found === null) return { kind: "stalled", reason: `${title}: there is no accepted plan` };
  if (found.results.length === 0) return { kind: "stalled", reason: `${title}: no accepted step of the pivot ${spec.pivot} finished with a result to count` };
  const sets: { columns: string[]; rows: Json[][] }[] = [];
  for (const r of found.results) {
    if (r.partial !== undefined) return { kind: "stalled", reason: `${title}: the result of card ${r.card} is partial (${r.partial}), so a count over it would be short` };
    const back = storedRows(session, deps.registry, r.blob);
    if (back === null) return { kind: "stalled", reason: `${title}: the result of card ${r.card} cannot be read back from its stored blob` };
    if (r.limit !== undefined && back.rows.length >= r.limit) return { kind: "stalled", reason: `${title}: the result of card ${r.card} holds ${back.rows.length} rows, its row limit, so a count over it would be short` };
    sets.push(back);
  }
  const counted = breachCountsOf(sets);
  if (typeof counted === "string") return { kind: "stalled", reason: `${title}: ${counted}` };
  const bad = breachOutputProblem(counted);
  if (bad !== null) return { kind: "stalled", reason: `${title}: ${bad}` };
  const inputs: BreachInputs = { format: 1, pivot: spec.pivot, results: found.results.map((r) => ({ ...r })), output: counted };
  const ref = session.blobs.put(canonical(inputs as unknown as Json));
  const marking: Marking = strictest(...found.read.map((c) => c.marking));
  const written = session.commit((s, ids) => {
    if (s.run.id !== state.run.id || s.run.status === "finished") return [];
    const card: Card = {
      id: ids.next("card"), title: COMPUTE_CARD_TITLE,
      body: `${counted.records} records of people in ${counted.stores} personal ${counted.stores === 1 ? "store" : "stores"}, ${counted.categories.length} ${counted.categories.length === 1 ? "category" : "categories"}: ${counted.categories.join(", ") || "none"}. Counted in code over ${found.results.length} stored ${found.results.length === 1 ? "result" : "results"} of ${spec.pivot}.`,
      kind: "result", made_by: "system", query: null, columns: [...COMPUTE_COLUMNS], column_types: COMPUTE_COLUMNS.map(() => null),
      rows: [[counted.records, counted.stores, counted.categories.join(",")]], row_count: 1, coverage: null, empty: null, marking, ...withCompartments(unionCompartments(...found.read.map((c) => c.compartments))),
      source: null, step: null, subgoal: null, why: `the records and categories of personal data counted from the accepted steps of ${spec.pivot}`, event_time: null, quality_notes: [],
      derived: { by: "compute", inputs: ref, from: [...new Set(found.read.map((c) => c.id))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)) },
    };
    return [{ type: "card.created", actor: ENGINE, run: s.run.id, stage: stage.id, payload: { card } }];
  });
  if (written.length === 0) return { kind: "stopped" };
  return { kind: "finished", outcome: "pass", draft_hash: null, output: counted as unknown as Json, reason: null };
}
