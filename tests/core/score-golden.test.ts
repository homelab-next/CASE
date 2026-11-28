// Slice 16, Task 4 Step 1: the bytes a slice 14 improve run scores to, pinned before parts were added. A run of single-claim known answers
// (one repeat, and three) is driven by the real engine and the real Judge, on a fixed clock, and the answers blob, the sheet blob and the
// canonical summary are pinned by their sha256, as recorded on a6bc622. Every change after slice 14 keeps them: an answer without parts is scored exactly as before.
// Synthetic values only: the sample's names, RFC 5737 addresses, words of the Greek alphabet.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SAMPLE_START, SAMPLE_WINDOW } from "../../scripts/make-sample-data";
import { compose } from "../../src/cli/compose";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { CaseSession } from "../../src/core/session";
import type { ProbeOutput } from "../../src/core/state/improve";
import type { Actor, Draft, EntryInput, ExpectedFinding, Finding, Product } from "../../src/core/types";
import { verifyScores } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { Engine } from "../../src/pipeline/engine";
import type { EngineDeps, StageEnv, StageRunner } from "../../src/pipeline/engine";
import { setKnownAnswer } from "../../src/pipeline/improve/answers";
import type { ImproveHost, TaskRef, TaskView } from "../../src/pipeline/improve/host";
import { judgeRunner } from "../../src/pipeline/improve/judge";
import { IMPROVE_ROLES } from "../../src/pipeline/manifests";
import type { Role } from "../../src/pipeline/manifests";
import { sampleRoot } from "../helpers/sample-root";

const human: Actor = { kind: "human", id: "analyst" };
const ENGINE: Actor = { kind: "system", id: "engine" };
const assembler: Actor = { kind: "agent", id: "assemble", stage: "assemble", profile: "default", model: "scripted-m", effort: null, where: "machine" };
const proposer: Actor = { kind: "agent", id: "propose", stage: "propose", profile: "improve-test", model: "judge-test", effort: null, where: "machine" };
const SCALE = ["unlikely", "likely"];
const TITLES: Record<string, string> = { select: "Select", propose: "Propose", probe: "Probe", compose: "Compose", judge: "Judge", reflect: "Reflect", adopt: "Adopt" };
const secrets = { runner: { secrets: () => [] as string[] } } as unknown as Pick<EngineDeps, "runner">;
const CLAIMS: ExpectedFinding[] = [
  { claim: "alpha beta gamma delta", likelihood: "likely", confidence: "high" },
  { claim: "epsilon zeta eta theta", likelihood: "unlikely", confidence: "moderate" },
];
const UNRELATED = "nothing relevant was seen on this host";
const FIXED = (): string => "2026-01-01T00:00:00.000Z";

const finding = (id: string, statement: string, likelihood = "likely", confidence: Finding["confidence"] = "high"): Finding =>
  ({ id, statement, likelihood, confidence, confidence_basis: "one source", cites: [], assumptions: [], reasoning: "because" });
const productOf = (findings: Finding[]): Product => ({
  objective: "Decide", question: "Is 192.0.2.10 beaconing?", marking: "TLP:GREEN", summary: "A summary.", key_findings: findings, gaps_and_limits: "", alternatives: "",
  assessment: "An assessment.", sources: [], assumptions: [], change: "",
});
const outputOf = (findings: Finding[] | null): ProbeOutput => findings === null
  ? { format: 1, outcome: "incomplete", reason: "it waits for a person", draft_hash: null, product: null, stats: { lookups: 0, tokens: 0, model_calls: 0, stages: [] } }
  : { format: 1, outcome: "drafted", reason: "", draft_hash: "d".repeat(64), product: productOf(findings), stats: { lookups: 1, tokens: 10, model_calls: 1, stages: [] } };

const dirs: string[] = [];
const closers: (() => void)[] = [];
afterAll(() => {
  for (const c of closers.splice(0)) { try { c(); } catch { /* closed */ } }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function improveLoop(): Record<string, Json> {
  const stages = IMPROVE_ROLES.map((role, i): Record<string, Json> => {
    const agent = role === "propose" || role === "compose" || role === "reflect";
    return {
      id: role, title: TITLES[role]!, order: i + 1, runs: agent ? "agent" : role === "adopt" ? "human" : "script", role, gate: role === "adopt" ? "adopt" : null, reviews: false,
      tools: [], schema: null, model: agent ? { provider: "scripted", model: "sample-device", effort: null } : null, on_pass: IMPROVE_ROLES[i + 1] ?? null, on_fail: null,
      ...(role === "probe" ? { probe: { plan_gate: "accept" } } : {}),
    };
  });
  return { kind: "loop", id: "improve", title: "Improve", version: 1, profile: "improve-test", entry: "select", stages };
}
const PROFILE = {
  kind: "profile", id: "improve-test", title: "Improve (test)", rules: "base-rules", framework: "intel-cycle", standard: "icd203",
  stages: Object.fromEntries(["propose", "compose", "reflect"].map((id) => [id, { agent: "analyst", persona: "analyst", goal: `The ${id} stage of the test.` }])),
};

const input = { title: "Sample", asked: "Who is behind the traffic to 198.51.100.77?", why: "test", starting: [SAMPLE_START], window: SAMPLE_WINDOW, objective: null, marking: "TLP:GREEN" as const };
const blobOf = (s: CaseSession, x: Json) => s.blobs.put(canonical(x));
const idsOf = (c: string, task: string, repeats: number): string[] => Array.from({ length: repeats }, (_, r) => (r === 0 ? `${c}/${task}` : `${c}/${task}#${r + 1}`));

/** One slice 14 improve run on a fixed clock: two task cases with one claim each, base and K1, `repeats` probes of each; the Judge's record. */
async function run(repeats: number, outputs: Record<string, ProbeOutput>): Promise<{ answers: string; scores: string; summary: string; verified: unknown }> {
  const dir = mkdtempSync(join(tmpdir(), "score-golden-"));
  dirs.push(dir);
  const sample = sampleRoot(dir);
  closers.push(() => sample.close());
  writeFileSync(join(sample.root, "loops", "improve.yaml"), JSON.stringify(improveLoop(), null, 2));
  writeFileSync(join(sample.root, "context", "improve-test-profile.yaml"), JSON.stringify(PROFILE, null, 2));
  const base = loadConfig({ env: {}, home: dir, repoRoot: dir });
  const config: Config = {
    ...base, data_dir: join(dir, "wb"), roots: [{ path: sample.root, trusted: true, credentials: [] }], research: { parallel: 1 },
    loops: { ...base.loops, store: join(dir, "wb", "loops"), imports: join(dir, "wb", "imported") },
  };
  const wb = Workbench.open(config.data_dir, { onError: () => {}, now: FIXED });
  closers.push(() => wb.close());
  const composed = compose(config, wb);
  closers.push(() => composed.close());
  const tasks = CLAIMS.map((claim, i) => {
    const s = wb.createCase(input, human);
    const product = productOf([finding("f1", `the draft of task ${i + 1}`)]);
    const draft: Draft = { n: 1, hash: sha256Hex(canonical(product as never)), author: assembler, product, reason: "first" };
    s.commit(() => [
      { type: "draft.revised", actor: assembler, payload: { draft } },
      { type: "product.published", actor: human, payload: { n: 1, draft_hash: draft.hash, head_hash: "b".repeat(64), dir: "products/1", bundle: { blob: "c".repeat(64), bytes: 10 } } },
    ]);
    setKnownAnswer(s, secrets, { product: 1, text: `the host beacons, task ${i + 1}`, findings: [claim], marking: "TLP:GREEN", actor: human }, SCALE);
    return s;
  });
  const host: ImproveHost = {
    tasks: () => { throw new Error("no"); }, stage: () => { throw new Error("no"); }, check: () => { throw new Error("no"); }, staged: () => { throw new Error("no"); }, clear: () => {},
    task: (ref: TaskRef): TaskView | null => {
      const s = tasks.find((t) => t.id === ref.case);
      if (s === undefined || s.entries(0, 1)[0]!.hash !== ref.origin) return null;
      return { ref, state: s.state, head: s.head(), entries: (from, to) => s.entries(from, to) };
    },
    probes: { find: () => { throw new Error("no"); }, create: () => { throw new Error("no"); }, drive: () => { throw new Error("no"); }, read: () => { throw new Error("no"); }, end: () => { throw new Error("no"); } },
  };
  const s = wb.createCase(input, human, { loop: "improve" });
  s.commit(() => [{ type: "improve.requested", actor: human, payload: { target: "investigation", case_type: "unknown-device", tasks: 2, candidates: 1, ...(repeats === 1 ? {} : { repeats }) } }]);
  const select = (env: StageEnv): void => { env.session.commit((st, ids) => {
    const out: EntryInput[] = [{
      type: "improve.selected", actor: ENGINE,
      payload: { target: "investigation", version: 1, loop_hash: "a".repeat(64), lock: blobOf(env.session, { lock: 1 }), case_type: "unknown-device", scale: SCALE, left_out: [] },
    }];
    tasks.forEach((t, i) => {
      const a = t.state.answers["1"]!;
      out.push({
        type: "improve.task", actor: ENGINE,
        payload: {
          task: `T${i + 1}`, case: t.id, origin: t.entries(0, 1)[0]!.hash, head: { seq: t.head().seq, hash: t.head().hash }, product: { n: 1, draft_hash: a.draft_hash },
          answer: { seq: a.seq, hash: a.hash }, marking: "TLP:GREEN", inputs: blobOf(env.session, { inputs: i }), record: blobOf(env.session, { record: i }),
        },
      });
    });
    out.push(
      {
        type: "builder.proposed", actor: proposer,
        payload: { change: ids.next("change"), title: "Clearer research", why: "fewer misses", root: "sample", files: [{ path: "skills/a.md", kind: "skill", id: "a", before: "4".repeat(64), after: "5".repeat(64) }], bundle: blobOf(env.session, { bundle: 1 }) },
      },
      { type: "improve.candidate", actor: ENGINE, payload: { candidate: "K1", change: "chg-1", status: "staged", loop_hash: "b".repeat(64), lock: blobOf(env.session, { staged: 1 }), reason: "" } },
    );
    const probes = ["base", "K1"].flatMap((c) => CLAIMS.flatMap((_, i) => idsOf(c, `T${i + 1}`, repeats).map((probe) => ({ probe, c, task: `T${i + 1}` }))));
    for (const { probe, c, task } of probes) {
      out.push({
        type: "probe.started", actor: ENGINE,
        payload: { probe, candidate: c, task, child: `CASE-${probe}`, origin: "0a".repeat(32), loop_hash: "e".repeat(64), input_hash: "0b".repeat(32), budgets: { lookups: 60, tokens: 300000 } },
      });
    }
    for (const { probe } of probes) {
      const o = outputs[probe]!;
      out.push({
        type: "probe.finished", actor: ENGINE,
        payload: {
          probe, child: `CASE-${probe}`, child_run: null, head: { seq: 5, hash: "5".repeat(64) }, outcome: o.outcome, reason: o.reason, draft_hash: o.draft_hash,
          output_hash: sha256Hex(canonical(o as unknown as Json)), output: blobOf(env.session, o as unknown as Json), lookups: 1, tokens: 10,
        },
      });
    }
    out.push({ type: "compose.chosen", actor: proposer, payload: { candidate: "K1", why: "fewer misses", contrasts: blobOf(env.session, { contrasts: 1 }) } });
    return out.map((e) => ({ ...e, run: st.run.id, stage: env.stage.id }));
  }); };
  const runners: Partial<Record<Role, StageRunner>> = {};
  for (const role of IMPROVE_ROLES) {
    runners[role] = role === "judge" ? judgeRunner : async (env) => {
      if (role === "select") select(env);
      return { kind: "finished", outcome: "pass", draft_hash: null, output: null, reason: null };
    };
  }
  const engine = Engine.open(s, { ...composed.deps, improve: host }, { runners });
  expect(engine.unusable).toBeNull();
  engine.start(human);
  await engine.advance();
  for (const t of [...tasks, s]) expect(t.state.skipped).toEqual([]);
  const scored = s.state.improve.scored!;
  return {
    answers: scored.answers.blob, scores: scored.scores.blob, summary: sha256Hex(canonical(scored.summary as unknown as Json)),
    verified: verifyScores(join(config.data_dir, "cases", s.id)),
  };
}

test("a slice 14 run of one repeat scores to the same answers blob, sheet blob and summary as before parts", async () => {
  const got = await run(1, {
    // base: T1 stated with the wrong likelihood and a near confidence (625), T2 missed; K1: T1 exact (1000), T2 matched at 750 with the confidence far
    "base/T1": outputOf([finding("f1", "alpha beta gamma delta", "unlikely", "moderate")]), "base/T2": outputOf([finding("f1", UNRELATED)]),
    "K1/T1": outputOf([finding("f1", "alpha beta gamma delta")]), "K1/T2": outputOf([finding("f1", "epsilon zeta eta", "unlikely", "high"), finding("f2", UNRELATED)]),
  });
  expect(got.verified).toEqual({ ok: true, scored: true, problem: null });
  expect(got).toEqual({ answers: "f54392ba639c8e73b986a979467b637dca8371d21f83564b3741e80350579007", scores: "9915d1cc36a4dca3a1352e2660e2acfd030ce92dcbbc11858e09ebe6bdf2e6c5", summary: "c9a5f17e6617b08a3abe98bb23b18fae147d5adb689e59aaf24faceeecd9283e", verified: got.verified });
});

test("a slice 14 run of three repeats scores to the same answers blob, sheet blob and summary as before parts", async () => {
  const got = await run(3, {
    "base/T1": outputOf([finding("f1", "alpha beta gamma delta", "unlikely", "moderate")]), "base/T1#2": outputOf([finding("f1", UNRELATED)]),
    "base/T1#3": outputOf([finding("f1", "alpha beta gamma delta")]),
    "base/T2": outputOf([finding("f1", UNRELATED)]), "base/T2#2": outputOf(null), "base/T2#3": outputOf([finding("f1", "epsilon zeta eta theta", "likely", "low")]),
    "K1/T1": outputOf([finding("f1", "alpha beta gamma delta")]), "K1/T1#2": outputOf([finding("f1", "alpha beta gamma delta", "likely", "low")]),
    "K1/T1#3": outputOf(null),
    "K1/T2": outputOf([finding("f1", "epsilon zeta eta", "unlikely", "high")]), "K1/T2#2": outputOf([finding("f1", "epsilon zeta eta theta", "unlikely", "moderate")]),
    "K1/T2#3": outputOf([finding("f1", UNRELATED)]),
  });
  expect(got.verified).toEqual({ ok: true, scored: true, problem: null });
  expect(got).toEqual({ answers: "f54392ba639c8e73b986a979467b637dca8371d21f83564b3741e80350579007", scores: "abfb45dd96b8df8b51e1686261773b9204960e9df0821ae12cb4ebc1a42e5451", summary: "091a9dd21e79f6472d00751cca2e50ae8a90cc2250d23983bcd60266600acee7", verified: got.verified });
});
