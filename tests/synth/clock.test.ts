// Slice 20, Task 1: `synth clock`. start writes <setup>/clock.json in a fresh setup only, advance goes forward only, and a case made after an advance has the sim time as
// its ts and binds the clock. A setup with no clock file behaves as before. Synthetic only: the tiny scripted setup.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { parseInstant, parseSpan, simOptions, synthClock } from "../../src/synth/clock";
import type { ClockCommand } from "../../src/synth/clock";
import { setupOf, SynthRefused } from "../../src/synth/setup";
import type { SynthContext } from "../../src/synth/setup";
import { withWorkbench } from "../../src/synth/workbench";

let tmp: string;
let built: Built;
const configOf = (): Config => loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
function ctxOf(): { ctx: SynthContext; out: string[]; err: string[] } {
  const config = configOf();
  const { dir, setup } = setupOf(config);
  const out: string[] = [], err: string[] = [];
  return { ctx: { config, dir, setup, human: { kind: "human", id: config.user }, io: { log: (l) => out.push(l), error: (l) => err.push(l) } }, out, err };
}
const run = (cmd: ClockCommand): { out: string[]; refused: string | null } => {
  const { ctx, out } = ctxOf();
  try { synthClock(ctx, cmd); return { out, refused: null }; } catch (e) { if (e instanceof SynthRefused) return { out, refused: e.message }; throw e; }
};
const clockFile = (): string => join(tmp, "setup", "clock.json");
const readNow = (): string => (JSON.parse(readFileSync(clockFile(), "utf8")) as { now: string }).now;

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "synth-clock-"));
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: TINY_PARAMS, model: "scripted" }, null);
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

test("parseInstant and parseSpan accept the stated forms only", () => {
  expect(parseInstant("2026-12-07")).toBe("2026-12-07T00:00:00.000Z");
  expect(parseInstant("2026-12-07T09:30:15Z")).toBe("2026-12-07T09:30:15.000Z");
  for (const bad of ["2026-12-7", "2026-13-01", "2026-02-30", "2026-12-07T25:00:00Z", "2026-12-07 09:00:00", "yesterday", ""]) expect(parseInstant(bad)).toBeNull();
  expect(parseSpan("30m")).toBe(1_800_000);
  expect(parseSpan("2d")).toBe(172_800_000);
  for (const bad of ["0h", "1.5h", "h", "1y", "-1h", ""]) expect(parseSpan(bad)).toBeNull();
});

test("a setup with no clock file runs on wall time: no simulated options", () => {
  expect(existsSync(clockFile())).toBe(false);
  expect(simOptions(configOf())).toEqual({});
  expect(run({ sub: "show" }).out).toEqual(["no simulated clock: this setup runs on wall time"]);
  expect(run({ sub: "advance", by: "1h" }).refused).toContain("no simulated clock");
});

test("start writes the clock file in a fresh setup, and a second start is refused", () => {
  expect(run({ sub: "start", at: "nope" }).refused).toContain("--at wants");
  expect(run({ sub: "start", at: "2026-12-07" }).out).toEqual(["simulated clock started: now 2026-12-07T00:00:00.000Z"]);
  expect(JSON.parse(readFileSync(clockFile(), "utf8"))).toEqual({ format: 1, start: "2026-12-07T00:00:00.000Z", now: "2026-12-07T00:00:00.000Z" });
  expect(run({ sub: "start", at: "2026-12-08" }).refused).toContain("already started");
  expect(readNow()).toBe("2026-12-07T00:00:00.000Z");
});

test("advance goes forward only: by a span, to an instant, equal is a no-op, backward is refused", () => {
  expect(run({ sub: "advance", by: "2d" }).out).toEqual(["simulated clock advanced: now 2026-12-09T00:00:00.000Z"]);
  expect(run({ sub: "advance", to: "2026-12-09T00:00:00Z" }).out).toEqual(["simulated clock already at 2026-12-09T00:00:00.000Z"]);
  expect(run({ sub: "advance", to: "2026-12-08" }).refused).toContain("goes forward only");
  expect(readNow()).toBe("2026-12-09T00:00:00.000Z");
  expect(run({ sub: "advance", to: "2026-12-14T09:00:00Z" }).out).toEqual(["simulated clock advanced: now 2026-12-14T09:00:00.000Z"]);
  expect(run({ sub: "show" }).out).toEqual(["simulated clock: now 2026-12-14T09:00:00.000Z (started 2026-12-07T00:00:00.000Z)"]);
});

test("a case made after an advance has the sim time as its ts and binds the clock, in one commit", async () => {
  let id = "";
  const { ctx } = ctxOf();
  const code = await withWorkbench(ctx, "test", async (wb) => {
    const s = wb.createCase({ title: "[synthetic] t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" }, ctx.human);
    id = s.id;
    const es = s.entries();
    expect(es.map((e) => e.type)).toEqual(["case.created", "clock.bound"]);
    expect(es.map((e) => e.ts)).toEqual(["2026-12-14T09:00:00.000Z", "2026-12-14T09:00:00.000Z"]);
    expect(es[1]!.payload).toEqual({ mode: "sim", start: "2026-12-07T00:00:00.000Z" });
    return 0;
  });
  expect(code).toBe(0);
  expect(id).toBe("CASE-1");
});

test("start with a case present is refused: start the clock in a fresh setup", () => {
  const other = mkdtempSync(join(tmpdir(), "synth-clock-b-"));
  try {
    mkdirSync(join(other, "home"));
    const b = buildSetup(join(other, "setup"), { params: TINY_PARAMS, model: "scripted" }, null);
    const config = loadConfig({ path: b.config, env: {}, home: join(other, "home") });
    const wb = Workbench.open(config.data_dir, { synthetic: true, store: config.cases.store, memory: config.memory.store, onError: () => {} });
    try { wb.createCase({ title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" }, { kind: "human", id: config.user }); } finally { wb.close(); }
    const { dir, setup } = setupOf(config);
    const out: string[] = [];
    expect(() => synthClock({ config, dir, setup, human: { kind: "human", id: config.user }, io: { log: (l) => out.push(l), error: () => {} } }, { sub: "start", at: "2026-12-07" })).toThrow("start the clock in a fresh setup");
    expect(existsSync(join(other, "setup", "clock.json"))).toBe(false);
  } finally {
    rmSync(other, { recursive: true, force: true });
  }
});

test("a clock file that is not one is an error that names it", () => {
  writeFileSync(clockFile(), "{}");
  expect(() => simOptions(configOf())).toThrow("is not a simulated clock");
  writeFileSync(clockFile(), JSON.stringify({ format: 1, start: "2026-12-07T00:00:00.000Z", now: "2026-12-14T09:00:00.000Z" }));
});
