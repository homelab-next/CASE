// The shapes the explorer (slice 19) passes between the server and the page: types only, no code. The page sends identifiers alone
// (starts with their values, goal keys, picks as pivot ids); the server rebuilds every hop from the registry and never trusts evidence,
// cost or gate from the client.
import type { NodeRef } from "pivot/plan/explorer-types";
import type { TimeWindow } from "./types";

export type { PlanExplorerNote } from "./types";

/** A start the person gives: a category (type) or a column, and the value the first lookup starts from. */
export interface ExplorerStartIn { type: string | null; column: string | null; value: string }
/**
 * A route the person picked for a goal: the goal's key and the pivot ids of its hops, in order. `goal` is null for a waypoint, one hop the
 * person added by itself (it is still a plan step). `value` names which start's value the first hop takes when more than one start has its type.
 */
export interface ExplorerPickIn { goal: string | null; hops: string[]; value?: string }
/** What the person's explorer holds: the catalogue basis it was drawn from, its starts, goals and picks. */
export interface ExplorerEdit { basis: string; starts: ExplorerStartIn[]; goals: NodeRef[]; picks: ExplorerPickIn[] }
/** The explorer drawn from the proposed plan: its edit, the agent's own picks (to tell them from the person's), and its opaque playbook steps. */
export interface ExplorerPrefill {
  plan: string;
  edit: ExplorerEdit;
  agent_picks: ExplorerPickIn[];
  opaque: { subgoal: string; title: string; playbook: string }[];
  window: TimeWindow;
  limits: { max_hops: number; max_routes: number; max_weight: number | null; allow_unconfirmed: boolean };
}
/** A request to explore routes from the starts to the goals; `taken` is the pivots already chosen hop by hop. */
export interface ExplorerExploreReq {
  starts: { type?: string; column?: string; value?: string | null }[];
  goals: NodeRef[];
  taken?: string[];
  sort?: "hops" | "cost";
  filters?: { max_cost?: string; min_evidence?: string };
}
