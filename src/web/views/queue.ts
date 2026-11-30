import { DISPOSITIONS, QUEUE_STATUSES } from "../../core/wire";
import type { QueueRowView, QueueView } from "../../core/wire";
import { clear } from "../dom";
import type { Screen, Shell } from "../app";

/**
 * The triage queue (slice 18): one row per triage case, with its status; once its note is published, the disposition, the route and the seats the route
 * reaches (the seat kinds the note records, and with an org bound the seats acting as them); once answered, a score, and the class-balanced summary.
 * Nothing of a disposition is shown before publication: until a person signs it, it is the analyst's proposal. Every text is only ever text here.
 */
export function queueView(shell: Shell): Screen {
  const { ui, nav } = shell;
  const h = ui.h;
  let view: QueueView | null = null;
  let failed = false;
  let destroyed = false;
  const status = h("select", { name: "Filter by status" }, h("option", { value: "" }, "Any status"), QUEUE_STATUSES.map((s) => h("option", { value: s }, s))) as HTMLSelectElement;
  const disposition = h("select", { name: "Filter by disposition" }, h("option", { value: "" }, "Any disposition"), DISPOSITIONS.map((d) => h("option", { value: d }, d))) as HTMLSelectElement;
  const summary = h("section", { class: "queue-summary-slot" });
  const table = h("div", { class: "queue-list" });
  const note = h("p", { class: "load-error say", role: "alert" });

  const seatsOf = (r: QueueRowView): string => {
    if (r.route_seats === null) return "";
    if (r.route_seats.length === 0) return "no seat kinds";
    return r.seats === null ? r.route_seats.join(", ") : r.seats.map((s) => `${s.kind}: ${s.seats.length === 0 ? "no seat" : s.seats.join(", ")}`).join("; ");
  };
  const rowOf = (r: QueueRowView): HTMLElement => h("tr", { data: { case: r.case, status: r.status } },
    h("td", { data: { cell: "case" } }, h("button", { type: "button", class: "link-button", data: { action: "open-case" }, title: `Open ${r.case}`, on: { click: () => nav.go({ screen: "case", id: r.case }) } }, r.case)),
    h("td", { data: { cell: "item" } }, r.item ?? ""),
    h("td", { data: { cell: "title" } }, r.title),
    h("td", { data: { cell: "alert" } }, r.alert ?? ""),
    h("td", { data: { cell: "opened" } }, r.opened),
    h("td", { data: { cell: "status" } }, r.status, r.seeded ? " (seeded)" : ""),
    h("td", { data: { cell: "disposition" } }, r.disposition ?? ""),
    h("td", { data: { cell: "route" } }, r.route ?? ""),
    h("td", { data: { cell: "seats" } }, seatsOf(r)),
    h("td", { data: { cell: "handoff" } }, r.handoff ?? ""),
    h("td", { data: { cell: "score" } }, r.score === null ? "" : String(r.score)));

  const render = (): void => {
    note.textContent = failed ? "The queue could not be read" : "";
    clear(summary); clear(table);
    if (view === null) return;
    const s = view.summary;
    if (s !== null) {
      const truths = Object.keys(s.matrix);
      const answered = [...DISPOSITIONS, "none"];
      const cellsOf = (t: string): HTMLElement[] => answered.map((a) => h("td", { data: { answered: a } }, String(s.matrix[t as keyof typeof s.matrix][a as "none"])));
      const matrix = h("table", { class: "queue-matrix" },
        h("thead", null, h("tr", null, h("th", null, "Truth \\ answered"), answered.map((a) => h("th", null, a)))),
        h("tbody", null, truths.map((t) => h("tr", { data: { truth: t } }, h("th", null, t), cellsOf(t)))));
      summary.appendChild(h("div", { class: "queue-summary" },
        h("h2", null, "Summary"),
        h("p", null, `${s.scored} scored · cost ${s.cost} · score ${s.score === null ? "none" : s.score} (the mean over the true dispositions present of each one's mean score; seeded cases are left out)`),
        matrix));
    }
    const shown = view.rows.filter((r) => (status.value === "" || r.status === status.value) && (disposition.value === "" || r.disposition === disposition.value));
    const heads = ["Case", "Item", "Title", "First alert", "Opened", "Status", "Disposition", "Route", "Seats", "Handoff", "Score"];
    table.appendChild(shown.length === 0
      ? h("p", { class: "queue-none", role: "status" }, view.rows.length === 0 ? "No triage cases yet" : "No triage case matches")
      : h("table", { class: "queue-table" }, h("thead", null, h("tr", null, heads.map((t) => h("th", null, t)))), h("tbody", null, shown.map(rowOf))));
  };
  const load = (): void => {
    ui.api.queue().then((v) => { if (destroyed) return; view = v; failed = false; render(); }, () => { if (destroyed) return; failed = true; render(); });
  };
  status.addEventListener("change", render);
  disposition.addEventListener("change", render);
  const el = h("main", { class: "top", data: { screen: "queue" }, tabindex: -1 },
    h("h1", null, "Triage queue"), h("div", { class: "filter" }, status, disposition), note, summary, table);
  load();
  return { el, update() {}, focus() { status.focus(); }, destroy() { destroyed = true; } };
}
