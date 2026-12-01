// Slice 23, task 4b (loop #12, rulings R8 and C3): an insider setup holds the exercise registry as a static declared-state context file (`exercise-registry`, kind exercise-registry, label exercise), derived by `synth build`
// from PATH's exercise_registry table, which stays the source; an org setup holds none. The registry SOURCE is left out of every loop's source list (`uses.sources` and a profile's `sources`), and the loops the insider
// overlay adds name their sources, none of them the registry's. This is a design boundary, not enforcement: a person with raw lake access can still read the table. Synthetic only; small setups under the scratch folder.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { registryProblem } from "../../src/core/match";
import type { RegistryExercise } from "../../src/core/match";
import { loadRegistry } from "../../src/modules/registry-record";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { scratchDir } from "../helpers/scratch";

const INSIDER = { ...TINY_PARAMS, layout: "stack" as const, org: true as const, insider: true as const };
const ORG = { ...TINY_PARAMS, layout: "stack" as const, org: true as const };
let tmp: string;
let ins: Built;
let org: Built;
beforeAll(() => {
  tmp = scratchDir("insider-registry-");
  ins = buildSetup(join(tmp, "i"), { params: INSIDER, model: "scripted" }, null);
  org = buildSetup(join(tmp, "o"), { params: ORG, model: "scripted" }, null);
});
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

const FILE = (d: string): string => join(d, "root", "context", "exercise-registry.yaml");

test("an insider setup holds the registry file, and an org setup holds none", () => {
  expect(existsSync(FILE(ins.dir))).toBe(true);
  expect(existsSync(FILE(org.dir))).toBe(false);
});

test("the file is a registry of the exercise kind with the exercise label, one entry for each row of PATH's table, in id order, and it loads", () => {
  const file = Bun.YAML.parse(readFileSync(FILE(ins.dir), "utf8")) as Record<string, unknown>;
  expect(file).toMatchObject({ kind: "exercise-registry", id: "exercise-registry", compartment: ["exercise"] });
  expect(registryProblem(file)).toBeNull();
  const lake = new Database(join(ins.dir, "lake.sqlite"), { readonly: true });
  let rows: Record<string, string>[];
  try { rows = lake.query("select exercise_id, window_from, window_to, hosts, accounts, source_ranges, kind from exercise_registry order by exercise_id").all() as Record<string, string>[]; } finally { lake.close(); }
  const split = (t: string): string[] => (t === "" ? [] : t.split(","));
  const want: RegistryExercise[] = rows.map((r) => ({ id: r.exercise_id!, window: { from: r.window_from!, to: r.window_to! }, hosts: split(r.hosts!), accounts: split(r.accounts!), source_ranges: split(r.source_ranges!), kind: r.kind! }));
  expect(rows.length).toBeGreaterThan(0);
  expect(file.exercises).toEqual(want);
  const registry = loadRegistry([{ path: join(ins.dir, "root"), trusted: true, credentials: [] }]);
  expect(registry.problems.map((p) => p.error)).toEqual([]);
  expect(registry.get("exercise-registry", "exercise-registry")).not.toBeNull();
});

test("no loop of the setup, and no stage, lists the registry's source (exercise-register) in its sources; every loop the insider overlay adds names its sources", () => {
  const root = join(ins.dir, "root");
  for (const f of readdirSync(join(root, "loops")).filter((n) => n.endsWith(".yaml"))) {
    const loop = Bun.YAML.parse(readFileSync(join(root, "loops", f), "utf8")) as { uses?: { sources?: string[] } };
    expect({ f, listed: (loop.uses?.sources ?? []).includes("exercise-register") }).toEqual({ f, listed: false });
  }
  for (const f of readdirSync(join(root, "stages")).filter((n) => n.endsWith(".yaml"))) {
    const stage = Bun.YAML.parse(readFileSync(join(root, "stages", f), "utf8")) as { profile?: { sources?: string[] | string } };
    const s = stage.profile?.sources;
    expect({ f, listed: Array.isArray(s) && s.includes("exercise-register") }).toEqual({ f, listed: false });
  }
  for (const id of ["insider-inquiry", "deconfliction-check"]) {
    const p = join(root, "loops", `${id}.yaml`);
    expect(existsSync(p), id).toBe(true);
    const loop = Bun.YAML.parse(readFileSync(p, "utf8")) as { uses?: { sources?: string[] } };
    expect(Array.isArray(loop.uses?.sources), id).toBe(true);
    expect(loop.uses!.sources!.includes("exercise-register"), id).toBe(false);
  }
});
