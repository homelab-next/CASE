// Slice 20, Task 1: a case bound to a simulated clock has every query window clamped to the entry's own time, and the clamp recorded.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CaseSession } from "../../src/core/session";
import type { Actor, Payloads, TimeWindow } from "../../src/core/types";
import { Workbench } from "../../src/core/workbench";
import { ConnectorPool } from "../../src/modules/connectors";
import type { Connector, QueryRequest } from "../../src/modules/connectors";
import { Observables } from "../../src/modules/observables";
import { loadRegistry } from "../../src/modules/registry-record";
import { runQuery } from "../../src/modules/runner";
import type { RunnerDeps, RunQueryInput } from "../../src/modules/runner";

const human: Actor = { kind: "human", id: "analyst" };
const NOW = "2026-12-07T09:00:00.000Z";
const observables = new Observables([]);
let dir: string;
let wb: Workbench;
let seen: QueryRequest[];
let deps: RunnerDeps;
let tick: number;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "runner-clock-"));
  mkdirSync(join(dir, "modules", "sources"), { recursive: true });
  writeFileSync(join(dir, "modules", "sources", "flows.yaml"), `kind: source\nid: flows\ntitle: Flows\nconnector: sql\nlocation: flows.db\nmarking: "TLP:GREEN"\nwhere: machine\n`);
  writeFileSync(join(dir, "modules", "sources", "paid.yaml"), `kind: source\nid: paid\ntitle: Paid\nconnector: sql\nlocation: paid.db\nmarking: "TLP:GREEN"\nwhere: machine\nadhoc: true\ncost: { weight: 5, unit: lookups }\n`);
  const registry = loadRegistry([{ path: join(dir, "modules"), trusted: true, credentials: [] }]);
  seen = [];
  const stub: Connector = {
    kind: "sql", render: (r) => `${r.text} /* ${r.window.from}..${r.window.to} */`, estimate: async () => null, estimateRequest: () => null, readEstimate: () => null,
    run: async (r) => { seen.push(r); return { columns: ["dst"], rows: [["x"]], raw: new TextEncoder().encode("x"), media: "text/plain", coverage: { kind: "full" }, cost: null }; }, close: () => {},
  };
  deps = { registry, observables, pool: { for: () => stub, closeAll: () => {} } as unknown as ConnectorPool };
  tick = 0;
});
afterEach(() => { try { wb.close(); } catch { /* closed */ } rmSync(dir, { recursive: true, force: true }); });

const open = (sim: boolean): CaseSession => {
  // a ticking clock: each read is a second later, so the entry's own ts is what the window is clamped to
  wb = Workbench.open(join(dir, "data"), { onError: () => {}, synthetic: sim, ...(sim ? { sim_clock: { start: NOW } } : {}), now: () => new Date(Date.parse(NOW) + 1000 * tick++).toISOString() });
  return wb.createCase({ title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" }, human);
};
const input = (window: TimeWindow): RunQueryInput => ({ source: "flows", text: "select dst from flows", bound: { value: "192.0.2.17" }, window, why: "peers", actor: human });
const issuedOf = (s: CaseSession) => s.entries().filter((e) => e.type === "query.issued");

test("a window ending past the simulated now is clamped to the entry's own ts, and the window as asked is recorded", async () => {
  const s = open(true);
  const r = await runQuery(s, deps, input({ from: "2026-12-01T00:00:00.000Z", to: "2026-12-30T00:00:00.000Z" }));
  expect(r.status).toBe("done");
  const e = issuedOf(s)[0]!;
  const p = e.payload as Payloads["query.issued"] & { clamped?: TimeWindow };
  expect(p.window).toEqual({ from: "2026-12-01T00:00:00.000Z", to: e.ts });
  expect(p.clamped).toEqual({ from: "2026-12-01T00:00:00.000Z", to: "2026-12-30T00:00:00.000Z" });
  // the source was asked the used window
  expect(seen[0]!.window).toEqual(p.window);
  expect(p.text).toContain(e.ts);
  expect(s.state.skipped).toEqual([]);
});

test("an open to is clamped too, and recorded as null", async () => {
  const s = open(true);
  await runQuery(s, deps, input({ from: null, to: null }));
  const e = issuedOf(s)[0]!;
  const p = e.payload as { window: TimeWindow; clamped?: TimeWindow };
  expect(p.window).toEqual({ from: null, to: e.ts });
  expect(p.clamped).toEqual({ from: null, to: null });
});

test("a window already inside now is written as asked, with no clamped field", async () => {
  const s = open(true);
  await runQuery(s, deps, input({ from: "2026-12-01T00:00:00.000Z", to: "2026-12-02T00:00:00.000Z" }));
  const p = issuedOf(s)[0]!.payload as { window: TimeWindow; clamped?: TimeWindow };
  expect(p.window).toEqual({ from: "2026-12-01T00:00:00.000Z", to: "2026-12-02T00:00:00.000Z" });
  expect(Object.hasOwn(p, "clamped")).toBe(false);
});

test("a window that starts at or after now is refused, and nothing is written", async () => {
  const s = open(true);
  const before = s.state.seq;
  const r = await runQuery(s, deps, input({ from: "2026-12-20T00:00:00.000Z", to: null }));
  expect(r).toEqual({ status: "refused", reasons: ["the window starts at or after the simulated now"] });
  expect(s.state.seq).toBe(before);
  expect(seen).toEqual([]);
});

test("a case with no clock.bound is never clamped", async () => {
  const s = open(false);
  const w = { from: "2026-12-01T00:00:00.000Z", to: "2026-12-30T00:00:00.000Z" };
  await runQuery(s, deps, input(w));
  const p = issuedOf(s)[0]!.payload as { window: TimeWindow; clamped?: TimeWindow };
  expect(p.window).toEqual(w);
  expect(Object.hasOwn(p, "clamped")).toBe(false);
});

test("a costly proposal holds the window as asked; the run clamps at its own instant", async () => {
  const s = open(true);
  const agent: Actor = { kind: "agent", id: "a1", stage: "gather", profile: "p", model: "m", effort: null, where: "machine" };
  const w = { from: "2026-12-01T00:00:00.000Z", to: "2026-12-30T00:00:00.000Z" };
  const r = await runQuery(s, deps, { ...input(w), source: "paid", actor: agent });
  expect(r.status).toBe("needs_budget");
  const p = Object.values(s.state.proposals)[0]!;
  expect(p.kind === "costly_query" && p.window).toEqual(w);
  expect(issuedOf(s)).toEqual([]);
});
