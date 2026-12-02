// Slice 25, task 4: in an effects setup (the runner is given a world head) every query.issued records the action store's head it saw; without one the entry is exactly as it was.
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
  dir = mkdtempSync(join(tmpdir(), "runner-world-"));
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
const WIN = { from: "2026-12-01T00:00:00.000Z", to: "2026-12-30T00:00:00.000Z" };

test("a runner given a world head records it in every lookup, as it is at issue (so a later lookup can show a later head)", async () => {
  const s = open(true);
  let head = { seq: 1, hash: "a".repeat(64) };
  const withWorld: RunnerDeps = { ...deps, world: () => head };
  await runQuery(s, withWorld, input(WIN));
  head = { seq: 2, hash: "b".repeat(64) };
  await runQuery(s, withWorld, input({ ...WIN, from: "2026-12-02T00:00:00.000Z" }));
  expect(issuedOf(s).map((e) => (e.payload as { world?: unknown }).world)).toEqual([{ head: { seq: 1, hash: "a".repeat(64) } }, { head: { seq: 2, hash: "b".repeat(64) } }]);
  expect(s.state.skipped).toEqual([]);
});

test("without a world (every setup that did not record effects) the entry has no world key at all: old ledgers and cases are byte-identical", async () => {
  const s = open(true);
  await runQuery(s, deps, input(WIN));
  expect(Object.keys(issuedOf(s)[0]!.payload).includes("world")).toBe(false);
});
