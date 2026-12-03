// CTI flow, task 1 (step 3): the data-only `cti-rollup` v0 loop of the stack layout, made only of roles that exist (frame, plan, research, assemble, checks, evaluate, challenge,
// publish, feedback), declares its flow, resolves with no problem in a stack root, and runs end to end on the scripted provider: to the plan gate, accepted, to the publish gate. A
// blocking challenge with no class sends the work back to Assemble at most 3 times (the cap its flow declares and the constant), then the run pauses. Pure data and stubs: no model call.
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import type { SynthParams } from "pivot/synth/params";
import { SAMPLE_START, SAMPLE_WINDOW } from "../../scripts/make-sample-data";
import { compose } from "../../src/cli/compose";
import type { Json } from "../../src/core/canonical";
import { canonical } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { CaseSession } from "../../src/core/session";
import { latestDraft } from "../../src/core/state";
import type { Actor, Draft, Product } from "../../src/core/types";
import { verifyCase, verifyFlow } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { Engine } from "../../src/pipeline/engine";
import type { StageEnd, StageRunner } from "../../src/pipeline/engine";
import type { Role } from "../../src/pipeline/manifests";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { PLAN } from "../helpers/tools-fixture";
import { sampleRoot } from "../helpers/sample-root";

const REPO = join(import.meta.dir, "..", "..");
const LAYOUT = join(REPO, "synth", "layouts", "stack");
const STACK: Partial<SynthParams> = { ...TINY_PARAMS, layout: "stack" };
const ID = "cti-rollup";
const STAGES = ["frame", "plan", "research", "assemble", "checks", "evaluate", "challenge", "publish", "feedback"];
const human: Actor = { kind: "human", id: "analyst" };
const ENGINE_ACTOR: Actor = { kind: "system", id: "engine" };

let tmp: string;
let built: Built;
let stackConfig: Config;
beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "cti-v0-"));
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: STACK, model: "scripted" }, null);
  stackConfig = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
}, 600_000);
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

function composedOf<T>(cfg: Config, look: (c: ReturnType<typeof compose>) => T): T {
  const wb = Workbench.open(cfg.data_dir, { synthetic: cfg.synthetic, store: cfg.cases.store, max_case_bytes: cfg.cases.max_bytes, memory: cfg.memory.store });
  try {
    const composed = compose(cfg, wb);
    try { return look(composed); } finally { composed.close(); }
  } finally { wb.close(); }
}

test("the loop file and its profile are in the stack layout, and the loop is data only: nine stages by name, a flow block, no inline stage", () => {
  expect(existsSync(join(LAYOUT, "loops", `${ID}.yaml`))).toBe(true);
  expect(existsSync(join(LAYOUT, "context", `${ID}-profile.yaml`))).toBe(true);
  for (const f of ["context/personas/osint-analyst.md", "context/skills/writing-guide.md", "context/skills/sat-ach.md"]) expect(existsSync(join(REPO, "sample", f))).toBe(true);
  const body = Bun.YAML.parse(readFileSync(join(LAYOUT, "loops", `${ID}.yaml`), "utf8")) as Record<string, unknown>;
  expect(body.stages).toEqual(STAGES);
  expect(body.flow).toMatchObject({ pack: "full", caps: { adversarial_routebacks: 3, total_backedges: 6, token_budget: 600000 } });
});

test("a stack root resolves cti-rollup with no problem; its stages are the existing roles in order, and its lock carries the flow", () => {
  composedOf(stackConfig, (c) => {
    const loops = c.deps.loops!;
    expect(loops.problems(ID)).toEqual([]);
    const loop = loops.current(ID);
    expect(loop).not.toBeNull();
    expect(loop!.pipeline.stages.map((s) => s.id)).toEqual(STAGES);
    expect(loop!.pipeline.stages.map((s) => s.role)).toEqual(STAGES as Role[]);
    expect(loop!.manifest.flow!.caps).toMatchObject({ replans: 2, senior_data_requests: 1, adversarial_routebacks: 3, total_backedges: 6, parallel_analysts: 2, token_budget: 600000, soft_budget_fraction: 0.8 });
    expect(loop!.pipeline.flow!.edges).toMatchObject({ "research>plan": "replans", "assemble>research": "senior_data_requests", "checks>assemble": null });
    expect((loop!.lock as { flow?: { caps: unknown } }).flow!.caps).toEqual(loop!.manifest.flow!.caps);
    // the stack's other loops are still there
    for (const other of ["intake-triage", "source-health", "synth-seed", "investigation"]) expect(loops.current(other)).not.toBeNull();
  });
});

// ---- a run on the scripted provider

let dir: string;
let sample: ReturnType<typeof sampleRoot>;
let config: Config;
let wb: Workbench;
let composed: ReturnType<typeof compose>;
const sessions: CaseSession[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cti-run-"));
  sample = sampleRoot(dir);
  for (const rel of [`loops/${ID}.yaml`, `context/${ID}-profile.yaml`]) if (existsSync(join(LAYOUT, rel))) copyFileSync(join(LAYOUT, rel), join(sample.root, rel));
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
const input = { title: "Rollup", asked: "Who is behind the traffic to 198.51.100.77?", why: "test", starting: [SAMPLE_START], window: SAMPLE_WINDOW, objective: "sample-objective", marking: "TLP:GREEN" as const };
function newCase(): CaseSession {
  expect(composed.deps.loops!.current(ID)).not.toBeNull();
  const s = wb.createCase(input, human, { loop: ID });
  sessions.push(s);
  return s;
}

test("a scripted run reaches the plan gate, the plan is accepted, and the run goes on to the publish gate; the run is within its flow and the budget is the manifest's", async () => {
  const s = newCase();
  const engine = Engine.open(s, composed.deps);
  engine.start(human);
  expect(await engine.advance()).toMatchObject({ status: "waiting", waiting: "plan" });
  engine.acceptPlan({ budgets: { s3: 1 }, actor: human });
  expect(await engine.advance()).toMatchObject({ status: "waiting", waiting: "publish" });
  expect(s.state.run.stages.map((x) => x.id)).toEqual(STAGES);
  expect(s.state.run.budget_tokens).toBe(600000);
  expect(s.entries().filter((e) => e.type === "budget.set").map((e) => e.actor)).toEqual([ENGINE_ACTOR]);
  expect(s.state.skipped).toEqual([]);
  expect(verifyCase(s.dir).ok).toBe(true);
  expect(verifyFlow(s.dir)).toMatchObject({ ok: true, checked: true, problems: [] });
});

const product = (n: number): Product => ({
  objective: "o", question: "q", marking: "TLP:GREEN", summary: `s${n}`, key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "", sources: [], assumptions: [], change: "",
});
const makeDraft = (n: number): Draft => {
  const p = product(n);
  return { n, hash: sha256Hex(canonical(p as unknown as Json)), author: ENGINE_ACTOR, product: p, reason: "r" };
};

test("a blocking challenge with no class sends the work back to Assemble 3 times; the fourth pauses the run with the send_back hold", async () => {
  const s = newCase();
  const log: string[] = [];
  const PASS: StageEnd = { kind: "finished", outcome: "pass", draft_hash: null, output: null, reason: null };
  const draftPass = (): StageEnd => ({ ...PASS, draft_hash: latestDraft(s.state)?.hash ?? null } as StageEnd);
  const runners: Partial<Record<Role, StageRunner>> = {
    frame: async () => { log.push("frame"); return PASS; },
    plan: async () => { log.push("plan"); s.commit((_st, ids) => [{ type: "plan.proposed", actor: ENGINE_ACTOR, payload: { plan: PLAN(ids.next("plan")) } }]); return PASS; },
    research: async () => { log.push("research"); return PASS; },
    assemble: async () => { log.push("assemble"); const n = s.state.drafts.length + 1; s.commit(() => [{ type: "draft.revised", actor: ENGINE_ACTOR, payload: { draft: makeDraft(n) } }]); return PASS; },
    checks: async () => { log.push("checks"); return draftPass(); },
    evaluate: async () => { log.push("evaluate"); return draftPass(); },
    challenge: async () => {
      log.push("challenge");
      const d = latestDraft(s.state)!;
      s.commit((_st, ids) => [{ type: "challenge.raised", actor: ENGINE_ACTOR, payload: { challenge: { id: ids.next("challenge"), draft_hash: d.hash, severity: "must_address", text: "the draft cannot stand without an answer", cites: [] } } }]);
      return { kind: "finished", outcome: "fail", draft_hash: d.hash, output: null, reason: "challenge must be addressed" };
    },
    publish: async () => { log.push("publish"); return draftPass(); },
    feedback: async () => { log.push("feedback"); return PASS; },
  };
  const engine = Engine.open(s, composed.deps, { runners });
  engine.start(human);
  await engine.advance();
  s.commit(() => [
    { type: "plan.accepted", actor: human, payload: { plan: s.state.plan.current!.id, steps: ["s1"], budgets: {} } },
    { type: "gate.passed", actor: human, payload: { gate: "plan" } },
  ]);
  const sum = await engine.advance();
  expect(sum.status).toBe("paused");
  expect(sum.pause_reason).toStartWith("Challenge has sent work back to Assemble");
  expect(s.state.run.sendbacks).toEqual({ "challenge>assemble": 3 });
  expect(s.state.run.hold).toEqual({ kind: "send_back", edge: "challenge>assemble" });
  expect(log.filter((l) => l === "challenge")).toHaveLength(4);
  expect(log.filter((l) => l === "assemble")).toHaveLength(4);
  expect(verifyFlow(s.dir)).toMatchObject({ ok: true, checked: true, problems: [] });
});
