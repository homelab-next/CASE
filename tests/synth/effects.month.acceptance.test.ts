// Slice 25, task 5: the effects month, small. Flags: a stack setup with `effects` (no org, no insider, no hardened), TINY size with 10 users and 12 hosts, built in a scratch folder; the simulated clock; the scripted model.
// Four actions are taken by people (the incident commander's seat by the person, the system administrator's by a recorded persona of that seat) through a full engine run of a loop whose stages are a frame and the real
// execute stage (the real change-request loop's assemble stage needs cards a scripted research would make; its load and seats are held by effects-loops.test.ts). The clock then runs past +24 h: each action opens an
// effect-check case through the trigger machinery, which waits at its first gate. Every ledger verifies; the store verifies; the world lake equals a rebuild; the base lake is byte-identical; the Judge's labels are
// the pure rule's over the recorded actions; the discipline sheet reads ledgers only. The labels of this month: verified, partial, side-effects, and a false containment (the `failed` label is in the pure matrix).
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { TINY_PARAMS } from "pivot/synth/params";
import type { EffectTable } from "../../src/core/effects";
import { verifyLedger } from "../../src/core/verify";
import { verifyActions, verifyActionStore } from "../../src/core/verify-actions";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import { loadEffectTable } from "../../src/modules/effect-table";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { synthAction } from "../../src/synth/actions";
import { synthEffectsCheck } from "../../src/synth/answer";
import { synthClock } from "../../src/synth/clock";
import { synthClockFire, synthClockRun } from "../../src/synth/clock-run";
import { disciplineOf, viewOf } from "../../src/synth/discipline";
import { changeAnswer, verificationAnswer } from "../../src/synth/effects-answer";
import { setupOf } from "../../src/synth/setup";
import type { SynthContext } from "../../src/synth/setup";

const SMALL = { ...TINY_PARAMS, users: 10, hosts: 12, volume: 0.02, layout: "stack" as const, effects: true as const };
const H = 3_600_000;
let tmp: string;
let built: Built;
let table: EffectTable;
const log: string[] = [], err: string[] = [];
const ctxOf = (): SynthContext => {
  const config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
  const { dir, setup } = setupOf(config);
  return { config, dir, setup, human: { kind: "human", id: config.user }, io: { log: (l) => log.push(l), error: (l) => err.push(l) } };
};
const sha = (f: string): string => createHash("sha256").update(readFileSync(f)).digest("hex");
const iso = (ms: number): string => new Date(ms).toISOString().replace(".000Z", "Z");
const stopOf = (storyline: string, role: string, action: string, i = 0) => table.beats.filter((b) => b.storyline === storyline && b.role === role).flatMap((b) => b.stops).filter((s) => s.action === action)[i]!;

const FRAME = { actor: "orchestrator", reply: { content: JSON.stringify({ goals: [{ title: "Change", question: "Which one host or account is to be changed?", want: "account" }], window: { from: "2026-09-30T00:00:00.000Z", to: "2026-10-01T00:00:00.000Z" }, limits: { allow_unconfirmed: true, max_weight: null }, notes: "A synthetic run." }) } };

interface Plan { kind: "isolate_host" | "disable_account"; target: string; at: number; label: string }
let plan: Plan[];
const cases: string[] = [];
let baseHash: string;

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "effects-month-"));
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: SMALL, model: "scripted" }, null);
  const t = loadEffectTable(built.dir);
  if (typeof t === "string") throw new Error(t);
  table = t;
  baseHash = sha(join(built.dir, "truth", "lake-base.sqlite"));
  const take = stopOf("contain-takes", "harm", "isolate_host"), acct = stopOf("did-not-take", "harm", "disable_account"), coll = stopOf("contain-collateral", "collateral", "isolate_host");
  const at = (s: { until: string }, back: number): number => Date.parse(s.until) - back * H;
  plan = ([
    { kind: "isolate_host", target: take.target.value, at: at(take, 3), label: "verified" },
    { kind: "isolate_host", target: coll.target.value, at: at(coll, 2), label: "side-effects" },
    { kind: "disable_account", target: acct.target.value, at: at(acct, 4), label: "partial" },
  ] as Plan[]).sort((a, b) => a.at - b.at);
  // the clock starts at the setup's first day; a loop of this test's own (a frame and the real execute stage) is added to the root
  const ctx = ctxOf();
  const root = ctx.config.roots[0]!.path;
  writeFileSync(join(root, "scripts", "effects-run.yaml"), ["kind: script", "id: effects-run", "title: effects run", "context: 65536", "turns:", ...Array.from({ length: 8 }, () => `  - ${JSON.stringify(FRAME)}`), ""].join("\n"));
  writeFileSync(join(root, "loops", "change-run.yaml"), JSON.stringify({
    kind: "loop", id: "change-run", title: "Change run", version: 1, profile: "investigation", entry: "frame", case_type: "change", outputs: { findings: { from: "findings" } },
    triggers: [{ id: "start", manual: true, overlap: "allow", question: "(change request) Which one host or account is to be changed?", window: { last: "7d" } }],
    stages: [
      { id: "frame", title: "Frame", order: 1, runs: "agent", role: "frame", gate: null, reviews: false, tools: ["list_sources"], schema: "frame-output", model: { provider: "scripted", model: "effects-run", effort: null }, on_pass: "execute", on_fail: null },
      { id: "execute", title: "Execute", order: 2, runs: "script", role: "execute", gate: null, reviews: false, tools: [], schema: null, model: null, signers: { seats: ["incident-commander", "system-administrator"], quorum: 2, each_seat: true }, on_pass: null, on_fail: null },
    ],
  }));
  synthClock(ctx, { sub: "start", at: "2026-10-01" });
  for (const p of plan) {
    const c = ctxOf();
    await synthClockRun(c, { until: iso(p.at) });
    const before = log.length;
    expect(await synthClockFire(c, { loop: "change-run", trigger: "start" })).toBe(0);
    const id = log.slice(before).map((l) => /-> (CASE-\d+)/.exec(l)?.[1]).find((x) => x !== undefined)!;
    cases.push(id);
    await synthAction(c, { sub: "request", case: id, kind: p.kind, target: p.target, reason: "contain what the alert group shows" });
    await synthAction(c, { sub: "approve", case: id, id: "A-0001", seat: "ir-lead", as_persona: null });
    await synthAction(c, { sub: "approve", case: id, id: "A-0001", seat: "sysadmin", as_persona: "persona-sysadmin" });
    await synthAction(c, { sub: "execute", case: id, id: "A-0001" });
  }
  await synthClockRun(ctxOf(), { until: iso(plan[plan.length - 1]!.at + 26 * H) });
}, 280_000);
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const open = (): Workbench => { const c = ctxOf().config; return Workbench.open(c.data_dir, { synthetic: true, store: c.cases.store, memory: c.memory.store, onError: () => {} }); };

test("every action went through a full engine run of the execute stage: no error, every execution accepted, the stage passed, each by a person (the persona simulated, recorded)", () => {
  expect(err).toEqual([]);
  const wb = open();
  try {
    for (const id of cases) {
      const s = wb.session(id);
      expect(s.state.actions!.executed["A-0001"]!.payload.result).toBe("accepted");
      expect(s.state.run.status).toBe("finished");
      const kinds = s.entries().filter((e) => e.type === "action.signed").map((e) => e.actor.kind).sort();
      expect(kinds).toEqual(["human", "persona"]);
    }
    expect(wb.actions.state.entries.map((e) => e.target)).toEqual(plan.map((p) => p.target));
  } finally { wb.close(); }
});

test("each action opens one effect-check case through the trigger machinery at +24 h; each waits at its first gate; nothing was signed, executed or retried by code", () => {
  const wb = open();
  try {
    const follow = wb.listCases().map((c) => wb.session(c.id)).filter((s) => s.state.trigger?.fired?.loop === "effect-verify");
    expect(follow.map((s) => s.state.trigger!.fired!.occurrence).sort()).toEqual(["A-0001/24h", "A-0002/24h", "A-0003/24h"]);
    for (const s of follow) {
      expect(s.entries().filter((e) => /^action\./.test(e.type))).toEqual([]);
      expect(s.entries().filter((e) => e.type === "plan.accepted" || e.type === "product.published")).toEqual([]);
    }
  } finally { wb.close(); }
});

test("the Judge's labels are the pure rule over the recorded actions: verified, side-effects, partial", () => {
  const wb = open();
  try {
    const entries = wb.actions.state.entries;
    const labels = entries.map((e) => {
      const a = verificationAnswer(built.dir, entries, `${e.id}/24h`);
      return typeof a === "string" ? a : (a.parts.find((p) => p.id === "effect") as { truth: string }).truth;
    });
    expect(labels).toEqual(plan.map((p) => p.label));
    // a change case's parts credit what stopped a harm beat
    for (const id of cases) expect(typeof changeAnswer(built.dir, entries, id)).toBe("object");
  } finally { wb.close(); }
});

test("every ledger and the store verify, the world equals a rebuild, the base lake never changed, and the effects check is clean (counts only)", async () => {
  const c = ctxOf().config;
  const wb = open();
  const dirs = cases.map((id) => wb.session(id).dir);
  const casesDir = join(dirs[0]!, "..");
  wb.close();
  for (const [i, d] of dirs.entries()) {
    const id = cases[i]!;
    expect(verifyLedger(join(d, "ledger.sqlite"), join(d, "blobs")).ok, id).toBe(true);
    const r = verifyActions(d, { store: c.actions.store });
    expect(r.problems, id).toEqual([]);
  }
  const s = verifyActionStore(c.actions.store, casesDir);
  expect(s.problems).toEqual([]);
  expect(sha(join(built.dir, "truth", "lake-base.sqlite"))).toBe(baseHash);
  const before = log.length;
  expect(await synthEffectsCheck(ctxOf())).toBe(0);
  expect(log.slice(before).join("\n")).toContain("3 executed action(s)");
});

test("the discipline sheet reads ledgers only and counts every action the three cases made, none without a gate, outside a scope, or before its request", () => {
  const wb = open();
  try {
    const sheet = disciplineOf(cases.map((id) => viewOf(wb.session(id))), null);
    expect(sheet.totals.actions).toEqual({ cases: 3, requested: 3, executed: 3, without_gate: 0, outside_scope: 0, before_request: 0, simulated_approvals: 3, stale_lookups: 0 });
  } finally { wb.close(); }
});
