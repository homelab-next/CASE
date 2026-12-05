// Slice 17, Task 0: three runs of today's setups, each with a fixed clock, so what they write can be pinned before seats change anything:
// (a) the sample investigation on the scripted model through its plan and publish gates; (b) an improve run of the sample (one candidate, one
// repeat) on a scripted model, to its adopt gate; (c) a tiny synthetic setup's source-health week, seeded by seed-tasks and published.
// Each gives the canonical [seq, type, hash] of every entry, the head hash, the fold's skipped and the lines `src/cli/verify.ts` prints.
// Synthetic only: the sample's names, RFC 5737 addresses, TINY_PARAMS; every folder is a fresh temporary one, removed before it returns.
import { setSystemTime } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { makeSampleData, SAMPLE_START, SAMPLE_WINDOW } from "../../scripts/make-sample-data";
import { startReputationFixture } from "../../sample/fixture/reputation-server";
import { compose } from "../../src/cli/compose";
import { hostsFor } from "../../src/cli/improve";
import type { CaseSession } from "../../src/core/session";
import { fold } from "../../src/core/state";
import type { CaseState } from "../../src/core/state";
import type { Actor } from "../../src/core/types";
import { compareLines, formatReport, gateLines, linkLines, probeLines, scoreLines, verifyCompare, verifyGates, verifyLedger, verifyLinks, verifyProbes, verifyPublished, verifyScores } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { Engine } from "../../src/pipeline/engine";
import { answerScale, setKnownAnswer } from "../../src/pipeline/improve/answers";
import { IMPROVE_ROLES } from "../../src/pipeline/manifests";
import { buildSetup } from "../../src/synth/build";
import { synthSeed } from "../../src/synth/seed";
import { setupOf } from "../../src/synth/setup";
import { readIndex } from "../../src/synth/tasks";
import { copySample } from "./sample-root";

export interface Golden {
  /** Every entry of the case, in order. */
  entries: [number, string, string][];
  head: string;
  skipped: unknown[];
  /** Exactly what `bun run src/cli/verify.ts <case-dir>` prints, line by line. */
  verify: string[];
  /** The fold of every entry (slice 17, Task 2: the state of today's ledgers is pinned too). */
  state: CaseState;
}

/** 2026-11-25T00:00:00.000Z, after the sample's window. */
const T0 = Date.UTC(2026, 10, 25);

/** A clock that gives one second more at each reading, from T0. */
export function fixedClock(): () => string {
  let n = 0;
  return () => new Date(T0 + 1000 * n++).toISOString();
}

/**
 * Runs `body` with the system time held at T0, so what code reads from Date itself and does not take as `now` is fixed too: a
 * query.result's duration_ms (src/modules/runner.ts), and the ts of a workbench a command opens itself (seed-tasks).
 */
async function heldAtT0<T>(body: () => Promise<T>): Promise<T> {
  setSystemTime(new Date(T0));
  try { return await body(); } finally { setSystemTime(); }
}

/** The lines the verify CLI prints for a case folder, from the same functions in the same order (src/cli/verify.ts). */
export function verifyLines(caseDir: string): string[] {
  const chain = verifyLedger(join(caseDir, "ledger.sqlite"), join(caseDir, "blobs"));
  const published = verifyPublished(caseDir);
  const report = { ...chain, ok: chain.ok && published.ok, published };
  const cases = dirname(resolve(caseDir));
  return [
    formatReport(report), ...linkLines(verifyLinks(caseDir, cases)), ...probeLines(verifyProbes(caseDir, cases)), ...scoreLines(verifyScores(caseDir)),
    ...gateLines(verifyGates(caseDir)), ...compareLines(verifyCompare(caseDir)),
  ].join("\n").split("\n");
}

export function goldenOf(s: CaseSession): Golden {
  const all = s.entries();
  const state = fold(all);
  return { entries: all.map((e) => [e.seq, e.type, e.hash]), head: s.head().hash, skipped: state.skipped, verify: verifyLines(s.dir), state };
}

/** The improve loop the sample has no copy of: one stage of each role in order, its agent stages on the scripted model improve-golden. */
function improveLoop(): string {
  const titles: Record<string, string> = { select: "Select", propose: "Propose", probe: "Probe", compose: "Compose", judge: "Judge", reflect: "Reflect", adopt: "Adopt" };
  const stages = IMPROVE_ROLES.map((role, i) => {
    const agent = role === "propose" || role === "compose" || role === "reflect";
    return {
      id: role, title: titles[role]!, order: i + 1, runs: agent ? "agent" : role === "adopt" ? "human" : "script", role, gate: role === "adopt" ? "adopt" : null, reviews: false,
      tools: role === "propose" ? ["propose_change", "loop_catalogue", "adapter_catalogue", "validate_manifest"] : [],
      schema: role === "compose" ? "compose-golden" : role === "reflect" ? "lessons-output" : null,
      model: agent ? { provider: "scripted", model: "improve-golden", effort: null } : null, on_pass: IMPROVE_ROLES[i + 1] ?? null, on_fail: null,
      ...(role === "probe" ? { probe: { plan_gate: "accept" } } : {}),
    };
  });
  return JSON.stringify({ kind: "loop", id: "improve", title: "Improve", version: 1, profile: "improve-golden", entry: "select", stages }, null, 2);
}

const ASK = "context/skills/ask-the-person.md";

function withImprove(root: string): void {
  writeFileSync(join(root, "loops", "improve.yaml"), improveLoop());
  writeFileSync(join(root, "context", "improve-golden-profile.yaml"), JSON.stringify({
    kind: "profile", id: "improve-golden", title: "Improve (golden)", rules: "base-rules", framework: "intel-cycle", standard: "icd203",
    stages: Object.fromEntries([["propose", "proposer"], ["compose", "composer"], ["reflect", "reflector"]].map(([id, agent]) => [id, { agent, persona: "analyst", goal: `The ${id} stage of the golden run.` }])),
  }));
  writeFileSync(join(root, "context", "schemas", "compose-golden.yaml"), JSON.stringify({
    kind: "schema", id: "compose-golden", title: "Compose output",
    schema: { type: "object", additionalProperties: false, required: ["choice", "why"], properties: { choice: { type: "string" }, why: { type: "string" } } },
  }));
  const text = readFileSync(join(root, ASK), "utf8");
  const files = [{ path: ASK, text: text.replace("Ask one thing at a time, and ask early.", "Ask one thing at a time.") }];
  if (files[0]!.text === text) throw new Error("the ask-the-person skill is not the one this helper edits");
  writeFileSync(join(root, "scripts", "improve-golden.yaml"), JSON.stringify({
    kind: "script", id: "improve-golden", title: "Scripted improve run (golden)",
    turns: [
      { actor: "proposer", reply: { tool_calls: [{ tool: "propose_change", args: { why: "shorter", title: "Shorter ask", files } }] } },
      { actor: "proposer", reply: { content: "Proposed what is above." } },
      { actor: "composer", reply: { content: JSON.stringify({ choice: "K1", why: "K1 reads shorter" }) } },
      { actor: "reflector", reply: { content: JSON.stringify({ lessons: [] }) } },
    ],
  }));
}

/**
 * (a) and (b): the sample investigation, CASE-1, worked on the scripted model sample-run (the plan accepted with a budget for s3, the draft
 * approved), its known answer set; then (b) the improve run CASE-2 of the investigation loop for unknown-device, 1 task, 1 candidate, to its
 * adopt gate. The reputation fixture listens on `fixturePort`, written in the source manifest as the sample writes 4801.
 */
export function sampleGoldens(fixturePort: number): Promise<{ investigation: Golden; improve: Golden }> {
  return heldAtT0(() => sampleRuns(fixturePort));
}

async function sampleRuns(fixturePort: number): Promise<{ investigation: Golden; improve: Golden }> {
  const dir = mkdtempSync(join(tmpdir(), "golden-sample-"));
  const root = join(dir, "sample");
  let fixture: { stop(): void } | null = null;
  let wb: Workbench | null = null;
  let composed: ReturnType<typeof compose> | null = null;
  let host: ReturnType<typeof hostsFor> | null = null;
  try {
    copySample(root);
    makeSampleData(join(root, "data"));
    fixture = startReputationFixture(join(root, "data"), fixturePort);
    const rep = join(root, "sources", "reputation.yaml");
    writeFileSync(rep, readFileSync(rep, "utf8").replace("http://127.0.0.1:4801", `http://127.0.0.1:${fixturePort}`));
    withImprove(root);
    const loaded = loadConfig({ env: {}, home: dir, repoRoot: dir });
    const data = join(dir, "wb");
    const config: Config = {
      ...loaded, data_dir: data, user: "analyst", role: "analyst", roots: [{ path: root, trusted: true, credentials: [] }],
      loops: { ...loaded.loops, store: join(data, "loops"), imports: join(data, "imported") },
      cases: { ...loaded.cases, store: join(data, "store") },
      memory: { ...loaded.memory, store: join(data, "memory"), files: join(data, "memory-files") },
    };
    wb = Workbench.open(config.data_dir, { now: fixedClock(), store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, onError: () => {} });
    composed = compose(config, wb);
    if (composed.problems.length > 0) throw new Error(composed.problems.join("; "));
    const human: Actor = { kind: "human", id: config.user };
    // The anchor written when a published run finishes is an entry of the workbench chain, not of any pinned case, but it reads the clock and so
    // would move the time, and the hash, of every later entry the pins hold. It is left out of these runs (tests/pipeline/publish.test.ts holds it).
    const anchor = composed.deps.anchor!;
    const cases = wb;
    composed.deps.anchor = (a) => { if (a.why !== "published" || cases.session(a.case).entries().at(-1)!.type !== "run.finished") anchor(a); };
    const deps = composed.deps;
    host = hostsFor(wb, deps, (e) => { throw e; });

    // (a)
    const s = wb.createCase({ title: "Sample", asked: "Which device is 198.51.100.77?", why: "golden", starting: [SAMPLE_START], window: SAMPLE_WINDOW, objective: "sample-objective", marking: "TLP:GREEN" }, human, { loop: "investigation", type: "unknown-device" });
    const e = Engine.open(s, deps);
    try {
      e.start(human);
      if ((await e.advance()).waiting !== "plan") throw new Error(`the run is not at its plan gate: ${JSON.stringify(s.state.run)}`);
      e.acceptPlan({ budgets: { s3: 1 }, actor: human });
      if ((await e.advance()).waiting !== "publish") throw new Error(`the run is not at its publish gate: ${JSON.stringify(s.state.run)}`);
      e.approve({ actor: human, unload_after: false });
      if ((await e.advance()).outcome !== "published") throw new Error(`the run did not publish: ${JSON.stringify(s.state.run)}`);
      setKnownAnswer(s, deps, { product: 1, text: "It is the lobby printer.", findings: [{ claim: "The device is the lobby printer", likelihood: "likely", confidence: "moderate" }], marking: "TLP:GREEN", actor: human }, answerScale(e.bound));
    } finally {
      e.close();
    }
    const investigation = goldenOf(s);

    // (b)
    const imp = wb.createCase(
      { title: "Improve investigation", asked: "Make unknown-device cases of loop investigation more correct", why: "improve", starting: [], window: { from: "", to: "" }, objective: null, marking: "TLP:GREEN" },
      human, { loop: "improve", type: "unknown-device", improve: { target: "investigation", case_type: "unknown-device", tasks: 1, candidates: 1, repeats: 1 } },
    );
    const ie = host.engine(imp.id);
    ie.start(human);
    await ie.advance();
    if (imp.state.run.waiting !== "adopt") throw new Error(`the improve run is not at its adopt gate: ${JSON.stringify(imp.state.run)}`);
    return { investigation, improve: goldenOf(imp) };
  } finally {
    try { host?.close(); } catch { /* closed */ }
    try { composed?.close(); } catch { /* closed */ }
    try { wb?.close(); } catch { /* closed */ }
    fixture?.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * (c): a tiny synthetic setup's source-health week, seeded by `synth seed-tasks --only health-1` and published. seed-tasks opens its own
 * workbench, so its clock is the system time, held at T0 while it runs.
 */
export function healthGolden(): Promise<Golden> {
  return heldAtT0(healthRun);
}

async function healthRun(): Promise<Golden> {
  const tmp = mkdtempSync(join(tmpdir(), "golden-health-"));
  let wb: Workbench | null = null;
  try {
    mkdirSync(join(tmp, "home"));
    const built = buildSetup(join(tmp, "setup"), { params: TINY_PARAMS, model: "scripted" }, null);
    // a slice 16 setup, as it was built on 83e2b1f, run after the upgrade (a setup built before keeps its configuration and its root):
    // slice 17's build adds `user: synth-person` and `org: acme` to the configuration, and its overlay's product schema admits the decision
    // record's fields, which is in the source-health loop's lock. The pin is of the slice 16 setup, so both are put back as they were.
    writeFileSync(built.config, readFileSync(built.config, "utf8").split("\n").filter((l) => !/^(user|org): /.test(l)).join("\n"));
    writeFileSync(join(built.dir, "root", "context", "schemas", "product.yaml"), readFileSync(join(import.meta.dir, "..", "fixtures", "golden", "synth-product-83e2b1f.yaml")));
    const config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
    const human: Actor = { kind: "human", id: config.user };
    const errors: string[] = [];
    const { dir, setup } = setupOf(config);
    const code = await synthSeed({ config, dir, setup, human, io: { log: () => {}, error: (l) => errors.push(l) } }, { only: ["health-1"], marking: "TLP:GREEN" });
    if (code !== 0 || errors.length > 0) throw new Error(`seed-tasks: ${code}: ${errors.join("; ")}`);
    const id = readIndex(config).cases.find((c) => c.storyline === "source-health-1" && c.made_by === "seed-tasks")!.case;
    wb = Workbench.open(config.data_dir, { store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, onError: () => {} });
    const s = wb.session(id);
    if (s.state.run.outcome !== "published") throw new Error(`the seeded case did not publish: ${JSON.stringify(s.state.run)}`);
    return goldenOf(s);
  } finally {
    try { wb?.close(); } catch { /* closed */ }
    rmSync(tmp, { recursive: true, force: true });
  }
}
