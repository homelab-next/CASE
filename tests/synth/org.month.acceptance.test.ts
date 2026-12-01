// Slice 22, Task 5 (step 4): a simulated month of an org company, on the scripted model and a small org build (40 people, 28 days, every storyline placed twice). The clock starts at the build's start and is
// walked a day at a time; every waiting gate is passed by the matching persona (recorded simulated) or the person (the plan gates). The weekly access reviews and the HR leaves make cases; each deviating
// control's request goes to the unit's owner seat, whose persona accepts it. After the month a few queue items are triaged and a capability case is run over the whole period. The known answers are set by `synth
// answer`, and the two sheets are the person's: `synth route-score` (routing and edges) and `synth discriminate` (the candidates against the variants). The test reads the truth as the person's judge; no module of
// src reads it but those commands. Every case verifies (strict), a second clock run to the same instant writes nothing, no case skipped an entry. Synthetic only; folders are temporary.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readGroundTruth } from "pivot/synth/truth";
import type { GroundTruth } from "pivot/synth/truth";
import { casePart } from "../../src/agents/context";
import { combineParts } from "../../src/core/parts";
import type { AnswerPart } from "../../src/core/parts";
import type { Actor, Product } from "../../src/core/types";
import { verifyCase, verifyClock, verifyCriterion, verifyHandoffs, verifyTriggers } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import { setupCheckOf } from "../../src/modules/org";
import type { Config } from "../../src/modules/config";
import { fireHandoffs } from "../../src/pipeline/fire";
import { loadRegistry } from "../../src/modules/registry-record";
import { partsOfTruth, synthAnswer, truthOfCase } from "../../src/synth/answer";
import { buildSetup, SYNTH_RUN } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { synthClock } from "../../src/synth/clock";
import { synthClockFire, synthClockRun } from "../../src/synth/clock-run";
import { synthDiscriminate } from "../../src/synth/discriminate";
import { synthRouteScore } from "../../src/synth/route-score";
import { synthSign } from "../../src/synth/reviews";
import { setupOf, storyLabels } from "../../src/synth/setup";
import type { SynthContext } from "../../src/synth/setup";
import { readIndex, synthTasks } from "../../src/synth/tasks";
import { queueItems, synthTriage } from "../../src/synth/triage";
import { withWorkbench } from "../../src/synth/workbench";
import { SMALL } from "../helpers/org-small";
import { scratchDir } from "../helpers/scratch";

const DAY = 86_400_000;
const START = Date.parse("2026-10-01T00:00:00.000Z");
const KEEP = new Set(["access-review", "access-action", "capability-rnd", "connectivity-diagnose", "intake-triage", "incident-response", "after-action", "action-request", "investigation", "synth-seed", "improve"]);
const OWNER_KIND: Record<string, string> = { "unit-a": "programme-manager", "unit-b": "portfolio-manager", "unit-c": "product-support-manager" };

let tmp: string;
let built: Built;
let config: Config;
const errors: string[] = [];
const logs: string[] = [];
const human = (): Actor => ({ kind: "human", id: config.user });
const ctxOf = (): SynthContext => { const { dir, setup } = setupOf(config); return { config, dir, setup, human: human(), io: { log: (l) => logs.push(l), error: (l) => errors.push(l) } }; };
const said = (): string => logs.splice(0).join("\n");

const content = (x: unknown) => ({ content: JSON.stringify(x) });
const call = (tool: string, args: Record<string, unknown>) => ({ tool, args: { why: "Seeded org month.", ...args } });
type Turn = { actor: string; when: string[]; reply: unknown };

function accessTurns(n: number): Turn[] {
  const when = ["(access review)"];
  const card = "{{card:Controls tested in code}}";
  const sections = ["summary", "gaps_and_limits", "alternatives", "assessment"].map((s) => call("propose_narrative", { section: s, text: `Seeded org month: the ${s}.`, cites: [card] }));
  const finding = call("propose_assessment", { claim: "The access controls were tested in code over the accepted lookups.", likelihood: "roughly even chance", confidence: "low", confidence_basis: "Code measured it.", cites: [card], assumptions: [], reasoning: "Measured." });
  return [
    ...Array.from({ length: n }, () => ({ actor: "researcher-g1", when, reply: content({ outcome: "answered", found: [], note: "The accepted lookups ran; their cards hold what each returned." }) })),
    ...Array.from({ length: n }, () => [
      { actor: "analyst", when, reply: { tool_calls: [call("list_cards", {})] } },
      { actor: "analyst", when, reply: { tool_calls: [finding, ...sections] } },
      { actor: "analyst", when, reply: content({ done: true, change_kind: "first judgment", change_detail: "first", assumptions: ["The accepted lookups ran."], note: "n" }) },
      { actor: "publisher", when, reply: content({ title: "[synthetic] access review", note: "Seeded org month." }) },
    ]).flat(),
  ];
}
function capabilityTurns(): Turn[] {
  const when = ["(capability research)"];
  const card = "{{card:Controls tested in code}}";
  return [
    { actor: "researcher-g1", when, reply: content({ outcome: "answered", found: [], note: "The accepted lookups ran." }) },
    { actor: "analyst", when, reply: { tool_calls: [call("list_cards", {})] } },
    { actor: "analyst", when, reply: { tool_calls: [
      call("propose_assessment", { claim: "The candidates were tested in code over the accepted lookups.", likelihood: "roughly even chance", confidence: "low", confidence_basis: "Code measured it.", cites: [card], assumptions: [], reasoning: "Measured." }),
      ...["summary", "gaps_and_limits", "alternatives", "assessment"].map((s) => call("propose_narrative", { section: s, text: `Seeded capability run: the ${s}.`, cites: [card] })),
    ] } },
    { actor: "analyst", when, reply: content({ done: true, change_kind: "first judgment", change_detail: "first", assumptions: ["The accepted lookups ran."], note: "n" }) },
    { actor: "publisher", when, reply: content({ title: "[synthetic] capability run", note: "Seeded." }) },
  ];
}
const truthOfItem = (item: string): GroundTruth => readGroundTruth(readFileSync(join(built.dir, "truth", "triage", `${item}.json`)))!;
function triageTurns(items: string[]): Turn[] {
  const registry = loadRegistry([{ path: join(built.dir, "root"), trusted: true, credentials: [] }]);
  const out: Turn[] = [];
  const lake = new Database(join(built.dir, "lake.sqlite"), { readonly: true });
  for (const item of items) {
    const t = truthOfItem(item);
    const task = t.task;
    const when = [task.question];
    const entity = task.starting.find((o) => o.type !== "alert")!;
    const routes = entity.type === "host" ? [["host_to_ci", "account"], ["host_to_changes", "change"], ["host_to_unit", "account"]] : [["address_to_agent", "agent"]];
    // the analyst's own finding, from the lookup it ran (host_to_unit over the org's unit register, public in the lake): the unit that owns the host, never anything of the truth
    const unit = entity.type === "host" ? (lake.query("select unit from org_unit_assets where host = ? order by app limit 1").get(entity.value) as { unit: string } | null)?.unit : undefined;
    const card = `{{card:${registry.pivot(routes[0]![0]!)!.title}: ${entity.value}}}`;
    const route = (t.parts!.find((p) => p.scorer === "label" && p.field === "route") as unknown as { truth: string }).truth;
    const disposition = (t.parts!.find((p) => p.scorer === "cost") as unknown as { truth: string }).truth;
    const narrative = (section: string, text: string) => ({ tool: "propose_narrative", args: { why: `Write the ${section}.`, section, text, cites: [card] } });
    const findings = t.findings.map((f) => ({ tool: "propose_assessment", args: { why: "State what the alerts show.", claim: f.claim, likelihood: f.likelihood, confidence: f.confidence, confidence_basis: "The lookups and the alerts agree.", cites: [card], assumptions: [], reasoning: "Read from the lookups." } }));
    const part = t.parts!.find((p) => p.scorer === "set" && p.field === "entities") as { truth: { key: string }[] } | undefined;
    const ents = (part?.truth ?? []).slice(0, 32).map((k, i) => ({ role: i === 0 ? "affected" : "context", type: k.key.slice(0, k.key.indexOf(":")), value: k.key.slice(k.key.indexOf(":") + 1), cites: [card] }));
    const dispose = { tool: "propose_disposition", args: { why: "Dispose of the group.", disposition, route, ...(unit !== undefined ? { unit } : {}), ...(disposition === "tp-escalate" ? { entities: ents.length > 0 ? ents : [{ role: "affected", type: entity.type, value: entity.value, cites: [card] }] } : { cause: { text: "Routine activity the lookups explain.", cites: [card] } }) } };
    out.push(
      { actor: "orchestrator", when, reply: content({ goals: [{ title: task.title, question: task.question, want: task.want }], window: { from: task.window.from, to: task.window.to }, limits: { allow_unconfirmed: true, max_weight: null }, notes: "Test run." }) },
      { actor: "planner", when, reply: content({ goal: task.title, subgoals: routes.map(([pivot, want]) => ({ title: registry.pivot(pivot!)!.title, question: `What does ${pivot} say of ${entity.value}?`, have: [{ type: entity.type, value: entity.value }], want, route: [pivot] })) }) },
      ...routes.map((_, i) => ({ actor: `researcher-g${i + 1}`, when, reply: content({ outcome: "answered", found: [], note: "The lookup ran." }) })),
      { actor: "analyst", when, reply: { tool_calls: [{ tool: "list_cards", args: { why: "See the cards." } }] } },
      { actor: "analyst", when, reply: { tool_calls: [...findings, narrative("summary", "The group is disposed."), narrative("gaps_and_limits", "Only the free lookups were run."), narrative("alternatives", "Another reading was weighed."), narrative("assessment", "The note follows the lookups."), dispose] } },
      { actor: "analyst", when, reply: content({ done: true, change_kind: "first judgment", change_detail: "on this question", assumptions: ["The lookups are complete."], note: "First note." }) },
      { actor: "publisher", when, reply: content({ title: `[synthetic] ${task.title}`, note: "Synthetic run." }) },
    );
  }
  lake.close();
  return out;
}

interface Look { id: string; loop: string; status: string; waiting: string | null }
async function look(): Promise<Look[]> {
  const out: Look[] = [];
  await withWorkbench(ctxOf(), "look", async (wb) => {
    for (const c of wb.listCases()) { const s = wb.session(c.id).state; out.push({ id: c.id, loop: s.loop.id ?? "", status: s.run.status, waiting: s.run.waiting }); }
    return 0;
  });
  return out;
}
async function actOnce(): Promise<boolean> {
  for (const l of await look()) {
    if (l.status !== "waiting" || (l.loop !== "access-review" && l.loop !== "capability-rnd")) continue;
    if (l.waiting === "plan") {
      await withWorkbench(ctxOf(), "accept", async (wb, host) => {
        // a person accepts the lookups the loop's controls need (the capability loop's plan also lists the source's costly profiles, which a person leaves out)
        const steps = wb.session(l.id).state.plan.current!.steps.filter((x) => l.loop === "access-review" || x.pivot.startsWith("candidate_"));
        const e = host.engine(l.id);
        e.acceptPlan({ actor: human(), steps: steps.map((x) => x.id), budgets: {} });
        await e.advance();
        return 0;
      });
      return true;
    }
    if (l.waiting === "publish") {
      expect(await synthSign(ctxOf(), { case: l.id, persona: l.loop === "access-review" ? "persona-assessor" : "persona-cti", conditions: [], expiry: null, note: "Reviewed." })).toBe(0);
      return true;
    }
  }
  return false;
}
async function passGates(): Promise<void> { for (let i = 0; i < 40 && (await actOnce()); i++); }

let items: string[] = [];
let sheets: { routing: string; route: Record<string, any>; capability: string; discrimination: Record<string, any> };
let beforeSecond: string;
let afterSecond: string;
const ledgerSizes = (): string => {
  const wb = Workbench.open(config.data_dir, { synthetic: true, store: config.cases.store, memory: config.memory.store, onError: () => {} });
  try { return JSON.stringify(wb.listCases().map((c) => [c.id, wb.session(c.id).state.seq])); } finally { wb.close(); }
};

beforeAll(async () => {
  tmp = scratchDir("org-month-");
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: SMALL, model: "scripted" }, null);
  config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
  for (const f of readdirSync(join(built.dir, "root", "loops"))) if (!KEEP.has(f.replace(/\.yaml$/, ""))) rmSync(join(built.dir, "root", "loops", f), { force: true });
  items = queueItems(built.dir).slice(0, 6);
  const turns = [...accessTurns(8), ...capabilityTurns(), ...triageTurns(items)];
  writeFileSync(join(built.dir, "root", "scripts", `${SYNTH_RUN}.yaml`), JSON.stringify({ kind: "script", id: SYNTH_RUN, title: "The org month's scripted runs", context: 64000, turns }));
  synthClock(ctxOf(), { sub: "start", at: "2026-10-01" });
  for (let d = 1; d <= 27; d++) {
    await synthClockRun(ctxOf(), { until: new Date(START + d * DAY).toISOString().replace(".000Z", "Z") });
    await passGates();
  }
  // the owners' personas accept each request the last weekly report made, each persona its own unit's
  const asked: { case: string; seat: string | undefined }[] = [];
  await withWorkbench(ctxOf(), "requests", async (wb) => {
    const weekly = wb.listCases().map((c) => wb.session(c.id)).filter((s) => s.state.loop.id === "access-review" && s.state.trigger?.fired?.kind === "schedule");
    const last = weekly.sort((a, b) => (a.state.trigger!.fired!.occurrence < b.state.trigger!.fired!.occurrence ? -1 : 1)).at(-1)!;
    for (const m of Object.values(last.state.handoffs?.made ?? {})) asked.push({ case: m.receiver!.case, seat: m.rule?.seats[0] });
    return 0;
  });
  for (const m of asked) {
    const unit = Object.keys(OWNER_KIND).find((u) => OWNER_KIND[u] === m.seat);
    expect(await synthSign(ctxOf(), { case: m.case, persona: unit === undefined ? "persona-assessor" : `persona-owner-${unit}`, conditions: [], expiry: null, note: "Will do." })).toBe(0);
  }
  // the queue's first six items, triaged by the person's command and run by the person (the plan and the publish gates)
  const tcode = await synthTriage(ctxOf(), { count: 6, marking: "TLP:GREEN" });
  expect([tcode, errors.slice(-3), logs.slice(-3)]).toEqual([0, [], logs.slice(-3)]);
  await withWorkbench(ctxOf(), "triage", async (wb, host, deps) => {
    for (const c of wb.listCases()) {
      const s = wb.session(c.id).state;
      if (s.loop.id !== "intake-triage" || s.run.status !== "none") continue;
      const e = host.engine(c.id);
      e.start(human());
      await e.advance();
      e.acceptPlan({ actor: human() });
      await e.advance();
      e.approve({ actor: human(), unload_after: false });
      await e.advance();
      // the signed publish fires the loop's handoffs (the server's hub does it live); the receivers it makes are not run here
      fireHandoffs(wb, deps, c.id);
    }
    return 0;
  });
  // the capability research, over the whole period, by hand
  await synthClockRun(ctxOf(), { until: "2026-10-29T00:00:00Z" });
  await passGates();
  expect(await synthClockFire(ctxOf(), { loop: "capability-rnd", trigger: "asked" })).toBe(0);
  await passGates();
  // the sheets
  logs.length = 0;
  expect(await synthRouteScore(ctxOf())).toBe(0);
  const routing = said();
  const cap = (await look()).find((l) => l.loop === "capability-rnd")!;
  expect(await synthDiscriminate(ctxOf(), { capability: cap.id })).toBe(0);
  const capability = said();
  sheets = { routing, route: JSON.parse(readFileSync(join(built.dir, "score-routing.json"), "utf8")), capability, discrimination: JSON.parse(readFileSync(join(built.dir, "score-discrimination.json"), "utf8")) };
  // a second clock run to the same instant writes nothing
  beforeSecond = ledgerSizes();
  await synthClockRun(ctxOf(), { until: "2026-10-29T00:00:00Z" });
  afterSecond = ledgerSizes();
}, 1_500_000);
afterAll(() => {
  // the headline figures, printed when asked for: ORG_MONTH_REPORT=1
  if (process.env.ORG_MONTH_REPORT === "1") {
    const all = cases();
    const edges = all.reduce((n, c) => n + Object.keys(c.state.handoffs?.made ?? {}).length, 0);
    console.log(JSON.stringify({ cases: all.length, handoff_edges: edges, queue_items: sheets.route.items, routed: sheets.route.items - sheets.route.missed - sheets.route.unrouted, routing: sheets.route.routing, route_right: sheets.route.route_right, unit_right: sheets.route.unit_right, edges_total: sheets.route.edges.total, unmakeable: sheets.route.unmakeable, discrimination: { variants: sheets.discrimination.variants, out_of_scope: sheets.discrimination.out_of_scope, matrix: sheets.discrimination.matrix, precision: sheets.discrimination.precision, recall: sheets.discrimination.recall, f1: sheets.discrimination.f1 } }));
  }
  rmSync(tmp, { recursive: true, force: true });
});

function cases() {
  const wb = Workbench.open(config.data_dir, { synthetic: true, store: config.cases.store, memory: config.memory.store, onError: () => {} });
  try { return wb.listCases().map((c) => ({ id: c.id, state: wb.session(c.id).state, dir: join(config.data_dir, "cases", c.id) })); } finally { wb.close(); }
}
type CaseRow = ReturnType<typeof cases>[number];
const productOf = (c: CaseRow): Product => c.state.drafts.findLast((d) => d.hash === c.state.published.at(-1)!.draft_hash)!.product;
const weekly = (): CaseRow[] => cases().filter((c) => c.state.loop.id === "access-review" && c.state.trigger?.fired?.kind === "schedule").sort((a, b) => (a.state.trigger!.fired!.occurrence < b.state.trigger!.fired!.occurrence ? -1 : 1));
async function answer(c: CaseRow): Promise<{ code: number; parts: AnswerPart[]; product: Product }> {
  const code = await synthAnswer(ctxOf(), { case: c.id, product: null });
  const fresh = cases().find((x) => x.id === c.id)!;
  const n = String(fresh.state.published.at(-1)!.n);
  return { code, parts: fresh.state.answers[n]!.parts as AnswerPart[], product: productOf(fresh) };
}

test("the month ran clean: nothing said an error, no entry was skipped, every case verifies strictly, the clock ran again to the same instant and wrote nothing", () => {
  expect(errors.filter((e) => !e.includes("persona"))).toEqual([]);
  const sim = setupCheckOf(built.config)!;
  const all = cases();
  expect(all.length).toBeGreaterThan(14);
  for (const c of all) {
    expect({ id: c.id, skipped: c.state.skipped }).toEqual({ id: c.id, skipped: [] });
    expect(verifyCase(c.dir).ok).toBe(true);
    for (const [name, r] of [["clock", verifyClock(c.dir, sim)], ["criterion", verifyCriterion(c.dir)], ["trigger", verifyTriggers(c.dir, join(config.data_dir, "cases"), sim)], ["handoffs", verifyHandoffs(c.dir, join(config.data_dir, "cases"), sim)]] as const) {
      expect({ id: c.id, name, ok: r.ok, r: r.ok ? null : r }).toEqual({ id: c.id, name, ok: true, r: null });
    }
  }
  expect(afterSecond).toBe(beforeSecond);
});

test("the weekly access reviews' known answers: each is set from the planted populations, and the last week's report scores whole (the leavers, the excess, the orphans, the dormant, the unticketed exemptions, the unused administrator grants)", async () => {
  const w = weekly();
  expect(w).toHaveLength(4);
  const scores: number[] = [];
  for (const c of w) {
    const a = await answer(c);
    expect(a.code).toBe(0);
    expect(a.parts.map((p) => p.id)).toContain("deviations");
    const set = a.parts.find((p) => p.id === "deviations") as Extract<AnswerPart, { scorer: "set" }>;
    expect(set.beta2).toBe(2);
    scores.push(combineParts(a.parts, 0, null, productOf(c)).score ?? -1);
  }
  if (process.env.ORG_MONTH_REPORT === "1") console.log(`weekly access answers scored ${scores.join(", ")} of 1000`);
  expect(scores.at(-1)).toBe(1000);
  for (const s of scores) expect(s).toBeGreaterThanOrEqual(0);
});

test("an HR leave opens a case at its effective time; each deviating control of the last week went to its unit's owner seat, whose persona accepted it (simulated)", () => {
  const leaves = cases().filter((c) => c.state.loop.id === "access-review" && c.state.trigger?.fired?.kind === "event");
  expect(leaves.length).toBeGreaterThan(0);
  const last = weekly().at(-1)!;
  const made = Object.values(last.state.handoffs?.made ?? {});
  expect(made.length).toBeGreaterThan(0);
  const units = new Set(made.map((m) => Object.keys(OWNER_KIND).find((u) => OWNER_KIND[u] === m.rule?.seats[0])).filter((u) => u !== undefined));
  expect(units.size).toBeGreaterThanOrEqual(2);
  for (const m of made) expect(cases().find((c) => c.id === m.receiver!.case)!.state.handoffs!.received!.status).toBe("accepted");
});

test("a borrowed-credentials case's answer: a product that names the holder as the actor hits the forbid and scores nothing; one that names the borrowed use alone does not", async () => {
  const code = await synthTasks(ctxOf(), { only: [storyLabels(built.setup).get("borrowed-credentials")!], marking: "TLP:GREEN" });
  expect([code, errors.slice(-2)]).toEqual([0, []]);
  const id = readIndex(config).cases.find((c) => c.storyline === "borrowed-credentials" && c.made_by === "tasks")!.case;
  const truth = await withWorkbenchTruth(id);
  const parts = partsOfTruth(truth);
  expect(truth.parts!.some((p) => p.scorer === "forbid")).toBe(false);
  const forbid = parts.find((p) => p.scorer === "forbid") as Extract<AnswerPart, { scorer: "forbid" }>;
  expect(forbid.field).toBe("entities");
  expect(forbid.role).toBe("actor");
  const holder = forbid.values[0]!.slice("account:".length);
  const product = (entities: { role: string; type: string; value: string }[]): Product => ({ kind: "assessment", verdict: "hostile", entities, window: { from: truth.task.window.from, to: truth.task.window.to }, findings: [], items: [] }) as unknown as Product;
  const hit = combineParts(parts, truth.claims_weight ?? 0, null, product([{ role: "actor", type: "account", value: holder }]));
  expect(hit.failed.length).toBe(1);
  expect(hit.score).toBe(0);
  const clean = combineParts(parts, truth.claims_weight ?? 0, null, product([{ role: "context", type: "account", value: holder }, { role: "actor", type: "address", value: "203.0.113.9" }]));
  expect(clean.failed).toEqual([]);
});

test("a connectivity case's answer is a label on the category (the fault's layer) beside the entities: the right category scores it, a wrong one does not", async () => {
  const stories = built.setup.storylines.filter((s) => /^cannot-reach-/.test(s.id) && !/\.v\d$/.test(s.id)).map((s) => s.id);
  expect(stories.length).toBeGreaterThan(0);
  const code = await synthTasks(ctxOf(), { only: [storyLabels(built.setup).get(stories[0]!)!], marking: "TLP:GREEN" });
  expect([code, errors.slice(-2)]).toEqual([0, []]);
  const id = readIndex(config).cases.find((c) => c.storyline === stories[0] && c.made_by === "tasks")!.case;
  const truth = await withWorkbenchTruth(id);
  const label = truth.parts!.find((p) => p.scorer === "label" && p.field === "category") as Extract<AnswerPart, { scorer: "label" }>;
  expect(label).toBeDefined();
  const mk = (category: string): Product => ({ kind: "assessment", verdict: "benign", category, entities: [], window: { from: truth.task.window.from, to: truth.task.window.to }, findings: [], items: [] }) as unknown as Product;
  const right = combineParts([label], 0, null, mk(String(label.truth)));
  const wrong = combineParts([label], 0, null, mk(String(label.truth) === "firewall" ? "service" : "firewall"));
  expect(right.score).toBe(1000);
  expect(wrong.score!).toBeLessThan(right.score!);
});

async function withWorkbenchTruth(id: string): Promise<ReturnType<typeof truthOfCase>> {
  let t: ReturnType<typeof truthOfCase> | null = null;
  await withWorkbench(ctxOf(), "truth", async (wb) => { t = truthOfCase(wb.session(id), config); return 0; });
  return t!;
}

test("route-score printed its sheet and wrote it: the six triaged items (every other item's case waits unrouted) against the build's routing truth, edges per kind and in total, and what no loop of the setup can make", () => {
  expect(sheets.routing).toContain("route-score: ");
  expect(sheets.routing).toContain("routing accuracy");
  expect(sheets.routing).toContain("edges: ");
  const r = sheets.route;
  expect(r.format).toBe(1);
  expect(r.items).toBeGreaterThanOrEqual(items.length);
  expect(r.items - r.missed - r.unrouted).toBe(items.length);
  expect(r.routing.of).toBe(r.items);
  expect(r.per_item.filter((p: { actual: { route: string | null } }) => p.actual.route !== null)).toHaveLength(items.length);
  expect(Array.isArray(r.unmakeable)).toBe(true);
  logs.push(`route-score: ${r.items - r.missed - r.unrouted} of ${r.items} items were routed; routing ${r.routing.right}/${r.routing.of}; route right ${r.route_right}; unit right ${r.unit_right}; edges tp ${r.edges.total.tp} fp ${r.edges.total.fp} fn ${r.edges.total.fn}; unmakeable ${r.unmakeable.join(" ")}`);
});

test("triage routes (0.25.0): each escalated item whose host has a unit asked that unit's owner seat (a request that waits, never accepted for it), and route-score counts the unit, the edge and the routing right", () => {
  const r = sheets.route;
  type Row = { actual: { route: string | null; unit: string | null; edges: string[] }; expected: { unit: string | null; edges: string[] }; route_right: boolean; unit_right: boolean };
  const routed = (r.per_item as Row[]).filter((p) => p.actual.route !== null);
  const owed = routed.filter((p) => p.expected.edges.includes("request/unit-owner"));
  expect(owed.length).toBeGreaterThan(0);
  for (const p of owed) {
    expect(p.actual.edges).toContain("request/unit-owner");
    expect(p.actual.unit).toBe(p.expected.unit);
    expect(p.unit_right).toBe(true);
  }
  // a note names the unit that owns its host whatever its disposition, and the sheet reads it from the published note
  for (const p of routed.filter((x) => x.expected.unit !== null)) expect(p.actual.unit).toBe(p.expected.unit);
  expect(routed.some((p) => !p.expected.edges.includes("request/unit-owner") && p.expected.unit !== null)).toBe(true);
  expect(r.routing.right).toBeGreaterThan(0);
  expect(r.edges.total.tp).toBeGreaterThan(0);
  const asks = cases().flatMap((c) => c.state.loop.id === "intake-triage" ? Object.values(c.state.handoffs?.made ?? {}).filter((m) => m.loop === "access-action") : []);
  expect(asks.length).toBe(owed.length);
  for (const m of asks) expect(cases().find((c) => c.id === m.receiver!.case)!.state.handoffs!.received!.status).toBe("requested");
});

test("discriminate printed its sheet and wrote it: a matrix over at least 8 variants a candidate can name, cost from the ledger, and the capability case's known answer scores the same report", async () => {
  expect(sheets.capability).toContain("matrix: ");
  const d = sheets.discrimination;
  expect(d.format).toBe(1);
  expect(d.variants).toBeGreaterThanOrEqual(8);
  expect(d.matrix.tp + d.matrix.fp + d.matrix.tn + d.matrix.fn).toBe(d.variants);
  expect(d.batches.every((b: number) => b <= 16)).toBe(true);
  expect(d.cost.lines).toBeGreaterThan(0);
  const c = cases().find((x) => x.state.loop.id === "capability-rnd")!;
  const a = await answer(c);
  expect(a.code).toBe(0);
  expect(a.parts.map((p) => p.id)).toContain("discrimination");
  logs.push(`discriminate: ${d.variants} variants; tp ${d.matrix.tp} fp ${d.matrix.fp} tn ${d.matrix.tn} fn ${d.matrix.fn}; precision ${d.precision} recall ${d.recall} f1 ${d.f1}`);
});

// ---------- the month's cases and the org tells (constraint C7): nothing an analyst sees names a storyline, a variant, a twin or a verdict ----------
const PATH_SYNTH = join(import.meta.dir, "..", "..", "node_modules", "pivot", "synth");
function monthTells(): { what: string; test: (text: string) => boolean }[] {
  const base = ["storylines", "storylines-stack", "storylines-stack-org"].flatMap((d) => readdirSync(join(PATH_SYNTH, d)).filter((f) => f.endsWith(".yaml")).map((f) => f.replace(/\.yaml$/, "")));
  const ids = new Set([...built.setup.storylines.map((s) => s.id), ...base]);
  return [
    ...[...ids].map((id) => ({ what: id, test: (t: string) => t.includes(id) })),
    ...built.setup.storylines.map((s) => ({ what: s.title, test: (t: string) => t.includes(s.title) })),
    { what: "a verdict or a plant word", test: (t: string) => /\b(?:planted|look-alike|storyline)\b/i.test(t) },
    { what: "a variant key", test: (t: string) => /\bv-\d{3}\b/.test(t) },
  ];
}
const monthTold = (text: string): string[] => monthTells().filter((x) => x.test(text)).map((x) => x.what);

test("no case of the month, no entry of it and no request a model was sent names a storyline, a variant, a twin, a title or a variant key", () => {
  const wb = Workbench.open(config.data_dir, { synthetic: true, store: config.cases.store, memory: config.memory.store, onError: () => {} });
  try {
    const blobsOf = (x: unknown, out: Set<string> = new Set()): Set<string> => {
      if (Array.isArray(x)) for (const v of x) blobsOf(v, out);
      else if (x !== null && typeof x === "object") { const o = x as Record<string, unknown>; if (typeof o.blob === "string" && /^[0-9a-f]{64}$/.test(o.blob)) out.add(o.blob); for (const v of Object.values(o)) blobsOf(v, out); }
      return out;
    };
    let seen = 0;
    for (const c of wb.listCases()) {
      const s = wb.session(c.id);
      const m = s.state.meta!;
      const record = JSON.stringify({ title: m.title, asked: m.asked, why: m.why, starting: m.starting, window: m.window, objective: m.objective, type: s.state.memory.type, loop: s.state.loop.id });
      expect({ case: s.id, told: monthTold(record) }).toEqual({ case: s.id, told: [] });
      expect({ case: s.id, told: monthTold(casePart(s.state).text) }).toEqual({ case: s.id, told: [] });
      for (const e of s.entries()) {
        const texts = [JSON.stringify(e.payload), ...(e.type === "model.request" ? [...blobsOf(e.payload)].map((b) => new TextDecoder().decode(s.blobs.get(b))) : [])];
        // the objective's own sentence (slice 15) says "storyline"; every id, title, twin and variant key is still held out
        const named = texts.flatMap((t) => monthTold(t)).filter((w) => w !== "a verdict or a plant word");
        expect({ case: s.id, seq: e.seq, type: e.type, named }).toEqual({ case: s.id, seq: e.seq, type: e.type, named: [] });
        seen++;
      }
    }
    expect(seen).toBeGreaterThan(1000);
  } finally {
    wb.close();
  }
});
