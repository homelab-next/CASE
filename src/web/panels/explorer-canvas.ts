// Slice 19: the explorer's graph, drawn as SVG with CASE's own builders. A seeded force layout over the types (so no node moves when the view,
// the filters or the picks change), three views over it (All, Layers out from the starts with a depth control, Path: only what the paths found or
// the plan holds), a click selects a node, and the columns of the selected type appear around it on demand. It draws and selects and nothing else.
import type { ExplorerGraph, NodeRef } from "pivot/plan/explorer-types";
import { layersOf } from "pivot/plan/layers";
import { FORCE, forceLayout, satellites } from "pivot/web/forcelayout";
import type { ForceEdge, ForceNode } from "pivot/web/forcelayout";
import { clear, keepFocus } from "../dom";
import type { H } from "../dom";
import type { S } from "../svg";
import { nodeKey } from "./explorer-state";
import type { ExplorerModel, ViewState } from "./explorer-state";

type Pos = [number, number];
const RADIUS = { type: 18, column: 5 } as const;

/** The positions of every type, from the pivots' edges. */
function layoutOf(g: ExplorerGraph): Record<string, Pos> {
  const nodes: ForceNode[] = g.types.map((t) => ({ key: `type:${t.id}`, kind: "type" }));
  const edges: ForceEdge[] = [];
  for (const p of g.pivots) for (const t of p.reaches) if (t !== p.from) edges.push({ from: `type:${p.from}`, to: `type:${t}` });
  return forceLayout(nodes, edges);
}

export function makeCanvas(h: H, s: S, model: ExplorerModel): HTMLElement {
  const { graph } = model;
  const at = layoutOf(graph);
  const views = h("div", { class: "view-switch", role: "group", name: "Graph view" });
  const depth = h("input", { type: "range", name: "Layer depth", value: "1" }) as HTMLInputElement;
  depth.min = "0";
  depth.addEventListener("input", () => { const n = Number(depth.value); if (Number.isInteger(n)) model.setView({ depth: n }); });
  const depthLabel = h("label", { class: "depth" }, "Layer depth ", depth, h("span", { class: "depth-value" }));
  const columnsBox = h("input", { type: "checkbox", name: "Show columns of the selected type" }) as HTMLInputElement;
  columnsBox.addEventListener("change", () => model.setView({ kinds: { ...model.view.kinds, columns: columnsBox.checked } }));
  const pathShows = h("select", { name: "Path shows" }, h("option", { value: "found" }, "found paths"), h("option", { value: "plan" }, "plan hops")) as HTMLSelectElement;
  pathShows.addEventListener("change", () => { if (pathShows.value === "found" || pathShows.value === "plan") model.setView({ pathShows: pathShows.value }); });
  const pathLabel = h("label", { class: "path-shows" }, "Path shows ", pathShows);
  const note = h("p", { class: "canvas-note muted" });
  const frame = h("div", { class: "canvas-frame" });
  const el = h("section", { class: "canvas", name: "Graph" }, h("div", { class: "canvas-bar" }, views, depthLabel, h("label", null, columnsBox, " columns"), pathLabel), note, frame);

  const viewButton = (v: ViewState["view"], label: string): HTMLElement =>
    h("button", { type: "button", class: "view", data: { view: v }, aria: { pressed: String(model.view.view === v) }, on: { click: () => model.setView({ view: v }) } }, label);

  function draw(): void {
    const v = model.view;
    clear(views);
    views.append(viewButton("all", "All"), viewButton("layers", "Layers"), viewButton("path", "Path"));
    columnsBox.checked = v.kinds.columns;
    pathShows.value = v.pathShows;
    depthLabel.hidden = v.view !== "layers";
    pathLabel.hidden = v.view !== "path";
    const startRefs: NodeRef[] = model.starts.flatMap((x): NodeRef[] => (x.column !== null ? [{ kind: "column", column: x.column }] : x.type !== null ? [{ kind: "type", type: x.type }] : []));
    const layers = layersOf(graph, startRefs, model.filters, model.filters.min_evidence === "weak");
    depth.max = String(layers.max);
    depth.value = String(Math.min(v.depth, layers.max));
    depthLabel.querySelector(".depth-value")!.textContent = ` ${Math.min(v.depth, layers.max)} of ${layers.max}`;

    // what the found routes and the plan's picks pass through
    const foundEdges = new Set<string>(), planEdges = new Set<string>(), foundNodes = new Set<string>(), planNodes = new Set<string>();
    const byPivot = new Map(graph.pivots.map((p) => [p.id, p]));
    const mark = (pivot: string, edges: Set<string>, nodes: Set<string>): void => {
      const p = byPivot.get(pivot);
      if (p === undefined) return;
      nodes.add(`type:${p.from}`);
      for (const t of p.reaches) { nodes.add(`type:${t}`); if (t !== p.from) edges.add(`type:${p.from}>type:${t}`); }
    };
    for (const r of model.found?.routes ?? []) for (const x of r.hops) mark(x.pivot, foundEdges, foundNodes);
    for (const x of model.taken) mark(x, foundEdges, foundNodes);
    for (const p of model.picks) for (const x of p.pick.hops) mark(x, planEdges, planNodes);
    const shown = v.view === "path" ? (v.pathShows === "plan" ? { nodes: planNodes, edges: planEdges } : { nodes: foundNodes, edges: foundEdges }) : null;
    const notes: string[] = [];
    if (shown !== null && shown.nodes.size === 0) notes.push(v.pathShows === "plan" ? "No hop is in the plan yet." : "No paths yet: add starts and goals, then Find paths.");
    if (v.view === "layers" && startRefs.length === 0) notes.push("Layers grow from the starts: add a start.");
    if (model.found !== null && model.stale) notes.push("The paths are stale: Find paths again.");
    note.textContent = notes.join(" ");

    const visible = (key: string): boolean => (v.view === "layers" ? key in layers.layer && layers.layer[key]! <= v.depth : shown === null || shown.nodes.has(key));
    const startKeys = new Set(model.starts.map((x) => (x.column !== null ? `type:${model.typeOfStart(x) ?? ""}` : `type:${x.type ?? ""}`)));
    const goalKeys = new Set(model.goals.map((g) => (g.kind === "type" ? `type:${g.type}` : `type:${graph.columns.find((c) => c.key === g.column)?.type ?? ""}`)));
    const sel = model.node === null ? null : nodeKey(model.node);
    const needle = model.find.trim().toLowerCase();
    const drawn = graph.types.filter((t) => visible(`type:${t.id}`));
    const here = new Set(drawn.map((t) => `type:${t.id}`));

    const edgeEls: SVGElement[] = [];
    const seen = new Set<string>();
    for (const p of graph.pivots) {
      for (const t of p.reaches) {
        const id = `type:${p.from}>type:${t}`;
        if (t === p.from || seen.has(id) || !here.has(`type:${p.from}`) || !here.has(`type:${t}`)) continue;
        if (shown !== null && !shown.edges.has(id)) continue;
        seen.add(id);
        const a = at[`type:${p.from}`]!, b = at[`type:${t}`]!;
        const cls = [foundEdges.has(id) ? "on-path" : "", planEdges.has(id) ? "in-plan" : ""].filter((x) => x !== "").join(" ");
        edgeEls.push(s("path", { class: `edge ${cls}`, points: [a, b] }));
      }
    }
    const nodeEls: SVGElement[] = drawn.map((t) => {
      const key = `type:${t.id}`;
      const cls = ["node", "type", startKeys.has(key) ? "start" : "", goalKeys.has(key) ? "goal" : "", foundNodes.has(key) ? "on-path" : "", planNodes.has(key) ? "in-plan" : "",
        sel === key ? "selected" : "", needle !== "" && [t.id, t.title].some((x) => x.toLowerCase().includes(needle)) ? "found" : ""].filter((x) => x !== "").join(" ");
      const act = (): void => model.select({ kind: "type", type: t.id });
      return s("g", {
        class: cls, data: { key }, translate: at[key]!, tabindex: 0, role: "button", name: `${t.id}: ${t.title}`,
        on: { click: act, keydown: (e) => { const k = (e as KeyboardEvent).key; if (k === "Enter" || k === " ") { e.preventDefault(); act(); } } },
      }, s("circle", { r: RADIUS.type, cx: 0, cy: 0 }), s("text", { class: "label", x: RADIUS.type + 3, y: 4 }, t.id), s("title", null, `${t.id}: ${t.title}`));
    });
    // the columns of the selected type, around it, on demand
    const satEls: SVGElement[] = [];
    if (v.kinds.columns && model.node?.kind === "type" && here.has(`type:${model.node.type}`)) {
      const selType = model.node.type;
      const owner = graph.types.find((t) => t.id === selType);
      const center = at[`type:${selType}`]!;
      for (const sat of satellites(center, owner?.columns ?? [])) {
        const more = sat.key.startsWith("more:");
        const c = more ? undefined : graph.columns.find((x) => x.key === sat.key);
        const label = more ? `+${sat.key.slice(5)} more` : c?.column ?? sat.key;
        satEls.push(s("path", { class: "edge link", points: [center, sat.at] }));
        const colRef: NodeRef | null = more ? null : { kind: "column", column: sat.key };
        const act = (): void => { if (colRef !== null) model.select(colRef); };
        satEls.push(s("g", { class: `node column satellite${sel === (colRef === null ? "" : nodeKey(colRef)) ? " selected" : ""}`, data: { key: more ? sat.key : `column:${sat.key}` }, translate: sat.at, tabindex: 0, role: "button", name: more ? label : sat.key, on: { click: act, keydown: (e) => { if ((e as KeyboardEvent).key === "Enter") act(); } } },
          s("circle", { r: RADIUS.column, cx: 0, cy: 0 }), s("text", { class: "label", x: RADIUS.column + 3, y: 4 }, label), s("title", null, more ? label : sat.key)));
      }
    }
    clear(frame);
    frame.append(s("svg", { class: "canvas-svg", role: "group", name: "Type graph", viewBox: [0, 0, FORCE.width, FORCE.height] }, s("g", { class: "edges" }, ...edgeEls), s("g", { class: "nodes" }, ...nodeEls, ...satEls)));
  }
  model.subscribe(() => { keepFocus(el, draw); });
  draw();
  return el;
}
