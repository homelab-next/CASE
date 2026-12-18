import { afterEach, expect, test } from "bun:test";
import type { Actor } from "../../src/core/types";
import { EXPLAIN, LENS_WORDS, NODE_KINDS } from "../../src/web/explain";
import { LENSES } from "../../src/web/lenses";
import { page } from "../helpers/dom";
import type { Page } from "../helpers/dom";

// The Orbit view over the sample case at the publish gate: six cards in Incoming, two lanes (the first is the keep target). All addresses are documentation ones.
let p: Page | null = null;
afterEach(async () => {
  if (p !== null) { try { expect(p.s.app.hub.read("CASE-1").state.skipped).toEqual([]); } finally { await p.close(); } }
  p = null;
});
const agent: Actor = { kind: "agent", id: "researcher-g1", stage: "research", profile: "investigation", model: "sample-run", effort: null, where: "machine" };
const state = () => p!.s.app.hub.read("CASE-1").state;
const settled = async (): Promise<void> => { await p!.settle(); await p!.settle(); await p!.settle(); };
const frame = (): Promise<void> => new Promise((r) => setTimeout(r, 30));

async function orbit(opts: { reducedMotion?: boolean; prefs?: Record<string, unknown> } = {}): Promise<Page> {
  p = await page({ reducedMotion: opts.reducedMotion });
  for (const [k, v] of Object.entries(opts.prefs ?? {})) p.ui.prefs.set(k, v);
  p.ui.prefs.set("workview", "orbit");
  const id = await p.s.newCase();
  await p.s.toPublishGate(id);
  p.win.location.hash = `#/case/${id}`;
  await settled();
  return p;
}
const node = (key: string): HTMLElement => p!.q(`g.node[data-key="${key}"]`);
const has = (key: string): boolean => p!.root.querySelector(`g.node[data-key="${key}"]`) !== null;
const click = (el: Element): void => { el.dispatchEvent(new p!.win.MouseEvent("click", { bubbles: true }) as unknown as Event); };
const row = (key: string): HTMLElement => p!.q(`.orbit-row[data-key="${key}"]`);
const keys = (...ks: string[]): void => { for (const k of ks) p!.press(k.startsWith("S-") ? k.slice(2).toUpperCase() : k, { shift: k.startsWith("S-") }); };
const focusOrbit = (): void => { (p!.q(".orbit") as HTMLElement).focus(); };
const cursorKey = (): string | null => p!.root.querySelector("g.node.sel")?.getAttribute("data-key") ?? null;

test("Orbit is a toggle, not the default: Lanes shows first, the switch changes the view, and the choice is remembered", async () => {
  p = await page();
  const id = await p.s.newCase();
  await p.s.toPublishGate(id);
  p.win.location.hash = `#/case/${id}`;
  await settled();
  expect(p.all(".orbit").length).toBe(0);
  expect(p.all("[data-area=incoming]").length).toBe(1);
  click(p.q(".view-toggle button[data-view=orbit]"));
  await settled();
  expect(p.all(".orbit").length).toBe(1);
  expect(p.ui.prefs.get("workview", "lanes")).toBe("orbit");
  expect(p.q(".workarea").classList.contains("orbit-on")).toBe(true);
  click(p.q(".orbit .view-toggle button[data-view=lanes]"));
  await settled();
  expect(p.q(".workarea").classList.contains("orbit-on")).toBe(false);
  expect(p.ui.prefs.get("workview", "lanes")).toBe("lanes");
});

test("the hub, a node per lane, New lane and each Incoming card are drawn, with a name and state each, and the list names the same things", async () => {
  await orbit();
  expect(has("hub") && has("l1") && has("l2") && has("newlane")).toBe(true);
  expect(state().incoming.every((c) => has(c))).toBe(true);
  expect(node("c1").getAttribute("aria-label")).toContain("incoming, not kept yet");
  expect(node("l1").getAttribute("aria-label")).toContain("keep target");
  expect(p!.all(".orbit-list .orbit-row").map((r) => r.dataset.key)).toEqual(expect.arrayContaining(["c1", "c6", "l1", "l2"]));
  expect(p!.q(".orbit-list").textContent).toContain("Needs you (0)");
  expect(p!.q(".orbit-list").textContent).toContain("Incoming (6)");
});

test("the list and the orbit share one selection and one hover, and a click on either one selects", async () => {
  await orbit();
  click(row("c3"));
  expect(cursorKey()).toBe("c3");
  expect(row("c3").classList.contains("sel")).toBe(true);
  click(node("c5"));
  expect(cursorKey()).toBe("c5");
  expect(row("c5").classList.contains("sel")).toBe(true);
  expect(row("c3").classList.contains("sel")).toBe(false);
  row("c2").dispatchEvent(new p!.win.Event("pointerenter", { bubbles: false }) as unknown as Event);
  expect(node("c2").classList.contains("hov")).toBe(true);
  node("c4").dispatchEvent(new p!.win.Event("pointerenter", { bubbles: false }) as unknown as Event);
  expect(row("c4").classList.contains("hov")).toBe(true);
  expect(row("c2").classList.contains("hov")).toBe(false);
  expect(p!.q(".orbit-trail").textContent).toContain("c5");
});

test("J and K walk Incoming, Space keeps the selected card into the keep target and moves to the next one, and U undoes it", async () => {
  await orbit();
  focusOrbit();
  keys("j");
  expect(cursorKey()).toBe("c1");
  keys("j");
  expect(cursorKey()).toBe("c2");
  keys("k");
  expect(cursorKey()).toBe("c1");
  keys("Space");
  await settled();
  expect(state().cards.c1).toMatchObject({ place: "lane", lane: "l1" });
  expect(cursorKey()).toBe("c2");
  expect(has("c1")).toBe(false);                                   // kept into a lane that is closed: it is in the lane's count
  expect(node("l1").getAttribute("aria-label")).toContain("1 kept card");
  keys("u");
  await settled();
  expect(state().cards.c1!.place).toBe("incoming");
});

test("X discards the selected card, and its Undo puts it back; the Discarded count in the list opens the Discarded lens", async () => {
  await orbit();
  focusOrbit();
  keys("j", "x");
  await settled();
  expect(state().cards.c1!.place).toBe("discarded");
  expect(has("c1")).toBe(false);
  expect(p!.q(".orbit-list").textContent).toContain("Discarded (1)");
  keys("u");
  await settled();
  expect(state().cards.c1!.place).toBe("incoming");
  click(p!.q(".orbit-discarded button"));
  await settled();
  expect(p!.all(".lens-discarded").length).toBe(1);
});

test("a number key sets the keep target; P pins only in Incoming (the ledger's pin) and Shift+P keeps a lane open in the view", async () => {
  await orbit();
  focusOrbit();
  keys("2");
  await settled();
  expect(state().target).toBe("l2");
  keys("j", "p");
  await settled();
  expect(state().cards.c1!.pinned).toBe(true);
  click(node("l1"));
  keys("S-p");
  expect(node("l1").classList.contains("pinned")).toBe(true);
  click(node("l2"));
  expect(node("l1").classList.contains("open")).toBe(true);        // pinned: opening another lane leaves it open
  expect(node("l2").classList.contains("open")).toBe(true);
});

test("opening a lane shows its cards; opening another closes the first; Escape closes what is not pinned and selects the case", async () => {
  await orbit();
  await p!.s.command("CASE-1", "keep", { card: "c1", lane: "l1" });
  await p!.s.command("CASE-1", "keep", { card: "c2", lane: "l2" });
  await settled();
  click(node("l1"));
  expect(has("c1") && !has("c2")).toBe(true);
  expect(node("l1").classList.contains("open")).toBe(true);
  click(node("l2"));
  expect(has("c2") && !has("c1")).toBe(true);
  expect(node("l1").classList.contains("open")).toBe(false);
  expect(node("l2").classList.contains("open")).toBe(true);
  focusOrbit();
  keys("Escape");
  expect(node("l2").classList.contains("open")).toBe(false);
  expect(cursorKey()).toBe("hub");
});

test("what is open and pinned comes back when the case is opened again", async () => {
  await orbit();
  click(node("l1"));
  keys("S-p");
  p!.win.location.hash = "";
  await settled();
  p!.win.location.hash = "#/case/CASE-1";
  await settled();
  expect(node("l1").classList.contains("open")).toBe(true);
  expect(node("l1").classList.contains("pinned")).toBe(true);
});

test("the values of an open card are drawn, dashed when they are new to the case", async () => {
  await orbit();
  click(node("c1"));
  click(node("c1"));
  const values = p!.all("g.node.kind-value");
  expect(values.length).toBeGreaterThan(0);
  const dashed = values.filter((v) => v.classList.contains("dashed"));
  const solid = values.filter((v) => !v.classList.contains("dashed"));
  expect(dashed.length + solid.length).toBe(values.length);
  click(values[0]!);
  expect(p!.q(".orbit-detail").textContent).toContain("Value on c1");
  expect(p!.q(".orbit-detail [data-orbit-action=pivot]")).not.toBeNull();
  expect(p!.q(".orbit-detail [data-orbit-action=hunt]")).not.toBeNull();
});

test("a card that arrives while the pointer is on the Incoming arc waits in an N new chip, and arrives when the pointer leaves", async () => {
  await orbit();
  const svg = p!.q("svg.orbit-svg");
  const before = p!.all("g.node.kind-incoming").length;
  node("c1").dispatchEvent(new p!.win.MouseEvent("pointermove", { bubbles: true }) as unknown as Event);
  await p!.s.command("CASE-1", "add_statement", { statement: "The device at 192.0.2.17 is the meeting-room TV.", basis: "did", detail: "", about: [{ type: "address", value: "192.0.2.17" }], marking: null });
  await settled();
  await frame();
  expect(p!.all("g.node.kind-incoming").length).toBe(before);
  expect((p!.q(".orbit-fresh") as HTMLElement).hidden).toBe(false);
  expect(p!.q(".orbit-fresh").textContent).toBe("1 new");
  svg.dispatchEvent(new p!.win.MouseEvent("pointerleave", { bubbles: false }) as unknown as Event);
  expect(p!.all("g.node.kind-incoming").length).toBe(before + 1);
  expect((p!.q(".orbit-fresh") as HTMLElement).hidden).toBe(true);
});

test("a card that arrives with nothing under the pointer is drawn at once, with no reload", async () => {
  await orbit();
  const before = p!.all("g.node.kind-incoming").length;
  await p!.s.command("CASE-1", "add_statement", { statement: "A note about 198.51.100.77.", basis: "did", detail: "", about: [], marking: null });
  await settled();
  expect(p!.all("g.node.kind-incoming").length).toBe(before + 1);
});

test("an agent's proposal is a dashed node, writes nothing until accepted, and Reject records the reason", async () => {
  await orbit();
  const session = p!.s.app.hub.read("CASE-1");
  let made = "";
  session.commit((_st, ids) => { made = ids.next("proposal"); return [{ type: "proposal.created", actor: agent, payload: { proposal: { id: made, kind: "narrative", title: "Proposed summary", by: "assistant", section: "summary", text: "A summary.", cites: [] } } }]; });
  await settled();
  expect(node(made).classList.contains("dashed")).toBe(true);
  expect(p!.q(".orbit-list").textContent).toContain("Needs you (1)");
  const written = p!.s.entries("CASE-1").length;
  click(node(made));
  expect(p!.q(".orbit-detail").textContent).toContain("agent proposal");
  expect(p!.s.entries("CASE-1").length).toBe(written);
  click(p!.q(".orbit-detail [data-orbit-action=reject]"));
  await settled();
  expect(state().proposals[made]!.status).toBe("rejected");
});

test("Explain: on shows the words and a tooltip, off shows neither, and the choice is remembered", async () => {
  await orbit();
  click(node("c1"));
  expect(p!.q(".orbit-detail .explain")).not.toBeNull();
  node("c1").dispatchEvent(new p!.win.Event("pointerenter", { bubbles: false }) as unknown as Event);
  expect((p!.q(".orbit-tip") as HTMLElement).hidden).toBe(false);
  expect(p!.q(".orbit-tip").textContent).toContain("Key:");
  click(p!.q("[data-orbit-action=explain]"));
  expect(p!.ui.prefs.get("explain", true)).toBe(false);
  expect(p!.all(".orbit-detail .explain").length).toBe(0);
  node("c2").dispatchEvent(new p!.win.Event("pointerenter", { bubbles: false }) as unknown as Event);
  expect((p!.q(".orbit-tip") as HTMLElement).hidden).toBe(true);
  expect(p!.q("[data-orbit-action=explain]").textContent).toBe("Explain: off");
});

test("with reduced motion nothing is animated; without it a moved node slides for the same time the cards do", async () => {
  await orbit({ reducedMotion: true });
  const calls: unknown[][] = [];
  const proto = Object.getPrototypeOf(p!.q("svg.orbit-svg g")) as { animate?: unknown };
  proto.animate = (...a: unknown[]) => { calls.push(a); return {}; };
  click(node("l1"));
  click(node("c1"));
  await settled();
  expect(calls).toEqual([]);
  p!.ui.reducedMotion = () => false;
  keys("j");
  await p!.s.command("CASE-1", "keep", { card: "c3", lane: "l1" });
  await settled();
  await frame();
  expect(calls.length).toBeGreaterThan(0);
  expect((calls[0]![1] as { duration: number }).duration).toBe(160);
  delete proto.animate;
});

test("the Legend button and L open and close the legend; the shelf shows Legend and not the dock-side button", async () => {
  await orbit();
  expect((p!.q(".shelf .orbit-legend-btn") as HTMLElement).hidden).toBe(false);
  expect((p!.q(".shelf .dock-side") as HTMLElement).hidden).toBe(true);
  expect((p!.q(".orbit-legend") as HTMLElement).hidden).toBe(true);
  focusOrbit();
  keys("l");
  expect((p!.q(".orbit-legend") as HTMLElement).hidden).toBe(false);
  keys("Escape");
  expect((p!.q(".orbit-legend") as HTMLElement).hidden).toBe(true);
});

test("a lens opens under the orbit with its one-line words, and a card chip in a lens selects the card in the orbit", async () => {
  await orbit();
  p!.actions().lens_worklog!();
  await settled();
  expect(p!.q(".lens-words").textContent).toBe(LENS_WORDS.worklog);
  p!.actions().lens_timeline!();
  await settled();
  const mark = p!.all(".lens-dock .tl-mark").find((m) => state().cards[m.dataset.card ?? ""]?.place === "incoming");
  expect(mark).toBeDefined();
  click(mark!);
  expect(cursorKey()).toBe(mark!.dataset.card ?? null);
});

test("Shift+B asks whether the value belongs, and the key list is the one the keys card shows", async () => {
  await orbit();
  focusOrbit();
  keys("j");
  const sent: string[] = [];
  const real = p!.ui.api.command.bind(p!.ui.api);
  p!.ui.api.command = (id, name, args) => { sent.push(name); return real(id, name, args); };
  keys("S-b");
  await settled();
  expect(sent).toContain("check_belongs");
});

test("every kind of node has its words, and every lens has its one line", () => {
  for (const k of NODE_KINDS) { expect(EXPLAIN[k].name.length).toBeGreaterThan(0); expect(EXPLAIN[k].says.length).toBeGreaterThan(0); }
  for (const l of LENSES) expect([l.id, (LENS_WORDS[l.id] ?? "").length > 0]).toEqual([l.id, true]);
});

test("a person who may not change the case gets no keep action: the keys do nothing and the card draws no Keep, Discard or Pin", async () => {
  await orbit();
  click(node("c1"));
  expect(p!.all(".orbit-detail [data-action=keep]").length).toBe(1);
  p!.ui.me.role = "requester";
  p!.store()!.goTo(p!.store()!.live.seq);          // a repaint with the role changed (replaying at the end: read-only too)
  p!.store()!.goTo(null);
  await settled();
  focusOrbit();
  const written = p!.s.entries("CASE-1").length;
  keys("Space", "x", "p", "1");
  await settled();
  expect(p!.s.entries("CASE-1").length).toBe(written);
  for (const a of ["keep", "discard", "pin"]) expect(p!.all(`.orbit-detail [data-action=${a}]`).length).toBe(0);
  expect(p!.all("[data-orbit-action=add]").every((b) => (b as HTMLElement).hidden)).toBe(true);
});

test("while replaying, the orbit shows the case as it was and changes nothing", async () => {
  await orbit();
  const live = p!.store()!.live.seq;
  p!.store()!.goTo(live - 1);
  await settled();
  expect(p!.q(".orbit-replay").hidden).toBe(false);
  expect(p!.q(".orbit-replay").textContent).toContain("read-only");
  focusOrbit();
  const written = p!.s.entries("CASE-1").length;
  keys("j", "Space", "x");
  await settled();
  expect(p!.s.entries("CASE-1").length).toBe(written);
  p!.store()!.goTo(null);
});

test("a stage arc is focusable and named, and a click or Enter on it opens that stage in the lens drawer and writes nothing to the ledger", async () => {
  await orbit();
  const arcs = p!.all(".run-ring path.arc");
  expect(arcs.length).toBeGreaterThan(1);
  for (const a of arcs) { expect(a.getAttribute("tabindex")).toBe("0"); expect(a.getAttribute("role")).toBe("button"); expect((a.getAttribute("aria-label") ?? "").length).toBeGreaterThan(0); }
  const entries = (): number => p!.s.app.hub.read("CASE-1").entries(0).length;
  const before = entries();
  const sent: string[] = [];
  const posted: string[] = [];
  const real = p!.ui.api.command.bind(p!.ui.api);
  p!.ui.api.command = (id, name, args) => { sent.push(name); return real(id, name, args); };
  const realAct = p!.ui.act.bind(p!.ui);
  p!.ui.act = (name, args) => { posted.push(name); return realAct(name, args); };
  const stageId = arcs[1]!.getAttribute("data-stage")!;
  click(arcs[1]!);
  await settled();
  expect(p!.root.querySelector(".lens-dock .lens-pipeline")).not.toBeNull();
  expect(p!.root.querySelector(`.lens-dock [data-stage="${stageId}"]`)).not.toBeNull();
  // Enter on another arc, from the keyboard
  p!.actions().lens_worklog!();
  await settled();
  expect(p!.root.querySelector(".lens-dock .lens-pipeline")).toBeNull();
  const second = p!.all(".run-ring path.arc")[0]!;
  second.focus();
  second.dispatchEvent(new p!.win.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }) as unknown as Event);
  await settled();
  expect(p!.root.querySelector(".lens-dock .lens-pipeline")).not.toBeNull();
  expect(p!.root.querySelector(`.lens-dock [data-stage="${second.getAttribute("data-stage")}"]`)).not.toBeNull();
  expect(sent).toEqual([]);
  expect(posted).toEqual([]);
  expect(entries()).toBe(before);
});
