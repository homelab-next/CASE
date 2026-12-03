// A workbench on the sample root with the stack layout's cti-rollup-3 loop (CTI flow, task 3): the loose-ends stage between research and assemble, a scripted provider for every agent. The loop's flow can be changed
// (`flow`: keys replace the shipped ones; null removes one), and `config` changes the configuration. Shared by the loose-ends engine tests.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SAMPLE_START, SAMPLE_WINDOW } from "../../scripts/make-sample-data";
import { compose } from "../../src/cli/compose";
import type { Json } from "../../src/core/canonical";
import type { CaseSession } from "../../src/core/session";
import type { Actor, Entry } from "../../src/core/types";
import { Workbench } from "../../src/core/workbench";
import { Providers } from "../../src/agents/providers";
import { ScriptedProvider } from "../../src/agents/providers/scripted";
import type { ScriptReply } from "../../src/agents/providers/scripted";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { Engine } from "../../src/pipeline/engine";
import type { EngineDeps, StageRunner } from "../../src/pipeline/engine";
import type { Role } from "../../src/pipeline/manifests";
import { sampleRoot } from "./sample-root";

export const LAYOUT = join(import.meta.dir, "..", "..", "synth", "layouts", "stack");
export const LOOP = "cti-rollup-3";
export const FILES = [`loops/${LOOP}.yaml`, `context/${LOOP}-profile.yaml`, "context/schemas/loose-ends-output.yaml", "stages/loose-ends.yaml"];
export const human: Actor = { kind: "human", id: "analyst" };

export interface LooseRig { s: CaseSession; engine: Engine; deps: EngineDeps; root: string; dir: string; entries(): readonly Entry[]; ofType<T extends Entry["type"]>(t: T): Extract<Entry, { type: T }>[]; close(): void }

/** `loop`: edits to the shipped loop file (a top-level key replaced; `flow` is merged key by key, null removing a key); `stages`: a replacement stage list. */
export function looseRig(replies: Record<string, ScriptReply[]>, opts: { flow?: Record<string, Json | null>; stages?: unknown[]; config?: (c: Config) => Config; runners?: Partial<Record<Role, StageRunner>>; context?: number } = {}): LooseRig {
  const dir = mkdtempSync(join(tmpdir(), "loose-rig-"));
  const sample = sampleRoot(dir);
  for (const rel of FILES) { mkdirSync(dirname(join(sample.root, rel)), { recursive: true }); copyFileSync(join(LAYOUT, rel), join(sample.root, rel)); }
  const loopPath = join(sample.root, "loops", `${LOOP}.yaml`);
  const body = Bun.YAML.parse(readFileSync(loopPath, "utf8")) as Record<string, unknown>;
  const flow = { ...(body.flow as Record<string, unknown>) };
  for (const [k, v] of Object.entries(opts.flow ?? {})) { if (v === null) delete flow[k]; else flow[k] = v; }
  body.flow = flow;
  if (opts.stages !== undefined) body.stages = opts.stages;
  writeFileSync(loopPath, JSON.stringify(body));
  const base = loadConfig({ env: {}, home: dir, repoRoot: dir });
  const config0: Config = { ...base, data_dir: join(dir, "wb"), roots: [{ path: sample.root, trusted: true, credentials: [] }], research: { parallel: 1 }, glean: { max_sendbacks: 0 }, loops: { ...base.loops, store: join(dir, "wb", "loops"), imports: join(dir, "wb", "imported") } };
  const config = opts.config === undefined ? config0 : opts.config(config0);
  const wb = Workbench.open(config.data_dir, { onError: () => {} });
  const composed = compose(config, wb);
  const cleanup = (): void => {
    try { composed.close(); } catch { /* closed */ }
    try { wb.close(); } catch { /* closed */ }
    sample.close();
    rmSync(dir, { recursive: true, force: true });
  };
  if (composed.deps.loops!.current(LOOP) === null) { const why = composed.deps.loops!.problems(LOOP).join("; "); cleanup(); throw new Error(why); }
  const s = wb.createCase({ title: "Sample", asked: "Who is behind the traffic to 198.51.100.77?", why: "test", starting: [SAMPLE_START], window: SAMPLE_WINDOW, objective: "sample-objective", marking: "TLP:GREEN" }, human, { loop: LOOP });
  const turns = Object.entries(replies).flatMap(([actor, rs]) => rs.map((reply) => ({ actor, reply })));
  const providers = new Providers([new ScriptedProvider({ id: "scripted", scripts: [{ id: "sample-run", turns, ...(opts.context === undefined ? {} : { context: opts.context }) }] })]);
  const deps: EngineDeps = { ...composed.deps, providers };
  const engine = Engine.open(s, deps, opts.runners === undefined ? {} : { runners: opts.runners });
  return {
    s, engine, deps, root: sample.root, dir, entries: () => s.entries(),
    ofType: <T extends Entry["type"]>(t: T) => s.entries().filter((e): e is Extract<Entry, { type: T }> => e.type === t),
    close: cleanup,
  };
}
