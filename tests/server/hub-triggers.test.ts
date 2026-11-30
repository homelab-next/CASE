// Slice 20, Task 2 (host): the hub's wall-time tick. Off unless triggers.enabled; no backfill (only occurrences after the tick began); a second tick makes nothing;
// the run it starts stops at its first gate and no gate entry exists; a manual trigger never fires on a tick. Real (non-synthetic) setup, injected instants.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compose } from "../../src/cli/compose";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { createApp } from "../../src/server/app";
import type { App } from "../../src/server/app";
import { sampleRoot } from "../helpers/sample-root";

let dir: string;
let sample: ReturnType<typeof sampleRoot>;
let wb: Workbench;
let composed: ReturnType<typeof compose>;
let app: App;
let errors: unknown[];

function open(enabled: boolean): void {
  const base = loadConfig({ env: {}, home: dir, repoRoot: dir });
  const config: Config = { ...base, data_dir: join(dir, "wb"), roots: [{ path: sample.root, trusted: true, credentials: [] }], synthetic: false, triggers: { enabled }, loops: { ...base.loops, store: join(dir, "wb", "loops"), imports: join(dir, "wb", "imported") } };
  mkdirSync(join(sample.root, "loops"), { recursive: true });
  writeFileSync(join(sample.root, "loops", "weekly-posture.yaml"), JSON.stringify({
    kind: "loop", id: "weekly-posture", title: "Weekly posture", version: 1, profile: "investigation", entry: "frame", outputs: { findings: { from: "findings" } },
    stages: [{ id: "frame", title: "Frame", order: 1, runs: "agent", role: "frame", tools: [], schema: "frame-output", model: { provider: "scripted", model: "sample-run", effort: null }, on_pass: null, on_fail: null }],
    triggers: [{ id: "weekly", overlap: "allow", schedule: { oncalendar: "weekly" }, question: "What changed this week?", window: { last: "7d" }, marking: "TLP:GREEN" }, { id: "now", manual: true, question: "Look now" }],
  }));
  wb = Workbench.open(config.data_dir, { synthetic: false, onError: (e) => errors.push(e) });
  composed = compose(config, wb);
  app = createApp({ config, wb, deps: composed.deps, problems: [], assets: { html: "", js: "", css: "" }, origin: "http://127.0.0.1:47476", onError: (e) => void errors.push(e) });
}
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "hub-trig-")); sample = sampleRoot(dir); errors = []; });
afterEach(async () => {
  await app.close();
  try { composed.close(); } catch { /* closed */ }
  try { wb.close(); } catch { /* closed */ }
  sample.close();
  rmSync(dir, { recursive: true, force: true });
  expect(errors).toEqual([]);
});

test("triggers.enabled defaults to false and the tick does nothing then", async () => {
  open(false);
  expect(loadConfig({ env: {}, home: dir, repoRoot: dir }).triggers).toEqual({ enabled: false });
  expect(await app.hub.tickTriggers("2026-12-30T09:00:00.000Z")).toBeNull();
  expect(wb.listCases()).toEqual([]);
});

test("enabled: no backfill, one case per due occurrence, none on a second tick, a run that waits at its first gate and no gate entry", async () => {
  open(true);
  // the first tick fixes the start: the occurrences before it are not made
  const first = await app.hub.tickTriggers("2026-12-02T09:00:00.000Z");
  expect(first!.made).toEqual([]);
  const second = await app.hub.tickTriggers("2026-12-08T09:00:00.000Z");
  expect(second!.made).toHaveLength(1);
  const id = second!.made[0]!.case;
  const s = wb.session(id);
  expect(s.state.trigger!.fired).toMatchObject({ loop: "weekly-posture", trigger: "weekly", kind: "schedule", mode: "wall", occurrence: "2026-12-07T00:00:00.000Z" });
  expect(s.state.run.status).not.toBe("none");
  expect(s.entries(0, 1000).filter((e) => e.type.startsWith("gate.") || e.type === "plan.accepted" || e.type === "product.published")).toEqual([]);
  expect((await app.hub.tickTriggers("2026-12-08T09:00:00.000Z"))!.made).toEqual([]);
  // the manual trigger is not a tick's
  expect(wb.listCases().map((c) => wb.session(c.id).state.trigger?.fired?.trigger)).toEqual(["weekly"]);
});

test("a case fired after a published one shows its recurrence link on the links read, both sides, ids and status only", async () => {
  open(true);
  await app.hub.tickTriggers("2026-12-02T09:00:00.000Z");
  const one = (await app.hub.tickTriggers("2026-12-08T09:00:00.000Z"))!.made[0]!.case;
  const s = wb.session(one);
  const product = { objective: "o", question: "q", marking: "TLP:GREEN", summary: "the week", key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "a", sources: [], assumptions: [], change: "" };
  const hash = sha256Hex(canonical(product as unknown as Json));
  s.commit(() => [
    { type: "draft.revised", actor: { kind: "system", id: "engine" }, payload: { draft: { n: 1, hash, author: { kind: "system", id: "engine" }, product: product as never, reason: "r" } }, run: "run-1", stage: "publish" },
    { type: "product.published", actor: { kind: "human", id: "analyst" }, payload: { n: 1, draft_hash: hash, head_hash: "h", dir: "published/1", bundle: s.blobs.put("{}") }, run: "run-1", stage: "publish" },
  ]);
  const two = (await app.hub.tickTriggers("2026-12-15T09:00:00.000Z"))!.made[0]!.case;
  const read = async (id: string) => (await (await app.handle(new Request(`http://127.0.0.1:47476/api/cases/${id}/links`, { headers: { host: "127.0.0.1:47476", origin: "http://127.0.0.1:47476" } }))).json()) as { links: { id: string; edge: string; direction: string; case: string; status: string }[] };
  expect((await read(two)).links).toEqual([expect.objectContaining({ edge: "recurrence", direction: "in", case: one, status: "fired" })]);
  expect((await read(one)).links).toEqual([expect.objectContaining({ edge: "recurrence", direction: "out", case: two, status: "followed" })]);
});
