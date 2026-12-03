// CTI flow, task 2 (step 3): `cti-rollup-2`, version 2 of the CTI rollup, as data: the digest pack and replans 2 on the same nine roles. The v1 file is not touched (a loop file is immutable data: a change
// is a new file, and the v1 file keeps its bytes and its hash). Runs end to end on the scripted provider: to the plan gate, accepted, to the publish gate, inside its flow, with the senior's pack by reference.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SAMPLE_START, SAMPLE_WINDOW } from "../../scripts/make-sample-data";
import { compose } from "../../src/cli/compose";
import { sha256Hex } from "../../src/core/hash";
import type { CaseSession } from "../../src/core/session";
import type { Actor } from "../../src/core/types";
import { verifyCase, verifyFlow, verifyHypotheses } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { Engine } from "../../src/pipeline/engine";
import { sampleRoot } from "../helpers/sample-root";

const REPO = join(import.meta.dir, "..", "..");
const LAYOUT = join(REPO, "synth", "layouts", "stack");
const V1 = "cti-rollup";
const V2 = "cti-rollup-2";
const STAGES = ["frame", "plan", "research", "assemble", "checks", "evaluate", "challenge", "publish", "feedback"];
const human: Actor = { kind: "human", id: "analyst" };

test("the v1 file is as task 1 made it (its bytes hash as they did) and the v2 file is data: version 2, the digest pack, replans 2, the same nine stages by name", () => {
  const v1 = readFileSync(join(LAYOUT, "loops", `${V1}.yaml`), "utf8");
  expect(sha256Hex(v1)).toBe("803315acf23c56396977315d577fddd9ed2eba52076051ffc0fe3e77866c47a3");
  expect(existsSync(join(LAYOUT, "loops", `${V2}.yaml`))).toBe(true);
  const body = Bun.YAML.parse(readFileSync(join(LAYOUT, "loops", `${V2}.yaml`), "utf8")) as Record<string, unknown>;
  expect(body).toMatchObject({ kind: "loop", id: V2, version: 2, profile: "cti-rollup", entry: "frame", stages: STAGES });
  expect(body.flow).toMatchObject({ pack: "digest", caps: { replans: 2, adversarial_routebacks: 3, total_backedges: 6, token_budget: 600000 }, personas: ["analyst", "osint-analyst"], skills: ["writing-guide", "sat-ach"] });
});

let dir: string;
let sample: ReturnType<typeof sampleRoot>;
let config: Config;
let wb: Workbench;
let composed: ReturnType<typeof compose>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cti-v2-"));
  sample = sampleRoot(dir);
  for (const rel of [`loops/${V1}.yaml`, `loops/${V2}.yaml`, `context/${V1}-profile.yaml`]) if (existsSync(join(LAYOUT, rel))) copyFileSync(join(LAYOUT, rel), join(sample.root, rel));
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

test("both versions resolve in one root with no problem; v2's pipeline reads the digest pack and its flow is the lock's", () => {
  const loops = composed.deps.loops!;
  expect(loops.problems(V1)).toEqual([]);
  expect(loops.problems(V2)).toEqual([]);
  expect(loops.current(V1)!.manifest.flow!.pack).toBe("full");
  const v2 = loops.current(V2)!;
  expect(v2.manifest.version).toBe(2);
  expect(v2.pipeline.flow!.pack).toBe("digest");
  expect(v2.pipeline.flow!.caps.replans).toBe(2);
  expect(v2.pipeline.flow!.personas).toEqual(["analyst", "osint-analyst"]);
  expect((v2.lock as { flow?: { pack?: string } }).flow!.pack).toBe("digest");
  expect(loops.current(V1)!.pipeline.hash).not.toBe(v2.pipeline.hash);
});

test("a scripted run of v2 reaches the plan gate, the publish gate, with the senior's pack by reference, inside its flow", async () => {
  const s: CaseSession = wb.createCase({ title: "Rollup", asked: "Who is behind the traffic to 198.51.100.77?", why: "test", starting: [SAMPLE_START], window: SAMPLE_WINDOW, objective: "sample-objective", marking: "TLP:GREEN" }, human, { loop: V2 });
  const engine = Engine.open(s, composed.deps);
  engine.start(human);
  expect(await engine.advance()).toMatchObject({ status: "waiting", waiting: "plan" });
  engine.acceptPlan({ budgets: { s3: 1 }, actor: human });
  expect(await engine.advance()).toMatchObject({ status: "waiting", waiting: "publish" });
  const senior = s.entries().find((e) => e.type === "model.request" && e.stage === "assemble")!;
  if (senior.type !== "model.request") throw new Error("no request");
  expect(senior.payload.pack.some((i) => i.kind === "digest")).toBe(true);
  expect(s.state.skipped).toEqual([]);
  expect(verifyCase(s.dir).ok).toBe(true);
  expect(verifyFlow(s.dir)).toMatchObject({ ok: true, checked: true, problems: [] });
  expect(verifyHypotheses(s.dir).ok).toBe(true);
});
