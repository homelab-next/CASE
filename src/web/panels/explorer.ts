// Slice 19: the explorer at the plan gate, three columns over a final plan. Left: the cost ceiling and weakest link, find a node, describe your
// situation, the starts and goals choosers (each category with its real source.table.column fields grouped under it, searchable; a start needs a
// value), Find paths, Clear. Centre: the graph (All, Layers, Path) and the paths found. Right: the selected node and the columns that carry it.
// Below: the final plan, pre-filled from the agent's proposal (its picks badged "agent", the person's "you", a removed agent pick struck through),
// with the summary, the hops that need a budget, and the two ways to finish: "Accept edited plan" (the plan and its acceptance in one commit
// by the person, under every rule accept_plan has) and "Propose only". Every string from the catalogue is shown as text; nothing is HTML.
import { COST_CLASSES, GRADES } from "pivot/plan/explorer-types";
import type { ExploreFilters, NodeRef } from "pivot/plan/explorer-types";
import { planJson, summaryLine, treeLines } from "pivot/plan/finalplan";
import { suggestOffline } from "pivot/plan/suggest";
import { VERSION } from "pivot/version";
import type { ExplorerExploreReq, ExplorerPrefill } from "../../core/explorer";
import type { ExplorePlan } from "pivot/plan/explore";
import type { ExplorerGraph } from "pivot/plan/explorer-types";
import { tag } from "../chips";
import { clear, keepFocus } from "../dom";
import { makeS } from "../svg";
import type { Ui, View } from "../ui";
import { makeCanvas } from "./explorer-canvas";
import { ExplorerModel, nodeKey, nodeLabel, pickKey } from "./explorer-state";

/** What the panel reads from the server: the case's catalogue graph, the agent's plan as an explorer, and a route search. */
export interface ExplorerApi {
  explorerGraph(caseId: string): Promise<ExplorerGraph>;
  explorerPrefill(caseId: string): Promise<ExplorerPrefill | null>;
  explorerExplore(caseId: string, req: ExplorerExploreReq): Promise<ExplorePlan | { refused: string[] }>;
}
export interface ExplorerOptions {
  /** The seat and note a sign-off carries where the gate has a rule (the Steps lens's seat panel), and why the person may not sign yet. */
  seatArgs(): Record<string, unknown>; stops(): string | null;
  /** Called when a command was accepted: the lens repaints from the fold. */
  applied(): void; storage?: Storage | null;
}
export interface ExplorerPanel extends View { model: ExplorerModel }

const MAX_QUESTION = 2000;
/** A budget as typed: a number above zero, else null. */
const budgetOf = (text: string): number | null => {
  const n = Number(text.trim());
  return text.trim() !== "" && Number.isFinite(n) && n > 0 ? n : null;
};
const refOf = (v: string): NodeRef | null => (v.startsWith("type:") ? { kind: "type", type: v.slice(5) } : v.startsWith("column:") ? { kind: "column", column: v.slice(7) } : null);

/** Loads what the panel needs and builds it, or says why it cannot. */
export async function openExplorer(ui: Ui, caseId: string, opts: ExplorerOptions): Promise<ExplorerPanel | string> {
  const api = ui.api as unknown as ExplorerApi;
  try {
    const [graph, prefill] = await Promise.all([api.explorerGraph(caseId), api.explorerPrefill(caseId)]);
    if (prefill === null) return "There is no proposed plan to edit.";
    return makeExplorer(ui, new ExplorerModel(graph, prefill, opts.storage ?? null), caseId, opts);
  } catch {
    return "The explorer could not be loaded.";
  }
}

export function makeExplorer(ui: Ui, model: ExplorerModel, caseId: string, opts: ExplorerOptions): ExplorerPanel {
  const { h } = ui;
  const s = makeS(ui.doc);
  const { graph } = model;
  const api = ui.api as unknown as ExplorerApi;
  const budgets = new Map<string, string>();
  let needle = "";
  let pending = { starts: 0, goals: 0 };
  let asking = 0;
  let error: string | null = null;
  let sent = false;

  // ---------- left: set up ----------
  const costSel = h("select", { name: "Cost ceiling" }, ...COST_CLASSES.map((c) => h("option", { value: c }, c))) as HTMLSelectElement;
  const gradeSel = h("select", { name: "Weakest link allowed" }, ...GRADES.map((g) => h("option", { value: g }, g))) as HTMLSelectElement;
  const setFilters = (): void => model.setFilters({ max_cost: costSel.value as Required<ExploreFilters>["max_cost"], min_evidence: gradeSel.value as Required<ExploreFilters>["min_evidence"] });
  costSel.addEventListener("change", setFilters);
  gradeSel.addEventListener("change", setFilters);
  const findBox = h("input", { type: "text", name: "Find a node", placeholder: "type to highlight" }) as HTMLInputElement;
  findBox.addEventListener("input", () => model.setFind(findBox.value));
  const situation = h("textarea", { name: "Describe your situation" }) as HTMLTextAreaElement;
  const suggestNote = h("p", { class: "suggest-note muted" });
  const suggest = (): void => {
    const text = situation.value.slice(0, MAX_QUESTION);
    if (text.trim() === "") { suggestNote.textContent = "Describe your situation first."; return; }
    const r = suggestOffline(graph, text);
    for (const t of r.starts) model.addStart({ kind: "type", type: t });
    for (const t of r.goals) model.addGoal({ kind: "type", type: t });
    suggestNote.textContent = r.note;
  };
  const search = h("input", { type: "text", name: "Search fields", placeholder: "search types and source.table.column" }) as HTMLInputElement;
  search.addEventListener("input", () => { needle = search.value.trim().toLowerCase(); rows(true); });
  const startRows = h("div", { class: "ref-rows starts" });
  const goalRows = h("div", { class: "ref-rows goals" });
  const hit = (text: string): boolean => needle === "" || text.toLowerCase().includes(needle);
  /** The options of a chooser: a Types group, then, under each category, every real source.table.column field of it, then the columns with no type. */
  const options = (): DocumentFragment => {
    const frag = ui.doc.createDocumentFragment();
    frag.append(h("option", { value: "" }, "choose…"));
    const types = graph.types.filter((t) => hit(t.id) || hit(t.title));
    if (types.length > 0) frag.append(h("optgroup", { label: "Types" }, ...types.map((t) => h("option", { value: `type:${t.id}`, title: `${t.title}; ${t.columns.length} column(s)` }, t.id))));
    for (const t of graph.types) {
      const keys = graph.columns.filter((c) => c.type === t.id && hit(c.key)).map((c) => c.key);
      if (keys.length > 0) frag.append(h("optgroup", { label: t.id }, ...keys.map((k) => h("option", { value: `column:${k}` }, k))));
    }
    const rest = graph.columns.filter((c) => c.type === null && hit(c.key)).map((c) => c.key);
    if (rest.length > 0) frag.append(h("optgroup", { label: "Other columns" }, ...rest.map((k) => h("option", { value: `column:${k}` }, k))));
    return frag;
  };
  const chooser = (role: "starts" | "goals"): HTMLElement => {
    const select = h("select", { name: role === "starts" ? "Start" : "Goal" }) as HTMLSelectElement;
    select.append(options());
    select.addEventListener("change", () => {
      const ref = refOf(select.value);
      if (ref === null) return;
      pending[role] = Math.max(0, pending[role] - 1);
      if (role === "starts") model.addStart(ref); else model.addGoal(ref);
      rows(true);
      (startRows.querySelector("input.start-value:last-of-type") as HTMLElement | null)?.focus();
    });
    return h("div", { class: "ref-row", data: { role } }, select, h("button", { type: "button", data: { action: "remove" }, name: "Remove", on: { click: () => { pending[role] = Math.max(0, pending[role] - 1); rows(true); } } }, "×"));
  };
  let rowsSig = "";
  function rows(force: boolean): void {
    const sig = JSON.stringify([model.starts.map((x) => [x.type, x.column]), model.goals, needle, pending]);
    if (!force && sig === rowsSig) return;
    rowsSig = sig;
    keepFocus(el, () => {
      clear(startRows); clear(goalRows);
      model.starts.forEach((st, i) => {
        const label = st.column ?? st.type ?? "";
        const value = h("input", {
          type: "text", class: "start-value", name: `Value for start ${label}`, placeholder: "the value the first lookup starts from", value: st.value,
          on: { input: (e) => model.setStartValue(i, (e.target as HTMLInputElement).value) },
        });
        startRows.append(h("div", { class: "ref-row", data: { role: "starts" } }, h("span", { class: "ref-label" }, label), value,
          h("span", { class: "needs-value", hidden: st.value.trim() !== "" }, "needs a value"),
          h("button", { type: "button", data: { action: "remove" }, name: `Remove start ${label}`, on: { click: () => model.removeStart(i) } }, "×")));
      });
      for (let i = 0; i < pending.starts; i++) startRows.append(chooser("starts"));
      for (const g of model.goals) {
        goalRows.append(h("div", { class: "ref-row", data: { role: "goals" } }, h("span", { class: "ref-label" }, nodeLabel(g)),
          h("button", { type: "button", data: { action: "remove" }, name: `Remove goal ${nodeLabel(g)}`, on: { click: () => model.removeGoal(nodeKey(g)) } }, "×")));
      }
      for (let i = 0; i < pending.goals; i++) goalRows.append(chooser("goals"));
    });
  }

  async function ask(): Promise<void> {
    if (!model.startsReady() || model.goals.length === 0) { error = "Add at least one start with a value and at least one goal, then Find paths."; paintPlan(); return; }
    const mine = ++asking;
    let answer: Awaited<ReturnType<ExplorerApi["explorerExplore"]>>;
    try { answer = await api.explorerExplore(caseId, model.exploreReq()); } catch { if (mine === asking) { error = "The server did not answer."; paintPlan(); } return; }
    if (mine !== asking) return;
    if (!("routes" in answer)) { error = answer.refused.join("; "); model.taken.length = 0; paintPlan(); return; }
    error = null;
    const made = model.onFound(answer);
    // a goal reached: the chain is a pick now, and the paths shown are asked for again from the starts
    if (made > 0) void ask();
  }
  const button = (action: string, label: string, onClick: () => void): HTMLElement => h("button", { type: "button", data: { action }, on: { click: onClick } }, label);
  const left = h("section", { class: "setup-form", name: "Set up" },
    h("h2", null, "Set up"),
    h("label", null, "cost ceiling", costSel), h("label", null, "weakest link allowed", gradeSel),
    h("h3", null, "Find a node"), findBox,
    h("h3", null, "Describe your situation"), situation, button("suggest", "Suggest paths", suggest), suggestNote,
    h("h3", null, "Find a path"), search,
    h("h3", null, "starts"), startRows, button("add-start", "+ add start", () => { pending.starts++; rows(true); }),
    h("h3", null, "goals"), goalRows, button("add-goal", "+ add goal", () => { pending.goals++; rows(true); }),
    h("div", { class: "buttons" }, button("find", "Find paths", () => { void ask(); }), button("clear", "Clear", () => { pending = { starts: 0, goals: 0 }; error = null; model.clear(); rows(true); })));

  // ---------- centre: the graph and the paths ----------
  const canvas = makeCanvas(h, s, model);
  const paths = h("section", { class: "paths", name: "Paths found" });
  const drawPaths = (): void => {
    clear(paths);
    paths.append(h("h2", null, "Paths"));
    if (model.taken.length > 0) {
      paths.append(h("p", { class: "chain" }, `Chain so far: ${model.taken.join(" > ")} `, button("untake", "undo last hop", () => { model.untake(); void ask(); })));
    }
    const found = model.found;
    if (found === null) { paths.append(h("p", { class: "muted" }, model.taken.length > 0 ? "Asking for the next hops." : "No paths yet.")); return; }
    if (found.routes.length === 0) paths.append(h("p", { class: "muted" }, found.refused.length > 0 ? found.refused.join("; ") : "No route from the starts reaches a goal."));
    found.routes.forEach((r) => {
      const hops = r.hops.map((x) => x.pivot);
      paths.append(h("div", { class: "route", data: { route: r.id } },
        h("span", { class: "route-hops" }, hops.join(" > ")), " ", h("span", { class: "route-goals muted" }, `to ${r.goals.map((g) => g.replace(/^[a-z]+:/, "")).join(", ")}`), " ",
        r.free ? tag(ui, "done", "free") : tag(ui, "attention", "costly"), " ",
        button("add-route", "Add route", () => model.addRoute(r)), " ",
        button("take-hop", `Take ${hops[0]}`, () => { model.take(hops[0]!); void ask(); }),
        ...hops.map((p) => button("add-waypoint", `+ ${p}`, () => model.addWaypoint(p)))));
    });
  };

  // ---------- right: the selected node ----------
  const nodeBody = h("div", { class: "node-body" });
  const right = h("section", { class: "node-panel", name: "Selected node" }, nodeBody);
  let columnFilter = "";
  const drawNode = (): void => {
    clear(nodeBody);
    const n = model.node;
    if (n === null) { nodeBody.append(h("p", { class: "muted" }, "Click a node in the graph to see it here.")); return; }
    if (n.kind === "type") {
      const t = graph.types.find((x) => x.id === n.type);
      if (t === undefined) { nodeBody.append(h("p", { class: "muted" }, `${n.type} is not in the graph.`)); return; }
      const cols = t.columns.map((k) => graph.columns.find((c) => c.key === k)).filter((c) => c !== undefined);
      const filter = h("input", { type: "text", name: "Filter columns", placeholder: "filter columns", value: columnFilter }) as HTMLInputElement;
      filter.addEventListener("input", () => { columnFilter = filter.value; drawNode(); (right.querySelector("[aria-label='Filter columns']") as HTMLElement | null)?.focus(); });
      nodeBody.append(
        h("h2", null, t.id), " ", h("span", { class: "title" }, t.title),
        h("ul", { class: "tags" }, ...t.tags.map((x) => h("li", { class: "tag" }, x))),
        h("p", { class: "normalise" }, `normalise: ${t.normalise === "" ? "not stated" : t.normalise}`),
        h("p", { class: "stix" }, `STIX: ${t.stix.length === 0 ? "none" : t.stix.join(" / ")}`),
        h("div", { class: "buttons" }, button("type-start", "set type as start", () => model.addStart(n)), button("type-goal", "set type as goal", () => model.addGoal(n))),
        h("h3", null, `Columns that carry it (${cols.length})`), filter,
        h("ul", { class: "carriers" }, ...cols.filter((c) => columnFilter === "" || c!.key.toLowerCase().includes(columnFilter.toLowerCase())).map((c) => h("li", { class: "carrier", data: { column: c!.key } },
          h("span", { class: "carrier-key" }, c!.key), " ", button("column-start", "start", () => model.addStart({ kind: "column", column: c!.key })), " ",
          button("column-goal", "goal", () => model.addGoal({ kind: "column", column: c!.key }))))));
      return;
    }
    const c = graph.columns.find((x) => x.key === n.column);
    if (c === undefined) { nodeBody.append(h("p", { class: "muted" }, `${n.column} is not in the graph.`)); return; }
    nodeBody.append(
      h("h2", null, c.key), h("p", { class: "column-type" }, `type: ${c.type ?? "none"}`), h("p", { class: "meaning" }, c.meaning === "" ? "No meaning is stated." : c.meaning),
      h("h3", null, "Read by"), h("ul", { class: "read-by" }, ...graph.pivots.filter((p) => p.in_columns.includes(c.key)).map((p) => h("li", null, p.id))),
      h("h3", null, "Yielded by"), h("ul", { class: "yielded-by" }, ...graph.pivots.filter((p) => p.out_columns.includes(c.key)).map((p) => h("li", null, p.id))),
      h("div", { class: "buttons" }, button("column-start", "start", () => model.addStart(n)), button("column-goal", "goal", () => model.addGoal(n))));
  };

  // ---------- below: the final plan ----------
  const plan = h("section", { class: "final-plan", name: "Final plan" });
  function paintPlan(): void {
    keepFocus(plan, () => {
      clear(plan);
      const r = model.finalPlan();
      const lines = h("ol", { class: "picks" });
      model.picks.forEach((p, i) => {
        const label = p.pick.goal === null ? `hop ${p.pick.hops[0]}` : `${p.pick.goal.replace(/^[a-z]+:/, "")}: ${p.pick.hops.join(" > ")}`;
        lines.append(h("li", { class: `pick ${p.by}`, data: { pick: String(i), by: p.by } }, p.by === "agent" ? tag(ui, "agent", "agent") : tag(ui, "human", "you"), " ", label, " ",
          h("button", { type: "button", data: { action: "remove-pick" }, name: `Remove ${label}`, on: { click: () => model.removePick(i) } }, "×")));
      });
      for (const p of model.removedAgentPicks()) {
        const label = p.goal === null ? `hop ${p.hops[0]}` : `${p.goal.replace(/^[a-z]+:/, "")}: ${p.hops.join(" > ")}`;
        lines.append(h("li", { class: "pick removed", data: { removed: pickKey(p) } }, tag(ui, "agent", "agent"), " ", h("span", { class: "struck" }, label), " (removed) ",
          button("restore-pick", "restore", () => model.restorePick(p))));
      }
      const locked = model.prefill.opaque.map((o) => h("li", { class: "pick locked", data: { subgoal: o.subgoal } }, tag(ui, "agent", "agent"), ` ${o.title}: ${o.playbook === "" ? "a step the explorer cannot edit" : `playbook ${o.playbook}`} (locked, kept as the agent planned it)`));
      plan.append(h("h2", null, "Final plan"), lines);
      if (locked.length > 0) plan.append(h("ul", { class: "locked" }, ...locked));
      let ready = model.picks.length > 0 && model.startsReady();
      if ("error" in r) {
        plan.append(h("p", { class: "error" }, r.error));
        ready = false;
      } else {
        const p = r.plan;
        plan.append(h("ul", { class: "plan-tree" }, ...treeLines(p).map((l) => h("li", { class: l.includes("⚠ gate") ? "gate" : "" }, l))),
          h("p", { class: "plan-summary" }, summaryLine(p), ` · ${model.needBudget(p)} need a budget`));
        const costly = [...new Set(p.hops.filter((x) => x.cost_class !== "free").map((x) => x.pivot))];
        for (const pivot of costly) {
          const unit = graph.pivots.find((x) => x.id === pivot)?.unit ?? "units";
          plan.append(h("label", { class: "budget-row", data: { pivot } }, `Budget for ${pivot}, in ${unit} `, h("input", {
            type: "text", class: "budget", name: `Budget for ${pivot}`, placeholder: "Budget", value: budgets.get(pivot) ?? "",
            on: { input: (e) => { budgets.set(pivot, (e.target as HTMLInputElement).value); syncButtons(); } },
          })));
        }
      }
      if (model.removedAgentPicks().length > 0) plan.append(h("p", { class: "muted" }, "Removed picks stay struck through until you apply."));
      if (error !== null) plan.append(h("p", { class: "error", role: "alert" }, error));
      const accept = h("button", { type: "button", class: "primary", data: { action: "accept-explorer" }, on: { click: () => { void finish("accept_explorer_plan"); } } }, "Accept edited plan") as HTMLButtonElement;
      const propose = h("button", { type: "button", data: { action: "propose-explorer" }, on: { click: () => { void finish("propose_explorer_plan"); } } }, "Propose only") as HTMLButtonElement;
      const copy = h("button", { type: "button", data: { action: "copy-json" }, on: { click: () => { if ("plan" in r) copyText(planJson(r.plan, VERSION)); } } }, "Copy JSON") as HTMLButtonElement;
      plan.append(h("div", { class: "gate-buttons" }, accept, propose, copy));
      buttons = { accept, propose, ready };
      syncButtons();
    });
  }
  let buttons: { accept: HTMLButtonElement; propose: HTMLButtonElement; ready: boolean } | null = null;
  function syncButtons(): void {
    if (buttons === null) return;
    const r = model.finalPlan();
    const costly = "plan" in r ? [...new Set(r.plan.hops.filter((x) => x.cost_class !== "free").map((x) => x.pivot))] : [];
    const lacking = costly.filter((p) => budgetOf(budgets.get(p) ?? "") === null);
    const stop = opts.stops();
    buttons.propose.disabled = sent || !buttons.ready;
    buttons.accept.disabled = sent || !buttons.ready || lacking.length > 0 || stop !== null;
    buttons.accept.title = !buttons.ready ? "Add a start with a value, a goal and a pick" : lacking.length > 0 ? `${lacking.join(", ")} need${lacking.length === 1 ? "s" : ""} a budget` : stop ?? "Accept this plan, as you edited it, in one step";
    buttons.propose.title = "Write your plan as a proposal; accept it afterwards like any plan";
  }
  function copyText(text: string): void {
    try {
      const r = ui.win.navigator.clipboard?.writeText(text) as Promise<void> | undefined;
      if (r !== undefined && typeof r.catch === "function") r.catch(() => { /* the clipboard refused */ });
    } catch { /* no clipboard here */ }
  }
  async function finish(command: "accept_explorer_plan" | "propose_explorer_plan"): Promise<void> {
    error = null;
    sent = true;
    syncButtons();
    const costly = Object.fromEntries([...budgets].filter(([, v]) => budgetOf(v) !== null).map(([k, v]) => [k, budgetOf(v)!]));
    const args = command === "accept_explorer_plan" ? { edit: model.edit(), budgets: costly, ...opts.seatArgs() } : { edit: model.edit() };
    const done = await ui.send(command, args as Record<string, unknown>, undefined, undefined, (why) => { error = why; });
    sent = false;
    if (done !== null) opts.applied(); else paintPlan();
  }

  const el = h("div", { class: "explorer-panel", name: "Explorer" },
    h("p", { class: "muted" }, "The agent's plan, as starts, goals and routes. Change them, then accept your plan or only propose it. Nothing runs until the plan is accepted."),
    h("div", { class: "explorer-columns" }, left, h("div", { class: "explorer-centre" }, canvas, paths), right), plan);

  const repaint = (): void => {
    if (costSel.value !== model.filters.max_cost) costSel.value = model.filters.max_cost;
    if (gradeSel.value !== model.filters.min_evidence) gradeSel.value = model.filters.min_evidence;
    if (findBox.value !== model.find) findBox.value = model.find;
    rows(false);
    // a value typed in a row changes no row: only whether it still needs one
    model.starts.forEach((st, i) => { const flag = startRows.querySelectorAll(".ref-row[data-role=starts] .needs-value")[i] as HTMLElement | undefined; if (flag !== undefined) flag.hidden = st.value.trim() !== ""; });
    keepFocus(paths, drawPaths);
    keepFocus(right, drawNode);
    paintPlan();
  };
  model.subscribe(repaint);
  repaint();
  return { el, model, update: syncButtons };
}
