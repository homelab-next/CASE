// CTI flow, task 5: a loop with flow.lessons structured asks the lessons only when code finds a reason, takes {root_cause, contributing_factors, lesson, fix} within caps, renders it into the lesson text, and a person still accepts.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadProfile } from "../../src/agents/context";
import { Providers } from "../../src/agents/providers";
import { ScriptedProvider } from "../../src/agents/providers/scripted";
import type { Json } from "../../src/core/canonical";
import { canonical } from "../../src/core/canonical";
import { BlobStore } from "../../src/core/blobs";
import { flowProblem } from "../../src/core/flow";
import { sha256Hex } from "../../src/core/hash";
import { draftProblem, lessonHash, shared } from "../../src/core/lessons";
import { explainProblem, gapsRecorded, lessonReasons, renderLesson, structuredProblem } from "../../src/core/lessons-structured";
import type { CaseSession } from "../../src/core/session";
import { latestDraft } from "../../src/core/state";
import type { Actor, Entry, Product } from "../../src/core/types";
import { verifyLessonRuns } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Registry } from "../../src/modules/registry";
import { loadRegistry } from "../../src/modules/registry-record";
import { Engine } from "../../src/pipeline/engine";
import type { EngineDeps, StageEnd, StageRunner } from "../../src/pipeline/engine";
import { loadPipeline } from "../../src/pipeline/manifests";
import type { Role } from "../../src/pipeline/manifests";
import { storeHost } from "../../src/pipeline/memory";
import { feedbackRunner } from "../../src/pipeline/stages/feedback";
import { publishRunner } from "../../src/pipeline/stages/publish";
import { EntryBuilder } from "../helpers/entries";
import { LAYOUT } from "../helpers/lite-rig";
import { sampleRoot } from "../helpers/sample-root";
import { readEntries, rewrite } from "../helpers/signed-case";
import { PLAN, START, WINDOW, person } from "../helpers/tools-fixture";

const GOOD = { root_cause: "The lease table was read last.", contributing_factors: ["No procedure names it."], lesson: "Read the lease table first.", fix: "Add it as the first step of the plan." };
const x = (n: number): string => "x".repeat(n);
const OLD_HASH = "c0d93ef08cd461d5549c80df2eeb3b6f9a298f6b95fea4704d5c7b17681c1e49";

test("the structured answer: each cap at the cap and one over, exact shape", () => {
  expect(structuredProblem(GOOD)).toBeNull();
  expect(structuredProblem({ ...GOOD, root_cause: x(300) })).toBeNull();
  expect(structuredProblem({ ...GOOD, root_cause: x(301) })).toBe("a lesson's root_cause is text of 1 to 300 characters");
  expect(structuredProblem({ ...GOOD, lesson: x(200) })).toBeNull();
  expect(structuredProblem({ ...GOOD, lesson: x(201) })).toBe("a lesson's lesson is text of 1 to 200 characters");
  expect(structuredProblem({ ...GOOD, fix: x(300) })).toBeNull();
  expect(structuredProblem({ ...GOOD, fix: x(301) })).toBe("a lesson's fix is text of 1 to 300 characters");
  expect(structuredProblem({ ...GOOD, contributing_factors: [] })).toBeNull();
  expect(structuredProblem({ ...GOOD, contributing_factors: Array(4).fill(x(200)) })).toBeNull();
  expect(structuredProblem({ ...GOOD, contributing_factors: Array(5).fill("a") })).toBe("a lesson has at most 4 contributing factors");
  expect(structuredProblem({ ...GOOD, contributing_factors: [x(201)] })).toBe("a lesson's contributing factor is text of 1 to 200 characters");
  expect(structuredProblem({ ...GOOD, root_cause: "" })).toBe("a lesson's root_cause is text of 1 to 300 characters");
  expect(structuredProblem({ ...GOOD, Fix: "x" })).toBe('a structured lesson has the unknown key "Fix"');
  expect(structuredProblem({ ...GOOD, contributing_factors: "a" })).toBe("a lesson's contributing_factors is a list");
  expect(structuredProblem({ ...GOOD, fix: "a\nLesson: b" })).toBe("a lesson's fix is one line, with no control characters");
  // each part at its cap is more than a lesson's text holds: refused, never cut
  expect(structuredProblem({ root_cause: x(300), contributing_factors: Array(4).fill(x(200)), lesson: x(200), fix: x(300) })).toBe("the lesson's rendered text is over 1200 characters");
});

test("code renders it into the lesson text, which is a lesson draft's", () => {
  const text = renderLesson(GOOD);
  expect(text).toBe("Root cause: The lease table was read last.\nContributing factors:\n- No procedure names it.\nLesson: Read the lease table first.\nFix: Add it as the first step of the plan.");
  expect(renderLesson({ ...GOOD, contributing_factors: [] })).toBe("Root cause: The lease table was read last.\nLesson: Read the lease table first.\nFix: Add it as the first step of the plan.");
  expect(draftProblem({ case_type: "unknown-device", title: "t", text, triggers: [], marking: "TLP:GREEN", supersedes: null })).toBeNull();
});

test("an explanation of a measure with no gap is refused", () => {
  const gaps = [{ measure: "send_backs" }];
  expect(explainProblem(undefined, gaps)).toBeNull();
  expect(explainProblem("send_backs", gaps)).toBeNull();
  expect(explainProblem("checks_failed", gaps)).toBe('it explains the measure "checks_failed", for which code listed no gap');
  expect(explainProblem("Send_backs", gaps)).toBe('it explains the measure "Send_backs", for which code listed no gap');
});

test("each reason is found alone; a clean run has none", () => {
  const sys: Actor = { kind: "system", id: "engine" };
  const human: Actor = { kind: "human", id: "analyst" };
  const run = (add: (b: EntryBuilder) => void): string[] => {
    const b = new EntryBuilder();
    b.add("run.started", { run: "run-0", pipeline: "p", pipeline_hash: "h", stages: [] });
    b.add("stage.sent_back", { from: "a", to: "b", reason: "r", count: 1 });
    b.add("run.started", { run: "run-1", pipeline: "p", pipeline_hash: "h", stages: [] });
    b.add("feedback.recorded", { measure: "send_backs", kind: "mop", value: 0, note: "times work was sent back" });
    add(b);
    return lessonReasons(b.entries, { queries_run: 2 });
  };
  expect(run(() => {})).toEqual([]);
  const three = (b: EntryBuilder): void => { for (const q of ["q1", "q2", "q3"]) b.add("query.issued", { query: q } as never); };
  expect(run((b) => { three(b); b.add("feedback.recorded", { measure: "queries_run", kind: "mop", value: 3, note: "q; queries_run 3 vs target 2" }, { actor: { kind: "system", id: "feedback" } }); })).toEqual(["a measure missed its target"]);
  // a row's own figure makes no gap: the ledger holds no query
  expect(run((b) => b.add("feedback.recorded", { measure: "queries_run", kind: "mop", value: 999, note: "q; queries_run 999 vs target 2" }, { actor: { kind: "system", id: "feedback" } }))).toEqual([]);
  expect(run((b) => b.add("stage.sent_back", { from: "checks", to: "assemble", reason: "r", count: 1 }, { actor: sys }))).toEqual(["work was sent back"]);
  expect(run((b) => b.add("challenge.raised", { challenge: { severity: "must_address" } } as never))).toEqual(["a blocking challenge was raised"]);
  expect(run((b) => b.add("challenge.raised", { challenge: { severity: "consider" } } as never))).toEqual([]);
  expect(run((b) => b.add("publish.rejected", { draft_hash: "d", reason: "r", stop: false }, { actor: human }))).toEqual(["a person rejected"]);
  expect(run((b) => b.add("plan.denied", { plan: "p", reason: "r" }, { actor: human }))).toEqual(["a person rejected"]);
  expect(run((b) => b.add("publish.validated" as never, { ok: false, problems: ["p"] } as never))).toEqual(["the validation failed"]);
  expect(run((b) => b.add("publish.validated" as never, { ok: true, problems: [] } as never))).toEqual([]);
});

test("a lesson written the old way hashes as before", () => {
  expect(lessonHash({ case_type: "unknown-device", title: "Read the lease table first", text: "The lobby lease table names a device before the flows do.", triggers: [{ observable: "address" }], marking: "TLP:GREEN", supersedes: null })).toBe(OLD_HASH);
});

test("flow.lessons is exactly structured", () => {
  expect(flowProblem({ lessons: "structured" }, ["frame"], "frame")).toEqual({ flow: { lessons: "structured" } } as never);
  expect(flowProblem({ lessons: "Structured" }, ["frame"], "frame")).toBe('the loop\'s flow.lessons is "Structured"; it is structured or left out');
});

// ---- the engine: the call is made only with a reason

let dir: string;
let n = 0;
let sample: ReturnType<typeof sampleRoot>;
let registry: Registry;
let wb: Workbench;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "lessons-structured-"));
  sample = sampleRoot(dir);
  mkdirSync(join(sample.root, "context", "schemas"), { recursive: true });
  const schema = join(LAYOUT, "context", "schemas", "lessons-structured-output.yaml");
  try { writeFileSync(join(sample.root, "context", "schemas", "lessons-structured-output.yaml"), readFileSync(schema)); } catch { /* not written yet */ }
  const profile = join(sample.root, "context", "profile.yaml");
  writeFileSync(profile, `${readFileSync(profile, "utf8")}  feedback:\n    agent: reviewer\n    persona: evaluator\n    goal: Say what went wrong and what would fix it.\n`);
  const objective = join(sample.root, "context", "objective.yaml");
  writeFileSync(objective, readFileSync(objective, "utf8").replace(/measures:[\s\S]*$/, "measures:\n  - { id: queries_run, kind: mop, title: Queries, target: 20 }\n  - { id: send_backs, kind: mop, title: Send-backs, target: 0 }\n"));
  registry = loadRegistry([{ path: sample.root, trusted: true, credentials: [] }]);
  wb = Workbench.open(join(dir, "wb"), { onError: () => {} });
});
afterEach(() => {
  try { wb.close(); } catch { /* closed */ }
  sample.close();
  rmSync(dir, { recursive: true, force: true });
});

const TYPES = [{ id: "unknown-device", title: "Unknown device", about: "A device that no inventory names." }];
const planner: Actor = { kind: "agent", id: "planner", stage: "plan", profile: "investigation", model: "m", effort: null, where: "machine" };
const PASS: Extract<StageEnd, { kind: "finished" }> = { kind: "finished", outcome: "pass", draft_hash: null, output: null, reason: null };
const product: Product = { objective: "o", question: "q", marking: "TLP:GREEN", summary: "s", key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "", sources: [], assumptions: [], change: "c" };

async function run(lessons: Record<string, unknown>[], before: (s: CaseSession) => void = () => {}) {
  const s = wb.createCase({ title: "t", asked: "Who is behind 198.51.100.77?", why: "w", starting: [{ type: "address", value: START }], window: WINDOW, objective: "sample-objective", marking: "TLP:GREEN" }, person, { type: "unknown-device" });
  const { pipeline } = loadPipeline(registry);
  const stages = pipeline!.stages.map((st) => (st.role !== "feedback" ? st : { ...st, runs: "agent" as const, schema: "lessons-structured-output", tools: [] as never[], model: { provider: "scripted", model: "feedback-m", effort: null } }));
  const deps: EngineDeps = {
    config: loadConfig({ env: {}, home: dir, repoRoot: dir }), registry, runner: sample.deps, seeker: sample.seeker,
    providers: new Providers([new ScriptedProvider({ id: "scripted", scripts: [
      { id: "sample-run", turns: [{ actor: "publisher", reply: { content: JSON.stringify({ title: "T", note: "" }) } }] },
      { id: "feedback-m", turns: [{ actor: "reviewer", reply: { content: JSON.stringify({ lessons }) } }] },
    ] })]),
    pipeline: { ...pipeline!, stages, flow: { caps: {}, edges: {}, lessons: "structured" } as never }, profile: loadProfile(registry, "investigation"), case_types: TYPES,
  };
  deps.memory = storeHost(() => wb.memory, { secrets: () => [], case_types: () => TYPES.map((t) => t.id), observables: () => registry.types().map((t) => t.id) });
  const pass = (): StageEnd => ({ ...PASS, draft_hash: latestDraft(s.state)?.hash ?? null });
  const lock = s.blobs.put(JSON.stringify({ loop: "l", items: [], lessons_stage: "feedback", objective_targets: { queries_run: 20, send_backs: 0 } }));
  s.commit(() => [{ type: "loop.bound", actor: person, payload: { loop: "investigation", version: 1, hash: "b".repeat(64), lock } }]);
  const runners: Partial<Record<Role, StageRunner>> = {
    frame: async () => PASS,
    plan: async () => { s.commit((_st, ids) => [{ type: "plan.proposed", actor: planner, payload: { plan: PLAN(ids.next("plan")) } }]); return PASS; },
    research: async () => PASS,
    assemble: async () => {
      const hash = sha256Hex(canonical(product as unknown as Json));
      s.commit((st) => [{ type: "draft.revised", actor: planner, payload: { draft: { n: st.drafts.length + 1, hash, author: planner, product, reason: "r" } } }]);
      return { ...PASS, draft_hash: hash };
    },
    checks: async () => pass(), evaluate: async () => pass(), challenge: async () => pass(), publish: publishRunner, feedback: feedbackRunner,
  };
  const engine = new Engine(s, deps, { runners });
  engine.start(person);
  await engine.advance();
  s.commit(() => [{ type: "plan.accepted", actor: person, payload: { plan: s.state.plan.current!.id, steps: ["s1"], budgets: {} } }, { type: "gate.passed", actor: person, payload: { gate: "plan" } }]);
  await engine.advance();
  before(s);
  engine.approve({ actor: person });
  expect(await engine.advance()).toMatchObject({ status: "finished", outcome: "published" });
  const requests = s.entries().filter((e) => e.type === "model.request" && e.stage === "feedback");
  const end = s.entries().filter((e): e is Extract<Entry, { type: "stage.finished" }> => e.type === "stage.finished" && e.payload.stage === "feedback").at(-1)!;
  const output = end.payload.output === null ? null : JSON.parse(s.blobs.text(end.payload.output.blob)) as { reasons?: string[]; lessons?: Record<string, unknown>[]; dropped?: { why: string }[] };
  return { s, requests, end, output };
}
const answer = (over: Record<string, unknown> = {}) => ({ title: "Read the lease table first", triggers: [{ observable: "address" }], ...GOOD, ...over });
const sentBack = (s: CaseSession): void => { s.commit((st) => [{ type: "stage.sent_back", actor: { kind: "system", id: "engine" }, run: st.run.id, payload: { from: "checks", to: "assemble", reason: "r", count: 1 } }]); };

test("a clean case asks no model, and says why", async () => {
  const r = await run([answer()]);
  expect(r.requests).toHaveLength(0);
  expect(r.end.payload.reason).toBe("no lessons were asked: this run has no gap, send-back, blocking challenge, rejection or failed validation");
  expect(wb.memory.state.order).toEqual([]);
});

test("with a reason the answer is rendered, filed as a proposal and not accepted; an explanation with no gap is dropped", async () => {
  const r = await run([answer({ measure: "send_backs" }), answer({ title: "Other", measure: "queries_run" }), answer({ title: "Long", fix: x(301) })], sentBack);
  expect(r.requests).toHaveLength(1);
  expect(r.output?.reasons).toEqual(["a measure missed its target", "work was sent back"]);
  expect(r.output?.lessons?.map((l) => [l.title, l.measure])).toEqual([["Read the lease table first", "send_backs"]]);
  expect(r.output?.dropped?.map((d) => d.why)).toEqual(['it explains the measure "queries_run", for which code listed no gap', "a lesson's fix is text of 1 to 300 characters"]);
  const filed = wb.memory.state.order.map((id) => wb.memory.state.lessons[id]!);
  expect(filed.map((l) => [l.status, l.text])).toEqual([["proposed", renderLesson(GOOD)]]);
  expect(shared(wb.memory.state)).toEqual([]);
  expect(verifyLessonRuns(bound(r.s.dir, (es) => es))).toEqual({ ok: true, checked: true, problems: [] });
});

/** A copy of a case, edited and re-chained. */
function bound(caseDir: string, edit: (es: Entry[], blobs: BlobStore) => Entry[]): string {
  const d = join(dir, `copy-${n++}`);
  cpSync(caseDir, d, { recursive: true });
  const blobs = new BlobStore(join(d, "blobs"));
  rewrite(d, (es) => edit(es, blobs));
  return d;
}

test("verify names a call made with no reason, reasons that are not the run's, and an explained measure with no gap", async () => {
  const r = await run([answer({ measure: "send_backs" })], sentBack);
  const at = (edit: (es: Entry[], blobs: BlobStore) => Entry[]): string[] => verifyLessonRuns(bound(r.s.dir, edit)).problems;
  const output = (change: (o: Record<string, never>) => unknown) => (es: Entry[], blobs: BlobStore): Entry[] => es.map((e) => (e.type === "stage.finished" && e.payload.stage === "feedback"
    ? ({ ...e, payload: { ...e.payload, output: blobs.put(JSON.stringify(change(JSON.parse(blobs.text(e.payload.output!.blob))))) } } as Entry) : e));
  expect(at((es) => es.filter((e) => e.type !== "stage.sent_back" && !(e.type === "feedback.recorded" && e.payload.measure === "send_backs"))).join("\n")).toContain("the lessons were asked in a run with no gap, send-back, blocking challenge, rejection or failed validation");
  expect(at(output((o) => ({ ...(o as object), reasons: ["a person rejected"] }))).join("\n")).toContain("its reasons (a person rejected) are not the run's");
  expect(at(output((o) => ({ ...(o as object), lessons: [{ lesson: "LESSON-1", title: "t", fresh: true, measure: "queries_run" }] }))).join("\n")).toContain('it explains the measure "queries_run", for which code listed no gap');
});

test("a forged measure row makes no gap, and verify names the value or the target that differs", async () => {
  const r = await run([answer({ measure: "send_backs" })], sentBack);
  const targets = { queries_run: 20, send_backs: 0 };
  const mop = (change: (p: { measure: string; value: unknown; note: string }) => object) => (es: Entry[]): Entry[] => es.map((e) => (e.type === "feedback.recorded" && e.payload.measure === "queries_run" ? ({ ...e, payload: change(e.payload) } as unknown as Entry) : e));
  const forgedValue = bound(r.s.dir, mop((p) => ({ ...p, value: 999, note: "queries issued in this run; queries_run 999 vs target 20" })));
  expect(gapsRecorded(readEntries(forgedValue), targets).map((g) => g.sentence)).toEqual(["send_backs 1 vs target 0"]);
  expect(verifyLessonRuns(forgedValue).problems.join("\n")).toContain("records the measure queries_run as 999, and the ledger makes it 0");
  const forgedTarget = bound(r.s.dir, mop((p) => ({ ...p, note: "queries issued in this run; queries_run 0 vs target -1" })));
  expect(verifyLessonRuns(forgedTarget).problems.join("\n")).toContain("its note of the measure queries_run is not the one the ledger and the bound objective's target make");
});
