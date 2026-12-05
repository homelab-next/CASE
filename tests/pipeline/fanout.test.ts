import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SAMPLE_START, SAMPLE_WINDOW } from "../../scripts/make-sample-data";
import { compose } from "../../src/cli/compose";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { CaseSession } from "../../src/core/session";
import { fold } from "../../src/core/state";
import { verifyLinks } from "../../src/core/verify";
import type { CaseState } from "../../src/core/state";
import type { Entity } from "../../src/core/envelope";
import type { Actor, Card, Draft, Entry, Product } from "../../src/core/types";
import type { ChildLink } from "../../src/core/workbench";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { Engine } from "../../src/pipeline/engine";
import type { EngineDeps, StageRunner } from "../../src/pipeline/engine";
import type { ResolvedLoop } from "../../src/pipeline/loops";
import { stageFrom } from "../../src/pipeline/manifests";
import * as sub from "../../src/pipeline/subloop";
import { readChild } from "../../src/pipeline/subloop";
import type { ChildCases, ChildRef } from "../../src/pipeline/subloop";
import { sampleRoot } from "../helpers/sample-root";

const human: Actor = { kind: "human", id: "analyst" };
const ENGINE: Actor = { kind: "system", id: "engine" };
const SCRIPTED = { provider: "scripted", model: "sample-run", effort: null };

let dir: string;
let sample: ReturnType<typeof sampleRoot>;
let config: Config;
let wb: Workbench;
let composed: ReturnType<typeof compose>;
let host: Host;
const sessions: CaseSession[] = [];
const engines: Engine[] = [];

/** The test's host: ChildCases over the real workbench, one engine per child, as the hub keeps them. */
class Host implements ChildCases {
  readonly engines = new Map<string, Engine>();
  created = 0;
  afterCreate: (() => void) | null = null;
  constructor(private readonly deps: () => EngineDeps) {}
  engine(id: string): Engine {
    let e = this.engines.get(id);
    if (e === undefined) {
      const s = wb.session(id);
      if (!sessions.includes(s)) sessions.push(s);
      e = Engine.open(s, this.deps());
      engines.push(e);
      this.engines.set(id, e);
    }
    return e;
  }
  find(link: ChildLink): ReturnType<ChildCases["find"]> {
    const id = wb.findChild(link);
    return id === null ? null : { id, origin: wb.loadedOrigin(id)! };
  }
  create(input: Parameters<ChildCases["create"]>[0], link: ChildLink, cards: Card[]): ReturnType<ChildCases["create"]> {
    const s = wb.createCase(input, ENGINE, { loop: link.loop, link, cards });
    sessions.push(s);
    this.created += 1;
    this.afterCreate?.();
    return { id: s.id, origin: s.entries(0, 1)[0]!.hash };
  }
  async drive(ref: ChildRef, opts: { loop: ResolvedLoop }): Promise<ReturnType<Engine["summary"]>> {
    if (this.read(ref) === null) throw new Error(`${ref.id} is not the child`);
    const e = this.engine(ref.id);
    if (wb.session(ref.id).state.run.status === "none") e.start(ENGINE, { loop: opts.loop });
    return e.advance();
  }
  read(ref: ChildRef): ReturnType<ChildCases["read"]> {
    let s: CaseSession;
    try { s = wb.session(ref.id); } catch { return null; }
    return readChild(s, ref);
  }
}

const SCOPE = { id: "scope", title: "Scope", order: 2, runs: "loop", role: "subloop", loop: "investigation", edge: "async",
  inputs: { question: "case.question", observables: "case.observables", window: "case.window" }, returns: {},
  fan_out: { per: "entities", roles: ["affected", "actor"], cap: 3, question: "What did {value} do in the window?" }, on_pass: "collect", on_fail: null } as Record<string, Json>;
const COLLECT = { id: "collect", title: "Collect", order: 3, runs: "loop", role: "subloop", collect: "scope", returns: { cards: { as: "cards" } }, on_pass: null, on_fail: null } as Record<string, Json>;
const frameStage = (on_pass: string): Record<string, Json> => ({
  id: "frame", title: "Frame", order: 1, runs: "agent", role: "frame", tools: [], schema: "frame-output", model: SCRIPTED, on_pass, on_fail: null,
});
function writeLoop(id: string, stages: Record<string, Json>[]): void {
  mkdirSync(join(sample.root, "loops"), { recursive: true });
  writeFileSync(join(sample.root, "loops", `${id}.yaml`), JSON.stringify({
    kind: "loop", id, title: id, version: 1, profile: "investigation", entry: "frame", stages, outputs: { findings: { from: "findings" } },
  }));
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "stage-subloop-"));
  sample = sampleRoot(dir);
  const base = loadConfig({ env: {}, home: dir, repoRoot: dir });
  config = {
    ...base, data_dir: join(dir, "wb"), roots: [{ path: sample.root, trusted: true, credentials: [] }], research: { parallel: 1 },
    loops: { ...base.loops, store: join(dir, "wb", "loops"), imports: join(dir, "wb", "imported") },
  };
  // the parent loop: Frame, then a stage that runs the investigation loop as a child case
  writeLoop("triage", [frameStage("scope"), SCOPE, COLLECT]);
  wb = Workbench.open(config.data_dir, { onError: () => {} });
  composed = compose(config, wb);
  host = new Host(() => ({ ...composed.deps, children: host }));
  sessions.length = 0;
  engines.length = 0;
});
afterEach(() => {
  for (const s of sessions) if (s.open) expect(s.state.skipped).toEqual([]);
  for (const e of engines) e.close();
  try { composed.close(); } catch { /* closed */ }
  try { wb.close(); } catch { /* closed */ }
  sample.close();
  rmSync(dir, { recursive: true, force: true });
});

const passFrame: StageRunner = async () => ({ kind: "finished", outcome: "pass", draft_hash: null, output: null, reason: null });
const input = { title: "Sample", asked: "Who is behind the traffic to 198.51.100.77?", why: "test", starting: [SAMPLE_START], window: SAMPLE_WINDOW, objective: "sample-objective", marking: "TLP:GREEN" as const };

const child = (id = "CASE-2"): CaseSession => wb.session(id);
const childEngine = (id = "CASE-2"): Engine => host.engine(id);
const ofType = <T extends Entry["type"]>(s: CaseSession, type: T): Extract<Entry, { type: T }>[] => s.entries().filter((e): e is Extract<Entry, { type: T }> => e.type === type);
const GATES = new Set(["gate.passed", "plan.accepted", "product.published"]);
/** The commits a session makes from now on, as the entries of each. */
function commitsOf(s: CaseSession): Entry[][] {
  const calls: Entry[][] = [];
  const commit = s.commit.bind(s);
  s.commit = ((fn: Parameters<CaseSession["commit"]>[0]) => {
    const written = commit(fn);
    calls.push([...written]);
    return written;
  }) as CaseSession["commit"];
  return calls;
}
/** Makes the session's next commit that would write an entry of `type` throw, once: a process stopped at that commit. */
function failOnce(s: CaseSession, type: Entry["type"]): void {
  const commit = s.commit.bind(s);
  let armed = true;
  s.commit = ((fn: Parameters<CaseSession["commit"]>[0]) => commit((state, ids) => {
    const out = fn(state, ids);
    if (armed && out.some((x) => x.type === type)) {
      armed = false;
      throw new Error("the process stopped");
    }
    return out;
  })) as CaseSession["commit"];
}
/** The child accepts its plan and its product, each by the person, with childSettled on the parent after each. */
async function carryChild(parent: Engine, id = "CASE-2"): Promise<void> {
  const ce = childEngine(id);
  ce.acceptPlan({ budgets: { s3: 1 }, actor: human });
  expect((await ce.advance()).waiting).toBe("publish");
  await parent.childSettled(id);
  ce.approve({ actor: human });
  expect((await ce.advance()).outcome).toBe("published");
  await parent.childSettled(id);
}


const ent = (role: Entity["role"], value: string): Entity => ({ role, type: "address", value, cites: ["c1"] });
const ENTITIES: Entity[] = [ent("affected", "192.0.2.1"), ent("actor", "192.0.2.2"), ent("context", "192.0.2.3"), ent("affected", "192.0.2.4"), ent("affected", "192.0.2.5")];
const productOf = (entities: Entity[]): Product => ({
  objective: "o", question: "q", marking: "TLP:GREEN", summary: "s", key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "a", sources: [], assumptions: [], change: "", entities,
});
const draftOf = (p: Product): Draft => ({ n: 1, hash: sha256Hex(canonical(p as unknown as Json)), author: ENGINE, product: p, reason: "r" });

/** Frame passes after writing a draft with these entities: what the fan-out reads. */
const frameWith = (entities: Entity[]): StageRunner => async (env) => {
  const d = draftOf(productOf(entities));
  env.session.commit((s) => [{ type: "draft.revised", actor: ENGINE, payload: { draft: d }, run: s.run.id, stage: "frame" }]);
  return { kind: "finished", outcome: "pass", draft_hash: null, output: null, reason: null };
};
async function startParent(entities: Entity[] = ENTITIES.filter((e) => e.role !== "context")): Promise<{ s: CaseSession; e: Engine }> {
  const s = wb.createCase(input, human, { loop: "triage" });
  sessions.push(s);
  const e = Engine.open(s, { ...composed.deps, children: host }, { runners: { frame: frameWith(entities) } });
  engines.push(e);
  e.start(human);
  await e.advance();
  return { s, e };
}
const ENTITIES_4 = [ent("affected", "192.0.2.1"), ent("affected", "192.0.2.2"), ent("affected", "192.0.2.3"), ent("affected", "192.0.2.4")];

// ---- the pure part

test("fanItems takes the entities of the latest draft in product order, only the roles asked for, deduplicated, and splits at the cap with the offered count", () => {
  const d = draftOf(productOf([...ENTITIES, ent("affected", "192.0.2.1")]));
  const state = { ...fold([]), drafts: [d] } as unknown as CaseState;
  const spec = { loop: "investigation", inputs: {}, returns: {}, edge: "async" as const, fan_out: { per: "entities" as const, roles: ["affected", "actor"], cap: 3 } };
  const got = sub.fanItems(state, spec);
  expect(got.offered).toBe(4);
  expect(got.items.map((i) => i.text.value)).toEqual(["192.0.2.1", "192.0.2.2", "192.0.2.4"]);
  expect(got.capped.map((i) => i.text.value)).toEqual(["192.0.2.5"]);
  const all = sub.fanItems(state, { ...spec, fan_out: { per: "entities" as const, cap: 16 } });
  expect(all.offered).toBe(5);
  expect(all.capped).toEqual([]);
});

test("fanItems fans out over the product the case was handed when it has no draft of its own, and over its own draft once it has one", () => {
  const spec = { loop: "investigation", inputs: {}, returns: {}, edge: "async" as const, fan_out: { per: "entities" as const, roles: ["affected"], cap: 2 } };
  const none = { ...fold([]), drafts: [] } as unknown as CaseState;
  const handed = productOf(ENTITIES);
  expect(() => sub.fanItems(none, spec)).toThrow(/no draft/);
  expect(sub.fanItems(none, spec, handed).items.map((i) => i.text.value)).toEqual(["192.0.2.1", "192.0.2.4"]);
  const own = { ...fold([]), drafts: [draftOf(productOf([ent("affected", "192.0.2.9")]))] } as unknown as CaseState;
  expect(sub.fanItems(own, spec, handed).items.map((i) => i.text.value)).toEqual(["192.0.2.9"]);
});

// ---- manifests and caps

test("edge, fan_out and collect belong to a sub-loop stage: async and collect need role subloop, fan_out needs edge async, collect names an earlier async stage, cap is 1 or more", () => {
  const ok = stageFrom({ ...SCOPE, kind: "stage" }, "h", "t", true);
  expect(typeof ok).toBe("object");
  expect(stageFrom({ ...SCOPE, kind: "stage", role: "research" }, "h", "t", true)).toMatch(/subloop/);
  expect(stageFrom({ ...SCOPE, kind: "stage", edge: "child" }, "h", "t", true)).toMatch(/fan_out/);
  expect(stageFrom({ ...SCOPE, kind: "stage", fan_out: { per: "entities", cap: 0 } }, "h", "t", true)).toMatch(/cap/);
  expect(stageFrom({ ...SCOPE, kind: "stage", returns: { cards: { as: "cards" } } }, "h", "t", true)).toMatch(/returns nothing/);
  expect(typeof stageFrom({ ...COLLECT, kind: "stage" }, "h", "t", true)).toBe("object");
  expect(stageFrom({ ...COLLECT, kind: "stage", loop: "investigation" }, "h", "t", true)).toMatch(/collect/);
});

test("a collect naming a stage that is not async, a later stage, or no stage is a loop problem", () => {
  writeLoop("triage", [frameStage("scope"), { ...SCOPE, edge: "child", fan_out: undefined as unknown as Json }, COLLECT]);
  composed.reload();
  expect(composed.deps.loops!.current("triage")).toBeNull();
  expect(composed.deps.loops!.problems("triage").join(" ")).toMatch(/collect.*"scope".*async/);
});

test("a fan-out cap over loops.max_fan_out is a loop problem (default 16; 17 refused), and 17 is accepted with loops.max_fan_out 32", () => {
  writeLoop("triage", [frameStage("scope"), { ...SCOPE, fan_out: { per: "entities", cap: 17 } }, COLLECT]);
  composed.reload();
  expect(composed.deps.loops!.current("triage")).toBeNull();
  expect(composed.deps.loops!.problems("triage").join(" ")).toMatch(/cap 17.*loops\.max_fan_out, which is 16/);
  composed.close();
  composed = compose({ ...config, loops: { ...config.loops, max_fan_out: 32 } }, wb);
  expect(composed.deps.loops!.problems("triage")).toEqual([]);
  expect(composed.deps.loops!.current("triage")).not.toBeNull();
});

// ---- the runner

test("an async stage over four entities with cap 3 starts three children in slots 0 to 2 with the templated question, records the fourth as capped, and passes; the collect stage holds on the first", async () => {
  const { s } = await startParent(ENTITIES_4);
  const started = ofType(s, "subloop.started");
  expect(started.map((x) => [x.payload.slot, x.payload.child, x.payload.stage])).toEqual([[0, "CASE-2", "scope"], [1, "CASE-3", "scope"], [2, "CASE-4", "scope"]]);
  expect(new Set(started.map((x) => x.payload.input_hash)).size).toBe(3);
  expect(child("CASE-3").state.meta!.asked).toBe("What did 192.0.2.2 do in the window?");
  expect(child("CASE-3").state.meta!.starting).toEqual([{ type: "address", value: "192.0.2.2" }]);
  expect(wb.listCases()).toHaveLength(4);
  for (const id of ["CASE-2", "CASE-3", "CASE-4"]) expect(child(id).state.run).toMatchObject({ status: "waiting", waiting: "plan" });
  const done = ofType(s, "stage.finished").find((x) => x.payload.stage === "scope")!;
  expect(done.payload.outcome).toBe("pass");
  expect(JSON.parse(s.blobs.text((done.payload.output as { blob: string }).blob))).toMatchObject({ offered: 4, started: 3, capped: 1 });
  expect(s.state.loop).toMatchObject({ child_count: 0, fan_count: 3 });
  expect(s.state.run).toMatchObject({ status: "paused", hold: { kind: "child", stage: "collect", child: "CASE-2" } });
  expect(s.entries().some((x) => x.type === "gate.passed" || x.type === "plan.accepted")).toBe(false);
});

test("the collect stage holds on one child at a time in slot order, then records each subloop.finished with its slot and the returned cards in one commit", async () => {
  const { s, e } = await startParent(ENTITIES_4);
  const commits = commitsOf(s);
  await carryChild(e, "CASE-2");
  expect(s.state.run.hold).toEqual({ kind: "child", stage: "collect", child: "CASE-3" });
  expect(ofType(s, "subloop.finished")).toHaveLength(0);
  await carryChild(e, "CASE-3");
  expect(s.state.run.hold).toEqual({ kind: "child", stage: "collect", child: "CASE-4" });
  await carryChild(e, "CASE-4");
  const fin = ofType(s, "subloop.finished");
  expect(fin.map((x) => [x.payload.slot, x.payload.child])).toEqual([[0, "CASE-2"], [1, "CASE-3"], [2, "CASE-4"]]);
  const one = commits.filter((c) => c.some((x) => x.type === "subloop.finished"));
  expect(one).toHaveLength(1);
  expect(one[0]!.filter((x) => x.type === "subloop.finished")).toHaveLength(3);
  expect(one[0]!.filter((x) => x.type === "card.created").length).toBe(fin.flatMap((x) => x.payload.cards).length);
  expect(fin.flatMap((x) => x.payload.cards).length).toBeGreaterThan(0);
  expect(s.state.run).toMatchObject({ status: "finished", outcome: "completed" });
  expect(s.state.run.stages.find((x) => x.id === "collect")!.status).toBe("passed");
  // replay == live
  const again = fold(s.entries());
  expect(again.skipped).toEqual([]);
  expect(again.loop).toEqual(s.state.loop);
  expect(wb.listCases()).toHaveLength(4);
});

test("a stop between two starts: the rerun adopts the first two children and the child already made for the third, and makes no duplicate", async () => {
  const s = wb.createCase(input, human, { loop: "triage" });
  sessions.push(s);
  let seen = 0;
  const commit = s.commit.bind(s);
  s.commit = ((fn: Parameters<CaseSession["commit"]>[0]) => commit((state, ids) => {
    const out = fn(state, ids);
    if (out.some((x) => x.type === "subloop.started")) { seen += 1; if (seen === 3) throw new Error("the process stopped"); }
    return out;
  })) as CaseSession["commit"];
  const e = Engine.open(s, { ...composed.deps, children: host }, { runners: { frame: frameWith(ENTITIES_4) } });
  engines.push(e);
  e.start(human);
  await e.advance();
  expect(ofType(s, "subloop.started")).toHaveLength(2);
  expect(s.state.run.pause_reason).toMatch(/the process stopped/);
  expect(wb.listCases()).toHaveLength(4);
  await e.resume(human);
  expect(ofType(s, "subloop.started").map((x) => [x.payload.slot, x.payload.child])).toEqual([[0, "CASE-2"], [1, "CASE-3"], [2, "CASE-4"]]);
  expect(host.created).toBe(3);
  expect(wb.listCases()).toHaveLength(4);
});

test("a pause stops the fan-out: the child being made is recorded, no further child is made or driven, and a resume makes the rest", async () => {
  const s = wb.createCase(input, human, { loop: "triage" });
  sessions.push(s);
  const e = Engine.open(s, { ...composed.deps, children: host }, { runners: { frame: frameWith(ENTITIES_4) } });
  engines.push(e);
  host.afterCreate = () => { host.afterCreate = null; e.pause(human); };
  e.start(human);
  await e.advance();
  expect(s.state.run).toMatchObject({ status: "paused", pause_reason: "paused by analyst" });
  expect(ofType(s, "subloop.started")).toHaveLength(1);
  expect(wb.listCases()).toHaveLength(2);
  expect(ofType(child("CASE-2"), "model.request")).toEqual([]);
  expect(child("CASE-2").state.run.status).toBe("none");
  await e.resume(human);
  expect(ofType(s, "subloop.started").map((x) => [x.payload.slot, x.payload.child])).toEqual([[0, "CASE-2"], [1, "CASE-3"], [2, "CASE-4"]]);
  expect(host.created).toBe(3);
});

test("a stopped child fails the collect stage with the child's reason once every child has ended, the finishes recorded", async () => {
  const { s, e } = await startParent(ENTITIES_4);
  await carryChild(e, "CASE-2");
  await carryChild(e, "CASE-4");
  childEngine("CASE-3").stop(human, "the host was already reimaged");
  await e.childSettled("CASE-3");
  const st = s.state.run.stages.find((x) => x.id === "collect")!;
  expect(st.status).toBe("failed");
  expect(st.last_reason).toContain("the host was already reimaged");
  expect(ofType(s, "subloop.finished").map((x) => [x.payload.slot, x.payload.outcome])).toEqual([[0, "published"], [1, "stopped"], [2, "published"]]);
  expect(s.state.run.status).toBe("paused");
});

test("a collect run again after it finished returns the recorded result and writes nothing", async () => {
  const { s, e } = await startParent(ENTITIES_4);
  for (const id of ["CASE-2", "CASE-3", "CASE-4"]) await carryChild(e, id);
  const n = s.entries().length;
  const stage = composed.deps.loops!.current("triage")!.pipeline.stages.find((x) => x.id === "collect")!;
  const { subloopRunner } = await import("../../src/pipeline/stages/subloop");
  const end = await subloopRunner({ session: s, deps: { ...composed.deps, children: host }, stage, attempt: 1, onNeedsBudget: async () => null });
  expect(end).toMatchObject({ kind: "finished", outcome: "pass" });
  expect(s.entries()).toHaveLength(n);
});

test("a fan-out over no matching entity starts nothing and passes with offered 0", async () => {
  const { s } = await startParent([ent("context", "192.0.2.9")]);
  expect(ofType(s, "subloop.started")).toHaveLength(0);
  expect(wb.listCases()).toHaveLength(1);
  expect(s.state.run.status).toBe("finished");
});

test("verify reads each slotted start and finish as one link line, all matching", async () => {
  const { s, e } = await startParent(ENTITIES_4);
  for (const id of ["CASE-2", "CASE-3", "CASE-4"]) await carryChild(e, id);
  const cases = join(config.data_dir, "cases");
  const report = verifyLinks(join(cases, s.id), cases);
  expect(report.ok).toBe(true);
  expect(report.links.map((l) => [l.key.endsWith("/0") || l.key.endsWith("/1") || l.key.endsWith("/2"), l.status])).toEqual([[true, "matches"], [true, "matches"], [true, "matches"]]);
});
