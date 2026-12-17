import { markingChip } from "../chips";
import { clear, syncList } from "../dom";
import type { Marking } from "../../core/types";
import { RESULT_WORDS, cardTone, laneTone, resultOf } from "../orbitlayout";
import type { Tone } from "../orbitlayout";
import type { CardModel, LaneModel, OrbitModel } from "../orbitmodel";
import { shortLocal } from "../time";
import type { Ui } from "../ui";
import { plural } from "../words";

export type Section = "needs" | "incoming" | "hyps";

/** What the list asks of the Orbit view that owns it: the selection, the hover, the open lanes and pins, and the one act of selecting. */
export interface ListHost {
  selected(): string | null;
  cursor(): string | null;
  hovered(): string | null;
  isOpen(key: string): boolean;
  isPinned(key: string): boolean;
  select(key: string): void;
  hover(key: string | null): void;
  openDiscarded(): void;
  collapsed(section: Section): boolean;
  toggle(section: Section): void;
}

type Item =
  | { id: string; kind: "head"; title: string; section: Section | null; open: boolean }
  | { id: string; kind: "row"; key: string; tone: Tone; dashed: boolean; title: string; meta: (string | HTMLElement)[]; n: string; cls: string }
  | { id: string; kind: "note"; text: string };

/**
 * The list on the left: the same case as text, in step with the orbit. It is built from the Orbit model alone (the lanes view's own derived state), so it
 * holds no second copy of the cards. A row is a div, never a button, so the keys of the Orbit area keep working after a click on it.
 */
export function makeOrbitList(ui: Ui, host: ListHost): { el: HTMLElement; update(model: OrbitModel, stageLine: string): void; hover(key: string | null): void } {
  const { h } = ui;
  const head = h("div", { class: "orbit-casehd" });
  const body = h("div", { class: "orbit-list-body" });
  const el = h("nav", { class: "orbit-list", name: "Case list" }, head, body);

  const dot = (tone: Tone, dashed: boolean): HTMLElement => h("span", { class: `dot tone-${tone}${dashed ? " dashed" : ""}` });
  const pill = (text: string, cls = ""): HTMLElement => h("span", { class: `pill ${cls}`.trim() }, text);
  const cardMeta = (c: CardModel, now: Date, lane: string | null): (string | HTMLElement)[] => [
    ...(lane === null ? [`${c.source ?? "you"} · ${shortLocal(c.ts, now)}`] : [])
    , ...(c.status === "proven negative" ? [pill("proven negative", "green")] : c.status === "partial" ? [pill("partial", "amber")] : []),
    ...(c.madeBy === "agent" && lane !== null ? [pill("agent", "violet")] : []), ...(c.pinned ? [pill("pinned", "amber")] : []),
  ];

  const itemsOf = (m: OrbitModel): Item[] => {
    const now = new Date();
    const out: Item[] = [];
    const needs = m.proposals.length + m.questions.length;
    out.push({ id: "h:needs", kind: "head", title: `Needs you (${needs})`, section: "needs", open: !host.collapsed("needs") });
    if (!host.collapsed("needs")) {
      for (const p of m.proposals) out.push({ id: `r:${p.id}`, kind: "row", key: p.id, tone: "agent", dashed: true, title: p.title, meta: ["agent proposal · accept or reject"], n: p.id, cls: "" });
      for (const q of m.questions) out.push({ id: `r:${q.id}`, kind: "row", key: q.id, tone: "partial", dashed: false, title: q.text, meta: [`question for you · ${q.id}`], n: q.id, cls: "" });
      if (needs === 0) out.push({ id: "n:needs", kind: "note", text: "Nothing waits on you." });
    }
    out.push({ id: "h:incoming", kind: "head", title: `Incoming (${m.incoming.length})`, section: "incoming", open: !host.collapsed("incoming") });
    if (!host.collapsed("incoming")) {
      for (const id of m.incoming) {
        const c = m.cards.get(id);
        if (c === undefined) continue;
        out.push({ id: `r:${id}`, kind: "row", key: id, tone: cardTone(c, true), dashed: true, title: c.title, meta: cardMeta(c, now, null), n: id, cls: host.cursor() === id ? "cur" : "" });
      }
      if (m.incoming.length === 0) out.push({ id: "n:incoming", kind: "note", text: "Nothing new. Run, pivot, or add what you know." });
    }
    out.push({ id: "h:hyps", kind: "head", title: `Hypotheses (${plural(m.lanes.length, "lane", "lanes")})`, section: "hyps", open: !host.collapsed("hyps") });
    if (!host.collapsed("hyps")) {
      m.lanes.forEach((l, i) => {
        out.push({ id: `r:${l.id}`, kind: "row", key: l.id, tone: laneTone(l), dashed: false, title: laneTitle(l), meta: laneMeta(l, i), n: `${l.cards.length} ${host.isOpen(l.id) ? "▾" : "▸"}`, cls: "hyp" });
        if (host.isOpen(l.id)) for (const id of l.cards) {
          const c = m.cards.get(id);
          if (c !== undefined) out.push({ id: `r:${id}`, kind: "row", key: id, tone: cardTone(c, false), dashed: false, title: c.title, meta: cardMeta(c, now, l.id), n: id, cls: `sub${host.isPinned(id) ? " pinned" : ""}` });
        }
      });
      if (m.lanes.length === 0) out.push({ id: "n:hyps", kind: "note", text: "No lane yet. Make one with New lane." });
    }
    return out;
  };
  const laneTitle = (l: LaneModel): string => (l.hyps.length === 0 ? l.title : `${l.hyps.map((x) => x.id).join("+")} · ${l.hyps[0]!.statement}`);
  const laneMeta = (l: LaneModel, i: number): (string | HTMLElement)[] => [
    ...(l.hyps.length === 0 ? [] : [pill(RESULT_WORDS[resultOf(l.hyps)], resultOf(l.hyps) === "supported" ? "green" : resultOf(l.hyps) === "refuted" ? "red" : "blue")]),
    ...(l.target ? [pill("target", "blue")] : []), ...(host.isPinned(l.id) ? [pill("pinned open", "amber")] : []),
    ...(i < 9 ? [h("kbd", { title: `Press ${i + 1} to keep into this lane` }, `${i + 1}`)] : []),
  ];

  const make = (item: Item): HTMLElement => {
    if (item.kind === "head") return h("h3", { class: "orbit-head", data: { section: item.section ?? "" } });
    if (item.kind === "note") return h("div", { class: "orbit-empty" });
    return h("div", { class: "orbit-row", role: "option", data: { key: item.key }, on: {
      click: () => host.select(item.key),
      pointerenter: () => host.hover(item.key),
      pointerleave: () => host.hover(null),
    } });
  };
  const patch = (node: HTMLElement, item: Item): void => {
    if (item.kind === "note") { node.textContent = item.text; return; }
    clear(node);
    if (item.kind === "head") {
      node.append(h("span", null, item.title));
      if (item.section !== null) node.append(h("button", { type: "button", class: "orbit-fold", name: `${item.open ? "Hide" : "Show"} ${item.title}`, on: { click: () => host.toggle(item.section!) } }, item.open ? "hide" : "show"));
      return;
    }
    node.className = `orbit-row ${item.cls}`.trim();
    node.classList.toggle("sel", host.selected() === item.key);
    node.classList.toggle("hov", host.hovered() === item.key);
    node.append(dot(item.tone, item.dashed), h("div", { class: "t" }, item.title, h("div", { class: "m" }, item.meta)), h("span", { class: "n" }, item.n));
  };

  return {
    el,
    update(m, stageLine) {
      clear(head);
      head.append(
        markingChip(ui, m.marking as Marking),
        h("span", { class: "orbit-title strong" }, `${m.id} · ${m.title}`),
        h("div", { class: "m muted" }, stageLine, m.target === null ? null : ` · keep target ${m.lanes.find((l) => l.id === m.target)?.title ?? m.target}`));
      syncList(body, itemsOf(m), (i) => i.id, make, patch);
      // the discarded count is last: a button that opens the Discarded lens
      let foot = body.querySelector<HTMLElement>(".orbit-discarded");
      if (foot === null) { foot = h("div", { class: "orbit-discarded" }); body.append(foot); }
      clear(foot);
      foot.append(h("span", null, `Discarded (${m.discarded})`), h("button", { type: "button", class: "orbit-fold", data: { lens: "discarded" }, on: { click: () => host.openDiscarded() } }, "open"));
    },
    hover(key) {
      for (const r of el.querySelectorAll<HTMLElement>(".orbit-row")) r.classList.toggle("hov", key !== null && r.dataset.key === key);
    },
  };
}
