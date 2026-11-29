// Slice 16's acceptance: a source-health week of a tiny synthetic setup, worked by the person on the scripted model from the plan gate to a
// published conformance report and scored against what the mess did; seed-tasks, then an improve run over the source-health tasks whose
// Judge writes part rows that verify; the Judge stays blind until it runs and code passes no gate but a probe child's free-steps plan gate;
// and at DEFAULT_PARAMS every week's report fits ITEMS_MAX, worked out without writing a lake. A tiny --scripted setup is built once under a
// fresh temporary folder with TINY_PARAMS; its script is written here, from the setup's public tasks; every folder is removed.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonical as pivotCanonical } from "pivot/base/canonical";
import { makeCompany } from "pivot/synth/company";
import { sourceHealthTruths } from "pivot/synth/health";
import { makeMess } from "pivot/synth/mess";
import { noiseRows } from "pivot/synth/noise";
import { DEFAULT_PARAMS, TINY_PARAMS } from "pivot/synth/params";
import type { SynthParams } from "pivot/synth/params";
import { SYNTH_STORYLINES } from "pivot/synth/paths";
import { loadStorylines, placeStorylines } from "pivot/synth/storyline";
import { TABLES } from "pivot/synth/tables";
import type { Row, TableSpec } from "pivot/synth/tables";
import { readGroundTruth } from "pivot/synth/truth";
import type { GroundTruth } from "pivot/synth/truth";
import { forgeCompare } from "../helpers/compare-forge";
import { compose } from "../../src/cli/compose";
import { hostsFor } from "../../src/cli/improve";
import type { Json } from "../../src/core/canonical";
import { compareRows } from "../../src/core/compare";
import type { CompareInputs, CompareRule } from "../../src/core/compare";
import { ITEMS_MAX } from "../../src/core/envelope";
import type { CrItem } from "../../src/core/envelope";
import { iou, itemKey, scorePart } from "../../src/core/parts";
import type { AnswerPart } from "../../src/core/parts";
import type { CaseSession } from "../../src/core/session";
import { blockers, fold } from "../../src/core/state";
import type { ScoreSheet } from "../../src/core/state";
import type { Actor, Entry } from "../../src/core/types";
import { compareLines, scoreLines, verifyCase, verifyCompare, verifyGates, verifyScores } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { loadRegistry } from "../../src/modules/registry-record";
import { Engine } from "../../src/pipeline/engine";
import { PROBE_ACTOR } from "../../src/pipeline/plans";
import { COMPARE_CARD_TITLE } from "../../src/pipeline/stages/compare";
import { improveView } from "../../src/server/improve";
import { answerFromTruth } from "../../src/synth/answer";
import { buildSetup, healthSeedOf, SYNTH_RUN } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { synthSeed } from "../../src/synth/seed";
import { setupOf } from "../../src/synth/setup";
import type { SynthContext } from "../../src/synth/setup";
import { readIndex, synthTasks } from "../../src/synth/tasks";

const REPO = join(import.meta.dir, "..", "..");
const STORY = "source-health-1";
/** The item the scripted analyst states: a randomised MAC on the leases, which no rule measures and no note declares. */
const STATED = { entity: "dhcp", cause: "random-mac" } as const;
const ASSEMBLE_SOP = join("context", "procedures", "assemble.md");
const K1_LINE = "State each item of a conformance report that code could not measure, citing the profile card that shows it.";

let tmp: string;
let built: Built;
let config: Config;
let human: Actor;
let wb: Workbench;
let composed: ReturnType<typeof compose>;
let host: ReturnType<typeof hostsFor>;
let deps: ReturnType<typeof compose>["deps"];
let truth: GroundTruth;
const errors: unknown[] = [];

type Reply = { content: string } | { tool_calls: { tool: string; args: Record<string, unknown> }[] };
const content = (x: unknown): Reply => ({ content: JSON.stringify(x) });
const call = (tool: string, args: Record<string, unknown>): Reply => ({ tool_calls: [{ tool, args }] });

/**
 * The scripted model synth-run for this file, written from the setup's root alone (never a truth): a researcher a profiled source; an analyst
 * who states one item, one finding that judges nothing and the narrative, citing the compare card by its title; a publisher; and the improve
 * loop's proposer (one change: a line added to the assemble procedure), composer and reflector.
 */
function healthRunScript(b: Built): string {
  const root = join(b.dir, "root");
  const seed = healthSeedOf(loadRegistry([{ path: root, trusted: true, credentials: [] }]), root);
  if (seed === null) throw new Error("the setup has no loop source-health");
  const compare = `{{card:${COMPARE_CARD_TITLE}}}`;
  const leases = "{{card:DHCP lease rows per hour: dhcp}}";
  const said = "The profile steps that were accepted ran, and code compared them and the declared notes";
  const narrative = (section: string, text: string, cites: string[]) => ({ tool: "propose_narrative", args: { why: `Write the ${section}.`, section, text, cites } });
  const sop = readFileSync(join(root, ASSEMBLE_SOP), "utf8");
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
              why: "A lease host with a new locally administered MAC each day is not a rule code measures.", entity: STATED.entity, cause: STATED.cause,
              check: "the lease rows read by hand", expected: "one MAC per host", observed: "a host leases with a new locally administered MAC each day", verdict: "deviate", cites: [leases],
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
          narrative("assessment", `${said}; the stated item rests on the lease card.`, [leases]),
        ],
      },
    },
    { actor: "analyst", reply: content({ done: true, change_kind: "first judgment", change_detail: "on this question", assumptions: ["The profile steps cover the window."], note: "First report." }) },
    { actor: "publisher", reply: content({ title: "[synthetic] Source health", note: "Synthetic run." }) },
    { actor: "proposer", reply: call("propose_change", { why: "The report should say what code could not measure.", title: "State what code could not measure", files: [{ path: ASSEMBLE_SOP.split("\\").join("/"), text: `${sop.endsWith("\n") ? sop : `${sop}\n`}${K1_LINE}\n` }] }) },
    { actor: "proposer", reply: content({ proposed: 1, note: "One change: the assemble procedure asks for the items code could not measure." }) },
    { actor: "composer", reply: content({ choice: "K1", why: "K1 states the items code could not measure, citing the card that shows each." }) },
    { actor: "reflector", reply: content({ lessons: [{ title: "State what code could not measure", text: "A conformance report lists what code measured; say what it could not, citing the card.", triggers: [{ source: "dhcp" }] }] }) },
  ];
  return ["kind: script", `id: ${SYNTH_RUN}`, "title: Scripted source-health runs of a synthetic setup", "context: 65536",
    "# Synthetic. Written by a test from the setup's root; never shipped in a root.", "turns:", ...turns.map((t) => `  - ${JSON.stringify(t)}`), ""].join("\n");
}

function ctxOf(): SynthContext {
  const { dir, setup } = setupOf(config);
  return { config, dir, setup, human, io: { log: () => {}, error: (l) => errors.push(l) } };
}

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "health-accept-"));
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: TINY_PARAMS, model: "scripted" }, null);
  writeFileSync(join(built.dir, "root", "scripts", `${SYNTH_RUN}.yaml`), healthRunScript(built));
  config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
  human = { kind: "human", id: config.user };
  truth = readGroundTruth(readFileSync(join(built.dir, "truth", `${STORY}.json`)))!;
  // the person's synth tasks for the week, then synth seed-tasks for it
  expect(await synthTasks(ctxOf(), { only: ["health-1"], marking: "TLP:GREEN" })).toBe(0);
  expect(await synthSeed(ctxOf(), { only: ["health-1"], marking: "TLP:GREEN" })).toBe(0);
  expect(errors).toEqual([]);
  wb = Workbench.open(config.data_dir, { store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, onError: (e) => errors.push(e) });
  composed = compose(config, wb);
  deps = { ...composed.deps };
  host = hostsFor(wb, deps, (e) => errors.push(e));
}, 240_000);
afterAll(() => {
  try { host?.close(); } catch { /* closed */ }
  try { composed?.close(); } catch { /* closed */ }
  try { wb?.close(); } catch { /* closed */ }
  rmSync(tmp, { recursive: true, force: true });
});

const caseOf = (made_by: "tasks" | "seed-tasks"): string => readIndex(config).cases.find((c) => c.storyline === STORY && c.made_by === made_by)!.case;
const ofType = <T extends Entry["type"]>(s: CaseSession, t: T): Extract<Entry, { type: T }>[] => s.entries().filter((e): e is Extract<Entry, { type: T }> => e.type === t);
const itemsPart = (t: GroundTruth): Extract<AnswerPart, { scorer: "set" }> => t.parts!.find((p) => p.id === "items") as Extract<AnswerPart, { scorer: "set" }>;
const costly = (source: string): boolean => composed.deps.registry.source(source)!.cost.weight > 0;
const publishedProduct = (s: CaseSession) => s.state.drafts.find((d) => d.hash === s.state.published.at(-1)!.draft_hash)!.product;

// ---------- 1. the person works a week of source health ----------

let run: CaseSession;
const live = new Map<number, unknown>();

test("a person runs the source-health week: profile proposes the plan, it is accepted with a budget for every costly step, and a conformance report is published", async () => {
  run = wb.session(caseOf("tasks"));
  run.subscribe((e, st) => { live.set(e.seq, st); });
  const engine = Engine.open(run, composed.deps);
  try {
    engine.start(human);
    expect(await engine.advance()).toMatchObject({ status: "waiting", waiting: "plan" });
    const plan = run.state.plan.current!;
    // proposed by code: one step per profile pivot, from the source's id, over the case window
    expect(ofType(run, "plan.proposed").map((e) => e.actor)).toEqual([{ kind: "system", id: "engine" }]);
    for (const s of plan.steps) expect({ step: s.id, from: s.from }).toEqual({ step: s.id, from: { type: "source", value: s.source } });
    const budgets = Object.fromEntries(plan.steps.filter((s) => !s.free).map((s) => [s.id, 1]));
    expect(Object.keys(budgets).length).toBeGreaterThan(0);
    engine.acceptPlan({ budgets, actor: human });
    const atPublish = await engine.advance();
    expect({ status: atPublish.status, waiting: atPublish.waiting, pause: run.state.run.pause_reason }).toEqual({ status: "waiting", waiting: "publish", pause: null });
    expect(blockers(run.state, run.state.drafts.at(-1)!.hash)).toEqual([]);
    engine.approve({ actor: human, unload_after: false });
    await engine.advance();
    expect(run.state.run).toMatchObject({ status: "finished", outcome: "published" });
    // every step ran: every profile pivot was issued once as a result, the costly ones with the person's budget
    const issued = ofType(run, "query.issued").filter((e) => e.payload.purpose === "result");
    expect([...new Set(issued.map((e) => e.payload.pivot))].sort()).toEqual(plan.steps.map((s) => s.pivot).sort());
    expect(issued.some((e) => costly(e.payload.source))).toBe(true);
    // synth answer, as the person runs it
    expect(answerFromTruth(run, engine.bound, config, human, null).product).toBe(1);
  } finally {
    engine.close();
  }
  expect(run.state.skipped).toEqual([]);
}, 240_000);

test("the report holds compare's measured and declared items, none unknown, and the analyst's one stated item; the proxy gap is measured with the truth's interval", () => {
  const p = publishedProduct(run);
  expect(p.kind).toBe("conformance-report");
  const items = p.items!;
  expect(items.length).toBeLessThanOrEqual(ITEMS_MAX);
  expect(items.filter((i) => i.verdict === "unknown")).toEqual([]);
  expect(items.filter((i) => i.basis === "stated").map((i) => [i.entity, i.cause, i.verdict])).toEqual([[STATED.entity, STATED.cause, "deviate"]]);
  expect(items.some((i) => i.basis === "declared")).toBe(true);
  // every measured or declared item cites the compare card
  const compare = Object.values(run.state.cards).filter((c) => c.derived?.by === "compare");
  expect(compare.map((c) => c.title)).toEqual([COMPARE_CARD_TITLE]);
  for (const i of items.filter((x) => x.basis !== "stated")) expect(i.cites).toContain(compare[0]!.id);
  // the truth's items with an interval are measured with it: the gap exactly, a duplicate by the part's overlap
  const part = itemsPart(truth);
  const measured = items.filter((i) => i.basis === "measured" && i.verdict === "deviate");
  const gap = part.truth.find((t) => t.key === "proxy|gap");
  expect(gap).toBeDefined();
  expect(measured.filter((i) => itemKey(i.entity, i.cause) === "proxy|gap").map((i) => i.interval)).toEqual([gap!.interval!]);
  const dup = part.truth.find((t) => t.key === "dns|duplicate");
  if (dup !== undefined) {
    const got = measured.filter((i) => itemKey(i.entity, i.cause) === "dns|duplicate");
    expect(got.length).toBe(1);
    expect(iou(dup.interval!, got[0]!.interval!)).toBeGreaterThanOrEqual(part.iou_min ?? 500);
  }
  // and no measured gap the truth does not hold: a quiet night or a sparse source's empty hour is no gap
  for (const i of measured.filter((x) => x.cause === "gap")) expect(part.truth.map((t) => t.key)).toContain(itemKey(i.entity, i.cause));
});

test("scored against the mess: the known answer holds the truth's parts, and the report earns the gap's hours and a share of the items", () => {
  const known = ofType(run, "answer.known");
  expect(known.length).toBe(1);
  expect(known[0]!.actor).toEqual(human);
  expect(known[0]!.payload.parts).toEqual(truth.parts as never);
  expect(known[0]!.payload.claims_weight).toBe(truth.claims_weight!);
  const p = publishedProduct(run);
  const scores = Object.fromEntries(truth.parts!.map((x) => [x.id, scorePart(x as AnswerPart, p).score]));
  expect(scores["gap-hours"]).toBe(1000);
  expect(scores.items).toBeGreaterThan(0);
  expect(scores.items).toBeLessThan(1000);
});

test("the case verifies, its compare card is recomputed from the case's own blobs, and fold(entries, n) is the state the session had at n", () => {
  expect(verifyCase(run.dir).ok).toBe(true);
  expect(compareLines(verifyCompare(run.dir))).toEqual(["compare: ok, 1 card recomputed"]);
  const all = run.entries();
  expect(fold(all)).toEqual(run.state);
  const seen = all.filter((e) => live.has(e.seq));
  expect(seen.length).toBeGreaterThan(all.length - 3);
  for (const e of seen) expect({ seq: e.seq, state: fold(all, e.seq) }).toEqual({ seq: e.seq, state: live.get(e.seq) as never });
});

test("a consistent forgery of the compare card's rules is BROKEN against the stage manifest the run bound, recorded with the card", () => {
  const card = Object.values(run.state.cards).find((c) => c.derived?.by === "compare")!;
  expect(card.derived!.manifest).toBeDefined();
  const copyOf = (name: string): string => { const to = join(tmp, "forged", name); cpSync(run.dir, to, { recursive: true }); return to; };
  // the forgery is consistent (rows, count, sources and stage output recomputed): only the bound manifest shows the rules are not the stage's
  const rules = copyOf("rules");
  forgeCompare(rules, (i) => ({ ...i, rules: i.rules.map((r) => (r.rule === "gap" && r.entity === "wifi" ? { ...r, min: r.min + 1 } : r)) }));
  expect(verifyCompare(rules).problem).toBe(`${card.id}: its rules are not the rules of the compare stage manifest its run bound`);
  // with the manifest's bytes left out, it says so
  const bare = copyOf("bare");
  forgeCompare(bare, (i) => i, (c) => { const { manifest: _m, ...derived } = c.derived!; return { ...c, derived }; });
  expect(verifyCompare(bare).problem).toStartWith(`${card.id}: the stage manifest its run bound (`);
  expect(verifyCompare(bare).problem).toEndWith(") is not recorded with it");
  // the forgery helper alone changes nothing a check reads
  const same = copyOf("same");
  forgeCompare(same, (i) => i);
  expect(verifyCompare(same)).toEqual({ ok: true, cards: 1, problem: null });
});

// ---------- 2. an improve run over the source-health tasks ----------

let improve: CaseSession;
let children: CaseSession[] = [];

test("after seed-tasks, an improve run of source-health (one candidate, one repeat) reaches its adopt gate, and the Judge's sheet holds part rows", async () => {
  const seeded = wb.session(caseOf("seed-tasks"));
  expect(seeded.state.run.outcome).toBe("published");
  improve = wb.createCase(
    { title: "Improve source-health for source-gap", asked: "Which change to loop source-health makes source-gap reports more correct?", why: "a synthetic improve run", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" },
    human, { loop: "improve", type: "source-gap", improve: { target: "source-health", case_type: "source-gap", tasks: 1, candidates: 1 } },
  );
  const e = host.engine(improve.id);
  e.start(human);
  await e.advance();
  const st = improve.state;
  expect({ status: st.run.status, waiting: st.run.waiting, pause: st.run.pause_reason }).toEqual({ status: "waiting", waiting: "adopt", pause: null });
  expect(st.skipped).toEqual([]);
  expect(st.improve.candidate_order).toEqual(["K1"]);
  expect(st.improve.probe_order.length).toBe(2);
  children = st.improve.probe_order.map((p) => wb.session(st.improve.probes[p]!.child));
  for (const c of children) {
    expect(c.state.skipped).toEqual([]);
    expect(c.state.improve.probe_of).toMatchObject({ improve: improve.id, plan_gate: "accept" });
  }
  const scored = ofType(improve, "judge.scored");
  expect(scored.length).toBe(1);
  const sheet = JSON.parse(new TextDecoder().decode(improve.blobs.get(scored[0]!.payload.scores.blob))) as ScoreSheet;
  expect(sheet.outputs.length).toBe(2);
  for (const o of sheet.outputs) {
    expect(o.outcome).toBe("drafted");
    expect((o.parts ?? []).map((x) => x.id)).toEqual(truth.parts!.map((x) => x.id));
    expect(o.failed).toEqual([]);
  }
}, 600_000);

test("verify recomputes the improve case's scores and every probe child's compare card: scores: ok, compare: ok", () => {
  expect(verifyCase(improve.dir).ok).toBe(true);
  expect(scoreLines(verifyScores(improve.dir))).toEqual(["scores: ok, recomputed from the case's own blobs"]);
  for (const c of children) {
    expect(verifyCase(c.dir).ok).toBe(true);
    expect(compareLines(verifyCompare(c.dir))).toEqual(["compare: ok, 1 card recomputed"]);
    expect(verifyGates(c.dir).ok).toBe(true);
  }
});

test("the probe children issued no query of a costly source, and code passed no gate in them but the free-steps plan gate", () => {
  for (const c of children) {
    const issued = ofType(c, "query.issued");
    expect(issued.length).toBeGreaterThan(0);
    expect(issued.filter((e) => costly(e.payload.source)).map((e) => e.payload.source)).toEqual([]);
    const gates = ofType(c, "gate.passed");
    expect(gates.map((g) => [g.payload.gate, g.actor])).toEqual([["plan", PROBE_ACTOR]]);
    const accepted = ofType(c, "plan.accepted");
    expect(accepted.map((a) => [a.actor, a.payload.budgets])).toEqual([[PROBE_ACTOR, {}]]);
    // the costly steps were left out, so their rules are unknown, "not measured", in the child's report
    const items = c.state.drafts.at(-1)!.product.items!;
    expect(items.filter((i) => i.verdict === "unknown" && i.observed === "not measured").length).toBeGreaterThan(0);
    for (const i of items.filter((x) => x.basis === "measured" && x.verdict !== "unknown")) expect({ entity: i.entity, costly: costly(i.entity) }).toEqual({ entity: i.entity, costly: false });
  }
});

// ---------- 3. blindness and boundaries ----------

/** Every blob an entry's payload names, at any depth. */
function blobsOf(x: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(x)) for (const v of x) blobsOf(v, out);
  else if (x !== null && typeof x === "object") {
    const o = x as Record<string, unknown>;
    if (typeof o.blob === "string" && /^[0-9a-f]{64}$/.test(o.blob)) out.add(o.blob);
    for (const v of Object.values(o)) blobsOf(v, out);
  }
  return out;
}
const textOf = (s: CaseSession, blob: string): string => new TextDecoder().decode(s.blobs.get(blob));

test("no model request in the improve case or a probe child holds a truth item key, the truth's summary or a claim", () => {
  // the item the scripted analyst states is its own, and propose_item's answer names it back: every other truth key is a secret
  const keys = itemsPart(truth).truth.map((t) => t.key).filter((k) => k !== itemKey(STATED.entity, STATED.cause));
  expect(keys).toContain("proxy|gap");
  const secrets = [...keys, truth.summary, ...truth.findings.map((f) => f.claim)].flatMap((x) => [x, JSON.stringify(x).slice(1, -1)]);
  let requests = 0;
  for (const s of [improve, ...children]) {
    for (const e of ofType(s, "model.request")) {
      requests++;
      const texts = [JSON.stringify(e.payload), ...[...blobsOf(e.payload)].map((b) => textOf(s, b))];
      for (const x of secrets) expect({ case: s.id, seq: e.seq, x, holds: texts.some((t) => t.includes(x)) }).toEqual({ case: s.id, seq: e.seq, x, holds: false });
    }
  }
  expect(requests).toBeGreaterThan(5);
});

test("what the improve routes show of a probe child holds no part and no known answer; the child's own record has none", async () => {
  for (const c of children) {
    expect(ofType(c, "answer.known")).toEqual([]);
    const view = JSON.stringify(await improveView(c, deps, { secrets: [] }));
    for (const x of ["\"parts\"", "\"claims_weight\"", ...itemsPart(truth).truth.map((t) => t.key)]) expect({ case: c.id, x, holds: view.includes(x) }).toEqual({ case: c.id, x, holds: false });
  }
});

test("the registry refuses a profile pivot on an http source: a profile pivot reads a table", () => {
  const root = join(tmp, "http-root");
  mkdirSync(join(root, "sources"), { recursive: true });
  writeFileSync(join(root, "types.yaml"), ["kind: types", "types:", "  - { id: source, title: Source, pattern: \"[a-z][a-z0-9_-]{1,40}\", recognise: false }", ""].join("\n"));
  writeFileSync(join(root, "sources", "feed.yaml"), [
    "kind: source", "id: feed", "title: A feed", "connector: http", "location: http://127.0.0.1:4801", "marking: \"TLP:CLEAR\"", "where: machine",
    "cost: { weight: 0, unit: lookups }", "quality: A test feed.", "endpoints:", "  - { name: counts, method: GET, path: /v1/counts, rows: results, columns: [hour, row_count] }", "",
  ].join("\n"));
  writeFileSync(join(root, "pivots.yaml"), [
    "kind: pivots", "pivots:",
    "  - { id: feed_profile, title: Feed rows, answers: how many, profile: true, from: source, to: source, source: feed, query: counts, needs_window: false, weight: 0, empty_means: not-seen }", "",
  ].join("\n"));
  const r = loadRegistry([{ path: root, trusted: true, credentials: [] }]);
  const said = r.problems.map((p) => p.error).join("\n");
  expect({ source: r.source("feed") !== null, said }).toMatchObject({ source: true });
  expect(r.pivot("feed_profile")).toBeNull();
  expect(said).toContain(`pivot "feed_profile": a profile pivot reads a table, and source feed is an http source`);
});

// ---------- 4. DEFAULT_PARAMS, without a lake ----------

/** The rows of one table's day as the lake writes them (pivot's lake.ts): the noise, the storylines' rows, then each transform, sorted by time and then by the canonical row. */
function dayRows(t: TableSpec, day: number, company: ReturnType<typeof makeCompany>, placed: ReturnType<typeof placeStorylines>, transforms: ReturnType<typeof makeMess>["transforms"]): Row[] {
  const columns = t.columns.map((c) => c.name);
  const full = (r: Row): Row => Object.fromEntries(columns.map((c) => [c, c === "dt" ? (typeof r.ts === "string" ? r.ts.slice(0, 10) : null) : (r[c] ?? null)]));
  const keys = new WeakMap<Row, string>();
  const key = (r: Row): string => { let k = keys.get(r); if (k === undefined) { k = pivotCanonical(r as never); keys.set(r, k); } return k; };
  const ts = (r: Row): string => (typeof r.ts === "string" ? r.ts : "");
  const sort = (rows: Row[]): Row[] => rows.map(full).sort((a, b) => (ts(a) < ts(b) ? -1 : ts(a) > ts(b) ? 1 : key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  let rows = sort([...noiseRows(t, day, company), ...placed.source.rows(t, day, company)]);
  for (const x of [placed.quiet, ...transforms]) rows = sort(x.apply(t, day, rows, company));
  return rows;
}

/** What each profile pivot the compare stage reads would return over a window, worked out from the rows in memory (no lake is written). */
function profileResults(p: SynthParams): { truths: GroundTruth[]; notes: ReturnType<typeof makeMess>["notes"]; resultsOf: (w: { from: string; to: string }) => Map<string, { columns: string[]; rows: Json[][] }> } {
  const company = makeCompany(p);
  const placed = placeStorylines(loadStorylines(SYNTH_STORYLINES), company);
  const mess = makeMess(company, { keep: placed.keep, hosts: placed.hosts });
  const byTable = new Map<string, Row[]>();
  for (const t of TABLES) {
    const days = t.partitioned ? Array.from({ length: p.days }, (_, n) => n) : [0];
    byTable.set(t.name, days.flatMap((n) => dayRows(t, n, company, placed, mess.transforms)));
  }
  const PROFILED: Record<string, string> = { cloud: "cloud_audit", dhcp: "dhcp_leases", dns: "dns", email: "email", flows: "flows", process: "process_start", proxy: "proxy", signins: "signins", vulns: "vuln_findings", wifi: "wifi_events" };
  const resultsOf = (w: { from: string; to: string }) => {
    const out = new Map<string, { columns: string[]; rows: Json[][] }>();
    const inWindow = (table: string): Row[] => byTable.get(table)!.filter((r) => typeof r.ts === "string" && r.ts >= w.from && r.ts < w.to);
    const counted = (rows: Row[], keyOf: (r: Row) => string): Map<string, number> => {
      const m = new Map<string, number>();
      for (const r of rows) m.set(keyOf(r), (m.get(keyOf(r)) ?? 0) + 1);
      return m;
    };
    const sorted = (m: Map<string, number>) => [...m].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    for (const [source, table] of Object.entries(PROFILED)) {
      // select substr(ts, 1, 13) as hour, count(*) as row_count ... group by hour order by hour limit 500
      out.set(`${source}_profile_hourly`, { columns: ["hour", "row_count"], rows: sorted(counted(inWindow(table), (r) => (r.ts as string).slice(0, 13))).slice(0, 500).map(([h, n]) => [h, n]) });
    }
    // select dt, site, count(*) as row_count from flows ... group by dt, site order by dt, site limit 500
    out.set("flows_site_daily", { columns: ["dt", "site", "row_count"], rows: sorted(counted(inWindow("flows"), (r) => `${r.dt} ${r.site}`)).slice(0, 500).map(([k, n]) => [...k.split(" "), n]) });
    // select site, count(*) as hosts from assets group by site order by site
    out.set("assets_sites", { columns: ["site", "hosts"], rows: sorted(counted(byTable.get("assets")!, (r) => String(r.site))).map(([s, n]) => [s, n]) });
    // pivot v0.4.1: select distinct substr(ts, 1, 13) as bucket, count(*) over (partition by substr(ts, 1, 13)) as dup_groups from dns ...
    // group by ts, client_ip, query, qtype, answer, network, site having count(*) > 1 order by bucket limit 500
    const dnsKey = (r: Row): string => JSON.stringify(["ts", "client_ip", "query", "qtype", "answer", "network", "site"].map((c) => r[c] ?? null));
    const twice = [...counted(inWindow("dns"), dnsKey)].filter(([, n]) => n > 1).map(([k]) => (JSON.parse(k) as string[])[0]!.slice(0, 13));
    out.set("dns_duplicate_keys", { columns: ["bucket", "dup_groups"], rows: sorted(counted(twice.map((h) => ({ h })), (r) => r.h as string)).slice(0, 500).map(([h, n]) => [h, n]) });
    return out;
  };
  return { truths: sourceHealthTruths(company, mess.record), notes: mess.notes, resultsOf };
}

/** The compare stage's rules, as the overlay ships them. */
const shippedRules = (): CompareRule[] => (Bun.YAML.parse(readFileSync(join(REPO, "synth", "root", "stages", "compare.yaml"), "utf8")) as { compare: { rules: CompareRule[] } }).compare.rules;

/** Each week's compare items with every step run, and its truth. */
function weeks(p: SynthParams): { truth: GroundTruth; items: CrItem[] }[] {
  const { truths, notes, resultsOf } = profileResults(p);
  const rules = shippedRules();
  return truths.map((t) => {
    const window = { from: t.task.window.from!, to: t.task.window.to! };
    const rows = resultsOf(window);
    const pivots = [...new Set(rules.flatMap((r) => (r.rule === "coverage" ? [r.pivot, r.expected_pivot] : [r.pivot])))];
    const inputs: CompareInputs = {
      format: 1, rules, window, results: pivots.map((pivot, i) => ({ card: `c${i + 1}`, step: `s${i + 1}`, pivot, blob: pivot })),
      declared: notes.map((n) => ({ source: n.source, note: { id: n.id, text: n.text, from: n.from, to: n.to, kind: n.kind, ...(n.amount === undefined ? {} : { amount: n.amount }), ...(n.unit === undefined ? {} : { unit: n.unit }) } })),
    };
    return { truth: t, items: compareRows(inputs, (blob) => rows.get(blob) ?? null).items };
  });
}

/** What a week's measured deviate gap items say beside its truth: their count, those the truth does not hold, and the truth's gaps not measured with their interval. */
function gapAgreement(w: { truth: GroundTruth; items: CrItem[] }): { items: number; unheld: string[]; unmatched: string[] } {
  const part = itemsPart(w.truth);
  const gaps = w.items.filter((i) => i.basis === "measured" && i.verdict === "deviate" && i.cause === "gap");
  const unheld = gaps.filter((g) => !part.truth.some((t) => t.key === itemKey(g.entity, g.cause))).map((g) => `${itemKey(g.entity, g.cause)} ${g.interval?.from}`);
  const unmatched = part.truth.filter((t) => t.key.endsWith("|gap") && !gaps.some((g) => itemKey(g.entity, g.cause) === t.key && g.interval?.from === t.interval?.from && g.interval?.to === t.interval?.to)).map((t) => t.key);
  return { items: w.items.length, unheld, unmatched };
}

/** A conformance report holding these items alone, as the parts read one. */
const reportOf = (items: CrItem[]) => ({ objective: "o", question: "q", marking: "TLP:CLEAR", summary: "s", key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "",
  sources: [], assumptions: [], change: "", kind: "conformance-report", variant: "coverage", items, coverage: { checked: 1, in_scope: 1 }, method: "compare" }) as unknown as Parameters<typeof scorePart>[1];

/** A week's deviate items, of any basis, that its truth does not hold: a key it lacks, or an interval no truth item of the key overlaps by the part's iou_min. */
function unheldDeviates(w: { truth: GroundTruth; items: CrItem[] }): string[] {
  const part = itemsPart(w.truth);
  return w.items.filter((i) => i.verdict === "deviate").filter((i) => {
    const same = part.truth.filter((t) => t.key === itemKey(i.entity, i.cause));
    return !same.some((t) => t.interval === undefined || (i.interval !== null && iou(t.interval, i.interval) >= (part.iou_min ?? 500)));
  }).map((i) => `${i.basis} ${itemKey(i.entity, i.cause)} ${i.interval?.from ?? "-"}`);
}

test("at DEFAULT_PARAMS each of the five weeks fits ITEMS_MAX with room to spare, and its measured gaps are the truth's: no quiet night or sparse source is a gap, and the proxy's is found", () => {
  const all = weeks(DEFAULT_PARAMS);
  expect(all.length).toBe(5);
  for (const w of all) {
    const a = gapAgreement(w);
    expect({ week: w.truth.storyline, fits: a.items <= ITEMS_MAX / 2, unheld: a.unheld, unmatched: a.unmatched }).toEqual({ week: w.truth.storyline, fits: true, unheld: [], unmatched: [] });
    // the truth's own items fit too
    expect(itemsPart(w.truth).truth.length).toBeLessThanOrEqual(ITEMS_MAX);
    // scored as the week's report would be: every deviate item code made, measured or declared, is one the week's truth holds
    expect({ week: w.truth.storyline, unheld: unheldDeviates(w) }).toEqual({ week: w.truth.storyline, unheld: [] });
    expect(scorePart(itemsPart(w.truth), reportOf(w.items)).score).toBeGreaterThan(0);
  }
  // the proxy gap is in one week of the period, and it is measured there
  expect(all.filter((w) => itemsPart(w.truth).truth.some((t) => t.key === "proxy|gap")).length).toBe(1);
  // the duplicated window too (thousands of rows twice at this size): measured as the truth's interval, and in no other week
  const dupWeeks = all.filter((w) => itemsPart(w.truth).truth.some((t) => t.key === "dns|duplicate"));
  expect(dupWeeks.length).toBe(1);
  for (const w of all) {
    const part = itemsPart(w.truth);
    const truth = part.truth.filter((t) => t.key === "dns|duplicate").map((t) => t.interval ?? null);
    const got = w.items.filter((i) => i.basis === "measured" && itemKey(i.entity, i.cause) === "dns|duplicate");
    expect({ week: w.truth.storyline, verdicts: got.map((i) => i.verdict), intervals: got.filter((i) => i.verdict === "deviate").map((i) => i.interval) })
      .toEqual({ week: w.truth.storyline, verdicts: [truth.length === 0 ? "conform" : "deviate"], intervals: truth });
  }
}, 300_000);

test("at TINY_PARAMS the one week agrees the same way, as the person's run above found it on the lake", () => {
  const all = weeks(TINY_PARAMS);
  expect(all.map((w) => w.truth.storyline)).toEqual([STORY]);
  expect(gapAgreement(all[0]!)).toMatchObject({ unheld: [], unmatched: [] });
  expect(unheldDeviates(all[0]!)).toEqual([]);
  // the in-memory items are the run's measured ones: the same keys and intervals (cites aside)
  const strip = (i: CrItem) => [i.entity, i.cause, i.verdict, i.interval?.from ?? null, i.interval?.to ?? null];
  const fromRun = publishedProduct(run).items!.filter((i) => i.basis !== "stated").map(strip);
  expect(all[0]!.items.map(strip)).toEqual(fromRun);
}, 120_000);
