// CTI flow, task 5: the two variants of the flow are data. They resolve, run to the publish gate on the scripted provider, and no earlier intake-triage file moved.
import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SAMPLE_START, SAMPLE_WINDOW } from "../../scripts/make-sample-data";
import { Providers } from "../../src/agents/providers";
import { ScriptedProvider } from "../../src/agents/providers/scripted";
import type { ScriptReply } from "../../src/agents/providers/scripted";
import { compose } from "../../src/cli/compose";
import { sha256Hex } from "../../src/core/hash";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import { Engine } from "../../src/pipeline/engine";
import { planFirstOf } from "../../src/pipeline/loops";
import { loopPlanProblem } from "../../src/pipeline/plans";
import { writeLoopFile } from "../helpers/loop-files";
import { human, layoutRoot, LAYOUT, liteRig, ofType } from "../helpers/lite-rig";
import { call, calls, FRAME, G1, G2, planOut, say } from "../helpers/flow-rig";

const SYNTH = join(import.meta.dir, "..", "..", "synth", "layouts");
const PIN4 = "4e917e32e626ff5e571e12bbbd228dcab465c1b07e048e42bf90255027c06ab2";
const PIN5 = "3e5116b12bcc1eea420a44137de69802ed7e2cf9c3926053b8dce688e4aa65aa";
const PIN6 = "b0d124abcad877f4f71ffaf2bb18d44c9b935a68860c91da60ca2ee873cc8507";
const open: (() => void)[] = [];
afterEach(() => { while (open.length > 0) open.pop()!(); });

const TRIAGE_FIRST_PIVOT = "alert_to_details";
test("the intake-triage loops of versions 4, 5 and 6 keep their bytes", () => {
  const hash = (p: string): string => sha256Hex(readFileSync(join(SYNTH, p, "loops", "intake-triage.yaml"), "utf8"));
  expect([hash("stack"), hash("stack-org"), hash("stack-insider")]).toEqual([PIN4, PIN5, PIN6]);
});

const yaml = (rel: string): Record<string, never> => (existsSync(join(LAYOUT, rel)) ? Bun.YAML.parse(readFileSync(join(LAYOUT, rel), "utf8")) : {}) as Record<string, never>;
const ids = (stages: (string | { id: string })[] | undefined): string[] => (stages ?? []).map((s) => (typeof s === "string" ? s : s.id));

test("cti-lite and intake-triage-flow list the stages and caps of the plan", () => {
  const lite = yaml("loops/cti-lite.yaml") as unknown as { stages: never; flow: Record<string, never> };
  const triage = yaml("loops/intake-triage-flow.yaml") as unknown as { stages: never; flow: { caps: Record<string, number>; routes_back: unknown }; case_type: string; triggers?: unknown; handoffs?: unknown };
  expect(ids(lite.stages)).toEqual(["frame", "plan", "research", "assemble", "checks", "evaluate", "publish", "validate", "feedback"]);
  expect(ids(triage.stages)).toEqual(["frame", "plan", "research", "assemble-triage", "checks", "challenge", "publish", "feedback"]);
  expect(triage.flow?.caps).toMatchObject({ parallel_analysts: 1, replans: 1, senior_data_requests: 0 });
  expect(triage.flow?.routes_back).toEqual({ evidence: "research" });
  expect(triage.case_type).toBe("alert-triage");
  expect([triage.triggers, triage.handoffs]).toEqual([undefined, undefined]);
});

test("cti-lite resolves with no problem and no loose-ends or adversary stage, and runs to the publish gate", async () => {
  const rig = liteRig();
  open.push(rig.close);
  const { s } = await rig.toPublishGate();
  const roles = rig.composed.deps.loops!.current("cti-lite")!.pipeline.stages.map((st) => st.role);
  expect(roles).toEqual(["frame", "plan", "research", "assemble", "checks", "evaluate", "publish", "validate", "feedback"]);
  expect(rig.composed.deps.loops!.current("cti-lite")!.lock).toMatchObject({ validate: "validate", lessons_stage: "feedback" });
  expect(ofType(s, "draft.revised").length).toBeGreaterThan(0);
  // the objective's targets are bound with the loop at the run's start: the gaps are judged against these, never the file as it reads later
  const bound = JSON.parse(s.blobs.text(ofType(s, "loop.bound")[0]!.payload.lock.blob)) as { objective_targets?: Record<string, number> };
  expect(bound.objective_targets).toMatchObject({ send_backs: 2, checks_failed: 0, back_edges_total: 2 });
});

const FILES = [
  "loops/intake-triage-flow.yaml", "context/intake-triage-flow-profile.yaml", "case-types.yaml", "stages/assemble-triage.yaml", "context/schemas/product.yaml",
  "context/procedures/triage-plan-sop.md", "context/procedures/triage-assemble-sop.md",
];

test("intake-triage-flow resolves with no problem and runs to the publish gate on a triage note", async () => {
  const dir = mkdtempSync(join(tmpdir(), "triage-flow-"));
  const sample = layoutRoot(dir, FILES);
  const base = loadConfig({ env: {}, home: dir, repoRoot: dir });
  const config = { ...base, data_dir: join(dir, "wb"), roots: [{ path: sample.root, trusted: true, credentials: [] }], research: { parallel: 1 }, loops: { ...base.loops, store: join(dir, "wb", "loops"), imports: join(dir, "wb", "imported") } };
  const wb = Workbench.open(config.data_dir, { onError: () => {} });
  const composed = compose(config, wb);
  open.push(() => { composed.close(); wb.close(); sample.close(); rmSync(dir, { recursive: true, force: true }); });
  expect(composed.deps.loops!.problems("intake-triage-flow")).toEqual([]);
  const pipeline = composed.deps.loops!.current("intake-triage-flow")!.pipeline;
  expect(pipeline.stages.map((st) => st.role)).toEqual(["frame", "plan", "research", "assemble", "checks", "challenge", "publish", "feedback"]);
  const assemble: ScriptReply[] = [
    calls(
      call("propose_disposition", { disposition: "needs-info", route: "hold" }),
      call("propose_assessment", { claim: "it is not yet known who used the address", likelihood: "likely", confidence: "low", confidence_basis: "the record", cites: ["c1"], assumptions: [], reasoning: "matches" }),
      ...["summary", "gaps_and_limits", "alternatives", "assessment"].map((section) => call("propose_narrative", { section, text: "stated", cites: [] })),
    ),
    say({ done: true, change_kind: "first judgment", change_detail: "on this question", assumptions: ["the records are current"], note: "n" }),
  ];
  const replies: Record<string, ScriptReply[]> = {
    orchestrator: [say(FRAME)], planner: [say(planOut())], "researcher-g1": G1, "researcher-g2": G2, analyst: assemble,
    adversary: [say({ done: true, summary: "nothing to add" })], publisher: [say({ title: "T", note: "" })],
  };
  const turns = Object.entries(replies).flatMap(([actor, rs]) => rs.map((reply) => ({ actor, reply })));
  const providers = new Providers([new ScriptedProvider({ id: "scripted", scripts: [{ id: "sample-run", turns }] })]);
  const s = wb.createCase({ title: "Triage", asked: "What should become of this alert group?", why: "test", starting: [{ type: "alert", value: "1700000000.000001" }, SAMPLE_START], window: SAMPLE_WINDOW, objective: "sample-objective", marking: "TLP:GREEN" }, human, { loop: "intake-triage-flow" });
  const engine = Engine.open(s, { ...composed.deps, providers });
  engine.start(human);
  await engine.advance();
  engine.acceptPlan({ budgets: { s3: 1 }, actor: human });
  const at = await engine.advance();
  expect([at.status, at.waiting, at.pause_reason]).toEqual(["waiting", "publish", null]);
});

test("the alert-detail-first plan rule holds for the flow variant as for intake-triage", () => {
  const registry = { pivot: (id: string) => (id === TRIAGE_FIRST_PIVOT ? {} : null) };
  expect(loopPlanProblem(planFirstOf({ id: "intake-triage-flow" }), { steps: [{ pivot: "host_to_ci" }] }, registry)).toContain(TRIAGE_FIRST_PIVOT);
  expect(loopPlanProblem(planFirstOf({ id: "intake-triage-flow" }), { steps: [{ pivot: TRIAGE_FIRST_PIVOT }] }, registry)).toBeNull();
});

test("structured lessons need a feedback stage that runs an agent", () => {
  const dir = mkdtempSync(join(tmpdir(), "lessons-load-"));
  const sample = layoutRoot(dir, []);
  writeLoopFile(sample.root, "mute", { stages: ["frame", "plan", "research", "assemble", "checks", "evaluate", "challenge", "publish", "feedback"], flow: { lessons: "structured" } });
  const base = loadConfig({ env: {}, home: dir, repoRoot: dir });
  const config = { ...base, data_dir: join(dir, "wb"), roots: [{ path: sample.root, trusted: true, credentials: [] }], loops: { ...base.loops, store: join(dir, "wb", "loops"), imports: join(dir, "wb", "imported") } };
  const wb = Workbench.open(config.data_dir, { onError: () => {} });
  const composed = compose(config, wb);
  open.push(() => { composed.close(); wb.close(); sample.close(); rmSync(dir, { recursive: true, force: true }); });
  expect(composed.deps.loops!.problems("mute")).toContain("the loop's flow.lessons is structured, and the loop has no feedback stage that runs an agent with a schema");
});
