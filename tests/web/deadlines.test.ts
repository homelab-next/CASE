// Slice 20, Task 3 Part B: a deadline's due time and state as plain text in the case's Links section: open (with the time left on a wall clock), met, or lapsed.
import { afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { fold } from "../../src/core/state";
import { makeLinks } from "../../src/web/views/links";
import { testUi } from "../helpers/dom";
import { EntryBuilder } from "../helpers/entries";

let win: Window | null = null;
afterEach(() => { win?.close(); win = null; });
const ENGINE = { kind: "system", id: "engine" } as const;

function state(extra: (b: EntryBuilder) => void, due: string) {
  const b = new EntryBuilder("CASE-1");
  b.add("case.created", { id: "CASE-1", title: "T", asked: "Q?", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" }, { actor: ENGINE });
  b.add("deadline.started", { id: "report-due", due, started_by: { kind: "signed", seq: 1 } }, { actor: ENGINE });
  extra(b);
  const s = fold(b.entries);
  expect(s.skipped).toEqual([]);
  return s;
}
function mount() {
  win = new Window({ url: "http://127.0.0.1:1/" });
  const ui = testUi(win, { api: { links: async () => ({ links: [], problems: [], awaiting: null }) } as never });
  const panel = makeLinks(ui, "CASE-1", () => {});
  win.document.body.append(panel.el as never);
  return panel;
}

test("an open deadline shows its due time and the time left; met and lapsed say so; no deadline, no section", () => {
  const far = new Date(Date.now() + 5 * 3_600_000 + 60_000).toISOString();
  const m = mount();
  m.update(state(() => {}, far));
  const li = m.el.querySelector("li[data-deadline]") as HTMLElement;
  expect(m.el.hidden).toBe(false);
  expect(li.dataset.deadline).toBe("report-due");
  expect(li.textContent).toContain(`Deadline report-due: due ${far}`);
  expect(li.textContent).toMatch(/about 5 hours left/);
  m.update(state((b) => b.add("deadline.met", { id: "report-due", draft_hash: "h" }, { actor: ENGINE }), far));
  expect((m.el.querySelector("li[data-deadline]") as HTMLElement).textContent).toContain("met");
  m.update(state((b) => b.add("deadline.lapsed", { id: "report-due", at: far }, { actor: ENGINE }), far));
  expect((m.el.querySelector("li[data-deadline]") as HTMLElement).textContent).toContain("lapsed");
  const plain = new EntryBuilder("CASE-1");
  plain.add("case.created", { id: "CASE-1", title: "T", asked: "Q?", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" }, { actor: ENGINE });
  m.update(fold(plain.entries));
  expect(m.el.hidden).toBe(true);
});

test("a deadline already past on the wall clock and not met says it is past due, as text", () => {
  const m = mount();
  m.update(state(() => {}, "2020-01-01T00:00:00.000Z"));
  expect((m.el.querySelector("li[data-deadline]") as HTMLElement).textContent).toContain("past its due time");
});
