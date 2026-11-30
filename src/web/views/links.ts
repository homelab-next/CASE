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
  const banner = h("div", { class: "handoff-request", hidden: true });
  const note = h("input", { type: "text", class: "handoff-note", name: "Note on the request", placeholder: "A note (optional)" }) as HTMLInputElement;
  const problems = h("p", { class: "links-problems say", role: "status" });
  const say = h("p", { class: "load-error say", role: "alert" });
  const el = h("section", { class: "links", name: "Links", hidden: true }, h("h3", null, "Links"), banner, list, problems, say);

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
    el.hidden = links.length === 0 && view?.awaiting == null;
    clear(list);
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
      const next = JSON.stringify([links, r?.status ?? null]);
      // a case with no link asks nothing of the server
      if (next !== sig) { sig = next; if (links.length > 0) load(); else view = null; }
      render(state);
    },
    destroy() { destroyed = true; },
  };
}
