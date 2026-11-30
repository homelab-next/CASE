// The synthetic setup's simulated clock (slice 20): `<setup>/clock.json` holds `{ format, start, now }`. `synth clock start` writes it in a fresh setup, `advance`
// moves `now` forward and never back, and every form that opens the setup's workbench reads it, so the entries' times are the simulated time and a case binds a
// sim clock. A setup with no clock.json is a setup with wall time, exactly as before. Only a synthetic setup has one.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { SIM_CLOCK_FORMAT, isInstant } from "../core/clock";
import { isObj } from "../core/state/guards";
import { SYNTH_SETUP_FILE } from "../modules/config";
import type { Config } from "../modules/config";
import { SynthRefused } from "./setup";
import type { SynthContext } from "./setup";

export const CLOCK_FILE = "clock.json";
export interface ClockFile { format: 1; start: string; now: string }

export const clockPath = (dir: string): string => join(dir, CLOCK_FILE);

/** The clock file of a setup, or null when there is none; a file that is not a clock is an error that names it. */
export function readClock(dir: string): ClockFile | null {
  const file = clockPath(dir);
  if (!existsSync(file)) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(readFileSync(file, "utf8")); } catch { parsed = null; }
  if (!isObj(parsed) || parsed.format !== SIM_CLOCK_FORMAT || !isInstant(parsed.start) || !isInstant(parsed.now) || Date.parse(parsed.now) < Date.parse(parsed.start)) throw new SynthRefused(`${file} is not a simulated clock`);
  return { format: 1, start: parsed.start, now: parsed.now };
}

export function writeClock(dir: string, c: ClockFile): void {
  const file = clockPath(dir);
  mkdirSync(dir, { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(c, null, 2)}\n`);
  renameSync(tmp, file);
}

/** What a workbench of the setup is opened with for the clock: its time and sim_clock when the setup has a clock file, nothing otherwise (wall time). */
export function simOptions(config: Config): { now?: () => string; sim_clock?: { start: string } } {
  if (config.path === null || !config.synthetic) return {};
  const dir = dirname(config.path);
  if (!existsSync(join(dir, SYNTH_SETUP_FILE))) return {};
  const c = readClock(dir);
  if (c === null) return {};
  return { now: () => readClock(dir)?.now ?? c.now, sim_clock: { start: c.start } };
}

const INSTANT = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})Z)?$/;
/** An instant as `YYYY-MM-DD` (midnight) or `YYYY-MM-DDTHH:MM:SSZ`, as the ledger writes it; null for anything else. */
export function parseInstant(text: string): string | null {
  const m = INSTANT.exec(text);
  if (m === null) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0)));
  const back = d.toISOString();
  return back.slice(0, 10) === `${m[1]}-${m[2]}-${m[3]}` && (m[4] === undefined || back.slice(11, 19) === `${m[4]}:${m[5]}:${m[6]}`) ? back : null;
}

const UNIT_MS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
/** `30m`, `1h`, `2d` or `1w` in milliseconds; null for anything else. */
export function parseSpan(text: string): number | null {
  const m = /^([1-9][0-9]{0,5})([mhdw])$/.exec(text);
  return m === null ? null : Number(m[1]) * UNIT_MS[m[2]!]!;
}

/** True when the setup has made a case: a case folder, a high-water mark above 0, or a file in its store. */
export function hasCases(config: Config): boolean {
  const cases = join(config.data_dir, "cases");
  if (existsSync(cases) && readdirSync(cases).some((n) => /^CASE-/.test(n))) return true;
  const mark = join(cases, ".high-water");
  if (existsSync(mark) && Number(readFileSync(mark, "utf8").trim()) > 0) return true;
  return existsSync(config.cases.store) && readdirSync(config.cases.store).length > 0;
}

export interface ClockCommand { sub: "start" | "show" | "advance"; at?: string; to?: string; by?: string }

/** `synth clock start|show|advance`. */
export function synthClock(ctx: SynthContext, cmd: ClockCommand): number {
  const { dir, io, config } = ctx;
  const now = readClock(dir);
  if (cmd.sub === "show") {
    if (now === null) { io.log("no simulated clock: this setup runs on wall time"); return 0; }
    io.log(`simulated clock: now ${now.now} (started ${now.start})`);
    return 0;
  }
  if (cmd.sub === "start") {
    const start = parseInstant(cmd.at ?? "");
    if (start === null) throw new SynthRefused(`--at wants YYYY-MM-DD or YYYY-MM-DDTHH:MM:SSZ, not ${cmd.at ?? ""}`);
    if (now !== null) throw new SynthRefused(`the clock is already started (now ${now.now}); start the clock in a fresh setup`);
    if (hasCases(config)) throw new SynthRefused("this setup already has a case; start the clock in a fresh setup");
    writeClock(dir, { format: 1, start, now: start });
    io.log(`simulated clock started: now ${start}`);
    return 0;
  }
  if (now === null) throw new SynthRefused("no simulated clock: run `synth clock start --at <date>` in a fresh setup first");
  let to: string | null;
  if (cmd.to !== undefined) {
    to = parseInstant(cmd.to);
    if (to === null) throw new SynthRefused(`--to wants YYYY-MM-DD or YYYY-MM-DDTHH:MM:SSZ, not ${cmd.to}`);
  } else {
    const span = parseSpan(cmd.by ?? "");
    if (span === null) throw new SynthRefused(`--by wants a span like 30m, 1h, 2d or 1w, not ${cmd.by ?? ""}`);
    to = new Date(Date.parse(now.now) + span).toISOString();
  }
  if (Date.parse(to) < Date.parse(now.now)) throw new SynthRefused(`the clock goes forward only: now is ${now.now}, not ${to}`);
  if (to === now.now) { io.log(`simulated clock already at ${to}`); return 0; }
  writeClock(dir, { ...now, now: to });
  io.log(`simulated clock advanced: now ${to}`);
  return 0;
}
