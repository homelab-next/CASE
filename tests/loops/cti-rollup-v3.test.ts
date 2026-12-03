// CTI flow, task 3 (step 3): `cti-rollup-3`, version 3 of the CTI rollup, as data: the loose-ends stage between research and assemble. The earlier files are not touched (a loop file is immutable data: a change is a new file, and
// each keeps its bytes and its hash). Runs end to end on the scripted provider: to the plan gate, accepted, through a loose-ends pass with nothing to follow, to the publish gate, inside its flow.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SAMPLE_START, SAMPLE_WINDOW } from "../../scripts/make-sample-data";
import { compose } from "../../src/cli/compose";
import { sha256Hex } from "../../src/core/hash";
import type { CaseSession } from "../../src/core/session";
import type { Actor } from "../../src/core/types";
import { verifyCase, verifyFlow, verifyHypotheses, verifyLooseEnds } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { Engine } from "../../src/pipeline/engine";
import { sampleRoot } from "../helpers/sample-root";

const REPO = join(import.meta.dir, "..", "..");
const LAYOUT = join(REPO, "synth", "layouts", "stack");
const V3 = "cti-rollup-3";
const FILES = ["loops/cti-rollup.yaml", "loops/cti-rollup-2.yaml", `loops/${V3}.yaml`, "context/cti-rollup-profile.yaml", `context/${V3}-profile.yaml`, "context/schemas/loose-ends-output.yaml", "stages/loose-ends.yaml"];
const human: Actor = { kind: "human", id: "analyst" };

test("the v1 and v2 files and the v1 profile are as the earlier tasks made them (their bytes hash as they did); the v3 file is data: version 3, the loose-ends stage, loose_ends_passes 1 and optional", () => {
  expect(sha256Hex(readFileSync(join(LAYOUT, "loops", "cti-rollup.yaml"), "utf8"))).toBe("803315acf23c56396977315d577fddd9ed2eba52076051ffc0fe3e77866c47a3");
  expect(sha256Hex(readFileSync(join(LAYOUT, "loops", "cti-rollup-2.yaml"), "utf8"))).toBe("f7e335d7681179d4ec4098213189623386d887e1c6dba4ee25ca79a02a4a6c68");
  expect(sha256Hex(readFileSync(join(LAYOUT, "context", "cti-rollup-profile.yaml"), "utf8"))).toBe("2b1b0b6a3568a6d53b51a14ed20608edc6ce845118a0c2898f4f2d90ff4483f8");
  const body = Bun.YAML.parse(readFileSync(join(LAYOUT, "loops", `${V3}.yaml`), "utf8")) as Record<string, unknown>;
  expect(body).toMatchObject({ kind: "loop", id: V3, version: 3, profile: V3, entry: "frame" });
  expect((body.stages as unknown[]).map((s) => (typeof s === "string" ? s : (s as { id: string }).id))).toEqual(["frame", "plan", "research", "loose-ends", "assemble", "checks", "evaluate", "challenge", "publish", "feedback"]);
  expect(body.flow).toMatchObject({ pack: "digest", caps: { replans: 2, loose_ends_passes: 1, loose_ends_per_pass: 3, total_backedges: 7, token_budget: 600000 }, optional: ["loose-ends"] });
});

let dir: string;
let sample: ReturnType<typeof sampleRoot>;
let config: Config;
let wb: Workbench;
let composed: ReturnType<typeof compose>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cti-v3-"));
  sample = sampleRoot(dir);
  for (const rel of FILES) if (existsSync(join(LAYOUT, rel))) { mkdirSync(dirname(join(sample.root, rel)), { recursive: true }); copyFileSync(join(LAYOUT, rel), join(sample.root, rel)); }
  const base = loadConfig({ env: {}, home: dir, repoRoot: dir });
  config = { ...base, data_dir: join(dir, "wb"), roots: [{ path: sample.root, trusted: true, credentials: [] }], research: { parallel: 1 }, loops: { ...base.loops, store: join(dir, "wb", "loops"), imports: join(dir, "wb", "imported") } };
  wb = Workbench.open(config.data_dir, { onError: () => {} });
  composed = compose(config, wb);
});
afterEach(() => {
  try { composed.close(); } catch { /* closed */ }
  try { wb.close(); } catch { /* closed */ }
  sample.close();
  rmSync(dir, { recursive: true, force: true });
});

test("all three versions resolve in one root with no problem; v3's pipeline has the loose-ends stage, its edge counts against loose_ends_passes, and the lock holds the optional list", () => {
  const loops = composed.deps.loops!;
  for (const id of ["cti-rollup", "cti-rollup-2", V3]) expect(loops.problems(id)).toEqual([]);
  const v3 = loops.current(V3)!;
  expect(v3.manifest.version).toBe(3);
  expect(v3.pipeline.stages.map((s) => s.id)).toEqual(["frame", "plan", "research", "loose-ends", "assemble", "checks", "evaluate", "challenge", "publish", "feedback"]);
  expect(v3.pipeline.flow!.edges["loose-ends>plan"]).toBe("loose_ends_passes");
  expect(v3.pipeline.flow!.optional).toEqual(["loose-ends"]);
  expect((v3.lock as { flow?: { optional?: string[] } }).flow!.optional).toEqual(["loose-ends"]);
  // the earlier versions keep their runtime: no optional list
  expect(loops.current("cti-rollup")!.pipeline.flow!.optional).toBeUndefined();
  expect(loops.current("cti-rollup-2")!.pipeline.flow!.optional).toBeUndefined();
  expect(loops.current("cti-rollup-2")!.pipeline.hash).not.toBe(v3.pipeline.hash);
});

test("a scripted run of v3 reaches the plan gate, a loose-ends pass with nothing to follow, and the publish gate, inside its flow", async () => {
  const s: CaseSession = wb.createCase({ title: "Rollup", asked: "Who is behind the traffic to 198.51.100.77?", why: "test", starting: [SAMPLE_START], window: SAMPLE_WINDOW, objective: "sample-objective", marking: "TLP:GREEN" }, human, { loop: V3 });
  const engine = Engine.open(s, composed.deps);
  engine.start(human);
  expect(await engine.advance()).toMatchObject({ status: "waiting", waiting: "plan" });
  engine.acceptPlan({ budgets: { s3: 1 }, actor: human });
  expect(await engine.advance()).toMatchObject({ status: "waiting", waiting: "publish" });
  const passes = s.entries().filter((e) => e.type === "looseends.assessed");
  expect(passes).toHaveLength(1);
  expect(passes[0]!.payload).toMatchObject({ candidates: [], pursued: [], dropped: [] });
  expect(s.state.skipped).toEqual([]);
  expect(verifyCase(s.dir).ok).toBe(true);
  expect(verifyFlow(s.dir)).toMatchObject({ ok: true, checked: true, problems: [] });
  expect(verifyHypotheses(s.dir).ok).toBe(true);
  expect(verifyLooseEnds(s.dir)).toEqual({ ok: true, checked: true, problems: [] });
});
