// Where each thing of the Orbit view goes: a pure function from the case's reading (orbitmodel.ts) and the view's own state (what is open, pinned, selected)
// to positions. No DOM, no clock, no random draw, no force simulation: the same case lays out the same way every time. A thing's place is fixed by its slot
// (a lane's angle by its index and the lane count, a card's by its order in its lane, an incoming card's by its rank), so opening something moves only what
// belongs to it. Labels are placed last, each in the first free spot around its node, and a label that has none is dropped (its node keeps a tooltip).
import type { NodeKind } from "./explain";
import { SET_WORDS } from "./explain";
import type { CardModel, HypModel, LaneModel, OrbitModel } from "./orbitmodel";
import type { StageMark } from "./derive";
import { plural } from "./words";

export const HUB = { x: 600, y: 540 } as const;
/** Radii of the rings, in the world's units. */
export const RINGS = { stages: 66, lanes: 240, cards: [325, 377] as const, values: 460, incoming: 262, incomingValues: 480, proposals: 150, leftOut: 188 } as const;
/** The caps: more than these is "+N", never a crowd that cannot be read. The lane cap is the nine keys that set a keep target. */
export const CAPS = { incoming: 10, lanes: 9, laneCards: 12, values: 8, proposals: 6, leftOut: 6 } as const;
/** The node radii. */
export const RADII = { hub: 44, lane: 22, newlane: 16, card: 9, incoming: 12, value: 8, prop: 14, more: 14, slot: 13, leftOut: 9 } as const;
/** The view the page opens on: the hub, the lane ring and the incoming arc. */
export const HOME_BOX = { x: 90, y: 120, w: 1020, h: 840 } as const;

const LANE_ARC = 150;          // degrees the lane slots share, centred on the right
const INCOMING_STEP = 15;      // degrees between incoming slots
const rad = (d: number): number => (d * Math.PI) / 180;
const polar = (radius: number, deg: number): { x: number; y: number } => ({ x: HUB.x + radius * Math.cos(rad(deg)), y: HUB.y + radius * Math.sin(rad(deg)) });
const round = (n: number): number => Math.round(n * 100) / 100;

export interface Box { x: number; y: number; w: number; h: number }
const hits = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** What the view has open: view state, kept per user and per case, never in the ledger. */
export interface OrbitView {
  openLanes: ReadonlySet<string>;
  openCards: ReadonlySet<string>;
  selected: string | null;
  /** The incoming cards the arc draws, newest first as the person's sort gives them; when absent, the model's. */
  incoming?: readonly string[];
}

export type Tone = "case" | "open" | "done" | "refuted" | "partial" | "agent" | "plain" | "known" | "new" | "muted";
export interface PlacedLabel { lines: string[]; box: Box; anchor: "start" | "middle" | "end"; mono: boolean }
export interface OrbitNode {
  key: string; kind: NodeKind; x: number; y: number; r: number; angle: number | null; parent: string | null; tone: Tone;
  /** The short text inside the circle. */
  text: string;
  /** The lane the node belongs to (a lane, a card kept in it, a value on that card); null for the rest. */
  lane: string | null; card: string | null;
  /** Drawn dashed: proposed, incoming or new to the case. */
  dashed: boolean; target: boolean;
  /** A lane that came from a lane set and holds no card and no hypothesis yet: drawn small and dimmed until it is opened or a card is kept into it. */
  slot: boolean;
  /** For "more" nodes, how many are left out. */
  more: number;
  label: PlacedLabel | null;
  /** The words of the tooltip's name line, and its state line. */
  name: string; state: string;
}
export interface OrbitEdge { key: string; from: string; to: string; link: boolean; dashed: boolean }
export interface RingArc { id: string; title: string; mark: StageMark; current: boolean; points: [number, number][] }
export interface OrbitLayout { nodes: OrbitNode[]; edges: OrbitEdge[]; arcs: RingArc[]; /** The marking, title and run line under the ring; null when no spot was free. */ hubLabel: PlacedLabel | null; bounds: Box; dropped: string[] }

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// ---------- sizes of text, estimated (the page's fonts are fixed in style.css) ----------
const CHAR = 6.9, SUB = 6.1, MONO = 7.6, LINE = 15, SUB_LINE = 13;
function sized(lines: string[], opts: { mono?: boolean; subFrom?: number } = {}): { w: number; h: number } {
  const sub = opts.subFrom ?? lines.length;
  let w = 0, h = 0;
  lines.forEach((l, i) => { const small = i >= sub; w = Math.max(w, l.length * (small ? SUB : opts.mono && i === 0 ? MONO : CHAR)); h += small ? SUB_LINE : LINE; });
  return { w: Math.ceil(w) + 6, h: h + 2 };
}

type Pos = "above" | "below" | "left" | "right";
interface Want { node: OrbitNode; lines: string[]; mono: boolean; subFrom: number; order: Pos[] }
function candidate(n: OrbitNode, pos: Pos, size: { w: number; h: number }, shift: number): { box: Box; anchor: PlacedLabel["anchor"] } {
  // `shift` slides a label along the side it is on: sideways for above and below, up and down for left and right
  switch (pos) {
    case "above": return { box: { x: n.x - size.w / 2 + shift, y: n.y - n.r - 4 - size.h, w: size.w, h: size.h }, anchor: "middle" };
    case "below": return { box: { x: n.x - size.w / 2 + shift, y: n.y + n.r + 4, w: size.w, h: size.h }, anchor: "middle" };
    case "right": return { box: { x: n.x + n.r + 5, y: n.y - size.h / 2 + shift, w: size.w, h: size.h }, anchor: "start" };
    case "left": return { box: { x: n.x - n.r - 5 - size.w, y: n.y - size.h / 2 + shift, w: size.w, h: size.h }, anchor: "end" };
  }
}

/** The first free spot for each wanted label, in the order given; a label that finds none is dropped. Circles and labels already placed are obstacles. */
function placeLabels(nodes: OrbitNode[], wants: Want[], fixed: Box[]): string[] {
  const placed: Box[] = [...fixed];
  const circle = (n: OrbitNode): Box => ({ x: n.x - n.r - 2, y: n.y - n.r - 2, w: 2 * n.r + 4, h: 2 * n.r + 4 });
  const dropped: string[] = [];
  for (const w of wants) {
    const size = sized(w.lines, { mono: w.mono, subFrom: w.subFrom });
    // a node's own circle is no obstacle to its own label; every candidate clears it by construction
    const free = (b: Box): boolean => !placed.some((t) => hits(b, t)) && !nodes.some((n) => n !== w.node && hits(b, circle(n)));
    let found: { box: Box; anchor: PlacedLabel["anchor"] } | null = null;
    search: for (const step of [0, 1, -1, 2, -2]) {
      for (const pos of w.order) {
        const vertical = pos === "left" || pos === "right";
        const c = candidate(w.node, pos, size, step * (vertical ? size.h : size.w / 2));
        if (free(c.box)) { found = c; break search; }
      }
    }
    if (found === null) { dropped.push(w.node.key); continue; }
    w.node.label = { lines: w.lines, box: found.box, anchor: found.anchor, mono: w.mono };
    placed.push(found.box);
  }
  return dropped;
}

function laneName(l: LaneModel): { name: string; tag: string } {
  if (l.hyps.length === 0) return { name: clip(l.title, 22), tag: clip(l.title, 3) };
  const ids = l.hyps.map((h) => h.id);
  return { name: `${ids.join("+")} · ${clip(l.hyps[0]!.statement, 20)}`, tag: ids.length > 1 ? `${ids[0]}+` : ids[0]! };
}
export const resultOf = (hyps: readonly HypModel[]): "supported" | "refuted" | "open" => hyps[0]?.result ?? "open";
/** The tone of a lane's node: its hypothesis's result when it has one. */
export const laneTone = (l: LaneModel): Tone => (l.hyps.length === 0 ? "open" : resultOf(l.hyps) === "supported" ? "done" : resultOf(l.hyps) === "refuted" ? "refuted" : "open");
/** What a lane's hypothesis result is called, as the person reads it. */
export const RESULT_WORDS = { supported: "supported", refuted: "refuted", open: "open" } as const;

/** The tone of a card's node, and of its row in the list. */
export function cardTone(c: CardModel, incoming: boolean): Tone {
  if (c.status === "proven negative") return "done";
  if (c.status === "partial") return "partial";
  if (c.madeBy === "agent" && incoming) return "agent";
  return "plain";
}

export function layoutOrbit(model: OrbitModel, view: OrbitView): OrbitLayout {
  const nodes: OrbitNode[] = [];
  const edges: OrbitEdge[] = [];
  const byKey = new Map<string, OrbitNode>();
  const add = (n: Omit<OrbitNode, "label" | "slot" | "more" | "target" | "dashed" | "lane" | "card" | "angle" | "parent"> & Partial<Pick<OrbitNode, "slot" | "more" | "target" | "dashed" | "lane" | "card" | "angle" | "parent">>): OrbitNode => {
    const node: OrbitNode = { slot: false, more: 0, target: false, dashed: false, lane: null, card: null, angle: null, parent: null, label: null, ...n, x: round(n.x), y: round(n.y) };
    nodes.push(node); byKey.set(node.key, node);
    return node;
  };
  const wants: Want[] = [];
  const side = (n: OrbitNode): Pos => (n.x >= HUB.x ? "right" : "left");
  const want = (node: OrbitNode, lines: string[], order: Pos[], opts: { mono?: boolean; subFrom?: number } = {}): void => { wants.push({ node, lines, mono: opts.mono === true, subFrom: opts.subFrom ?? lines.length, order }); };

  // ---------- the hub and the run's ring ----------
  add({ key: "hub", kind: "hub", x: HUB.x, y: HUB.y, r: RADII.hub, tone: "case", text: model.id, name: `${model.id} · ${clip(model.title, 40)}`, state: model.runStatus });
  const n = model.stages.length;
  const arcs: RingArc[] = model.stages.map((s, i) => {
    const gap = Math.min(3, 180 / Math.max(n, 1));
    const a0 = -90 + (i * 360) / n + gap, a1 = -90 + ((i + 1) * 360) / n - gap;
    const steps = Math.max(2, Math.ceil((a1 - a0) / 8));
    const points: [number, number][] = [];
    for (let k = 0; k <= steps; k++) { const p = polar(RINGS.stages, a0 + ((a1 - a0) * k) / steps); points.push([round(p.x), round(p.y)]); }
    return { id: s.id, title: s.title, mark: s.mark, current: s.id === model.current, points };
  });
  const stage = model.stages.find((s) => s.id === model.current) ?? null;
  const hubLines = [model.marking, clip(model.title, 34), stage === null ? "no run yet" : `Run: ${stage.title} · ${stage.mark}`];
  // the hub's own label is placed with the rest, last, around the ring of stages (a frame that is no obstacle itself)
  const frame: OrbitNode = { key: "hub-label", kind: "hub", x: HUB.x, y: HUB.y, r: RINGS.stages + 6, angle: null, parent: null, tone: "case", text: "", lane: null, card: null, dashed: false, target: false, slot: false, more: 0, label: null, name: "", state: "" };

  // ---------- the lanes on the ring ----------
  const ringLanes = model.lanes.slice(0, CAPS.lanes);
  const hiddenLanes = model.lanes.length - ringLanes.length;
  const slots = ringLanes.length + (hiddenLanes > 0 ? 1 : 0) + 1;      // the "More lanes" and "New lane" slots follow the lanes
  const laneAngle = (i: number): number => (slots === 1 ? 0 : -LANE_ARC / 2 + (i * LANE_ARC) / (slots - 1));
  const sector = slots === 1 ? LANE_ARC : LANE_ARC / (slots - 1);
  ringLanes.forEach((l, i) => {
    const a = laneAngle(i);
    const p = polar(RINGS.lanes, a);
    const { name, tag } = laneName(l);
    const result = resultOf(l.hyps);
    const tone = laneTone(l);
    const state = `${plural(l.cards.length, "kept card", "kept cards")}${l.hyps.length === 0 ? "" : ` · ${RESULT_WORDS[result]}`}${l.target ? " · keep target" : ""}`;
    // a set lane with no card and no hypothesis is a small dimmed slot; open it, or keep a card into it, and it is drawn in full
    const slot = l.set !== null && l.cards.length === 0 && l.hyps.length === 0 && !view.openLanes.has(l.id);
    if (slot) {
      const small = add({ key: l.id, kind: "lane", x: p.x, y: p.y, r: RADII.slot, angle: a, parent: "hub", tone: "muted", dashed: true, slot: true, text: tag, lane: l.id, target: l.target, name: `${name} · ${SET_WORDS.mark(l.set!)}`, state: `empty${l.target ? " · keep target" : ""}` });
      edges.push({ key: `hub>${l.id}`, from: "hub", to: l.id, link: false, dashed: true });
      want(small, [name], ["above", "below", side(small), side(small) === "right" ? "left" : "right"]);
      return;
    }
    const lane = add({ key: l.id, kind: "lane", x: p.x, y: p.y, r: RADII.lane, angle: a, parent: "hub", tone, text: tag, lane: l.id, target: l.target, name: l.set === null ? name : `${name} · ${SET_WORDS.mark(l.set)}`, state });
    edges.push({ key: `hub>${l.id}`, from: "hub", to: l.id, link: false, dashed: false });
    want(lane, [name, `${l.cards.length} kept${l.hyps.length === 0 ? "" : ` · ${RESULT_WORDS[result]}`}${l.target ? " · target" : ""}`], ["above", "below", side(lane), side(lane) === "right" ? "left" : "right"], { subFrom: 1 });
    if (!view.openLanes.has(l.id)) return;
    // ---------- an open lane's kept cards, in two staggered rings, in the lane's own sector ----------
    const shown = l.cards.slice(0, CAPS.laneCards);
    const left = l.cards.length - shown.length;
    const slotsHere = shown.length + (left > 0 ? 1 : 0);
    const sp = Math.min(13, (sector * 0.92) / Math.max(1, slotsHere));
    const at = (j: number): number => a + (j - (slotsHere - 1) / 2) * sp;
    shown.forEach((id, j) => {
      const c = model.cards.get(id);
      if (c === undefined) return;
      const ca = at(j);
      const cp = polar(RINGS.cards[j % 2]!, ca);
      const open = view.openCards.has(id);
      const card = add({ key: id, kind: "card", x: cp.x, y: cp.y, r: RADII.card, angle: ca, parent: l.id, tone: cardTone(c, false), text: "", lane: l.id, card: id, name: `${id} · ${clip(c.title, 40)}`, state: `kept in ${l.title}` });
      edges.push({ key: `${l.id}>${id}`, from: l.id, to: id, link: false, dashed: false });
      if (open || view.selected === id) wants.push({ node: card, lines: [clip(c.title, 28)], mono: false, subFrom: 1, order: [side(card), "above", "below", side(card) === "right" ? "left" : "right"] });
      if (open) fanValues(c, card, ca, RINGS.values, 5);
    });
    if (left > 0) {
      const mp = polar(RINGS.cards[1]! + 56, at(slotsHere - 1));
      add({ key: `more:lane:${l.id}`, kind: "morecards", x: mp.x, y: mp.y, r: RADII.more, parent: l.id, tone: "muted", text: `+${left}`, lane: l.id, more: left, name: `${left} more in ${l.title}`, state: "open the lane as a list" });
      edges.push({ key: `${l.id}>more:lane:${l.id}`, from: l.id, to: `more:lane:${l.id}`, link: false, dashed: true });
    }
  });
  if (hiddenLanes > 0) {
    const p = polar(RINGS.lanes, laneAngle(ringLanes.length));
    const m = add({ key: "more:lanes", kind: "morelanes", x: p.x, y: p.y, r: RADII.more, angle: laneAngle(ringLanes.length), parent: "hub", tone: "muted", text: `+${hiddenLanes}`, more: hiddenLanes, name: `${hiddenLanes} more lanes`, state: "listed on the left" });
    want(m, [`${hiddenLanes} more lanes`], [side(m), "above"]);
  }
  {
    const a = laneAngle(slots - 1);
    const p = polar(RINGS.lanes, a);
    const nl = add({ key: "newlane", kind: "newlane", x: p.x, y: p.y, r: RADII.newlane, angle: a, parent: "hub", tone: "muted", dashed: true, text: "+", name: "New lane", state: "name it in the panel" });
    want(nl, ["New lane"], [side(nl), "below", "above"]);
  }

  // ---------- the set lanes the plan left out: dimmed slots on an inner arc, for the life of the case ----------
  const out = model.leftOut.slice(0, CAPS.leftOut);
  out.forEach((x, i) => {
    const a = (i - (out.length - 1) / 2) * 16;
    const p = polar(RINGS.leftOut, a);
    const node = add({ key: x.key, kind: "leftout", x: p.x, y: p.y, r: RADII.leftOut, angle: a, parent: "hub", tone: "muted", dashed: true, slot: true, text: clip(x.title, 2), name: `${clip(x.title, 22)} · left out of the ${x.set} set`, state: clip(x.why, 90) });
    edges.push({ key: `hub>${x.key}`, from: "hub", to: x.key, link: false, dashed: true });
    want(node, [clip(x.title, 18)], [side(node), "above", "below"]);
  });

  // ---------- values of an open card: on a ring beyond, in the card's own direction ----------
  function fanValues(c: CardModel, card: OrbitNode, angle: number, radius: number, step: number): void {
    const vs = c.values.slice(0, CAPS.values);
    vs.forEach((v, k) => {
      const va = angle + (k - (vs.length - 1) / 2) * step;
      const p = polar(radius, va);
      const key = `${c.id}:${k}`;
      const node = add({ key, kind: "value", x: p.x, y: p.y, r: RADII.value, angle: va, parent: card.key, tone: v.known ? "known" : "new", dashed: !v.known, text: "", lane: card.lane, card: c.id, name: `${v.type} ${clip(v.value, 40)}`, state: v.known ? "known to the case" : "new to the case" });
      edges.push({ key: `${card.key}>${key}`, from: card.key, to: key, link: false, dashed: !v.known });
      wants.push({ node, lines: [clip(v.value, 24), v.type], mono: true, subFrom: 1, order: [side(node), "above", "below", side(node) === "right" ? "left" : "right"] });
    });
  }

  // ---------- agent proposals, inside the lane ring, upper left ----------
  model.proposals.slice(0, CAPS.proposals).forEach((p, i) => {
    const a = -100 - i * 22;
    const pp = polar(RINGS.proposals, a);
    const node = add({ key: p.id, kind: "prop", x: pp.x, y: pp.y, r: RADII.prop, angle: a, parent: "hub", tone: "agent", dashed: true, text: "?", name: clip(p.title, 48), state: "proposed by an agent; nothing is written until you accept" });
    edges.push({ key: `hub>${p.id}`, from: "hub", to: p.id, link: false, dashed: true });
    want(node, ["agent proposes", clip(p.title, 26)], ["above", "left", "below"], { subFrom: 1 });
  });

  // ---------- Incoming: an arc on the left, newest at the top, in fixed slots ----------
  const inc = view.incoming ?? model.incoming;
  inc.slice(0, CAPS.incoming).forEach((id, j) => {
    const c = model.cards.get(id);
    if (c === undefined) return;
    const a = 180 + ((CAPS.incoming - 1) / 2 - j) * INCOMING_STEP;
    const p = polar(RINGS.incoming, a);
    const card = add({ key: id, kind: "incoming", x: p.x, y: p.y, r: RADII.incoming, angle: a, parent: null, tone: cardTone(c, true), dashed: true, text: "", card: id, name: `${id} · ${clip(c.title, 40)}`, state: "incoming, not kept yet" });
    want(card, [clip(c.title, 26)], ["left", "above", "below"]);
    if (view.openCards.has(id)) fanValues(c, card, a, RINGS.incomingValues, 5);
  });
  if (inc.length > CAPS.incoming) {
    const left = inc.length - CAPS.incoming;
    const p = polar(RINGS.incoming, 180 - ((CAPS.incoming - 1) / 2 + 1) * INCOMING_STEP);
    const m = add({ key: "more:incoming", kind: "more", x: p.x, y: p.y, r: RADII.more, angle: null, tone: "muted", dashed: true, text: `+${left}`, more: left, name: `${left} more incoming`, state: "all of them are in the list" });
    want(m, [`${left} more in the list`], ["left", "below"]);
  }

  // ---------- the links: a card made by a pivot keeps a line to what it grew out of ----------
  const drawnValue = new Map<string, string>();      // a value's key → the value node that shows it
  for (const nd of nodes) if (nd.kind === "value") { const c = model.cards.get(nd.card!); const v = c?.values[Number(nd.key.slice(nd.key.lastIndexOf(":") + 1))]; if (v !== undefined && !drawnValue.has(v.key)) drawnValue.set(v.key, nd.key); }
  const seenEdge = new Set<string>();
  for (const l of model.links) {
    const from = byKey.get(l.card);
    if (from === undefined) continue;
    const target = drawnValue.get(l.from) ?? (model.holders.get(l.from) ?? []).find((h) => h !== l.card && byKey.has(h)) ?? null;
    if (target === null || seenEdge.has(`${l.card}>${target}`)) continue;
    seenEdge.add(`${l.card}>${target}`);
    edges.push({ key: `link:${l.card}>${target}`, from: l.card, to: target, link: true, dashed: from.kind === "incoming" });
  }

  // ---------- labels last, in this order ----------
  wants.push({ node: frame, lines: hubLines, mono: false, subFrom: 1, order: ["below", "above"] });
  const rank = (w: Want): number => ({ lane: 0, newlane: 1, morelanes: 1, prop: 2, incoming: 3, more: 3, card: 4, value: 5, hub: 7, morecards: 6, leftout: 2 } as Record<NodeKind, number>)[w.node.kind];
  wants.sort((a, b) => rank(a) - rank(b));
  const dropped = placeLabels(nodes, wants, []).filter((k) => k !== "hub-label");
  const hubLabel = frame.label;

  // ---------- the box the whole case needs ----------
  let x0: number = HOME_BOX.x, y0: number = HOME_BOX.y, x1: number = HOME_BOX.x + HOME_BOX.w, y1: number = HOME_BOX.y + HOME_BOX.h;
  const grow = (b: Box): void => { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); };
  if (hubLabel !== null) grow(hubLabel.box);
  for (const nd of nodes) { grow({ x: nd.x - nd.r, y: nd.y - nd.r, w: 2 * nd.r, h: 2 * nd.r }); if (nd.label !== null) grow(nd.label.box); }
  return { nodes, edges, arcs, hubLabel, bounds: { x: Math.floor(x0 - 20), y: Math.floor(y0 - 20), w: Math.ceil(x1 - x0 + 40), h: Math.ceil(y1 - y0 + 40) }, dropped };
}

// ---------- the camera: zoom and pan, in the page's own frame (HOME_BOX is what the svg's viewBox shows) ----------
/** A point `p` of the world is shown at `k * p + (tx, ty)` in the frame. */
export interface Cam { k: number; tx: number; ty: number }
export const WHOLE: Cam = { k: 1, tx: 0, ty: 0 };
export const ZOOM = { min: 0.4, max: 4 } as const;
const frameCentre = { x: HOME_BOX.x + HOME_BOX.w / 2, y: HOME_BOX.y + HOME_BOX.h / 2 };
/** The camera that centres the world point (x, y) at zoom `k`. */
export const camCentre = (x: number, y: number, k: number): Cam => { const z = Math.max(ZOOM.min, Math.min(ZOOM.max, k)); return { k: z, tx: round(frameCentre.x - z * x), ty: round(frameCentre.y - z * y) }; };
/** The camera that shows all of `box`, centred, as large as it goes. */
export const camFit = (box: Box): Cam => camCentre(box.x + box.w / 2, box.y + box.h / 2, Math.min(HOME_BOX.w / box.w, HOME_BOX.h / box.h));
/** Zoom by `factor` about the frame point `at`, keeping the world point under it still. */
export function camZoom(cam: Cam, at: { x: number; y: number }, factor: number): Cam {
  const k = Math.max(ZOOM.min, Math.min(ZOOM.max, cam.k * factor));
  const wx = (at.x - cam.tx) / cam.k, wy = (at.y - cam.ty) / cam.k;
  return { k, tx: round(at.x - k * wx), ty: round(at.y - k * wy) };
}
export const camPan = (cam: Cam, dx: number, dy: number): Cam => ({ ...cam, tx: round(cam.tx + dx), ty: round(cam.ty + dy) });
