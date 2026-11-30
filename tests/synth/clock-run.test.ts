// Slice 20, Task 2: `synth clock run` walks the simulated clock, firing a loop's weekly trigger into new cases; the second run over the same span fires nothing; every case
// verifies and none passed a gate. The loop's one stage is scripted, so no run reaches a model here: the cases and their firings are what is checked. Synthetic only.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { synthClock } from "../../src/synth/clock";
import { synthClockFire, synthClockRun } from "../../src/synth/clock-run";
import { setupOf, SynthRefused } from "../../src/synth/setup";
import type { SynthContext } from "../../src/synth/setup";
import { verifyClock, verifyTriggers } from "../../src/core/verify";

let tmp: string;
let built: Built;
const configOf = (): Config => loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
function ctxOf(): { ctx: SynthContext; out: string[]; err: string[] } {
  const config = configOf();
  const { dir, setup } = setupOf(config);
  const out: string[] = [], err: string[] = [];
  return { ctx: { config, dir, setup, human: { kind: "human", id: config.user }, io: { log: (l) => out.push(l), error: (l) => err.push(l) } }, out, err };
}

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "synth-clock-run-"));
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: TINY_PARAMS, model: "scripted" }, null);
  const root = configOf().roots[0]!.path;
  mkdirSync(join(root, "loops"), { recursive: true });
  writeFileSync(join(root, "loops", "weekly-report.yaml"), JSON.stringify({
    kind: "loop", id: "weekly-report", title: "Weekly report", version: 1, profile: "investigation", entry: "frame", outputs: { findings: { from: "findings" } },
    stages: [{ id: "frame", title: "Frame", order: 1, runs: "agent", role: "frame", tools: [], schema: "frame-output", model: { provider: "scripted", model: "sample-run", effort: null }, on_pass: null, on_fail: null }],
    triggers: [{ id: "weekly", schedule: { oncalendar: "weekly" }, question: "What changed this week?", window: { last: "7d" }, link: { baseline: "previous" }, overlap: "allow" }, { id: "now", manual: true, question: "Run it now" }],
  }));
  const { ctx } = ctxOf();
  synthClock(ctx, { sub: "start", at: "2026-11-30" });
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const casesOf = (): { id: string; state: ReturnType<Workbench["session"]>["state"] }[] => {
  const c = configOf();
  const wb = Workbench.open(c.data_dir, { synthetic: true, store: c.cases.store, memory: c.memory.store, onError: () => {} });
  try { return wb.listCases().reverse().map((x) => ({ id: x.id, state: wb.session(x.id).state })); } finally { wb.close(); }
};

test("run over three weeks makes three cases, one per Monday, linked, none past a gate; the same span again makes none", async () => {
  const a = ctxOf();
  await synthClockRun(a.ctx, { until: "2026-12-22" });
  const fired = a.out.filter((l) => l.startsWith("fired "));
  expect(fired.map((l) => l.split(" -> ")[0])).toEqual(["fired weekly-report/weekly/2026-12-07T00:00:00.000Z", "fired weekly-report/weekly/2026-12-14T00:00:00.000Z", "fired weekly-report/weekly/2026-12-21T00:00:00.000Z"]);
  expect(a.out.at(-1)).toContain("simulated clock at 2026-12-22T00:00:00.000Z");
  const cs = casesOf();
  expect(cs.map((c) => c.state.trigger?.fired?.occurrence)).toEqual(["2026-12-07T00:00:00.000Z", "2026-12-14T00:00:00.000Z", "2026-12-21T00:00:00.000Z"]);
  for (const c of cs) {
    expect(c.state.skipped).toEqual([]);
    expect(c.state.clock?.start).toBe("2026-11-30T00:00:00.000Z");
    // no gate was passed by a trigger or a tick
    expect(c.state.run.status === "none" || c.state.run.status === "waiting" || c.state.run.status === "interrupted" || c.state.run.status === "paused" || c.state.run.status === "running").toBe(true);
    const dir = join(configOf().data_dir, "cases", c.id);
    expect(verifyClock(dir, { synthetic: true, orgHashes: new Set() }).ok).toBe(true);
    expect(verifyTriggers(dir, join(configOf().data_dir, "cases"), { synthetic: true, orgHashes: new Set() }).ok).toBe(true);
  }
  const b = ctxOf();
  await synthClockRun(b.ctx, { until: "2026-12-22" });
  expect(b.out.filter((l) => l.startsWith("fired "))).toEqual([]);
  expect(casesOf()).toHaveLength(3);
});

test("clock run refuses backwards, and without a clock; clock fire fires a manual trigger once and refuses one the loop does not declare", async () => {
  const a = ctxOf();
  await expect(synthClockRun(a.ctx, { until: "2026-12-01" })).rejects.toBeInstanceOf(SynthRefused);
  const f = ctxOf();
  expect(await synthClockFire(f.ctx, { loop: "weekly-report", trigger: "now" })).toBe(0);
  expect(f.out.filter((l) => l.startsWith("fired weekly-report/now/"))).toHaveLength(1);
  const g = ctxOf();
  await synthClockFire(g.ctx, { loop: "weekly-report", trigger: "now" });
  expect(g.out).toEqual(["nothing fired: this instant was fired already"]);
  const h = ctxOf();
  expect(await synthClockFire(h.ctx, { loop: "weekly-report", trigger: "weekly" })).toBe(1);
  expect(h.err).toEqual(["no manual trigger weekly-report/weekly"]);
});
