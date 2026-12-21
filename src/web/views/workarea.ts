import type { CaseState } from "../../core/state";
import type { Observable } from "../../core/types";
import { clear } from "../dom";
import type { CaseHandlers, CaseScreen, LensId, Open } from "../app";
import { dropCommand, enableDrag } from "../drag";
import { LENSES } from "../lenses";
import { LENS_WORDS } from "../explain";
import type { LensDef } from "../lenses";
import { flip } from "../motion";
import { keymap } from "../keys";
import { changedBy } from "../replay";
import type { Ui, View } from "../ui";
import { makeBrief } from "./brief";
import { makeCardPool } from "./card";
import { makeCardCommands } from "./cardcommands";
import type { CardEnv } from "./card";
import { makeIncoming } from "./incoming";
import { makeLanes } from "./lanes";
import { makeOrbit } from "./orbit";
import type { Orbit } from "./orbit";
import { makeQuestionsPanel } from "./questions";
import { makeShelf } from "./shelf";
import type { Dock } from "./shelf";

export type WorkView = "lanes" | "orbit";

export interface WorkArea extends View {
  selected(): string | null;                         // the card that has the selection, in whichever column has focus
  select(card: string | null): void;
  column(): "incoming" | string;                     // "incoming" or a lane id
  focusColumn(column: "incoming" | string): void;
  openCards(): string[]; open(card: string, keep?: boolean): void; close(card: string): void;
  lens(): LensId | null;
  /** Opens a lens that is on the shelf; one that is not (yet) does nothing. */
  openLens(id: LensId, arg?: string): void;
  /** True when a lens was open. */
  closeLens(): boolean;
  /** Opens the Narrative lens (when it is not the one open) and cites `card` there. */
  cite(card: string, section?: string): void;
  /** Opens the card and its Pivot panel, starting from `values`. */
  pivot(card: string, values: Observable[]): void;
  /** Opens the Agent lens (when it is not the one open) and sends `text` to your agent. */
  ask(text: string): void;
  /** The key actions of the work area, by the names KEYMAP gives them. */
  actions(): Record<string, () => void>;
  /** A click on a card chip anywhere: opens and selects it in the view that is showing (Lanes or Orbit). */
  focusCard(card: string): void;
  /** "lanes" or "orbit": which view of the case is showing. */
  view(): WorkView;
  setView(view: WorkView): void;
  /** The Escape of the work area: back to live, else close the lens, else close the open cards. True when one did something. */
  escape(): boolean;
}

/** The case screen of the app: the work area for the case the store follows. */
export function caseScreenFor(ui: Ui): CaseScreen {
  return (open, register) => {
    const area = makeWorkArea(ui, open);
    const handlers: CaseHandlers = {
      openLens: (id, arg) => area.openLens(id, arg),
      closeLens: () => area.closeLens(),
      focusCard: (card) => area.focusCard(card),
      cite: (card, section) => area.cite(card, section),
      pivot: (card, values) => area.pivot(card, values),
      ask: (text) => area.ask(text),
      focusLane: (lane) => area.focusColumn(lane),
      actions: area.actions(),
      escape: () => area.escape(),
    };
    register(handlers);
    return area;
  };
}

const ORBIT_ACTIONS: string[] = keymap().filter((b) => b.area === "orbit").map((b) => b.action);

export function makeWorkArea(ui: Ui, open: Open): WorkArea {
  const { h, win } = ui;
  const { store } = open;

  // ---------- which cards are open, new, selected ----------
  const opened = new Set<string>();
  const keepOpen = new Set<string>();
  const seen = new Set<string>();
  let selection: string | null = null;
  let where: string = "incoming";
  // ---------- commands, with the words each one answers in ----------
  const commands = makeCardCommands(ui, store);
  const { done } = commands;
  const env: CardEnv = {
    ui, store, nav: open.nav,
    isOpen: (id) => opened.has(id),
    isNew: (id) => !seen.has(id),
    toggle: (id) => { if (opened.has(id)) area.close(id); else area.open(id); },
    known: commands.known, readonly: commands.readonly,
    keep: commands.keep, move: commands.move, discard: commands.discard, sendBack: commands.sendBack, pin: commands.pin,
  };
  const pool = makeCardPool(env);

  // ---------- the parts ----------
  const brief = makeBrief(ui, open);
  const incoming = makeIncoming(ui, store, pool.el, pool.patch);
  const lanes = makeLanes(ui, store, pool.el, pool.patch);
  let dock: Dock = ui.prefs.get<unknown>("dock", "bottom") === "right" ? "right" : "bottom";
  // Orbit is a second view of the same case, a toggle and never the default; its choice is a pref (change the default here)
  let workView: WorkView = ui.prefs.get<unknown>("workview", "lanes") === "orbit" ? "orbit" : "lanes";
  let orbit: Orbit | null = null;
  const toggleBtn = (): HTMLElement => {
    const b = h("div", { class: "view-toggle", role: "group", name: "View of the case" });
    const mk = (id: WorkView, label: string): HTMLElement => h("button", { type: "button", class: workView === id ? "on" : "", data: { view: id }, aria: { pressed: String(workView === id) }, title: "Switch Lanes / Orbit (Shift+O)", on: { click: () => area.setView(id) } }, label);
    b.append(mk("lanes", "Lanes"), mk("orbit", "Orbit"));
    return b;
  };
  const toggleSlot = h("div", { class: "view-toggle-slot" });
  let lensId: LensId | null = null;
  let lensView: View | null = null;
  /** A lens offered only in some cases (the Improve lens, in an improve case) is on the shelf and opens only there. */
  const offered = (l: LensDef): boolean => l.offered === undefined || l.offered(store.live);
  const shelf = makeShelf(ui, {
    open: (id) => area.openLens(id),
    dock: () => dock,
    toggleDock: () => toggleDock(),
    current: () => lensId,
    offered: (l) => offered(l),
    orbit: () => workView === "orbit",
    legend: () => orbit?.toggleLegend(),
  });
  const toggleDock = (): void => { if (workView === "orbit") return; dock = dock === "bottom" ? "right" : "bottom"; ui.prefs.set("dock", dock); layout(); shelf.update(); };
  const bannerText = h("span", { class: "banner-text" });
  const bannerStep = (dir: 1 | -1) => (): void => { if (store.at !== null) stepReplay(dir); };
  const banner = h("div", { class: "replay-banner", role: "status", tabindex: 0, data: { area: "replay" } },
    bannerText,
    h("button", { type: "button", name: "Previous entry", on: { click: bannerStep(-1) } }, "◂"),
    h("button", { type: "button", name: "Next entry", on: { click: bannerStep(1) } }, "▸"),
    h("button", { type: "button", name: "Return to live", on: { click: () => store.goTo(null) } }, "Return to live"));
  // the questions put to the person, and the findings at the publish gate, first under the brief, whatever lens is open 
  const forYou = makeQuestionsPanel(ui, open, () => lensId);
  const stage = h("div", { class: "stage-col" }, brief.el, forYou.el, lanes.el);
  const lensBox = h("div", { class: "lens-dock", tabindex: 0, data: { area: "lens" }, hidden: true });
  const lensWords = h("p", { class: "lens-words", hidden: true });
  const orbitSlot = h("div", { class: "orbit-slot", hidden: true });
  const el = h("div", { class: "workarea", data: { screen: "case" }, tabindex: -1 }, incoming.el, stage, orbitSlot, lensWords, lensBox, shelf.el);
  /** The lanes view's own switch, drawn above the brief; the Orbit view draws its own in its header. */
  stage.insertBefore(toggleSlot, stage.firstChild);

  const layout = (): void => {
    const orb = workView === "orbit";
    const side = orb ? "bottom" : dock;
    el.classList.toggle("dock-right", side === "right");
    el.classList.toggle("dock-bottom", side === "bottom");
    el.classList.toggle("has-lens", lensId !== null);
    el.classList.toggle("orbit-on", orb);
    // the Orbit fills what is left of the window under whatever is above it (the page's top bar wraps at some widths), so the page itself does not scroll
    if (orb) el.style.setProperty("--above", `${Math.max(0, Math.round(el.getBoundingClientRect().top + win.scrollY))}px`);
    orbitSlot.hidden = !orb;
    const words = orb && lensId !== null && ui.prefs.get<boolean>("explain", true, (v): v is boolean => typeof v === "boolean") ? LENS_WORDS[lensId] : undefined;
    lensWords.hidden = words === undefined;
    if (words !== undefined) lensWords.textContent = words;
  };
  const ensureOrbit = (): Orbit => {
    if (orbit === null) {
      orbit = makeOrbit(ui, open, toggleBtn);
      orbitSlot.appendChild(orbit.el);
    }
    return orbit;
  };

  // ---------- rendering ----------
  let replayText = "";
  let pendingFocus: { card: string; seq: number } | null = null;
  /** Cards slide to where they now are (and a discarded one slides out); with reduced motion this is just `paint`. */
  const render = (): void => flip(ui, () => [...el.querySelectorAll("[data-card]")] as HTMLElement[], paint);
  const paint = (): void => {
    const state = store.shown;
    const follow = pendingFocus !== null && store.live.seq > pendingFocus.seq ? pendingFocus : null;   // read before the parts repaint: they may move the focus themselves
    if (workView === "orbit") ensureOrbit().update();
    else {
      brief.update();
      forYou.update();
      incoming.update();
      lanes.update();
      clear(toggleSlot);
      toggleSlot.append(toggleBtn());
    }
    shelf.update();
    lensView?.update();
    for (const id of state.discarded) pool.forget(id);
    const text = store.at === null ? "" : `Replay · entry ${store.at} of ${store.live.seq} · read-only`;
    if (text !== replayText) {
      replayText = text;
      if (text === "") banner.remove(); else { bannerText.textContent = text; stage.insertBefore(banner, stage.firstChild); }
    }
    markChanged();
    layout();
    // A card that was focused and left its place (kept, sent back, moved) gives the focus to the card that follows it, once the entries have arrived.
    if (follow !== null) {
      pendingFocus = null;
      const next = byData("card", follow.card);
      if (next !== null && ui.doc.activeElement !== next) next.focus();
    }
  };
  /** While replaying, the cards, lanes and stages the entry at the position touched carry the class `changed`. */
  let marked = false;
  const markChanged = (): void => {
    const entry = store.at === null ? null : store.entries[store.at - 1] ?? null;
    if (entry === null && !marked) return;
    const c = entry === null ? { cards: [], lanes: [], stages: [] } : changedBy(entry);
    marked = entry !== null;
    for (const n of el.querySelectorAll("[data-card]") as Iterable<HTMLElement>) n.classList.toggle("changed", c.cards.includes(n.dataset.card ?? ""));
    for (const n of el.querySelectorAll(".lane") as Iterable<HTMLElement>) n.classList.toggle("changed", c.lanes.includes(n.dataset.lane ?? ""));
    for (const n of el.querySelectorAll(".phase-strip [data-stage]") as Iterable<HTMLElement>) n.classList.toggle("changed", c.stages.includes(n.dataset.stage ?? ""));
  };
  let frame: number | null = null;
  const schedule = (): void => {
    if (frame !== null) return;
    frame = win.requestAnimationFrame(() => { frame = null; render(); });
  };
  const stopWatching = store.subscribe(schedule);
  const onResize = (): void => { if (workView === "orbit") layout(); };
  win.addEventListener("resize", onResize);

  // focus and selection follow the browser's focus
  el.addEventListener("focusin", (e) => {
    const t = e.target as Element;
    pendingFocus = null;
    const cardEl = t.closest?.("[data-card]") as HTMLElement | null;
    if (cardEl !== null && cardEl !== undefined) selection = cardEl.dataset.card ?? null;
    const laneEl = t.closest?.(".lane") as HTMLElement | null;
    if (laneEl !== null && laneEl !== undefined) where = laneEl.dataset.lane ?? "incoming";
    else if (t.closest?.("[data-area=incoming]") !== null && t.closest?.("[data-area=incoming]") !== undefined) where = "incoming";
  });

  const byData = (key: "card" | "lane", value: string): HTMLElement | null =>
    ([...el.querySelectorAll(`[data-${key}]`)] as HTMLElement[]).find((n) => n.dataset[key] === value) ?? null;

  const area: WorkArea = {
    el,
    update: render,
    destroy() {
      stopWatching();
      win.removeEventListener("resize", onResize);
      if (frame !== null) win.cancelAnimationFrame(frame);
      lensView?.destroy?.();
      brief.destroy?.();
    },
    selected: () => selection,
    select(card) {
      selection = card;
      if (card !== null) byData("card", card)?.focus();
    },
    column: () => where,
    focusColumn(column) {
      where = column;
      const target = column === "incoming" ? incoming.el : byData("lane", column);
      target?.focus();
    },
    openCards: () => [...opened],
    open(card, keep = false) {
      if (keep) keepOpen.add(card);
      else for (const other of [...opened]) if (other !== card && !keepOpen.has(other)) opened.delete(other);
      opened.add(card);
      seen.add(card);
      render();
    },
    close(card) { opened.delete(card); keepOpen.delete(card); render(); },
    lens: () => lensId,
    openLens(id, arg) {
      const def = LENSES.find((l) => l.id === id);
      if (def === undefined || !offered(def)) return;
      lensView?.destroy?.();
      clear(lensBox);
      lensId = id;
      lensView = def.make(ui, open, arg ?? null);
      lensBox.hidden = false;
      lensBox.appendChild(lensView.el);
      render();
      (lensView as View & { focus?(): void }).focus?.();
    },
    cite(card, section) {
      if (lensId !== "narrative") area.openLens("narrative");
      (lensView as (View & { cite?(card: string, section?: string): void }) | null)?.cite?.(card, section);
    },
    focusCard(card) {
      if (workView === "orbit") { ensureOrbit().select(card); return; }
      area.open(card); area.select(card);
    },
    view: () => workView,
    setView(next) {
      if (next === workView) return;
      // the selected card goes with the person from one view to the other
      const here = workView === "orbit" ? orbit?.selected() ?? null : selection;
      const card = here !== null && store.shown.cards[here] !== undefined ? here : null;
      workView = next;
      ui.prefs.set("workview", next);
      render();
      if (next === "orbit") { if (card !== null) ensureOrbit().select(card); orbit?.focus(); }
      else if (card !== null) area.select(card);
    },
    pivot(card, values) {
      if (store.at !== null) return;                       // nothing is asked of a source while replaying
      if (workView === "orbit") { ensureOrbit().pivot(card, values); return; }
      area.open(card);
      pool.pivot(card, store.shown, values);
      byData("card", card)?.querySelector<HTMLElement>(".pivot-panel select")?.focus();
    },
    ask(text) {
      if (lensId !== "agent") area.openLens("agent");
      (lensView as (View & { ask?(text: string): void }) | null)?.ask?.(text);
    },
    actions: () => ({}),
    escape: () => false,
    closeLens() {
      if (lensId === null) return false;
      lensView?.destroy?.();
      lensView = null; lensId = null;
      clear(lensBox);
      lensBox.hidden = true;
      render();
      return true;
    },
  };
  const columns = (): string[] => ["incoming", ...store.shown.lanes.map((l) => l.id)];
  const column = (): string => {
    const active = ui.doc.activeElement;
    const lane = active?.closest?.(".lane") as HTMLElement | null | undefined;
    if (lane !== null && lane !== undefined && el.contains(lane)) return lane.dataset.lane ?? "incoming";
    if (active !== null && incoming.el.contains(active)) return "incoming";
    if (active !== null && lanes.el.contains(active) && where === "incoming") return store.shown.lanes[0]?.id ?? "incoming";
    return where;
  };
  const cardsIn = (col: string): HTMLElement[] => {
    const root = col === "incoming" ? incoming.el : byData("lane", col);
    return root === null ? [] : ([...root.querySelectorAll("[data-card]")] as HTMLElement[]);
  };
  const current = (): string | null => {
    const active = ui.doc.activeElement?.closest?.("[data-card]") as HTMLElement | null | undefined;
    return active?.dataset.card ?? selection;
  };
  const currentState = (): CaseState["cards"][string] | null => { const c = current(); return c !== null && Object.hasOwn(store.shown.cards, c) ? store.shown.cards[c]! : null; };
  /** The card after this one in its column, else the one before it. */
  const neighbour = (card: string): string | null => {
    const ids = cardsIn(column()).map((n) => n.dataset.card!);
    const at = ids.indexOf(card);
    return at < 0 ? null : (ids[at + 1] ?? ids[at - 1] ?? null);
  };
  const followCard = (card: string | null): void => { pendingFocus = card === null ? null : { card, seq: store.live.seq }; };
  const step = (dir: 1 | -1): void => {
    const ids = cardsIn(column()).map((n) => n.dataset.card!);
    if (ids.length === 0) return;
    const at = current() === null ? -1 : ids.indexOf(current()!);
    area.select(ids[at < 0 ? (dir > 0 ? 0 : ids.length - 1) : Math.max(0, Math.min(ids.length - 1, at + dir))]!);
  };
  const goColumn = (dir: 1 | -1): void => {
    const all = columns();
    const at = all.indexOf(column());
    area.focusColumn(all[(Math.max(at, 0) + dir + all.length) % all.length]!);
  };
  const withCard = (fn: (card: string, c: NonNullable<ReturnType<typeof currentState>>) => void) => (): void => { const c = currentState(); if (c !== null) fn(c.id, c); };
  const lensKeys: Record<string, () => void> = {};
  for (const { id } of LENSES) lensKeys[`lens_${id}`] = () => area.openLens(id);
  const targetKeys: Record<string, () => void> = {};
  for (let n = 1; n <= 9; n++) {
    targetKeys[`target_${n}`] = () => {
      const lane = store.shown.lanes[n - 1];
      if (lane !== undefined && lane.id !== store.live.target) void ui.act("set_target", { lane: lane.id });
    };
  }
  const sideways = (dir: 1 | -1) => withCard((card, c) => {
    if (c.place !== "lane") return;
    const all = store.shown.lanes;
    const at = all.findIndex((l) => l.id === c.lane);
    followCard(card);
    if (dir < 0 && at === 0) env.sendBack(card);
    else if (all[at + dir] !== undefined) env.move(card, all[at + dir]!.id);
  });
  /** J and K in the Replay lens: one entry, by the lens's own filter. */
  const stepReplay = (dir: 1 | -1): void => {
    const lens = lensView as (View & { step?(dir: 1 | -1): void }) | null;
    if (lens?.step !== undefined) lens.step(dir);
    else if (store.at !== null) store.goTo(store.at + dir);
  };
  const keys: Record<string, () => void> = {
    next_card: () => step(1), prev_card: () => step(-1),
    keep: withCard((card, c) => { if (c.place === "incoming") { followCard(neighbour(card)); env.keep(card); } }),
    discard: withCard((card) => { followCard(neighbour(card)); env.discard(card); }),
    pin: withCard((card, c) => env.pin(card, !c.pinned)),
    keep_open: withCard((card) => area.open(card, true)),
    open_card: withCard((card) => {
      area.open(card);
      byData("card", card)?.querySelector<HTMLElement>(".actions button:not([disabled]), .actions select:not([disabled])")?.focus();
    }),
    undo: () => { void ui.act("undo"); },
    cite: withCard((card) => {
      if (!opened.has(card)) area.open(card);
      byData("card", card)?.querySelector<HTMLElement>("[data-action=cite]:not([disabled])")?.click();
    }),
    next_column: () => goColumn(1), prev_column: () => goColumn(-1),
    focus_incoming: () => area.focusColumn("incoming"),
    card_left: sideways(-1), card_right: sideways(1),
    rename_lane: () => { const c = column(); if (c !== "incoming") lanes.rename(c); },
    dock_side: () => toggleDock(),
    toggle_view: () => area.setView(workView === "orbit" ? "lanes" : "orbit"),
    replay_next: () => stepReplay(1), replay_prev: () => stepReplay(-1),
    ...targetKeys, ...lensKeys,
  };
  // the Orbit keys are always handled (the keys table needs a handler for each); with the Lanes view showing they do nothing
  const orbitKeys: Record<string, () => void> = {};
  for (const name of ORBIT_ACTIONS) orbitKeys[name] = () => { if (workView === "orbit") orbit?.actions()[name]?.(); };
  area.actions = () => ({ ...keys, ...orbitKeys });
  area.escape = () => {
    if (store.at !== null) { store.goTo(null); return true; }
    if (area.closeLens()) return true;
    if (workView === "orbit") return orbit?.escape() ?? false;
    if (opened.size > 0) { for (const id of [...opened]) area.close(id); return true; }
    return false;
  };

  const stopDrag = enableDrag(ui, el, open, (card, target) => {
    if (target.kind === "cite") { area.cite(card, target.section); return; }
    const cmd = dropCommand(store.live, card, target);
    if (cmd === null) return;
    const lane = typeof cmd.args.lane === "string" ? store.live.lanes.find((l) => l.id === cmd.args.lane) : undefined;
    const words = cmd.command === "keep" ? `Kept in ${lane?.title ?? "Kept"}` : cmd.command === "move" ? `Moved to ${lane?.title ?? ""}` : "Back in Incoming";
    void ui.send(cmd.command, cmd.args).then((r) => done(words, r));
  });
  const baseDestroy = area.destroy!;
  area.destroy = () => { stopDrag(); baseDestroy(); };
  render();
  return area;
}
