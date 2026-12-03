// Slice 19, Task 4: the Links section of the brief, over a fake api, in happy-dom: both directions' links as ids, edge and status; a banner on a requested case
// with Accept and Decline and a note box, enabled by the server's answer; nothing for a case with no link.
import { afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import type { LinksView } from "../../src/core/wire";
import { fold } from "../../src/core/state";
import type { CaseState } from "../../src/core/state";
import { makeLinks } from "../../src/web/views/links";
import { testUi } from "../helpers/dom";
import { EntryBuilder } from "../helpers/entries";

let win: Window | null = null;
afterEach(() => { win?.close(); win = null; });
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

const ref = { blob: "a".repeat(64), bytes: 1 };
function receiver(extra: (b: EntryBuilder) => void = () => {}): CaseState {
  const b = new EntryBuilder("CASE-2");
  b.add("case.created", { id: "CASE-2", title: "T", asked: "Q?", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:AMBER" }, { actor: { kind: "system", id: "engine" } });
  b.add("handoff.received", {
    id: "run-1/tp-hub/0", edge: "request", sender: { case: "CASE-1", run: "run-1", stage: "publish" }, product_hash: "p", input_hash: "i", floor: "TLP:AMBER", requested: true,
    requested_by: { person: "alex" }, delivered: ref, rule: { seats: ["incident-commander"], sod: ["not-requester"] },
  }, { actor: { kind: "system", id: "engine" } });
  extra(b);
  const s = fold(b.entries);
  expect(s.skipped).toEqual([]);
  return s;
}
const view = (may: boolean): LinksView => ({
  links: [], problems: [],
  awaiting: { id: "run-1/tp-hub/0", edge: "request", sender: "CASE-1", requested_by: "alex", seats: ["incident-commander"], sod: ["not-requester"], status: "requested", note: null, decided_by: null, simulated: false, may, why: may ? null : "alex is the requester" },
});
function mount(v: LinksView, sent: string[] = []): { el: HTMLElement; update(s: CaseState, ro?: boolean): void; q: (s: string) => HTMLElement | null; opened: string[] } {
  win = new Window({ url: "http://127.0.0.1:1/" });
  const opened: string[] = [];
  const api = {
    links: async () => v,
    acceptHandoff: async (id: string, body: { note?: string }) => { sent.push(`accept ${id} ${body.note ?? ""}`); return { ok: true as const }; },
    declineHandoff: async (id: string, body: { note?: string }) => { sent.push(`decline ${id} ${body.note ?? ""}`); return { ok: false as const, refused: ["the seat is not yours"] }; },
  };
  const ui = testUi(win, { api: api as never });
  const panel = makeLinks(ui, "CASE-2", (id) => opened.push(id));
  win.document.body.append(panel.el as never);
  return { ...panel, q: (s) => panel.el.querySelector(s), opened };
}

test("a case with no link shows nothing and asks nothing", () => {
  const m = mount(view(true));
  const b = new EntryBuilder("CASE-1");
  b.add("case.created", { id: "CASE-1", title: "T", asked: "Q?", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" }, { actor: { kind: "human", id: "alex" } });
  m.update(fold(b.entries));
  expect(m.el.hidden).toBe(true);
});

test("a requested case lists its link by edge, direction, case, loop and status, and shows the banner with the buttons the server's answer enables", async () => {
  const m = mount(view(true));
  m.update(receiver());
  await flush();
  expect(m.el.hidden).toBe(false);
  const li = m.q("li[data-link]")!;
  expect(li.dataset.edge).toBe("request");
  expect(li.dataset.direction).toBe("in");
  expect(li.textContent).toContain("CASE-1");
  expect(li.textContent).toContain("requested");
  expect(m.q(".handoff-request")!.hidden).toBe(false);
  expect((m.q("[data-action=accept-handoff]") as HTMLButtonElement).disabled).toBe(false);
  expect((m.q("[data-action=decline-handoff]") as HTMLButtonElement).disabled).toBe(false);
  (m.q("li button") as HTMLButtonElement).click();
  expect(m.opened).toEqual(["CASE-1"]);
});

test("the buttons are disabled with the server's reason when this person may not decide, and while replaying", async () => {
  const m = mount(view(false));
  m.update(receiver());
  await flush();
  const accept = m.q("[data-action=accept-handoff]") as HTMLButtonElement;
  expect(accept.disabled).toBe(true);
  expect(accept.title).toBe("alex is the requester");
  expect(m.q(".why")!.textContent).toContain("alex is the requester");
  const n = mount(view(true));
  n.update(receiver(), true);
  await flush();
  expect((n.q("[data-action=accept-handoff]") as HTMLButtonElement).disabled).toBe(true);
});

test("Accept sends the note and Decline shows the server's refusal beside the control", async () => {
  const sent: string[] = [];
  const m = mount(view(true), sent);
  m.update(receiver());
  await flush();
  (m.q(".handoff-note") as HTMLInputElement).value = "taking it";
  (m.q("[data-action=accept-handoff]") as HTMLButtonElement).click();
  await flush();
  expect(sent).toEqual(["accept CASE-2 taking it"]);
  (m.q("[data-action=decline-handoff]") as HTMLButtonElement).click();
  await flush();
  expect(sent[1]).toBe("decline CASE-2 ");
  expect(m.q(".load-error")!.textContent).toBe("the seat is not yours");
});

test("what the case shows holds ids, edges, loops and statuses and no content", async () => {
  const m = mount(view(true));
  m.update(receiver());
  await flush();
  expect(m.el.textContent).not.toContain("a".repeat(64));
});

test("a case a trigger fired shows its recurrence link in words, with the previous case to open", async () => {
  const m = mount({ links: [], problems: [], awaiting: null });
  const b = new EntryBuilder("CASE-2");
  b.add("case.created", { id: "CASE-2", title: "T", asked: "Q?", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:AMBER" }, { actor: { kind: "system", id: "engine" } });
  b.add("trigger.fired", { id: "posture/weekly/2026-12-07T00:00:00.000Z", loop: "posture", trigger: "weekly", kind: "schedule", occurrence: "2026-12-07T00:00:00.000Z", at: "2026-12-07T09:00:00.000Z", mode: "wall", oncalendar: "weekly", previous: { case: "CASE-1", product_hash: "p" }, baseline: null, coalesced: 0 }, { actor: { kind: "system", id: "engine" } });
  const s = fold(b.entries);
  expect(s.skipped).toEqual([]);
  m.update(s);
  const li = m.q("li[data-link]")!;
  expect(li.dataset.edge).toBe("recurrence");
  expect(li.textContent).toContain("recurrence from");
  expect(li.textContent).toContain("CASE-1");
});

test("a publication held shows on the page, with no link at all", async () => {
  const m = mount({ links: [], awaiting: null, problems: [], held: ["publication 1 held: failed validation"] });
  const b = new EntryBuilder("CASE-1");
  b.add("case.created", { id: "CASE-1", title: "T", asked: "Q?", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" }, { actor: { kind: "human", id: "alex" } });
  m.update({ ...fold(b.entries), run: { ...fold(b.entries).run, failed_validation: { publication: 1, entry: 2, resumed_by: null, held: true } } });
  await flush();
  expect(m.el.hidden).toBe(false);
  expect(m.q(".links-held")!.textContent).toBe("Handoffs and triggers: publication 1 held: failed validation");
});
