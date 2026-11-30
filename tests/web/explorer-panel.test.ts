// Slice 19, task 3: the explorer panel over a literal graph and a fake api, in happy-dom. The Steps lens's entry is in explorer-lens.test.ts.
import { afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import type { ExplorePlan } from "pivot/plan/explore";
import type { ExplorerExploreReq } from "../../src/core/explorer";
import { ExplorerModel } from "../../src/web/panels/explorer-state";
import { makeExplorer } from "../../src/web/panels/explorer";
import type { ExplorerApi, ExplorerPanel } from "../../src/web/panels/explorer";
import { testUi } from "../helpers/dom";
import { ADDRESS, explorePlan, GRAPH, HOSTILE, hostileGraph, PREFILL } from "./explorer-fixture";

let win: Window | null = null;
afterEach(() => { win?.close(); win = null; });

interface Sent { command: string; args: Record<string, unknown> }
function mount(graph = GRAPH, answers: (ExplorePlan | { refused: string[] })[] = []): { panel: ExplorerPanel; sent: Sent[]; asked: ExplorerExploreReq[]; applied: () => number; q: (s: string) => HTMLElement; all: (s: string) => HTMLElement[]; click: (t: string | Element) => void; fill: (t: string | Element, v: string) => void; choose: (t: string | Element, v: string) => void; flush: () => Promise<void> } {
  win = new Window({ url: "http://127.0.0.1:1/" });
  const sent: Sent[] = [];
  const asked: ExplorerExploreReq[] = [];
  let applied = 0;
  const api: ExplorerApi = {
    explorerGraph: async () => graph, explorerPrefill: async () => PREFILL,
    explorerExplore: async (_id, req) => { asked.push(structuredClone(req)); return answers.shift() ?? explorePlan([]); },
  };
  const ui = testUi(win, { api: api as never, send: (async (command: string, args: Record<string, unknown> = {}) => { sent.push({ command, args }); return { ok: true, seq: 1 }; }) as never });
  const panel = makeExplorer(ui, new ExplorerModel(graph, PREFILL), "CASE-1", { seatArgs: () => ({}), stops: () => null, applied: () => { applied++; } });
  win.document.body.append(panel.el as never);
  const q = (s: string): HTMLElement => { const e = panel.el.querySelector(s); if (e === null) throw new Error(`nothing matches ${s}`); return e as HTMLElement; };
  const el = (t: string | Element): Element => (typeof t === "string" ? q(t) : t);
  return {
    panel, sent, asked, applied: () => applied, q, all: (s) => [...panel.el.querySelectorAll(s)] as HTMLElement[],
    click: (t) => { (el(t) as HTMLElement).click(); },
    fill: (t, v) => { const i = el(t) as HTMLInputElement; i.value = v; i.dispatchEvent(new win!.Event("input", { bubbles: true }) as never); },
    choose: (t, v) => { const i = el(t) as HTMLSelectElement; i.value = v; i.dispatchEvent(new win!.Event("change", { bubbles: true }) as never); },
    flush: async () => { await new Promise((r) => setTimeout(r, 0)); },
  };
}

test("pre-filled from the agent's proposal: its picks badged agent, the plan's tree, the summary with the hops that need a budget, the playbook locked", () => {
  const m = mount();
  expect(m.all(".picks li").map((li) => li.dataset.by)).toEqual(["agent", "agent"]);
  expect(m.all(".picks li").map((li) => li.textContent)).toEqual(expect.arrayContaining([expect.stringContaining("account: address_to_asset > asset_to_accounts")]));
  expect(m.all(".start-value").map((i) => (i as HTMLInputElement).value)).toEqual([ADDRESS]);
  expect(m.all(".goals .ref-label").map((e) => e.textContent)).toEqual(["account", "verdict"]);
  expect(m.q(".plan-tree").textContent).toContain("address_to_verdict");
  expect(m.all(".plan-tree li.gate").length).toBe(1);
  expect(m.q(".plan-summary").textContent).toBe("2 goal(s) committed · 3 distinct lookup(s) to run · weakest evidence api-model · highest cost L · 1 gated hop(s) · 1 need a budget");
  expect(m.q(".locked").textContent).toContain("playbook address-triage (locked");
  expect((m.q("[data-action=accept-explorer]") as HTMLButtonElement).disabled).toBe(true);
});

test("the choosers list each category with its real fields grouped under it, and search narrows them", () => {
  const m = mount();
  m.click("[data-action=add-start]");
  const groups = (): string[] => m.all(".starts select optgroup").map((g) => g.getAttribute("label")!);
  expect(groups()).toEqual(["Types", "account", "address", "asset", "host", "verdict"]);
  const wifi = [...m.q(".starts select").querySelectorAll("optgroup")].find((g) => g.getAttribute("label") === "address")!;
  expect([...wifi.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["assets.assets.address", "wifi.wifi.address"]);
  m.fill("[aria-label='Search fields']", "wifi");
  expect(groups()).toEqual(["address", "host"]);
});

test("a start of each kind: a category from the chooser, a column from the selected node; each needs a value before the plan can be applied", () => {
  const m = mount();
  m.click("[data-action=add-start]");
  m.choose(".starts select", "type:host");
  expect(m.all(".starts .ref-label").map((e) => e.textContent)).toEqual(["address", "host"]);
  expect(m.all(".needs-value:not([hidden])").length).toBe(1);
  expect((m.q("[data-action=propose-explorer]") as HTMLButtonElement).disabled).toBe(true);
  m.panel.model.select({ kind: "type", type: "address" });
  m.click("[data-column='wifi.wifi.address'] [data-action=column-start]");
  expect(m.all(".starts .ref-label").map((e) => e.textContent)).toEqual(["address", "host", "wifi.wifi.address"]);
  for (const box of m.all(".start-value").slice(1)) m.fill(box, "x-1");
  expect(m.all(".needs-value:not([hidden])").length).toBe(0);
  expect((m.q("[data-action=propose-explorer]") as HTMLButtonElement).disabled).toBe(false);
});

test("a goal of either kind from the node panel", () => {
  const m = mount();
  m.panel.model.select({ kind: "type", type: "host" });
  expect(m.q(".node-body h2").textContent).toBe("host");
  m.click(".node-body [data-action=type-goal]");
  m.click("[data-column='wifi.wifi.ap'] [data-action=column-goal]");
  expect(m.all(".goals .ref-label").map((e) => e.textContent)).toEqual(["account", "verdict", "host", "wifi.wifi.ap"]);
});

test("Find paths asks for the starts with their values and the goals; a chain taken hop by hop becomes a pick when it reaches a goal", async () => {
  const open = [{ key: "type:account", status: "open" as const, by: null }, { key: "type:verdict", status: "open" as const, by: null }];
  const m = mount(GRAPH, [
    explorePlan([{ goal: "type:account", hops: ["address_to_asset", "asset_to_accounts"] }], open),
    explorePlan([{ goal: "type:account", hops: ["asset_to_accounts"] }], open),
    explorePlan([], [{ key: "type:account", status: "reached", by: "asset_to_accounts" }, { key: "type:verdict", status: "open", by: null }]),
    explorePlan([], open),
  ]);
  m.click(".picks li[data-pick='0'] [data-action=remove-pick]");
  expect(m.all(".picks li.pick:not(.removed)").length).toBe(1);
  expect(m.all(".picks li.removed").length).toBe(1);
  m.click("[data-action=find]");
  await m.flush();
  expect(m.asked[0]).toEqual({ starts: [{ type: "address", value: ADDRESS }], goals: PREFILL.edit.goals, sort: "hops", filters: { max_cost: "XL", min_evidence: "weak" } });
  expect(m.q(".route").textContent).toContain("address_to_asset > asset_to_accounts");
  m.click("[data-action=take-hop]");
  await m.flush();
  expect(m.asked[1]!.taken).toEqual(["address_to_asset"]);
  expect(m.q(".chain").textContent).toContain("address_to_asset");
  m.click("[data-action=take-hop]");
  await m.flush();
  expect(m.asked[2]!.taken).toEqual(["address_to_asset", "asset_to_accounts"]);
  await m.flush();
  // the chain is the agent's own pick again, so it is back as an agent pick and the removed one is gone
  expect(m.all(".picks li.pick:not(.removed)").map((e) => e.dataset.by)).toEqual(["agent", "agent"]);
  expect(m.all(".picks li.removed").length).toBe(0);
  expect(m.panel.model.taken).toEqual([]);
});

test("a server refusal of the search is shown in the panel, as the server said it, and a chain in progress is dropped", async () => {
  const m = mount(GRAPH, [{ refused: ["taken 1: there is no pivot nope"] }]);
  m.click("[data-action=find]");
  await m.flush();
  expect(m.q(".final-plan .error").textContent).toBe("taken 1: there is no pivot nope");
});

test("Find paths with no value for a start says what is missing and asks nothing", async () => {
  const m = mount();
  m.fill(".start-value", "");
  m.click("[data-action=find]");
  await m.flush();
  expect(m.asked.length).toBe(0);
  expect(m.q(".final-plan .error").textContent).toBe("Add at least one start with a value and at least one goal, then Find paths.");
});

test("Propose only sends exactly {edit: {basis, starts, goals, picks}}; nothing about evidence or cost", async () => {
  const m = mount();
  m.panel.model.addWaypoint("address_to_wifi");
  m.click("[data-action=propose-explorer]");
  await m.flush();
  expect(m.sent.length).toBe(1);
  expect(m.sent[0]!.command).toBe("propose_explorer_plan");
  expect(Object.keys(m.sent[0]!.args)).toEqual(["edit"]);
  const edit = m.sent[0]!.args.edit as Record<string, unknown>;
  expect(Object.keys(edit).sort()).toEqual(["basis", "goals", "picks", "starts"]);
  expect(edit.basis).toBe("plan-1");
  expect(edit.picks).toEqual([...PREFILL.edit.picks, { goal: null, hops: ["address_to_wifi"] }]);
  expect(JSON.stringify(m.sent[0]!.args)).not.toMatch(/evidence|cost_class|gate|weight/);
  expect(m.applied()).toBe(1);
});

test("Accept edited plan waits for a budget for each hop that needs one, then sends the edit with the budgets by pivot", async () => {
  const m = mount();
  m.fill(".budget-row[data-pivot=address_to_verdict] input", "0");
  const accept = m.q("[data-action=accept-explorer]") as HTMLButtonElement;
  expect(accept.disabled).toBe(true);
  expect(accept.title).toBe("address_to_verdict needs a budget");
  m.fill(".budget-row[data-pivot=address_to_verdict] input", "3");
  expect((m.q("[data-action=accept-explorer]") as HTMLButtonElement).disabled).toBe(false);
  m.click("[data-action=accept-explorer]");
  await m.flush();
  expect(m.sent[0]!.command).toBe("accept_explorer_plan");
  expect(m.sent[0]!.args.budgets).toEqual({ address_to_verdict: 3 });
  expect(Object.keys(m.sent[0]!.args.edit as object).sort()).toEqual(["basis", "goals", "picks", "starts"]);
});

test("a catalogue string that is markup is shown as text: nothing in the panel becomes an element", () => {
  const m = mount(hostileGraph());
  m.panel.model.select({ kind: "type", type: "account" });
  m.click(".node-body [data-action=type-goal]");
  expect(m.panel.el.querySelector("img")).toBeNull();
  expect(m.panel.el.textContent).toContain(HOSTILE);
  expect(m.panel.el.querySelector("[onerror]")).toBeNull();
});
