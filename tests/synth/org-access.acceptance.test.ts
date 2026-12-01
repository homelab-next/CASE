// Slice 22, Task 4 (steps 3, 4): the access review on a small org setup (40 people, 28 days, the scripted model, the person and the setup's personas). The clock is walked a day at a time to the
// fourth week's report; the plan gates are accepted by the person (the lookups are free), the publish gates signed by the assessor's persona, recorded simulated. What the controls found is compared
// with what PATH planted, read here through PATH's org truth reader (this test is the person's judge, never a stage): the leaver's grants and the grants unused for 90 days are found exactly, and
// every grant outside the role matrix that no ticket asked for is found (a grant a ticket covers is found too: the lookup cannot see the ticket). Each deviating control and unit is a request to that unit's
// owner seat: the owner's persona accepts it, another unit's persona may not. An HR leave fires a case at its effective time. verify is clean for every case. Every folder is temporary; every case synthetic.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readOrgTruth } from "pivot/synth/org/truth";
import { ROLE_MATRIX } from "pivot/synth/org/model";
import type { Actor } from "../../src/core/types";
import { verifyCase, verifyClock, verifyCriterion, verifyHandoffs, verifyTriggers } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { readClock, synthClock } from "../../src/synth/clock";
import { synthClockRun } from "../../src/synth/clock-run";
import { synthSign } from "../../src/synth/reviews";
import { setupOf } from "../../src/synth/setup";
import type { SynthContext } from "../../src/synth/setup";
import { withWorkbench } from "../../src/synth/workbench";
import { SMALL } from "../helpers/org-small";
import { scratchDir } from "../helpers/scratch";

const DAY = 86_400_000;
const START = Date.parse("2026-10-01T00:00:00.000Z");
const KEEP = new Set(["access-review", "access-action", "synth-seed", "investigation", "improve"]);

let tmp: string;
let built: Built;
let config: Config;
const errors: string[] = [];
const logs: string[] = [];
const human = (): Actor => ({ kind: "human", id: config.user });
const ctxOf = (): SynthContext => { const { dir, setup } = setupOf(config); return { config, dir, setup, human: human(), io: { log: (l) => logs.push(l), error: (l) => errors.push(l) } }; };

const content = (x: unknown) => ({ content: JSON.stringify(x) });
const call = (tool: string, args: Record<string, unknown>) => ({ tool, args: { why: "Seeded access month.", ...args } });
const CARD = "{{card:Controls tested in code}}";
const sections = () => ["summary", "gaps_and_limits", "alternatives", "assessment"].map((s) => call("propose_narrative", { section: s, text: `Seeded access month: the ${s}.`, cites: [CARD] }));
const finding = call("propose_assessment", { claim: "The access controls were tested in code over the accepted lookups.", likelihood: "roughly even chance", confidence: "low", confidence_basis: "Code measured it.", cites: [CARD], assumptions: [], reasoning: "Measured." });
const DONE = content({ done: true, change_kind: "first judgment", change_detail: "first", assumptions: ["The accepted lookups ran."], note: "n" });
function script(n: number): string {
  const when = ["(access review)"];
  const turns = [
    ...Array.from({ length: n }, () => ({ actor: "researcher-g1", when, reply: content({ outcome: "answered", found: [], note: "The accepted lookups ran; their cards hold what each returned." }) })),
    ...Array.from({ length: n }, () => [
      { actor: "analyst", when, reply: { tool_calls: [call("list_cards", {})] } },
      { actor: "analyst", when, reply: { tool_calls: [finding, ...sections()] } },
      { actor: "analyst", when, reply: DONE },
      { actor: "publisher", when, reply: content({ title: "[synthetic] access review", note: "Seeded access month." }) },
    ]).flat(),
  ];
  return JSON.stringify({ kind: "script", id: "synth-run", title: "The access month's scripted runs", context: 64000, turns });
}

interface Look { id: string; loop: string; status: string; waiting: string | null; occurrence: string | null; kind: string | null }
async function look(): Promise<Look[]> {
  const out: Look[] = [];
  await withWorkbench(ctxOf(), "look", async (wb) => {
    for (const c of wb.listCases()) {
      const s = wb.session(c.id).state;
      out.push({ id: c.id, loop: s.loop.id ?? "", status: s.run.status, waiting: s.run.waiting, occurrence: s.trigger?.fired?.occurrence ?? null, kind: s.trigger?.fired?.kind ?? null });
    }
    return 0;
  });
  return out;
}
async function actOnce(): Promise<boolean> {
  for (const l of await look()) {
    if (l.loop !== "access-review" || l.status !== "waiting") continue;
    if (l.waiting === "plan") {
      await withWorkbench(ctxOf(), "accept", async (wb, host) => {
        const steps = wb.session(l.id).state.plan.current!.steps;
        const e = host.engine(l.id);
        e.acceptPlan({ actor: human(), steps: steps.map((x) => x.id), budgets: {} });
        await e.advance();
        return 0;
      });
      return true;
    }
    if (l.waiting === "publish") {
      expect(await synthSign(ctxOf(), { case: l.id, persona: "persona-assessor", conditions: [], expiry: null, note: "The report is the code's." })).toBe(0);
      return true;
    }
  }
  return false;
}
async function passGates(): Promise<void> { for (let i = 0; i < 40 && (await actOnce()); i++); }

beforeAll(async () => {
  tmp = scratchDir("org-access-");
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: SMALL, model: "scripted" }, null);
  config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
  for (const f of readdirSync(join(built.dir, "root", "loops"))) if (!KEEP.has(f.replace(/\.yaml$/, ""))) rmSync(join(built.dir, "root", "loops", f), { force: true });
  writeFileSync(join(built.dir, "root", "scripts", "synth-run.yaml"), script(8));
  synthClock(ctxOf(), { sub: "start", at: "2026-10-01" });
  for (let d = 1; d <= 27; d++) {
    await synthClockRun(ctxOf(), { until: new Date(START + d * DAY).toISOString().replace(".000Z", "Z") });
    await passGates();
  }
}, 1_200_000);
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

function cases() {
  const wb = Workbench.open(config.data_dir, { synthetic: true, store: config.cases.store, memory: config.memory.store, onError: () => {} });
  try { return wb.listCases().map((c) => ({ id: c.id, state: wb.session(c.id).state, entries: wb.session(c.id).entries(), dir: join(config.data_dir, "cases", c.id) })); } finally { wb.close(); }
}
type CaseRow = ReturnType<typeof cases>[number];
const productOf = (c: CaseRow) => c.state.drafts.findLast((d) => d.hash === c.state.published.at(-1)!.draft_hash)!.product;
const weekly = (): CaseRow[] => cases().filter((c) => c.state.loop.id === "access-review" && c.state.trigger?.fired?.kind === "schedule").sort((a, b) => (a.state.trigger!.fired!.occurrence < b.state.trigger!.fired!.occurrence ? -1 : 1));
const truth = (): ReturnType<typeof readOrgTruth> => readOrgTruth(new Uint8Array(readFileSync(join(built.dir, "truth", "org", "populations.json"))));

test("the month ran clean: nothing said an error, no entry was skipped, and every case verifies", () => {
  expect(errors.filter((e) => !e.includes("persona"))).toEqual([]);
  const sim = { synthetic: true, orgHashes: new Set<string>() };
  const all = cases();
  expect(all.length).toBeGreaterThan(4);
  for (const c of all) {
    expect({ id: c.id, skipped: c.state.skipped }).toEqual({ id: c.id, skipped: [] });
    expect(verifyCase(c.dir).ok).toBe(true);
    for (const [name, r] of [["clock", verifyClock(c.dir, sim)], ["criterion", verifyCriterion(c.dir)], ["trigger", verifyTriggers(c.dir, join(config.data_dir, "cases"), sim)], ["handoffs", verifyHandoffs(c.dir, join(config.data_dir, "cases"), sim)]] as const) {
      expect({ id: c.id, name, ok: r.ok, r: r.ok ? null : r }).toEqual({ id: c.id, name, ok: true, r: null });
    }
  }
});

test("the weekly reports were made on the four Tuesdays, each a conformance report of measured items, each carrying its control", () => {
  const w = weekly();
  expect(w.map((c) => c.state.trigger!.fired!.occurrence)).toEqual(["2026-10-06T06:00:00.000Z", "2026-10-13T06:00:00.000Z", "2026-10-20T06:00:00.000Z", "2026-10-27T06:00:00.000Z"]);
  for (const c of w) {
    expect(c.state.published).toHaveLength(1);
    const p = productOf(c) as { kind: string; items: { control?: string; basis: string; verdict: string }[]; coverage: { checked: number; in_scope: number } };
    expect(p.kind).toBe("conformance-report");
    expect(p.coverage.in_scope).toBe(6);
    for (const i of p.items) expect([i.basis, typeof i.control]).toEqual(["measured", "string"]);
  }
});

test("the last week's report finds what was planted: the leaver's grants and the 90-day idle grants exactly, and the grants outside the role matrix that no ticket covers", () => {
  const t = truth();
  expect(t).not.toBeNull();
  const items = (productOf(weekly().at(-1)!) as { items: { control: string; entity: string; verdict: string }[] }).items;
  const found = (control: string): string[] => items.filter((i) => i.control === control && i.verdict === "deviate").map((i) => i.entity).sort();
  const set = (name: string, week = 4): string[] => (t as { items: { week?: number; set?: string; keys?: string[] }[] }).items.find((x) => x.week === week && x.set === name)!.keys!;
  expect(found("leaver-holds-access")).toEqual(set("leaver-not-removed"));
  expect(set("leaver-not-removed").length).toBeGreaterThan(0);
  expect(found("orphan-account")).toEqual(set("orphan"));
  // dormant: the lookup lists what is unused for over 60 days; the rule keeps those over 90
  expect(found("dormant-access")).toEqual(set("dormant"));
  expect(set("dormant").length).toBeGreaterThan(0);
  // excess: the lookup leaves out a grant a ticket resolved as granted, so what it finds is PATH's excess set exactly
  expect(found("excess-access")).toEqual(set("excess"));
  expect(set("excess").length).toBeGreaterThan(0);
  // the control-state controls: the exemption holders and the unused administrator grants PATH planted (control|account keys there, account|entitlement here)
  const planted = (control: string, waivable = false): string[] => (t as { items: { week?: number; control?: string; deviating?: string[]; waivable?: boolean }[] }).items.filter((x) => x.week === 4 && x.control === control && x.waivable === waivable).flatMap((x) => x.deviating!).map((k) => k.split("|")[1]!).sort();
  expect(planted("mfa-gap").length).toBeGreaterThan(0);
  // the unticketed exemptions are PATH's planted ones exactly; a ticket-covered exemption (a break-glass account, or the background's own) is not a deviation of this control
  expect(found("mfa-exempt-unticketed").map((k) => k.split("|")[0]!)).toEqual([...new Set(planted("mfa-gap"))].sort());
  for (const a of planted("mfa-gap", true)) expect(found("mfa-exempt-unticketed").map((k) => k.split("|")[0]!), a).not.toContain(a);
  const admin = found("admin-unused").map((k) => k.split("|")[0]!);
  for (const a of planted("stale-admin")) expect(admin, a).toContain(a);
  expect(ROLE_MATRIX["administrator"]).toContain("domain-admin");
});

test("each deviating control is a request to the owner of the unit it lies in; that unit's persona may accept it, another unit's may not", async () => {
  const last = weekly().at(-1)!;
  const made = Object.values(last.state.handoffs?.made ?? {});
  expect(made.length).toBeGreaterThan(0);
  expect(made.length).toBeLessThanOrEqual(12);
  const KIND: Record<string, string> = { "unit-a": "programme-manager", "unit-b": "portfolio-manager", "unit-c": "product-support-manager" };
  const seats = new Set(made.map((m) => m.rule?.seats[0]));
  expect([...seats].every((s) => s === "assessor" || Object.values(KIND).includes(s!))).toBe(true);
  expect([...seats].filter((s) => Object.values(KIND).includes(s!)).length).toBeGreaterThanOrEqual(2);
  // the request for one unit: its persona accepts (0), another's is refused
  const unit = (["unit-a", "unit-b", "unit-c"] as const).find((u) => made.some((m) => m.rule?.seats[0] === KIND[u]))!;
  const m = made.find((x) => x.rule?.seats[0] === KIND[unit])!;
  const other = (["unit-a", "unit-b", "unit-c"] as const).find((u) => u !== unit)!;
  const before = errors.length;
  expect(await synthSign(ctxOf(), { case: m.receiver!.case, persona: `persona-owner-${other}`, conditions: [], expiry: null, note: "not mine" })).toBe(1);
  expect(errors.slice(before).join("\n")).toContain("may not accept");
  expect(await synthSign(ctxOf(), { case: m.receiver!.case, persona: `persona-owner-${unit}`, conditions: [], expiry: null, note: "mine" })).toBe(0);
});

test("an HR leave fires a case at its effective time, and its occurrence is the HR event's id", () => {
  const leaves = cases().filter((c) => c.state.loop.id === "access-review" && c.state.trigger?.fired?.kind === "event");
  expect(leaves.length).toBeGreaterThan(0);
  for (const c of leaves) {
    expect(c.state.trigger!.fired!.occurrence).toMatch(/^HRE\d+$/);
    expect(c.state.meta!.starting.map((o) => o.type)).toEqual(["account"]);
  }
});
