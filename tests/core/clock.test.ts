// Slice 20, Task 1: the simulated clock. clampWindow is pure; clock.bound is the engine's, in a sim workbench's first commit; old ledgers fold as they did.
import { afterEach, beforeEach, expect, setSystemTime, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clampWindow, SIM_CLOCK_FORMAT } from "../../src/core/clock";
import { Ledger } from "../../src/core/ledger";
import { fold } from "../../src/core/state";
import type { CaseState } from "../../src/core/state";
import type { Actor } from "../../src/core/types";
import { Workbench } from "../../src/core/workbench";
import type { NewCase } from "../../src/core/workbench";
import { readEntries } from "../helpers/signed-case";

const person: Actor = { kind: "human", id: "alex" };
const sample: NewCase = { title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" };
const NOW = "2026-12-07T09:00:00.000Z";

function stateHash(x: unknown): string {
  const sorted = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sorted);
    if (v !== null && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])]));
    return v;
  };
  return createHash("sha256").update(JSON.stringify(sorted(x))).digest("hex");
}
const withoutOrg = (s: CaseState): unknown => { const { org: _org, ...rest } = s as CaseState & { org?: unknown }; return rest; };

test("PIN: an old ledger (83e2b1f's investigation) folds to the state it always did, with no clock key at all", () => {
  const tmp = mkdtempSync(join(tmpdir(), "clock-pin-"));
  try {
    const r = Bun.spawnSync(["tar", "-xzf", join(import.meta.dir, "..", "fixtures", "golden", "investigation-83e2b1f.tar.gz"), "-C", tmp]);
    expect(r.exitCode).toBe(0);
    setSystemTime(new Date(Date.UTC(2026, 10, 25)));
    let s: CaseState;
    try { s = fold(readEntries(join(tmp, "CASE-1"))); } finally { setSystemTime(); }
    expect(s.skipped).toEqual([]);
    expect(stateHash(withoutOrg(s))).toBe("d297c08ce56caab5738305e5802a2df983fe66c708859323fd2eb61d8a3ae851");
    expect(Object.hasOwn(s, "clock")).toBe(false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("clampWindow: a to after now, or null, becomes now; a from stays; a window inside now is unchanged", () => {
  expect(SIM_CLOCK_FORMAT).toBe(1);
  expect(clampWindow({ from: "2026-12-01T00:00:00.000Z", to: "2026-12-20T00:00:00.000Z" }, NOW)).toEqual({ used: { from: "2026-12-01T00:00:00.000Z", to: NOW }, clamped: true });
  expect(clampWindow({ from: "2026-12-01T00:00:00.000Z", to: null }, NOW)).toEqual({ used: { from: "2026-12-01T00:00:00.000Z", to: NOW }, clamped: true });
  expect(clampWindow({ from: null, to: null }, NOW)).toEqual({ used: { from: null, to: NOW }, clamped: true });
  expect(clampWindow({ from: null, to: "2026-12-02T00:00:00.000Z" }, NOW)).toEqual({ used: { from: null, to: "2026-12-02T00:00:00.000Z" }, clamped: false });
  expect(clampWindow({ from: "2026-12-01T00:00:00.000Z", to: NOW }, NOW)).toEqual({ used: { from: "2026-12-01T00:00:00.000Z", to: NOW }, clamped: false });
});

test("clampWindow: a from at or after the clamped to is a problem, said", () => {
  const sentence = "the window starts at or after the simulated now";
  expect(clampWindow({ from: "2026-12-07T10:00:00.000Z", to: "2026-12-20T00:00:00.000Z" }, NOW)).toEqual({ problem: sentence });
  expect(clampWindow({ from: NOW, to: null }, NOW)).toEqual({ problem: sentence });
  expect(clampWindow({ from: "2026-12-07T10:00:00.000Z", to: null }, NOW)).toEqual({ problem: sentence });
});

let dir: string;
let wb: Workbench | null = null;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "clock-wb-")); });
afterEach(() => { try { wb?.close(); } catch { /* closed */ } wb = null; rmSync(dir, { recursive: true, force: true }); });

test("a workbench that is not synthetic refuses a sim_clock", () => {
  expect(() => Workbench.open(join(dir, "wb"), { sim_clock: { start: NOW } })).toThrow(TypeError);
  expect(() => Workbench.open(join(dir, "wb"), { sim_clock: { start: NOW }, synthetic: false })).toThrow("simulated clock");
});

test("a sim workbench writes clock.bound, by the engine, in the commit of case.created: one commit", () => {
  let n = 0;
  wb = Workbench.open(join(dir, "wb"), { synthetic: true, sim_clock: { start: NOW }, now: () => new Date(Date.parse(NOW) + 1000 * n++).toISOString() });
  const spy = spyOn(Ledger.prototype, "appendMany");
  let s;
  let calls = 0;
  try { s = wb.createCase(sample, person); calls = spy.mock.calls.length; } finally { spy.mockRestore(); }
  expect(calls).toBe(1);
  const es = s.entries();
  expect(es.map((e) => e.type)).toEqual(["case.created", "clock.bound"]);
  expect(es[1]!.actor).toEqual({ kind: "system", id: "engine" });
  expect(es[1]!.payload).toEqual({ mode: "sim", start: NOW });
  expect(s.state.clock).toEqual({ mode: "sim", start: NOW, seq: 2 });
  expect(s.state.skipped).toEqual([]);
});

test("a workbench with no sim_clock writes no clock.bound and its state has no clock key", () => {
  wb = Workbench.open(join(dir, "wb"), { synthetic: true });
  const s = wb.createCase(sample, person);
  expect(s.entries().map((e) => e.type)).toEqual(["case.created"]);
  expect(Object.hasOwn(s.state, "clock")).toBe(false);
});

test("the fold skips a clock.bound by a person, a second one, and one after a run began", () => {
  wb = Workbench.open(join(dir, "wb"), { synthetic: true, sim_clock: { start: NOW } });
  const s = wb.createCase(sample, person);
  s.commit(() => [{ type: "clock.bound", actor: { kind: "system", id: "engine" }, payload: { mode: "sim", start: "2026-12-08T00:00:00.000Z" } }]);
  s.commit(() => [{ type: "clock.bound", actor: person, payload: { mode: "sim", start: NOW } }]);
  expect(s.state.clock?.start).toBe(NOW);
  expect(s.state.skipped.map((x) => x.reason)).toEqual(["a clock is bound by the workbench in a case's first commit, once", "a clock is bound by the workbench in a case's first commit, once"]);
  s.commit(() => [{ type: "clock.bound", actor: { kind: "system", id: "engine" }, payload: { mode: "wall", start: NOW } as never }]);
  expect(s.state.skipped.at(-1)!.reason).toBe("malformed clock.bound");
});
