// CTI flow, task 1: the improve loop may LOWER or keep a cap of a loop's flow block, never raise it, and may not widen its persona and skill lists beyond what the person's
// configuration allows (loops.flow_allow). The save check of a candidate (candidateProblems) names each refusal. A candidate that removes `flow` is refused while the base had caps
// (removing it lifts every cap to the ceiling) and allowed when the base had none to lose.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { latestOutput } from "../../src/cli/compose";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { candidateProblems } from "../../src/modules/loop-stage";
import type { ManifestFile } from "../../src/modules/loop-write";
import { loadRegistry } from "../../src/modules/registry-record";
import { loadLoops } from "../../src/pipeline/loops";
import { copySample } from "../helpers/sample-root";

const TARGET = "flowtest";
const LOOP_FILE = "loops/flowtest.yaml";
const BASE = `kind: loop
id: flowtest
title: Flow test
version: 1
profile: investigation
entry: frame
stages: [frame, plan, research, assemble, checks, evaluate, challenge, publish, feedback]
flow:
  caps: { replans: 2, senior_data_requests: 1, total_backedges: 3 }
  routes_back: { evidence: research }
  pack: digest
  personas: [analyst]
  skills: [ask-the-person]
  optional: [challenge]
`;
let dir: string;
let root: string;
let config: Config;
let wb: Workbench;

function write(flowTail: string): void {
  writeFileSync(join(root, "loops", "flowtest.yaml"), BASE.slice(0, BASE.indexOf("flow:")) + flowTail);
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "flow-save-"));
  root = join(dir, "sample");
  copySample(root);
  writeFileSync(join(root, "context", "personas", "osint-analyst.md"), readFileSync(join(root, "context", "personas", "analyst.md"), "utf8").replace("id: analyst", "id: osint-analyst"));
  writeFileSync(join(root, "loops", "flowtest.yaml"), BASE);
  const base = loadConfig({ env: {}, home: dir, repoRoot: dir });
  config = { ...base, data_dir: join(dir, "wb"), roots: [{ path: root, trusted: true, credentials: [] }], loops: { ...base.loops, store: join(dir, "wb", "loops"), imports: join(dir, "wb", "imported") } };
  wb = Workbench.open(config.data_dir, { onError: () => {} });
});
afterEach(() => {
  wb.close();
  rmSync(dir, { recursive: true, force: true });
});

function rules(candidate: string, allow: { personas?: string[]; skills?: string[] } = {}): string[] {
  const cfg: Config = { ...config, loops: { ...config.loops, flow_allow: { personas: allow.personas ?? [], skills: allow.skills ?? [] } } };
  const registry = loadRegistry(cfg.roots, { chain: wb.chain, content: wb.chainBlobs });
  const loops = loadLoops(registry, { registry, content: wb.chainBlobs, chain: wb.chain, trusted: [root], output: (l, o) => latestOutput(wb.chain, wb.chainBlobs, l, o) }, { max_depth: 2, max_children: 8 });
  expect(loops.problems(TARGET).filter((p) => !p.includes("no loop manifest"))).toEqual([]);
  const file: ManifestFile = { path: LOOP_FILE, text: candidate.replace("\nversion: 1\n", "\nversion: 2\n") };
  return candidateProblems({ config: cfg, chain: wb.chain, content: wb.chainBlobs, secrets: [], registry, loops }, root, [file], TARGET);
}
const edit = (from: string, to: string): string => { if (!BASE.includes(from)) throw new Error(from); return BASE.replace(from, to); };
const F = `${LOOP_FILE}: `;

test("lowering a cap, keeping every cap, and adding a cap the base lacked each pass", () => {
  expect(rules(edit("replans: 2", "replans: 1"))).toEqual([]);
  expect(rules(edit("replans: 2", "replans: 0"))).toEqual([]);
  expect(rules(BASE)).toEqual([]);
  expect(rules(edit("total_backedges: 3 }", "total_backedges: 3, adversarial_routebacks: 2 }"))).toEqual([]);
});

test("a candidate that raises any cap above the base version's value is refused, naming the cap", () => {
  expect(rules(edit("replans: 2", "replans: 3"))).toEqual([`${F}a candidate lowers a cap or keeps it, never raises it: flow.caps.replans is 2 and the candidate makes it 3`]);
  expect(rules(edit("senior_data_requests: 1", "senior_data_requests: 2"))).toEqual([`${F}a candidate lowers a cap or keeps it, never raises it: flow.caps.senior_data_requests is 1 and the candidate makes it 2`]);
  expect(rules(edit("total_backedges: 3", "total_backedges: 8"))).toEqual([`${F}a candidate lowers a cap or keeps it, never raises it: flow.caps.total_backedges is 3 and the candidate makes it 8`]);
});

test("a cap the base had and the candidate leaves out is refused: leaving it out lifts it to the ceiling", () => {
  expect(rules(edit("replans: 2, ", ""))).toEqual([`${F}a candidate lowers a cap or keeps it, never raises it: flow.caps.replans is 2 and the candidate leaves it out, which lifts it to the ceiling`]);
});

test("a persona or a skill outside the person's allow-list is refused; one the configuration allows, or one the base already had, is not", () => {
  expect(rules(edit("personas: [analyst]", "personas: [analyst, osint-analyst]"))).toEqual([`${F}a candidate may add only a persona the configuration allows (loops.flow_allow.personas): "osint-analyst" is not listed`]);
  expect(rules(edit("personas: [analyst]", "personas: [analyst, osint-analyst]"), { personas: ["osint-analyst"] })).toEqual([]);
  expect(rules(edit("skills: [ask-the-person]", "skills: [ask-the-person, find-the-device]"))).toEqual([`${F}a candidate may add only a skill the configuration allows (loops.flow_allow.skills): "find-the-device" is not listed`]);
  expect(rules(edit("skills: [ask-the-person]", "skills: [ask-the-person, find-the-device]"), { skills: ["find-the-device"] })).toEqual([]);
  // dropping one is narrowing
  expect(rules(edit("personas: [analyst]", "personas: []"))).toEqual([]);
  // an allow-list entry in another case is no entry
  expect(rules(edit("personas: [analyst]", "personas: [analyst, osint-analyst]"), { personas: ["Osint-Analyst"] })).toHaveLength(1);
});

test("what is not a cap, a persona or a skill stays as the base wrote it: routes_back, pack and optional", () => {
  const LINE = (k: string) => `${F}a candidate changes the caps, personas and skills of a flow only (lower caps, fewer personas and skills): not its ${k}`;
  expect(rules(edit("routes_back: { evidence: research }", "routes_back: { evidence: assemble }"))).toEqual([LINE("routes_back")]);
  expect(rules(edit("pack: digest", "pack: full"))).toEqual([LINE("pack")]);
  expect(rules(edit("optional: [challenge]", "optional: []"))).toEqual([LINE("optional")]);
});

test("a candidate that removes flow while the base had caps is refused; one whose base had no caps may drop it", () => {
  const head = BASE.slice(0, BASE.indexOf("flow:"));
  expect(rules(head)).toEqual([`${F}a candidate may not remove the flow of a loop that caps its work: without it every cap is lifted to the ceiling`]);
  // a base with a flow and no caps: nothing to lift
  write("flow:\n  pack: digest\n");
  expect(rules(head)).toEqual([`${F}a candidate changes the caps, personas and skills of a flow only (lower caps, fewer personas and skills): not its pack`]);
  // a base with no flow at all gains none
  write("");
  expect(rules(BASE)).toEqual([`${F}a candidate may not add a flow to a loop that has none`]);
});
