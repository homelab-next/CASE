// The explorer's read routes (slice 19): the catalogue graph, the explorer drawn from the plan at the gate, and a route search. All three read the
// registry and the case's ledger and write nothing; a search asks no source. They are in app.ts's route table behind the same guard and the same
// read role as /api/routes, and a case-scoped path because the window and limits are the case's frame.
import { isPlainObject } from "../core/canonical";
import type { ExplorerExploreReq, ExplorerPrefill } from "../core/explorer";
import { explore } from "pivot/plan/explore";
import type { ExploreInput, ExploreStart } from "pivot/plan/explore";
import { COST_CLASSES, GRADES } from "pivot/plan/explorer-types";
import type { ExploreFilters, NodeRef } from "pivot/plan/explorer-types";
import { explorerGraph } from "pivot/plan/graph";
import type { EngineDeps } from "../pipeline/engine";
import { exploreLimits, prefillOf } from "../pipeline/explorer";
import { frameOf } from "../pipeline/stages/agent";
import type { CaseHub } from "./hub";
import type { Reading } from "./roles";

export interface ExplorerRouteDeps {
  hub: CaseHub;
  /** A reason as the person may see it. */
  shown: (text: string) => string;
}
export interface ExplorerCall { req: Request; url: URL; params: string[]; body(): Promise<unknown> }
export interface ExplorerRoute {
  method: "GET" | "POST"; path: RegExp; needs: { read: Reading }; kind: "api";
  handle(call: ExplorerCall): Response | Promise<Response>;
}

const json = (status: number, body: unknown): Response => Response.json(body, { status });
const refused = (status: number, ...reasons: string[]): Response => json(status, { ok: false, refused: reasons });
const isText = (x: unknown): x is string => typeof x === "string";

/** The request as the explorer reads it, or what is wrong with it. Nothing else of the body is read: window and limits are the case's. */
export function exploreReqOf(body: unknown): ExplorerExploreReq | string {
  if (!isPlainObject(body)) return "the body must be a JSON object";
  const extra = Object.keys(body).find((k) => !["starts", "goals", "taken", "sort", "filters"].includes(k));
  if (extra !== undefined) return `the body has a field it should not have: ${extra.slice(0, 40)}`;
  const { starts, goals, taken, sort, filters } = body;
  if (!Array.isArray(starts) || !starts.every((s) => isPlainObject(s) && (s.type === undefined || isText(s.type)) && (s.column === undefined || isText(s.column)) && (s.value === undefined || s.value === null || isText(s.value)))) {
    return "starts is a list of { type or column, value }";
  }
  if (!Array.isArray(goals) || !goals.every((g) => isPlainObject(g) && ((g.kind === "type" && isText(g.type)) || (g.kind === "column" && isText(g.column))))) return "goals is a list of types and columns";
  if (taken !== undefined && !(Array.isArray(taken) && taken.every(isText))) return "taken is a list of pivot ids";
  if (sort !== undefined && sort !== "hops" && sort !== "cost") return "sort is hops or cost";
  if (filters !== undefined) {
    if (!isPlainObject(filters) || Object.keys(filters).some((k) => k !== "max_cost" && k !== "min_evidence")) return "filters holds max_cost and min_evidence only";
    if (filters.max_cost !== undefined && !(isText(filters.max_cost) && (COST_CLASSES as readonly string[]).includes(filters.max_cost))) return `max_cost is one of ${COST_CLASSES.join(", ")}`;
    if (filters.min_evidence !== undefined && !(isText(filters.min_evidence) && (GRADES as readonly string[]).includes(filters.min_evidence))) return `min_evidence is one of ${GRADES.join(", ")}`;
  }
  return body as unknown as ExplorerExploreReq;
}

/** The routes of the explorer, for app.ts's table. */
export function explorerRoutes(d: ExplorerRouteDeps): ExplorerRoute[] {
  /** The case's engine deps (its bound version's registry) and its frame. */
  const frameOfCase = (id: string): { deps: EngineDeps; session: ReturnType<CaseHub["read"]>; frame: ReturnType<typeof frameOf> } => {
    const session = d.hub.read(id);
    // a GET writes nothing: the case's deps are looked at, not opened through an engine that would recover it
    const deps = d.hub.depsFor(id);
    return { deps, session, frame: frameOf({ session, deps }) };
  };
  return [
    {
      method: "GET", path: /^\/api\/cases\/([^/]+)\/explorer\/graph$/, needs: { read: "explorer" }, kind: "api",
      handle: ({ params }) => json(200, explorerGraph(d.hub.depsFor(params[0]!).registry)),
    },
    {
      // the explorer drawn from the plan at the gate: null when no plan is proposed, or in a probe child (its plan is accepted by code)
      method: "GET", path: /^\/api\/cases\/([^/]+)\/explorer\/prefill$/, needs: { read: "explorer" }, kind: "api",
      handle: ({ params }) => {
        const { session, frame } = frameOfCase(params[0]!);
        const { plan, run } = session.state;
        const open = run.id !== null && run.waiting === "plan" && plan.status === "proposed" && plan.current !== null && session.state.improve.probe_of === null;
        return json(200, open ? (prefillOf(plan.current!, frame) satisfies ExplorerPrefill) : null);
      },
    },
    {
      method: "POST", path: /^\/api\/cases\/([^/]+)\/explorer\/explore$/, needs: { read: "explorer" }, kind: "api",
      handle: async ({ params, body }) => {
        const asked = exploreReqOf(await body());
        if (typeof asked === "string") return refused(400, asked);
        const { deps, session, frame } = frameOfCase(params[0]!);
        if (session.state.plan.current === null) return refused(409, "the case has no plan to explore for");
        const input: ExploreInput = {
          starts: asked.starts.map((s): ExploreStart => ({ ...(s.type === undefined ? {} : { type: s.type }), ...(s.column === undefined ? {} : { column: s.column }), ...(s.value === undefined ? {} : { value: s.value }) })),
          goals: asked.goals as NodeRef[], window: frame.window, limits: exploreLimits(frame.limits),
          ...(asked.taken === undefined ? {} : { taken: asked.taken }), ...(asked.sort === undefined ? {} : { sort: asked.sort }),
          ...(asked.filters === undefined ? {} : { filters: asked.filters as ExploreFilters }),
        };
        try {
          return json(200, explore(deps.registry, deps.runner.observables, input));
        } catch (err) {
          // a request over a cap, a limit out of range or a taken hop that does not apply: said as a sentence
          if (err instanceof RangeError) return refused(400, d.shown(err.message));
          throw err;
        }
      },
    },
  ];
}
