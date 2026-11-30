// Slice 20, Task 1: verify recomputes the simulated clock from the case's own ledger. Each lie is a re-chained copy (every hash recomputed), so the
// chain is intact and only the clock check can name it. What no ledger alone proves: a rewrite that drops clock.bound and unclamps every window with a
// consistent story reads as a case with no clock; the setup's synth clock file (and the setup's own state) is the only other witness.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CaseSession } from "../../src/core/session";
import type { Actor, Entry, TimeWindow } from "../../src/core/types";
import { clockLines, verifyClock, verifyLedger } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { ConnectorPool } from "../../src/modules/connectors";
import type { Connector } from "../../src/modules/connectors";
import { Observables } from "../../src/modules/observables";
import { loadRegistry } from "../../src/modules/registry-record";
import { runQuery } from "../../src/modules/runner";
import { readEntries, rewrite } from "../helpers/signed-case";

const human: Actor = { kind: "human", id: "analyst" };
const START = "2026-12-07T09:00:00.000Z";
let root: string;
let simDir: string;
let wallDir: string;

async function build(name: string, sim: boolean): Promise<string> {
  const data = join(root, name);
  let n = 0;
  const wb = Workbench.open(data, { onError: () => {}, synthetic: sim, ...(sim ? { sim_clock: { start: START } } : {}), now: () => new Date(Date.parse(START) + 1000 * n++).toISOString() });
  try {
    mkdirSync(join(root, "m", "sources"), { recursive: true });
    writeFileSync(join(root, "m", "sources", "flows.yaml"), `kind: source\nid: flows\ntitle: Flows\nconnector: sql\nlocation: flows.db\nmarking: "TLP:GREEN"\nwhere: machine\n`);
    const registry = loadRegistry([{ path: join(root, "m"), trusted: true, credentials: [] }]);
    const stub: Connector = { kind: "sql", render: (r) => r.text, estimate: async () => null, estimateRequest: () => null, readEstimate: () => null,
      run: async () => ({ columns: ["dst"], rows: [["x"]], raw: new TextEncoder().encode("x"), media: "text/plain", coverage: { kind: "full" }, cost: null }), close: () => {} };
    const deps = { registry, observables: new Observables([]), pool: { for: () => stub, closeAll: () => {} } as unknown as ConnectorPool };
    const s: CaseSession = wb.createCase({ title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" }, human);
    const q = (window: TimeWindow) => runQuery(s, deps, { source: "flows", text: "select dst from flows", bound: { value: "192.0.2.17" }, window, why: "p", actor: human });
    await q({ from: "2026-12-01T00:00:00.000Z", to: "2026-12-30T00:00:00.000Z" }); // clamped
    await q({ from: "2026-12-01T00:00:00.000Z", to: "2026-12-02T00:00:00.000Z" }); // inside
    return join(data, "cases", s.id);
  } finally {
    wb.close();
  }
}
beforeAll(async () => { root = mkdtempSync(join(tmpdir(), "verify-clock-")); simDir = await build("sim", true); wallDir = await build("wall", false); });
afterAll(() => rmSync(root, { recursive: true, force: true }));

let copies = 0;
const copy = (): string => { const d = join(root, `copy-${copies++}`); cpSync(simDir, d, { recursive: true }); return d; };
const at = (xs: Entry[], type: string, n = 0): Entry => xs.filter((e) => e.type === type)[n]!;
const mine = (d: string, setup: { synthetic: boolean; orgHashes: ReadonlySet<string> } | null = { synthetic: true, orgHashes: new Set() }) => verifyClock(d, setup);
const broken = (d: string): string => { const r = mine(d); expect(r.ok).toBe(false); return r.problems.join("\n"); };
const SYN = { synthetic: true, orgHashes: new Set<string>() };

test("an honest sim case is clean, one line says so, and the chain verifies", () => {
  expect(verifyLedger(join(simDir, "ledger.sqlite"), join(simDir, "blobs")).ok).toBe(true);
  const r = mine(simDir, SYN);
  expect(r).toMatchObject({ ok: true, checked: true, queries: 2, clamped: 1, problems: [], warnings: [] });
  expect(clockLines(r)).toEqual(["clock sim: 2 queries, 1 clamped"]);
});

test("with no setup available, the line carries a warning, not a failure", () => {
  const r = mine(simDir, null);
  expect(r.ok).toBe(true);
  expect(clockLines(r)).toEqual(["clock sim: 2 queries, 1 clamped", "WARNING clock: not checked against the setup: setup not available"]);
});

test("a setup that is not synthetic cannot hold a sim clock", () => {
  const r = mine(simDir, { synthetic: false, orgHashes: new Set() });
  expect(r.ok).toBe(false);
  expect(r.problems.join("\n")).toContain("a simulated clock exists only in a synthetic setup, and this setup is not one");
});

test("a wall-time case is verified with no clock line at all", () => {
  const r = verifyClock(wallDir, null);
  expect(r).toMatchObject({ ok: true, checked: false });
  expect(clockLines(r)).toEqual([]);
});

test("FORGERY 1: a query whose window ends after its own ts, with no clamped field", () => {
  const d = copy();
  rewrite(d, (xs) => { const p = at(xs, "query.issued", 0).payload as { window: TimeWindow; clamped?: TimeWindow }; p.window = { ...p.window, to: "2026-12-30T00:00:00.000Z" }; delete p.clamped; return xs; });
  expect(verifyLedger(join(d, "ledger.sqlite"), join(d, "blobs")).ok).toBe(true);
  expect(broken(d)).toContain("query q1 (entry 3) asks a window ending after the entry's own time and records no clamp");
});

test("FORGERY 1b: a query with an open window", () => {
  const d = copy();
  rewrite(d, (xs) => { const p = at(xs, "query.issued", 1).payload as { window: TimeWindow }; p.window = { ...p.window, to: null }; return xs; });
  expect(broken(d)).toContain("query q2 (entry 6) has an open window in a case on a simulated clock");
});

test("FORGERY 2: a clamped query whose used to is not its own ts", () => {
  const d = copy();
  rewrite(d, (xs) => { const p = at(xs, "query.issued", 0).payload as { window: TimeWindow }; p.window = { ...p.window, to: "2026-12-07T08:00:00.000Z" }; return xs; });
  expect(broken(d)).toContain("query q1 (entry 3) records a clamp but its window ends at 2026-12-07T08:00:00.000Z, not at the entry's own time");
});

test("FORGERY 2b: a clamp that was not needed (the asked to was already inside)", () => {
  const d = copy();
  rewrite(d, (xs) => { const e = at(xs, "query.issued", 0); (e.payload as { clamped: TimeWindow }).clamped = { from: "2026-12-01T00:00:00.000Z", to: "2026-12-01T12:00:00.000Z" }; return xs; });
  expect(broken(d)).toContain("query q1 (entry 3) records a clamp of a window that ended before the entry's own time");
});

test("FORGERY 3: a clamped query whose from differs from the window asked", () => {
  const d = copy();
  rewrite(d, (xs) => { const p = at(xs, "query.issued", 0).payload as { clamped: TimeWindow }; p.clamped = { ...p.clamped, from: "2026-11-01T00:00:00.000Z" }; return xs; });
  expect(broken(d)).toContain("query q1 (entry 3) was clamped from a start that is not the window's own");
});

test("FORGERY 4a: clock.bound written by a person", () => {
  const d = copy();
  rewrite(d, (xs) => { at(xs, "clock.bound").actor = human; return xs; });
  expect(broken(d)).toContain("clock.bound (entry 2) was not written by the workbench");
});

test("FORGERY 4b: clock.bound written by the system in a later commit (after a query)", () => {
  const d = copy();
  rewrite(d, (xs) => { const [cb] = xs.splice(1, 1); xs.push({ ...cb!, ts: xs.at(-1)!.ts }); return xs; });
  expect(broken(d)).toContain("is not in the case's first commit");
});

test("FORGERY 4c: clock.bound twice", () => {
  const d = copy();
  rewrite(d, (xs) => { xs.splice(2, 0, structuredClone(at(xs, "clock.bound"))); return xs; });
  expect(broken(d)).toContain("the clock is bound twice");
});

test("FORGERY 5: an entry dated before the clock's start", () => {
  const d = copy();
  rewrite(d, (xs) => { at(xs, "query.issued", 1).ts = "2026-12-07T08:59:00.000Z"; return xs; });
  expect(broken(d)).toContain("entry 6 is dated 2026-12-07T08:59:00.000Z, before the simulated clock's start");
});

test("FORGERY 6: a start that is not the one the first entry carries is still the ledger's own word: an entry before it is named", () => {
  const d = copy();
  rewrite(d, (xs) => { (at(xs, "clock.bound").payload as { start: string }).start = "2026-12-08T00:00:00.000Z"; return xs; });
  expect(broken(d)).toContain("before the simulated clock's start");
});

test("FORGERY 7: a clock.bound that is not a clock.bound (a bogus mode and start), in a case with no queries", () => {
  const d = copy();
  rewrite(d, (xs) => { (at(xs, "clock.bound").payload as unknown as Record<string, unknown>) = { mode: "bogus", start: "not a date" }; return xs.filter((e) => e.type !== "query.issued"); });
  expect(broken(d)).toContain("clock.bound (entry 2) is malformed");
});

test("FORGERY 7b: a clock.bound with an extra field, a start that is no UTC instant, or a missing start", () => {
  for (const payload of [{ mode: "sim", start: "2026-12-07T09:00:00.000Z", extra: 1 }, { mode: "sim", start: "2026-12-07" }, { mode: "sim" }]) {
    const d = copy();
    rewrite(d, (xs) => { (at(xs, "clock.bound").payload as unknown as Record<string, unknown>) = payload; return xs.filter((e) => e.type !== "query.issued"); });
    expect(broken(d)).toContain("is malformed");
  }
});

test("a clock.bound in a setup known not to be synthetic is flagged, and the honest one is not malformed", () => {
  expect(mine(simDir, { synthetic: false, orgHashes: new Set() }).problems.join("\n")).toContain("a simulated clock exists only in a synthetic setup");
  expect(mine(simDir, SYN).problems.join("\n")).not.toContain("malformed");
});
