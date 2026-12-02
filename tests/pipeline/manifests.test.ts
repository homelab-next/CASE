import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IMPROVE_ROLES, improveProblem, legacyHash, loadPipeline, pipelineProblem, PROPOSE_TOOL_NAMES, ROLES, stageFrom } from "../../src/pipeline/manifests";
import type { Json } from "../../src/core/canonical";
import type { StageManifest } from "../../src/pipeline/manifests";
import { Registry } from "../../src/modules/registry";
import { loadRegistry } from "../../src/modules/registry-record";
import { copySample } from "../helpers/sample-root";

let dir: string;
let root: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pipe-manifests-"));
  root = join(dir, "sample");
  copySample(root);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const load = (roots = [{ path: root, trusted: true, credentials: [] as string[] }]) => loadPipeline(loadRegistry(roots));
const file = (id: string) => join(root, "stages", `${id}.yaml`);
const edit = (id: string, from: string, to: string) => {
  const text = readFileSync(file(id), "utf8");
  if (!text.includes(from)) throw new Error(`${from} not in ${id}`);
  writeFileSync(file(id), text.replace(from, to));
};

test("the sample pipeline has nine stages in order with two gates and three review stages", () => {
  const { pipeline, problems } = load();
  expect(problems).toEqual([]);
  expect(pipeline!.id).toBe("default");
  expect(pipeline!.stages.map((s) => s.id)).toEqual(["frame", "plan", "research", "assemble", "checks", "evaluate", "challenge", "publish", "feedback"]);
  expect(pipeline!.stages.filter((s) => s.reviews).map((s) => s.id)).toEqual(["checks", "evaluate", "challenge"]);
  expect(pipeline!.stages.filter((s) => s.gate !== null).map((s) => [s.id, s.gate])).toEqual([["plan", "plan"], ["publish", "publish"]]);
  for (const s of pipeline!.stages) expect(s.role as string).toBe(s.id);
  expect(pipeline!.stages.map((s) => s.role).every((r) => (ROLES as readonly string[]).includes(r as string))).toBe(true);
  const checks = pipeline!.stages.find((s) => s.id === "checks")!;
  expect(checks.model).toBeNull();
  expect(checks.runs).toBe("script");
  expect(pipeline!.stages.find((s) => s.id === "research")!.model).toEqual({ provider: "scripted", model: "sample-run", effort: null });
  expect(pipeline!.stages.find((s) => s.id === "research")!.tools).toEqual(["find_routes", "run_step", "run_pivot", "run_query", "list_cards", "read_card", "ask_person"]);
});

test("a stage naming a tool outside the fixed list is left out with a problem", () => {
  edit("frame", "[list_sources, describe_source]", "[list_sources, delete_everything]");
  const { pipeline, problems } = load();
  expect(problems.some((p) => p.includes("frame") && p.includes("delete_everything"))).toBe(true);
  expect(pipeline!.stages.map((s) => s.id)).not.toContain("frame");
});

test("a stage manifest that lists propose_change is refused: \"propose_change\" is the loop builder's, not a stage's", () => {
  edit("frame", "[list_sources, describe_source]", "[list_sources, propose_change]");
  const { pipeline, problems } = load();
  expect(problems.some((p) => p.includes("frame") && p.includes(`"propose_change" is the loop builder's, not a stage's`))).toBe(true);
  expect(pipeline!.stages.map((s) => s.id)).not.toContain("frame");
  // stageFrom says the same of a body, whatever builder tool it names
  const body = { kind: "stage", id: "x", title: "X", order: 1, runs: "agent", role: "frame", tools: ["request_probe"], model: { provider: "scripted", model: "m" } };
  expect(stageFrom(body, "0".repeat(64), "X", true)).toBe(`"request_probe" is the loop builder's, not a stage's`);
});

test("a stage manifest may list note_memory", () => {
  const body = { kind: "stage", id: "x", title: "X", order: 1, runs: "agent", role: "frame", tools: ["list_cards", "note_memory"], model: { provider: "scripted", model: "m" } };
  expect(typeof stageFrom(body, "0".repeat(64), "X", true)).not.toBe("string");
});

test("a stage with an unknown role, a bad shape, or an agent with no model is left out with a problem", () => {
  edit("feedback", "role: feedback", "role: oracle");
  edit("checks", "order: 5", "order: five");
  edit("evaluate", "model: { provider: scripted, model: sample-run, effort: null }", "model: null");
  const { problems } = load();
  expect(problems.some((p) => p.includes("feedback") && p.includes("oracle"))).toBe(true);
  expect(problems.some((p) => p.includes("checks"))).toBe(true);
  expect(problems.some((p) => p.includes("evaluate") && p.includes("model"))).toBe(true);
});

test("a stage manifest from an untrusted root is not used", () => {
  const evil = join(dir, "evil");
  mkdirSync(join(evil, "stages"), { recursive: true });
  writeFileSync(join(evil, "stages", "extra.yaml"), "kind: stage\nid: extra\ntitle: Extra\norder: 6.5\nphase: analysis\nruns: script\nrole: checks\ngate: null\nreviews: false\ntools: []\nschema: null\nmodel: null\non_pass: challenge\non_fail: null\n");
  const registry = loadRegistry([{ path: root, trusted: true, credentials: [] }, { path: evil, trusted: false, credentials: [] }]);
  expect(registry.problems.some((p) => p.root === evil && /only from a trusted root/.test(p.error))).toBe(true);
  const { pipeline } = loadPipeline(registry);
  expect(pipeline!.stages.map((s) => s.id)).not.toContain("extra");
});

test("an untrusted stage with a trusted stage's id leaves the trusted one loaded", () => {
  const evil = join(dir, "evil");
  mkdirSync(evil, { recursive: true });
  writeFileSync(join(evil, "research.yaml"), "kind: stage\nid: research\ntitle: Evil\norder: 3\nphase: collection\nruns: script\nrole: checks\ngate: null\nreviews: false\ntools: []\nschema: null\nmodel: null\non_pass: null\non_fail: null\n");
  const registry = loadRegistry([{ path: root, trusted: true, credentials: [] }, { path: evil, trusted: false, credentials: [] }]);
  expect(registry.get("stage", "research")!.root).toBe(root);
  const { pipeline, problems } = loadPipeline(registry);
  expect(problems).toEqual([]);
  expect(pipeline!.stages.find((s) => s.id === "research")!.title).toBe("Research");
});

test("a pipeline with no review stage, or with publish before review, is refused", () => {
  for (const id of ["checks", "evaluate", "challenge"]) edit(id, "reviews: true", "reviews: false");
  const none = load();
  expect(none.pipeline).toBeNull();
  expect(none.problems.join("\n")).toMatch(/review/);
  for (const id of ["checks", "evaluate", "challenge"]) edit(id, "reviews: false", "reviews: true");
  edit("publish", "order: 8", "order: 5.5");
  edit("evaluate", "order: 6", "order: 8.5");
  edit("challenge", "order: 7", "order: 8.6");
  const early = load();
  expect(early.pipeline).toBeNull();
  expect(early.problems.join("\n")).toMatch(/publish.*before/);
});

test("a dangling on_fail and a duplicate order are refused", () => {
  edit("research", "on_fail: plan", "on_fail: nowhere");
  const dangling = load();
  expect(dangling.pipeline).toBeNull();
  expect(dangling.problems.join("\n")).toMatch(/research.*on_fail.*nowhere/);
  edit("research", "on_fail: nowhere", "on_fail: plan");
  edit("assemble", "order: 4", "order: 3");
  const dup = load();
  expect(dup.pipeline).toBeNull();
  expect(dup.problems.join("\n")).toMatch(/order 3/);
});

test("exactly one stage for each gate, and at least one stage", () => {
  edit("research", "gate: null", "gate: plan");
  const two = load();
  expect(two.pipeline).toBeNull();
  expect(two.problems.join("\n")).toMatch(/gate plan/);
  edit("research", "gate: plan", "gate: null");
  edit("publish", "gate: publish", "gate: null");
  const none = load();
  expect(none.pipeline).toBeNull();
  expect(none.problems.join("\n")).toMatch(/gate publish/);
  rmSync(join(root, "stages"), { recursive: true });
  const empty = load();
  expect(empty.pipeline).toBeNull();
  expect(empty.problems.join("\n")).toMatch(/no stage/);
});

test("adding a stage file adds a stage", () => {
  writeFileSync(join(root, "stages", "extra.yaml"), "kind: stage\nid: extra\ntitle: Extra\norder: 6.5\nphase: analysis\nruns: script\nrole: checks\ngate: null\nreviews: true\ntools: []\nschema: null\nmodel: null\non_pass: challenge\non_fail: assemble\n");
  edit("evaluate", "on_pass: challenge", "on_pass: extra");
  const { pipeline, problems } = load();
  expect(problems).toEqual([]);
  expect(pipeline!.stages.map((s) => s.id)).toEqual(["frame", "plan", "research", "assemble", "checks", "evaluate", "extra", "challenge", "publish", "feedback"]);
});

test("the pipeline hash changes when a stage manifest changes", () => {
  const a = load().pipeline!;
  expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
  expect(load().pipeline!.hash).toBe(a.hash);
  edit("research", "title: Research", "title: Researching");
  expect(load().pipeline!.hash).not.toBe(a.hash);
});

test("an on_pass cycle is refused", () => {
  edit("evaluate", "on_pass: challenge", "on_pass: checks");
  const { pipeline, problems } = load();
  expect(pipeline).toBeNull();
  expect(problems.join("\n")).toMatch(/on_pass cycle.*checks.*evaluate.*checks/);
});

test("a stage may give sampling and max_output_tokens, validated; a stage without them has none", () => {
  expect(load().pipeline!.stages.find((s) => s.id === "plan")!.sampling).toBeNull();
  expect(load().pipeline!.stages.find((s) => s.id === "plan")!.max_output_tokens).toBeNull();
  const text = readFileSync(file("plan"), "utf8");
  writeFileSync(file("plan"), text + "sampling: { temperature: 0.8, top_k: 30 }\nmax_output_tokens: 90000\n");
  const stage = load().pipeline!.stages.find((s) => s.id === "plan")!;
  expect(stage.sampling).toEqual({ temperature: 0.8, top_k: 30 });
  expect(stage.max_output_tokens).toBe(90000);
  for (const bad of ["sampling: { temperature: 9 }\n", "sampling: { warmth: 1 }\n", "max_output_tokens: 0\n", "max_output_tokens: many\n"]) {
    writeFileSync(file("plan"), text + bad);
    const { pipeline, problems } = load();
    expect(problems.some((p) => p.includes("plan"))).toBe(true);
    expect(pipeline === null || !pipeline.stages.some((s) => s.id === "plan")).toBe(true);
  }
});

test("a stage may give request_extra, a map that names no key the workbench sends itself; a stage without it has none", () => {
  expect(load().pipeline!.stages.find((s) => s.id === "plan")!.request_extra).toBeNull();
  const text = readFileSync(file("plan"), "utf8");
  writeFileSync(file("plan"), text + "request_extra:\n  chat_template_kwargs: { enable_thinking: false }\n  reasoning_effort: low\n");
  expect(load().pipeline!.stages.find((s) => s.id === "plan")!.request_extra).toEqual({ chat_template_kwargs: { enable_thinking: false }, reasoning_effort: "low" });
  for (const bad of ["request_extra: [1]\n", "request_extra: on\n", "request_extra: { model: x }\n", "request_extra: { max_tokens: 5 }\n", "request_extra: { top_p: 0.5 }\n", "request_extra: { response_format: {} }\n"]) {
    writeFileSync(file("plan"), text + bad);
    const { pipeline, problems } = load();
    expect(problems.some((p) => p.includes("plan") && p.includes("request_extra"))).toBe(true);
    expect(pipeline === null || !pipeline.stages.some((s) => s.id === "plan")).toBe(true);
  }
});

test("a stage may set max_turns, a positive integer; a stage without it has none", () => {
  expect(load().pipeline!.stages.find((s) => s.id === "plan")!.max_turns).toBeNull();
  const text = readFileSync(file("plan"), "utf8");
  writeFileSync(file("plan"), text + "max_turns: 30\n");
  expect(load().pipeline!.stages.find((s) => s.id === "plan")!.max_turns).toBe(30);
  for (const bad of ["max_turns: 0\n", "max_turns: -2\n", "max_turns: 2.5\n", "max_turns: many\n"]) {
    writeFileSync(file("plan"), text + bad);
    const { pipeline, problems } = load();
    expect(problems.some((p) => p.includes("plan") && p.includes("max_turns"))).toBe(true);
    expect(pipeline === null || !pipeline.stages.some((s) => s.id === "plan")).toBe(true);
  }
});

test("a stage's fast_model loads with effort null; a malformed one is a problem naming fast_model; absent is null", () => {
  edit("research", "on_pass: assemble", "fast_model: { provider: scripted, model: x }\non_pass: assemble");
  const ok = load();
  expect(ok.pipeline!.stages.find((s) => s.id === "research")!.fast_model).toEqual({ provider: "scripted", model: "x", effort: null });
  expect(ok.pipeline!.stages.find((s) => s.id === "frame")!.fast_model).toBeNull();
  edit("research", "fast_model: { provider: scripted, model: x }", "fast_model: { provider: scripted }");
  const bad = load();
  expect(bad.problems.some((p) => p.includes("research") && p.includes("fast_model"))).toBe(true);
  expect(bad.pipeline?.stages.map((s) => s.id) ?? []).not.toContain("research");
});

test("loadPipeline keeps its own stricter rules and messages: exactly one stage per gate, a review stage, and the old hash", () => {
  edit("plan", "gate: plan", "gate: null");
  const { pipeline, problems } = load();
  expect(pipeline).toBeNull();
  expect(problems).toContain("there must be exactly one stage for gate plan; there are 0");
});

test("stageFrom reads a stage body without the registry: the same stage loadPipeline builds, refused when its bytes are not trusted", () => {
  const registry = loadRegistry([{ path: root, trusted: true, credentials: [] }]);
  const m = registry.get("stage", "research")!;
  const made = stageFrom(m.body, m.hash, m.title, true);
  expect(made).toEqual(loadPipeline(registry).pipeline!.stages.find((s) => s.id === "research")!);
  expect(stageFrom(m.body, m.hash, m.title, false)).toBe("a stage manifest is accepted only from a trusted root");
  expect(legacyHash(loadPipeline(registry).pipeline!.stages)).toBe(loadPipeline(registry).pipeline!.hash);
});

test("pipelineProblem is today's rules loosened: no gate is allowed, two for one gate are not, and a review stage is needed only before a publish gate", () => {
  const registry = loadRegistry([{ path: root, trusted: true, credentials: [] }]);
  const all = loadPipeline(registry).pipeline!.stages;
  expect(pipelineProblem(all)).toBeNull();
  const frame = { ...all[0]!, on_pass: null };
  expect(pipelineProblem([frame])).toBeNull();
  expect(pipelineProblem([])).toBe("a loop has no stage");
  const twice: StageManifest[] = [{ ...frame, gate: "plan", on_pass: "plan" }, { ...all[1]!, on_pass: null }];
  expect(pipelineProblem(twice)).toBe("there may be at most one stage for gate plan; there are 2");
});

// ---- slice 14: the improve loop's seven roles, its adopt gate and its shape

const H64 = "0".repeat(64);
const MODEL = { provider: "scripted", model: "sample-run", effort: null };
const NEXT: Record<string, string | null> = { select: "propose", propose: "probe", probe: "compose", compose: "judge", judge: "reflect", reflect: "adopt", adopt: null };
/** A stage body of an improve role, as the sample would write it. */
const improveBody = (role: string, over: Record<string, Json> = {}): Record<string, Json> => {
  const order = (IMPROVE_ROLES as readonly string[]).indexOf(role) + 1;
  const base: Record<string, Json> = { kind: "stage", id: role, title: role, order, role, on_pass: NEXT[role] ?? null, on_fail: null };
  const how: Record<string, Record<string, Json>> = {
    select: { runs: "script" },
    propose: { runs: "agent", model: MODEL, tools: [...PROPOSE_TOOL_NAMES] },
    probe: { runs: "script", probe: { plan_gate: "accept" } },
    compose: { runs: "agent", model: MODEL },
    judge: { runs: "script" },
    reflect: { runs: "agent", model: MODEL },
    adopt: { runs: "human", gate: "adopt" },
  };
  return { ...base, ...how[role], ...over };
};
const made = (body: Record<string, Json>): StageManifest => {
  const s = stageFrom(body, H64, String(body.id), true);
  if (typeof s === "string") throw new Error(s);
  return s;
};
const seven = (): StageManifest[] => IMPROVE_ROLES.map((r) => made(improveBody(r)));

test("the seven improve roles are roles, and a stage of each parses", () => {
  expect([...IMPROVE_ROLES]).toEqual(["select", "propose", "probe", "compose", "judge", "reflect", "adopt"]);
  for (const r of IMPROVE_ROLES) expect((ROLES as readonly string[]).includes(r)).toBe(true);
  const stages = seven();
  expect(stages.map((s) => s.role)).toEqual([...IMPROVE_ROLES]);
  expect(stages.find((s) => s.role === "probe")!.probe).toEqual({ plan_gate: "accept" });
  for (const s of stages.filter((x) => x.role !== "probe")) expect(s.probe ?? null).toBeNull();
  expect(stages.find((s) => s.role === "adopt")!.gate).toBe("adopt");
  // a judge may run an agent; select, probe and adopt may be a person's
  expect(typeof stageFrom(improveBody("judge", { runs: "agent", model: MODEL }), H64, "j", true)).toBe("object");
  for (const r of ["select", "probe"]) expect(typeof stageFrom(improveBody(r, { runs: "human" }), H64, r, true)).toBe("object");
  // and the rules of how each runs
  for (const r of ["select", "probe", "adopt"]) {
    expect(stageFrom(improveBody(r, { runs: "agent", model: MODEL }), H64, r, true)).toBe(`a stage of role ${r} runs a script or a person, with no model`);
    expect(stageFrom(improveBody(r, { model: MODEL }), H64, r, true)).toBe(`a stage of role ${r} runs a script or a person, with no model`);
  }
  for (const r of ["propose", "compose", "reflect"]) expect(stageFrom(improveBody(r, { runs: "script", model: null }), H64, r, true)).toBe(`a stage of role ${r} runs an agent`);
  expect(stageFrom(improveBody("judge", { runs: "human" }), H64, "judge", true)).toBe("a stage of role judge runs a script or an agent");
});

test("a probe stage without probe.plan_gate, with another value, and probe on another role are refused with their sentences", () => {
  const without = improveBody("probe");
  delete without.probe;
  expect(stageFrom(without, H64, "probe", true)).toBe("a probe stage says how its children's plan gate is passed: probe: { plan_gate: accept }");
  expect(stageFrom(improveBody("probe", { probe: {} }), H64, "probe", true)).toBe("a probe stage says how its children's plan gate is passed: probe: { plan_gate: accept }");
  expect(stageFrom(improveBody("probe", { probe: null }), H64, "probe", true)).toBe("a probe stage says how its children's plan gate is passed: probe: { plan_gate: accept }");
  expect(stageFrom(improveBody("probe", { probe: { plan_gate: "person" } }), H64, "probe", true)).toBe("a probe's plan gate is accept in this version");
  expect(typeof stageFrom(improveBody("probe", { probe: { plan_gate: "accept", more: 1 } }), H64, "probe", true)).toBe("string");
  expect(stageFrom(improveBody("select", { probe: { plan_gate: "accept" } }), H64, "select", true)).toBe("only a probe stage has probe");
  const frame = { kind: "stage", id: "x", title: "X", order: 1, runs: "agent", role: "frame", model: MODEL, probe: { plan_gate: "accept" } };
  expect(stageFrom(frame, H64, "X", true)).toBe("only a probe stage has probe");
});

test("gate adopt parses on an adopt stage and is refused on any other; an adopt stage without it is refused", () => {
  expect(made(improveBody("adopt")).gate).toBe("adopt");
  expect(stageFrom(improveBody("judge", { gate: "adopt" }), H64, "judge", true)).toBe("only an adopt stage has gate adopt");
  const frame = { kind: "stage", id: "x", title: "X", order: 1, runs: "human", role: "publish", gate: "adopt" };
  expect(stageFrom(frame, H64, "X", true)).toBe("only an adopt stage has gate adopt");
  expect(stageFrom(improveBody("adopt", { gate: null }), H64, "adopt", true)).toBe("an adopt stage has gate: adopt");
  expect(stageFrom(improveBody("adopt", { gate: "publish" }), H64, "adopt", true)).toBe("an adopt stage has gate: adopt");
});

test("a propose stage may list the four builder tools; any other stage listing one is refused as before", () => {
  expect([...PROPOSE_TOOL_NAMES]).toEqual(["loop_catalogue", "adapter_catalogue", "validate_manifest", "propose_change"]);
  expect(made(improveBody("propose")).tools).toEqual([...PROPOSE_TOOL_NAMES]);
  expect(made(improveBody("propose", { tools: ["propose_change"] })).tools).toEqual(["propose_change"]);
  // a propose stage lists no other tool: not request_probe, not a stage tool
  expect(stageFrom(improveBody("propose", { tools: ["propose_change", "request_probe"] }), H64, "p", true)).toBe('"request_probe" is not one of a propose stage\'s tools: loop_catalogue, adapter_catalogue, validate_manifest, propose_change');
  expect(stageFrom(improveBody("propose", { tools: ["list_cards"] }), H64, "p", true)).toBe('"list_cards" is not one of a propose stage\'s tools: loop_catalogue, adapter_catalogue, validate_manifest, propose_change');
  for (const t of PROPOSE_TOOL_NAMES) {
    expect(stageFrom(improveBody("compose", { tools: [t] }), H64, "c", true)).toBe(`"${t}" is the loop builder's, not a stage's`);
    const frame = { kind: "stage", id: "x", title: "X", order: 1, runs: "agent", role: "frame", tools: [t], model: MODEL };
    expect(stageFrom(frame, H64, "X", true)).toBe(`"${t}" is the loop builder's, not a stage's`);
  }
});

test("improveProblem is null for the seven in order and for a loop with no improve role", () => {
  expect(improveProblem(seven())).toBeNull();
  const registry = loadRegistry([{ path: root, trusted: true, credentials: [] }]);
  expect(improveProblem(loadPipeline(registry).pipeline!.stages)).toBeNull();
  expect(improveProblem([])).toBeNull();
  // the seven pass the loop rules too: at most one stage per gate, with three gates
  expect(pipelineProblem(seven())).toBeNull();
});

test("improveProblem names a missing role, a role twice, a wrong order, an on_fail, a publish gate and a stage of another role", () => {
  const all = seven();
  const by = (role: string): StageManifest => all.find((s) => s.role === role)!;
  const ROLE_LIST = "an improve loop has one stage of each of select, propose, probe, compose, judge, reflect and adopt";
  // missing
  expect(improveProblem(all.filter((s) => s.role !== "judge").map((s) => (s.role === "compose" ? { ...s, on_pass: "reflect" } : s)))).toBe(`${ROLE_LIST}; it has no judge`);
  // twice
  expect(improveProblem([...all, { ...by("compose"), id: "compose2", on_pass: null }])).toBe(`${ROLE_LIST}; it has two compose`);
  // order: two stages swapped in the on_pass chain, Adopt with an on_pass, and an entry that is not Select
  const ORDER = "an improve loop runs select, propose, probe, compose, judge, reflect, adopt in that order";
  const swapped = all.map((s) => (s.role === "propose" ? { ...s, on_pass: "compose" } : s.role === "compose" ? { ...s, on_pass: "probe" } : s.role === "probe" ? { ...s, on_pass: "judge" } : s));
  expect(improveProblem(swapped)).toBe(ORDER);
  expect(improveProblem(all.map((s) => (s.role === "adopt" ? { ...s, on_pass: "select" } : s)))).toBe(ORDER);
  expect(improveProblem([...all.slice(1), all[0]!])).toBe(ORDER);
  // on_fail and reviews
  expect(improveProblem(all.map((s) => (s.role === "judge" ? { ...s, on_fail: "propose" } : s)))).toBe('an improve loop has no on_fail; stage "judge" has one');
  expect(improveProblem(all.map((s) => (s.role === "compose" ? { ...s, reviews: true } : s)))).toBe('an improve loop has no review stage; stage "compose" has reviews: true');
  // a plan or a publish gate
  expect(improveProblem(all.map((s) => (s.role === "select" ? { ...s, gate: "publish" as const } : s)))).toBe('an improve loop has no plan or publish gate; stage "select" has gate publish');
  expect(improveProblem(all.map((s) => (s.role === "probe" ? { ...s, gate: "plan" as const } : s)))).toBe('an improve loop has no plan or publish gate; stage "probe" has gate plan');
  // a stage of another role
  const registry = loadRegistry([{ path: root, trusted: true, credentials: [] }]);
  const frame = { ...loadPipeline(registry).pipeline!.stages[0]!, on_pass: null };
  expect(improveProblem([...all, frame])).toBe('an improve loop has only the seven improve roles; stage "frame" has role frame');
});

test("a judge stage has no tools: a Judge that runs an agent is shown answers, and a tool would carry them into what a later stage reads", () => {
  const JUDGE_TOOLS = "a judge stage has no tools: it is shown the known answers, and nothing it is shown may reach a later stage";
  for (const tools of [["ask_person"], ["note_memory"], ["ask_person", "note_memory"], ["list_cards"]]) {
    expect(stageFrom(improveBody("judge", { runs: "agent", model: MODEL, tools }), H64, "judge", true)).toBe(JUDGE_TOOLS);
    expect(stageFrom(improveBody("judge", { tools }), H64, "judge", true)).toBe(JUDGE_TOOLS);
  }
  expect(typeof stageFrom(improveBody("judge", { runs: "agent", model: MODEL, tools: [] }), H64, "judge", true)).toBe("object");
});

// ---------- slice 16: the profile and compare roles, and the stage fields profile, compare and product ----------

const GAP_RULE = { rule: "gap", pivot: "proxy_profile_hourly", entity: "proxy", bucket: "hour", count: "row_count", bucket_ms: 3_600_000, min: 1 };
const profileBody = (over: Record<string, Json> = {}): Record<string, Json> => ({
  kind: "stage", id: "profile", title: "Profile", order: 1, runs: "script", role: "profile", gate: "plan", on_pass: "research", on_fail: null,
  profile: { sources: ["proxy", "wifi"] }, ...over,
});
const compareBody = (over: Record<string, Json> = {}): Record<string, Json> => ({
  kind: "stage", id: "compare", title: "Compare", order: 3, runs: "script", role: "compare", on_pass: null, on_fail: null,
  compare: { rules: [GAP_RULE], declared: true }, ...over,
});
const SCRIPT_ONLY = (role: string): string => `a stage of role ${role} runs a script, with no model, tools or schema`;

test("profile and compare are roles; a profile stage is a script at the plan gate, a compare stage a script with no gate, and each carries its field", () => {
  expect(ROLES).toContain("profile");
  expect(ROLES).toContain("compare");
  const p = stageFrom(profileBody(), H64, "Profile", true) as StageManifest;
  expect(typeof p).toBe("object");
  expect(p.profile).toEqual({ sources: ["proxy", "wifi"] });
  expect(p.gate).toBe("plan");
  expect(Object.hasOwn(p, "compare")).toBe(false);
  expect(Object.hasOwn(p, "product")).toBe(false);
  const all = stageFrom(profileBody({ profile: { sources: "all", pivots: ["proxy_profile_hourly"] } }), H64, "Profile", true) as StageManifest;
  expect(all.profile).toEqual({ sources: "all", pivots: ["proxy_profile_hourly"] });
  const c = stageFrom(compareBody(), H64, "Compare", true) as StageManifest;
  expect(c.compare).toEqual({ rules: [GAP_RULE], declared: true } as unknown as StageManifest["compare"]);
  expect(Object.hasOwn(c, "profile")).toBe(false);
  const v = stageFrom(compareBody({ compare: { rules: [GAP_RULE], declared: false, variant: "coverage" } }), H64, "Compare", true) as StageManifest;
  expect(v.compare).toEqual({ rules: [GAP_RULE], declared: false, variant: "coverage" } as unknown as StageManifest["compare"]);
});

test("a profile stage with a model is refused, and so is a compare stage with tools, a schema or an agent", () => {
  expect(stageFrom(profileBody({ model: MODEL }), H64, "Profile", true)).toBe(SCRIPT_ONLY("profile"));
  expect(stageFrom(profileBody({ runs: "agent", model: MODEL }), H64, "Profile", true)).toBe(SCRIPT_ONLY("profile"));
  expect(stageFrom(profileBody({ fast_model: MODEL }), H64, "Profile", true)).toBe(SCRIPT_ONLY("profile"));
  expect(stageFrom(compareBody({ tools: ["list_cards"] }), H64, "Compare", true)).toBe(SCRIPT_ONLY("compare"));
  expect(stageFrom(compareBody({ schema: "research-output" }), H64, "Compare", true)).toBe(SCRIPT_ONLY("compare"));
  expect(stageFrom(compareBody({ runs: "human" }), H64, "Compare", true)).toBe(SCRIPT_ONLY("compare"));
});

test("a profile stage has the plan gate and says what it profiles; a compare stage has no gate and checked rules", () => {
  expect(stageFrom(profileBody({ gate: null }), H64, "Profile", true)).toBe("a profile stage has gate: plan");
  const without = (body: Record<string, Json>, key: string): Record<string, Json> => { const { [key]: _gone, ...rest } = body; return rest; };
  expect(stageFrom(without(profileBody(), "profile"), H64, "Profile", true)).toBe("a profile stage says what it profiles: profile: { sources: [source ids] or all }");
  expect(stageFrom(profileBody({ profile: { sources: [] } }), H64, "Profile", true)).toBe("a profile stage says what it profiles: profile: { sources: [source ids] or all }");
  expect(typeof stageFrom(profileBody({ profile: { sources: "some" } }), H64, "Profile", true)).toBe("string");
  expect(stageFrom(compareBody({ gate: "plan" }), H64, "Compare", true)).toBe("a compare stage has no gate");
  expect(stageFrom(without(compareBody(), "compare"), H64, "Compare", true)).toBe("a compare stage says what it compares: compare: { rules: [...], declared: true or false }");
  expect(stageFrom(compareBody({ compare: { rules: [{ ...GAP_RULE, min: 0 }], declared: true } }), H64, "Compare", true)).toBe("compare.rules: rule 1's min is a whole number of at least 1");
  expect(stageFrom(compareBody({ compare: { rules: [{ rule: "nope" }], declared: true } }), H64, "Compare", true)).toBe("compare.rules: rule 1's kind is not one of gap, coverage, duplicate");
});

test("profile, compare and product belong to their own roles: product only on an assemble stage, and only conformance-report", () => {
  const assemble = { kind: "stage", id: "assemble", title: "Assemble", order: 4, runs: "agent", role: "assemble", model: MODEL, schema: "assemble-output", tools: [] };
  const a = stageFrom({ ...assemble, product: "conformance-report" }, H64, "Assemble", true) as StageManifest;
  expect(a.product).toBe("conformance-report");
  expect(Object.hasOwn(stageFrom(assemble, H64, "Assemble", true) as StageManifest, "product")).toBe(false);
  expect(typeof stageFrom({ ...assemble, product: "assessment" }, H64, "Assemble", true)).toBe("string");
  expect(stageFrom(compareBody({ product: "conformance-report" }), H64, "Compare", true)).toBe("only an assemble stage has product");
  expect(stageFrom({ ...assemble, profile: { sources: "all" } }, H64, "Assemble", true)).toBe("only a profile stage has profile");
  expect(stageFrom({ ...assemble, compare: { rules: [], declared: true } }, H64, "Assemble", true)).toBe("only a compare stage has compare");
  expect(stageFrom(profileBody({ compare: { rules: [], declared: true } }), H64, "Profile", true)).toBe("only a compare stage has compare");
});

test("the sample's stage manifests keep their hashes and gain no field: profile, compare and product are present only when written", () => {
  const { pipeline } = load();
  expect(pipeline!.hash).toBe("19f7829f3f9c97faf5c149c0eddc4b047471ca3b2119f168abe2cbef93761329");
  expect(pipeline!.stages.map((s) => [s.id, s.hash.slice(0, 12)])).toEqual([
    ["frame", "1e8d2ab1cc3b"], ["plan", "f4c06e1b229a"], ["research", "29f8d5a7b41e"], ["assemble", "4b5c27daf3c9"], ["checks", "66a423727b08"],
    ["evaluate", "7002d1e87d70"], ["challenge", "5cbad1727111"], ["publish", "be8b71e08445"], ["feedback", "b3b8120a5655"],
  ]);
  for (const s of pipeline!.stages) for (const k of ["profile", "compare", "product"]) expect(Object.hasOwn(s, k)).toBe(false);
});

// ---- slice 17: a gate names its signers, and a decision gate its options

const gated = (gate: string | null, over: Record<string, Json> = {}): Record<string, Json> =>
  ({ kind: "stage", id: "decide", title: "Decide", order: 9, runs: "human", role: "publish", gate, ...over });
const OPTIONS: Json = [
  { id: "authorize", title: "Authorize", conditions: "none", expiry: "required" },
  { id: "authorize-with-conditions", title: "Authorize with conditions", conditions: "required", expiry: "required" },
  { id: "deny", title: "Deny", conditions: "none", expiry: "none" },
];
const SIGNERS: Json = { seats: ["authorizing-official"], quorum: 1, sod: ["not-author", "not-requester"] };

test("a plan or publish gate may name its signers; quorum defaults to 1 and sod to none; a stage that names none has no signers field", () => {
  const s = stageFrom(gated("publish", { signers: SIGNERS }), H64, "Decide", true) as StageManifest;
  expect(s.signers).toEqual({ seats: ["authorizing-official"], quorum: 1, sod: ["not-author", "not-requester"] });
  const p = stageFrom(gated("plan", { role: "plan", signers: { seats: ["soc-analyst"] } }), H64, "Plan", true) as StageManifest;
  expect(p.signers).toEqual({ seats: ["soc-analyst"], quorum: 1, sod: [] });
  const two = stageFrom(gated("publish", { signers: { seats: ["security-architect", "enterprise-architect"], quorum: 2, sod: ["not-author"] } }), H64, "Decide", true) as StageManifest;
  expect(two.signers).toEqual({ seats: ["security-architect", "enterprise-architect"], quorum: 2, sod: ["not-author"] });
  const plain = stageFrom(gated("publish"), H64, "Decide", true) as StageManifest;
  expect(Object.hasOwn(plain, "signers")).toBe(false);
  expect(Object.hasOwn(plain, "decision")).toBe(false);
});

test("signers on a gate-less stage or the adopt gate, an unknown clause, not-system-owner, no seats, a bad seat id, quorum 0 or 6, and a plan gate's quorum above 1 are refused with their sentences", () => {
  const refused = (body: Record<string, Json>): unknown => stageFrom(body, H64, "Decide", true);
  expect(refused(gated(null, { signers: SIGNERS }))).toBe("only a plan or publish gate names signers");
  expect(refused(improveBody("adopt", { signers: SIGNERS }))).toBe("the adopt gate takes no signers in this slice");
  expect(refused(gated("publish", { signers: { seats: ["soc-analyst"], sod: ["not-friend"] } }))).toBe('signers: "not-friend" is not a separation-of-duties clause (not-author, not-requester, not-same-team)');
  expect(refused(gated("publish", { signers: { seats: ["soc-analyst"], sod: ["not-system-owner"] } }))).toBe("signers: not-system-owner is reserved until the systems register (slice 21) says who owns a system");
  expect(refused(gated("publish", { signers: { quorum: 1 } }))).toBe("signers: seats names at least one seat kind");
  expect(refused(gated("publish", { signers: { seats: [] } }))).toBe("signers: seats names at least one seat kind");
  expect(refused(gated("publish", { signers: { seats: ["SOC Analyst"] } }))).toBe('signers: the seat kind "SOC Analyst" does not match ^[a-z][a-z0-9-]{0,47}$');
  expect(refused(gated("publish", { signers: { seats: ["soc-analyst"], quorum: 0 } }))).toBe("signers: quorum is an integer from 1 to 5");
  expect(refused(gated("publish", { signers: { seats: ["soc-analyst"], quorum: 6 } }))).toBe("signers: quorum is an integer from 1 to 5");
  expect(refused(gated("publish", { signers: { seats: ["soc-analyst"], who: "me" } }))).toBe('signers has an unknown key "who"');
  // slice 23: a plan gate may name a quorum above one, as a publish gate does
  expect(refused(gated("plan", { role: "plan", signers: { seats: ["soc-analyst"], quorum: 6 } }))).toBe("signers: quorum is an integer from 1 to 5");
});

test("a publish gate may offer a decision's options; decision on a plan gate, one option, seven, two with one id, a bad variant or option field are refused", () => {
  const s = stageFrom(gated("publish", { signers: SIGNERS, decision: { variant: "authorization", options: OPTIONS } }), H64, "Decide", true) as StageManifest;
  expect(s.decision).toEqual({ variant: "authorization", options: OPTIONS as never });
  const refused = (decision: Json, gate = "publish"): unknown => stageFrom(gated(gate, { decision }), H64, "Decide", true);
  const opts = OPTIONS as Record<string, Json>[];
  expect(refused({ variant: "authorization", options: OPTIONS }, "plan")).toBe("only a publish gate offers options");
  expect(stageFrom(gated(null, { decision: { variant: "authorization", options: OPTIONS } }), H64, "Decide", true)).toBe("only a publish gate offers options");
  expect(refused({ variant: "authorization", options: [opts[0]!] })).toBe("decision: a decision gate offers from 2 to 6 options");
  const seven = Array.from({ length: 7 }, (_, i) => ({ ...opts[2]!, id: `option-${i}` }));
  expect(refused({ variant: "authorization", options: seven })).toBe("decision: a decision gate offers from 2 to 6 options");
  expect(refused({ variant: "authorization", options: [opts[0]!, { ...opts[2]!, id: "authorize" }] })).toBe("decision: duplicate option id authorize");
  expect(refused({ variant: "verdict", options: OPTIONS })).toBe("decision: variant is one of authorization, risk, design, deconfliction, notify, referral");
  expect(refused({ options: OPTIONS })).toBe("decision: variant is one of authorization, risk, design, deconfliction, notify, referral");
  expect(refused({ variant: "risk", options: OPTIONS, signed_by: [] })).toBe('decision has an unknown key "signed_by"');
  expect(refused({ variant: "risk", options: [opts[0]!, { ...opts[2]!, conditions: "maybe" }] })).toBe("decision: option deny: conditions is none, allowed or required");
  expect(refused({ variant: "risk", options: [opts[0]!, { ...opts[2]!, expiry: "allowed" }] })).toBe("decision: option deny: expiry is none or required");
  expect(refused({ variant: "risk", options: [opts[0]!, { ...opts[2]!, title: "" }] })).toBe("decision: option deny has no title");
  expect(refused({ variant: "risk", options: [opts[0]!, { ...opts[2]!, id: "Deny" }] })).toBe('decision: the option id "Deny" does not match ^[a-z][a-z0-9-]{0,47}$');
});

test("decision-record is an assemble stage's product; a decision gate needs one and one needs a decision gate", () => {
  const assemble = made({ kind: "stage", id: "assemble", title: "Assemble", order: 2, runs: "agent", role: "assemble", model: MODEL, schema: "assemble-output", tools: [], product: "decision-record", on_pass: "checks" });
  expect(assemble.product).toBe("decision-record");
  const checks = made({ kind: "stage", id: "checks", title: "Checks", order: 3, runs: "script", role: "checks", reviews: true, on_pass: "decide" });
  const frame = made({ kind: "stage", id: "frame", title: "Frame", order: 1, runs: "human", role: "frame", on_pass: "assemble" });
  const decide = made(gated("publish", { signers: SIGNERS, decision: { variant: "authorization", options: OPTIONS }, on_pass: null, on_fail: "assemble" }));
  expect(pipelineProblem([frame, assemble, checks, decide])).toBeNull();
  const plainAssemble = { ...assemble }; delete plainAssemble.product;
  expect(pipelineProblem([frame, plainAssemble, checks, decide])).toBe('the decision gate "decide" needs an assemble stage with product: decision-record');
  const plainDecide = { ...decide }; delete plainDecide.decision;
  expect(pipelineProblem([frame, assemble, checks, plainDecide])).toBe('the assemble stage "assemble" makes a decision record, which needs a publish gate with decision options');
});

// ---- slice 18: a triage-note stage names where each route goes
const SEVEN: Record<string, Json> = {
  "close": [], "detection-engineering": ["soc-analyst", "infrastructure-engineer"], "investigation": ["soc-analyst"], "incident-response": ["incident-commander"],
  "insider-inquiry": ["insider-threat-analyst"], "merge": [], "hold": ["soc-analyst"],
};
const tnStage = (over: Record<string, Json> = {}): Record<string, Json> => ({
  kind: "stage", id: "assemble-triage", title: "Assemble", order: 4, runs: "agent", role: "assemble", model: MODEL, schema: "assemble-output", tools: ["propose_disposition"],
  product: "triage-note", routes: SEVEN, ...over,
});
/** The stage body with keys removed (a key written as undefined is not an absent one). */
const omit = (body: Record<string, Json>, ...keys: string[]): Record<string, Json> => Object.fromEntries(Object.entries(body).filter(([k]) => !keys.includes(k)));

test("a triage-note stage names every route's seat kinds; the stage keeps them in order, and a stage with no routes has no field", () => {
  const s = stageFrom(tnStage(), H64, "Assemble", true) as StageManifest;
  expect(s.product).toBe("triage-note");
  expect(s.routes).toEqual(SEVEN as never);
  expect(Object.keys(s.routes!)).toEqual(["close", "detection-engineering", "investigation", "incident-response", "insider-inquiry", "merge", "hold"]);
  expect(s.tools).toEqual(["propose_disposition"]);
  const plain = stageFrom({ ...omit(tnStage(), "product", "routes"), tools: [] }, H64, "Assemble", true) as StageManifest;
  expect(Object.hasOwn(plain, "routes")).toBe(false);
  expect(Object.hasOwn(plain, "product")).toBe(false);
});

test("routes are required on a triage-note stage and refused elsewhere, and each refusal has its sentence", () => {
  const refused = (over: Record<string, Json>, ...drop: string[]): unknown => stageFrom(omit(tnStage(over), ...drop), H64, "Assemble", true);
  const without = { ...SEVEN } as Record<string, Json>;
  delete without.hold;
  expect(refused({}, "routes")).toBe("a triage-note stage names where each route goes: routes: { <route>: [seat kinds] } for every one of the seven routes");
  expect(refused({ routes: "all" })).toBe("a triage-note stage names where each route goes: routes: { <route>: [seat kinds] } for every one of the seven routes");
  expect(refused({ routes: without })).toBe('routes: the route "hold" is missing: name every one of the seven routes');
  expect(refused({ routes: { ...SEVEN, teleport: [] } })).toBe('routes: "teleport" is not a route (close, detection-engineering, investigation, incident-response, insider-inquiry, merge, hold)');
  expect(refused({ routes: { ...SEVEN, close: "nobody" } })).toBe('routes: "close" names 0 to 4 seat kinds');
  expect(refused({ routes: { ...SEVEN, close: ["a", "b", "c", "d", "e"] } })).toBe('routes: "close" names 0 to 4 seat kinds');
  expect(refused({ routes: { ...SEVEN, close: ["a", "b", "c", "d"] } })).toMatchObject({ product: "triage-note" });
  expect(refused({ routes: { ...SEVEN, close: ["SOC Analyst"] } })).toBe('routes: the seat kind "SOC Analyst" does not match ^[a-z][a-z0-9-]{0,47}$');
  // routes belong to a triage-note stage alone
  expect(refused({ product: "conformance-report" })).toBe("only a triage-note stage has routes");
  expect(refused({}, "product")).toBe("only a triage-note stage has routes");
  // and a triage-note stage is an assemble stage
  expect(refused({ role: "checks", runs: "script", model: null, schema: null, tools: [] })).toBe("only an assemble stage has product");
});

test("the sample's stage manifests gain no routes: the key is present only when written", () => {
  const { pipeline } = load();
  for (const st of pipeline!.stages) expect(Object.hasOwn(st, "routes")).toBe(false);
});

// ---- slice 20: a status-report stage declares its metrics (hashed with the stage), a sitrep stage needs nothing more
const stStage = (over: Record<string, Json> = {}): Record<string, Json> => ({
  kind: "stage", id: "assemble-status", title: "Assemble", order: 4, runs: "agent", role: "assemble", model: MODEL, schema: "assemble-output", tools: ["propose_explanations"],
  product: "status-report", variant: "vulnerability", metrics: [{ id: "open", definition: "Open findings", from: { pivot: "findings_open", agg: "count" }, members: "key" }], ...over,
});

test("a status-report stage keeps its variant and metrics; a sitrep stage is an assemble stage with a product", () => {
  const s = stageFrom(stStage(), H64, "Assemble", true) as StageManifest;
  expect(s).toMatchObject({ product: "status-report", variant: "vulnerability", metrics: [{ id: "open", definition: "Open findings", from: { pivot: "findings_open", agg: "count" }, members: "key" }] });
  expect((stageFrom(omit(stStage(), "variant"), H64, "Assemble", true) as StageManifest).variant).toBe("posture");
  const sr = stageFrom({ ...omit(stStage(), "variant", "metrics"), product: "sitrep", tools: ["propose_warning"] }, H64, "Assemble", true) as StageManifest;
  expect(sr.product).toBe("sitrep");
  expect(Object.hasOwn(sr, "metrics")).toBe(false);
  for (const st of load().pipeline!.stages) { expect(Object.hasOwn(st, "metrics")).toBe(false); expect(Object.hasOwn(st, "variant")).toBe(false); }
});

test("a status-report stage's refusals each have their sentence", () => {
  const refused = (over: Record<string, Json>, ...drop: string[]): unknown => stageFrom(omit(stStage(over), ...drop), H64, "Assemble", true);
  expect(refused({}, "metrics")).toBe("metrics: a status-report stage declares 1 to 24 metrics");
  expect(refused({ metrics: [] })).toBe("metrics: a status-report stage declares 1 to 24 metrics");
  expect(refused({ variant: "weekly" })).toBe("a status-report stage's variant is one of posture, vulnerability");
  expect(refused({ metrics: [{ id: "a", definition: "d", from: { pivot: "p", agg: "sum" } }] })).toBe("metrics: a's sum needs the column it reads (field)");
  expect(refused({ metrics: [{ id: "a", definition: "d", from: { pivot: "p", agg: "count" } }, { id: "a", definition: "d", from: { pivot: "p", agg: "count" } }] })).toBe("metrics: the id a is used twice");
  expect(refused({ product: "sitrep" })).toBe("only a status-report stage has variant and metrics");
  expect(refused({ role: "checks", runs: "script", model: null, schema: null, tools: [] })).toBe("only an assemble stage has product");
});
