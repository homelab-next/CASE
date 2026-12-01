// Slice 23, Task 3 (step 3): how a label travels. A case is made with labels, a loop's default and what it was handed (a link, a handoff, a card), never fewer than them (as for a marking),
// and a case with none is written exactly as before. A revised product never loses a label. Labels only: nothing here refuses a read.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor, Card } from "../../src/core/types";
import { Workbench } from "../../src/core/workbench";
import type { ChildLink, NewCase } from "../../src/core/workbench";
import { card as cardStub } from "../helpers/entries";

const person: Actor = { kind: "human", id: "analyst" };
const sample: NewCase = { title: "T", asked: "Q", why: "alert", starting: [{ type: "ip", value: "192.0.2.10" }], window: { from: null, to: null }, objective: null, marking: "TLP:AMBER" };
let dir: string;
let wb: Workbench;
const now = () => new Date(Date.parse("2026-11-27T09:00:00.000Z")).toISOString();
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "wb-compartments-")); wb = Workbench.open(join(dir, "wb"), { store: join(dir, "store"), now, onError: () => {} }); });
afterEach(() => { try { wb.close(); } catch { /* already closed */ } rmSync(dir, { recursive: true, force: true }); });

const link = (parent: string, over: Partial<ChildLink> = {}): ChildLink => ({ parent, run: "run-1", stage: "s", attempt: 1, loop: "investigation", input_hash: "c".repeat(64), depth: 1, floor: "TLP:AMBER", ...over });
const note = (over: Partial<Card> = {}): Card => cardStub("x", { marking: "TLP:AMBER", kind: "note", made_by: "system", columns: [], column_types: [], rows: [], row_count: 0, coverage: null, from: { case: "CASE-1", loop: "l", run: "run-1", card: "c1", head: "d".repeat(64) }, ...over });

test("a case is made with labels, recorded in case.created and its meta; with none it is exactly what it always was", () => {
  const s = wb.createCase({ ...sample, compartments: ["insider"] }, person, { loop: "investigation" });
  expect(s.state.meta?.compartments).toEqual(["insider"]);
  expect((s.entries(0, 1)[0]!.payload as Record<string, unknown>).compartments).toEqual(["insider"]);
  const plain = wb.createCase(sample, person, { loop: "investigation" });
  expect(Object.keys(plain.entries(0, 1)[0]!.payload as object)).not.toContain("compartments");
  const none = wb.createCase({ ...sample, compartments: [] }, person, { loop: "investigation" });
  expect(Object.keys(none.entries(0, 1)[0]!.payload as object)).not.toContain("compartments");
});

test("a bad list is refused before anything is written", () => {
  for (const bad of [["bogus"], ["privileged-legal", "insider"], ["insider", "insider"]]) {
    expect(() => wb.createCase({ ...sample, compartments: bad as never }, person, { loop: "investigation" }), JSON.stringify(bad)).toThrow(TypeError);
  }
  expect(wb.listCases()).toHaveLength(0);
});

test("a loop's labels are a floor for every case made on it, joined to the case's own; a loop with none changes nothing", () => {
  wb.loopLabels = (id) => (id === "insider-loop" ? ["insider"] : []);
  const a = wb.createCase(sample, person, { loop: "insider-loop" });
  expect(a.state.meta?.compartments).toEqual(["insider"]);
  const b = wb.createCase({ ...sample, compartments: ["privileged-legal"] }, person, { loop: "insider-loop" });
  expect(b.state.meta?.compartments).toEqual(["insider", "privileged-legal"]);
  const c = wb.createCase(sample, person, { default_loop: "insider-loop" });
  expect(c.state.meta?.compartments).toEqual(["insider"]);
  const d = wb.createCase(sample, person, { loop: "investigation" });
  expect(d.state.meta?.compartments).toBeUndefined();
});

test("a child is made with at least its link's labels and those of each card it is given; a link is recorded with its list", () => {
  const parent = wb.createCase({ ...sample, compartments: ["insider"] }, person, { loop: "triage" });
  const l = link(parent.id, { compartments: ["insider"] });
  expect(() => wb.createCase(sample, { kind: "system", id: "engine" }, { loop: "investigation", link: l }), "no labels on the child").toThrow(/carries at least its link's labels/);
  const child = wb.createCase({ ...sample, compartments: ["insider", "privileged-legal"] }, { kind: "system", id: "engine" }, { loop: "investigation", link: l });
  expect(child.state.loop.parent?.compartments).toEqual(["insider"]);
  expect(() => wb.createCase({ ...sample, compartments: ["insider"] }, { kind: "system", id: "engine" }, { loop: "investigation", link: link(parent.id), cards: [note({ compartments: ["privileged-legal"] })] }), "a card's labels").toThrow(/labels of each card/);
  const ok = wb.createCase({ ...sample, compartments: ["insider", "privileged-legal"] }, { kind: "system", id: "engine" }, { loop: "investigation", link: link(parent.id), cards: [note({ compartments: ["privileged-legal"] })] });
  expect(Object.values(ok.state.cards)[0]!.compartments).toEqual(["privileged-legal"]);
  // a link with a bad list is no link
  expect(() => wb.createCase(sample, { kind: "system", id: "engine" }, { loop: "investigation", link: link(parent.id, { compartments: ["bogus"] as never }) })).toThrow(TypeError);
});

test("a case made by a handoff carries at least the labels it was handed", () => {
  const handoff = { floor: "TLP:AMBER" as const, compartments: ["insider" as const], delivered_text: "{}", build: () => { throw new Error("not reached"); } };
  expect(() => wb.createCase(sample, { kind: "system", id: "engine" }, { loop: "investigation", handoff } as never)).toThrow(/labels it was handed/);
});
