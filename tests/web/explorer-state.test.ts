// Slice 19, task 3: the explorer's state, with no DOM. A literal graph and the agent's prefill.
import { expect, test } from "bun:test";
import { ExplorerModel, pickKey } from "../../src/web/panels/explorer-state";
import { ADDRESS, explorePlan, GRAPH, PREFILL } from "./explorer-fixture";

const model = (storage: Storage | null = null): ExplorerModel => new ExplorerModel(GRAPH, PREFILL, storage);

test("pre-filled from the plan: its starts, goals and picks, the picks badged as the agent's, and nothing changed yet", () => {
  const m = model();
  expect(m.starts).toEqual([{ type: "address", column: null, value: ADDRESS }]);
  expect(m.goals.map((g) => g.kind === "type" ? g.type : g.column)).toEqual(["account", "verdict"]);
  expect(m.picks.map((p) => p.by)).toEqual(["agent", "agent"]);
  expect(m.dirty()).toBe(false);
  expect(m.removedAgentPicks()).toEqual([]);
  const r = m.finalPlan();
  if (!("plan" in r)) throw new Error(r.error);
  expect(r.plan.summary).toMatchObject({ goals_committed: 2, lookups: 3, gated_hops: 1 });
  expect(m.needBudget(r.plan)).toBe(1);
});

test("a start of either kind needs a value; a column start asks for its column", () => {
  const m = model();
  m.addStart({ kind: "type", type: "domain" });
  expect(m.startsReady()).toBe(false);
  m.removeStart(1);
  m.addStart({ kind: "column", column: "wifi.wifi.address" });
  expect(m.startsReady()).toBe(false);
  expect(m.starts[1]).toEqual({ type: null, column: "wifi.wifi.address", value: "" });
  m.setStartValue(1, "198.51.100.9");
  expect(m.startsReady()).toBe(true);
  expect(m.exploreReq().starts).toEqual([{ type: "address", value: ADDRESS }, { column: "wifi.wifi.address", value: "198.51.100.9" }]);
  expect(m.typeOfStart(m.starts[1]!)).toBe("address");
  expect(m.dirty()).toBe(true);
  // the same start and value is not added twice
  m.addStart({ kind: "column", column: "wifi.wifi.address" }, "198.51.100.9");
  expect(m.starts.length).toBe(2);
});

test("a goal of either kind; removing a goal removes the picks made for it", () => {
  const m = model();
  m.addGoal({ kind: "column", column: "wifi.wifi.ap" });
  m.addGoal({ kind: "type", type: "host" });
  m.addGoal({ kind: "type", type: "host" });
  expect(m.goals.length).toBe(4);
  m.removeGoal("type:account");
  expect(m.picks.map((p) => p.pick.goal)).toEqual(["type:verdict"]);
  expect(m.removedAgentPicks()).toEqual([PREFILL.agent_picks[0]!]);
  expect(m.dirty()).toBe(true);
});

test("a chain is taken hop by hop; when a hop reaches a goal, the chain becomes a route pick, and a hop that does not leaves it open", () => {
  const m = model();
  m.removePick(0);
  m.take("address_to_asset");
  expect(m.exploreReq().taken).toEqual(["address_to_asset"]);
  expect(m.onFound(explorePlan([{ goal: "type:account", hops: ["asset_to_accounts"] }], [{ key: "type:account", status: "open", by: null }, { key: "type:verdict", status: "open", by: null }]))).toBe(0);
  expect(m.taken).toEqual(["address_to_asset"]);
  expect(m.found).not.toBeNull();
  m.take("asset_to_accounts");
  expect(m.onFound(explorePlan([], [{ key: "type:account", status: "reached", by: "asset_to_accounts" }, { key: "type:verdict", status: "open", by: null }]))).toBe(1);
  expect(m.taken).toEqual([]);
  expect(m.picks.at(-1)).toEqual({ pick: { goal: "type:account", hops: ["address_to_asset", "asset_to_accounts"] }, by: "agent" });
  // the same chain as the agent's is the agent's pick again; a different one is the person's
  m.take("address_to_wifi");
  m.onFound(explorePlan([], [{ key: "type:account", status: "open", by: null }]));
  m.untake();
  expect(m.taken).toEqual([]);
});

test("a found route is added as a pick for each goal it reaches, ending at the first hop that arrives", () => {
  const m = model();
  m.removePick(1);
  m.addGoal({ kind: "type", type: "host" });
  const r = explorePlan([{ goal: "type:host", hops: ["address_to_wifi"] }]).routes[0]!;
  m.addRoute(r);
  expect(m.picks.at(-1)).toEqual({ pick: { goal: "type:host", hops: ["address_to_wifi"] }, by: "you" });
  // the same route twice is one pick
  m.addRoute(r);
  expect(m.picks.filter((p) => p.pick.goal === "type:host").length).toBe(1);
  m.addRoute(explorePlan([{ goal: "type:account", hops: ["address_to_asset", "asset_to_accounts"] }]).routes[0]!);
  expect(m.picks.some((p) => pickKey(p.pick) === pickKey(PREFILL.agent_picks[0]!) && p.by === "agent")).toBe(true);
});

test("a waypoint is a pick with no goal; the plan holds it, and a hop nothing feeds is a sentence, not a crash", () => {
  const m = model();
  m.addWaypoint("address_to_wifi");
  expect(m.picks.at(-1)).toEqual({ pick: { goal: null, hops: ["address_to_wifi"] }, by: "you" });
  const r = m.finalPlan();
  if (!("plan" in r)) throw new Error(r.error);
  expect(r.plan.hops.map((h) => h.pivot)).toContain("address_to_wifi");
  m.addWaypoint("no_such_pivot");
  expect(m.picks.length).toBe(3);
  const lone = model();
  lone.removeStart(0);
  // PATH v0.11.1 (slice 24, ruling C7: this pin moved with the dependency): a plan with no start is no longer an error; it holds no hop and says, for each pick, what it cannot feed
  const none = lone.finalPlan();
  if (!("plan" in none)) throw new Error(none.error);
  expect(none.plan.hops).toEqual([]);
  expect(none.plan.refused.map((x) => x.reason)).toEqual(["pick 1: address_to_asset takes an address, which the plan does not have", "pick 2: address_to_verdict takes an address, which the plan does not have"]);
});

test("Apply's edit holds identifiers only: the basis, starts, goals and picks", () => {
  const m = model();
  m.addWaypoint("address_to_wifi");
  const e = m.edit();
  expect(Object.keys(e).sort()).toEqual(["basis", "goals", "picks", "starts"]);
  expect(e.basis).toBe("plan-1");
  expect(JSON.stringify(e)).not.toMatch(/evidence|cost|gate|weight|title/);
  expect(e.picks.at(-1)).toEqual({ goal: null, hops: ["address_to_wifi"] });
});

test("the view is kept for the session in storage, and a storage that throws changes nothing", () => {
  const kept = new Map<string, string>();
  const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } } as unknown as Storage;
  const m = model(storage);
  expect(m.view.view).toBe("all");
  m.setView({ view: "layers", depth: 2 });
  expect(model(storage).view).toMatchObject({ view: "layers", depth: 2 });
  const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } } as unknown as Storage;
  const b = model(broken);
  b.setView({ view: "path" });
  expect(b.view.view).toBe("path");
});
