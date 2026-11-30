// Slice 19, task 3: a literal ExplorerGraph, ExplorerPrefill and ExplorePlan with synthetic names, so the explorer's state and panel are tested
// without a registry or a server (the shape follows PATH's own literal graph fixture). Nothing here is real data.
import type { ExplorePlan } from "pivot/plan/explore";
import type { ExplorerColumn, ExplorerGraph, ExplorerPivot } from "pivot/plan/explorer-types";
import type { ExplorerPrefill } from "../../src/core/explorer";

const col = (source: string, table: string, column: string, type: string): ExplorerColumn =>
  ({ key: `${source}.${table}.${column}`, source, table, column, type, derived: false, via: null, meaning: `The ${column}.` });
const columns: ExplorerColumn[] = [
  col("assets", "assets", "address", "address"), col("assets", "assets", "asset", "asset"), col("reputation", "lookup", "verdict", "verdict"),
  col("signins", "signins", "account", "account"), col("signins", "signins", "host", "asset"), col("wifi", "wifi", "ap", "host"), col("wifi", "wifi", "address", "address"),
].sort((a, b) => (a.key < b.key ? -1 : 1));
const keys = (type: string): string[] => columns.filter((c) => c.type === type).map((c) => c.key);
const T = (id: string, title: string): ExplorerGraph["types"][number] => ({ id, title, normalise: `${id} as written`, stix: [], tags: ["synthetic"], columns: keys(id) });
const HASH = "0".repeat(64);
const piv = (id: string, from: string, to: string, source: string, inCol: string[], outCol: string[], rest: Partial<ExplorerPivot> = {}): ExplorerPivot => ({
  id, title: id, hash: HASH, from, to, source, inventory: null, reaches: [to], in_columns: inCol, out_columns: outCol,
  evidence: "api-model", evidence_basis: "confirmed-source", cost_class: "free", weight: 0, unit: "rows", gate: [], confirmed: true, needs_window: false, ...rest,
});

export const GRAPH: ExplorerGraph = {
  format: "path-graph", version: 1,
  types: [T("account", "Account"), T("address", "Address"), T("asset", "Asset"), T("host", "Host"), T("verdict", "Verdict")],
  columns,
  sources: [
    { id: "assets", title: "Assets", confirmed: true, where: "machine", columns: keys("address").filter((k) => k.startsWith("assets")).concat(columns.filter((c) => c.source === "assets" && c.type === "asset").map((c) => c.key)) },
    { id: "reputation", title: "Reputation", confirmed: true, where: "machine", columns: ["reputation.lookup.verdict"] },
    { id: "signins", title: "Sign-ins", confirmed: true, where: "machine", columns: ["signins.signins.account", "signins.signins.host"] },
    { id: "wifi", title: "Wi-Fi", confirmed: true, where: "machine", columns: ["wifi.wifi.address", "wifi.wifi.ap"] },
  ],
  pivots: [
    piv("address_to_asset", "address", "asset", "assets", ["assets.assets.address"], ["assets.assets.asset"], { evidence: "verified", evidence_basis: "complete-inventory" }),
    piv("address_to_verdict", "address", "verdict", "reputation", [], ["reputation.lookup.verdict"], { cost_class: "L", weight: 5, unit: "lookups", gate: ["costly"] }),
    piv("address_to_wifi", "address", "host", "wifi", ["wifi.wifi.address"], ["wifi.wifi.ap"]),
    piv("asset_to_accounts", "asset", "account", "signins", ["signins.signins.host"], ["signins.signins.account"]),
  ],
  notes: [],
};

export const ADDRESS = "198.51.100.77";
/** The agent's plan: an account route (two free hops) and a verdict route (one costly hop). */
export const PREFILL: ExplorerPrefill = {
  plan: "plan-1",
  edit: {
    basis: "plan-1", starts: [{ type: "address", column: null, value: ADDRESS }],
    goals: [{ kind: "type", type: "account" }, { kind: "type", type: "verdict" }],
    picks: [{ goal: "type:account", hops: ["address_to_asset", "asset_to_accounts"] }, { goal: "type:verdict", hops: ["address_to_verdict"] }],
  },
  agent_picks: [{ goal: "type:account", hops: ["address_to_asset", "asset_to_accounts"] }, { goal: "type:verdict", hops: ["address_to_verdict"] }],
  opaque: [{ subgoal: "g3", title: "Triage the address", playbook: "address-triage" }],
  window: { from: "2026-11-17T00:00:00.000Z", to: "2026-11-24T00:00:00.000Z" },
  limits: { max_hops: 4, max_routes: 20, max_weight: null, allow_unconfirmed: false },
};

const hopOf = (id: string): ExplorePlan["routes"][number]["hops"][number] => {
  const p = GRAPH.pivots.find((x) => x.id === id)!;
  return {
    pivot: id, title: p.title, source: p.source, from: p.from, to: p.to, free: p.cost_class === "free", weight: p.weight, needs_window: false, empty_means: "not-seen", confirmed: true,
    marking: "TLP:GREEN", unit: p.unit, inventory: null, reaches: p.reaches, new: p.reaches,
  } as never;
};
/** An ExplorePlan with the given routes (each: goal key and pivot ids) and goals (key, status, the hop that reached it). */
export function explorePlan(routes: { goal: string; hops: string[] }[], goals: { key: string; status: "open" | "held" | "reached"; by: string | null }[] = []): ExplorePlan {
  return {
    sort: "hops", limits: PREFILL.limits, starts: [{ type: "address", values: [ADDRESS] }], taken: [], reached: [{ type: "address", by: null }],
    goals: goals.map((g) => ({ goal: g.key.startsWith("column:") ? { kind: "column", column: g.key.slice(7) } : { kind: "type", type: g.key.slice(5) }, key: g.key, status: g.status, by: g.by, routes: [], reason: null })),
    routes: routes.map((r, i) => ({
      id: `r${i + 1}`, hops: r.hops.map(hopOf), hop_count: r.hops.length, weight: 0, costs: [], free: true, needs_window: false, reaches: [], goals: [r.goal],
      proof: { empty: "not-seen", inventory: null, line: "" }, caveats: [],
    })),
    playbooks: [], refused: [], caveats: [], complete: true, steps: 1,
  } as never;
}

/** The same graph with catalogue text that tries to be markup: every place a title, id or note reaches the screen. */
export const HOSTILE = "<img src=x onerror=alert(1)>";
export function hostileGraph(): ExplorerGraph {
  const g = structuredClone(GRAPH);
  g.types[0]!.title = HOSTILE;
  g.types[0]!.normalise = HOSTILE;
  g.types[0]!.tags = [HOSTILE];
  g.columns[0]!.meaning = HOSTILE;
  g.pivots[0]!.title = HOSTILE;
  return g;
}
