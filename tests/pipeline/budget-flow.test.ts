// CTI flow, task 1: the token budget of a loop's flow block is written at run start, by the engine, in the commit of run.started, unless a person already set one; a person's
// later budget wins; the engine never lowers a person's value; a manifest with no token_budget writes nothing.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SAMPLE_START, SAMPLE_WINDOW } from "../../scripts/make-sample-data";
import { compose } from "../../src/cli/compose";
import type { CaseSession } from "../../src/core/session";
import type { Actor } from "../../src/core/types";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { Engine } from "../../src/pipeline/engine";
import { sampleRoot } from "../helpers/sample-root";
import { writeLoopFile } from "../helpers/loop-files";

const human: Actor = { kind: "human", id: "analyst" };
const ENGINE: Actor = { kind: "system", id: "engine" };
const STAGES = ["frame", "plan", "research", "assemble", "checks", "evaluate", "challenge", "publish", "feedback"];
let dir: string;
let sample: ReturnType<typeof sampleRoot>;
let config: Config;
let wb: Workbench;
let composed: ReturnType<typeof compose>;
const sessions: CaseSession[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "budget-flow-"));
  sample = sampleRoot(dir);
  writeLoopFile(sample.root, "budgeted", { profile: "investigation", stages: STAGES, flow: { caps: { token_budget: 600000, replans: 2 } } });
  writeLoopFile(sample.root, "flowless", { profile: "investigation", stages: STAGES, flow: { caps: { replans: 2 } } });
  const base = loadConfig({ env: {}, home: dir, repoRoot: dir });
  config = { ...base, data_dir: join(dir, "wb"), roots: [{ path: sample.root, trusted: true, credentials: [] }], research: { parallel: 1 }, loops: { ...base.loops, store: join(dir, "wb", "loops"), imports: join(dir, "wb", "imported") } };
  wb = Workbench.open(config.data_dir, { onError: () => {} });
  composed = compose(config, wb);
  sessions.length = 0;
});
afterEach(() => {
  try { composed.close(); } catch { /* closed */ }
  try { wb.close(); } catch { /* closed */ }
  sample.close();
  rmSync(dir, { recursive: true, force: true });
});

const input = { title: "Sample", asked: "Who is behind the traffic to 198.51.100.77?", why: "test", starting: [SAMPLE_START], window: SAMPLE_WINDOW, objective: "sample-objective", marking: "TLP:GREEN" as const };
function open(loop: string): { s: CaseSession; engine: Engine } {
  expect(composed.deps.loops!.current(loop)).not.toBeNull();
  const s = wb.createCase(input, human, { loop });
  sessions.push(s);
  return { s, engine: Engine.open(s, composed.deps) };
}
const budgets = (s: CaseSession) => s.entries().filter((e) => e.type === "budget.set");

test("at run start the engine writes one budget.set from flow.caps.token_budget, in the commit of run.started", () => {
  const { s, engine } = open("budgeted");
  engine.start(human);
  const set = budgets(s);
  expect(set).toHaveLength(1);
  expect(set[0]!.actor).toEqual(ENGINE);
  expect(set[0]!.payload).toEqual({ tokens: 600000 });
  expect(s.state.run.budget_tokens).toBe(600000);
  const started = s.entries().find((e) => e.type === "run.started")!;
  expect(set[0]!.seq).toBe(started.seq + 1);
});

test("a person's earlier budget.set is not overwritten, whether it is lower or higher than the manifest's", () => {
  for (const tokens of [1234, 9_000_000]) {
    const { s, engine } = open("budgeted");
    engine.setBudget(tokens, human);
    engine.start(human);
    expect(budgets(s).map((e) => [e.actor, e.payload])).toEqual([[human, { tokens }]]);
    expect(s.state.run.budget_tokens).toBe(tokens);
  }
});

test("a person's later budget.set wins over the engine's", () => {
  const { s, engine } = open("budgeted");
  engine.start(human);
  engine.setBudget(42, human);
  expect(s.state.run.budget_tokens).toBe(42);
  expect(budgets(s).map((e) => e.actor.kind)).toEqual(["system", "human"]);
});

test("a manifest with a flow and no token_budget, and a loop with no flow, write nothing", () => {
  for (const loop of ["flowless", "investigation"]) {
    const { s, engine } = open(loop);
    engine.start(human);
    expect(budgets(s)).toEqual([]);
    expect(s.state.run.budget_tokens).toBeNull();
  }
});
