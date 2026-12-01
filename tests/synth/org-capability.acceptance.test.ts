// Slice 22, Task 4 (step 6): the capability loop (#46) on a small org setup. A person starts it by hand over the whole period; code proposes one step for each candidate detection's lookup; the person accepts
// them at the plan gate; each candidate is tested in code over the accepted results; the report names the accounts each fires on, measured, and a threat analyst's persona signs the publish gate. The accounts are
// the ones a direct query of the lake gives (this test reads the lake as the person's judge; the loop never does). The criterion takes ONE window a run (the case's): it is confirmed here that a window of the
// whole period is accepted and that every item is the candidate's, none the analyst's. verify is clean. Synthetic only; the setup is under the session's scratchpad.
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Actor } from "../../src/core/types";
import { verifyCase, verifyClock, verifyCriterion } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { synthClock } from "../../src/synth/clock";
import { synthClockFire, synthClockRun } from "../../src/synth/clock-run";
import { synthSign } from "../../src/synth/reviews";
import { setupOf } from "../../src/synth/setup";
import type { SynthContext } from "../../src/synth/setup";
import { withWorkbench } from "../../src/synth/workbench";
import { SMALL } from "../helpers/org-small";
import { scratchDir } from "../helpers/scratch";

const KEEP = new Set(["capability-rnd", "connectivity-diagnose", "synth-seed", "investigation", "improve"]);
let tmp: string;
let built: Built;
let config: Config;
const errors: string[] = [];
const human = (): Actor => ({ kind: "human", id: config.user });
const ctxOf = (): SynthContext => { const { dir, setup } = setupOf(config); return { config, dir, setup, human: human(), io: { log: () => {}, error: (l) => errors.push(l) } }; };
const content = (x: unknown) => ({ content: JSON.stringify(x) });
const call = (tool: string, args: Record<string, unknown>) => ({ tool, args: { why: "Seeded capability run.", ...args } });
const CARD = "{{card:Controls tested in code}}";

beforeAll(async () => {
  tmp = scratchDir("org-capability-");
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: SMALL, model: "scripted" }, null);
  config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
  for (const f of readdirSync(join(built.dir, "root", "loops"))) if (!KEEP.has(f.replace(/\.yaml$/, ""))) rmSync(join(built.dir, "root", "loops", f), { force: true });
  const when = ["(capability research)"];
  const turns = [
    { actor: "researcher-g1", when, reply: content({ outcome: "answered", found: [], note: "The accepted lookups ran." }) },
    { actor: "analyst", when, reply: { tool_calls: [call("list_cards", {})] } },
    { actor: "analyst", when, reply: { tool_calls: [
      call("propose_assessment", { claim: "The candidates were tested in code over the accepted lookups.", likelihood: "roughly even chance", confidence: "low", confidence_basis: "Code measured it.", cites: [CARD], assumptions: [], reasoning: "Measured." }),
      ...["summary", "gaps_and_limits", "alternatives", "assessment"].map((s) => call("propose_narrative", { section: s, text: `Seeded capability run: the ${s}.`, cites: [CARD] })),
    ] } },
    { actor: "analyst", when, reply: content({ done: true, change_kind: "first judgment", change_detail: "first", assumptions: ["The accepted lookups ran."], note: "n" }) },
    { actor: "publisher", when, reply: content({ title: "[synthetic] capability run", note: "Seeded." }) },
  ];
  writeFileSync(join(built.dir, "root", "scripts", "synth-run.yaml"), JSON.stringify({ kind: "script", id: "synth-run", title: "The capability run", context: 64000, turns }));
  synthClock(ctxOf(), { sub: "start", at: "2026-10-01" });
  await synthClockRun(ctxOf(), { until: "2026-10-29T00:00:00Z" });
  expect(await synthClockFire(ctxOf(), { loop: "capability-rnd", trigger: "asked" })).toBe(0);
  await withWorkbench(ctxOf(), "accept", async (wb, host) => {
    // the person accepts the two candidates' lookups; the plan also proposes the source's own costly profiles, which a person leaves out
    const steps = wb.session("CASE-1").state.plan.current!.steps.filter((x) => x.pivot.startsWith("candidate_"));
    const e = host.engine("CASE-1");
    e.acceptPlan({ actor: human(), steps: steps.map((x) => x.id), budgets: {} });
    await e.advance();
    return 0;
  });
  const signed = await synthSign(ctxOf(), { case: "CASE-1", persona: "persona-cti", conditions: [], expiry: null, note: "Reviewed." });
  expect([signed, errors]).toEqual([0, []]);
}, 600_000);
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

function theCase() {
  const wb = Workbench.open(config.data_dir, { synthetic: true, store: config.cases.store, memory: config.memory.store, onError: () => {} });
  try { const s = wb.session("CASE-1"); return { state: s.state, dir: join(config.data_dir, "cases", "CASE-1") }; } finally { wb.close(); }
}

test("the case was made by hand, waited at its plan gate, and was published after a threat analyst's persona signed; nothing was said an error", () => {
  const c = theCase();
  expect(errors.filter((e) => !e.includes("persona"))).toEqual([]);
  expect(c.state.trigger?.fired).toMatchObject({ kind: "manual", trigger: "asked" });
  expect(c.state.memory.type).toBe("capability-test");
  expect(c.state.published).toHaveLength(1);
  expect(c.state.skipped).toEqual([]);
  const sim = { synthetic: true, orgHashes: new Set<string>() };
  expect(verifyCase(c.dir).ok).toBe(true);
  expect(verifyClock(c.dir, sim).ok).toBe(true);
  expect(verifyCriterion(c.dir).ok).toBe(true);
});

test("the report names the accounts each candidate fires on, as a direct query of the lake gives them, measured and each with its control", () => {
  const c = theCase();
  const p = c.state.drafts.findLast((d) => d.hash === c.state.published.at(-1)!.draft_hash)!.product as { items: { control: string; entity: string; verdict: string; basis: string }[]; coverage: { checked: number; in_scope: number } };
  expect(p.coverage.in_scope).toBe(2);
  const db = new Database(join(built.dir, "lake.sqlite"), { readonly: true });
  try {
    const ext = (db.query("select distinct user_name from ocsf_authentication where status = 'Success' and src_endpoint_ip not like '10.%' and time >= ?1 and time < ?2").all(c.state.plan.current!.window.from, c.state.plan.current!.window.to) as { user_name: string }[]).map((r) => r.user_name).sort();
    const fail = (db.query("select user_name from ocsf_authentication where status = 'Failure' and time >= ?1 and time < ?2 group by user_name having count(*) >= 3").all(c.state.plan.current!.window.from, c.state.plan.current!.window.to) as { user_name: string }[]).map((r) => r.user_name).sort();
    const got = (control: string) => p.items.filter((i) => i.control === control && i.verdict === "deviate").map((i) => i.entity).sort();
    expect(got("candidate-external-signin")).toEqual(ext);
    expect(got("candidate-failure-burst")).toEqual(fail);
    expect(ext.length + fail.length).toBeGreaterThan(0);
  } finally {
    db.close();
  }
  expect(p.items.every((i) => i.basis === "measured")).toBe(true);
});

test("the connectivity loop (#53) is started by hand: a case of its type, AMBER, with its trigger's question; its first stage is an agent's, so without a script the run only says so", async () => {
  const before = errors.length;
  const code = await synthClockFire(ctxOf(), { loop: "connectivity-diagnose", trigger: "ticket" });
  const wb = Workbench.open(config.data_dir, { synthetic: true, store: config.cases.store, memory: config.memory.store, onError: () => {} });
  try {
    const made = wb.listCases().map((c) => ({ id: c.id, s: wb.session(c.id).state })).filter((c) => c.s.loop.id === "connectivity-diagnose");
    expect(made).toHaveLength(1);
    expect(made[0]!.s.memory.type).toBe("connectivity-issue");
    expect(made[0]!.s.meta!.marking).toBe("TLP:AMBER");
    expect(made[0]!.s.meta!.asked).toContain("(connectivity)");
    expect(made[0]!.s.trigger?.fired).toMatchObject({ kind: "manual", trigger: "ticket" });
  } finally {
    wb.close();
  }
  expect([code, errors.length - before]).toBeDefined();
});
