// CTI flow, task 6b: `synth build --cti` (PATH v0.14.0's opt-in build parameter, stack layout only): the setup records `cti: true`, has the cti-rollup case type and the product fields the cti truths score, and its tasks are made on a
// named loop and may be started. A setup built without it is as it was. Built under the scratch folder. Synthetic only.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { TINY_PARAMS } from "pivot/synth/params";
import { readGroundTruth } from "pivot/synth/truth";
import { partsProblem } from "../../src/core/parts";
import { compose } from "../../src/cli/compose";
import { loadChecks } from "../../src/pipeline/manifests";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { setupOf, SynthRefused } from "../../src/synth/setup";
import { cleanEnv } from "../helpers/clean-env";
import { scratchDir } from "../helpers/scratch";

const REPO = join(import.meta.dir, "..", "..");
const CLI = join(REPO, "src", "cli", "synth.ts");
const PARAMS = { ...TINY_PARAMS, layout: "stack" as const };
let tmp: string;
let cti: Built | null = null;
let plain: Built;
let failed: string | null = null;
const run = (args: string[]): { code: number | null; out: string; err: string } => {
  const r = Bun.spawnSync(["bun", "run", CLI, ...args], { cwd: REPO, timeout: 240_000, env: cleanEnv(join(tmp, "home")), stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const text = (b: Built, ...path: string[]): string => readFileSync(join(b.dir, "root", ...path), "utf8");
const cfg = (): string[] => ["--config", cti!.config];

beforeAll(() => {
  tmp = scratchDir("cti-setup-");
  plain = buildSetup(join(tmp, "plain"), { params: PARAMS, model: "scripted" }, null);
  try { cti = buildSetup(join(tmp, "cti"), { params: { ...PARAMS, cti: true } as never, model: "scripted" }, null); } catch (e) { failed = (e as Error).message; }
}, 600_000);
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

test("a cti setup builds and loads, records cti true, and a plain stack setup records no such key", () => {
  expect(failed).toBeNull();
  expect(cti!.setup.params).toMatchObject({ layout: "stack", cti: true });
  expect(Object.keys(plain.setup.params)).not.toContain("cti");
  expect(setupOf(loadConfig({ path: cti!.config, env: {}, home: tmp })).setup.params.cti).toBe(true);
});

test("only the cti setup has the case type and the two product fields, its analyst states entities as every stack setup's does, and no seed script holds a rollup task", () => {
  for (const [file, word] of [["case-types.yaml", "cti-rollup"], ["context/schemas/product.yaml", '"judgments"'], ["context/schemas/product.yaml", '"claims"'], ["context/schemas/assemble-output.yaml", '"judgments"'], ["context/schemas/assemble-output.yaml", '"claims"']] as const) {
    expect(text(cti!, file), `${file} ${word}`).toContain(word);
    expect(text(plain, file), `${file} ${word}`).not.toContain(word);
  }
  expect(text(cti!, "stages", "assemble.yaml")).toContain("propose_facts");
  for (const f of readdirSync(join(cti!.dir, "root", "scripts"))) expect(text(cti!, "scripts", f)).not.toContain("Open-source rollup");
});

const CTI_ONLY = [
  "loops/cti-lite-2.yaml", "loops/cti-rollup-6.yaml", "context/cti-lite-2-profile.yaml", "context/cti-rollup-6-profile.yaml",
  "context/skills/cti-planning.md", "context/skills/cti-collection.md", "checks/18-bluf-noted.yaml", "playbooks/cti-actor-reporting.yaml", "playbooks/cti-cve-reporting.yaml", "playbooks/cti-nation-reporting.yaml",
];

test("only the cti setup has the planning content: the two new loop versions, their skills, the reporting playbooks, and a publish seat a persona can sign for", () => {
  expect(failed).toBeNull();
  for (const rel of CTI_ONLY) {
    expect(existsSync(join(cti!.dir, "root", rel)), rel).toBe(true);
    expect(existsSync(join(plain.dir, "root", rel)), rel).toBe(false);
  }
  expect(text(plain, "orgs", "acme.yaml")).not.toContain("loop: cti-");
  const config = loadConfig({ path: cti!.config, env: {}, home: tmp });
  const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, memory: config.memory.store });
  const composed = compose(config, wb);
  try {
    expect(composed.problems).toEqual([]);
    for (const id of ["cti-lite-2", "cti-rollup-6"]) expect(composed.deps.loops!.problems(id), id).toEqual([]);
    const registry = composed.deps.registry;
    for (const kind of ["actor", "cve", "nation"]) expect(registry.playbook(`cti-${kind}-reporting`)?.steps.map((s) => s.pivot), kind).toEqual([`${kind}_to_reports`, "report_to_claims"]);
    // what the guidance names exists
    for (const f of ["cti-planning.md", "cti-collection.md"]) {
      for (const [id] of text(cti!, "context", "skills", f).matchAll(/\b[a-z]+_to_[a-z]+\b/g)) expect(registry.pivot(id), `${f} ${id}`).not.toBeNull();
    }
    const gates = (Bun.YAML.parse(text(cti!, "orgs", "acme.yaml")) as { gates: { loop: string; stage: string; signers: unknown }[] }).gates;
    expect(gates.filter((g) => g.loop.startsWith("cti-")).map((g) => [g.loop, g.stage, g.signers])).toEqual([
      ["cti-lite-2", "publish", { seats: ["threat-analyst"] }], ["cti-rollup-6", "publish", { seats: ["threat-analyst"] }],
      ["cti-lite-3", "publish", { seats: ["threat-analyst"] }], ["cti-rollup-7", "publish", { seats: ["threat-analyst"] }],
      ["cti-lite-4", "publish", { seats: ["threat-analyst"] }], ["cti-rollup-8", "publish", { seats: ["threat-analyst"] }],
      ["cti-lite-5", "publish", { seats: ["threat-analyst"] }], ["cti-rollup-9", "publish", { seats: ["threat-analyst"] }],
      ["cti-lite-6", "publish", { seats: ["threat-analyst"] }], ["cti-rollup-10", "publish", { seats: ["threat-analyst"] }],
    ]);
  } finally {
    composed.close();
    wb.close();
  }
});

test("the new CTI loops note the BLUF check and are not sent back by it; the older loops keep the blocking check", () => {
  expect(failed).toBeNull();
  const config = loadConfig({ path: cti!.config, env: {}, home: tmp });
  const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, memory: config.memory.store });
  const composed = compose(config, wb);
  try {
    const { opt_in: checks, problems } = loadChecks(composed.deps.registry);
    expect(problems).toEqual([]);
    const of = (id: string) => checks.find((c) => c.id === id);
    expect(of("bluf-noted")).toMatchObject({ blocking: false, opt_in: true, script: "12-bluf.ts" });
    expect(of("bluf")).toMatchObject({ blocking: true, opt_in: true, script: "12-bluf.ts" });
    const listed = (loop: string): string[] => (Bun.YAML.parse(text(cti!, "loops", `${loop}.yaml`)) as { flow: { checks: string[] } }).flow.checks;
    for (const id of ["cti-lite-2", "cti-rollup-6"]) {
      expect(listed(id), id).toContain("bluf-noted");
      expect(listed(id), id).not.toContain("bluf");
    }
    for (const id of ["cti-lite", "cti-rollup-5"]) expect(listed(id), id).toContain("bluf");
  } finally {
    composed.close();
    wb.close();
  }
});

test("the planner of the new CTI loops is told a plan that needs lookups has a route sub-goal, not a playbook alone", () => {
  expect(failed).toBeNull();
  expect(text(cti!, "context", "skills", "cti-planning.md")).toContain("A plan for a question that needs lookups MUST have at least one route sub-goal");
  for (const f of ["cti-lite-2-profile.yaml", "cti-rollup-6-profile.yaml"]) expect(text(cti!, "context", f), f).toContain("at least one sub-goal with a route");
});

const PLANNED = ["loops/cti-lite-3.yaml", "loops/cti-rollup-7.yaml", "context/cti-lite-3-profile.yaml", "context/cti-rollup-7-profile.yaml",
  "context/skills/cti-planning-routes.md", "context/skills/cti-collection-planned.md", "context/procedures/research-planned.md"];

test("the planned-research versions are a cti setup's only: they opt in, offer no run_step, and their guidance names the report-to-indicator pivots that exist", () => {
  expect(failed).toBeNull();
  for (const rel of PLANNED) {
    expect(existsSync(join(cti!.dir, "root", rel)), rel).toBe(true);
    expect(existsSync(join(plain.dir, "root", rel)), rel).toBe(false);
  }
  const config = loadConfig({ path: cti!.config, env: {}, home: tmp });
  const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, memory: config.memory.store });
  const composed = compose(config, wb);
  try {
    for (const id of ["cti-lite-3", "cti-rollup-7"]) {
      expect(composed.deps.loops!.problems(id), id).toEqual([]);
      const loop = composed.deps.loops!.current(id)!;
      expect(loop.pipeline.flow?.research, id).toBe("planned");
      expect(loop.pipeline.stages.find((s) => s.role === "research")!.tools, id).not.toContain("run_step");
    }
    for (const id of ["cti-lite-2", "cti-rollup-6"]) expect(composed.deps.loops!.current(id)!.pipeline.flow?.research, id).toBeUndefined();
    const planning = text(cti!, "context", "skills", "cti-planning-routes.md");
    for (const id of ["report_to_addresses", "report_to_domains", "report_to_hashes"]) {
      expect(planning, id).toContain(id);
      expect(composed.deps.registry.pivot(id), id).not.toBeNull();
    }
    for (const f of ["cti-planning-routes.md", "cti-collection-planned.md"]) {
      for (const [id] of text(cti!, "context", "skills", f).matchAll(/\b[a-z]+_to_[a-z]+\b/g)) expect(composed.deps.registry.pivot(id), `${f} ${id}`).not.toBeNull();
      expect(text(cti!, "context", "skills", f), f).not.toMatch(/no (planned route|pivot leads)/i);
    }
    // the route the guidance gives is one the finder offers
    const routes = composed.deps.seeker.routes(["nation"], "address", { allow_unconfirmed: false, max_weight: null, max_hops: 4 }).map((r) => r.hops.map((h) => h.pivot).join(" "));
    expect(routes).toContain("nation_to_reports report_to_addresses");
    // the guidance shows a plan the planner can copy: every sub-goal holds a route list (empty for a playbook), no value is a placeholder, and each route is one the finder offers
    const example = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(planning)?.[1] ?? "{}") as { subgoals?: { have: { type: string; value: string }[]; route: string[]; playbook?: string }[] };
    expect(example.subgoals?.length ?? 0).toBeGreaterThan(2);
    for (const g of example.subgoals!) {
      expect(Array.isArray(g.route)).toBe(true);
      expect(g.have.map((h) => h.type)).toEqual(["nation"]);
      if (g.playbook !== undefined) { expect(g.route).toEqual([]); expect(composed.deps.registry.playbook(g.playbook)).not.toBeNull(); continue; }
      const last = composed.deps.registry.pivot(g.route.at(-1)!)!.to;
      expect(composed.deps.seeker.routes(["nation"], last, { allow_unconfirmed: false, max_weight: null, max_hops: 4 }).map((r) => r.hops.map((h) => h.pivot).join(" "))).toContain(g.route.join(" "));
    }
  } finally {
    composed.close();
    wb.close();
  }
});

test("the batch-drafting versions are a cti setup's only: they keep planned research, opt in to batch drafting and recorded gaps, and name the one-reply procedure", () => {
  expect(failed).toBeNull();
  for (const rel of ["loops/cti-lite-4.yaml", "loops/cti-rollup-8.yaml", "context/cti-lite-4-profile.yaml", "context/cti-rollup-8-profile.yaml", "context/procedures/assemble-batch-sop.md"]) {
    expect(existsSync(join(cti!.dir, "root", rel)), rel).toBe(true);
    expect(existsSync(join(plain.dir, "root", rel)), rel).toBe(false);
  }
  const config = loadConfig({ path: cti!.config, env: {}, home: tmp });
  const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, memory: config.memory.store });
  const composed = compose(config, wb);
  try {
    for (const [id, before] of [["cti-lite-4", "cti-lite-3"], ["cti-rollup-8", "cti-rollup-7"]] as const) {
      expect(composed.deps.loops!.problems(id), id).toEqual([]);
      const loop = composed.deps.loops!.current(id)!;
      const old = composed.deps.loops!.current(before)!;
      expect(loop.pipeline.flow, id).toMatchObject({ research: "planned", drafting: "batch", empty_lookups: "gap" });
      expect(old.pipeline.flow?.drafting, before).toBeUndefined();
      expect(loop.pipeline.stages.map((s) => s.id), id).toEqual(old.pipeline.stages.map((s) => s.id));
      expect(loop.profile.stages.assemble!.procedure, id).toBe("assemble-batch-sop");
    }
  } finally {
    composed.close();
    wb.close();
  }
});

test("the revision-keeping versions keep the batch flow and add revisions keep; their procedure states the length caps and banned phrases the setup's own check scripts hold", () => {
  expect(failed).toBeNull();
  const config = loadConfig({ path: cti!.config, env: {}, home: tmp });
  const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, memory: config.memory.store });
  const composed = compose(config, wb);
  try {
    for (const [id, before] of [["cti-lite-5", "cti-lite-4"], ["cti-rollup-9", "cti-rollup-8"]] as const) {
      expect(composed.deps.loops!.problems(id), id).toEqual([]);
      const loop = composed.deps.loops!.current(id)!;
      expect(loop.pipeline.flow, id).toMatchObject({ drafting: "batch", revisions: "keep" });
      expect(composed.deps.loops!.current(before)!.pipeline.flow?.revisions, before).toBeUndefined();
      expect([loop.profile.stages.assemble!.procedure, loop.profile.stages.research!.procedure], id).toEqual(["assemble-batch-sop-2", "research-planned-2"]);
    }
  } finally {
    composed.close();
    wb.close();
  }
  const told = text(cti!, "context", "procedures", "assemble-batch-sop-2.md");
  const caps = [.../\["(\w+)", (\d+)\]/g[Symbol.matchAll](text(cti!, "checks", "14-section-lengths.ts"))];
  expect(caps.length).toBe(4);
  for (const [, field, cap] of caps) expect(told, field).toContain(`${field} ${cap}`);
  const banned = JSON.parse(/const BANNED = (\[.*\]);/.exec(text(cti!, "checks", "13-banned-phrases.ts"))![1]!) as string[];
  expect(told).toContain(banned.join(", "));
});

test("the versions that ask for the audit while drafting require it, hold the caps the setup's own length check holds and batch the review calls; their predecessors do not", () => {
  expect(failed).toBeNull();
  const config = loadConfig({ path: cti!.config, env: {}, home: tmp });
  const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, memory: config.memory.store });
  const composed = compose(config, wb);
  const caps = Object.fromEntries([.../\["(\w+)", (\d+)\]/g[Symbol.matchAll](text(cti!, "checks", "14-section-lengths.ts"))].map((m) => [m[1], Number(m[2])]));
  try {
    for (const [id, before] of [["cti-lite-6", "cti-lite-5"], ["cti-rollup-10", "cti-rollup-9"]] as const) {
      expect(composed.deps.loops!.problems(id), id).toEqual([]);
      const flow = composed.deps.loops!.current(id)?.pipeline.flow;
      expect(flow, id).toMatchObject({ drafting: "batch", revisions: "keep", audit: "required", review_calls: "batch", section_caps: caps });
      const was = composed.deps.loops!.current(before)!.pipeline.flow!;
      expect([was.audit, was.section_caps, was.review_calls], before).toEqual([undefined, undefined, undefined]);
    }
  } finally {
    composed.close();
    wb.close();
  }
});

test("the build is refused unless the layout is stack, or when cti is not a boolean; a setup file with another cti is not a setup", () => {
  for (const [name, params, want] of [["generic", { ...TINY_PARAMS, cti: true }, "cti needs the stack layout"], ["string", { ...PARAMS, cti: "yes" }, "cti must be true or false"]] as const) {
    const dir = join(tmp, `refused-${name}`);
    let thrown: unknown = null;
    try { buildSetup(dir, { params: params as never, model: "scripted" }, null); } catch (e) { thrown = e; }
    expect(thrown, name).toBeInstanceOf(SynthRefused);
    expect((thrown as Error).message).toContain(want);
    expect(existsSync(dir)).toBe(false);
  }
  const file = join(plain.dir, "synth.json");
  const good = readFileSync(file, "utf8");
  try {
    writeFileSync(file, good.replace('"layout":"stack"', '"cti":false,"layout":"stack"'));
    expect(() => setupOf(loadConfig({ path: plain.config, env: {}, home: tmp }))).toThrow(SynthRefused);
  } finally {
    writeFileSync(file, good);
  }
});

test("the command line takes --cti on the stack layout only", () => {
  const r = run(["build", join(tmp, "cli-generic"), "--scripted", "--cti", "--seed", "15", "--days", "4"]);
  expect(r.code).toBe(2);
  expect(r.err).toContain("--cti is for --layout stack");
});

test("synth tasks makes the four rollup tasks on the loop named, and --start starts each run", () => {
  expect(failed).toBeNull();
  const unknown = run(["tasks", "--only", "intel-actor", "--loop", "no-such-loop", ...cfg()]);
  expect(unknown.code).toBe(1);
  expect(unknown.err).toContain("no usable loop no-such-loop");
  const r = run(["tasks", "--only", "intel-actor,intel-cve,intel-nation,intel-window", "--loop", "cti-lite", ...cfg()]);
  expect(r.err).toBe("");
  expect(r.out).toContain("intel-window (cti-rollup)");
  const started = run(["tasks", "--only", "story-1", "--loop", "cti-rollup-5", "--start", ...cfg()]);
  expect(started.code).toBe(0);
  const config = loadConfig({ path: cti!.config, env: {}, home: tmp });
  const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, memory: config.memory.store });
  try {
    const states = wb.listCases().map((c) => wb.session(c.id).state);
    expect(states.map((s) => s.loop.id).sort()).toEqual(["cti-lite", "cti-lite", "cti-lite", "cti-lite", "cti-rollup-5"]);
    expect(states.filter((s) => s.run.status !== "none").map((s) => s.loop.id)).toEqual(["cti-rollup-5"]);
  } finally {
    wb.close();
  }
}, 600_000);

test("synth triage takes the loop, the items and --start", () => {
  const items = (JSON.parse(readFileSync(join(plain.dir, "truth", "triage", "queue.json"), "utf8")) as { items: { item: string }[] }).items.map((i) => i.item);
  const wrong = run(["triage", "--only", "q-20990101-0001", "--config", plain.config]);
  expect(wrong.code).toBe(1);
  expect(wrong.err).toContain("q-20990101-0001");
  const r = run(["triage", "--loop", "intake-triage-flow", "--only", items[1]!, "--start", "--config", plain.config]);
  expect(r.err).toBe("");
  expect(r.out).toContain("made 1 triage cases");
  const config = loadConfig({ path: plain.config, env: {}, home: tmp });
  const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, memory: config.memory.store });
  try {
    const states = wb.listCases().map((c) => wb.session(c.id).state);
    expect(states.map((s) => [s.loop.id, s.meta!.asked.includes(items[1]!), s.run.status !== "none"])).toEqual([["intake-triage-flow", true, true]]);
  } finally {
    wb.close();
  }
}, 600_000);

test("each rollup truth of the build is an answer's parts here, and its cluster values are of types the setup's catalogue knows", () => {
  expect(failed).toBeNull();
  const config = loadConfig({ path: cti!.config, env: {}, home: tmp });
  const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, memory: config.memory.store });
  const composed = compose(config, wb);
  try {
  for (const kind of ["actor", "cve", "nation", "window"]) {
    const truth = readGroundTruth(readFileSync(join(cti!.dir, "truth", `intel-${kind}.json`)))!;
    expect(partsProblem(truth.parts, truth.claims_weight), kind).toBeNull();
    const cluster = truth.parts!.find((p) => p.id === "cluster")!;
    if (cluster.scorer !== "set") throw new Error("cluster is a set");
    for (const item of cluster.truth) {
      const at = item.key.indexOf(":");
      expect(composed.deps.runner.observables.matches(item.key.slice(0, at), item.key.slice(at + 1)), item.key).toBe(true);
    }
  }
  } finally {
    composed.close();
    wb.close();
  }
});

test("synth discipline takes a cti setup and adds the flow loops' cases, from their ledgers", () => {
  expect(failed).toBeNull();
  const r = run(["discipline", ...cfg()]);
  expect(r.err).toBe("");
  expect(r.out).toMatch(/flow: [1-9][0-9]* cases; stage passes /);
  const sheet = JSON.parse(readFileSync(join(cti!.dir, "score-discipline.json"), "utf8")) as { cases: unknown[]; flow: { cases: { loop: string }[] } };
  expect(sheet.cases).toEqual([]);
  expect(sheet.flow.cases.map((c) => c.loop)).toContain("cti-rollup-5");
});
