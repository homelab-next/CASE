// The match stage (slice 23, #12): a script stage that matches the activity a parent handed this case (its starting hosts, accounts and source addresses, and the case's window) against the exercise registry the run's
// lock named, in code, and writes ONE card: a verdict, a count of extras and the registry's version, nothing else (src/core/match.ts). The registry's rows are read from the component the run bound and are never
// recorded in the case: the inputs blob holds the descriptor, the registry's id and hash, and the output. verify checks the shape, the descriptor against the case's own start, and the registry's hash against the lock's;
// with the registry's bytes (the setup's content store) it runs the same code again. The stage asks no model and passes no gate. The registry is DATA this reads, never truth.
import type { Json } from "../../core/canonical";
import { canonical } from "../../core/canonical";
import { withCompartments } from "../../core/compartments";
import { MATCH_LIMITS, descriptorProblem, matchOfInputs, matchOutputProblem, registryProblem } from "../../core/match";
import type { Descriptor, MatchInputs, RegistryExercise } from "../../core/match";
import type { Actor, Card } from "../../core/types";
import type { StageEnd, StageEnv } from "../engine";
import { titleOf } from "./agent";

const ENGINE: Actor = { kind: "system", id: "engine" };
export const MATCH_CARD_TITLE = "Exercise match computed in code";
export const MATCH_COLUMNS = ["verdict", "extras", "registry_version"] as const;
/** The observable types of an activity descriptor: the case's starting values of these types are its hosts, accounts and source addresses. */
export const DESCRIPTOR_TYPES = { host: "hosts", account: "accounts", address: "addresses" } as const;

export async function matchRunner(env: StageEnv): Promise<StageEnd> {
  const { session, deps, stage } = env;
  const title = titleOf(env);
  const spec = stage.match;
  if (spec === undefined) return { kind: "stalled", reason: `${title}: the stage does not say which registry it matches against` };
  const state = session.state;
  const m = state.meta;
  if (m === null || m.window.from === null || m.window.to === null) return { kind: "stalled", reason: `${title}: the case window is open; a match needs both ends` };
  const file = deps.components?.get(stage.id, "exercise-registry", spec.registry) ?? null;
  if (file === null) return { kind: "stalled", reason: `${title}: the registry "${spec.registry}" is not among the components this run bound` };
  const bad = registryProblem(file.body);
  if (bad !== null) return { kind: "stalled", reason: `${title}: ${bad}` };
  const descriptor: Descriptor = { hosts: [], accounts: [], addresses: [], window: { from: m.window.from, to: m.window.to } };
  for (const o of m.starting) {
    const list = Object.hasOwn(DESCRIPTOR_TYPES, o.type) ? DESCRIPTOR_TYPES[o.type as keyof typeof DESCRIPTOR_TYPES] : null;
    if (list !== null && !descriptor[list].includes(o.value)) descriptor[list].push(o.value);
  }
  for (const k of ["hosts", "accounts", "addresses"] as const) descriptor[k].sort();
  const why = descriptorProblem(descriptor);
  if (why !== null) return { kind: "stalled", reason: `${title}: ${why} (at most ${MATCH_LIMITS.values} values)` };
  const inputs: MatchInputs = { format: 1, descriptor, registry: { id: file.id, hash: file.hash }, output: null };
  const output = matchOfInputs(descriptor, (file.body.exercises as unknown as RegistryExercise[]), file.hash);
  const problem = matchOutputProblem(output, descriptor);
  if (problem !== null) return { kind: "stalled", reason: `${title}: ${problem}` };
  inputs.output = output;
  const ref = session.blobs.put(canonical(inputs as unknown as Json));
  const written = session.commit((s, ids) => {
    if (s.run.id !== state.run.id || s.run.status === "finished") return [];
    const card: Card = {
      id: ids.next("card"), title: MATCH_CARD_TITLE,
      body: `${output.verdict}: ${output.extras} of ${descriptor.hosts.length + descriptor.accounts.length + descriptor.addresses.length} values not covered; registry version ${output.registry_version.slice(0, 12)}.`,
      kind: "result", made_by: "system", query: null, columns: [...MATCH_COLUMNS], column_types: MATCH_COLUMNS.map(() => null),
      rows: [[output.verdict, output.extras, output.registry_version]], row_count: 1, coverage: null, empty: null, marking: "TLP:AMBER", ...withCompartments(["exercise"]),
      source: null, step: null, subgoal: null, why: `the activity this case was handed, matched in code against the registry ${file.id}`, event_time: null, quality_notes: [],
      derived: { by: "match", inputs: ref, from: [] },
    };
    return [{ type: "card.created", actor: ENGINE, run: s.run.id, stage: stage.id, payload: { card } }];
  });
  if (written.length === 0) return { kind: "stopped" };
  return { kind: "finished", outcome: "pass", draft_hash: null, output: output as unknown as Json, reason: null };
}
