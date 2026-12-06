// What a route the finder offers hands on, and whether its search was cut short (PATH 0.16): a hop may reach a type through a column beside its
// pivot's `to`, and the walk stops at a step cap. Both are said to a person and a model; neither changes which routes there are.
import { enumerate, goalKey } from "pivot/plan/search";
import type { Hop, Route, SeekLimits, Seeker } from "./seeker";
import type { Registry } from "./registry";

/** The finder's own caps (pivot's cheapest seeker keeps them to itself). */
const MAX_ROUTES = 5;
const MAX_STEPS = 20000;
export const STOPPED_EARLY = "search stopped early: some routes may be missing";

/**
 * A route's hops with `to` the type each hands on: what the next hop starts from, and for the last the type asked for. Where that is not the
 * pivot's own `to`, a row may exist with that column empty, so an empty answer is only "not seen".
 */
export function handedOn(hops: readonly Hop[], want: string): Hop[] {
  return hops.map((h, n) => {
    const to = hops[n + 1]?.from ?? want;
    return to === h.to ? h : { ...h, to, empty_means: "not-seen" as const };
  });
}

/** The registry as a walk before PATH 0.16 read it: each pivot reaches its own `to` and nothing beside it. */
const toOnly = (registry: Registry): Registry => ({
  pivots: () => registry.pivots().map((p) => ({ ...p, yields: {} })), source: (id: string) => registry.source(id), rootOf: (dir: string) => registry.rootOf(dir),
}) as unknown as Registry;

const keyOf = (r: Route): string => r.hops.map((h) => h.pivot).join(">");
const cheapestFirst = (a: Route, b: Route): number => a.weight - b.weight || a.hops.length - b.hops.length || (keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0);

/**
 * The workbench's cheapest seeker: pivot's five cheapest routes, and the five cheapest it finds when each pivot reaches its own `to` alone.
 * Since PATH 0.16 a route may also go through a column beside it and ends at its first arrival, so such routes (often free) would otherwise
 * crowd a pivot's own lookup, a costly one above all, out of the five, or end a route one hop early on a column. Cheapest first, as pivot
 * orders them; the same limits and blocked pivots.
 */
export function offeredSeeker(registry: Registry): Seeker {
  return {
    routes(have, want, limits, blocked = new Set()) {
      const goal = { kind: "type" as const, type: want };
      const walk = (from: Registry): Route[] => enumerate(from as never, have, [goal], { ...limits, max_routes: MAX_ROUTES, max_steps: MAX_STEPS }, blocked).routes.get(goalKey(goal)) ?? [];
      const own = walk(toOnly(registry));
      const seen = new Set(own.map(keyOf));
      // a route both walks find is taken from the first, so its hops are the ones the pivots state
      return [...own, ...walk(registry).filter((r) => !seen.has(keyOf(r)))].sort(cheapestFirst);
    },
  };
}

/** Whether every hop hands on its pivot's own `to`: what a reader that follows `to` alone can check. */
export const followsTo = (hops: readonly Hop[], want: string): boolean => hops.every((h, n) => h.to === (hops[n + 1]?.from ?? want));

/** Whether the finder's walk from these types to `want` stopped at its step cap, so that routes may be missing. Contacts no source. */
export function searchStopped(registry: Registry, have: string[], want: string, limits: SeekLimits): boolean {
  const goal = { kind: "type" as const, type: want };
  const found = enumerate(registry as never, have, [goal], { ...limits, max_routes: MAX_ROUTES, max_steps: MAX_STEPS });
  return found.stopped;
}
