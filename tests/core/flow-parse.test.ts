// CTI flow, task 1: a loop declares `flow` (caps, routes_back, pack, personas, skills, optional, checks, lessons). parseLoop checks it with ONE shared function and refuses every
// spelling that is not exactly the canonical one, each with its own sentence; a manifest with no `flow` is exactly what it was (same object, same hash).
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_FLOW_CEILING } from "../../src/core/flow";
import { Workbench } from "../../src/core/workbench";
import { latestOutput } from "../../src/cli/compose";
import { loadConfig } from "../../src/modules/config";
import { loadRegistry } from "../../src/modules/registry-record";
import { loadLoops, parseLoop } from "../../src/pipeline/loops";
import { manifestFromBytes } from "../../src/pipeline/components";
import { copySample } from "../helpers/sample-root";

const STAGES = ["frame", "plan", "research", "assemble", "checks", "evaluate", "challenge", "publish", "feedback"];
const PERSONAS = ["analyst", "osint-analyst"];
const SKILLS = ["writing-guide", "sat-ach"];
const ctx = {
  ceiling: DEFAULT_FLOW_CEILING,
  has: (kind: string, id: string): boolean => (kind === "persona" ? PERSONAS.includes(id) : kind === "skill" ? SKILLS.includes(id) : false),
  stage: (id: string): { role: string; on_fail: string | null } | null => (STAGES.includes(id) ? { role: id, on_fail: null } : null),
};
const FULL = `
flow:
  caps: { replans: 2, loose_ends_passes: 1, loose_ends_per_pass: 3, senior_data_requests: 1, adversarial_routebacks: 2, total_backedges: 6, parallel_analysts: 2, token_budget: 600000, soft_budget_fraction: 0.8 }
  routes_back: { evidence: research, reasoning: assemble, bias: assemble, fallacy: assemble }
  pack: digest
  personas: [analyst, osint-analyst]
  skills: [writing-guide, sat-ach]
  optional: [challenge]
`;
const textOf = (flow: string, stages = `[${STAGES.join(", ")}]`): string => `kind: loop\nid: t\ntitle: T\nversion: 1\nprofile: investigation\nentry: frame\nstages: ${stages}\n${flow}`;
const loop = (flow: string, stages?: string) => manifestFromBytes(new TextEncoder().encode(textOf(flow, stages)), { kind: "loop", id: "t", root: "", path: "t.yaml" });
const refusal = (flow: string, stages?: string): unknown => parseLoop(loop(flow, stages), { ...ctx, text: textOf(flow, stages) });
const caps = (c: string): string => `flow:\n  caps: { ${c} }\n`;

test("a full flow block is accepted and returned as written", () => {
  const r = parseLoop(loop(FULL), { ...ctx, text: textOf(FULL) });
  expect(typeof r).toBe("object");
  expect((r as { flow?: unknown }).flow).toEqual({
    caps: { replans: 2, loose_ends_passes: 1, loose_ends_per_pass: 3, senior_data_requests: 1, adversarial_routebacks: 2, total_backedges: 6, parallel_analysts: 2, token_budget: 600000, soft_budget_fraction: 0.8 },
    routes_back: { evidence: "research", reasoning: "assemble", bias: "assemble", fallacy: "assemble" },
    pack: "digest", personas: ["analyst", "osint-analyst"], skills: ["writing-guide", "sat-ach"], optional: ["challenge"],
  });
});

test("a cap that is not a whole number, is negative, is the string \"2\" or is 2.0 written as a string is refused with the sentence", () => {
  for (const [spelling, shown] of [["1.5", "1.5"], ["-1", "-1"], ['"2"', '"2"'], ['"2.0"', '"2.0"'], ["true", "true"]] as const) {
    expect(refusal(caps(`replans: ${spelling}`))).toBe(`the loop's flow.caps.replans must be a whole number, 0 or more, not ${shown}`);
  }
});

test("a cap at the ceiling is accepted and one over is refused; 0 is a cap", () => {
  expect(typeof refusal(caps("replans: 3"))).toBe("object");
  expect(typeof refusal(caps("replans: 0"))).toBe("object");
  expect(refusal(caps("replans: 4"))).toBe("the loop's flow.caps.replans is 4, over the ceiling of 3 (loops.flow_ceiling)");
  expect(refusal(caps("total_backedges: 9"))).toBe("the loop's flow.caps.total_backedges is 9, over the ceiling of 8 (loops.flow_ceiling)");
  expect(refusal(caps("parallel_analysts: 4"))).toBe("the loop's flow.caps.parallel_analysts is 4, over the ceiling of 3 (loops.flow_ceiling)");
  expect(refusal(caps("loose_ends_per_pass: 4"))).toBe("the loop's flow.caps.loose_ends_per_pass is 4, over the ceiling of 3 (loops.flow_ceiling)");
  expect(typeof refusal(caps("soft_budget_fraction: 1"))).toBe("object");
  expect(refusal(caps("soft_budget_fraction: 1.01"))).toBe("the loop's flow.caps.soft_budget_fraction must be a number above 0 and at most 1, not 1.01");
  expect(refusal(caps("soft_budget_fraction: 0"))).toBe("the loop's flow.caps.soft_budget_fraction must be a number above 0 and at most 1, not 0");
});

test("a padded or differently cased cap key, an unknown cap, and a cap in another place are each refused naming the key", () => {
  const CAPS = "replans, loose_ends_passes, loose_ends_per_pass, senior_data_requests, adversarial_routebacks, total_backedges, parallel_analysts, token_budget, soft_budget_fraction, plan_subgoals, planned_lookups";
  expect(refusal(caps('" replans": 1'))).toBe(`the loop's flow.caps names " replans", which is no cap (the caps are ${CAPS})`);
  expect(refusal(caps("Replans: 1"))).toBe(`the loop's flow.caps names "Replans", which is no cap (the caps are ${CAPS})`);
  expect(refusal(caps("max_everything: 1"))).toBe(`the loop's flow.caps names "max_everything", which is no cap (the caps are ${CAPS})`);
  expect(refusal("flow:\n  replans: 1\n")).toBe(`the loop's flow names "replans", which is no part of a flow (caps, routes_back, pack, personas, skills, optional, checks, lessons, sections, research, drafting, empty_lookups, revisions, audit, section_caps, review_calls)`);
  expect(refusal("flow:\n  caps: { replans: 1 }\n  extra: 1\n")).toBe(`the loop's flow names "extra", which is no part of a flow (caps, routes_back, pack, personas, skills, optional, checks, lessons, sections, research, drafting, empty_lookups, revisions, audit, section_caps, review_calls)`);
});

test("a repeated key in the flow block is refused (YAML keeps the last one silently)", () => {
  expect(refusal("flow:\n  caps:\n    replans: 1\n    replans: 2\n")).toBe(`the loop's flow repeats the key "replans"`);
  expect(refusal(caps("replans: 1, replans: 2"))).toBe(`the loop's flow repeats the key "replans"`);
  expect(refusal("flow:\n  pack: digest\n  pack: full\n")).toBe(`the loop's flow repeats the key "pack"`);
});

test("routes_back: a target that is not a stage of the loop, an unknown class, a class in another case", () => {
  expect(refusal("flow:\n  routes_back: { evidence: nowhere }\n")).toBe(`the loop's flow.routes_back.evidence names "nowhere", which is not a stage of this loop`);
  expect(refusal("flow:\n  routes_back: { Evidence: research }\n")).toBe(`the loop's flow.routes_back names the class "Evidence", which is not one of evidence, reasoning, bias, fallacy`);
  expect(refusal("flow:\n  routes_back: { style: research }\n")).toBe(`the loop's flow.routes_back names the class "style", which is not one of evidence, reasoning, bias, fallacy`);
  expect(refusal('flow:\n  routes_back: { "evidence ": research }\n')).toBe(`the loop's flow.routes_back names the class "evidence ", which is not one of evidence, reasoning, bias, fallacy`);
  expect(refusal("flow:\n  routes_back: { evidence: Research }\n")).toBe(`the loop's flow.routes_back.evidence names "Research", which is not a stage of this loop`);
});

test("optional: the entry stage, a stage that is not in the loop, a stage listed twice", () => {
  expect(refusal("flow:\n  optional: [frame]\n")).toBe(`the loop's flow.optional names "frame", the entry stage, which cannot be skipped`);
  expect(refusal("flow:\n  optional: [loose-ends]\n")).toBe(`the loop's flow.optional names "loose-ends", which is not a stage of this loop`);
  expect(refusal("flow:\n  optional: [challenge, challenge]\n")).toBe(`the loop's flow.optional lists "challenge" twice`);
});

test("pack: digest needs an assemble stage; any other spelling of the mode is refused", () => {
  expect(refusal("flow:\n  pack: digest\n", "[frame, plan, research, checks, publish, feedback]")).toBe("the loop's flow.pack is digest, and the loop has no assemble stage");
  expect(typeof refusal("flow:\n  pack: full\n", "[frame, plan, research, checks, publish, feedback]")).toBe("object");
  expect(refusal("flow:\n  pack: Digest\n")).toBe(`the loop's flow.pack is "Digest"; it is digest or full`);
  expect(refusal('flow:\n  pack: "digest "\n')).toBe(`the loop's flow.pack is "digest "; it is digest or full`);
});

test("total_backedges: below the largest single cap, or above the sum of the others, is refused; at each bound it is accepted", () => {
  const edge = "replans: 2, senior_data_requests: 1, adversarial_routebacks: 2, loose_ends_passes: 1";
  expect(typeof refusal(caps(`${edge}, total_backedges: 2`))).toBe("object");
  expect(typeof refusal(caps(`${edge}, total_backedges: 6`))).toBe("object");
  expect(refusal(caps(`${edge}, total_backedges: 1`))).toBe("the loop's flow.caps.total_backedges is 1, below its largest single cap (replans, 2)");
  expect(refusal(caps(`${edge}, total_backedges: 7`))).toBe("the loop's flow.caps.total_backedges is 7, above the sum of the other caps (6): it could never bind");
});

test("a persona or a skill that the registry does not have, or lists twice, is refused", () => {
  expect(refusal("flow:\n  personas: [analyst, ghost]\n")).toBe(`the loop's flow.personas names "ghost", which is no persona here`);
  expect(refusal("flow:\n  skills: [sat-ach, nothing]\n")).toBe(`the loop's flow.skills names "nothing", which is no skill here`);
  expect(refusal("flow:\n  personas: [analyst, analyst]\n")).toBe(`the loop's flow.personas lists "analyst" twice`);
  expect(refusal("flow:\n  personas: [Analyst]\n")).toBe(`the loop's flow.personas names "Analyst", which is no persona here`);
});

test("a flow that is not a mapping is refused", () => {
  expect(refusal("flow: [caps]\n")).toBe("the loop's flow must be a mapping");
  expect(refusal("flow: 3\n")).toBe("the loop's flow must be a mapping");
});

test("a manifest with no flow is exactly what it was: the same fields, no flow key, and the same loop hashes", () => {
  const dir = mkdtempSync(join(tmpdir(), "flow-parse-"));
  const wb0: { wb?: Workbench } = {};
  try {
    const root = join(dir, "sample");
    copySample(root);
    const base = loadConfig({ env: {}, home: dir, repoRoot: dir });
    const config = { ...base, data_dir: join(dir, "wb"), roots: [{ path: root, trusted: true, credentials: [] }] };
    const wb = Workbench.open(config.data_dir, { onError: () => {} });
    wb0.wb = wb;
    const registry = loadRegistry(config.roots, { chain: wb.chain, content: wb.chainBlobs });
    const loops = loadLoops(registry, { registry, content: wb.chainBlobs, chain: wb.chain, trusted: [root], output: (l, o) => latestOutput(wb.chain, wb.chainBlobs, l, o) }, { max_depth: 2, max_children: 8 });
    // recorded before the flow work (slice 25, 0.29.0)
    const RECORDED: Record<string, string> = {
      "device-check": "77e346220a1224ce09578f205eae7d4bd81ca038815e1ecf8869450bf7efe677",
      improve: "60686fd3530f5d5e7aa44d1b5810e5c3ae30686bb8239f8591683f0e88d381dc",
      investigation: "ec2e79367acfc215dbbc23642eb0039c9d2f67971ab12618618fd04f68b35c1c",
      triage: "a355a2cb8ccf568944042d0db18e5bd8e775bbdd196a8ab9c4f62519b3b642b2",
      // names the unknown-device lane set: its hash changed when the set was wired in; every other loop is as it was
      "unknown-device": "2ac94734a47c523ac3800e1f3a0275cd04f6b677201c657a05820b014d475a4b",
    };
    const got = Object.fromEntries(loops.list().map((l) => [l.id, l.loop?.pipeline.hash ?? `problem: ${l.problems.join("; ")}`]));
    expect(got).toEqual(RECORDED);
    const inv = loops.current("investigation")!;
    expect(Object.hasOwn(inv.manifest, "flow")).toBe(false);
    expect(Object.hasOwn(inv.lock, "flow")).toBe(false);
    expect(Object.hasOwn(inv.pipeline, "flow")).toBe(false);
    expect(Object.keys(inv.manifest).sort()).toEqual(["about", "case_type", "components", "entry", "hash", "id", "implicit", "inputs", "outputs", "path", "profile", "root", "stages", "title", "uses", "version"]);
  } finally {
    wb0.wb?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the configuration carries the person-owned ceiling and the improve loop's persona and skill allow-list: absent unless the file sets them, defaults filled in, a value that is not a whole number refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "flow-config-"));
  try {
    const at = (text: string): string => { const p = join(dir, `c${Math.random().toString(36).slice(2)}.yaml`); writeFileSync(p, text); return p; };
    const absent = loadConfig({ env: {}, home: dir, repoRoot: dir });
    expect(absent.loops.flow_ceiling).toBeUndefined();
    expect(absent.loops.flow_allow).toBeUndefined();
    const set = loadConfig({ path: at("data_dir: /d\nloops:\n  flow_ceiling: { replans: 1 }\n  flow_allow: { personas: [osint-analyst] }\n"), env: {}, home: dir, repoRoot: dir });
    expect(set.loops.flow_ceiling).toEqual({ ...DEFAULT_FLOW_CEILING, replans: 1 });
    expect(set.loops.flow_allow).toEqual({ personas: ["osint-analyst"], skills: [] });
    for (const bad of ["flow_ceiling: { replans: 1.5 }", "flow_ceiling: { replans: -1 }", 'flow_ceiling: { replans: "2" }', "flow_ceiling: { Replans: 2 }", "flow_ceiling: { soft_budget_fraction: 1 }", "flow_allow: { personas: [1] }"]) {
      expect(() => loadConfig({ path: at(`data_dir: /d\nloops:\n  ${bad}\n`), env: {}, home: dir, repoRoot: dir })).toThrow();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("drafting and empty_lookups take one value each; empty_lookups is for planned research", () => {
  expect(typeof refusal("flow:\n  drafting: batch\n")).toBe("object");
  expect(refusal("flow:\n  drafting: Batch\n")).toBe(`the loop's flow.drafting is "Batch"; it is batch or left out`);
  expect(refusal("flow:\n  empty_lookups: gap\n")).toBe("the loop's flow.empty_lookups is for a loop with flow.research planned");
  expect(typeof refusal("flow:\n  research: planned\n  empty_lookups: gap\n  caps: { plan_subgoals: 6, planned_lookups: 40 }\n")).toBe("object");
  expect(refusal("flow:\n  research: planned\n  empty_lookups: skip\n  caps: { plan_subgoals: 6, planned_lookups: 40 }\n")).toBe(`the loop's flow.empty_lookups is "skip"; it is gap or left out`);
});

test("revisions takes one value and is for batch drafting", () => {
  expect(typeof refusal("flow:\n  drafting: batch\n  revisions: keep\n")).toBe("object");
  expect(refusal("flow:\n  drafting: batch\n  revisions: Keep\n")).toBe(`the loop's flow.revisions is "Keep"; it is keep or left out`);
  expect(refusal("flow:\n  revisions: keep\n")).toBe("the loop's flow.revisions is for a loop with flow.drafting batch");
});

test("audit and section_caps are for batch drafting, and each takes the values it names; review_calls takes batch", () => {
  expect(typeof refusal("flow:\n  drafting: batch\n  audit: required\n  section_caps: { summary: 600 }\n  review_calls: batch\n")).toBe("object");
  expect(refusal("flow:\n  drafting: batch\n  audit: true\n")).toBe("the loop's flow.audit is true; it is required or left out");
  expect(refusal("flow:\n  audit: required\n")).toBe("the loop's flow.audit is for a loop with flow.drafting batch");
  expect(refusal("flow:\n  section_caps: { summary: 600 }\n")).toBe("the loop's flow.section_caps is for a loop with flow.drafting batch");
  expect(refusal("flow:\n  drafting: batch\n  section_caps: { outlook: 600 }\n")).toBe(`the loop's flow.section_caps names "outlook", which is not one of summary, gaps_and_limits, alternatives, assessment`);
  expect(refusal("flow:\n  drafting: batch\n  section_caps: { summary: 0 }\n")).toBe("the loop's flow.section_caps.summary is 0; it is a whole number from 1 to 4000");
  expect(refusal("flow:\n  drafting: batch\n  section_caps: 600\n")).toBe("the loop's flow.section_caps must name sections and their most characters");
  expect(refusal("flow:\n  review_calls: one\n")).toBe(`the loop's flow.review_calls is "one"; it is batch or left out`);
});
