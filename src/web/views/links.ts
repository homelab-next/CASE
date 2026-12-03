import { linksOf } from "../../core/state";
import type { CaseState } from "../../core/state";
import type { LinksView } from "../../core/wire";
import type { Refusable } from "../api";
import { clear } from "../dom";
import type { Ui } from "../ui";

/** What the Links section reads and does: the read, and the two decisions of a requested handoff. */
export interface LinksApi {
  links(caseId: string): Promise<LinksView>;
  acceptHandoff(caseId: string, body: { note?: string }): Promise<Refusable>;
  declineHandoff(caseId: string, body: { note?: string }): Promise<Refusable>;
}
export interface LinksPanel { el: HTMLElement; update(state: CaseState, readOnly?: boolean): void; destroy(): void }

const EDGE_WORDS: Record<string, string> = { child: "sub-loop", spawn: "spawned", request: "requested", notify: "notified", escalate: "escalated" };

/**
 * The Links section of a case (slice 19): every link of the case, both directions, as ids, loops, edge and status (never a card, a product or a query), and,
 * on a case that was handed a request, a banner with Accept and Decline and a note box. The buttons are enabled by the server's answer (whether this person may
 * decide it now), shown to anyone. Every text is only ever text here.
 */
export function makeLinks(ui: Pick<Ui, "h" | "api" | "toast">, id: string, go: (id: string) => void): LinksPanel {
  const { h } = ui;
  const api: LinksApi = ui.api;
  let readOnly = false;
  let view: LinksView | null = null;
  let sig = "";
  let asked = 0;
  let destroyed = false;
  let why = "";
  const list = h("ul", { class: "links-list" });
  const clocks = h("ul", { class: "deadlines-list" });
  const banner = h("div", { class: "handoff-request", hidden: true });
  const note = h("input", { type: "text", class: "handoff-note", name: "Note on the request", placeholder: "A note (optional)" }) as HTMLInputElement;
  const problems = h("p", { class: "links-problems say", role: "status" });
  const holding = h("p", { class: "links-held say", role: "status" });
  const say = h("p", { class: "load-error say", role: "alert" });
  const el = h("section", { class: "links", name: "Links", hidden: true }, h("h3", null, "Links"), banner, holding, list, clocks, problems, say);

  const decide = (accepted: boolean): void => {
    say.textContent = "";
    const body = note.value.trim() === "" ? {} : { note: note.value.trim() };
    void (accepted ? api.acceptHandoff(id, body) : api.declineHandoff(id, body)).then((r) => {
      if (destroyed) return;
      if (!r.ok) { why = r.refused.join(" "); say.textContent = why; return; }
      note.value = "";
      load();
    });
  };
  const render = (state: CaseState): void => {
    const links = linksOf(state);
    const started = state.deadline?.started ?? [];
    const held = view?.held ?? [];
    el.hidden = links.length === 0 && view?.awaiting == null && started.length === 0 && held.length === 0;
    clear(list);
    clear(clocks);
    // a deadline clock (slice 20), as plain text: its due time and where it stands; the time left only on a wall clock (a simulated case has its own)
    for (const d of started) {
      const done = (state.deadline?.met ?? []).some((x) => x.id === d.id) ? "met" : (state.deadline?.lapsed ?? []).some((x) => x.id === d.id) ? "lapsed" : null;
      const left = Date.parse(d.due) - Date.now();
      const rest = done !== null ? done : state.clock !== undefined ? "open" : left <= 0 ? "open, past its due time" : left < 3_600_000 ? `open, about ${Math.max(1, Math.round(left / 60_000))} minutes left` : left < 172_800_000 ? `open, about ${Math.round(left / 3_600_000)} hours left` : `open, about ${Math.round(left / 86_400_000)} days left`;
      clocks.appendChild(h("li", { data: { deadline: d.id, status: done ?? "open" } }, `Deadline ${d.id}: due ${d.due}; ${rest}`));
    }
    for (const l of links) {
      list.appendChild(h("li", { data: { link: l.id, edge: l.edge, direction: l.direction, status: l.status } },
        `${EDGE_WORDS[l.edge] ?? l.edge} ${l.direction === "out" ? "to" : "from"} `,
        l.case === null ? "no case" : h("button", { type: "button", class: "link-button", title: `Open ${l.case}`, on: { click: () => go(l.case!) } }, l.case),
        ` · ${l.loop ?? "no loop"} · ${l.status}`));
    }
    const a = view?.awaiting ?? null;
    clear(banner);
    banner.hidden = a === null;
    if (a !== null) {
      banner.dataset.status = a.status;
      banner.appendChild(h("p", null,
        a.status === "requested"
          ? `${a.sender} asks this case to be taken up by ${a.seats.join(" or ") || "its seat"}.${a.requested_by === null ? "" : ` Asked by ${a.requested_by}.`} Nothing runs until it is accepted.`
          : `Request from ${a.sender}: ${a.status}${a.decided_by === null ? "" : ` by ${a.decided_by}${a.simulated ? " (simulated)" : ""}`}${a.note === null ? "" : `: ${a.note}`}`));
      if (a.status === "requested") {
        banner.append(note,
          h("button", { type: "button", data: { action: "accept-handoff" }, disabled: !a.may || readOnly, title: a.may ? "Accept this request" : a.why ?? "", on: { click: () => decide(true) } }, "Accept"),
          h("button", { type: "button", data: { action: "decline-handoff" }, disabled: !a.may || readOnly, title: a.may ? "Decline this request" : a.why ?? "", on: { click: () => decide(false) } }, "Decline"));
        if (!a.may && a.why !== null) banner.append(h("span", { class: "muted why" }, ` ${a.why}`));
      }
    }
    holding.textContent = held.length > 0 ? `Handoffs and triggers: ${held.join("; ")}` : "";
    problems.textContent = view !== null && view.problems.length > 0 ? `A handoff could not be made: ${view.problems.join("; ")}` : "";
  };
  let last: CaseState | null = null;
  const load = (): void => {
    const mine = ++asked;
    api.links(id).then((v) => { if (destroyed || mine !== asked) return; view = v; if (last !== null) render(last); }, () => { /* the case screen shows its own failures */ });
  };
  return {
    el,
    update(state, ro = false) {
      last = state;
      readOnly = ro;
      const r = state.handoffs?.received ?? null;
      const links = linksOf(state);
      // a failed validation nobody resumed past holds what the publication would hand on
      const failed = state.run.failed_validation !== undefined && state.run.failed_validation.resumed_by === null;
      const next = JSON.stringify([links, r?.status ?? null, state.run.failed_validation?.resumed_by ?? null, failed]);
      // a case with no link and nothing held asks nothing of the server
      if (next !== sig) { sig = next; if (links.length > 0 || failed) load(); else view = null; }
      render(state);
    },
    destroy() { destroyed = true; },
  };
}
