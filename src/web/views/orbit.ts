import type { CaseState } from "../../core/state";
import type { Observable } from "../../core/types";
import type { Open } from "../app";
import { briefButtons, runButton } from "../derive";
import { clear } from "../dom";
import { EXPLAIN, LEGEND, SET_WORDS } from "../explain";
import { FLIP_MS } from "../motion";
import { CAPS, HOME_BOX, RINGS, WHOLE, camCentre, camFit, camPan, camZoom, layoutOrbit } from "../orbitlayout";
import type { Cam, OrbitLayout, OrbitNode } from "../orbitlayout";
import { kindOf, modelOf, observables, valueOf } from "../orbitmodel";
import type { OrbitModel } from "../orbitmodel";
import { makeS } from "../svg";
import type { Ui, View } from "../ui";
import { AT_GATE } from "../ui";
import { makeCardPool } from "./card";
import type { CardEnv } from "./card";
import { makeCardCommands } from "./cardcommands";
import { readIncomingView } from "./incoming";
import { makeOrbitDetail } from "./orbitdetail";
import { makeOrbitList } from "./orbitlist";
import type { Section } from "./orbitlist";

export interface Orbit extends View {
  /** Selects a card (or any key of the orbit) as a click on it would, opening what it sits in. A card that is not on the board (discarded) does nothing. */
  select(key: string): void;
  selected(): string | null;
  /** Opens the card's Pivot panel in the detail panel, starting from `values`. */
  pivot(card: string, values: Observable[]): void;
  /** The key actions of the Orbit area, by the names keys.ts gives them. */
  actions(): Record<string, () => void>;
  /** The Escape of the view: the legend closes, else everything not pinned closes and the case is selected. True when it did something. */
  escape(): boolean;
  toggleLegend(): void;
  legendOpen(): boolean;
  explainOn(): boolean;
  focus(): void;
}

/** What is kept for one case and one person, in prefs and never in the ledger: what is open, and what is pinned open. */
interface Saved { lanes: string[]; cards: string[]; pinned: string[] }
const isSaved = (v: unknown): v is Saved => typeof v === "object" && v !== null && ["lanes", "cards", "pinned"].every((k) => Array.isArray((v as Record<string, unknown>)[k]) && ((v as Record<string, unknown>)[k] as unknown[]).every((x) => typeof x === "string"));
const savedKey = (id: string): string => `orbit:${id}`;
const asSet = (v: string[], cap = 200): Set<string> => new Set(v.slice(0, cap));

const PAN_PX = 4;

/**
 * The Orbit view (src/web/views/orbit.ts): the case as a hub with its lanes in orbit, a list on the left, the selected node in full on the right. It reads the
 * case through orbitmodel.ts (the lanes view's own derived state) and is laid out by orbitlayout.ts; every action it takes is a command the lanes view already sends.
 * What is open, pinned, selected, zoomed and hidden is view state. Nothing is polled: it is repainted when the case store says an entry arrived.
 */
export function makeOrbit(ui: Ui, open: Open, viewToggle: () => HTMLElement): Orbit {
  const { h, doc } = ui;
  const s = makeS(doc);
  const { store, nav } = open;

  // ---------- view state ----------
  const saved = ui.prefs.get<Saved>(savedKey(store.id), { lanes: [], cards: [], pinned: [] }, isSaved);
  const openLanes = asSet(saved.lanes);
  const openCards = asSet(saved.cards);
  const pinned = asSet(saved.pinned);
  const persist = (): void => { ui.prefs.set(savedKey(store.id), { lanes: [...openLanes], cards: [...openCards], pinned: [...pinned] } satisfies Saved); };
  const panels = ui.prefs.get<{ list: boolean; detail: boolean }>("orbit:panels", { list: true, detail: true }, (v): v is { list: boolean; detail: boolean } => typeof v === "object" && v !== null && typeof (v as Record<string, unknown>).list === "boolean" && typeof (v as Record<string, unknown>).detail === "boolean");
  const folded = ui.prefs.get<Record<Section, boolean>>("orbit:folded", { needs: false, incoming: false, hyps: false }, (v): v is Record<Section, boolean> => typeof v === "object" && v !== null);
  let explain = ui.prefs.get<boolean>("explain", true, (v): v is boolean => typeof v === "boolean");
  let sel = "hub";
  let cursor: string | null = null;
  let hover: string | null = null;
  let legend = false;
  let cam: Cam = WHOLE;
  /** After a keep or discard, the card that takes the selection once the entry has arrived. */
  let after: { from: string; to: string | null } | null = null;
  const seen = new Set<string>();
  /** The incoming cards the arc was drawing when the pointer came onto it, while it stays there; arrivals wait in the "N new" chip. */
  let held: string[] | null = null;

  let model: OrbitModel = modelOf(store.shown, readIncomingView(ui));
  let layout: OrbitLayout = layoutOrbit(model, { openLanes, openCards, selected: sel });
  let shownIncoming: string[] = model.incoming;
  let before = new Map<string, { x: number; y: number }>();

  const ro = (): boolean => store.at !== null;
  const canAct = (): boolean => ui.me.role === "analyst" && !ro();

  // ---------- the card view for the panel: the same one the lanes use ----------
  const commands = makeCardCommands(ui, store);
  const cardNav = { ...nav, pivot: (card: string, values: Observable[]) => api.pivot(card, values), focusCard: (card: string) => api.select(card) };
  const env: CardEnv = {
    ui, store, nav: cardNav,
    isOpen: () => true,
    isNew: (id) => !seen.has(id),
    toggle: () => {},
    known: commands.known, readonly: () => ro() || !canAct(), canChange: canAct,
    keep: (card) => keepCard(card), move: commands.move, discard: (card) => discardCard(card), sendBack: commands.sendBack, pin: commands.pin,
  };
  const pool = makeCardPool(env);

  // ---------- the parts ----------
  const detail = makeOrbitDetail(ui, open, {
    explain: () => explain, canAct,
    isOpen: (k) => openLanes.has(k) || openCards.has(k), isPinned: (k) => pinned.has(k),
    select: (k) => choose(k), toggleOpen: (k) => toggleOpen(k), togglePin: (k) => togglePin(k),
    cardEl: (id, state) => pool.el(id, state),
    setTarget: (lane) => { if (lane !== store.live.target) void ui.act("set_target", { lane }); },
    pivot: (card, values) => api.pivot(card, values),
    belongs: (card, value) => belongs(card, value), hunt: () => hunt(),
    accept: (id) => accept(id), reject: (id) => reject(id),
    hiddenLanes: () => model.lanes.slice(CAPS.lanes),
  });
  const list = makeOrbitList(ui, {
    selected: () => sel, cursor: () => cursor, hovered: () => hover,
    isOpen: (k) => openLanes.has(k) || openCards.has(k), isPinned: (k) => pinned.has(k),
    select: (k) => { choose(k, true); el.focus(); }, hover: (k) => setHover(k), openDiscarded: () => nav.openLens("discarded"),
    collapsed: (sec) => folded[sec], toggle: (sec) => { folded[sec] = !folded[sec]; ui.prefs.set("orbit:folded", folded); paint(); },
  });

  const trailBox = h("nav", { class: "orbit-trail", name: "Where you are" });
  const runBtn = h("button", { type: "button", class: "orbit-run", data: { "orbit-action": "run" }, on: { click: () => runToggle() } });
  const addBtn = h("button", { type: "button", class: "orbit-addbtn", data: { "orbit-action": "add" }, title: "Add what you know (+)", on: { click: () => api.actions().orbit_add!() } }, "+ Add what you know");
  const explainBtn = h("button", { type: "button", class: "orbit-explain", data: { "orbit-action": "explain" }, title: "Explain what things are", on: { click: () => setExplain(!explain) } });
  const keysBtn = h("button", { type: "button", class: "orbit-keysbtn", title: "Keys (?)", on: { click: () => { doc.dispatchEvent(new (ui.win as unknown as { KeyboardEvent: typeof KeyboardEvent }).KeyboardEvent("keydown", { key: "?", bubbles: true })); } } }, "Keys ?");
  const replayBox = h("span", { class: "orbit-replay", hidden: true });
  const top = h("div", { class: "orbit-top" }, trailBox, replayBox, runBtn, addBtn, explainBtn, keysBtn, viewToggle());

  const svgHost = h("div", { class: "orbit-canvas" });
  const fresh = h("button", { type: "button", class: "orbit-fresh", hidden: true, data: { "orbit-action": "fresh" }, on: { click: () => release() } });
  const tip = h("div", { class: "orbit-tip", role: "tooltip", hidden: true });
  const legendBox = h("div", { class: "orbit-legend", role: "dialog", name: "Legend", hidden: true });
  const status = h("div", { class: "orbit-status", role: "status" });
  const stageBox = h("div", { class: "orbit-stage" }, svgHost, fresh, tip, legendBox, status);
  const detailPane = h("div", { class: "orbit-detail-pane" }, detail.el);
  const el = h("div", { class: "orbit", data: { area: "orbit", screen: "orbit" }, tabindex: 0, name: "Orbit" }, top, list.el, stageBox, detailPane);

  // ---------- open, close, pin ----------
  const groupOf = (card: string): string => model.cards.get(card)?.lane ?? "incoming";
  const closeCardsIn = (group: string, except: string): void => { for (const c of [...openCards]) if (c !== except && !pinned.has(c) && groupOf(c) === group) openCards.delete(c); };
  const openLane = (id: string): void => {
    for (const l of [...openLanes]) if (l !== id && !pinned.has(l)) { openLanes.delete(l); closeCardsIn(l, ""); }
    openLanes.add(id);
  };
  const closeLane = (id: string): void => { openLanes.delete(id); pinned.delete(id); closeCardsIn(id, ""); for (const c of [...pinned]) if (groupOf(c) === id) pinned.delete(c); };
  const openCard = (id: string): void => { const lane = model.cards.get(id)?.lane ?? null; if (lane !== null && !openLanes.has(lane)) openLane(lane); closeCardsIn(groupOf(id), id); openCards.add(id); };
  const toggleOpen = (key: string): void => {
    const kind = kindOf(model, key);
    if (kind === "lane") { if (openLanes.has(key)) closeLane(key); else openLane(key); }
    else if (kind === "card" || kind === "incoming") { if (openCards.has(key)) { openCards.delete(key); pinned.delete(key); } else openCard(key); }
    else return;
    persist(); paint();
  };
  const togglePin = (key: string): void => {
    const kind = kindOf(model, key);
    const target = kind === "value" ? valueOf(model, key)?.card.id ?? key : key;
    const tk = kindOf(model, target);
    if (tk !== "lane" && tk !== "card" && tk !== "incoming") return;
    if (pinned.has(target)) pinned.delete(target);
    else {
      pinned.add(target);
      if (tk === "lane") openLanes.add(target); else { const lane = model.cards.get(target)?.lane ?? null; if (lane !== null) openLanes.add(lane); openCards.add(target); }
    }
    persist(); paint();
  };
  /** Selects `key`; a lane or a card opens, and a second choice of the same one (by a click) closes it again. */
  const choose = (key: string, toggle = false): void => {
    const kind = kindOf(model, key);
    if (kind === null) return;
    detail.closeAdd();
    const was = sel === key;
    sel = key; seen.add(key); after = null;
    if (kind === "lane") { if (was && toggle) { if (openLanes.has(key)) closeLane(key); else openLane(key); } else if (!openLanes.has(key)) openLane(key); }
    else if (kind === "card") { const lane = model.cards.get(key)!.lane!; if (!openLanes.has(lane)) openLane(lane); if (was && toggle) { if (openCards.has(key)) openCards.delete(key); else openCard(key); } }
    else if (kind === "incoming") { cursor = key; if (was && toggle) { if (openCards.has(key)) openCards.delete(key); else openCard(key); } }
    else if (kind === "value") { const v = valueOf(model, key)!; if (!openCards.has(v.card.id)) openCard(v.card.id); }
    else if (kind === "more") { folded.incoming = false; ui.prefs.set("orbit:folded", folded); }
    persist(); paint();
  };
  const collapse = (): boolean => {
    const changed = sel !== "hub" || [...openLanes].some((l) => !pinned.has(l)) || [...openCards].some((c) => !pinned.has(c));
    for (const l of [...openLanes]) if (!pinned.has(l)) openLanes.delete(l);
    for (const c of [...openCards]) if (!pinned.has(c)) openCards.delete(c);
    sel = "hub"; after = null;
    persist(); paint();
    return changed;
  };

  // ---------- what the person can do: each is a command the lanes view sends ----------
  const incomingAround = (card: string): string | null => { const ids = model.incoming; const at = ids.indexOf(card); return at < 0 ? null : (ids[at + 1] ?? ids[at - 1] ?? null); };
  const keepCard = (card: string): void => {
    if (!canAct() || model.cards.get(card)?.place !== "incoming") return;
    if (sel === card) after = { from: card, to: incomingAround(card) };
    commands.keep(card);
  };
  const discardCard = (card: string): void => {
    if (!canAct() || !model.cards.has(card)) return;
    if (sel === card) after = { from: card, to: model.cards.get(card)!.place === "incoming" ? incomingAround(card) : model.cards.get(card)!.lane };
    commands.discard(card);
  };
  const belongs = (card: string, value: Observable): void => {
    if (!canAct()) return;
    const window = store.live.meta?.window ?? { from: null, to: null };
    void ui.send("check_belongs", { type: value.type, value: value.value, window, why: `Does ${value.value} belong? Asked from card ${card}` }).then((r) => { if (r !== null) ui.toast(`Asked whether ${value.value} belongs; the answer arrives in Incoming`); });
  };
  const hunt = (): void => { nav.go({ screen: "family", module: "hunt" }); };
  const accept = (id: string): void => {
    const p = model.proposals.find((x) => x.id === id);
    if (p === undefined || !canAct()) return;
    // a lookup that costs something is accepted where its price is shown and its budget set: the Steps lens
    if (p.kind === "costly_query") { nav.openLens("steps"); return; }
    void ui.act("accept_proposal", { proposal: id });
  };
  const reject = (id: string): void => { if (canAct()) void ui.act("reject_proposal", { proposal: id, reason: "rejected" }); };
  const runToggle = (): void => {
    if (!canAct()) return;
    const st = store.live;
    if (st.run.status === "running") { void ui.act("pause"); return; }
    const rb = runButton(st);
    if (rb.command !== null) void ui.act(rb.command);
    else if (rb.lens !== null) nav.openLens(rb.lens, AT_GATE);
  };
  const setExplain = (on: boolean): void => { explain = on; ui.prefs.set("explain", on); hideTip(); paint(); };

  // ---------- hover, tooltips, hold ----------
  const nodeEls = new Map<string, Element>();
  function setHover(key: string | null): void {
    hover = key;
    for (const [k, n] of nodeEls) n.classList.toggle("hov", key === k);
    list.hover(key);
  }
  const hideTip = (): void => { tip.hidden = true; };
  const showTip = (n: OrbitNode, e: PointerEvent): void => {
    if (!explain) { hideTip(); return; }
    const w = EXPLAIN[n.kind];
    clear(tip);
    tip.append(h("span", { class: "strong" }, n.name), h("div", null, n.state));
    if (n.kind === "lane" && n.slot) tip.append(h("div", { class: "muted" }, SET_WORDS.slotSays));
    if (w.key !== null) tip.append(h("div", { class: "muted" }, "Key: ", h("kbd", null, w.key)));
    const r = stageBox.getBoundingClientRect();
    tip.style.setProperty("left", `${Math.max(0, Math.min(r.width - 250, e.clientX - r.left + 14))}px`);
    tip.style.setProperty("top", `${Math.max(0, e.clientY - r.top + 14)}px`);
    tip.hidden = false;
  };
  const release = (): void => { held = null; paint(); };

  // ---------- the canvas ----------
  let svgEl: SVGElement | null = null;
  let world: SVGElement | null = null;
  const applyCam = (animate: boolean): void => {
    if (world === null) return;
    const next = `translate(${cam.tx}px, ${cam.ty}px) scale(${cam.k})`;
    const from = world.style.getPropertyValue("transform");
    world.style.setProperty("transform", next);
    if (animate && !ui.reducedMotion() && from !== "" && typeof (world as unknown as { animate?: unknown }).animate === "function") {
      (world as unknown as HTMLElement).animate([{ transform: from }, { transform: next }], { duration: FLIP_MS, easing: "ease-out" });
    }
  };
  const frame = (e: { clientX: number; clientY: number }): { x: number; y: number; per: number } => {
    const r = (svgEl as unknown as Element).getBoundingClientRect();
    const w = r.width || HOME_BOX.w, hgt = r.height || HOME_BOX.h;
    const per = Math.max(HOME_BOX.w / w, HOME_BOX.h / hgt);
    return { x: HOME_BOX.x + HOME_BOX.w / 2 + (e.clientX - r.left - w / 2) * per, y: HOME_BOX.y + HOME_BOX.h / 2 + (e.clientY - r.top - hgt / 2) * per, per };
  };
  let pan: { x: number; y: number; cam: Cam; moved: boolean } | null = null;
  const onPanMove = (ev: Event): void => {
    const e = ev as PointerEvent;
    if (pan === null) return;
    const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
    if (!pan.moved && Math.hypot(dx, dy) < PAN_PX) return;
    pan.moved = true;
    const per = frame(e).per;
    cam = camPan(pan.cam, dx * per, dy * per);
    applyCam(false);
  };
  const onPanEnd = (ev: Event): void => {
    if (pan === null) return;
    const clicked = !pan.moved && (ev.target as Element | null)?.closest?.("svg.orbit-svg") !== null && (ev.target as Element | null)?.closest?.("g.node") === null;
    pan = null;
    ui.win.removeEventListener("pointermove", onPanMove);
    ui.win.removeEventListener("pointerup", onPanEnd);
    if (clicked) { sel = "hub"; paint(); }
  };

  const tone = (n: OrbitNode): string => `tone-${n.tone}`;
  const drawNode = (n: OrbitNode): SVGElement => {
    const classes = ["node", `kind-${n.kind}`, tone(n), n.dashed ? "dashed" : "", n.slot ? "slot" : "", sel === n.key ? "sel" : "", hover === n.key ? "hov" : "", n.target ? "target" : "", cursor === n.key ? "cur" : "",
      pinned.has(n.key) ? "pinned" : "", (n.kind === "lane" && openLanes.has(n.key)) || openCards.has(n.key) ? "open" : ""].filter((x) => x !== "").join(" ");
    const data: Record<string, string> = { key: n.key, kind: n.kind };
    if (n.kind === "incoming" || n.kind === "card") data.card = n.key;
    if (n.kind === "lane") { data.drop = "lane"; data.lane = n.key; }
    const label = n.label;
    const lx = (b: NonNullable<typeof label>): number => (b.anchor === "start" ? b.box.x - n.x : b.anchor === "end" ? b.box.x + b.box.w - n.x - 3 : b.box.x + b.box.w / 2 - n.x);
    return s("g", { class: classes, translate: [n.x, n.y], role: "button", name: `${n.name}, ${n.state}`, data, aria: { pressed: String(sel === n.key) }, on: {
      click: () => { choose(n.key, true); el.focus(); },
      pointerenter: (e) => { setHover(n.key); showTip(n, e as PointerEvent); },
      pointerleave: () => { setHover(null); hideTip(); },
    } },
      s("g", { class: "slide" },
        s("circle", { class: "halo", r: n.r + 6 }),
        s("circle", { class: "body", r: n.r }),
        n.text === "" ? null : s("text", { class: "inside", y: 4, anchor: "middle" }, n.text),
        pinned.has(n.key) ? s("circle", { class: "pin", cx: n.r * 0.75, cy: -n.r * 0.75, r: 5 }) : null,
        label === null ? null : label.lines.map((line, i) => s("text", {
          class: `label${i > 0 ? " sub" : ""}${label.mono && i === 0 ? " mono" : ""}`, x: lx(label), y: label.box.y - n.y + (i === 0 ? 12 : 12 + (i === 1 ? 15 : 28)), anchor: label.anchor,
        }, line))));
  };

  const draw = (): void => {
    nodeEls.clear();
    const byKey = new Map(layout.nodes.map((n) => [n.key, n]));
    const guides = s("g", { class: "guides" },
      s("circle", { class: "ring-guide", cx: 600, cy: 540, r: RINGS.lanes }),
      s("path", { class: "incoming-guide", data: { drop: "incoming", zone: "incoming" }, points: Array.from({ length: 17 }, (_, i) => { const a = ((112.5 + (i * 135) / 16) * Math.PI) / 180; return [600 + RINGS.incoming * Math.cos(a), 540 + RINGS.incoming * Math.sin(a)] as [number, number]; }) }),
      s("text", { class: "guide-label", x: 600 - RINGS.incoming - 70, y: 540 - RINGS.incoming * 0.95, anchor: "middle" }, "INCOMING"));
    const ring = s("g", { class: "run-ring" }, layout.arcs.map((a) => s("path", {
      class: `arc mark-${a.mark.replace(/ /g, "-")}${a.current ? " current" : ""}`, points: a.points, role: "button", tabindex: 0, name: `${a.title}: ${a.mark}`, data: { stage: a.id },
      // a stage opens its row in the Pipeline lens, the way the brief's stage buttons do: reading only, no run, pause or retry from here
      on: { click: () => nav.openLens("pipeline", a.id), keydown: (e) => { if ((e as KeyboardEvent).key !== "Enter") return; e.preventDefault(); e.stopPropagation(); nav.openLens("pipeline", a.id); } },
    })),
      layout.hubLabel === null ? null : layout.hubLabel.lines.map((line, i) => s("text", { class: `hub-label${i === 0 ? " marking" : ""}`, x: layout.hubLabel!.box.x + layout.hubLabel!.box.w / 2, y: layout.hubLabel!.box.y + 12 + i * 15, anchor: "middle" }, line)));
    const edges = s("g", { class: "edges" }, layout.edges.flatMap((e) => {
      const a = byKey.get(e.from), b = byKey.get(e.to);
      return a === undefined || b === undefined ? [] : [s("line", { class: `edge${e.link ? " link" : ""}${e.dashed ? " dashed" : ""}`, x1: a.x, y1: a.y, x2: b.x, y2: b.y })];
    }));
    const nodes = s("g", { class: "nodes" }, layout.nodes.map((n) => { const g = drawNode(n); nodeEls.set(n.key, g); return g; }));
    world = s("g", { class: "orbit-world" }, guides, ring, edges, nodes);
    svgEl = s("svg", { class: "orbit-svg", viewBox: [HOME_BOX.x, HOME_BOX.y, HOME_BOX.w, HOME_BOX.h], role: "group", name: "Case orbit", on: {
      pointerdown: (e) => {
        const ev = e as PointerEvent;
        if (ev.button !== 0 || (ev.target as Element).closest("g.node") !== null) return;
        pan = { x: ev.clientX, y: ev.clientY, cam, moved: false };
        ui.win.addEventListener("pointermove", onPanMove);
        ui.win.addEventListener("pointerup", onPanEnd);
      },
      pointermove: (e) => {
        // the pointer on the incoming arc holds new arrivals back; off it, they come in
        const over = (e.target as Element).closest("[data-zone=incoming], g.node.kind-incoming, g.node.kind-more") !== null;
        if (over && held === null) held = [...shownIncoming];
        else if (!over && held !== null) release();
        const n = (e.target as Element).closest("g.node");
        if (n !== null && explain) { const node = byKey.get(n.getAttribute("data-key") ?? ""); if (node !== undefined) showTip(node, e as PointerEvent); }
      },
      pointerleave: () => { if (held !== null) release(); },
      wheel: (e) => {
        e.preventDefault();
        const ev = e as WheelEvent;
        cam = camZoom(cam, frame(ev), ev.deltaY > 0 ? 1 / 1.12 : 1.12);
        applyCam(false);
      },
    } }, world);
    clear(svgHost);
    svgHost.append(svgEl as unknown as Node);
    applyCam(false);
  };

  /** Slides what moved from where it was to where it is (FLIP_MS; with reduced motion, nothing). A new node grows out of its parent. */
  const slide = (): void => {
    const now = new Map(layout.nodes.map((n) => [n.key, { x: n.x, y: n.y }]));
    if (!ui.reducedMotion()) {
      for (const n of layout.nodes) {
        const from = before.get(n.key) ?? (n.parent === null ? undefined : before.get(n.parent) ?? now.get(n.parent));
        if (from === undefined || (from.x === n.x && from.y === n.y)) continue;
        const g = nodeEls.get(n.key)?.querySelector(":scope > g.slide") as unknown as HTMLElement | null;
        if (g !== null && g !== undefined && typeof g.animate === "function") g.animate([{ transform: `translate(${from.x - n.x}px, ${from.y - n.y}px)` }, { transform: "translate(0px, 0px)" }], { duration: FLIP_MS, easing: "ease-out" });
      }
    }
    before = now;
  };

  // ---------- the top, the legend, the status ----------
  const paintTop = (state: CaseState): void => {
    const parts: [string, string][] = [["Home", "hub"], [model.id, "hub"]];
    const kind = kindOf(model, sel);
    const card = kind === "value" ? valueOf(model, sel)!.card : model.cards.get(sel) ?? null;
    if (kind === "lane" || kind === "morecards") parts.push([model.lanes.find((l) => l.id === sel.replace("more:lane:", ""))!.title, sel]);
    if (card !== null) { if (card.lane !== null) parts.push([model.lanes.find((l) => l.id === card.lane)?.title ?? card.lane, card.lane]); else parts.push(["Incoming", "more:incoming"]); parts.push([card.id, card.id]); }
    if (kind === "value") parts.push([valueOf(model, sel)!.value.value, sel]);
    clear(trailBox);
    parts.forEach(([label, key], i) => {
      if (i > 0) trailBox.append(h("span", { class: "sep" }, "›"));
      trailBox.append(h("button", { type: "button", class: i === parts.length - 1 ? "cur" : "", data: { key }, on: { click: () => { if (i === 0) collapse(); else choose(key); } } }, label));
    });
    const { run } = briefButtons(state);
    runBtn.textContent = state.run.status === "running" ? "❚❚ Pause" : run === null ? "Run" : run.label;
    (runBtn as HTMLButtonElement).disabled = !canAct() || (run?.disabled === true && state.run.status !== "running");
    runBtn.hidden = ui.me.role !== "analyst";
    addBtn.hidden = !canAct();
    replayBox.hidden = !ro();
    if (ro()) { clear(replayBox); replayBox.append(`Replay · entry ${store.at} of ${store.live.seq} · read-only `, h("button", { type: "button", name: "Return to live", on: { click: () => store.goTo(null) } }, "Return to live")); }
    explainBtn.textContent = `Explain: ${explain ? "on" : "off"}`;
    explainBtn.classList.toggle("on", explain);
  };
  const paintLegend = (): void => {
    legendBox.hidden = !legend;
    if (!legend) return;
    clear(legendBox);
    legendBox.append(h("span", { class: "strong" }, "What the shapes and colours mean"),
      ...LEGEND.map((l) => h("div", { class: "lg" }, h("span", { class: `swatch ${l.swatch}` }), l.says)),
      h("button", { type: "button", class: "orbit-legend-close", on: { click: () => api.toggleLegend() } }, "Close"));
  };

  // ---------- the whole repaint ----------
  let drawn = "";
  function paint(): void {
    const state = store.shown;
    model = modelOf(state, readIncomingView(ui));
    for (const k of [...openLanes]) if (!model.lanes.some((l) => l.id === k)) { openLanes.delete(k); pinned.delete(k); }
    for (const k of [...openCards]) if (!model.cards.has(k)) { openCards.delete(k); pinned.delete(k); }
    // the card that was selected has left (kept, discarded): the selection goes where the person was going
    if (after !== null && (!model.cards.has(after.from) || model.cards.get(after.from)!.place !== "incoming" || sel !== after.from)) {
      if (sel === after.from) sel = after.to !== null && kindOf(model, after.to) !== null ? after.to : "hub";
      if (kindOf(model, sel) === "incoming") cursor = sel;
      after = null;
    }
    if (kindOf(model, sel) === null) sel = "hub";
    if (cursor !== null && !model.incoming.includes(cursor)) cursor = null;
    // Incoming: while the pointer is on the arc, what arrives waits; what is gone leaves
    if (held !== null && ui.me.role === "analyst") shownIncoming = held.filter((id) => model.incoming.includes(id)); else shownIncoming = model.incoming;
    const waiting = held === null ? 0 : model.incoming.filter((id) => !held!.includes(id)).length;
    fresh.hidden = waiting === 0;
    fresh.textContent = `${waiting} new`;
    layout = layoutOrbit(model, { openLanes, openCards, selected: sel, incoming: shownIncoming });
    const stage = model.stages.find((x) => x.id === model.current);
    list.update(model, stage === undefined ? `Run: ${model.runStatus}` : `Run: ${stage.title} · ${stage.mark}`);
    paintTop(state);
    paintLegend();
    detail.update(sel, model, state);
    el.classList.toggle("no-list", !panels.list);
    el.classList.toggle("no-detail", !panels.detail);
    const sig = JSON.stringify([layout.nodes.map((n) => [n.key, n.x, n.y, n.label?.box.x, n.label?.box.y, n.dashed, n.tone, n.text]), layout.edges.map((e) => e.key), layout.arcs.map((a) => [a.mark, a.current]), layout.hubLabel?.lines, sel, hover === null ? "" : "h", [...openLanes], [...openCards], [...pinned], cursor, explain]);
    if (sig !== drawn) { drawn = sig; draw(); slide(); }
    const node = layout.nodes.find((n) => n.key === sel);
    status.textContent = node === undefined ? sel : `${node.name}, ${node.state}`;
  }

  // ---------- keys ----------
  const walk = (dir: 1 | -1): void => {
    const ids = model.incoming;
    if (ids.length === 0) return;
    const base = ids.indexOf(sel);
    const at = base >= 0 ? base : cursor !== null && ids.includes(cursor) ? ids.indexOf(cursor) - dir : -1;
    choose(ids[Math.max(0, Math.min(ids.length - 1, at < 0 ? (dir > 0 ? -1 : ids.length) + dir : at + dir))]!);
  };
  const lanesRing = (): string[] => model.lanes.map((l) => l.id);
  const around = (dir: 1 | -1): void => {
    const ids = lanesRing();
    if (ids.length === 0) return;
    const at = ids.indexOf(sel);
    choose(ids[(at < 0 ? (dir > 0 ? 0 : ids.length - 1) : at + dir + ids.length) % ids.length]!);
  };
  const cardOfSel = (): string | null => { const k = kindOf(model, sel); return k === "value" ? valueOf(model, sel)!.card.id : k === "card" || k === "incoming" ? sel : null; };
  const target = (n: number) => (): void => { const l = model.lanes[n - 1]; if (l !== undefined && canAct() && l.id !== store.live.target) void ui.act("set_target", { lane: l.id }); };
  const valuesOfSel = (): Observable[] => { const k = kindOf(model, sel); if (k === "value") { const v = valueOf(model, sel)!.value; return [{ type: v.type, value: v.value }]; } const c = model.cards.get(sel); return c === undefined ? [] : observables(c.values); };
  const focusOn = (): void => { const n = layout.nodes.find((x) => x.key === sel); cam = n === undefined ? WHOLE : camCentre(n.x, n.y, 2); applyCam(true); };
  const actions: Record<string, () => void> = {
    orbit_next: () => walk(1), orbit_prev: () => walk(-1),
    orbit_keep: () => { const c = cardOfSel(); if (c !== null && kindOf(model, sel) === "incoming") keepCard(c); },
    orbit_discard: () => {
      const c = cardOfSel();
      if (c !== null) discardCard(c);
      else if (kindOf(model, sel) === "lane" && openLanes.has(sel)) toggleOpen(sel);
    },
    orbit_pin: () => { const c = cardOfSel(); if (c === null) { ui.toast("P pins a card in Incoming; Shift+P keeps a lane or card open in this view"); return; } const m = model.cards.get(c)!; if (m.place !== "incoming") { ui.toast("Only a card in Incoming is pinned in the case; Shift+P keeps it open in this view"); return; } if (canAct()) commands.pin(c, !m.pinned); },
    orbit_open: () => toggleOpen(kindOf(model, sel) === "value" ? valueOf(model, sel)!.card.id : sel),
    orbit_undo: () => { if (canAct()) void ui.act("undo"); },
    orbit_cite: () => { const c = cardOfSel(); if (c !== null && !ro()) nav.cite(c); },
    orbit_next_lane: () => around(1), orbit_prev_lane: () => around(-1),
    orbit_pin_open: () => togglePin(sel),
    orbit_pivot: () => { const c = cardOfSel(); if (c !== null && canAct()) { const vs = valuesOfSel(); if (vs.length === 0) ui.toast("Nothing on this card to pivot from"); else api.pivot(c, vs); } },
    orbit_hunt: () => { if (cardOfSel() !== null) hunt(); },
    orbit_belongs: () => { const c = cardOfSel(); const v = valuesOfSel()[0]; if (c !== null && v !== undefined) belongs(c, v); },
    orbit_note: () => { if (canAct() && !detail.focusNote(cardOfSel())) ui.toast("Select a card to note on it"); },
    orbit_run: () => runToggle(),
    orbit_focus: () => focusOn(),
    orbit_whole: () => { cam = camFit(layout.bounds); applyCam(true); },
    orbit_legend: () => api.toggleLegend(),
    orbit_add: () => { if (!canAct()) return; panels.detail = true; ui.prefs.set("orbit:panels", panels); detail.showAdd(null); paint(); },
    orbit_list: () => { panels.list = !panels.list; ui.prefs.set("orbit:panels", panels); paint(); },
    orbit_detail: () => { panels.detail = !panels.detail; ui.prefs.set("orbit:panels", panels); paint(); },
  };
  for (let n = 1; n <= 9; n++) actions[`orbit_target_${n}`] = target(n);

  const api: Orbit = {
    el,
    update() {
      // the pinned state of what is gone, and the saved view of a case that has just opened, settle on the first paint
      paint();
    },
    destroy() {
      ui.win.removeEventListener("pointermove", onPanMove);
      ui.win.removeEventListener("pointerup", onPanEnd);
    },
    select: (key) => choose(key),
    selected: () => sel,
    pivot(card, values) {
      if (ro() || !canAct() || !model.cards.has(card)) return;
      choose(card);
      panels.detail = true;
      pool.pivot(card, store.shown, values);
      paint();
      el.querySelector<HTMLElement>(".pivot-panel select")?.focus();
    },
    actions: () => actions,
    escape() {
      if (legend) { legend = false; paintLegend(); return true; }
      if (detail.adding()) { detail.closeAdd(); paint(); return true; }
      return collapse();
    },
    toggleLegend() { legend = !legend; paintLegend(); },
    legendOpen: () => legend,
    explainOn: () => explain,
    focus() { el.focus(); },
  };
  paint();
  return api;
}
