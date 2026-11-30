// Slice 20, Task 3 Part B: `synth clock run` stops at a deadline's due time, writes the lapse when it happens and not at the next trigger, notifies once, and passes no gate.
// The loop's one stage is scripted: no model runs. Synthetic only.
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
import { synthClockRun } from "../../src/synth/clock-run";
import { setupOf } from "../../src/synth/setup";
import type { SynthContext } from "../../src/synth/setup";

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
  tmp = mkdtempSync(join(tmpdir(), "synth-clock-dl-"));
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: TINY_PARAMS, model: "scripted" }, null);
  const root = configOf().roots[0]!.path;
  mkdirSync(join(root, "loops"), { recursive: true });
  writeFileSync(join(root, "loops", "weekly-report.yaml"), JSON.stringify({
    kind: "loop", id: "weekly-report", title: "Weekly report", version: 1, profile: "investigation", entry: "frame", outputs: { findings: { from: "findings" } },
    stages: [{ id: "frame", title: "Frame", order: 1, runs: "agent", role: "frame", tools: [], schema: "frame-output", model: { provider: "scripted", model: "sample-run", effort: null }, on_pass: null, on_fail: null }],
    triggers: [{ id: "weekly", schedule: { oncalendar: "weekly" }, question: "What changed this week?", overlap: "allow" }],
    deadlines: [{ id: "report-due", starts: "fired", within: "1d", product: { kind: "assessment" }, on_lapse: "late" }],
    handoffs: [{ id: "late", edge: "notify", owner_seat: "soc-lead", on_deadline: "report-due" }],
  }));
  synthClock(ctxOf().ctx, { sub: "start", at: "2026-11-30" });
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

test("the clock stops a second after the due time, the lapse is written then, once, with its notify; the same span again writes nothing; no gate was passed", async () => {
  const a = ctxOf();
  await synthClockRun(a.ctx, { until: "2026-12-10" });
  expect(a.err).toEqual([]);
  expect(a.out.filter((l) => l.startsWith("deadline "))).toEqual([
    expect.stringMatching(/^deadline CASE-\d+\/report-due lapsed: nothing is signed or published/),
  ]);
  const c = configOf();
  const wb = Workbench.open(c.data_dir, { synthetic: true, store: c.cases.store, memory: c.memory.store, onError: () => {} });
  try {
    const id = wb.listCases()[0]!.id;
    const s = wb.session(id);
    const lapsed = s.entries().find((e) => e.type === "deadline.lapsed")!;
    expect(lapsed.ts).toBe("2026-12-08T00:00:01.000Z");
    expect(Object.values(s.state.handoffs!.made).map((m) => m.edge)).toEqual(["notify"]);
    expect(s.entries().some((e) => e.type === "gate.signed" || e.type === "plan.accepted" || e.type === "product.published")).toBe(false);
    expect(s.state.skipped).toEqual([]);
  } finally { wb.close(); }
  const b = ctxOf();
  await synthClockRun(b.ctx, { until: "2026-12-10" });
  expect(b.out.filter((l) => l.startsWith("deadline "))).toEqual([]);
});
