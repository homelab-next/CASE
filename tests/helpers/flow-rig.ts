// A workbench on the sample root with a loop that declares a `flow` and a scripted provider for every agent: the engine runs the real stage runners and the run starts with the loop's flow (so
// the ledger's own counters fold), with no model call. Shared by the CTI flow task 2 engine tests.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
import { Engine } from "../../src/pipeline/engine";
import type { EngineDeps, StageRunner } from "../../src/pipeline/engine";
import type { Role } from "../../src/pipeline/manifests";
import { sampleRoot } from "./sample-root";
import { writeLoopFile } from "./loop-files";

export const human: Actor = { kind: "human", id: "analyst" };
export const ASSET = "ws-17.example.net";
export const STAGES = ["frame", "plan", "research", "assemble", "checks", "evaluate", "challenge", "publish", "feedback"];
export const FRAME = {
  goals: [{ title: "Explain the traffic", question: "What is the address?", want: "account" }],
  window: { from: "2026-11-17T00:00:00.000Z", to: "2026-11-24T00:00:00.000Z" },
  limits: { allow_unconfirmed: false, max_weight: null }, notes: "n",
};
/** g1 is free (address, asset, account); g2 is the costly reputation lookup (blocked while no budget is given). `from` is what g1 starts from; `extra` is added to the plan answer. */
export const planOut = (from = "192.0.2.17", extra: Record<string, unknown> = {}, sub: Record<string, unknown> = {}) => ({
  goal: "who is behind the address",
  subgoals: [
    { title: "Who uses it", question: "Which accounts?", have: [{ type: "address", value: from }], want: "account", route: ["address_to_asset", "asset_to_accounts"], ...sub },
    { title: "Reputation", question: "What is known?", have: [{ type: "address", value: "198.51.100.77" }], want: "verdict", route: ["address_to_verdict"] },
  ],
  ...extra,
});
export const say = (x: unknown): ScriptReply => ({ content: JSON.stringify(x) });
export const call = (tool: string, args: Record<string, Json>): { tool: string; args: Record<string, Json> } => ({ tool, args: { why: "w", ...args } });
export const calls = (...c: { tool: string; args: Record<string, Json> }[]): ScriptReply => ({ tool_calls: c });
export const answered = (note = "done", extra: Record<string, unknown> = {}): ScriptReply => say({ outcome: "answered", found: [], note, ...extra });
export const G1: ScriptReply[] = [calls(call("run_step", { step: "s1" }), call("run_step", { step: "s2", value: ASSET })), answered("accounts found")];
export const G2: ScriptReply[] = [calls(call("run_step", { step: "s3" })), answered("verdict asked for")];

export interface FlowRig { s: CaseSession; engine: Engine; deps: EngineDeps; entries(): readonly Entry[]; ofType<T extends Entry["type"]>(t: T): Extract<Entry, { type: T }>[]; close(): void }

/** `flow` is the loop's flow block (the sample's frame, plan, research, assemble, checks, evaluate, challenge, publish and feedback stages); `replies` are the scripted answers by agent id. */
export function flowRig(replies: Record<string, ScriptReply[]>, flow: Record<string, unknown> | null, opts: { parallel?: number; runners?: Partial<Record<Role, StageRunner>>; context?: number; edit?: (root: string) => void } = {}): FlowRig {
  const dir = mkdtempSync(join(tmpdir(), "flow-rig-"));
  const sample = sampleRoot(dir);
  opts.edit?.(sample.root);
  writeLoopFile(sample.root, "flowed", { profile: "investigation", stages: STAGES, ...(flow === null ? {} : { flow }) });
  const base = loadConfig({ env: {}, home: dir, repoRoot: dir });
  const config = { ...base, data_dir: join(dir, "wb"), roots: [{ path: sample.root, trusted: true, credentials: [] }], research: { parallel: opts.parallel ?? 1 }, loops: { ...base.loops, store: join(dir, "wb", "loops"), imports: join(dir, "wb", "imported") } };
  const wb = Workbench.open(config.data_dir, { onError: () => {} });
  const composed = compose(config, wb);
  if (composed.deps.loops!.current("flowed") === null) throw new Error(composed.deps.loops!.problems("flowed").join("; "));
  const s = wb.createCase({ title: "Sample", asked: "Who is behind the traffic to 198.51.100.77?", why: "test", starting: [SAMPLE_START], window: SAMPLE_WINDOW, objective: "sample-objective", marking: "TLP:GREEN" }, human, { loop: "flowed" });
  const turns = Object.entries(replies).flatMap(([actor, rs]) => rs.map((reply) => ({ actor, reply })));
  const providers = new Providers([new ScriptedProvider({ id: "scripted", scripts: [{ id: "sample-run", turns, ...(opts.context === undefined ? {} : { context: opts.context }) }] })]);
  const deps: EngineDeps = { ...composed.deps, providers };
  const engine = Engine.open(s, deps, opts.runners === undefined ? {} : { runners: opts.runners });
  return {
    s, engine, deps, entries: () => s.entries(),
    ofType: <T extends Entry["type"]>(t: T) => s.entries().filter((e): e is Extract<Entry, { type: T }> => e.type === t),
    close(): void {
      try { composed.close(); } catch { /* closed */ }
      try { wb.close(); } catch { /* closed */ }
      sample.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
