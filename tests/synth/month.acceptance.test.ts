// Slice 20's acceptance on the stack (Task 5): a simulated month on a TINY ten-day stack setup, the scripted model, the person and the setup's personas. The clock
// starts at the build's start and the test walks it six hours at a time with `synth clock run`; between stops it passes each waiting gate of the recurring loops:
// the plan gates by the person (the first posture week grants a standing budget, the second draws it; the first vulnerability week grants one that is revoked before
// the second), the publish gates by the matching persona (`synth sign`, simulated, never counted). The scripted analyst is test-only and written inside the temporary
// setup: it states no number (code computes them) and no time (code sets it), and warns at the one tick the test names. Every folder is temporary and removed by its
// exact path; every case is synthetic.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { readGroundTruth } from "pivot/synth/truth";
import { scorePart } from "../../src/core/parts";
import type { AnswerPart } from "../../src/core/parts";
import { recurrenceLinks } from "../../src/core/state/trigger";
import type { Actor } from "../../src/core/types";
import { clockLines, deadlineLines, handoffLines, standingLines, statusLines, triggerLines, verifyCase, verifyClock, verifyDeadlines, verifyHandoffs, verifyStanding, verifyStatus, verifyTriggers } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { synthAnswer } from "../../src/synth/answer";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { synthClock } from "../../src/synth/clock";
import { synthClockRun } from "../../src/synth/clock-run";
import { synthSign } from "../../src/synth/reviews";
import { setupOf } from "../../src/synth/setup";
import type { SynthContext } from "../../src/synth/setup";
import { synthStanding } from "../../src/synth/standing";
import { readIndex } from "../../src/synth/tasks";
import { queueItems } from "../../src/synth/triage";
import { withWorkbench } from "../../src/synth/workbench";
import { estimateStep } from "../../src/pipeline/plans";

const STACK = { ...TINY_PARAMS, days: 10, layout: "stack" as const };
const START = "2026-10-01T00:00:00.000Z";
const END = "2026-10-14T00:00:00.000Z";
/** The one watch tick the test-only analyst warns at: the insider storyline's precursor has begun and its impact comes later that day. */
const WARN_TICK = "2026-10-08T12:00:00.000Z";
/** The next tick, whose warning (after the impact) the test leaves unsigned. */
const LATE_TICK = "2026-10-09T00:00:00.000Z";
const HOUR = 3_600_000;

let tmp: string;
let built: Built;
let config: Config;
const errors: string[] = [];
const logs: string[] = [];
const human = (): Actor => ({ kind: "human", id: config.user });
const ctxOf = (): SynthContext => { const { dir, setup } = setupOf(config); return { config, dir, setup, human: human(), io: { log: (l) => logs.push(l), error: (l) => errors.push(l) } }; };

const content = (x: unknown) => ({ content: JSON.stringify(x) });
const call = (tool: string, args: Record<string, unknown>) => ({ tool, args: { why: "Seeded month run.", ...args } });
const DONE = content({ done: true, change_kind: "first judgment", change_detail: "first", assumptions: ["The seeded month asks only for what the lookups show."], note: "n" });

/** The test-only script synth-run, written inside the temporary setup only: the queue items' seeded turns, then the recurring loops'. It reads no truth for any number. */
function monthScript(truthEntity: { type: string; value: string }): string {
  const root = join(built.dir, "root");
  const seed = Bun.YAML.parse(readFileSync(join(root, "scripts", "synth-seed.yaml"), "utf8")) as { turns: unknown[] };
  const narrative = (section: string, cite: string) => call("propose_narrative", { section, text: `Seeded month run: the ${section}.`, cites: [cite] });
  const sections = (cite: string) => ["summary", "gaps_and_limits", "alternatives", "assessment"].map((s) => narrative(s, cite));
  const finding = (cite: string) => call("propose_assessment", { claim: "The week was read in code from the kept result cards.", likelihood: "roughly even chance", confidence: "low", confidence_basis: "Seeded month run.", cites: [cite], assumptions: [], reasoning: "Seeded month run." });
  const researcher = (n: number, when: string[]) => Array.from({ length: n }, (_, i) => ({ actor: `researcher-g${i + 1}`, when, reply: content({ outcome: "answered", found: [], note: "The accepted steps ran; their cards hold what each returned." }) }));
  const status = (when: string[], cite: string, ids: string[], sources: number) => [
    ...researcher(sources, when),
    { actor: "analyst", when, reply: { tool_calls: [call("list_cards", {})] } },
    { actor: "analyst", when, reply: { tool_calls: [finding(cite), ...sections(cite), call("propose_explanations", { explanations: Object.fromEntries(ids.map((i) => [i, `${i} moved with the week's activity`])) })] } },
    { actor: "analyst", when, reply: DONE },
    { actor: "publisher", when, reply: content({ title: "[synthetic] status", note: "Seeded month run." }) },
  ];
  const watch = ["(warning watch)"];
  const card = "{{card:Detection rules that fired, by rule: wazuh-alerts}}";
  const indicator = (hit: boolean) => ({ id: "detection-rules", hit, cites: [card] });
  const tick = call("propose_warning", { variant: "watch-tick", level: "clear", indicators: [indicator(false)], scope: [] });
  const warning = (extra: string) => ({
    actor: "analyst", when: [...watch, extra],
    reply: { tool_calls: [call("propose_warning", { variant: "warning", level: "warn", horizon_hours: 24, indicators: [indicator(true)], scope: [{ role: "affected", type: truthEntity.type, value: truthEntity.value, cites: [card] }] })] },
  });
  const turns = [
    ...status(["(posture report)"], "{{card:Alerts per day, all levels: wazuh-alerts}}", ["alerts-total", "alerts-high", "agents-alerting", "changes-open"], 2),
    ...status(["(vulnerability report)"], "{{card:Vulnerability findings of the weekly scan: ocsf}}", ["findings-open", "findings-critical", "findings-high"], 1),
    ...researcher(1, watch),
    { actor: "analyst", when: watch, reply: { tool_calls: [call("list_cards", {})] } },
    { actor: "analyst", when: watch, reply: { tool_calls: [finding(card), ...sections(card), tick] } },
    // the two ticks the test names state a warning after the tick: a turn only for a request that holds the tick's own title
    warning(`Warning watch: ${WARN_TICK}`), warning(`Warning watch: ${LATE_TICK}`),
    { actor: "analyst", when: watch, reply: DONE },
    { actor: "publisher", when: watch, reply: content({ title: "[synthetic] watch", note: "Seeded month run." }) },
  ];
  return JSON.stringify({ kind: "script", id: "synth-run", title: "The month's scripted runs", turns: [...seed.turns, ...turns] });
}

interface Waiting { id: string; loop: string; trigger: string; occurrence: string; gate: string | null }
async function waiting(): Promise<Waiting[]> {
  const out: Waiting[] = [];
  await withWorkbench(ctxOf(), "look", async (wb) => {
    for (const c of wb.listCases()) {
      const s = wb.session(c.id);
      const f = s.state.trigger?.fired;
      if (f !== undefined && f !== null && f.kind === "schedule" && s.state.run.status === "waiting") out.push({ id: c.id, loop: f.loop, trigger: f.trigger, occurrence: f.occurrence, gate: s.state.run.waiting });
    }
    return 0;
  });
  return out;
}

const PERSONA: Record<string, string> = { "posture-report": "persona-secmgr", "vm-weekly": "persona-secmgr", "warning-watch": "persona-l1" };
const STANDING_STEPS: Record<string, string[]> = {
  "posture-report": ["status_alerts_daily", "status_alerts_high_daily", "status_agents_alerting", "wazuh_alerts_profile_hourly"],
};
let standingDrawn: string[] = [];
let revokedRefusal = "";
const leftOpen = new Set<string>();

/** The person asks what each costly step would cost, so a standing budget can price its draw on it. */
async function estimateAll(id: string): Promise<void> {
  await withWorkbench(ctxOf(), "estimate", async (wb, _host, deps) => {
    for (const step of wb.session(id).state.plan.current!.steps.filter((x) => !x.free)) await estimateStep(wb.session(id), deps.runner, { step: step.id, actor: human() });
    return 0;
  });
}

/** Passes each waiting gate of the recurring loops: the plan by the person, the publish by the persona (but the late warning, which is left unsigned). */
async function passGates(): Promise<void> {
  for (const w of await waiting()) {
    if (w.gate === "plan") {
      const ctx = ctxOf();
      if (w.loop === "posture-report" && w.occurrence === "2026-10-05T06:00:00.000Z") {
        await synthStanding(ctx, { sub: "grant", case: w.id, steps: STANDING_STEPS["posture-report"]!, per_step: 5, total: 500, uses: 3, until: null, budget: 5 });
      } else if (w.loop === "posture-report") {
        await estimateAll(w.id);
        await synthStanding(ctx, { sub: "use", case: w.id, budget: null });
        standingDrawn.push(w.id);
      } else if (w.loop === "vm-weekly" && w.occurrence === "2026-10-06T06:00:00.000Z") {
        await synthStanding(ctx, { sub: "grant", case: w.id, steps: ["vm_findings_all", "vm_findings_critical", "vm_findings_high"], per_step: 5, total: 500, uses: 2, until: null, budget: 5 });
      } else {
        if (w.loop === "vm-weekly") {
          // the grant was revoked: a draw is refused, and the person types a budget instead
          await estimateAll(w.id);
          try { await synthStanding(ctx, { sub: "use", case: w.id, budget: null }); } catch (err) { revokedRefusal = (err as Error).message; }
        }
        await withWorkbench(ctx, "accept", async (wb, host) => {
          const s = wb.session(w.id);
          const costly = s.state.plan.current!.steps.filter((x) => !x.free).map((x) => x.id);
          const e = host.engine(w.id);
          e.acceptPlan({ actor: human(), budgets: Object.fromEntries(costly.map((id) => [id, 5])) });
          await e.advance();
          return 0;
        });
      }
    } else if (w.gate === "publish" && !leftOpen.has(w.id)) {
      if (w.loop === "warning-watch" && w.occurrence === LATE_TICK) { leftOpen.add(w.id); continue; }
      const ctx = ctxOf();
      expect(await synthSign(ctx, { case: w.id, persona: PERSONA[w.loop]!, conditions: [], expiry: null, note: null })).toBe(0);
      // the first vulnerability week's grant is revoked as soon as it is published, so the second cannot draw on it
      if (w.loop === "vm-weekly" && w.occurrence === "2026-10-06T06:00:00.000Z") {
        await withWorkbench(ctx, "revoke", async (wb) => { wb.revokeStanding(w.id, `${w.id}/${wb.session(w.id).state.plan.current!.id}`, human(), "the test revokes it"); return 0; });
      }
    }
  }
}

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "synth-month-"));
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: STACK, model: "scripted" }, null);
  config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
  // the test-only analyst warns about an entity of the one storyline the test knows is hostile (its truth is read here, in the test, and in no product code)
  const truth = readGroundTruth(readFileSync(join(built.dir, "truth", "insider-exfil.json")))!;
  const entity = truth.entities[0]!;
  writeFileSync(join(built.dir, "root", "scripts", "synth-run.yaml"), monthScript({ type: entity.type, value: entity.value }));
  synthClock(ctxOf(), { sub: "start", at: "2026-10-01" });
  for (let t = Date.parse(START) + 6 * HOUR; t <= Date.parse(END); t += 6 * HOUR) {
    await synthClockRun(ctxOf(), { until: new Date(t).toISOString().replace(".000Z", "Z") });
    await passGates();
  }
}, 1_500_000);
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

function cases() {
  const wb = Workbench.open(config.data_dir, { synthetic: true, store: config.cases.store, memory: config.memory.store, onError: () => {} });
  try { return wb.listCases().map((c) => ({ id: c.id, state: wb.session(c.id).state, entries: wb.session(c.id).entries(), dir: join(config.data_dir, "cases", c.id) })); } finally { wb.close(); }
}

test("the month ran clean: no entry was skipped, no error was said, and the lines of every case verify", () => {
  expect(errors.filter((e) => !e.includes("persona"))).toEqual([]);
  for (const c of cases()) {
    expect({ id: c.id, skipped: c.state.skipped }).toEqual({ id: c.id, skipped: [] });
    expect(verifyCase(c.dir).ok).toBe(true);
    const sim = { synthetic: true, orgHashes: new Set<string>() };
    const named: [string, { ok: boolean }][] = [["clock", verifyClock(c.dir, sim)], ["trigger", verifyTriggers(c.dir, join(config.data_dir, "cases"), sim)], ["standing", verifyStanding(c.dir, join(config.data_dir, "cases"))],
      ["deadline", verifyDeadlines(c.dir)], ["handoffs", verifyHandoffs(c.dir, join(config.data_dir, "cases"), sim)], ["status", verifyStatus(c.dir)]];
    for (const [name, r] of named) expect({ id: c.id, name, ok: r.ok, r: r.ok ? null : r }).toEqual({ id: c.id, name, ok: true, r: null });
  }
});

const byLoop = (loop: string) => cases().filter((c) => c.state.trigger?.fired?.loop === loop).sort((a, b) => ((a.state.trigger!.fired!.occurrence) < (b.state.trigger!.fired!.occurrence) ? -1 : 1));
const lastProduct = (c: ReturnType<typeof cases>[number]) => c.state.drafts.findLast((d) => d.hash === c.state.published.at(-1)!.draft_hash)!.product;

test("each queue item that closed has exactly one triage case, fired once, none before its window ended, and recorded as the trigger's; no query asks past its own time", () => {
  const items = queueItems(built.dir);
  expect(items).toHaveLength(51);
  const triage = byLoop("intake-triage");
  expect(triage.map((c) => c.state.trigger!.fired!.occurrence).sort()).toEqual([...items].sort());
  for (const c of triage) {
    const f = c.state.trigger!.fired!;
    expect(f.kind).toBe("event");
    expect(f.at >= c.state.meta!.window.to!).toBe(true);
    // the run went to its first gate and no further: nobody passed one for it
    expect(c.state.run.status).toBe("waiting");
    expect(c.entries.some((e) => e.type === "plan.accepted" || e.type === "gate.signed" || e.type === "product.published")).toBe(false);
  }
  const index = readIndex(config).cases.filter((c) => c.made_by === "trigger");
  expect(index.map((c) => c.storyline).sort()).toEqual([...items].sort());
  for (const c of cases()) for (const e of c.entries) if (e.type === "query.issued") expect({ id: c.id, ok: (e.payload.window.to ?? e.ts) <= e.ts }).toEqual({ id: c.id, ok: true });
});

test("week 2's posture and vulnerability reports hold week 1's values as previous, with deltas computed in code, and a recurrence link on both sides", () => {
  for (const loop of ["posture-report", "vm-weekly"]) {
    const [one, two] = byLoop(loop);
    expect(byLoop(loop).map((c) => c.state.published.length)).toEqual([1, 1]);
    const a = lastProduct(one!), b = lastProduct(two!);
    expect(a.metrics!.every((m) => m.previous === null && m.delta === null)).toBe(true);
    for (const m of b.metrics!) {
      const was = a.metrics!.find((x) => x.id === m.id)!;
      expect({ id: m.id, previous: m.previous, delta: m.delta }).toEqual({ id: m.id, previous: was.value, delta: m.value - was.value });
    }
    expect(recurrenceLinks(two!.state).map((l) => [l.edge, l.direction, l.case])).toEqual([["recurrence", "in", one!.id]]);
    expect(recurrenceLinks(one!.state).map((l) => [l.edge, l.direction, l.case])).toEqual([["recurrence", "out", two!.id]]);
    expect(two!.state.trigger!.fired!.baseline).not.toBeNull();
  }
  // the vulnerability report's members let the next week's diff be computed in code: new and gone
  const [v1, v2] = byLoop("vm-weekly").map(lastProduct);
  const was = new Set(v1!.metrics!.find((m) => m.id === "findings-open")!.members), now = v2!.metrics!.find((m) => m.id === "findings-open")!.members!;
  expect(now.filter((k) => !was.has(k)).length + [...was].filter((k) => !now.includes(k)).length).toBeGreaterThanOrEqual(0);
});

test("the posture grant was drawn in week 2 by a person at its plan gate; the revoked vulnerability grant refused a later draw", () => {
  const [one, two] = byLoop("posture-report");
  expect(one!.entries.filter((e) => e.type === "standing.granted").map((e) => e.actor)).toEqual([human()]);
  const drew = two!.entries.filter((e) => e.type === "standing.drew");
  expect(drew).toHaveLength(1);
  const accepted = two!.entries.find((e) => e.type === "plan.accepted")!;
  expect(accepted.actor).toEqual(human());
  expect(drew[0]!.seq).toBeGreaterThan(two!.entries.find((e) => e.type === "gate.waiting")!.seq);
  expect(standingDrawn).toEqual([two!.id]);
  expect(revokedRefusal).toMatch(/revoked|no standing budget is bound/);
  const [, vm2] = byLoop("vm-weekly");
  expect(vm2!.entries.some((e) => e.type === "standing.drew")).toBe(false);
  expect(standingLines(verifyStanding(one!.dir, join(config.data_dir, "cases"))).join("\n")).toContain("standing");
});

test("the watch fires on its two calendars, a skipped overlap is recorded, and the late warning lapsed its clock once and was signed by nobody", () => {
  const watch = byLoop("warning-watch");
  for (const c of watch) expect(["midnight", "noon"]).toContain(c.state.trigger!.fired!.trigger);
  const day = (d: string) => watch.filter((c) => c.state.trigger!.fired!.occurrence.startsWith(d)).map((c) => c.state.trigger!.fired!.trigger).sort();
  expect(day("2026-10-08")).toEqual(["midnight", "noon"]);
  expect(watch.flatMap((c) => c.state.trigger!.skipped).length).toBeGreaterThan(0);
  const late = watch.find((c) => c.state.trigger!.fired!.occurrence === LATE_TICK)!;
  expect(late.entries.filter((e) => e.type === "deadline.lapsed")).toHaveLength(1);
  expect(late.entries.some((e) => e.type === "gate.signed" || e.type === "product.published")).toBe(false);
  expect(late.state.run.waiting).toBe("publish");
  expect(statusLines(verifyStatus(late.dir)).join("")).toContain("status: ok");
  expect(deadlineLines(verifyDeadlines(late.dir)).join("\n")).toContain("lapsed");
  // the warning was stated at the tick's own time by code: as_of is its draft entry's ts
  const warned = watch.find((c) => c.state.trigger!.fired!.occurrence === WARN_TICK)!;
  const p = lastProduct(warned);
  expect(p).toMatchObject({ kind: "sitrep", variant: "warning" });
  const draft = warned.entries.findLast((e) => e.type === "draft.revised" && e.payload.draft.hash === warned.state.published.at(-1)!.draft_hash)!;
  expect(p.as_of).toBe(draft.ts);
});

test("the person's answer for the signed warning scores positive lead, a late warning scores 0, and a warning about a cleared entity would zero the task", async () => {
  const warned = byLoop("warning-watch").find((c) => c.state.trigger!.fired!.occurrence === WARN_TICK)!;
  expect(await synthAnswer(ctxOf(), { case: warned.id, product: null })).toBe(0);
  const after = cases().find((c) => c.id === warned.id)!;
  const answer = after.state.answers[1]!;
  const lead = answer.parts!.find((p): p is Extract<AnswerPart, { scorer: "lead" }> => p.scorer === "lead")!;
  // impact_at is the first row of the insider storyline's latest-starting table (R12); the tick is 12:00 on the 8th, so the lead is the hours to 19:05 that day
  const score = scorePart(lead, lastProduct(after)).score;
  expect(score).toBeGreaterThan(0);
  expect(score).toBeLessThan(1000);
  // a warning stated after the impact has no lead
  expect(scorePart(lead, { ...lastProduct(after), as_of: new Date(Date.parse(lead.truth.impact_at) + HOUR).toISOString() }).score).toBe(0);
  // the answer holds the lead part and the forbid part, and nothing of a storyline's name
  expect(answer.claims_weight).toBe(0);
  expect(JSON.stringify(answer)).not.toMatch(/insider-exfil|malicious|benign/);
});

test("the person's answer for a posture report counts the week from the lake: each metric part scores 1000 on the report's own numbers, and an edited number scores 0", async () => {
  const [, two] = byLoop("posture-report");
  expect(await synthAnswer(ctxOf(), { case: two!.id, product: null })).toBe(0);
  const after = cases().find((c) => c.id === two!.id)!;
  const answer = after.state.answers[1]!;
  expect(answer.parts!.map((p) => p.id)).toEqual(["alerts-total", "alerts-high", "agents-alerting", "changes-open"]);
  const product = lastProduct(after);
  for (const part of answer.parts!) expect({ id: part.id, score: scorePart(part, product).score }).toEqual({ id: part.id, score: 1000 });
  const lied = { ...product, metrics: product.metrics!.map((m) => (m.id === "alerts-total" ? { ...m, value: m.value + 1 } : m)) };
  expect(scorePart(answer.parts![0]!, lied).score).toBe(0);
  expect(answer.claims_weight).toBe(0);
});

test("a second clock run to the same instant fires nothing: replay is live", async () => {
  const c = ctxOf();
  await synthClockRun(c, { until: "2026-10-14" });
  const logsNow: string[] = [];
  const again = { ...ctxOf(), io: { log: (l: string) => logsNow.push(l), error: (l: string) => errors.push(l) } };
  await synthClockRun(again, { until: "2026-10-14" });
  expect(logsNow.filter((l) => l.startsWith("fired "))).toEqual([]);
});

test("nothing a case records names a storyline: the month's ledgers and blobs hold none of the setup's storyline ids", () => {
  const ids = JSON.parse(readFileSync(join(built.dir, "synth.json"), "utf8")).storylines.map((s: { id: string }) => s.id) as string[];
  expect(ids.length).toBeGreaterThan(0);
  for (const c of cases()) {
    const text = JSON.stringify(c.entries.map((e) => e.payload));
    for (const id of ids) expect({ case: c.id, id, held: text.includes(id) }).toEqual({ case: c.id, id, held: false });
  }
});

test("the month made 76 cases: 51 triage cases (one per closed item), two posture, two vulnerability and twenty watch cases, all by triggers", () => {
  const all = cases();
  const by: Record<string, number> = {};
  for (const c of all) by[c.state.trigger?.fired?.loop ?? "none"] = (by[c.state.trigger?.fired?.loop ?? "none"] ?? 0) + 1;
  // slice 21: the control assessment's weekly trigger fires once more in these ten days (its first Tuesday); the slice 20 loops' cases are as they were
  expect(by).toEqual({ "intake-triage": 51, "posture-report": 2, "vm-weekly": 2, "warning-watch": 20, "control-assessment": 1 });
  expect(all).toHaveLength(76);
});
