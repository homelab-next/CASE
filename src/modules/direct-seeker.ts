// The direct seeker (slice 22), for a synthetic org setup. pivot's cheapest seeker offers five routes, cheapest first, and the org catalogue's free lookups (an account's entitlements, a host's tickets) give
// free chains that crowd a paid lookup out of the five for a start from an account or a host. This seeker offers those five and, after them, every route of one lookup from a held type to the wanted one (at most
// sixteen), so a direct lookup is never hidden by chains. Nothing else changes: the same enumeration, the same order, the same limits. A setup names it with `seeker: direct`; a setup without the org names none.
import { enumerate, goalKey } from "pivot/plan/search";
import type { Goal } from "pivot/plan/search";
import { cheapestSeeker } from "pivot/plan/seeker";
import type { Route, Seeker } from "pivot/plan/seeker";
import type { Registry } from "./registry";

export const DIRECT_SEEKER = "direct";
/** The most direct routes offered beyond the five. */
export const DIRECT_ROUTES_MAX = 16;
const MAX_STEPS = 20000;

const keyOf = (r: Route): string => r.hops.map((h) => h.pivot).join(">");

export function directSeeker(registry: Registry): Seeker {
  const base = cheapestSeeker(registry as never);
  return {
    routes(have, want, limits, blocked = new Set()) {
      const five = base.routes(have, want, limits, blocked);
      const goal: Goal = { kind: "type", type: want };
      const { routes } = enumerate(registry as never, have, [goal], { ...limits, max_hops: 1, max_routes: DIRECT_ROUTES_MAX + five.length, max_steps: MAX_STEPS }, blocked);
      const seen = new Set(five.map(keyOf));
      const extra = (routes.get(goalKey(goal)) ?? []).filter((r) => !seen.has(keyOf(r))).slice(0, DIRECT_ROUTES_MAX);
      return [...five, ...extra];
    },
  };
}
