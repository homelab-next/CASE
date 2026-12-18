import { afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { fold } from "../../src/core/state";
import { TACTICS, techniqueOf } from "../../src/core/attack";
import { matrixOf, UNLISTED } from "../../src/web/attackmodel";
import { makeAttack } from "../../src/web/lenses/attack";
import { CaseStore } from "../../src/web/store";
import { EntryBuilder, card } from "../helpers/entries";
import { page, testUi } from "../helpers/dom";
import type { Page } from "../helpers/dom";

const agent = { kind: "agent", id: "assistant", stage: "s", profile: "p", model: "m", effort: null, where: "machine" } as const;
function build(): EntryBuilder {
  const b = new EntryBuilder("CASE-1");
  b.add("case.created", { id: "CASE-1", title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:AMBER" });
  for (const id of ["c1", "c2", "c3"]) b.add("card.created", { card: card(id) });
  return b;
}
const tag = (b: EntryBuilder, c: string, technique: string, v = "20.1"): void => { b.add("card.tagged", { card: c, technique, attack_version: v, by: "alex" }); };
const propose = (b: EntryBuilder, id: string, c: string, technique: string): void => {
  b.add("proposal.created", { proposal: { id, kind: "technique_tag", title: "t", by: "assistant", card: c, technique, attack_version: "20.1", why: "shown" } }, { actor: agent });
};
const cellsIn = (cols: ReturnType<typeof matrixOf>, tactic: string) => cols.find((c) => c.id === tactic)!.cells;

test("the matrix has a column for every tactic in the data, in order, and empty ones stay", () => {
  const cols = matrixOf(fold(build().entries));
  expect(cols.map((c) => c.id)).toEqual(TACTICS.map((t) => t.shortname));
  expect(cols.every((c) => c.cells.length === 0)).toBe(true);
});

test("a technique of several tactics is under each of them, and a card counts once for a technique", () => {
  const b = build();
  tag(b, "c1", "T1078"); tag(b, "c2", "T1078"); tag(b, "c1", "T1078"); tag(b, "c3", "T1059");
  const cols = matrixOf(fold(b.entries));
  const t = techniqueOf("T1078")!;
  expect(t.tactics.length).toBeGreaterThan(1);
  for (const tactic of t.tactics) expect(cellsIn(cols, tactic).find((c) => c.id === "T1078")).toMatchObject({ cards: ["c1", "c2"], proposed: [] });
  for (const col of cols) if (!t.tactics.includes(col.id)) expect(col.cells.find((c) => c.id === "T1078")).toBeUndefined();
  expect(cols.filter((c) => c.cells.some((x) => x.id === "T1059")).map((c) => c.id)).toEqual(techniqueOf("T1059")!.tactics);
});

test("a technique with only suggestions is a cell with no cards and the suggestions counted; accepting makes it solid", () => {
  const b = build();
  propose(b, "p1", "c1", "T1566"); propose(b, "p2", "c2", "T1566");
  const first = techniqueOf("T1566")!.tactics[0]!;
  expect(cellsIn(matrixOf(fold(b.entries)), first)).toMatchObject([{ id: "T1566", cards: [], proposed: ["c1", "c2"] }]);
  b.add("card.tagged", { card: "c1", technique: "T1566", attack_version: "20.1", by: "assistant", proposal: "p1" });
  b.add("proposal.accepted", { proposal: "p1", budget: null });
  expect(cellsIn(matrixOf(fold(b.entries)), first)).toMatchObject([{ id: "T1566", cards: ["c1"], proposed: ["c2"] }]);
});

test("discarded cards and rejected suggestions are not in the matrix, and a tag against an id this release lacks is shown apart, not dropped", () => {
  const b = build();
  tag(b, "c1", "T1078"); tag(b, "c2", "T0001"); propose(b, "p1", "c3", "T1059");
  b.add("proposal.rejected", { proposal: "p1", reason: "no" });
  b.add("card.discarded", { card: "c1" });
  const cols = matrixOf(fold(b.entries));
  expect(cols.flatMap((c) => c.cells).filter((c) => c.id !== "T0001")).toEqual([]);
  expect(cols.at(-1)).toMatchObject({ id: UNLISTED, cells: [{ id: "T0001", cards: ["c2"], other_release: true }] });
});

test("a deprecated or revoked technique already tagged is drawn struck", () => {
  const b = build();
  tag(b, "c1", "T1002");
  const cell = matrixOf(fold(b.entries)).flatMap((c) => c.cells)[0]!;
  expect(cell).toMatchObject({ id: "T1002", struck: true });
});

const win = new Window({ url: "http://127.0.0.1:1/" });
afterEach(() => { win.document.body.innerHTML = ""; });
function lens(b: EntryBuilder) {
  const store = new CaseStore("CASE-1");
  for (const e of b.entries) store.push(e);
  const calls: unknown[][] = [];
  const nav = new Proxy({}, { get: (_t, name) => (...a: unknown[]) => { calls.push([name as string, ...a]); } }) as never;
  const v = makeAttack(testUi(win, {}), { store, nav }, null);
  win.document.body.append(v.el as never);
  v.update();
  const q = (sel: string) => v.el.querySelector(sel) as HTMLElement;
  const click = (el: Element): void => { el.dispatchEvent(new win.Event("click", { bubbles: true }) as never); };
  return { v, calls, q, all: (sel: string) => [...v.el.querySelectorAll(sel)] as HTMLElement[], click };
}

test("the lens draws every tactic as a column, empty ones thin, says what it shows, and never says attack path as a claim", () => {
  const b = build(); tag(b, "c1", "T1078");
  const l = lens(b);
  expect(l.all(".attack-col").length).toBe(TACTICS.length);
  expect(l.all(".attack-col.thin").length).toBe(TACTICS.length - techniqueOf("T1078")!.tactics.length);
  expect(l.v.el.textContent).toContain("Techniques with evidence in this case");
  expect(l.v.el.textContent).toContain("not an attack path");
  expect(l.v.el.textContent).not.toMatch(/the attack path|attack path is/i);
});

test("solid and dashed cells differ, a click lists the cards, and a card there selects it", () => {
  const b = build(); tag(b, "c1", "T1078"); tag(b, "c2", "T1078"); propose(b, "p1", "c3", "T1566");
  const l = lens(b);
  const solid = l.all("[data-technique=T1078]");
  expect(solid.length).toBe(techniqueOf("T1078")!.tactics.length);
  expect(solid[0]!.dataset.state).toBe("accepted");
  expect(solid[0]!.classList.contains("proposed")).toBe(false);
  expect(solid[0]!.querySelector(".tcount")!.textContent).toBe("2");
  const dashed = l.q("[data-technique=T1566]");
  expect(dashed.dataset.state).toBe("proposed");
  expect(dashed.classList.contains("proposed")).toBe(true);
  expect(dashed.querySelector(".tcount")!.textContent).toBe("1");
  l.click(solid[0]!);
  expect(l.all(".attack-cards .card-chip").map((x) => x.textContent)).toEqual(["c1", "c2"]);
  l.click(l.q(".attack-cards .card-chip"));
  expect(l.calls).toEqual([["focusCard", "c1"]]);
  l.click(l.q("[data-technique=T1566]"));
  expect(l.q(".attack-cards").textContent).toContain("Suggested, not yet accepted");
  expect(l.q(".attack-cards .card-chip").classList.contains("proposed")).toBe(true);
});

test("the lens is read-only: it has no tag, accept or reject control", () => {
  const b = build(); tag(b, "c1", "T1078"); propose(b, "p1", "c3", "T1566");
  const l = lens(b);
  expect(l.all("input, select, textarea, [data-action]").length).toBe(0);
});

let p: Page | null = null;
afterEach(async () => { await p?.close(); p = null; });

test("in the page the ATT&CK lens opens on its key, and a card shows its chips; a suggestion is dashed with Accept and Reject; the page asks nothing outside", async () => {
  p = await page();
  const id = await p.s.newCase();
  await p.s.toPublishGate(id);
  const c = p.s.app.hub.read(id).state.incoming[0]!;
  expect((await p.s.command(id, "tag", { card: c, technique: "T1078" })).status).toBe(200);
  const other = p.s.app.hub.read(id).state.incoming[1]!;
  p.s.app.hub.read(id).commit((_st, ids) => [{ type: "proposal.created", actor: agent, payload: { proposal: { id: ids.next("proposal"), kind: "technique_tag", title: "t", by: "assistant", card: other, technique: "T1566", attack_version: "20.1", why: "shown" } } }]);
  await p.s.app.hub.idle();
  p.win.location.hash = `#/case/${id}`;
  await p.settle();
  expect(p.q(".shelf [data-lens=attack]").textContent).toBe("ATT&CK Y");
  p.q(".workarea").focus();
  p.press("y");
  await p.settle();
  expect(p.q(".lens-attack [data-technique=T1078]").textContent).toContain("Valid Accounts");
  expect(p.q(".lens-attack [data-technique=T1566]").classList.contains("proposed")).toBe(true);
  const chip = p.q(`[data-card=${c}] .chip.technique[data-technique=T1078]`);
  expect(chip.textContent).toContain("Valid Accounts");
  const dashed = p.q(`[data-card=${other}] .chip.technique.proposed`);
  expect(dashed.querySelector("[data-action=accept-tag]")).not.toBeNull();
  expect(dashed.querySelector("[data-action=reject-tag]")).not.toBeNull();
  (dashed.querySelector("[data-action=accept-tag]") as HTMLElement).click();
  await p.settle();
  expect(p.s.app.hub.read(id).state.cards[other]!.techniques!.map((t) => t.technique)).toEqual(["T1566"]);
  // a person tags from the open card: search by name, click the match
  const third = p.s.app.hub.read(id).state.incoming[2]!;
  p.q(`[data-card=${third}]`).click();
  await p.settle();
  const box = p.q(`[data-card=${third}] .tech-search input`) as HTMLInputElement;
  box.value = "phishing";
  box.dispatchEvent(new p.win.Event("input", { bubbles: true }) as never);
  const found = p.all(`[data-card=${third}] .tech-results [data-action=tag]`);
  expect(found.length).toBeGreaterThan(0);
  expect(found.map((x) => x.dataset.technique)).toContain("T1566");
  (p.q(`[data-card=${third}] .tech-results [data-technique=T1566]`) as HTMLElement).click();
  await p.settle();
  expect(p.s.app.hub.read(id).state.cards[third]!.techniques!.map((t) => t.technique)).toEqual(["T1566"]);
  expect(p.s.app.hub.read(id).state.skipped).toEqual([]);
});
