// CTI flow, task 4: `cti-rollup-4`, version 4 of the CTI rollup, as data: the senior's checks on and route-backs set. The earlier files are not touched. Resolves beside the earlier versions, and no earlier loop runs the new checks.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SAMPLE_START, SAMPLE_WINDOW } from "../../scripts/make-sample-data";
import { compose } from "../../src/cli/compose";
import { sha256Hex } from "../../src/core/hash";
import type { Actor } from "../../src/core/types";
import { verifyCase, verifyFlow, verifyReview } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import { Engine } from "../../src/pipeline/engine";
import { sampleRoot } from "../helpers/sample-root";

const LAYOUT = join(import.meta.dir, "..", "..", "synth", "layouts", "stack");
const V4 = "cti-rollup-4";
const FILES = ["loops/cti-rollup.yaml", "loops/cti-rollup-2.yaml", "loops/cti-rollup-3.yaml", `loops/${V4}.yaml`, "context/cti-rollup-profile.yaml", "context/cti-rollup-3-profile.yaml", "context/schemas/loose-ends-output.yaml", "stages/loose-ends.yaml"];
const CHECKS = ["bluf", "banned-phrases", "section-lengths", "hypothesis-comparison", "ach", "read-before-cite"];
const human: Actor = { kind: "human", id: "analyst" };

test("the v3 file hashes as task 3 made it; the v4 file is data: version 4, the six checks and the route-backs", () => {
  expect(sha256Hex(readFileSync(join(LAYOUT, "loops", "cti-rollup-3.yaml"), "utf8"))).toBe("e9677363cb8fcce816a031f5c128ecf2b93b87b8d121c1357e988ce457fb3eb5");
  expect(existsSync(join(LAYOUT, "loops", `${V4}.yaml`))).toBe(true);
  const body = Bun.YAML.parse(readFileSync(join(LAYOUT, "loops", `${V4}.yaml`), "utf8")) as { flow: unknown };
  expect(body).toMatchObject({ kind: "loop", id: V4, version: 4, profile: "cti-rollup-3", entry: "frame" });
  expect(body.flow).toMatchObject({ routes_back: { evidence: "research", reasoning: "assemble", bias: "assemble", fallacy: "assemble" }, checks: CHECKS, pack: "digest" });
});

let dir: string;
let sample: ReturnType<typeof sampleRoot>;
let wb: Workbench;
let composed: ReturnType<typeof compose>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cti-v4-"));
  sample = sampleRoot(dir);
  for (const rel of FILES) if (existsSync(join(LAYOUT, rel))) { mkdirSync(dirname(join(sample.root, rel)), { recursive: true }); copyFileSync(join(LAYOUT, rel), join(sample.root, rel)); }
  const base = loadConfig({ env: {}, home: dir, repoRoot: dir });
  const config = { ...base, data_dir: join(dir, "wb"), roots: [{ path: sample.root, trusted: true, credentials: [] }], research: { parallel: 1 }, loops: { ...base.loops, store: join(dir, "wb", "loops"), imports: join(dir, "wb", "imported") } };
  wb = Workbench.open(config.data_dir, { onError: () => {} });
  composed = compose(config, wb);
});
afterEach(() => {
  try { composed.close(); } catch { /* closed */ }
  try { wb.close(); } catch { /* closed */ }
  sample.close();
  rmSync(dir, { recursive: true, force: true });
});

test("v4 resolves with the six checks in its checks stage; no earlier version holds one", () => {
  const loops = composed.deps.loops!;
  for (const id of ["investigation", "cti-rollup", "cti-rollup-2", "cti-rollup-3", V4]) expect(loops.problems(id)).toEqual([]);
  const ids = (loop: string) => loops.current(loop)!.lock.items.filter((i) => i.kind === "check" && i.stage === "checks").map((i) => i.id);
  expect(ids(V4)).toHaveLength(17);
  expect(ids(V4)).toEqual(expect.arrayContaining(CHECKS));
  for (const id of ["investigation", "cti-rollup-3"]) {
    expect(ids(id)).toHaveLength(11);
    expect(ids(id).filter((c) => CHECKS.includes(c))).toEqual([]);
  }
  expect(loops.current(V4)!.pipeline.flow!.routes_back).toEqual({ evidence: "research", reasoning: "assemble", bias: "assemble", fallacy: "assemble" });
  expect(loops.current("cti-rollup-3")!.pipeline.flow!.routes_back).toBeUndefined();
});

test("a scripted run of v4 runs every check with the facts code computed; verify of the case agrees", async () => {
  const s = wb.createCase({ title: "Rollup", asked: "Who is behind the traffic to 198.51.100.77?", why: "test", starting: [SAMPLE_START], window: SAMPLE_WINDOW, objective: "sample-objective", marking: "TLP:GREEN" }, human, { loop: V4 });
  const engine = Engine.open(s, composed.deps);
  engine.start(human);
  await engine.advance();
  engine.acceptPlan({ budgets: { s3: 1 }, actor: human });
  await engine.advance();
  const ran = s.entries().flatMap((e) => (e.type === "check.run" ? [e.payload] : []));
  const first = ran.filter((p) => p.draft_hash === ran[0]!.draft_hash);
  expect(first.map((p) => p.check)).toEqual(expect.arrayContaining(CHECKS));
  // the code-computed checks were given their facts: none says it was not
  for (const p of ran) expect(p.findings.map((f) => f.message)).not.toContain("the facts this check reports were not given to it");
  const of = (id: string) => first.find((p) => p.check === id)!;
  expect([of("hypothesis-comparison").pass, of("ach").pass]).toEqual([true, true]);
  // the scripted analyst cites cards it only saw as digest lines (the plan states no hypothesis, so none is in the pack in full): code says so
  expect(of("read-before-cite").pass).toBe(false);
  expect(of("read-before-cite").findings.every((f) => f.message.startsWith("cited but not read: "))).toBe(true);
  expect(verifyCase(s.dir).ok).toBe(true);
  expect(verifyFlow(s.dir).ok).toBe(true);
  expect(verifyReview(s.dir)).toEqual({ ok: true, checked: true, problems: [] });
});
