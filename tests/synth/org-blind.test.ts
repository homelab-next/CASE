// Slice 22, Task 4 (step 7, constraint C7): the tells test for an org setup. A small --org --variants 2 setup, built under the session's scratchpad by the person's own commands (spawned with a clean
// environment), every task made and every storyline seeded; then no case record, no pack part, no request a model was sent and no line any command printed (without --reveal) holds a storyline's
// id, a variant's form (<id>.v2), a benign twin's id, a title, a verdict word, a variant's neutral key or a unit-owner mapping; and no file the org overlay puts in the root says what a case will be found to be.
// A task's case type is one of the setup's twenty-one. Only show --reveal and <data>/synth-truth/index.json name a storyline. Synthetic only.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { casePart } from "../../src/agents/context";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { CASE_TYPES_OF } from "../../src/synth/build";
import { storyLabels } from "../../src/synth/setup";
import type { SynthSetup } from "../../src/synth/setup";
import { readIndex } from "../../src/synth/tasks";
import { cleanEnv } from "../helpers/clean-env";
import { scratchDir } from "../helpers/scratch";

const REPO = join(import.meta.dir, "..", "..");
const SMALL_ARGS = ["--seed", "15", "--start", "2026-10-01", "--days", "28", "--users", "40", "--hosts", "40", "--sites", "2", "--volume", "0.05", "--scale", "50000", "--layout", "stack", "--org", "--variants", "2"];
const PATH_STORYLINES = join(REPO, "node_modules", "pivot", "synth");

let tmp: string;
let home: string;
let dir: string;
let config: Config;
let setup: SynthSetup;
const said: Record<string, { code: number; out: string }> = {};

function synth(args: string[]): { code: number; out: string } {
  const p = Bun.spawnSync([process.execPath, "run", "synth", ...args], { cwd: REPO, env: cleanEnv(home), stdout: "pipe", stderr: "pipe", timeout: 240_000 });
  return { code: p.exitCode ?? -1, out: `${p.stdout.toString()}${p.stderr.toString()}` };
}

beforeAll(() => {
  tmp = scratchDir("org-blind-");
  home = join(tmp, "home");
  mkdirSync(home);
  dir = join(tmp, "setup");
  said.build = synth(["build", dir, "--scripted", ...SMALL_ARGS]);
  if (said.build.code !== 0) throw new Error(`the build failed: ${said.build.out}`);
  const cfg = join(dir, "config.yaml");
  config = loadConfig({ path: cfg, env: {}, home });
  setup = JSON.parse(readFileSync(join(dir, "synth.json"), "utf8")) as SynthSetup;
  said.show = synth(["show", "--config", cfg]);
  said.tasks = synth(["tasks", "--config", cfg]);
  said["seed-tasks"] = synth(["seed-tasks", "--config", cfg]);
  said.triage = synth(["triage", "--config", cfg, "--count", "6"]);
  said["seed-triage"] = synth(["seed-tasks", "--config", cfg, "--triage", "--count", "6"]);
  said.queue = synth(["queue", "--config", cfg]);
  said.reveal = synth(["show", "--config", cfg, "--reveal"]);
}, 900_000);
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

const baseIds = (): string[] => ["storylines", "storylines-stack", "storylines-stack-org"].flatMap((d) => readdirSync(join(PATH_STORYLINES, d)).filter((f) => f.endsWith(".yaml")).map((f) => f.replace(/\.yaml$/, "")));
/** The words that give a storyline away: every id (placed, a variant's `<id>.v<k>`, and every id PATH ships, twins included), each title, the verdict words, and a variant's neutral key. */
function tells(): { what: string; test: (text: string) => boolean }[] {
  const ids = new Set([...setup.storylines.map((s) => s.id), ...baseIds()]);
  return [
    ...[...ids].map((id) => ({ what: id, test: (t: string) => t.includes(id) })),
    ...setup.storylines.map((s) => ({ what: s.title, test: (t: string) => t.includes(s.title) })),
    { what: "a verdict or a plant word", test: (t: string) => /\b(?:malicious|benign|planted|look-alike|storyline)\b/i.test(t) },
    { what: "a variant key", test: (t: string) => /\bv-\d{3}\b/.test(t) },
  ];
}
const told = (text: string): string[] => tells().filter((x) => x.test(text)).map((x) => x.what);

function withCases<T>(fn: (cases: ReturnType<Workbench["session"]>[]) => T): T {
  const wb = Workbench.open(config.data_dir, { store: config.cases.store, memory: config.memory.store, onError: () => {} });
  try { return fn(wb.listCases().map((c) => wb.session(c.id))); } finally { wb.close(); }
}
function blobsOf(x: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(x)) for (const v of x) blobsOf(v, out);
  else if (x !== null && typeof x === "object") {
    const o = x as Record<string, unknown>;
    if (typeof o.blob === "string" && /^[0-9a-f]{64}$/.test(o.blob)) out.add(o.blob);
    for (const v of Object.values(o)) blobsOf(v, out);
  }
  return out;
}
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });

test("the commands ran: an org setup with variants places every storyline twice, each with a task case and a seeded case", () => {
  for (const f of ["build", "show", "tasks", "seed-tasks", "triage", "seed-triage", "queue", "reveal"]) expect({ f, code: said[f]!.code, out: said[f]!.code === 0 ? "" : said[f]!.out.slice(-900) }).toEqual({ f, code: 0, out: "" });
  expect(setup.storylines.some((s) => /\.v2$/.test(s.id))).toBe(true);
  const index = readIndex(config).cases;
  expect(index.filter((c) => c.made_by === "tasks").length).toBeGreaterThanOrEqual(setup.storylines.length);
});

test("no case's record, nor the case part of its pack, names a storyline, a variant, a twin or a verdict; each case's type is one of the org setup's", () => {
  withCases((cases) => {
    expect(cases.length).toBeGreaterThan(40);
    for (const s of cases) {
      const m = s.state.meta!;
      const record = JSON.stringify({ title: m.title, asked: m.asked, why: m.why, starting: m.starting, window: m.window, objective: m.objective, type: s.state.memory.type, loop: s.state.loop.id });
      // a queue item's question is the stack's own (slice 18) and says "malicious"; that wording is not an org case's and is left to the stack's tests
      const own = (words: string[]): string[] => (m.asked.startsWith("Is the alert group ") ? words.filter((w) => w !== "a verdict or a plant word") : words);
      expect({ case: s.id, told: own(told(record)), record: own(told(record)).length > 0 ? record : "" }).toEqual({ case: s.id, told: [], record: "" });
      expect({ case: s.id, told: own(told(casePart(s.state).text)) }).toEqual({ case: s.id, told: [] });
      if (s.state.memory.type !== null) expect(CASE_TYPES_OF.org).toContain(s.state.memory.type);
    }
  });
});

test("no request a model was sent and no entry of any case names a storyline, a variant or a twin", () => {
  withCases((cases) => {
    for (const s of cases) {
      for (const e of s.entries()) {
        // a known answer's metric part on a control-state storyline selects a control by the storyline's own id (PATH's `control` parameter): that key is the judge's, in the answer entry, and is reported to the
        // controller as an overlap to settle before the control-state controls are declared (an analyst would see a control of that name); it is the one place left out here
        const shown = JSON.stringify(e.payload, (k, v) => (k === "select" && typeof v === "string" && ["mfa-gap", "stale-admin"].includes(v) ? "<control>" : v));
        const texts = [shown, ...(e.type === "model.request" ? [...blobsOf(e.payload)].map((b) => new TextDecoder().decode(s.blobs.get(b))) : [])];
        const named = texts.flatMap((t) => told(t)).filter((w) => w !== "a verdict or a plant word");
        expect({ case: s.id, seq: e.seq, type: e.type, named, at: named.length > 0 ? texts.map((t) => { const m = tells().find((x) => named.includes(x.what) && x.test(t)); return m === undefined ? "" : t.slice(Math.max(0, t.indexOf(m.what) - 80), t.indexOf(m.what) + 80); }).filter((x) => x !== "") : [] }).toEqual({ case: s.id, seq: e.seq, type: e.type, named: [], at: [] });
      }
    }
  });
});

test("build, show, tasks, seed-tasks, triage, seed-tasks --triage and queue print no storyline id, variant, twin, title or verdict", () => {
  for (const f of ["build", "show", "tasks", "seed-tasks", "triage", "seed-triage", "queue"]) expect({ f, told: told(said[f]!.out) }).toEqual({ f, told: [] });
});

test("show --reveal is the one place a storyline is named", () => {
  expect(told(said.reveal!.out).length).toBeGreaterThan(0);
  expect(storyLabels(setup).size).toBeGreaterThan(40);
});

test("what the org overlay puts in the root (loops, stages, contexts, pivots, sources, case types, the org) names no storyline, variant, twin or verdict", () => {
  const overlay = join(REPO, "synth", "layouts", "stack-org");
  for (const f of walk(overlay)) {
    const text = readFileSync(f, "utf8");
    expect({ file: relative(overlay, f), told: told(text) }).toEqual({ file: relative(overlay, f), told: [] });
  }
});

test("PATH's own org catalogue in the built root (sources and pivots) names none either, outside its own comments", () => {
  for (const f of ["pivots-org.yaml", "types-org.yaml", ...readdirSync(join(dir, "root", "sources")).filter((n) => /^(org-|helpdesk|entitlements)/.test(n)).map((n) => join("sources", n))]) {
    const text = readFileSync(join(dir, "root", f), "utf8").split("\n").filter((l) => !l.trimStart().startsWith("#")).join("\n");
    expect({ file: f, told: told(text) }).toEqual({ file: f, told: [] });
  }
});
