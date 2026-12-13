import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSynth } from "pivot/synth/build";
import { TINY_PARAMS } from "pivot/synth/params";
import { readGroundTruth } from "pivot/synth/truth";
import type { GroundTruth } from "pivot/synth/truth";
import { newRoot } from "../../scripts/new-root";
import { preflight } from "../../src/cli/preflight";
import { Registry } from "../../src/modules/registry";
import { loadRegistry } from "../../src/modules/registry-record";
import { cleanEnv } from "../helpers/clean-env";
import { startModelStandin } from "../helpers/model-standin";
import { loaded } from "../helpers/signed-case";
import type { Body } from "../helpers/signed-case";
import { MOVED_PAGES, missingLinks, README as README_ALL, README_ONLY } from "../helpers/readme-docs";

const REPO = join(import.meta.dir, "..", "..");
// the README and the docs pages its sections moved to (tests/helpers/readme-docs.ts)
const README = README_ALL;
const SCRIPTS = (JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;

const dirs: string[] = [];
const stops: (() => void)[] = [];
afterEach(() => {
  while (stops.length > 0) stops.pop()!();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), "readme-")); dirs.push(d); return d; };

/** Every fenced block: its language and its text. */
function fences(): { lang: string; text: string }[] {
  return [...README.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)].map((m) => ({ lang: m[1]!, text: m[2]! }));
}

/** The commands in fenced blocks: continuation lines joined, then split into words. */
function commands(): string[][] {
  const out: string[][] = [];
  for (const f of fences()) {
    if (f.lang !== "" && f.lang !== "bash" && f.lang !== "sh") continue;
    for (const line of f.text.replace(/\\\n\s*/g, " ").split("\n")) {
      const t = line.trim();
      if (!t.startsWith("bun run ")) continue;
      out.push(t.match(/"[^"]*"|\S+/g)!.slice(2));
    }
  }
  return out;
}

test("every command the README names exists", () => {
  const named = new Set<string>();
  for (const m of README.matchAll(/`bun run ([a-z][\w:-]*)/g)) named.add(m[1]!);
  for (const c of commands()) named.add(c[0]!);
  expect(named.size).toBeGreaterThan(4);
  for (const name of named) expect(Object.keys(SCRIPTS), `bun run ${name}`).toContain(name);
});

test("each documented command runs with --help as documented, and every flag and word the README gives it is in its usage", () => {
  const home = tmp();
  const usages = new Map<string, string>();
  const usageOf = (name: string): string => {
    let u = usages.get(name);
    if (u === undefined) {
      const r = Bun.spawnSync(["bun", "run", name, "--help"], { cwd: REPO, env: cleanEnv(home), stdout: "pipe", stderr: "pipe", timeout: 60_000 });
      // a documented command refuses --help with its usage and the exit code for a wrong command line
      expect(r.exitCode, `bun run ${name} --help`).toBe(2);
      u = r.stderr.toString();
      expect(u, `bun run ${name} --help`).toContain("usage:");
      usages.set(name, u);
    }
    return u;
  };
  const cmds = commands();
  expect(cmds.length).toBeGreaterThanOrEqual(6);
  for (const [name, ...rest] of cmds) {
    const usage = usageOf(name!);
    for (const w of rest) if (/^--[a-z][\w-]*$/.test(w)) expect(usage, `bun run ${name} ${w}`).toContain(w);
    // the sub-command of `investigate`
    if (name === "investigate") expect(usage, `investigate ${rest[0]}`).toContain(`run.ts ${rest[0]}`);
  }
});

test("the README's sections come in order, and every page it links to exists", () => {
  const heads = [...README_ONLY.matchAll(/^## (.+)$/gm)].map((m) => m[1]!);
  expect(heads).toEqual(["Status", "Run the sample", "Point it at your own data", "The commands", "What it does not do", "Where it sits in the family", "Where to read more"]);
  expect(missingLinks()).toEqual([]);
  // every page the old README's sections moved to is one the README names
  for (const p of MOVED_PAGES) if (!["handoffs.md", "triggers.md", "registers.md", "org-data.md", "insider-legal.md", "evidence.md", "effects.md"].includes(p)) expect(README_ONLY, p).toContain(`docs/${p}`);
});

/** A root made from the README's own types, sources and pivots (with `edit` applied to the pivots), and preflight's checks on it. */
async function preflightReadme(edit: (pivots: string) => string = (p) => p): Promise<{ checks: { name: string; level: string; detail: string }[]; problems: string[] }> {
  const blocks = fences().filter((f) => f.lang === "yaml");
  const of = (kind: string) => blocks.filter((b) => b.text.startsWith(`kind: ${kind}`));
  expect(of("source").length).toBeGreaterThanOrEqual(1);
  expect(of("pivots").length).toBe(1);
  expect(of("types").length).toBe(1);

  const base = tmp();
  const root = join(base, "root");
  // a stand-in model server, so preflight has an endpoint to list and nothing real is contacted
  const model = startModelStandin({ models: [{ id: "example/model-a", loaded_context_length: 65536 }], replies: [] });
  stops.push(model.stop);
  newRoot(root, { base_url: model.url, model: "example/model-a" });
  of("source").forEach((b, i) => writeFileSync(join(root, "sources", `readme-${i}.yaml`), b.text));
  writeFileSync(join(root, "pivots.yaml"), edit(of("pivots")[0]!.text));
  writeFileSync(join(root, "types.yaml"), of("types")[0]!.text);
  const config = join(base, "config.yaml");
  writeFileSync(config, [`data_dir: ${join(base, "data")}`, "roots:", `  - { path: ${JSON.stringify(root)}, trusted: true, credentials: [] }`, ""].join("\n"));
  mkdirSync(join(base, "data"), { recursive: true });

  const registry = loadRegistry([{ path: root, trusted: true, credentials: [] }]);
  const problems = registry.problems.map((p) => `${p.path}: ${p.error}`);
  const r = await preflight(["--config", config, "--no-question"], { home: base, env: {}, repoRoot: REPO });
  return { checks: r.checks, problems };
}

test("the README's example manifests load and pass the guard", async () => {
  const { checks, problems } = await preflightReadme();
  expect(problems).toEqual([]);
  for (const name of ["manifests", "lake sources", "pivots"]) {
    const rows = checks.filter((c) => c.name === name);
    expect(rows.length, name).toBeGreaterThan(0);
    expect(rows.filter((c) => c.level === "fail"), name).toEqual([]);
  }
});

test("the three refusals the README names are the ones the guard gives", async () => {
  const named = [...README.matchAll(/^- `([^`]+)`\./gm)].map((m) => m[1]!).filter((m) => /where clause|select \*|join, union/.test(m));
  expect(named.length).toBe(3);
  const bad = [
    (p: string) => p.replace("where event_time >= {window.from} and event_time < {window.to} and dst_addr = {value}", "where dst_addr = {value}"),
    (p: string) => p.replace("select host_name,", "select *,"),
    (p: string) => p.replace("and dst_addr = {value}", "and (dst_addr = {value} or dst_addr = {value})"),
  ];
  const seen: string[] = [];
  for (const edit of bad) {
    const { checks } = await preflightReadme(edit);
    seen.push(...checks.filter((c) => c.name === "pivots" && c.level === "fail").map((c) => c.detail));
  }
  for (const m of named) expect(seen.some((d) => d.includes(m)), m).toBe(true);
});

const PIVOT = join(REPO, "node_modules", "pivot");
const DOCS = ["README.md", "docs/synthetic-company.md", "docs/security-notes.md", "docs/gui-guide.md", "docs/known-answers.md", "synth/README.md"];
const read = (rel: string): string => readFileSync(join(REPO, rel), "utf8");
/** The `id:` of each manifest of a folder of the installed pivot. */
const idsIn = (rel: string): string[] =>
  readdirSync(join(PIVOT, rel)).filter((f) => f.endsWith(".yaml")).sort().map((f) => (Bun.YAML.parse(readFileSync(join(PIVOT, rel, f), "utf8")) as { id: string }).id);

// a tiny synthetic build (synthetic data only, in a temporary folder this file removes), for the truths it writes
let synthTmp: string;
let truths: GroundTruth[];
beforeAll(() => {
  synthTmp = mkdtempSync(join(tmpdir(), "readme-synth-"));
  const dir = join(synthTmp, "synth");
  buildSynth(dir, TINY_PARAMS);
  truths = readdirSync(join(dir, "truth")).filter((f) => f.endsWith(".json") && f !== "mess.json").sort()
    .map((f) => readGroundTruth(readFileSync(join(dir, "truth", f)))!);
});
afterAll(() => { if (synthTmp !== undefined) rmSync(synthTmp, { recursive: true, force: true }); });

test("docs/synthetic-company.md names every storyline id and every source id the installed pivot ships, and no ground truth", () => {
  const doc = read("docs/synthetic-company.md");
  const storylines = idsIn("synth/storylines");
  const sources = idsIn("synth/catalogue/sources");
  expect(storylines.length).toBe(9);
  expect(sources.length).toBe(13);
  for (const id of [...storylines, ...sources]) expect(doc, id).toContain(`\`${id}\``);
  // the case type of each storyline is given beside it; its title (which may say whether it is malicious) is not
  for (const f of readdirSync(join(PIVOT, "synth/storylines")).filter((x) => x.endsWith(".yaml"))) {
    const s = Bun.YAML.parse(readFileSync(join(PIVOT, "synth/storylines", f), "utf8")) as { id: string; title: string; case_type: string };
    expect(doc, s.id).toMatch(new RegExp(`\`${s.id}\`[^\n]*\`${s.case_type}\``));
    for (const d of DOCS) expect(read(d), `${d}: the title of ${s.id}`).not.toContain(s.title);
  }
  expect(truths.filter((t) => t.kind !== "source-health").length).toBe(9);
  for (const d of DOCS) {
    const text = read(d);
    for (const t of truths) {
      expect(text, `${d}: the summary of ${t.storyline}`).not.toContain(t.summary);
      for (const f of t.findings) expect(text, `${d}: a claim of ${t.storyline}`).not.toContain(f.claim);
    }
  }
});

test("every test file docs/security-notes.md names exists", () => {
  const notes = read("docs/security-notes.md");
  // a file is the workbench's, or pivot's where the clause that names it (from its line's start or the last parenthesis) says "pivot's"
  const named = [...notes.matchAll(/`(tests\/[\w./-]+\.test\.ts)`/g)].map((m) => {
    const before = notes.slice(0, m.index);
    const clause = before.slice(Math.max(before.lastIndexOf("\n"), before.lastIndexOf("(")) + 1);
    return { pivot: clause.includes("pivot's") && !existsSync(join(REPO, m[1]!)), path: m[1]! };
  });
  expect(named.length).toBeGreaterThan(10);
  // the synthetic company's section names its own
  const synth = notes.slice(notes.indexOf("## A synthetic company"));
  expect(notes).toContain("## A synthetic company");
  expect(synth).toContain("tests/synth/setup.test.ts");
  for (const n of named) expect(existsSync(join(n.pivot ? PIVOT : REPO, n.path)), `${n.pivot ? "pivot's " : ""}${n.path}`).toBe(true);
});

// Slice 16: parts, the envelope and source-health are documented; the formulas are the ones the code computes (plan §3, copied exactly).
test("the README names the parts, --parts, the source-health loop and docs/known-answers.md, which gives every scorer's formula", () => {
  for (const w of ["`source-health`", "`source-gap`", "`health-1`", "--parts", "--claims-weight", "[docs/known-answers.md](docs/known-answers.md)", "`label`", "`set`", "`interval`", "`metric`", "`forbid`", "conformance report"]) {
    expect(README, w).toContain(w);
  }
  const doc = read("docs/known-answers.md");
  for (const f of [
    "produced = truth → 1000; else `credit[produced] ?? 0`; missing → 0.",
    "`roundDiv(1000 * (1+b) * TP, (1+b) * TP + b * FN + FP)` with `b = beta2`",
    "`IoU(t, p)` = `roundDiv(1000 * overlap, union)`, where `overlap = max(0, min(t1,p1) − max(t0,p0))` and `union = max(t1,p1) − min(t0,p0)`; a zero union is 1000 when the two are equal, else 0.",
    "each produced end within `slack_ms` of the truth's same end is taken as the truth's; score = IoU; missing → 0.",
    "`|v − truth| ≤ tolerance` → 1000, else 0; missing → 0.",
    "any produced value (the label, or any set key, with the role filter) in `values` → a hit.",
    "`roundDiv(Σ wᵢ·sᵢ, Σ wᵢ)`",
  ]) expect(doc, f).toContain(f);
  for (const w of ["`verdict`", "`entities`", "`window`", "`items`", "`coverage`", "`disposition`", "`route`", "`propose_facts`", "`propose_item`", "`measured`", "`declared`", "`stated`", "slice 17", "slice 18", "`signed_by`"]) {
    expect(doc, w).toContain(w);
  }
  const synth = read("docs/synthetic-company.md");
  for (const w of ["`source-health`", "`source-gap`", "`health-<k>`", "source-health-<k>.json"]) expect(synth, w).toContain(w);
});

// Slice 17: seats, sign-offs and decision records are documented; docs/seats.md gives the org file, the merge, the clauses and the fence.
test("the README names the org key, the single-signer policy, simulate_sign, the review loops and docs/seats.md", () => {
  for (const w of ["`org:", "`single_signer_sod`", "`simulate_sign`", "`add_document`", "`authorize-system`", "`risk-decision`", "`design-review`", "--seat", "--option", "`bun run synth reviews", "`bun run synth sign", "[docs/seats.md](docs/seats.md)", "no sign-in"]) {
    expect(README, w).toContain(w);
  }
  const doc = read("docs/seats.md");
  for (const w of [
    "kind: org", "`acts_as`", "`work_roles`", "`not-author`", "`not-requester`", "`not-same-team`", "`not-system-owner`", "`single_signer_sod`", "`by_policy`", "strengthen",
    "`decision-record`", "`decision.recorded`", "`gate.signed`", "`org.bound`", "`simulated`", "`synth.json`", "seats: ok,", "seats: BROKEN at seq", "no sign-in", "Hunt", "Clear", "Harden", "Assess",
  ]) expect(doc, w).toContain(w);
  // the org file in docs/seats.md loads as an org
  const yaml = [...doc.matchAll(/^```yaml\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).find((t) => t.startsWith("kind: org"));
  expect(yaml).toBeDefined();
  expect(loaded(Bun.YAML.parse(yaml!) as Body, false).org.id).toBe("example");
  const synth = read("docs/synthetic-company.md");
  for (const w of ["`acme`", "`synth-person`", "`persona-ao`", "`bun run synth reviews", "`bun run synth sign", "simulated"]) expect(synth, w).toContain(w);
});

// ---------- slice 18 ----------
const DOC = (name: string): string => readFileSync(join(REPO, "docs", name), "utf8");

test("the README names slice 18's triage vocabulary: the note, its tool, the loop, the case type, the cost scorer, the forms and the queue view; and the pin is v0.18.1", () => {
  for (const word of ["triage-note", "propose_disposition", "intake-triage", "alert-triage", "`cost` scorer", "synth triage", "synth queue", "synth seed-tasks --triage", "#/queue", "queue view", "pinned to the tag `v0.18.1`"]) {
    expect({ word, named: README.includes(word) }).toEqual({ word, named: true });
  }
  expect(README).not.toContain("pinned to the tag `v0.6.2`");
  expect(README).toContain("docs/triage.md");
});

test("docs/known-answers.md says a triage disposition is scored by the cost scorer, and not by a label part with a credit row and a forbid", () => {
  const text = DOC("known-answers.md");
  expect(text).not.toContain("A triage note is scored by a `label` part with a `credit` row");
  expect(text).not.toContain("are reserved now and refused");
  expect(text).toContain("`cost`");
  expect(text).toContain("roundDiv(base × (1000 − cost), 1000)");
});

test("the docs say what slice 18 built: triage.md, the stack's queue, the queue view and the publish gate's seats", () => {
  const triage = DOC("triage.md");
  for (const word of ["level 8", "two hours", "propose_disposition", "route_seats", "TRIAGE_COSTS", "class-balanced", "633", "synth triage", "seed-tasks --triage", "synth queue", "#/queue", "slice 19"]) {
    expect({ word, named: triage.includes(word) }).toEqual({ word, named: true });
  }
  expect(DOC("synthetic-company.md")).toContain("truth/triage/");
  expect(DOC("synthetic-company.md")).toContain("A generic setup has none of it");
  expect(DOC("gui-guide.md")).toContain("#/queue");
  expect(DOC("seats.md")).toContain("soc-analyst");
  expect(DOC("seats.md")).toContain("intake-triage");
});

test("the README and the org-data guide say what --hardened is, when to use it, that built setups do not change, and that measurements compare only within one build mode (0.28.0)", () => {
  const readme = README;
  const guide = readFileSync(join(import.meta.dir, "..", "..", "docs", "org-data.md"), "utf8");
  for (const text of [readme, guide]) {
    for (const word of ["--hardened", "stack layout", "already built", "same build mode"]) expect(text).toContain(word);
  }
  expect(guide).toContain("measurement");
});

test("the README says what 0.40.0 changes for an existing data folder: every check at load, unload and the integrity chip, and how to check cases first", () => {
  expect(README).toContain("## Upgrading to 0.40.0");
  for (const words of ["load, unload and the integrity chip now run every verification check", "bun run verify", "--chain <data_dir>/workbench.sqlite", "Unload"]) expect({ words, named: README.includes(words) }).toEqual({ words, named: true });
});

test("the README says how a family module is configured, that it is read only, that examples carry a banner, and the real-module test it keeps", () => {
  for (const words of ["## Family modules", "family:\n  modules:", "`command`", "without a shell", "`not set up`", "not your data", "public library", "bun run family check", "tests/family/real-hunt.test.ts", "tests/family/pins.json", "Workbench 0.41.0"]) expect({ words, named: README.includes(words) }).toEqual({ words, named: true });
  expect(Object.keys(SCRIPTS)).toContain("family");
});
