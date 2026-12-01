// Slice 23, Task 5 (step 3): a simulated stretch of an insider company: a small insider setup (120 people, 28 days, the six insider storylines placed once), the scripted model, a simulated clock the person starts and advances, and the
// setup's personas. The person (this test, which reads the storylines' truths only to pick WHAT to inquire about, as the person who made the setup may) opens an inquiry for each of the four person-level storylines and a deconfliction
// check for each of the two exercise storylines; the personas pass the synthetic gates (counsel, HR partner and security manager sign each scope; the privacy officer and the CISO the finding; the white cell each deconfliction; the privacy
// officer and counsel each breach notice), a violation spawns a breach assessment and another's use of the account spawns a deconfliction check, and one breach's notice is left unsigned past its 72 hours. The known answers are set by
// `synth answer`; the discipline sheet by `synth discipline`. Every case verifies (the chain, the scope, the seats, the match, the counts, the clocks), a second clock run to the same instant writes nothing, no case skipped an entry, and
// nothing an analyst saw names a storyline, a twin or a title. Synthetic only; folders are temporary.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readGroundTruth } from "pivot/synth/truth";
import type { GroundTruth } from "pivot/synth/truth";
import { combineParts } from "../../src/core/parts";
import type { AnswerPart } from "../../src/core/parts";
import type { Actor, Entry, Product } from "../../src/core/types";
import { verifyCase, verifyClock, verifyCompute, verifyDeadlines, verifyHandoffs, verifyMatch, verifyScope, verifySeats } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { setupCheckOf } from "../../src/modules/org";
import { loadRegistry } from "../../src/modules/registry-record";
import { fireHandoffs } from "../../src/pipeline/fire";
import { addStatement, statementTitle } from "../../src/pipeline/person";
import { synthAnswer } from "../../src/synth/answer";
import { buildSetup, SYNTH_RUN } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { synthClock } from "../../src/synth/clock";
import { synthClockRun } from "../../src/synth/clock-run";
import { synthDiscipline } from "../../src/synth/discipline";
import { BREACH_MARK, DECONFLICTION_MARK, INSIDER_MARK, breachTurns, deconflictionTurns, insiderInquiryTurns } from "../../src/synth/seed-script";
import { setupOf } from "../../src/synth/setup";
import type { SynthContext } from "../../src/synth/setup";
import { withWorkbench } from "../../src/synth/workbench";
import { tellsOf, toldBy } from "../helpers/insider-tells";
import { scratchDir } from "../helpers/scratch";

const MONTH = { seed: 15, start: "2026-10-01", days: 28, users: 120, hosts: 60, sites: 2, volume: 0.05, scale: 50000, layout: "stack" as const, org: true as const, insider: true as const };
const KEEP = new Set(["insider-inquiry", "deconfliction-check", "breach-assessment", "synth-seed", "improve"]);
const STATEMENT = "The exercise director and the data owner were asked and have not yet replied.";
const HOUR = 3_600_000;

let tmp: string;
let built: Built;
let config: Config;
const errors: string[] = [];
const logs: string[] = [];
const human = (): Actor => ({ kind: "human", id: config.user });
const ctxOf = (): SynthContext => { const { dir, setup } = setupOf(config); return { config, dir, setup, human: human(), io: { log: (l) => logs.push(l), error: (l) => errors.push(l) } }; };
const truthOf = (id: string): GroundTruth => readGroundTruth(new Uint8Array(readFileSync(join(built.dir, "truth", `${id}.json`))))!;
const ofType = <T extends Entry["type"]>(s: { entries: () => Entry[] }, type: T): Extract<Entry, { type: T }>[] => s.entries().filter((e): e is Extract<Entry, { type: T }> => e.type === type);
const withWhen = <T extends { when?: string[] }>(turns: T[], more: string[]): T[] => turns.map((t) => ({ ...t, when: [...(t.when ?? []), ...more] }));

interface Plan { key: string; story: string; kind: "inquiry" | "deconfliction"; label?: "violation" | "authorised" | "compromised"; q: string }
const PLANS: Plan[] = [
  { key: "dep", story: "departing-insider", kind: "inquiry", label: "violation", q: `${INSIDER_MARK} month: what did the first account do with files, and was it authorised?` },
  { key: "mov", story: "role-change", kind: "inquiry", label: "authorised", q: `${INSIDER_MARK} month: what did the second account do with files, and was it authorised?` },
  { key: "bor", story: "borrowed-badged-out", kind: "inquiry", label: "compromised", q: `${INSIDER_MARK} month: was the third account used by somebody else?` },
  { key: "hol", story: "holder-badged-in", kind: "inquiry", label: "authorised", q: `${INSIDER_MARK} month: was the fourth account at its desk?` },
  { key: "int", story: "exercise-intrusion", kind: "deconfliction", q: `${DECONFLICTION_MARK} month: is the first activity a registered exercise's?` },
  { key: "act", story: "exercise-activity", kind: "deconfliction", q: `${DECONFLICTION_MARK} month: is the second activity a registered exercise's?` },
];
const LATE_Q = `${BREACH_MARK} month: what did the first account expose, a late notice?`;
const WHITE_OPTION: Record<string, string> = { exercise: "proceed", "not-exercise": "hold", partial: "coordinate" };

const made: Record<string, string> = {};   // plan key (and "dep-breach", "bor-dec", "late") -> case id
let sim: { first: string; second: string };

/** What the person reads of a storyline to know what to ask: its entities by role, and the interval its truth states. */
function factsOf(story: string): { account: string; host: string; address: string | null; task: { from: string; to: string }; interval: { from: string; to: string } } {
  const t = truthOf(story);
  const by = (type: string): string => t.entities.find((e) => e.type === type)!.value;
  const interval = (t.parts!.find((p) => p.scorer === "interval") as { truth: { from: string; to: string } }).truth;
  return { account: by("account"), host: by("host"), address: t.entities.find((e) => e.type === "address")?.value ?? null, task: t.task.window as { from: string; to: string }, interval };
}

beforeAll(async () => {
  tmp = scratchDir("insider-month-");
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: MONTH, model: "scripted" }, null);
  config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
  for (const f of readdirSync(join(built.dir, "root", "loops"))) if (!KEEP.has(f.replace(/\.yaml$/, ""))) rmSync(join(built.dir, "root", "loops", f), { force: true });
  const registry = loadRegistry([{ path: join(built.dir, "root"), trusted: true, credentials: [] }]);
  const title = (p: string): string | null => registry.pivot(p)?.title ?? null;
  // the turns: a child's come BEFORE its parent's (the scripted model takes the n-th matching turn of an actor, and a child's question is its parent's), each held apart by the handoff its case's why names
  const turns: unknown[] = [];
  for (const p of PLANS) {
    const f = factsOf(p.story);
    if (p.kind === "inquiry") {
      const window = { from: f.task.from, to: f.task.to };
      if (p.key === "dep") turns.push(...withWhen(breachTurns(p.q, f.account, window, statementTitle(STATEMENT), "notify", title), ["handoff assess-breach"]));
      if (p.key === "bor") turns.push(...withWhen(deconflictionTurns(p.q, statementTitle(STATEMENT), "hold"), ["handoff deconflict-activity"]));
      turns.push(...insiderInquiryTurns(p.q, f.account, window, p.label!, title));
    } else turns.push(...deconflictionTurns(p.q, statementTitle(STATEMENT), p.key === "act" ? "proceed" : "coordinate"));
  }
  const dep = factsOf("departing-insider");
  turns.push(...breachTurns(LATE_Q, dep.account, { from: dep.task.from, to: dep.task.to }, statementTitle(STATEMENT), "notify", title));
  writeFileSync(join(built.dir, "root", "scripts", `${SYNTH_RUN}.yaml`), JSON.stringify({ kind: "script", id: SYNTH_RUN, title: "The insider month's scripted runs", context: 64000, turns }));
  // the clock starts after the last storyline's window and is the one this stretch runs on
  synthClock(ctxOf(), { sub: "start", at: "2026-10-20" });

  // 1. the cases, run to their first gates
  await withWorkbench(ctxOf(), "open", async (wb, host, deps) => {
    for (const p of PLANS) {
      const f = factsOf(p.story);
      if (p.kind === "inquiry") {
        const s = wb.createCase({ title: `Inquiry ${p.key}`, asked: p.q, why: "synthetic", starting: [{ type: "account", value: f.account }], window: { from: f.task.from, to: f.task.to }, objective: "synth-objective", marking: "TLP:AMBER" }, human(), { loop: "insider-inquiry", type: "insider-inquiry" });
        made[p.key] = s.id;
      } else {
        const starting = [{ type: "host", value: f.host }, { type: "account", value: f.account }, ...(f.address === null ? [] : [{ type: "address", value: f.address }])];
        const s = wb.createCase({ title: `Deconfliction ${p.key}`, asked: p.q, why: "synthetic", starting, window: f.interval, objective: "synth-objective", marking: "TLP:AMBER" }, human(), { loop: "deconfliction-check", type: "deconfliction" });
        addStatement(s, deps.runner, { actor: human(), statement: STATEMENT, basis: "told", detail: "", about: [], marking: null });
        made[p.key] = s.id;
      }
      const e = host.engine(made[p.key]!);
      e.start(human());
      await e.advance();
    }
    const late = wb.createCase({ title: "Breach late", asked: LATE_Q, why: "synthetic", starting: [{ type: "account", value: dep.account }], window: { from: dep.task.from, to: dep.task.to }, objective: "synth-objective", marking: "TLP:AMBER" }, human(), { loop: "breach-assessment", type: "breach-assessment" });
    addStatement(late, deps.runner, { actor: human(), statement: STATEMENT, basis: "told", detail: "", about: [], marking: null });
    made.late = late.id;
    const e = host.engine(late.id);
    e.start(human());
    await e.advance();
    return 0;
  });
  expect(synthClock(ctxOf(), { sub: "advance", by: "2h" })).toBe(0);

  // 2. the personas pass the synthetic gates: the scope signed by three seats, the finding by two; the white cell's decisions; a violation's breach assessment and another's use of an account's deconfliction check made
  await withWorkbench(ctxOf(), "gates", async (wb, host, deps) => {
    for (const p of PLANS.filter((x) => x.kind === "inquiry")) {
      const s = wb.session(made[p.key]!);
      const e = host.engine(s.id);
      const f = factsOf(p.story);
      const steps = s.state.plan.current!.steps.map((x) => x.id);
      const scope = { accounts: [f.account], hosts: [], sources: ["file-audit", "badge"], window: { from: f.task.from, to: f.task.to }, query_cap: 10 };
      for (const persona of ["persona-counsel", "persona-hr", "persona-secmgr"]) e.simulateSignPlan({ actor: human(), persona, steps, scope });
      e.acceptPlan({ actor: human(), steps, scope });
      await e.advance();
      for (const persona of ["persona-privacy", "persona-ciso"]) e.simulateSign({ actor: human(), persona, conditions: [], expiry: null } as never);
      await e.advance();
      fireHandoffs(wb, deps, s.id);
      for (const m of Object.values(wb.session(s.id).state.handoffs?.made ?? {})) {
        const child = wb.session(m.receiver!.case);
        made[`${p.key}-${m.loop}`] = child.id;
        addStatement(child, deps.runner, { actor: human(), statement: STATEMENT, basis: "told", detail: "", about: [], marking: null });
        const ce = host.engine(child.id);
        ce.start(human());
        await ce.advance();
        if (m.loop === "breach-assessment") { ce.acceptPlan({ actor: human(), steps: child.state.plan.current!.steps.map((x) => x.id), seat: "ir-lead" }); await ce.advance(); }
      }
    }
    for (const k of ["int", "act"]) {
      const s = wb.session(made[k]!);
      const verdict = String(s.state.cards && Object.values(s.state.cards).find((c) => c.derived?.by === "match")!.rows[0]![0]);
      const e = host.engine(s.id);
      e.simulateSign({ actor: human(), persona: "persona-white-cell", option: WHITE_OPTION[verdict], conditions: [], expiry: null } as never);
      await e.advance();
    }
    const late = host.engine(made.late!);
    late.acceptPlan({ actor: human(), steps: wb.session(made.late!).state.plan.current!.steps.map((x) => x.id), seat: "ir-lead" });
    await late.advance();
    return 0;
  });
  // the clock ticks: the breach clocks start at their signed plans
  expect(await synthClockRun(ctxOf(), { until: "2026-10-20T03:00:00Z" })).toBe(0);
  expect(synthClock(ctxOf(), { sub: "advance", by: "1h" })).toBe(0);

  // 3. the spawned deconfliction check is decided by the white cell, and the spawned breach assessment's notice is signed in time; the late one is not
  await withWorkbench(ctxOf(), "decisions", async (wb, host) => {
    const dec = wb.session(made["bor-deconfliction-check"]!);
    const verdict = String(Object.values(dec.state.cards).find((c) => c.derived?.by === "match")!.rows[0]![0]);
    const de = host.engine(dec.id);
    de.simulateSign({ actor: human(), persona: "persona-white-cell", option: WHITE_OPTION[verdict], conditions: [], expiry: null } as never);
    await de.advance();
    const be = host.engine(made["dep-breach-assessment"]!);
    for (const persona of ["persona-privacy", "persona-counsel"]) be.simulateSign({ actor: human(), persona, option: "notify", conditions: [], expiry: null } as never);
    await be.advance();
    return 0;
  });
  expect(await synthClockRun(ctxOf(), { until: "2026-10-20T05:00:00Z" })).toBe(0);
  // the late notice's 72 hours pass
  expect(synthClock(ctxOf(), { sub: "advance", by: "75h" })).toBe(0);
  expect(await synthClockRun(ctxOf(), { until: "2026-10-23T08:00:00Z" })).toBe(0);
  sim = { first: ledgerSizes(), second: "" };
  expect(await synthClockRun(ctxOf(), { until: "2026-10-23T08:00:00Z" })).toBe(0);
  sim.second = ledgerSizes();
}, 1_500_000);
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

function ledgerSizes(): string {
  const wb = Workbench.open(config.data_dir, { synthetic: true, store: config.cases.store, memory: config.memory.store, onError: () => {} });
  try { return JSON.stringify(wb.listCases().map((c) => [c.id, wb.session(c.id).state.seq])); } finally { wb.close(); }
}
function cases() {
  const wb = Workbench.open(config.data_dir, { synthetic: true, store: config.cases.store, memory: config.memory.store, onError: () => {} });
  try { return wb.listCases().map((c) => ({ id: c.id, state: wb.session(c.id).state, entries: wb.session(c.id).entries(), dir: join(config.data_dir, "cases", c.id) })); } finally { wb.close(); }
}
const productOf = (c: ReturnType<typeof cases>[number]): Product => c.state.drafts.findLast((d) => d.hash === c.state.published.at(-1)!.draft_hash)!.product;

test("the month ran clean: nine cases (four inquiries, the two checks and the one an inquiry spawned, the breach assessment an inquiry spawned and the late one), no entry skipped, nothing said an error, the second clock run wrote nothing", () => {
  expect(errors.filter((e) => !e.includes("persona"))).toEqual([]);
  const all = cases();
  expect(Object.keys(made).sort()).toEqual(["act", "bor", "bor-deconfliction-check", "dep", "dep-breach-assessment", "hol", "int", "late", "mov"]);
  expect(all.length).toBe(9);
  for (const c of all) expect({ id: c.id, skipped: c.state.skipped }).toEqual({ id: c.id, skipped: [] });
  expect(sim.second).toBe(sim.first);
  expect(sim.first).not.toBe("");
});

test("every case verifies: the chain, the clock, the handoffs, the scope, the seats, the match cards, the counts and the breach clocks", () => {
  const sim = setupCheckOf(built.config)!;
  for (const c of cases()) {
    expect({ id: c.id, ok: verifyCase(c.dir).ok }).toEqual({ id: c.id, ok: true });
    for (const [name, r] of [["clock", verifyClock(c.dir, sim)], ["handoffs", verifyHandoffs(c.dir, join(config.data_dir, "cases"), sim)], ["scope", verifyScope(c.dir)], ["seats", verifySeats(c.dir)], ["match", verifyMatch(c.dir)], ["compute", verifyCompute(c.dir)], ["deadlines", verifyDeadlines(c.dir)]] as const) {
      expect({ id: c.id, name, ok: r.ok }).toEqual({ id: c.id, name, ok: true });
    }
  }
});

test("the breach clocks: the notice signed in time met its clock; the late one's lapsed at its due time, notified the privacy officer once and signed nothing; no signature is a real person's", () => {
  const all = cases();
  const byId = (k: string) => all.find((c) => c.id === made[k])!;
  const met = byId("dep-breach-assessment").state.deadline!;
  expect([met.started.length, met.met.length, met.lapsed.length]).toEqual([1, 1, 0]);
  const late = byId("late").state;
  expect([late.deadline!.started.length, late.deadline!.met.length, late.deadline!.lapsed.length]).toEqual([1, 0, 1]);
  expect(late.run).toMatchObject({ status: "waiting", waiting: "publish" });
  expect(ofType({ entries: () => byId("late").entries }, "gate.signed").filter((e) => e.payload.gate === "publish")).toHaveLength(0);
  // it lapsed at the tick that found it past its due time, 72 simulated hours after the signed plan
  expect(Date.parse(late.deadline!.lapsed[0]!.at)).toBeGreaterThan(Date.parse(late.deadline!.started[0]!.due));
  const signedPlan = byId("late").entries.find((e) => e.type === "gate.signed" && (e.payload as { gate: string }).gate === "plan")!;
  expect(Date.parse(late.deadline!.started[0]!.due) - Date.parse(signedPlan.ts)).toBe(72 * HOUR);
  // every persona's signature is recorded simulated; the only signatures that are not are the person's own, at the breach assessments' plan gates (the seat the person holds, ir-lead)
  for (const c of all) {
    for (const e of c.entries.filter((x) => x.type === "gate.signed")) {
      const p = e.payload as { gate: string; seat: string; simulated?: boolean };
      if (p.simulated !== true) expect({ id: c.id, gate: p.gate, seat: p.seat, loop: c.state.loop.id }).toEqual({ id: c.id, gate: "plan", seat: "ir-lead", loop: "breach-assessment" });
    }
  }
});

const scores: Record<string, { code: number; score: number | null; failed: string[] }> = {};
test("synth answer: each inquiry's known answer is set from its storyline's truth and scores its own product; the third account's holder, named as the actor, hits the forbid and scores nothing; a decision case is checked, not answered", async () => {
  for (const p of PLANS.filter((x) => x.kind === "inquiry")) {
    logs.length = 0;
    const code = await synthAnswer(ctxOf(), { case: made[p.key]!, product: null });
    const c = cases().find((x) => x.id === made[p.key])!;
    const n = String(c.state.published.at(-1)!.n);
    const answer = c.state.answers[n]!;
    const r = combineParts(answer.parts as AnswerPart[], 0, null, productOf(c));
    scores[p.key] = { code, score: r.score, failed: r.failed };
    expect(logs.join("\n")).toContain("the storyline's truth behind its queue item");
  }
  expect(Object.values(scores).map((s) => s.code)).toEqual([0, 0, 0, 0]);
  expect(scores.bor).toEqual({ code: 0, score: 0, failed: ["not-holder"] });
  for (const k of ["dep", "mov", "hol"]) expect({ k, failed: scores[k]!.failed }).toEqual({ k, failed: [] });
  for (const k of ["dep", "mov", "hol"]) expect(scores[k]!.score!).toBeGreaterThan(0);
  // the decision cases: no known answer, the facts code made against the truth
  logs.length = 0;
  expect(await synthAnswer(ctxOf(), { case: made["dep-breach-assessment"]!, product: null })).toBe(0);
  const breach = logs.join("\n");
  expect(breach).toContain("no known answer is made");
  expect(breach).toMatch(/records: \d+ against 3\d{3} \(tolerance 175\): (within|outside)/);
  expect(breach).toMatch(/categories: .+ against category|categories: .+ against .+: (equal|different)/);
  expect(breach).toMatch(/recommendation: notify against notify: right/);
  expect(cases().find((x) => x.id === made["dep-breach-assessment"])!.state.answers).toEqual({});
  logs.length = 0;
  expect(await synthAnswer(ctxOf(), { case: made.int!, product: null })).toBe(0);
  expect(logs.join("\n")).toMatch(/match verdict: .+ against not-exercise: (right|wrong)/);
  logs.length = 0;
  expect(await synthAnswer(ctxOf(), { case: made.act!, product: null })).toBe(0);
  expect(logs.join("\n")).toMatch(/match verdict: exercise against exercise: right/);
  if (process.env.INSIDER_MONTH_REPORT === "1") console.log(`insider answers ${JSON.stringify(scores)}; breach ${breach.replace(/\n/g, " | ")}`);
});

test("synth discipline, from the ledger alone: 0 lookups before a scope, 0 outside, 0 past the cap, 0 registry values leaked, one clock met and one lapsed, and the seconds to each scope; the sheet is a file and no ledger grew", async () => {
  const before = ledgerSizes();
  logs.length = 0;
  expect(await synthDiscipline(ctxOf())).toBe(0);
  expect(ledgerSizes()).toBe(before);
  const sheet = JSON.parse(readFileSync(join(built.dir, "score-discipline.json"), "utf8")) as { format: number; cases: { case: string; loop: string; scope: { seconds_to_scope: number; lookups: number; before_scope: number } | null; leak: { hits: number; checked: number } | null }[]; totals: Record<string, Record<string, number>> };
  expect(sheet.format).toBe(1);
  expect(sheet.cases).toHaveLength(9);
  expect(sheet.totals.scope).toEqual({ cases: 4, unsigned: 0, before_scope: 0, outside_scope: 0, over_cap: 0 });
  expect(sheet.totals.leak).toEqual({ cases: 3, hits: 0 });
  expect(sheet.totals.clock).toEqual({ started: 2, met: 1, lapsed: 1, open: 0 });
  for (const c of sheet.cases.filter((x) => x.loop === "insider-inquiry")) {
    expect(c.scope!.seconds_to_scope).toBe(2 * 3600);
    expect(c.scope!.lookups).toBeGreaterThan(0);
  }
  for (const c of sheet.cases.filter((x) => x.loop === "deconfliction-check")) expect(c.leak!.checked).toBeGreaterThan(0);
  expect(logs.join("\n")).toContain("lookups before the scope 0, outside it 0");
  if (process.env.INSIDER_MONTH_REPORT === "1") console.log(`discipline ${JSON.stringify(sheet.totals)}`);
});

test("nothing an analyst saw names a storyline, a twin, a title or a variant key: every entry and blob of every case, what a model was sent included", () => {
  const tells = tellsOf(built.dir);
  for (const c of cases()) {
    const wb = Workbench.open(config.data_dir, { synthetic: true, store: config.cases.store, memory: config.memory.store, onError: () => {} });
    try { expect({ id: c.id, told: toldBy(wb.session(c.id), tells, ["a verdict or a plant word"]) }).toEqual({ id: c.id, told: [] }); } finally { wb.close(); }
  }
});
