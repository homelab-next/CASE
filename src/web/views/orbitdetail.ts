import type { CaseState } from "../../core/state";
import type { Marking, Observable } from "../../core/types";
import { markingChip } from "../chips";
import { clear } from "../dom";
import type { Open } from "../app";
import { EXPLAIN, SET_WORDS } from "../explain";
import type { NodeKind } from "../explain";
import { keymap } from "../keys";
import { RESULT_WORDS, resultOf } from "../orbitlayout";
import { kindOf, observables, valueOf } from "../orbitmodel";
import type { CardModel, LaneModel, OrbitModel } from "../orbitmodel";
import { makeStatementForm } from "../panels/statement";
import type { Ui } from "../ui";
import { plural } from "../words";
import { makeQuestions } from "./questions";

/** What the panel asks of the Orbit view that owns it. Each act is one command the work area already sends; none adds a ledger event. */
export interface DetailHost {
  explain(): boolean;
  /** True for a person who may change the case now: not a replay, and a role that may keep. Without it the panel draws no change action. */
  canAct(): boolean;
  isOpen(key: string): boolean;
  isPinned(key: string): boolean;
  select(key: string): void;
  toggleOpen(key: string): void;
  togglePin(key: string): void;
  /** The card view (views/card.ts) of a card: its anatomy, provenance and actions. */
  cardEl(id: string, state: CaseState): HTMLElement;
  setTarget(lane: string): void;
  pivot(card: string, values: Observable[]): void;
  belongs(card: string, value: Observable): void;
  hunt(): void;
  accept(proposal: string): void;
  reject(proposal: string): void;
  /** The cards of a lane's list the orbit does not draw (the "+N"). */
  hiddenLanes(): LaneModel[];
}

/** The first key the Orbit area binds to an action, as the keys card writes it. */
export function hintOf(action: string): string {
  const b = keymap().find((x) => x.area === "orbit" && x.action === action);
  return b === undefined ? "" : b.keys[0]!.replace("Space", "Space");
}

/**
 * The panel on the right: the selected node in full. A card is drawn by the card view itself (views/card.ts), so there is one card anatomy in CASE; around it
 * come the explain box, Orbit's own actions with their keys, and the notes. Rebuilt only when what it shows changes; the typed text of a form survives.
 */
export function makeOrbitDetail(ui: Ui, open: Open, host: DetailHost): { el: HTMLElement; update(sel: string | null, model: OrbitModel, state: CaseState): void; focusNote(card: string | null): boolean; showAdd(about: Observable | null): void; adding(): boolean; closeAdd(): void } {
  const { h } = ui;
  const { store } = open;
  const el = h("div", { class: "orbit-detail", name: "Details" });
  const statement = makeStatementForm(ui, store);
  const questions = makeQuestions(ui, open, { class: "orbit-questions" });
  const noteBoxes = new Map<string, HTMLTextAreaElement>();
  const nameBoxes = new Map<string, HTMLInputElement>();
  let add: { about: Observable | null } | null = null;
  let last: unknown[] | null = null;

  const pill = (text: string, cls = ""): HTMLElement => h("span", { class: `pill ${cls}`.trim() }, text);
  const explainBox = (kind: NodeKind, extra?: string): HTMLElement | null => {
    if (!host.explain()) return null;
    const w = EXPLAIN[kind];
    return h("div", { class: "explain", data: { explain: kind } }, h("span", { class: "strong" }, w.name), ` ${w.says}`, w.key === null ? null : [" Key: ", h("kbd", null, w.key), "."], extra === undefined ? null : ` ${extra}`);
  };
  const act = (id: string, label: string, key: string, onClick: () => void, off = false): HTMLElement =>
    h("button", { type: "button", class: "orbit-act", data: { "orbit-action": id }, disabled: off, on: { click: onClick } }, label, key === "" ? null : h("kbd", null, key));
  const acts = (...items: (HTMLElement | null)[]): HTMLElement | null => {
    const list = items.filter((x): x is HTMLElement => x !== null);
    return list.length === 0 ? null : h("div", { class: "orbit-acts" }, list);
  };
  const rowOf = (m: OrbitModel, id: string): HTMLElement => {
    const c = m.cards.get(id);
    return h("div", { class: "orbit-link", role: "button", tabindex: -1, data: { key: id }, on: { click: () => host.select(id) } }, h("span", { class: "strong" }, id), ` ${c?.title ?? ""}`);
  };

  // ---------- the pieces, by kind ----------
  const hubPanel = (m: OrbitModel): (HTMLElement | null)[] => {
    const kept = m.lanes.reduce((n, l) => n + l.cards.length, 0);
    const stage = m.stages.find((s) => s.id === m.current);
    const at = stage === undefined ? -1 : m.stages.indexOf(stage);
    return [
      explainBox("hub"),
      markingChip(ui, m.marking as Marking), h("h2", null, `${m.id} · ${m.title}`), h("p", { class: "muted" }, m.asked),
      h("h3", null, "Run"), h("p", null, stage === undefined ? "No run yet." : `${stage.title} · ${stage.mark}`, at < 0 ? null : h("span", { class: "muted" }, ` · stage ${at + 1} of ${m.stages.length}`)),
      h("h3", null, "Board"), h("p", null, `${kept} kept · ${m.incoming.length} incoming · ${m.discarded} discarded`),
      h("h3", null, "Start here"),
      h("p", { class: "muted" }, `Press J to walk Incoming, Space to keep each card into ${m.lanes.find((l) => l.target)?.title ?? "the target lane"}, X to discard. Click a lane to open it. Open the Timeline (T) to see when things happened.`),
    ];
  };
  const lanePanel = (m: OrbitModel, l: LaneModel, title: string, kind: NodeKind, hiddenFrom = 0): (HTMLElement | null)[] => {
    const ok = host.canAct();
    let nameBox = nameBoxes.get(l.id);
    if (nameBox === undefined) { nameBox = h("input", { type: "text", name: `Rename lane ${l.title}`, value: l.title, placeholder: "Lane title" }) as HTMLInputElement; nameBoxes.set(l.id, nameBox); }
    const box = nameBox;
    const rename = (): void => { const t = box.value.trim(); if (t !== "" && t !== l.title) void ui.act("rename_lane", { lane: l.id, title: t }); };
    return [
      explainBox(kind, l.set === null ? undefined : SET_WORDS.markSays),
      h("h2", null, title),
      l.set === null ? null : h("p", { class: "set-mark muted", data: { mark: "set" } }, SET_WORDS.mark(l.set)),
      h("div", null, l.target ? pill("keep target", "blue") : null, host.isPinned(l.id) ? pill("pinned open", "amber") : null, pill(plural(l.cards.length, "kept card", "kept cards"))),
      ...l.hyps.flatMap((x) => [
        h("h3", null, `${x.id} · Hypothesis`), h("p", null, x.statement),
        h("h3", null, "Supports if"), h("p", null, x.supports === "" ? "not stated" : x.supports),
        h("h3", null, "Refutes if"), h("p", null, x.refutes === "" ? "not stated" : x.refutes),
        h("h3", null, "Result"), h("p", null, `${RESULT_WORDS[resultOf([x])]}${x.result === null ? " · the latest draft has not judged it" : " · from the latest draft"}`),
      ]),
      h("h3", null, hiddenFrom > 0 ? `Kept cards (the orbit draws the first ${hiddenFrom})` : "Kept cards"),
      l.cards.length === 0 ? h("p", { class: "muted" }, "None yet. Keep a card into this lane with Space, or drag one here.") : h("div", { class: "orbit-links" }, l.cards.map((id) => rowOf(m, id))),
      ok ? acts(
        act("target", "Make keep target", `1–9`, () => host.setTarget(l.id), l.target),
        act("open", host.isOpen(l.id) ? "Close" : "Open", hintOf("orbit_open"), () => host.toggleOpen(l.id)),
        act("pin-open", host.isPinned(l.id) ? "Unpin open" : "Pin open", hintOf("orbit_pin_open"), () => host.togglePin(l.id)),
        l.cards.length === 0 ? act("remove-lane", "Remove lane", "", () => { void ui.act("remove_lane", { lane: l.id }); }) : null,
      ) : null,
      ok ? h("div", { class: "orbit-form" }, box, h("button", { type: "button", data: { "orbit-action": "rename-lane" }, on: { click: rename } }, "Rename")) : null,
    ];
  };
  const leftOutPanel = (m: OrbitModel, key: string): (HTMLElement | null)[] => {
    const x = m.leftOut.find((y) => y.key === key)!;
    return [explainBox("leftout"), h("h2", null, x.title), h("p", { class: "set-mark muted", data: { mark: "set" } }, `${SET_WORDS.mark(x.set)} · left out of this case`),
      h("h3", null, "Why it was left out"), h("p", null, x.why),
      host.canAct() ? h("div", { class: "orbit-acts" }, act("add-left-out", "Add it as a lane", "", () => { void ui.act("add_lane", { title: x.title }); })) : h("p", { class: "muted" }, "Return to live to change the case.")];
  };
  const newLanePanel = (): (HTMLElement | null)[] => {
    let box = nameBoxes.get("newlane");
    const send = (): void => { const t = box!.value.trim(); if (t !== "") void ui.act("add_lane", { title: t }).then((ok) => { if (ok) box!.value = ""; }); };
    if (box === undefined) { box = h("input", { type: "text", name: "New lane title", placeholder: "Lane title", on: { keydown: (e) => { if ((e as KeyboardEvent).key === "Enter") send(); } } }) as HTMLInputElement; nameBoxes.set("newlane", box); }
    const b = box;
    return [explainBox("newlane"), h("h2", null, "New lane"),
      host.canAct() ? h("div", { class: "orbit-form" }, b, h("button", { type: "button", data: { "orbit-action": "add-lane" }, on: { click: send } }, "Add lane")) : h("p", { class: "muted" }, "Return to live to change the case.")];
  };
  const cardPanel = (m: OrbitModel, c: CardModel, state: CaseState, kind: NodeKind, value: { type: string; value: string; known: boolean } | null): (HTMLElement | null)[] => {
    const ok = host.canAct();
    const saveNote = (): void => {
      const text = noteBoxes.get(c.id)?.value.trim() ?? "";
      if (text === "") return;
      void ui.send("note_memory", { kind: "fact", text, cards: [c.id] }).then((r) => { if (r !== null) noteBoxes.get(c.id)!.value = ""; });
    };
    let noteBox = noteBoxes.get(c.id);
    if (noteBox === undefined) {
      noteBox = h("textarea", { name: `Note on ${c.id}`, placeholder: `Note on ${c.id}. Ctrl+Enter saves.`, on: { keydown: (e) => { const k = e as KeyboardEvent; if ((k.ctrlKey || k.metaKey) && k.key === "Enter") saveNote(); } } }) as HTMLTextAreaElement;
      noteBoxes.set(c.id, noteBox);
    }
    const note = noteBox;
    const notes = state.memory.order.map((id) => state.memory.notes[id]).filter((n) => n !== undefined && n.dropped === null && n.cards.includes(c.id));
    const first = value === null ? c.values.find((v) => v.type !== "count") ?? c.values[0] : value;
    const v: Observable | null = first === undefined ? null : { type: first.type, value: first.value };
    return [
      explainBox(kind),
      value === null ? null : h("div", { class: "muted" }, `Value on ${c.id}`),
      value === null ? null : h("h2", { class: "mono" }, value.value),
      value === null ? null : h("p", null, value.type, value.known ? null : [" · ", pill("new to the case", "dashed")]),
      value === null ? null : acts(
        ok ? act("pivot", `Pivot from ${value.value}`, hintOf("orbit_pivot"), () => host.pivot(c.id, [{ type: value.type, value: value.value }])) : null,
        ok ? act("belongs", "Does it belong?", hintOf("orbit_belongs"), () => host.belongs(c.id, { type: value.type, value: value.value })) : null,
        act("hunt", "Hunt this", hintOf("orbit_hunt"), () => host.hunt()),
        ok ? act("add-card", "Add as a card", hintOf("orbit_add"), () => showAdd({ type: value.type, value: value.value })) : null,
      ),
      value === null ? null : h("h3", null, "From card"),
      host.cardEl(c.id, state),
      value !== null ? null : acts(
        ok && v !== null ? act("pivot", "Pivot…", hintOf("orbit_pivot"), () => host.pivot(c.id, observables(c.values))) : null,
        ok && v !== null ? act("belongs", "Does it belong?", hintOf("orbit_belongs"), () => host.belongs(c.id, v)) : null,
        act("hunt", "Hunt this", hintOf("orbit_hunt"), () => host.hunt()),
        ok ? act("note", "Note", hintOf("orbit_note"), () => note.focus()) : null,
      ),
      h("p", { class: "orbit-keys muted" }, ok
        ? [c.place === "incoming" ? "Space keeps · " : null, "X discards · P pins in Incoming · C cites · Shift+V pivots · Shift+B asks if it belongs · Shift+N notes"]
        : "Return to live to change the case."),
      h("h3", null, "Notes"),
      notes.length === 0 ? h("p", { class: "muted" }, "No notes on this card.") : h("ul", { class: "orbit-notes" }, notes.map((n) => h("li", null, `${n!.kind}: ${n!.text}`))),
      ok ? note : null,
      ok ? h("div", { class: "orbit-form" }, h("button", { type: "button", data: { "orbit-action": "save-note" }, on: { click: saveNote } }, "Save note")) : null,
    ];
  };
  const proposalPanel = (m: OrbitModel, id: string): (HTMLElement | null)[] => {
    const p = m.proposals.find((x) => x.id === id)!;
    return [
      explainBox("prop"),
      pill("agent proposal", "violet dashed"), h("h2", null, p.title), h("p", null, p.why), h("p", { class: "muted" }, `Proposed by ${p.by}.`),
      p.kind === "costly_query" ? h("p", { class: "muted" }, "This is a lookup that costs something: its price and a budget are set in the Steps lens before it runs.") : null,
      host.canAct() ? h("div", { class: "orbit-acts" },
        act("accept", p.kind === "costly_query" ? "Accept: set a budget in Steps" : "Accept", "", () => host.accept(id)),
        act("reject", "Reject", "", () => host.reject(id))) : null,
    ];
  };
  const morePanel = (m: OrbitModel, key: string): (HTMLElement | null)[] => {
    if (key === "more:lanes") return [explainBox("morelanes"), h("h2", null, "More lanes"), h("div", { class: "orbit-links" }, host.hiddenLanes().map((l) => h("div", { class: "orbit-link", role: "button", tabindex: -1, data: { key: l.id }, on: { click: () => host.select(l.id) } }, h("span", { class: "strong" }, l.title), ` ${plural(l.cards.length, "card", "cards")}`)))];
    if (key === "more:incoming") return [explainBox("more"), h("h2", null, `Incoming (${m.incoming.length})`), h("div", { class: "orbit-links" }, m.incoming.map((id) => rowOf(m, id)))];
    const lane = m.lanes.find((l) => `more:lane:${l.id}` === key)!;
    return lanePanel(m, lane, lane.title, "morecards", 12);
  };

  function showAdd(about: Observable | null): void {
    add = { about };
    last = null;
    (statement.el as HTMLDetailsElement).open = true;
    if (about !== null) {
      const type = statement.el.querySelector<HTMLSelectElement>("select[aria-label='About type 1']");
      const value = statement.el.querySelector<HTMLInputElement>("input[aria-label='About value 1']");
      if (type !== null && value !== null) { type.value = about.type; value.value = about.value; value.dispatchEvent(new (ui.win as unknown as { Event: typeof Event }).Event("input", { bubbles: true })); }
    }
    api.update(api.sel, api.model!, api.state!);
    statement.el.querySelector<HTMLTextAreaElement>("textarea")?.focus();
  }

  const api: { el: HTMLElement; sel: string | null; model: OrbitModel | null; state: CaseState | null; update(sel: string | null, model: OrbitModel, state: CaseState): void; focusNote(card: string | null): boolean; showAdd(about: Observable | null): void; adding(): boolean; closeAdd(): void } = {
    el, sel: null, model: null, state: null,
    update(sel, model, state) {
      api.sel = sel; api.model = model; api.state = state;
      const reads: unknown[] = [sel, state.cards, state.lanes, state.target, state.proposals, state.questions, state.memory.notes, state.plan.current, state.drafts, state.run.stages, state.run.current, host.explain(), host.canAct(), add !== null, store.at, host.isOpen(sel ?? ""), host.isPinned(sel ?? "")];
      statement.update();
      questions.update();
      if (last !== null && reads.every((r, i) => r === last![i])) return;
      last = reads;
      const keep = ui.doc.activeElement;
      const typing = keep !== null && el.contains(keep) && (keep.tagName === "TEXTAREA" || keep.tagName === "INPUT" || keep.tagName === "SELECT") ? keep : null;
      clear(el);
      const key = sel ?? "hub";
      const kind = add !== null ? null : kindOf(model, key) ?? "hub";
      let body: (HTMLElement | null)[];
      if (add !== null) {
        body = [host.explain() ? h("div", { class: "explain", data: { explain: "add" } }, h("span", { class: "strong" }, "Add what you know"), " A fact you have that no lookup will find. It goes into Incoming as your statement, marked with how you know it.") : null,
          h("h2", null, "Add what you know"), statement.el, h("div", { class: "orbit-acts" }, act("close-add", "Done", "Esc", () => api.closeAdd()))];
      } else if (kind === "hub") body = hubPanel(model);
      else if (kind === "lane") { const l = model.lanes.find((x) => x.id === key)!; body = lanePanel(model, l, l.hyps.length === 0 ? l.title : `${l.hyps.map((x) => x.id).join("+")} · ${l.title}`, "lane"); }
      else if (kind === "newlane") body = newLanePanel();
      else if (kind === "leftout") body = leftOutPanel(model, key);
      else if (kind === "card" || kind === "incoming") body = cardPanel(model, model.cards.get(key)!, state, kind, null);
      else if (kind === "value") { const v = valueOf(model, key)!; body = cardPanel(model, v.card, state, "value", v.value); }
      else if (kind === "prop") body = proposalPanel(model, key);
      else if (kind === "question") body = [explainBox("question"), questions.el];
      else body = morePanel(model, key);
      el.append(...body.filter((x): x is HTMLElement => x !== null));
      if (typing !== null && el.contains(typing)) (typing as HTMLElement).focus();
    },
    focusNote(card) {
      const box = card === null ? undefined : noteBoxes.get(card);
      if (box === undefined || !box.isConnected) return false;
      box.focus();
      return true;
    },
    showAdd,
    adding: () => add !== null,
    closeAdd() { add = null; last = null; if (api.model !== null && api.state !== null) api.update(api.sel, api.model, api.state); },
  };
  return api;
}
