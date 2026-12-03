// A stack setup (pivot v0.6.0's --layout stack): the overlay copies synth/root, then synth/layouts/stack over it, so the source-health loop
// compares the stack's sources with their own profile pivots; a compare rule naming a pivot the root lacks is refused at build, naming it;
// synth tasks makes a case for every stack storyline and the health week; seed-tasks seeds every storyline on its seed route; and a health
// week worked by the person on the scripted model is scored against what the stack's mess did. TINY_PARAMS with layout stack, built under a
// fresh temporary folder; every folder is removed by its exact path.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import type { SynthParams } from "pivot/synth/params";
import { readGroundTruth } from "pivot/synth/truth";
import type { GroundTruth } from "pivot/synth/truth";
import { compose } from "../../src/cli/compose";
import type { CompareRule } from "../../src/core/compare";
import { ITEMS_MAX } from "../../src/core/envelope";
import { itemKey, scorePart } from "../../src/core/parts";
import type { AnswerPart } from "../../src/core/parts";
import type { CaseSession } from "../../src/core/session";
import { blockers, latestDraft } from "../../src/core/state";
import type { Actor, Entry } from "../../src/core/types";
import { compareLines, verifyCase, verifyCompare } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { loadCaseTypes } from "../../src/modules/case-types";
import { loadRegistry } from "../../src/modules/registry-record";
import { targetProblem } from "../../src/pipeline/improve/select";
import { Engine } from "../../src/pipeline/engine";
import { COMPARE_CARD_TITLE } from "../../src/pipeline/stages/compare";
import { answerFromTruth } from "../../src/synth/answer";
import { buildSetup, healthSeedOf, SYNTH_RUN } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { synthSeed } from "../../src/synth/seed";
import { setupOf, SynthRefused } from "../../src/synth/setup";
import type { SynthContext } from "../../src/synth/setup";
import { readIndex, synthTasks } from "../../src/synth/tasks";

const REPO = join(import.meta.dir, "..", "..");
const STACK: Partial<SynthParams> = { ...TINY_PARAMS, layout: "stack" };
const STORY = "source-health-1";
const STACK_SOURCES = ["honeypot", "ocsf", "safeline", "wazuh-agents", "wazuh-alerts", "wazuh-archive"];
/** The item the scripted analyst states: a randomised MAC on the UniFi client events, which no rule measures and no note declares. */
const STATED = { entity: "wazuh-archive", cause: "random-mac" } as const;
const DAY = 86_400_000, WEEK = 7 * DAY, HOUR = 3_600_000;

let tmp: string;
let built: Built;
let config: Config;
let human: Actor;
let truths: GroundTruth[];
let truth: GroundTruth;
const errors: unknown[] = [];
const logs: string[] = [];

type Reply = { content: string } | { tool_calls: { tool: string; args: Record<string, unknown> }[] };
const content = (x: unknown): Reply => ({ content: JSON.stringify(x) });
const call = (tool: string, args: Record<string, unknown>): Reply => ({ tool_calls: [{ tool, args }] });

/** The scripted model synth-run for the health week, written from the setup's root alone (never a truth). */
function healthRunScript(b: Built): string {
  const root = join(b.dir, "root");
  const registry = loadRegistry([{ path: root, trusted: true, credentials: [] }]);
  const seed = healthSeedOf(registry, root);
  if (seed === null) throw new Error("the setup has no loop source-health");
  const compare = `{{card:${COMPARE_CARD_TITLE}}}`;
  const decoders = `{{card:${registry.pivot("wazuh_events_decoder_hourly")!.title}: wazuh-archive}}`;
  const said = "The profile steps that were accepted ran, and code compared them and the declared notes";
  const narrative = (section: string, text: string, cites: string[]) => ({ tool: "propose_narrative", args: { why: `Write the ${section}.`, section, text, cites } });
  const turns: { actor: string; reply: Reply }[] = [
    ...Array.from({ length: seed.subgoals }, (_, i) => ({ actor: `researcher-g${i + 1}`, reply: content({ outcome: "answered", found: [], note: "The accepted profile steps ran; their cards hold what each returned." }) })),
    { actor: "analyst", reply: call("list_cards", { why: "See what the profile steps and compare made." }) },
    {
      actor: "analyst",
      reply: {
        tool_calls: [
          {
            tool: "propose_item",
            args: {
              why: "A wireless client with a new locally administered MAC each day is not a rule code measures.", entity: STATED.entity, cause: STATED.cause,
              check: "the unifi-cef rows read by hand", expected: "one MAC per client", observed: "a client shows a new locally administered MAC each day", verdict: "deviate", cites: [decoders],
            },
          },
          {
            tool: "propose_assessment",
            args: {
              why: "Record what the report holds.", claim: "The sources were profiled over the window and compared in code; the report lists the items code made and one stated item.",
              likelihood: "roughly even chance", confidence: "low", confidence_basis: `${said}.`, cites: [compare], assumptions: [], reasoning: `${said}; the compare card holds the items.`,
            },
          },
          narrative("summary", `${said}.`, [compare]),
          narrative("gaps_and_limits", `${said}; a step that was not run is an unknown item.`, [compare]),
          narrative("alternatives", `${said}; no other explanation was weighed.`, [compare]),
          narrative("assessment", `${said}; the stated item rests on the archive's decoder card.`, [decoders]),
        ],
      },
    },
    { actor: "analyst", reply: content({ done: true, change_kind: "first judgment", change_detail: "on this question", assumptions: ["The profile steps cover the window."], note: "First report." }) },
    { actor: "publisher", reply: content({ title: "[synthetic] Source health", note: "Synthetic run." }) },
  ];
  return ["kind: script", `id: ${SYNTH_RUN}`, "title: Scripted source-health runs of a synthetic stack setup", "context: 65536",
    "# Synthetic. Written by a test from the setup's root; never shipped in a root.", "turns:", ...turns.map((t) => `  - ${JSON.stringify(t)}`), ""].join("\n");
}

function ctxOf(): SynthContext {
  const { dir, setup } = setupOf(config);
  return { config, dir, setup, human, io: { log: (l) => logs.push(l), error: (l) => errors.push(l) } };
}

let tasksCode: number;
let seedCode: number;

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "stack-setup-"));
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: STACK, model: "scripted" }, null);
  writeFileSync(join(built.dir, "root", "scripts", `${SYNTH_RUN}.yaml`), healthRunScript(built));
  config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
  human = { kind: "human", id: config.user };
  const ids = [...built.setup.storylines.map((s) => s.id), STORY];
  truths = ids.map((id) => readGroundTruth(readFileSync(join(built.dir, "truth", `${id}.json`)))!);
  truth = truths.find((t) => t.storyline === STORY)!;
  tasksCode = await synthTasks(ctxOf(), { only: null, marking: "TLP:GREEN" });
  seedCode = await synthSeed(ctxOf(), { only: null, marking: "TLP:GREEN" });
}, 600_000);
afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});

const rulesOf = (file: string): CompareRule[] => (Bun.YAML.parse(readFileSync(file, "utf8")) as { compare: { rules: CompareRule[] } }).compare.rules;
const pivotsOf = (rules: CompareRule[]): string[] => [...new Set(rules.flatMap((r) => (r.rule === "coverage" ? [r.pivot, r.expected_pivot] : [r.pivot])))];
const registryOf = (b: Built) => loadRegistry([{ path: join(b.dir, "root"), trusted: true, credentials: [] }]);
const ofType = <T extends Entry["type"]>(s: CaseSession, t: T): Extract<Entry, { type: T }>[] => s.entries().filter((e): e is Extract<Entry, { type: T }> => e.type === t);

// ---------- the overlay by layout ----------

test("a stack setup's compare stage is the stack layout's: a gap rule per profile pivot at its cadence, coverage by site, duplicates by hour", () => {
  const rules = rulesOf(join(built.dir, "root", "stages", "compare.yaml"));
  const shape = rules.map((r) => (r.rule === "coverage"
    ? [r.rule, r.pivot, r.entity, r.key, r.count, r.expected_pivot, r.expected_key]
    : r.rule === "gap" || r.rule === "duplicate" ? [r.rule, r.pivot, r.entity, r.bucket, r.count, r.bucket_ms] : [r.rule]));
  const gap = (pivot: string, entity: string, ms = DAY) => ["gap", pivot, entity, "hour", "row_count", ms];
  expect(shape).toEqual([
    gap("wazuh_events_decoder_hourly", "wazuh-archive"),
    gap("wazuh_alerts_profile_hourly", "wazuh-alerts"),
    gap("ocsf_authentication_profile_hourly", "ocsf"),
    gap("ocsf_detection_finding_profile_hourly", "ocsf"),
    gap("ocsf_dns_activity_profile_hourly", "ocsf"),
    gap("ocsf_file_activity_profile_hourly", "ocsf"),
    gap("ocsf_http_activity_profile_hourly", "ocsf"),
    gap("ocsf_network_activity_profile_hourly", "ocsf"),
    gap("ocsf_vulnerability_finding_profile_hourly", "ocsf", WEEK),
    gap("honeypot_profile_hourly", "honeypot"),
    gap("safeline_profile_hourly", "safeline"),
    gap("waf_requests_profile_hourly", "safeline"),
    ["coverage", "ocsf_network_sensor_daily", "ocsf", "site", "row_count", "wazuh_agents_sites", "site"],
    ["duplicate", "wazuh_events_duplicate_keys", "wazuh-archive", "bucket", "dup_groups", HOUR],
  ]);
  // every pivot a rule names is a profile pivot of the stack root, from and to a source; none is a generic one
  const registry = registryOf(built);
  for (const id of pivotsOf(rules)) {
    const p = registry.pivot(id);
    expect({ id, loaded: p !== null, from: p?.from, to: p?.to }).toEqual({ id, loaded: true, from: "source", to: "source" });
  }
  expect(registry.pivot("cloud_profile_hourly")).toBeNull();
  // the rules cover every stack source that writes rows by time (the agent list is the coverage rule's expected side)
  expect([...new Set(rules.map((r) => r.entity))].sort()).toEqual(STACK_SOURCES.filter((s) => s !== "wazuh-agents"));
  // the files are the stack layout's, and the generic overlay's file is left as it was
  for (const f of ["stages/compare.yaml", "context/source-health-profile.yaml"]) {
    expect(readFileSync(join(built.dir, "root", f), "utf8")).toBe(readFileSync(join(REPO, "synth", "layouts", "stack", f), "utf8"));
  }
  expect(rulesOf(join(REPO, "synth", "root", "stages", "compare.yaml")).map((r) => r.pivot)).toContain("cloud_profile_hourly");
});

test("the stack's source-health profile names the stack's sources, and the profile stage profiles all six", () => {
  const text = readFileSync(join(built.dir, "root", "context", "source-health-profile.yaml"), "utf8");
  for (const s of STACK_SOURCES) expect({ s, named: text.includes(s) }).toEqual({ s, named: true });
  for (const s of ["dhcp", "proxy", "signins", "flows"]) expect({ s, named: new RegExp(`\\b${s}\\b`).test(text) }).toEqual({ s, named: false });
  expect(healthSeedOf(registryOf(built), join(built.dir, "root"))).toEqual({ subgoals: STACK_SOURCES.length });
});

test("the stack root's seed loop is the stack layout's and names only sources the root has, each a stack storyline's seed route reads", () => {
  const registry = registryOf(built);
  const file = join(built.dir, "root", "loops", "synth-seed.yaml");
  expect(readFileSync(file, "utf8")).toBe(readFileSync(join(REPO, "synth", "layouts", "stack", "loops", "synth-seed.yaml"), "utf8"));
  const named = (Bun.YAML.parse(readFileSync(file, "utf8")) as { uses: { sources: string[] } }).uses.sources;
  for (const s of named) expect({ s, loaded: registry.source(s) !== null }).toEqual({ s, loaded: true });
  // what seeding reads: the source of each stack storyline's seed route
  const read = [...new Set(truths.filter((t) => t.storyline !== STORY).flatMap((t) => t.task.seed_route.map((id) => registry.pivot(id)!.source)))].sort();
  expect([...named].sort()).toEqual(read);
  // the generic overlay's seed loop is left as it was
  expect((Bun.YAML.parse(readFileSync(join(REPO, "synth", "root", "loops", "synth-seed.yaml"), "utf8")) as { uses: { sources: string[] } }).uses.sources).toEqual(["assets", "groups", "vulns"]);
});

test("a stack setup whose compare rules name a pivot its root lacks is refused at build, naming the pivot, and leaves no folder", () => {
  // no stack layout folder at all: refused, naming the folder
  const none = join(tmp, "layouts-none");
  mkdirSync(none);
  const noneDir = join(tmp, "refused-none");
  expect(() => buildSetup(noneDir, { params: STACK, model: "scripted", layouts: none }, null)).toThrow(`${join(none, "stack")}: there is no overlay folder for the layout stack`);
  expect(existsSync(noneDir)).toBe(false);
  // a stack layout without its compare stage: the generic overlay's compare rules stay, and they name generic pivots
  const bare = join(tmp, "layouts-bare");
  mkdirSync(join(bare, "stack", "context"), { recursive: true });
  cpSync(join(REPO, "synth", "layouts", "stack", "context"), join(bare, "stack", "context"), { recursive: true });
  const bareDir = join(tmp, "refused-bare");
  let said = "";
  try { buildSetup(bareDir, { params: STACK, model: "scripted", layouts: bare }, null); } catch (err) { expect(err).toBeInstanceOf(SynthRefused); said = (err as Error).message; }
  expect(said).toContain("the compare stage's rule 1 names the pivot cloud_profile_hourly, which the root does not have");
  expect(existsSync(bareDir)).toBe(false);
  // a coverage rule whose expected side names a pivot the root lacks
  const odd = join(tmp, "layouts-odd");
  cpSync(join(REPO, "synth", "layouts"), odd, { recursive: true });
  const file = join(odd, "stack", "stages", "compare.yaml");
  writeFileSync(file, readFileSync(file, "utf8").replace("expected_pivot: wazuh_agents_sites", "expected_pivot: assets_sites"));
  expect(() => buildSetup(join(tmp, "refused-odd"), { params: STACK, model: "scripted", layouts: odd }, null))
    .toThrow("the compare stage's rule 13 names the pivot assets_sites, which the root does not have");
  expect(existsSync(join(tmp, "refused-odd"))).toBe(false);
}, 240_000);

// ---------- tasks and seeds ----------

test("synth tasks makes a case for every stack storyline and the health week, of its case type", () => {
  expect(tasksCode).toBe(0);
  const made = readIndex(config).cases.filter((c) => c.made_by === "tasks");
  expect(made.map((c) => c.storyline).sort()).toEqual(truths.map((t) => t.storyline).sort());
  expect(built.setup.storylines.length).toBe(11);
  const wb = Workbench.open(config.data_dir, { store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store });
  try {
    for (const c of made) {
      const t = truths.find((x) => x.storyline === c.storyline)!;
      expect({ storyline: c.storyline, type: wb.session(c.case).state.memory.type }).toEqual({ storyline: c.storyline, type: t.task.case_type });
    }
  } finally {
    wb.close();
  }
  expect([...new Set(truths.map((t) => t.task.case_type))]).toEqual(expect.arrayContaining(["web-attack", "blocked-connection", "source-gap"]));
});

test("seed-tasks seeds every stack storyline on its seed route, a costly step with the person's budget, and the health week on its free steps", () => {
  expect({ code: seedCode, errors }).toEqual({ code: 0, errors: [] });
  const registry = registryOf(built);
  const seeded = readIndex(config).cases.filter((c) => c.made_by === "seed-tasks");
  expect(seeded.map((c) => c.storyline).sort()).toEqual(truths.map((t) => t.storyline).sort());
  const wb = Workbench.open(config.data_dir, { store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store });
  let costly = 0;
  try {
    for (const t of truths.filter((x) => x.storyline !== STORY)) {
      const route = t.task.seed_route;
      expect({ storyline: t.storyline, loaded: route.map((id) => registry.pivot(id) !== null) }).toEqual({ storyline: t.storyline, loaded: route.map(() => true) });
      const s = wb.session(seeded.find((c) => c.storyline === t.storyline)!.case);
      expect({ storyline: t.storyline, outcome: s.state.run.outcome, known: ofType(s, "answer.known").length }).toEqual({ storyline: t.storyline, outcome: "published", known: 1 });
      // the plan's one step is the route's pivot from the starting value, and it ran as a result
      const steps = s.state.plan.current!.steps;
      expect(steps.map((x) => [x.pivot, x.from.value])).toEqual([[route[0], t.task.starting[0]!.value]]);
      const issued = ofType(s, "query.issued").filter((e) => e.payload.purpose === "result");
      expect(issued.map((e) => e.payload.pivot)).toEqual([route[0]]);
      const accepted = ofType(s, "plan.accepted").at(-1)!.payload;
      const step = steps[0]!;
      if (!step.free) costly++;
      expect({ storyline: t.storyline, budget: Object.keys(accepted.budgets) }).toEqual({ storyline: t.storyline, budget: step.free ? [] : [step.id] });
      expect(s.state.skipped).toEqual([]);
    }
    // the health week: free steps only, so no query of a costly source
    const h = wb.session(seeded.find((c) => c.storyline === STORY)!.case);
    expect(h.state.run.outcome).toBe("published");
    const sources = ofType(h, "query.issued").map((e) => e.payload.source);
    for (const s of sources) expect({ s, weight: registry.source(s)!.cost.weight }).toEqual({ s, weight: 0 });
  } finally {
    wb.close();
  }
  // most stack seed routes read a costly source (the archive or OCSF)
  expect(costly).toBeGreaterThan(0);
});

// ---------- a health week, worked by the person ----------

test("a person works the stack health week to a published report; synth answer scores it against the stack's mess", async () => {
  const wb = Workbench.open(config.data_dir, { store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, onError: (e) => errors.push(e) });
  const composed = compose(config, wb);
  try {
    const run = wb.session(readIndex(config).cases.find((c) => c.storyline === STORY && c.made_by === "tasks")!.case);
    const engine = Engine.open(run, composed.deps);
    try {
      engine.start(human);
      expect(await engine.advance()).toMatchObject({ status: "waiting", waiting: "plan" });
      const plan = run.state.plan.current!;
      expect([...new Set(plan.steps.map((s) => s.source))].sort()).toEqual(STACK_SOURCES);
      const budgets = Object.fromEntries(plan.steps.filter((s) => !s.free).map((s) => [s.id, 1]));
      engine.acceptPlan({ budgets, actor: human });
      expect(await engine.advance()).toMatchObject({ status: "waiting", waiting: "publish" });
      expect(blockers(run.state, run.state.drafts.at(-1)!.hash)).toEqual([]);
      engine.approve({ actor: human, unload_after: false });
      await engine.advance();
      expect(run.state.run).toMatchObject({ status: "finished", outcome: "published" });
      expect(answerFromTruth(run, engine.bound, config, human, null).product).toBe(1);
    } finally {
      engine.close();
    }
    const p = run.state.drafts.find((d) => d.hash === run.state.published.at(-1)!.draft_hash)!.product;
    const items = p.items!;
    expect(items.length).toBeLessThanOrEqual(ITEMS_MAX);
    expect(items.filter((i) => i.verdict === "unknown")).toEqual([]);
    const part = truth.parts!.find((x) => x.id === "items") as Extract<AnswerPart, { scorer: "set" }>;
    const keys = part.truth.map((t) => t.key);
    // every deviate item is one the truth holds: no day of any stack source is a gap but the sensors' declared one
    for (const i of items.filter((x) => x.verdict === "deviate")) expect({ key: itemKey(i.entity, i.cause), held: keys.includes(itemKey(i.entity, i.cause)) }).toEqual({ key: itemKey(i.entity, i.cause), held: true });
    // coverage: the last site's sensor never connected, measured against the agent list
    expect(items.filter((i) => i.basis === "measured" && i.verdict === "deviate").map((i) => [itemKey(i.entity, i.cause), i.observed])).toContainEqual(["ocsf|coverage", "no row for site site-b"]);
    // the sensor outage, declared by both sources over the truth's interval
    for (const key of ["wazuh-archive|gap", "ocsf|gap"]) {
      const want = part.truth.find((t) => t.key === key)!.interval;
      expect(items.filter((i) => i.basis === "declared" && itemKey(i.entity, i.cause) === key).map((i) => i.interval)).toEqual([want!]);
    }
    // scored: the skew's minutes and the sensor gap's hours come from the declared notes (pivot v0.6.1 gives the gap its amount); the set earns a share
    const scores = Object.fromEntries(truth.parts!.map((x) => [x.id, scorePart(x as AnswerPart, p).score]));
    expect(scores["skew-minutes"]).toBe(1000);
    expect(truth.parts!.some((x) => x.id === "gap-hours")).toBe(true);
    expect(scores["gap-hours"]).toBe(1000);
    // the items: ocsf|duplicate is declared by OCSF's own note (pivot v0.6.2) over the truth's interval, so code finds 7 of the week's 11
    // and the analyst states the randomised MAC: 8 of 11, none wrong. The 3 left are not a note's: partial guest DNS (declared by inventories,
    // which no compare rule reads) on the archive and OCSF, and the renamed workstation, left to find. F (beta 1) = 16/19, the best this
    // script can earn; 778 (7 of 11) before OCSF declared the re-sent window.
    expect(items.filter((i) => i.basis === "declared" && itemKey(i.entity, i.cause) === "ocsf|duplicate").map((i) => i.interval)).toEqual([part.truth.find((t) => t.key === "ocsf|duplicate")!.interval!]);
    const found = keys.filter((k) => items.some((i) => i.verdict === "deviate" && itemKey(i.entity, i.cause) === k));
    expect(keys.filter((k) => !found.includes(k))).toEqual(["ocsf|partial", "wazuh-agents|rename", "wazuh-archive|partial"]);
    expect(scores.items).toBe(842);
    expect(ofType(run, "answer.known").map((e) => e.payload.parts)).toEqual([truth.parts as never]);
    expect(verifyCase(run.dir).ok).toBe(true);
    expect(compareLines(verifyCompare(run.dir))).toEqual(["compare: ok, 1 card recomputed"]);
    expect(run.state.skipped).toEqual([]);
  } finally {
    composed.close();
    wb.close();
  }
}, 300_000);

// ---------- slice 18: loop #1 intake-triage in the stack overlay ----------
const TRIAGE = "intake-triage";
const ROUTE_SEATS = {
  close: [], merge: [], hold: ["soc-analyst"], "detection-engineering": ["soc-analyst", "infrastructure-engineer"], investigation: ["soc-analyst"],
  "incident-response": ["incident-commander"], "insider-inquiry": ["insider-threat-analyst"],
};
const triageDir = (b: Built): string => join(b.dir, "truth", "triage");
const queueIds = (b: Built): string[] => (JSON.parse(readFileSync(join(triageDir(b), "queue.json"), "utf8")) as { items: { item: string }[] }).items.map((i) => i.item);
const triageTruthOf = (b: Built, item: string): GroundTruth => readGroundTruth(readFileSync(join(triageDir(b), `${item}.json`)))!;
/** The setup's workbench and composition, for one look; both closed again. */
function composedOf<T>(cfg: Config, look: (c: ReturnType<typeof compose>) => T): T {
  const wb = Workbench.open(cfg.data_dir, { synthetic: cfg.synthetic, store: cfg.cases.store, max_case_bytes: cfg.cases.max_bytes, memory: cfg.memory.store });
  try {
    const composed = compose(cfg, wb);
    try { return look(composed); } finally { composed.close(); }
  } finally { wb.close(); }
}
const loadProblems = (c: ReturnType<typeof compose>): string[] => c.problems.filter((p) => !p.includes(SYNTH_RUN));

test("a stack root holds the loop intake-triage: case type alert-triage, a publish gate signed by a soc-analyst seat, the routes on its assemble stage; it is improvable", () => {
  const registry = registryOf(built);
  expect(registry.problems).toEqual([]);
  composedOf(config, (c) => {
    expect(loadProblems(c)).toEqual([]);
    const loop = c.deps.loops!.current(TRIAGE)!;
    expect(loop).not.toBeNull();
    expect(loop.manifest.case_type).toBe("alert-triage");
    const stages = loop.pipeline.stages;
    expect(stages.map((s) => s.id)).toEqual(["frame", "plan", "research", "assemble-triage", "checks", "publish", "feedback"]);
    const plan = stages.find((s) => s.id === "plan")!;
    expect(plan.gate).toBe("plan");
    expect(plan.signers).toBeUndefined();
    const publish = stages.find((s) => s.id === "publish")!;
    expect(publish.gate).toBe("publish");
    expect(publish.signers).toMatchObject({ seats: ["soc-analyst"], quorum: 1 });
    const assemble = stages.find((s) => s.id === "assemble-triage")!;
    expect(assemble.product).toBe("triage-note");
    expect(assemble.routes).toEqual(ROUTE_SEATS);
    expect(assemble.tools).toEqual(expect.arrayContaining(["propose_disposition", "propose_narrative", "request_research", "ask_person", "list_cards", "read_card"]));
    expect(targetProblem(c.deps.loops!, TRIAGE)).toBeNull();
    // the stack's source-health loop and seed loop are still there
    for (const id of ["source-health", "synth-seed", "investigation"]) expect(c.deps.loops!.current(id)).not.toBeNull();
  });
});

test("the stack root's case types are eighteen: the root's eleven, alert-triage, slice 19's incident, after-action and action-request, slice 20's status-report and warning-watch, and slice 21's control-assessment; the generic overlay's file keeps its eleven", () => {
  const types = loadCaseTypes(registryOf(built));
  expect(types.problems).toEqual([]);
  const ids = types.types.map((t) => t.id);
  expect(ids).toHaveLength(18);
  expect(ids).toContain("alert-triage");
  expect(types.types.find((t) => t.id === "alert-triage")).toMatchObject({ title: "Alert triage", about: "One alert group from the queue: dispose of it and say where it goes" });
  for (const id of ["incident", "after-action", "action-request", "status-report", "warning-watch"]) expect(ids).toContain(id);
  const NEW = ["alert-triage", "incident", "after-action", "action-request", "status-report", "warning-watch", "control-assessment"];
  expect(ids.filter((id) => !NEW.includes(id))).toEqual((Bun.YAML.parse(readFileSync(join(REPO, "synth", "root", "case-types.yaml"), "utf8")) as { types: { id: string }[] }).types.map((t) => t.id).sort());
  expect(readFileSync(join(built.dir, "root", "case-types.yaml"), "utf8")).toBe(readFileSync(join(REPO, "synth", "layouts", "stack", "case-types.yaml"), "utf8"));
  for (const id of NEW) expect(readFileSync(join(REPO, "synth", "root", "case-types.yaml"), "utf8")).not.toContain(id);
});

test("slice 19: a stack root loads clean with the loops incident-response, after-action and action-request and version 4 of intake-triage (triage text change; slice 20 adds its one trigger), each with its handoffs and its gates", () => {
  composedOf(config, (c) => {
    expect(loadProblems(c)).toEqual([]);
    const loops = c.deps.loops!;
    const triage = loops.current(TRIAGE)!;
    expect(triage.manifest.version).toBe(4);
    expect(triage.manifest.triggers).toEqual([{ id: "new-item", event: "alert.item", overlap: "allow", objective: "synth-objective" }]);
    expect(triage.manifest.handoffs!.map((h) => [h.id, h.edge, h.loop, h.when])).toEqual([
      ["tp-escalate-hub", "request", "incident-response", { disposition: "tp-escalate", route: "incident-response" }],
      ["tp-escalate-investigation", "spawn", "investigation", { disposition: "tp-escalate", route: "investigation" }],
    ]);
    expect(triage.manifest.handoffs![0]!.signers).toEqual({ seats: ["incident-commander"], quorum: 1, sod: ["not-requester"] });
    const hub = loops.current("incident-response")!;
    expect(hub.manifest.case_type).toBe("incident");
    expect(hub.pipeline.stages.map((s) => s.id)).toEqual(["frame", "plan", "scope", "collect", "assemble-incident", "checks", "publish", "feedback"]);
    const scope = hub.pipeline.stages.find((s) => s.id === "scope")!;
    expect(scope.subloop).toMatchObject({ loop: "investigation", edge: "async", fan_out: { per: "entities", roles: ["affected", "actor"], cap: 6 } });
    expect(hub.pipeline.stages.find((s) => s.id === "collect")!.subloop!.collect).toBe("scope");
    expect(hub.pipeline.stages.find((s) => s.id === "publish")!.signers).toMatchObject({ seats: ["incident-commander"], quorum: 1 });
    expect(hub.pipeline.stages.find((s) => s.id === "assemble-incident")!.product).toBeUndefined();
    expect(hub.manifest.handoffs!.map((h) => [h.id, h.edge, h.loop])).toEqual([["hub-after-action", "spawn", "after-action"]]);
    const aa = loops.current("after-action")!;
    expect(aa.manifest.case_type).toBe("after-action");
    expect(aa.pipeline.stages.find((s) => s.id === "assemble-after-action")!.product).toBe("after-action");
    expect(aa.pipeline.stages.find((s) => s.id === "publish")!.signers).toMatchObject({ seats: ["incident-commander"], quorum: 1 });
    expect(aa.manifest.handoffs![0]).toMatchObject({ id: "aa-action-request", edge: "request", loop: "action-request", fan_out: { per: "to_change", cap: 8 }, signers: { seats_from: "owner", sod: ["not-requester"] } });
    const ar = loops.current("action-request")!;
    expect(ar.manifest.case_type).toBe("action-request");
    expect(ar.pipeline.stages.find((s) => s.id === "assemble-action-request")!.product).toBe("action-request");
    expect(ar.pipeline.stages.find((s) => s.id === "publish")!.gate).toBe("publish");
    // nothing here reads a ledger or a truth: the loops' inputs are the case's own
    for (const l of [hub, aa, ar]) expect(Object.keys(l.manifest.inputs)).toEqual(expect.arrayContaining(["question", "observables", "window"]));
  });
});

test("slice 19: the stack's org has persona-ir for the incident commander's seat, the root's org does not, and the generic overlay is as it was", () => {
  const org = Bun.YAML.parse(readFileSync(join(built.dir, "root", "orgs", "acme.yaml"), "utf8")) as { personas: { id: string; seat: string }[] };
  expect(org.personas).toContainEqual({ id: "persona-ir", seat: "ir-lead" });
  expect(readFileSync(join(REPO, "synth", "root", "orgs", "acme.yaml"), "utf8")).not.toContain("persona-ir");
  for (const f of ["loops/incident-response.yaml", "loops/after-action.yaml", "loops/action-request.yaml", "stages/assemble-incident.yaml", "stages/assemble-after-action.yaml", "stages/assemble-action-request.yaml"]) {
    expect({ f, there: existsSync(join(REPO, "synth", "root", f)) }).toEqual({ f, there: false });
  }
});

test("a stack setup whose root misses the case type alert-triage is refused at build, naming it, and leaves no folder", () => {
  const layouts = join(tmp, "layouts-no-types");
  cpSync(join(REPO, "synth", "layouts"), layouts, { recursive: true });
  rmSync(join(layouts, "stack", "case-types.yaml"));
  const dir = join(tmp, "refused-no-types");
  expect(() => buildSetup(dir, { params: STACK, model: "scripted", layouts }, null)).toThrow("alert-triage");
  expect(existsSync(dir)).toBe(false);
});

test("a stack setup built before the queue (no triage files, eleven case types, no truth/triage) still loads clean", () => {
  const old = join(tmp, "old-setup");
  cpSync(built.dir, old, { recursive: true });
  for (const f of ["loops/intake-triage.yaml", "stages/assemble-triage.yaml", "context/intake-triage-profile.yaml"]) rmSync(join(old, "root", f));
  // nor its flow variant (CTI flow, task 5), which stands on the same stage and case type
  for (const f of ["loops/intake-triage-flow.yaml", "context/intake-triage-flow-profile.yaml"]) rmSync(join(old, "root", f));
  // nor slice 19's loops, stages and profiles, which a setup built before it has none of
  for (const f of ["loops/incident-response.yaml", "loops/after-action.yaml", "loops/action-request.yaml", "stages/assemble-incident.yaml", "stages/assemble-after-action.yaml", "stages/assemble-action-request.yaml",
    "context/incident-response-profile.yaml", "context/after-action-profile.yaml", "context/action-request-profile.yaml"]) rmSync(join(old, "root", f));
  // nor slice 20's recurring loops, their stages, profiles and aggregate pivots
  for (const f of ["loops/posture-report.yaml", "loops/vm-weekly.yaml", "loops/warning-watch.yaml", "stages/assemble-posture.yaml", "stages/assemble-vm.yaml", "stages/assemble-watch.yaml", "stages/profile-posture.yaml", "stages/profile-vm.yaml",
    "stages/profile-watch.yaml", "context/posture-report-profile.yaml", "context/vm-weekly-profile.yaml", "context/warning-watch-profile.yaml", "pivots-status.yaml"]) rmSync(join(old, "root", f));
  // nor slice 21's control loops, their stages, controls, profile and lookup
  for (const f of ["loops/control-assessment.yaml", "loops/control-test.yaml", "loops/exception-review.yaml", "loops/remediation-verify.yaml", "stages/profile-controls.yaml", "stages/criterion-controls.yaml", "stages/criterion-test.yaml",
    "stages/criterion-closure.yaml", "stages/assemble-controls.yaml", "stages/assemble-exception.yaml", "context/stack-controls.yaml", "context/control-test-controls.yaml", "context/controls-profile.yaml", "pivots-controls.yaml"]) rmSync(join(old, "root", f));
  cpSync(join(REPO, "synth", "root", "case-types.yaml"), join(old, "root", "case-types.yaml"));
  cpSync(join(REPO, "synth", "root", "context", "schemas", "product.yaml"), join(old, "root", "context", "schemas", "product.yaml"));
  rmSync(join(old, "truth", "triage"), { recursive: true, force: true });
  const cfg = loadConfig({ path: join(old, "config.yaml"), env: {}, home: join(tmp, "home") });
  expect(loadCaseTypes(registryOf({ dir: old } as Built)).types).toHaveLength(11);
  composedOf(cfg, (c) => {
    expect(loadProblems(c)).toEqual([]);
    expect(c.deps.loops!.current(TRIAGE)).toBeNull();
    expect(c.deps.loops!.current("source-health")).not.toBeNull();
  });
  rmSync(old, { recursive: true, force: true });
});

test("the seed script holds turns for every queue item from its public task alone: no truth's summary, claim or disposition word is in it", () => {
  const ids = queueIds(built);
  expect(ids.length).toBeGreaterThan(0);
  const file = join(built.dir, "root", "scripts", "synth-seed.yaml");
  const text = readFileSync(file, "utf8");
  const turns = (Bun.YAML.parse(text) as { turns: { actor: string; when: string[]; reply: unknown }[] }).turns;
  for (const item of ids) {
    const task = triageTruthOf(built, item).task;
    const mine = turns.filter((t) => t.when.includes(task.question));
    expect({ item, actors: [...new Set(mine.map((t) => t.actor))].sort() }).toEqual({ item, actors: expect.arrayContaining(["analyst", "orchestrator", "planner", "publisher"]) });
    // the item's starting values are what its turns start from
    expect(JSON.stringify(mine)).toContain(task.starting.find((o) => o.type !== "alert")!.value);
  }
  for (const item of ids) {
    const t = triageTruthOf(built, item);
    for (const secret of [t.summary, ...t.findings.map((f) => f.claim)]) expect({ item, leaked: text.includes(secret) }).toEqual({ item, leaked: false });
  }
  for (const word of ["tp-escalate", "benign-tp", "\"fp\"", "ground-truth", "synth-truth"]) expect({ word, found: text.includes(word) }).toEqual({ word, found: false });
  for (const s of built.setup.storylines) expect({ s: s.id, found: text.includes(s.id) }).toEqual({ s: s.id, found: false });
});

/** A case on intake-triage from the item's public task, its agent stages set to the seed script, run to its plan gate, accepted (free steps), and to its publish gate. */
async function triageToPublishGate(cfg: Config, item: string): Promise<{ id: string; alerts: string[]; entries: Entry[]; draftAlerts: string[] | undefined; kind: string | undefined }> {
  const task = triageTruthOf(built, item).task;
  const wb = Workbench.open(cfg.data_dir, { synthetic: cfg.synthetic, store: cfg.cases.store, max_case_bytes: cfg.cases.max_bytes, memory: cfg.memory.store });
  const composed = compose(cfg, wb);
  try {
    const session = wb.createCase({
      title: task.title, asked: task.question, why: "synthetic task, seed 1", starting: task.starting.map((o) => ({ type: o.type, value: o.value })),
      window: { from: task.window.from, to: task.window.to }, objective: "synth-objective", marking: "TLP:GREEN",
    }, { kind: "human", id: cfg.user }, { loop: TRIAGE, type: "alert-triage" });
    const engine = Engine.open(session, composed.deps);
    const me: Actor = { kind: "human", id: cfg.user };
    try {
      for (const st of composed.deps.loops!.current(TRIAGE)!.pipeline.stages.filter((x) => x.runs === "agent")) engine.setModel(st.id, { provider: "scripted", model: "synth-seed", effort: null }, me);
      engine.start(me);
      await engine.advance();
      expect(session.state.run).toMatchObject({ status: "waiting", waiting: "plan" });
      const plan = session.state.plan.current!;
      // the plan's steps are the free lookups: the host's CMDB entry and its changes (an address entity: the agent list)
      expect(plan.steps.every((s) => s.free)).toBe(true);
      engine.acceptPlan({ actor: me, steps: plan.steps.map((s) => s.id) });
      await engine.advance();
      expect(session.state.run).toMatchObject({ status: "waiting", waiting: "publish" });
      expect(blockers(session.state, latestDraft(session.state)!.hash)).toEqual([]);
      const draft = latestDraft(session.state)!;
      engine.approve({ actor: me, unload_after: false });
      await engine.advance();
      expect(session.state.run).toMatchObject({ status: "finished", outcome: "published" });
      expect(session.state.skipped).toEqual([]);
      return { id: session.id, alerts: task.starting.filter((o) => o.type === "alert").map((o) => o.value), entries: session.entries(), draftAlerts: draft.product.alerts, kind: draft.product.kind };
    } finally {
      engine.close();
    }
  } finally {
    composed.close();
    wb.close();
  }
}

test("on the scripted model a case on intake-triage runs to its plan gate and its publish gate with a triage note of the item's alerts, signed as soc-l2 in acme", async () => {
  const item = queueIds(built).find((id) => triageTruthOf(built, id).task.starting.some((o) => o.type === "host"))!;
  const done = await triageToPublishGate(config, item);
  expect(done.kind).toBe("triage-note");
  expect(done.draftAlerts).toEqual(done.alerts);
  const signed = done.entries.filter((e) => e.type === "gate.signed");
  expect(signed.map((e) => e.type === "gate.signed" && [e.payload.gate, e.payload.seat])).toEqual([["publish", "soc-l2"]]);
  expect(done.entries.some((e) => e.type === "gate.signed" && e.payload.simulated === true)).toBe(false);
  // the scripted analyst judges nothing: needs-info, held
  const draftEntry = done.entries.filter((e) => e.type === "draft.revised").pop()!;
  expect(draftEntry.type === "draft.revised" && [draftEntry.payload.draft.product.disposition, draftEntry.payload.draft.product.route, draftEntry.payload.draft.product.route_seats]).toEqual(["needs-info", "hold", ["soc-analyst"]]);
});

test("with no org bound the person signs the same gate as the small org's one seat", async () => {
  const item = queueIds(built).at(-1)!;
  const done = await triageToPublishGate({ ...config, org: null }, item);
  expect(done.draftAlerts).toEqual(done.alerts);
  expect(done.entries.filter((e) => e.type === "gate.signed").map((e) => e.type === "gate.signed" && [e.payload.gate, e.payload.seat])).toEqual([["publish", "me"]]);
  expect(done.entries.some((e) => e.type === "org.bound")).toBe(false);
});
