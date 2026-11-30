// Slice 19: what the explorer panel holds, with no DOM. Starts (a category or one real source.table.column, each with the value the first lookup
// starts from), goals (the same), the picks (a route for a goal, or one hop by itself), the hops taken so far on the way to a goal, and the view
// the person last chose. The final plan is PATH's assemblePlan over the picks. It never sends anything: the panel sends only identifiers
// (ExplorerEdit), and the server rebuilds every hop from the registry. Browser-safe: it imports types and PATH's pure plan modules only.
import type { ExploreGoal, ExplorePlan, ExploreRoute } from "pivot/plan/explore";
import type { ExploreFilters, ExplorerGraph, ExplorerPivot, NodeRef } from "pivot/plan/explorer-types";
import { assemblePlan } from "pivot/plan/finalplan";
import type { DraftHop, DraftStart, FinalPlan, PlanDraft } from "pivot/plan/finalplan";
import { loadView, saveView } from "pivot/web/session";
import type { ViewState } from "pivot/web/session";
import type { ExplorerEdit, ExplorerExploreReq, ExplorerPickIn, ExplorerPrefill, ExplorerStartIn } from "../../core/explorer";

export type { ViewState };
/** A pick and who made it: the agent's own (as the plan was proposed) or the person's. */
export interface PickEntry { pick: ExplorerPickIn; by: "agent" | "you" }

export const startKey = (s: ExplorerStartIn): string => (s.column !== null ? `column:${s.column}` : `type:${s.type ?? ""}`);
export const nodeKey = (n: NodeRef): string => (n.kind === "type" ? `type:${n.type}` : `column:${n.column}`);
export const nodeLabel = (n: NodeRef): string => (n.kind === "type" ? n.type : n.column);
export const pickKey = (p: ExplorerPickIn): string => `${p.goal ?? "-"}|${p.hops.join(">")}|${p.value ?? ""}`;
const copy = <T>(x: T): T => structuredClone(x);

export class ExplorerModel {
  starts: ExplorerStartIn[];
  goals: NodeRef[];
  picks: PickEntry[];
  /** The hops taken so far on the way to a goal, in order; a goal reached commits them as a pick. */
  taken: string[] = [];
  found: ExplorePlan | null = null;
  /** The refs or filters changed since `found` was asked for. */
  stale = false;
  filters: Required<ExploreFilters> = { max_cost: "XL", min_evidence: "weak" };
  node: NodeRef | null = null;
  find = "";
  view: ViewState;
  note: string | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly pivots: Map<string, ExplorerPivot>;
  private readonly storage: Storage | null;

  constructor(readonly graph: ExplorerGraph, readonly prefill: ExplorerPrefill, storage: Storage | null = null) {
    this.storage = storage;
    this.starts = copy(prefill.edit.starts);
    this.goals = copy(prefill.edit.goals);
    const agent = new Set(prefill.agent_picks.map(pickKey));
    this.picks = copy(prefill.edit.picks).map((pick) => ({ pick, by: agent.has(pickKey(pick)) ? ("agent" as const) : ("you" as const) }));
    this.pivots = new Map(graph.pivots.map((p) => [p.id, p]));
    this.view = loadView(storage);
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
  private emit(): void { for (const fn of [...this.listeners]) fn(); }
  private changed(): void { this.stale = true; this.emit(); }

  // ---------- starts and goals ----------
  /** Adds a start (a category or a column); one with no value yet is shown as needing one. A start already held with the same value is not added twice. */
  addStart(ref: NodeRef, value = ""): void {
    const s: ExplorerStartIn = ref.kind === "type" ? { type: ref.type, column: null, value } : { type: null, column: ref.column, value };
    if (this.starts.some((x) => startKey(x) === startKey(s) && x.value === value)) return;
    this.starts.push(s);
    this.changed();
  }
  setStartValue(index: number, value: string): void {
    if (this.starts[index] === undefined) return;
    this.starts[index] = { ...this.starts[index]!, value };
    this.changed();
  }
  removeStart(index: number): void {
    if (this.starts[index] === undefined) return;
    this.starts.splice(index, 1);
    this.taken = [];
    this.changed();
  }
  addGoal(ref: NodeRef): void {
    if (this.goals.some((g) => nodeKey(g) === nodeKey(ref))) return;
    this.goals.push(ref);
    this.changed();
  }
  /** Removing a goal removes the picks made for it. */
  removeGoal(key: string): void {
    this.goals = this.goals.filter((g) => nodeKey(g) !== key);
    this.picks = this.picks.filter((p) => p.pick.goal !== key);
    this.taken = [];
    this.changed();
  }
  setFilters(f: Required<ExploreFilters>): void { this.filters = f; this.changed(); }
  clear(): void {
    this.starts = []; this.goals = []; this.picks = []; this.taken = []; this.found = null; this.stale = false; this.node = null; this.note = null;
    this.emit();
  }
  select(node: NodeRef | null): void { this.node = node; this.emit(); }
  setFind(text: string): void { this.find = text; this.emit(); }
  setNote(text: string | null): void { this.note = text; this.emit(); }

  /** The type a start has (a column start takes its column's). */
  typeOfStart(s: ExplorerStartIn): string | null {
    return s.column === null ? s.type : this.graph.columns.find((c) => c.key === s.column)?.type ?? null;
  }
  /** Every start has a value: the first lookup needs one. */
  startsReady(): boolean { return this.starts.length > 0 && this.starts.every((s) => s.value.trim() !== ""); }

  // ---------- paths ----------
  /** What to ask the server: starts with their values, goals, the hops taken so far and the filters. */
  exploreReq(): ExplorerExploreReq {
    return {
      starts: this.starts.map((s) => ({ ...(s.column !== null ? { column: s.column } : { type: s.type ?? "" }), value: s.value === "" ? null : s.value })),
      goals: copy(this.goals), ...(this.taken.length > 0 ? { taken: [...this.taken] } : {}), sort: "hops", filters: { ...this.filters },
    };
  }
  /** Whether the hop arrives at the goal: it reaches the type, or reads the column out. */
  private arrives(pivot: string, g: NodeRef): boolean {
    const p = this.pivots.get(pivot);
    return p !== undefined && (g.kind === "type" ? p.reaches.includes(g.type) : p.out_columns.includes(g.column));
  }
  /** Takes a hop on the way to a goal. The caller then asks again with `exploreReq()`, and gives the answer to `onFound`. */
  take(pivot: string): void {
    if (!this.pivots.has(pivot) || this.taken.includes(pivot)) return;
    this.taken.push(pivot);
    this.found = null;
    this.emit();
  }
  untake(): void { this.taken.pop(); this.found = null; this.emit(); }
  /**
   * The answer to the question asked: kept as the paths on show. When the hop taken last reached a goal, the hops taken so far become a route
   * pick for it (one pick per goal it reached) and nothing is taken any more. Returns how many picks were made.
   */
  onFound(plan: ExplorePlan): number {
    const last = this.taken[this.taken.length - 1];
    let made = 0;
    if (last !== undefined) {
      for (const g of plan.goals as ExploreGoal[]) {
        if (g.status !== "reached" || g.by !== last) continue;
        const key = g.key;
        if (!this.goals.some((x) => nodeKey(x) === key)) continue;
        this.addPick({ goal: key, hops: [...this.taken] });
        made++;
      }
      if (made > 0) { this.taken = []; this.found = null; this.stale = true; this.emit(); return made; }
    }
    this.found = plan;
    this.stale = false;
    this.emit();
    return made;
  }
  /** Adds a found route as a pick for each goal it reaches, each pick ending at the first hop that arrives. */
  addRoute(route: ExploreRoute): void {
    for (const key of route.goals) {
      const g = this.goals.find((x) => nodeKey(x) === key);
      if (g === undefined) continue;
      const at = route.hops.findIndex((h) => this.arrives(h.pivot, g));
      if (at < 0) continue;
      this.addPick({ goal: key, hops: route.hops.slice(0, at + 1).map((h) => h.pivot) });
    }
  }
  /** One hop by itself: it commits no goal and is still a step of the plan. */
  addWaypoint(pivot: string): void {
    if (this.pivots.has(pivot)) this.addPick({ goal: null, hops: [pivot] });
  }
  private addPick(pick: ExplorerPickIn): void {
    if (this.picks.some((p) => pickKey(p.pick) === pickKey(pick))) return;
    this.picks.push({ pick, by: this.prefill.agent_picks.some((a) => pickKey(a) === pickKey(pick)) ? "agent" : "you" });
    this.changed();
  }
  /** Puts back an agent pick the person removed. */
  restorePick(pick: ExplorerPickIn): void { this.addPick(pick); }
  removePick(index: number): void {
    if (this.picks[index] === undefined) return;
    this.picks.splice(index, 1);
    this.changed();
  }

  // ---------- the final plan ----------
  private hopOf(id: string): DraftHop | null {
    const p = this.pivots.get(id);
    if (p === undefined) return null;
    return {
      pivot: p.id, title: p.title, pivot_hash: p.hash, source: p.source, from: p.from, reaches: [...p.reaches], in_columns: [...p.in_columns], out_columns: [...p.out_columns],
      evidence: p.evidence, cost_class: p.cost_class, weight: p.weight, unit: p.unit, needs_window: p.needs_window, gate: [...p.gate], inventory: p.inventory,
    };
  }
  draft(): PlanDraft {
    const starts: DraftStart[] = [];
    for (const s of this.starts) {
      const type = this.typeOfStart(s);
      if (type === null) continue;
      const d: DraftStart = s.column === null ? { kind: "type", type } : { kind: "column", column: s.column, type };
      if (!starts.some((x) => (x.kind === "type" ? `type:${x.type}` : `column:${x.column}`) === startKey(s))) starts.push(d);
    }
    const picks = this.picks.flatMap(({ pick }) => {
      const hops = pick.hops.map((h) => this.hopOf(h));
      return hops.every((h) => h !== null) ? [{ goal: pick.goal, hops: hops as DraftHop[] }] : [];
    });
    return { starts, goals: copy(this.goals), picks };
  }
  /** The plan PATH assembles from the picks, or the sentence saying why it cannot (a hop nothing feeds). */
  finalPlan(): { plan: FinalPlan } | { error: string } {
    try {
      return { plan: assemblePlan(this.draft()) };
    } catch (err) {
      if (err instanceof RangeError) return { error: err.message };
      throw err;
    }
  }
  /** How many hops of the plan need a budget: a cost class above free (a gated hop that only awaits confirmation needs none). */
  needBudget(plan: FinalPlan): number { return plan.hops.filter((h) => h.cost_class !== "free").length; }

  // ---------- what the person changed ----------
  /** What Apply sends: identifiers only, never evidence, cost or gate. */
  edit(): ExplorerEdit {
    return { basis: this.prefill.plan, starts: copy(this.starts), goals: copy(this.goals), picks: this.picks.map((p) => copy(p.pick)) };
  }
  /** The agent's own picks the person has since removed, shown struck through until Apply. */
  removedAgentPicks(): ExplorerPickIn[] {
    const now = new Set(this.picks.map((p) => pickKey(p.pick)));
    return this.prefill.agent_picks.filter((p) => !now.has(pickKey(p)));
  }
  /** Whether what the person holds differs from what the agent proposed. */
  dirty(): boolean {
    const a = this.prefill.edit;
    return JSON.stringify([this.starts, this.goals, this.picks.map((p) => p.pick)]) !== JSON.stringify([a.starts, a.goals, a.picks]);
  }

  // ---------- the view ----------
  setView(patch: Partial<ViewState>): void {
    this.view = { ...this.view, ...patch, kinds: { ...this.view.kinds, ...(patch.kinds ?? {}) } };
    saveView(this.storage, this.view);
    this.emit();
  }
}
