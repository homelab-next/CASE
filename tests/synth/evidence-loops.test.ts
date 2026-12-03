// C9 moved the pinned digest (the slice 23 insider loops gained each_seat: true on their multi-seat gates: signers, not seats, were counted).
// Slice 24, task 4 (step 2): the loops of a matter in an evidence setup. Pinned first (green before the loops existed): every loop and stage file of the stack, org and insider layouts, as one digest. Then: an evidence
// setup holds loops #5 forensic-examination, #6 evidence-intake and #7 cybercrime-investigation (and the CASE-only raw-rows pivot exhibit_rows); an insider setup holds none of them. Each loads without a problem, with the
// signers the rulings name, a required scope, the labels, and only sources that exist. Nothing here signs. Synthetic only; one small setup per kind under the scratch folder.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { loadConfig } from "../../src/modules/config";
import { loadRegistry } from "../../src/modules/registry-record";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { Workbench } from "../../src/core/workbench";
import { compose } from "../../src/cli/compose";
import { scratchDir } from "../helpers/scratch";

const REPO = join(import.meta.dir, "..", "..");
const INSIDER = { ...TINY_PARAMS, layout: "stack" as const, org: true as const, insider: true as const };
const EVIDENCE = { ...INSIDER, evidence: true as const };
const LOOPS = ["forensic-examination", "evidence-intake", "cybercrime-investigation"];
const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)])).sort();

let tmp: string;
let ev: Built;
let ins: Built;
beforeAll(() => {
  tmp = scratchDir("evidence-loops-");
  ev = buildSetup(join(tmp, "e"), { params: EVIDENCE, model: "scripted" }, null);
  ins = buildSetup(join(tmp, "i"), { params: INSIDER, model: "scripted" }, null);
});
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });
const loop = (b: Built, id: string) => Bun.YAML.parse(readFileSync(join(b.dir, "root", "loops", `${id}.yaml`), "utf8")) as Record<string, unknown> & { stages: Record<string, unknown>[] };

// Triage text (intake-triage v4/v5/v6): 3ccbc56d... -> feccf86d..., the three triage loop files moved up one version (version line and one comment line each); no stage file changed.
// CTI flow task 1 (deliberate): the stack layout gained loops/cti-rollup.yaml, so the digest moved feccf86d... -> d5f9c17f...; no existing loop or stage file changed.
test("PIN: the loop and stage files of the stack, org and insider layouts are byte for byte what they were (one digest over the names and bytes)", () => {
  const h = createHash("sha256");
  for (const layout of ["stack", "stack-org", "stack-insider"]) {
    for (const sub of ["loops", "stages"]) {
      const dir = join(REPO, "synth", "layouts", layout, sub);
      if (!existsSync(dir)) continue;
      for (const f of walk(dir)) { h.update(`${layout}/${sub}/${f.slice(dir.length + 1)}\0`); h.update(readFileSync(f)); h.update("\0"); }
    }
  }
  // CTI flow task 2 (deliberate): the stack gained loops/cti-rollup-2.yaml (a new file; every existing loop and stage file is byte for byte as it was): d5f9c17f... -> 2641fd48...
  // CTI flow task 3 (deliberate): the stack gained loops/cti-rollup-3.yaml and stages/loose-ends.yaml (new files; every existing loop and stage file is byte for byte as it was): 2641fd48... -> a109b719...
  // CTI flow task 4 (deliberate): new files only (cti-rollup-4 in the stack layout; the sample's opt-in checks 12-17, which a built root copies): a109b719... -> b36ce534...; no lake digest moved.
  // CTI flow task 5 (deliberate): new files only (loops/cti-lite.yaml and loops/intake-triage-flow.yaml in the stack layout; every existing loop and stage file is byte for byte as it was): b36ce534... -> df69226a...
  // moved by the new stack loop file cti-rollup-5 (flow.sections), 0.34.0: a new file only; no lake digest moved
  expect(h.digest("hex")).toBe("72f1695c5603e2fae11a56bb21b8494e665fd82c71eb6b8baf69cdf484c5ea24");
});

test("an evidence setup holds the three loops and the raw-rows pivot; an insider setup holds none of them", () => {
  for (const id of LOOPS) { expect(existsSync(join(ev.dir, "root", "loops", `${id}.yaml`)), id).toBe(true); expect(existsSync(join(ins.dir, "root", "loops", `${id}.yaml`)), id).toBe(false); }
  expect(existsSync(join(ev.dir, "root", "pivots-exhibit-rows.yaml"))).toBe(true);
  expect(existsSync(join(ins.dir, "root", "pivots-exhibit-rows.yaml"))).toBe(false);
  const registry = loadRegistry([{ path: join(ev.dir, "root"), trusted: true, credentials: [] }]);
  expect(registry.problems.map((p) => p.error)).toEqual([]);
  expect(registry.pivot("exhibit_rows")).not.toBeNull();
  expect(registry.pivot("host_to_exhibits")).not.toBeNull();
});

test("each loop loads as it is meant to: a required scope, the labels, the authority gate and the code stages", async () => {
  const errors: unknown[] = [];
  const config = loadConfig({ path: ev.config, env: {}, home: join(tmp, "home") });
  const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, onError: (e) => void errors.push(e) });
  const composed = compose(config, wb);
  try {
    for (const id of LOOPS) {
      expect(composed.deps.loops!.problems(id), id).toEqual([]);
      const l = composed.deps.loops!.current(id);
      expect(typeof l, id).toBe("object");
    }
  } finally { composed.close(); wb.close(); }
  expect(errors).toEqual([]);
  for (const id of LOOPS) expect(loop(ev, id)).toMatchObject({ scope: "required", case_type: "cybercrime-matter" });
  expect(loop(ev, "cybercrime-investigation").compartments).toEqual(["exhibit", "privileged-legal"]);
  expect(loop(ev, "forensic-examination").compartments).toEqual(["exhibit"]);
  const stage = (id: string, s: string) => loop(ev, id).stages.find((x) => x.id === s) as Record<string, unknown>;
  for (const id of ["forensic-examination", "evidence-intake", "cybercrime-investigation"]) expect(stage(id, "plan").signers).toEqual({ seats: ["authorizer", "counsel"], quorum: 2, sod: ["not-author"], each_seat: true });
  expect(stage("cybercrime-investigation", "publish").signers).toEqual({ seats: ["security-manager", "leader"], quorum: 2, sod: ["not-author"], each_seat: true });
  expect(stage("forensic-examination", "publish").signers).toEqual({ seats: ["evidence-examiner", "custodian"], quorum: 2, sod: ["not-author"], each_seat: true });
  expect(stage("evidence-intake", "intake")).toMatchObject({ runs: "script", role: "intake", model: null, tools: [] });
  expect(stage("cybercrime-investigation", "acquire")).toMatchObject({ runs: "script", role: "acquire", model: null, on_pass: "assemble-investigation" });
  expect(stage("evidence-intake", "publish")).toBeUndefined();
});

test("the sources the loops name exist in the setup, and none is the exercise register's", () => {
  const have = new Set(readdirSync(join(ev.dir, "root", "sources")).map((n) => n.replace(/\.yaml$/, "")));
  for (const id of LOOPS) {
    const srcs = ((loop(ev, id).uses as { sources: string[] }).sources);
    for (const s of srcs) expect(have.has(s), `${id}: ${s}`).toBe(true);
    expect(srcs).not.toContain("exercise-register");
  }
});
