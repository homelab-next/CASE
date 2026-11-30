// The simulated clock (slice 20): a synthetic setup may run on a clock of its own, and then every query's window is clamped to "now". Pure and
// browser-safe: nothing here reads a clock; the caller says what time it is.
import type { TimeWindow } from "./types";

export const SIM_CLOCK_FORMAT = 1;

/** The payload of `clock.bound`: the case ran on a simulated clock that began at `start`. */
export interface ClockBoundPayload { mode: "sim"; start: string }

const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
/** True for a UTC timestamp as the ledger writes one (`2026-12-07T09:00:00.000Z`) that is a real instant. */
export const isInstant = (x: unknown): x is string => typeof x === "string" && UTC.test(x) && !Number.isNaN(Date.parse(x));

/** True for a well-formed `clock.bound` payload. */
export function isClockBound(x: unknown): x is ClockBoundPayload {
  if (typeof x !== "object" || x === null || Array.isArray(x)) return false;
  const o = x as Record<string, unknown>;
  return Object.keys(o).sort().join() === "mode,start" && o.mode === "sim" && isInstant(o.start);
}

const AFTER_NOW = "the window starts at or after the simulated now";

/**
 * The window a query may ask at the simulated `now`: a `to` after now, or open, becomes now (`clamped`); a `from` is kept (open stays open); a window
 * already inside now is returned as it was. A `from` at or after the clamped `to` is a problem, said.
 */
export function clampWindow(asked: TimeWindow, now: string): { used: TimeWindow; clamped: boolean } | { problem: string } {
  const t = Date.parse(now);
  const to = asked.to === null || Date.parse(asked.to) > t ? now : asked.to;
  if (asked.from !== null && Date.parse(asked.from) >= Date.parse(to)) return { problem: AFTER_NOW };
  return { used: { from: asked.from, to }, clamped: to !== asked.to };
}
