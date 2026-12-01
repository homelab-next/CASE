// The exercise registry context file of an insider setup (slice 23, ruling R8): derived from PATH's exercise_registry table, which stays the source, as a static declared-state file the match stage reads. It carries the
// exercise label and holds at most 12 exercises (PATH's cap). No analyst loop lists the table's source; this file is read by the match stage only (a design boundary until a server-side layer checks who may read what).
import { Database } from "bun:sqlite";
import { registryProblem } from "../core/match";
import type { RegistryExercise } from "../core/match";
import { SynthRefused } from "./setup";

const split = (t: string): string[] => (t === "" ? [] : t.split(","));

/** The text of context/exercise-registry.yaml, made from the lake's exercise_registry table, in id order. Refused when the table is not a registry. */
export function exerciseRegistryFile(lake: string): string {
  const db = new Database(lake, { readonly: true });
  let rows: Record<string, string>[];
  try {
    rows = db.query("select exercise_id, window_from, window_to, hosts, accounts, source_ranges, kind from exercise_registry order by exercise_id").all() as Record<string, string>[];
  } finally {
    db.close();
  }
  const exercises: RegistryExercise[] = rows.map((r) => ({ id: r.exercise_id!, window: { from: r.window_from!, to: r.window_to! }, hosts: split(r.hosts!), accounts: split(r.accounts!), source_ranges: split(r.source_ranges!), kind: r.kind! }));
  const bad = registryProblem({ exercises });
  if (bad !== null) throw new SynthRefused(`the exercise registry of the lake is not one: ${bad}`);
  return [
    "# Synthetic, the insider layout (slice 23): the exercise registry, a static declared-state file derived by `synth build` from PATH's exercise_registry table (which stays the source). MODELLED: the owner's stack has no exercise",
    "# register; every name is ours. It carries the exercise label and is read by the match stage of the deconfliction check only; no analyst loop lists the registry's source. Until a server-side layer checks who may read what, this is a",
    "# design boundary, not enforcement: a person with raw lake access can still read the table.",
    "kind: exercise-registry",
    "id: exercise-registry",
    "title: Exercise registry",
    "version: 1",
    "compartment: [exercise]",
    "exercises:",
    ...exercises.map((e) => `  - ${JSON.stringify(e)}`),
    "",
  ].join("\n");
}
