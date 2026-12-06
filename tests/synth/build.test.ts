// A synthetic setup built twice with TINY_PARAMS under a fresh temporary folder: once --scripted, once on a model stand-in. Synthetic only.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { readGroundTruth } from "pivot/synth/truth";
import { loadConfig } from "../../src/modules/config";
import { loadCaseTypes } from "../../src/modules/case-types";
import { loadRegistry } from "../../src/modules/registry-record";
import { Workbench } from "../../src/core/workbench";
import { compose } from "../../src/cli/compose";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { SynthRefused } from "../../src/synth/setup";
import { newRoot, pointLoop } from "../../scripts/new-root";
import { startModelStandin } from "../helpers/model-standin";

const REPO = join(import.meta.dir, "..", "..");
const SAMPLE = join(REPO, "sample");
const CASE_TYPES = ["cloud-activity", "large-transfer", "suspicious-process", "suspicious-signin", "unknown-device"];
/** The case types of the root: the storylines' five, source-gap (slice 16), the source-health tasks', the review loops' three (slice 17), and the stack layout's two (pivot v0.6.0). */
const ROOT_CASE_TYPES = ["authorization", "blocked-connection", "cloud-activity", "design-review", "large-transfer", "risk-exception", "source-gap", "suspicious-process", "suspicious-signin", "unknown-device", "web-attack"];
const REVIEW_LOOPS = ["authorize-system", "design-review", "risk-decision"];

let tmp: string;
let scripted: Built;
let modelled: Built;
let standin: ReturnType<typeof startModelStandin>;
let sampleBefore: Map<string, string>;

function walk(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p, base));
    else out.push(relative(base, p).split(sep).join("/"));
  }
  return out.sort();
}
const hashes = (dir: string): Map<string, string> => new Map(walk(dir).map((f) => [f, new Bun.CryptoHasher("sha256").update(readFileSync(join(dir, f))).digest("hex")]));

/** Every model a stage file or a loop's inline stage names, by file. */
function modelsOf(root: string): { file: string; model: unknown }[] {
  const out: { file: string; model: unknown }[] = [];
  for (const f of readdirSync(join(root, "stages")).sort()) {
    const m = (Bun.YAML.parse(readFileSync(join(root, "stages", f), "utf8")) as { model?: unknown }).model;
    if (m !== null && m !== undefined) out.push({ file: `stages/${f}`, model: m });
  }
  for (const f of readdirSync(join(root, "loops")).sort()) {
    const loop = Bun.YAML.parse(readFileSync(join(root, "loops", f), "utf8")) as { stages: unknown[] };
    for (const s of loop.stages) if (s !== null && typeof s === "object" && (s as { model?: unknown }).model) out.push({ file: `loops/${f}`, model: (s as { model: unknown }).model });
  }
  return out;
}

/** The problems compose finds over a workbench opened on the setup's data folder, closed again. */
function composeProblems(b: Built): string[] {
  const config = loadConfig({ path: b.config, env: {}, home: join(tmp, "home") });
  const wb = Workbench.open(config.data_dir, { store: config.cases.store, memory: config.memory.store });
  try {
    const c = compose(config, wb);
    c.close();
    return c.problems;
  } finally {
    wb.close();
  }
}

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "synth-build-"));
  mkdirSync(join(tmp, "home"));
  sampleBefore = hashes(SAMPLE);
  scripted = buildSetup(join(tmp, "scripted"), { params: TINY_PARAMS, model: "scripted" }, null);
  standin = startModelStandin({ models: [{ id: "example/model-a", loaded_context_length: 65536 }], replies: [] });
  modelled = buildSetup(join(tmp, "modelled"), { params: TINY_PARAMS, model: { base_url: standin.url, model: "example/model-a" } }, null);
});
afterAll(() => {
  standin?.stop();
  rmSync(tmp, { recursive: true, force: true });
});

test("the folder holds lake.sqlite, root, truth, data, config.yaml and synth.json, and nothing else", () => {
  for (const b of [scripted, modelled]) {
    expect(readdirSync(b.dir).sort()).toEqual(["config.yaml", "data", "documents", "lake.sqlite", "root", "synth.json", "truth"]);
    expect(b.config).toBe(join(b.dir, "config.yaml"));
    expect(b.files).toBeGreaterThan(0);
    const setup = JSON.parse(readFileSync(join(b.dir, "synth.json"), "utf8"));
    expect(readFileSync(join(b.dir, "synth.json"), "utf8").endsWith("}\n")).toBe(true);
    expect(setup).toEqual(b.setup);
    expect(setup.format).toBe(1);
    expect(setup.params).toEqual(TINY_PARAMS);
    expect(setup.pivot).toBe("0.17.0");
    expect(setup.workbench).toBe("0.39.0");
    expect(setup.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(setup.storylines.length).toBe(9);
    expect(setup.left_out).toEqual([]);
    for (const s of setup.storylines) expect(CASE_TYPES).toContain(s.case_type);
    expect(b.tables.length).toBe(13);
  }
  expect(scripted.setup.digest).toBe(modelled.setup.digest);
  expect(scripted.setup.model).toBe("scripted");
  expect(modelled.setup.model).toEqual({ provider: "local", model: "example/model-a" });
});

test("the configuration loads: its data folder and its one trusted root are inside the folder, and its port is 4757", () => {
  const config = loadConfig({ path: scripted.config, env: {}, home: join(tmp, "home") });
  expect(config.data_dir).toBe(join(scripted.dir, "data"));
  expect(config.roots).toEqual([{ path: join(scripted.dir, "root"), trusted: true, credentials: [] }]);
  expect(config.server.port).toBe(4757);
  expect(config.research.parallel).toBe(1);
  // slice 17: a new setup runs as the person synth-person of the synthetic org acme
  expect([config.user, config.org, config.synthetic]).toEqual(["synth-person", "acme", true]);
});

test("the root loads with no problem: thirteen fakeathena sources, the pivots, the eleven types (pivot v0.4.0 adds source), the eleven case types, the loops investigation, improve, source-health, synth-seed and the three review loops", () => {
  const registry = loadRegistry([{ path: join(scripted.dir, "root"), trusted: true, credentials: [] }]);
  expect(registry.problems).toEqual([]);
  expect(registry.sources().length).toBe(13);
  expect(registry.sources().every((s) => s.connector === "fakeathena")).toBe(true);
  expect(registry.pivots().length).toBeGreaterThan(0);
  expect(registry.types().length).toBe(11);
  expect(loadCaseTypes(registry)).toEqual({ types: expect.any(Array), problems: [] });
  expect(loadCaseTypes(registry).types.map((t) => t.id)).toEqual(ROOT_CASE_TYPES);
  expect(registry.all("loop").map((m) => m.id).sort()).toEqual([...REVIEW_LOOPS, "improve", "investigation", "source-health", "synth-seed"].sort());
  expect(registry.all("org").map((m) => m.id)).toEqual(["acme"]);
});

test("with --scripted every stage names the scripted model synth-run, and the only problems say that script is missing", () => {
  const root = join(scripted.dir, "root");
  const models = modelsOf(root);
  expect(models.length).toBeGreaterThan(5);
  // the seed loop is on its own scripted model, whatever the setup's other loops use; its script and the review script (made from the
  // packages alone) are the only ones in the root
  for (const m of models) expect({ file: m.file, model: m.model }).toEqual({ file: m.file, model: { provider: "scripted", model: m.file === "loops/synth-seed.yaml" ? "synth-seed" : "synth-run", effort: null } });
  expect(readdirSync(join(root, "models"))).toEqual(["scripted.yaml"]);
  expect(readdirSync(join(root, "scripts")).sort()).toEqual(["synth-review.yaml", "synth-seed.yaml"]);
  for (const p of composeProblems(scripted)) expect(p).toMatch(/synth-run/);
});

test("with a model every stage and every inline stage of the improve loop names it, and compose has no problem", () => {
  const root = join(modelled.dir, "root");
  const models = modelsOf(root);
  expect(models.filter((m) => m.file === "loops/improve.yaml").length).toBe(3);
  for (const m of models) expect({ file: m.file, model: m.model }).toEqual({ file: m.file, model: m.file === "loops/synth-seed.yaml" ? { provider: "scripted", model: "synth-seed", effort: null } : { provider: "local", model: "example/model-a", effort: null } });
  expect(readdirSync(join(root, "models")).sort()).toEqual(["local.yaml", "scripted.yaml"]);
  expect(composeProblems(modelled)).toEqual([]);
});

test("nothing in the root or the data folder holds a truth's summary or a claim", () => {
  for (const b of [scripted, modelled]) {
    const truths = readdirSync(join(b.dir, "truth")).filter((f) => f !== "mess.json");
    // the nine storylines' truths and pivot v0.4.0's source-health truths, one per week
    expect(truths.filter((f) => !f.startsWith("source-health-")).length).toBe(9);
    expect(truths.filter((f) => f.startsWith("source-health-")).length).toBeGreaterThan(0);
    const secrets: string[] = [];
    for (const f of truths) {
      const t = readGroundTruth(readFileSync(join(b.dir, "truth", f)));
      expect(t).not.toBeNull();
      secrets.push(t!.summary, ...t!.findings.map((x) => x.claim));
    }
    for (const where of ["root", "data"]) {
      for (const f of walk(join(b.dir, where))) {
        const text = readFileSync(join(b.dir, where, f), "latin1");
        for (const s of secrets) expect(text.includes(s)).toBe(false);
      }
    }
    expect(readFileSync(join(b.dir, "synth.json"), "utf8")).not.toMatch(/"summary"|"claim"/);
  }
});

test("the sample's own files are untouched and none of its sources, scripts or data is in the root", () => {
  expect(hashes(SAMPLE)).toEqual(sampleBefore);
  const own = new Set<string>();
  for (const d of ["sources", "scripts", "inventories", "playbooks", "memory", "fixture", "data"]) {
    if (!existsSync(join(SAMPLE, d))) continue;
    for (const f of walk(join(SAMPLE, d))) own.add(new Bun.CryptoHasher("sha256").update(readFileSync(join(SAMPLE, d, f))).digest("hex"));
  }
  for (const f of ["types.yaml", "pivots.yaml", "case-types.yaml", "case-types-device-check.yaml"]) own.add(new Bun.CryptoHasher("sha256").update(readFileSync(join(SAMPLE, f))).digest("hex"));
  for (const b of [scripted, modelled]) {
    const root = join(b.dir, "root");
    for (const [f, h] of hashes(root)) expect({ f, sample: own.has(h) }).toEqual({ f, sample: false });
    for (const d of ["data", "fixture", "memory"]) expect(existsSync(join(root, d))).toBe(false);
    expect(readdirSync(join(root, "scripts")).sort()).toEqual(["synth-review.yaml", "synth-seed.yaml"]);
    expect(readdirSync(join(root, "loops")).sort()).toEqual([...REVIEW_LOOPS.map((l) => `${l}.yaml`), "improve.yaml", "investigation.yaml", "source-health.yaml", "synth-seed.yaml"].sort());
  }
});

test("a refusal part-way leaves no folder: an overlay with a broken manifest", () => {
  const overlay = join(tmp, "broken-overlay");
  mkdirSync(overlay);
  writeFileSync(join(overlay, "case-types.yaml"), "kind: case-types\nid: synth-case-types\ntitle: Broken\ntypes: 3\n");
  const dir = join(tmp, "refused");
  expect(() => buildSetup(dir, { params: TINY_PARAMS, model: "scripted", overlay }, null)).toThrow(SynthRefused);
  expect(existsSync(dir)).toBe(false);
  const empty = join(tmp, "refused-empty");
  mkdirSync(empty);
  expect(() => buildSetup(empty, { params: TINY_PARAMS, model: "scripted", overlay }, null)).toThrow(SynthRefused);
  expect(readdirSync(empty)).toEqual([]);
  // the parameters, refused by pivot in its own words, before anything is made
  expect(() => buildSetup(join(tmp, "refused-params"), { params: { days: 1 }, model: "scripted" }, null)).toThrow(SynthRefused);
  expect(existsSync(join(tmp, "refused-params"))).toBe(false);
});

test("pointLoop rewrites every inline model line of the improve loop and nothing else; newRoot makes the files it made before", () => {
  const text = readFileSync(join(SAMPLE, "loops", "improve.yaml"), "utf8");
  const out = pointLoop("improve.yaml", text, { provider: "local", model: "example/model-a" });
  const before = text.split("\n"), after = out.split("\n");
  expect(after.length).toBe(before.length);
  const changed = before.map((l, i) => [l, after[i]!] as const).filter(([a, b]) => a !== b);
  expect(changed.length).toBe(3);
  for (const [a, b] of changed) {
    expect(a.trim()).toBe("model: { provider: scripted, model: sample-improve, effort: null }");
    expect(b.trim()).toBe('model: { provider: local, model: "example/model-a", effort: null }');
  }
  expect(pointLoop("investigation.yaml", readFileSync(join(SAMPLE, "loops", "investigation.yaml"), "utf8"), { provider: "local", model: "m" }))
    .toBe(readFileSync(join(SAMPLE, "loops", "investigation.yaml"), "utf8"));
  expect(() => pointLoop("x.yaml", "stages:\n  - id: a\n    model:\n      provider: scripted\n      model: x\n", { provider: "local", model: "m" })).toThrow("cannot be rewritten in place");

  const root = join(tmp, "new-root");
  const files = newRoot(root, { base_url: "http://127.0.0.1:1234/v1", model: "example/model-a" });
  const expected = [
    ...walk(join(SAMPLE, "context")).map((f) => `context/${f}`), ...walk(join(SAMPLE, "checks")).map((f) => `checks/${f}`),
    ...walk(join(SAMPLE, "stages")).map((f) => `stages/${f}`), "models/local.yaml", "pivots.yaml", "types.yaml",
  ].sort();
  expect(files).toEqual(expected);
});

test("the overlay's source-health loop loads: profile at the plan gate, research, compare, a conformance-report assemble, checks, publish", () => {
  for (const b of [scripted, modelled]) {
    const config = loadConfig({ path: b.config, env: {}, home: join(tmp, "home") });
    const wb = Workbench.open(config.data_dir, { store: config.cases.store, memory: config.memory.store });
    try {
      const c = compose(config, wb);
      try {
        const loop = c.deps.loops!.current("source-health");
        expect(loop).not.toBeNull();
        expect(loop!.manifest.case_type).toBe("source-gap");
        const stages = loop!.pipeline.stages;
        expect(stages.map((s) => [s.id, s.role, s.runs, s.gate])).toEqual([
          ["profile", "profile", "script", "plan"], ["research", "research", "agent", null], ["compare", "compare", "script", null],
          ["assemble-report", "assemble", "agent", null], ["checks", "checks", "script", null], ["publish", "publish", "agent", "publish"],
        ]);
        const assemble = stages.find((s) => s.id === "assemble-report")!;
        expect(assemble.product).toBe("conformance-report");
        expect([...assemble.tools].sort()).toEqual(["ask_person", "list_cards", "propose_assessment", "propose_item", "propose_narrative", "read_card", "request_research"]);
        expect(stages.find((s) => s.id === "profile")!.profile).toEqual({ sources: "all" });
        const compare = stages.find((s) => s.id === "compare")!.compare!;
        expect(compare.declared).toBe(true);
        const rules = compare.rules.map((r) => `${r.rule}:${r.pivot}`);
        expect(rules).toContain("coverage:flows_site_daily");
        expect(rules).toContain("duplicate:dns_duplicate_keys");
        // a gap rule on every hourly profile pivot of the catalogue, at min 1
        const hourly = c.deps.registry.pivots().filter((p) => p.id.endsWith("_profile_hourly")).map((p) => `gap:${p.id}`).sort();
        expect(hourly.length).toBe(10);
        expect(rules.filter((r) => r.startsWith("gap:")).sort()).toEqual(hourly);
        for (const r of compare.rules) if (r.rule === "gap") expect(r.min).toBe(1);
      } finally {
        c.close();
      }
    } finally {
      wb.close();
    }
  }
});

test("the investigation loop's assemble stage lists propose_facts in the setup; the sample's own stage file does not", () => {
  for (const b of [scripted, modelled]) {
    const stage = Bun.YAML.parse(readFileSync(join(b.dir, "root", "stages", "assemble.yaml"), "utf8")) as { tools: string[] };
    expect(stage.tools).toContain("propose_facts");
    expect(stage.tools.filter((t) => t !== "propose_facts")).toEqual((Bun.YAML.parse(readFileSync(join(SAMPLE, "stages", "assemble.yaml"), "utf8")) as { tools: string[] }).tools);
  }
  expect(readFileSync(join(SAMPLE, "stages", "assemble.yaml"), "utf8")).not.toContain("propose_facts");
});

test("the review loops load review-only: frame, a decision-record assemble, checks and a decision gate with its signers and options; no plan, step, pivot or query", () => {
  const gates: Record<string, { signers: unknown; variant: string; options: [string, string, string][] }> = {
    "authorize-system": {
      signers: { seats: ["authorizing-official"], quorum: 1, sod: ["not-author", "not-requester"] }, variant: "authorization",
      options: [["authorize", "none", "required"], ["authorize-with-conditions", "required", "required"], ["deny", "none", "none"]],
    },
    "risk-decision": {
      signers: { seats: ["security-manager", "leader"], quorum: 1, sod: ["not-author", "not-requester"] }, variant: "risk",
      options: [["accept", "none", "required"], ["mitigate", "required", "none"], ["transfer", "allowed", "none"], ["avoid", "none", "none"]],
    },
    "design-review": {
      signers: { seats: ["security-architect", "enterprise-architect"], quorum: 1, sod: ["not-author"] }, variant: "design",
      options: [["approve", "none", "none"], ["approve-with-conditions", "required", "none"], ["reject", "none", "none"]],
    },
  };
  const config = loadConfig({ path: scripted.config, env: {}, home: join(tmp, "home") });
  const wb = Workbench.open(config.data_dir, { synthetic: true, store: config.cases.store, memory: config.memory.store });
  try {
    const c = compose(config, wb);
    try {
      for (const id of REVIEW_LOOPS) {
        const loop = c.deps.loops!.current(id);
        expect({ id, problems: c.deps.loops!.problems(id) }).toEqual({ id, problems: [] });
        const stages = loop!.pipeline.stages;
        expect(stages.map((s) => [s.role, s.gate])).toEqual([["frame", null], ["assemble", null], ["checks", null], ["publish", "publish"]]);
        const assemble = stages.find((s) => s.role === "assemble")!;
        expect(assemble.product).toBe("decision-record");
        expect(assemble.tools).toContain("propose_options");
        for (const s of stages) for (const t of ["run_step", "run_pivot", "run_query", "list_sources", "describe_source", "find_routes", "request_research"]) expect(s.tools).not.toContain(t as never);
        const decide = stages.find((s) => s.gate === "publish")!;
        expect(decide.signers).toEqual(gates[id]!.signers as never);
        expect(decide.decision!.variant).toBe(gates[id]!.variant as never);
        expect(decide.decision!.options.map((o) => [o.id, o.conditions, o.expiry])).toEqual(gates[id]!.options);
      }
      expect(c.deps.loops!.current("authorize-system")!.manifest.case_type).toBe("authorization");
      expect(c.deps.loops!.current("risk-decision")!.manifest.case_type).toBe("risk-exception");
      expect(c.deps.loops!.current("design-review")!.manifest.case_type).toBe("design-review");
    } finally {
      c.close();
    }
  } finally {
    wb.close();
  }
});

test("the packages are synthetic: example domains and documentation ranges only, no truth, nothing set as a part", () => {
  for (const f of readdirSync(join(REPO, "synth", "documents"))) {
    const text = readFileSync(join(REPO, "synth", "documents", f), "utf8");
    for (const d of text.match(/\b[a-z0-9-]+(\.[a-z0-9-]+)*\.(com|net|org|io|local|internal|corp|example)\b/gi) ?? []) expect({ f, d }).toEqual({ f, d: expect.stringMatching(/\.example$/) });
    for (const ip of text.match(/\b\d{1,3}(\.\d{1,3}){3}\b/g) ?? []) expect({ f, ip }).toEqual({ f, ip: expect.stringMatching(/^(192\.0\.2|198\.51\.100|203\.0\.113|127)\./) });
    expect(text).toMatch(/^# /);
    expect(text.toLowerCase()).toContain("synthetic");
  }
});

test("the stack layout's two case types (pivot v0.6.0): web-attack and blocked-connection, with their titles and what they are", () => {
  const registry = loadRegistry([{ path: join(scripted.dir, "root"), trusted: true, credentials: [] }]);
  const types = loadCaseTypes(registry).types as unknown as { id: string; title: string; about?: string }[];
  expect(types.filter((t) => t.id === "web-attack" || t.id === "blocked-connection").map((t) => ({ id: t.id, title: t.title, about: t.about }))).toEqual([
    { id: "blocked-connection", title: "Blocked connection", about: "A host trying to reach something the firewall stops" },
    { id: "web-attack", title: "Web attack", about: "Requests a WAF or web server saw that try to break an application" },
  ]);
});

test("a generic setup holds no triage file: no loop intake-triage, no stage assemble-triage, no triage profile, no alert-triage case type (slice 18's overlay is the stack layout's)", () => {
  const root = join(scripted.dir, "root");
  for (const f of ["loops/intake-triage.yaml", "stages/assemble-triage.yaml", "context/intake-triage-profile.yaml"]) expect({ f, there: existsSync(join(root, f)) }).toEqual({ f, there: false });
  expect(readFileSync(join(root, "case-types.yaml"), "utf8")).not.toContain("alert-triage");
  expect(readFileSync(join(root, "case-types.yaml"), "utf8")).toBe(readFileSync(join(REPO, "synth", "root", "case-types.yaml"), "utf8"));
  expect(existsSync(join(scripted.dir, "truth", "triage"))).toBe(false);
  // slice 19's loops, stages, profiles and case types are the stack layout's too: a generic setup is as it was, with eleven case types and the root's org
  for (const f of ["loops/incident-response.yaml", "loops/after-action.yaml", "loops/action-request.yaml", "stages/assemble-incident.yaml", "stages/assemble-after-action.yaml", "stages/assemble-action-request.yaml",
    "context/incident-response-profile.yaml", "context/after-action-profile.yaml", "context/action-request-profile.yaml"]) expect({ f, there: existsSync(join(root, f)) }).toEqual({ f, there: false });
  for (const t of ["incident", "after-action", "action-request"]) expect(readFileSync(join(root, "case-types.yaml"), "utf8")).not.toContain(`id: ${t}`);
  expect(readFileSync(join(root, "orgs", "acme.yaml"), "utf8")).toBe(readFileSync(join(REPO, "synth", "root", "orgs", "acme.yaml"), "utf8"));
  expect(readFileSync(join(root, "scripts", "synth-seed.yaml"), "utf8")).not.toContain("propose_disposition");
  expect(readFileSync(join(root, "context", "schemas", "product.yaml"), "utf8")).not.toContain("triage-note");
  expect(readFileSync(join(root, "context", "schemas", "product.yaml"), "utf8")).toBe(readFileSync(join(REPO, "synth", "root", "context", "schemas", "product.yaml"), "utf8"));
});
