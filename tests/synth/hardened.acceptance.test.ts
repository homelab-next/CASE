// A hardened org setup (`--org --hardened`, PATH v0.12.0) works with the synth commands that have acceptance tests: tasks, answer, triage and queue, and the pins of its built root and
// lake. Synthetic only; the setup is built once under the scratch folder. The triage truth files are read only through the setup's readers (src/synth/triage.ts), as in blind tests.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { TINY_PARAMS } from "pivot/synth/params";
import { canonical } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { Actor, Draft, Product } from "../../src/core/types";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { synthAnswer } from "../../src/synth/answer";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { synthQueue } from "../../src/synth/queue";
import { setupOf, storyLabels } from "../../src/synth/setup";
import type { SynthContext } from "../../src/synth/setup";
import { readIndex, synthTasks } from "../../src/synth/tasks";
import { synthTriage } from "../../src/synth/triage";
import { scratchDir } from "../helpers/scratch";

const HARD_ORG = { ...TINY_PARAMS, users: 10, hosts: 12, volume: 0.02, layout: "stack" as const, org: true as const, hardened: true as const };
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; }).sort();
const hashDir = (d: string): string => {
  const h = createHash("sha256");
  for (const f of walk(d)) { h.update(relative(d, f)); h.update("\0"); h.update(readFileSync(f)); h.update("\0"); }
  return h.digest("hex");
};

let tmp: string;
let built: Built;
let config: Config;
let lines: string[] = [];
const ctx = (): SynthContext => {
  const { dir, setup } = setupOf(config);
  return { config, dir, setup, human: { kind: "human", id: config.user }, io: { log: (l) => lines.push(l), error: (l) => lines.push(l) } };
};
const assembler: Actor = { kind: "agent", id: "assemble", stage: "assemble", profile: "default", model: "scripted-m", effort: null, where: "machine" };

beforeAll(() => {
  tmp = scratchDir("hardened-acc-");
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: HARD_ORG, model: "scripted" }, null);
  config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
}, 600_000);
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

test("pins: a small hardened org build's root and lake digest (the phase-2c hardened build of PATH v0.12.0); the recorded params hold hardened true", () => {
  expect(built.setup.params).toMatchObject({ layout: "stack", org: true, hardened: true });
  // CTI flow task 4 (deliberate): root 044dee51... -> d83dd19a... (the stack's new cti-rollup-4 loop and the sample's opt-in checks 12-17); the lake digest did not move
  // CTI flow task 3 (deliberate): root da4fdb2b... -> 8558c311... (the stack's new cti-rollup-3 loop, its loose-ends stage, profile and schema); the lake digest did not move
  // CTI flow task 2 (deliberate): root 5092aef3... -> 7c236f58... (the stack's new loops/cti-rollup-2.yaml); the lake digest did not move
  // CTI flow task 1 (deliberate): root 52c1dc6b... -> 5092aef3... (the cti-rollup loop and profile, three new sample context files); the lake digest did not move
  // root moved with the triage loop change (intake-triage v4/5/6: plan reads the alert detail first; new assemble guidance); the lake digest did not move
  // moved by the building-loops skill text (flow block), 0.30.0
  // moved by the building-loops skill text (loose-ends), 0.31.0
  // moved by the building-loops skill text (checks), 0.32.0
  // moved by the building-loops skill text (validate), 0.33.0
  // CTI flow task 5 (deliberate): root ef0012b4... -> 2a74627c... (the stack's two flow variants, their profiles, the lessons-structured-output schema and cti-objective; new files only); the lake digest did not move
  // moved by the new stack loop file cti-rollup-5 (flow.sections), 0.34.0: a new file only; no lake digest moved
  // the 42 NICE role skill files left the sample (their text is LOADOUT's now), and the built root copies the sample; no lake digest moved
  // a README.md joined sample/context/personas (the source of those files is LOADOUT), and the built root copies the sample; no lake digest moved
  // READMEs joined sample/context/skills, procedures and standards (their text is LOADOUT's, as the personas'), and the built root copies the sample; no lake digest moved
  // lane sets joined sample/context/lanesets and the unknown-device loop names one, and the built root copies the sample; no lake digest moved
  expect({ root: hashDir(join(built.dir, "root")), digest: built.setup.digest }).toEqual({ root: "eb28863dd3663af5ad882883ae8731f3eb4ae7fbb69a53788547f188b9d4af99", digest: "344e75190ba9819fc529963b034d74e469bd591aa18c3cac0f8dbf4cb54846c0" });
});

test("synth tasks, then answer on a published task case, on a hardened org setup", async () => {
  const ids = built.setup.storylines.map((s) => s.id).sort();
  lines = [];
  expect(await synthTasks(ctx(), { only: ids.slice(0, 2).map((id) => storyLabels(built.setup).get(id)!), marking: "TLP:GREEN" })).toBe(0);
  const mine = readIndex(config).cases.filter((c) => c.made_by === "tasks");
  expect(mine).toHaveLength(2);
  const wb = Workbench.open(config.data_dir, { store: config.cases.store, memory: config.memory.store });
  try {
    const s = wb.session(mine[0]!.case);
    const product: Product = {
      objective: "Decide", question: "What happened?", marking: "TLP:AMBER", summary: "Draft 1.",
      key_findings: [{ id: "f1", statement: "The lookup ran.", likelihood: "roughly even chance", confidence: "low", confidence_basis: "one source", cites: [], assumptions: [], reasoning: "seeded" }],
      gaps_and_limits: "", alternatives: "", assessment: "No judgment.", sources: [], assumptions: [], change: "",
    };
    const draft: Draft = { n: 1, hash: sha256Hex(canonical(product as never)), author: assembler, product, reason: "first" };
    s.commit(() => [
      { type: "draft.revised", actor: assembler, payload: { draft } },
      { type: "product.published", actor: { kind: "human", id: config.user }, payload: { n: 1, draft_hash: draft.hash, head_hash: "b".repeat(64), dir: "products/1", bundle: { blob: "c".repeat(64), bytes: 10 } } },
    ]);
  } finally { wb.close(); }
  lines = [];
  expect(await synthAnswer(ctx(), { case: mine[0]!.case, product: null })).toBe(0);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toStartWith(`known answer set for product 1 of ${mine[0]!.case} from `);
});

test("synth triage makes cases of a hardened setup's queue, and synth queue lists them", async () => {
  lines = [];
  expect(await synthTriage(ctx(), { count: 3, marking: "TLP:GREEN" })).toBe(0);
  expect(lines.at(-1)).toMatch(/^made 3 triage cases/);
  lines = [];
  expect(await synthQueue(ctx(), { score: false })).toBe(0);
  expect(lines.filter((l) => /^CASE-\d+ /.test(l)).length).toBeGreaterThanOrEqual(3);
});
