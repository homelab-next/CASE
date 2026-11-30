// Slice 20, Task 3 Part B (host): the hub's wall-time tick also passes the deadlines of the cases it holds: a deadline that starts at the fire is in its first commit, and
// a lapse after the due time notifies once and signs nothing. Real (non-synthetic) setup, injected instants; the second tick writes nothing.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compose } from "../../src/cli/compose";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import { createApp } from "../../src/server/app";
import type { App } from "../../src/server/app";
import { sampleRoot } from "../helpers/sample-root";

let dir: string;
let sample: ReturnType<typeof sampleRoot>;
let wb: Workbench;
let composed: ReturnType<typeof compose>;
let app: App;
let errors: unknown[];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hub-dl-"));
  sample = sampleRoot(dir);
  errors = [];
  const base = loadConfig({ env: {}, home: dir, repoRoot: dir });
  const config = { ...base, data_dir: join(dir, "wb"), roots: [{ path: sample.root, trusted: true, credentials: [] }], synthetic: false, triggers: { enabled: true }, loops: { ...base.loops, store: join(dir, "wb", "loops"), imports: join(dir, "wb", "imported") } };
  mkdirSync(join(sample.root, "loops"), { recursive: true });
  writeFileSync(join(sample.root, "loops", "weekly-posture.yaml"), JSON.stringify({
    kind: "loop", id: "weekly-posture", title: "Weekly posture", version: 1, profile: "investigation", entry: "frame", outputs: { findings: { from: "findings" } },
    stages: [{ id: "frame", title: "Frame", order: 1, runs: "agent", role: "frame", tools: [], schema: "frame-output", model: { provider: "scripted", model: "sample-run", effort: null }, on_pass: null, on_fail: null }],
    triggers: [{ id: "weekly", schedule: { oncalendar: "weekly" }, question: "What changed this week?", window: { last: "7d" }, marking: "TLP:GREEN" }],
    deadlines: [{ id: "report-due", starts: "fired", within: "1m", product: { kind: "assessment" } }],
    handoffs: [{ id: "late", edge: "notify", owner_seat: "soc-lead", on_deadline: "report-due" }],
  }));
  wb = Workbench.open(config.data_dir, { synthetic: false, onError: (e) => errors.push(e) });
  composed = compose(config, wb);
  app = createApp({ config, wb, deps: composed.deps, problems: [], assets: { html: "", js: "", css: "" }, origin: "http://127.0.0.1:47477", onError: (e) => void errors.push(e) });
});
afterEach(async () => {
  await app.close();
  try { composed.close(); } catch { /* closed */ }
  try { wb.close(); } catch { /* closed */ }
  sample.close();
  rmSync(dir, { recursive: true, force: true });
  expect(errors).toEqual([]);
});

test("a tick starts the deadline in the fired case's first commit, then a later tick lapses it once, notifies once and writes nothing else", async () => {
  await app.hub.tickTriggers("2026-12-02T09:00:00.000Z");
  const made = (await app.hub.tickTriggers("2026-12-08T09:00:00.000Z"))!.made;
  expect(made).toHaveLength(1);
  const s = wb.session(made[0]!.case);
  expect(s.entries().map((e) => e.type).slice(0, 4)).toEqual(["case.created", "case.loop_set", "trigger.fired", "deadline.started"]);
  // a minute after the fire, no product: lapsed and notified
  const later = new Date(Date.parse(s.state.deadline!.started[0]!.due) + 120_000).toISOString();
  await app.hub.tickTriggers(later);
  expect(s.state.deadline!.lapsed).toEqual([expect.objectContaining({ id: "report-due" })]);
  expect(Object.values(s.state.handoffs!.made).map((m) => m.edge)).toEqual(["notify"]);
  const n = s.entries().length;
  await app.hub.tickTriggers(later);
  expect(s.entries().length).toBe(n);
  expect(s.entries().some((e) => e.type === "gate.signed" || e.type === "plan.accepted" || e.type === "product.published")).toBe(false);
});
