// Slice 21, Task 4 (C7): the carrier of a per-controls child's register subject. A fan-out per controls hands each child its item `{ control, entities }` in the child's
// `handoff.received` (an optional field `item`, shape-checked in the fold's guard, absent from every other handoff), and the register gate reads its subject from it. verify binds
// it to what the sender recorded: the sender's own `handoff.made` inputs blob names the item the input hash covers; a receiver whose item differs is flagged though every hash
// of its own ledger is recomputed and intact. Synthetic values only.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { isReceived } from "../../src/core/handoff";
import { sha256Hex } from "../../src/core/hash";
import { handoffRule } from "../../src/core/org";
import type { Actor, Product } from "../../src/core/types";
import { verifyHandoffs } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import type { NewCase } from "../../src/core/workbench";
import { makeHandoff } from "../../src/pipeline/handoffs";
import { subjectOf } from "../../src/pipeline/registers";

const person: Actor = { kind: "human", id: "alex" };
const sample: NewCase = { title: "Controls", asked: "Which controls deviate?", why: "weekly", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" };
const product = { objective: "o", question: "q", marking: "TLP:AMBER", summary: "s", key_findings: [], gaps_and_limits: "g", alternatives: "a", assessment: "x", sources: [], assumptions: [], change: "" } as unknown as Product;
const hash = sha256Hex(canonical(product as unknown as Json));
const ITEM = { control: "c-patched", entities: ["host-a.example", "host-b.example"] };

let dir: string;
let wb: Workbench;
let tick: number;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "handoff-item-")); tick = 0; wb = Workbench.open(join(dir, "wb"), { store: join(dir, "store"), now: () => new Date(Date.UTC(2026, 10, 30, 9, 0, tick++)).toISOString(), synthetic: true }); });
afterEach(() => { try { wb.close(); } catch { /* closed */ } rmSync(dir, { recursive: true, force: true }); });
const rule = () => { const r = handoffRule({ seats: ["security-manager"], sod: ["not-requester"] }, null, "control-assessment", "exception-request"); if (r === null || "problem" in r) throw new Error("rule"); return r; };
const decl = (per: "controls" | "entities" | null) => ({ id: "exception-request", edge: "request" as const, loop: "exception-review", ...(per === null ? {} : { fan_out: { per, cap: 6 } }) });
const hand = (per: "controls" | "entities" | null, item: Json | null) => {
  const s = wb.createCase(sample, person, { loop: "control-assessment" });
  const made = makeHandoff({ sender: s.id, state: wb.session(s.id).state, run: "run-1", stage: "publish", product, draft: { hash, n: 1 }, slot: 0, item, inputs: { question: "q" }, requested_by: { person: "alex" }, to: null, decl: decl(per), rule: rule() });
  wb.handOff(s.id, made, { input: { ...sample, marking: "TLP:AMBER" }, loop: "exception-review" });
  return { sender: s.id, receiver: wb.session("CASE-2").state.handoffs!.received!, made };
};

test("a fan-out per controls hands the child its item; every other handoff carries none, so every earlier payload is as it was", () => {
  const { receiver, made } = hand("controls", ITEM);
  expect(receiver.item).toEqual(ITEM);
  expect(made.received({ blob: "b", bytes: 1 })!.item).toEqual(ITEM);
  const other = made.received({ blob: "b", bytes: 1 })!;
  expect(Object.keys(other)).toContain("item");
  const plain = makeHandoff({ sender: "CASE-1", state: wb.session("CASE-1").state, run: "run-1", stage: "publish", product, draft: { hash, n: 1 }, slot: 0, item: ITEM, inputs: {}, requested_by: { person: "alex" }, to: null, decl: decl("entities"), rule: rule() });
  expect(Object.keys(plain.received({ blob: "b", bytes: 1 })!)).not.toContain("item");
  const none = makeHandoff({ sender: "CASE-1", state: wb.session("CASE-1").state, run: "run-1", stage: "publish", product, draft: { hash, n: 1 }, slot: 0, item: null, inputs: {}, requested_by: { person: "alex" }, to: null, decl: decl(null), rule: rule() });
  expect(Object.keys(none.received({ blob: "b", bytes: 1 })!)).not.toContain("item");
});

test("the guard checks the item's whole shape: a control id, 1 to 16 entities of at most 200 characters, and nothing else", () => {
  const { made } = hand("controls", ITEM);
  const base = made.received({ blob: "b", bytes: 1 })! as unknown as Record<string, unknown>;
  expect(isReceived(base)).toBe(true);
  const bad: unknown[] = [
    "c-patched", null, [], {}, { control: "c-patched" }, { entities: ["a"] }, { control: "C Patched", entities: ["a"] }, { control: "c-patched", entities: [] },
    { control: "c-patched", entities: [1] }, { control: "c-patched", entities: ["a", "a"] }, { control: "c-patched", entities: ["x".repeat(201)] },
    { control: "c-patched", entities: Array.from({ length: 17 }, (_, i) => `h${i}`) }, { ...ITEM, extra: 1 },
  ];
  for (const item of bad) expect({ item, ok: isReceived({ ...base, item }) }).toEqual({ item, ok: false });
  // at the cap: 16 entities of 200 characters
  expect(isReceived({ ...base, item: { control: "c-patched", entities: Array.from({ length: 16 }, (_, i) => `${String(i).padStart(2, "0")}${"x".repeat(198)}`) } })).toBe(true);
});

test("the receiver's state holds the item, and the register gate reads its subject from it, ahead of anything else", () => {
  hand("controls", ITEM);
  const s = wb.session("CASE-2");
  expect(s.state.handoffs!.received!.item).toEqual(ITEM);
  expect(subjectOf(s.state, s.blobs)).toEqual(ITEM);
});

test("verify binds the receiver's item to the sender's recorded inputs: the honest pair matches", () => {
  hand("controls", ITEM);
  wb.close();
  expect(verifyHandoffs(join(dir, "wb", "cases", "CASE-2"), join(dir, "wb", "cases"), null).links.map((l) => `${l.direction}:${l.status}`)).toEqual(["in:matches"]);
});

test("a receiver whose item is not the one its sender's inputs hold is flagged, though its own chain is intact", () => {
  const sender = wb.createCase(sample, person, { loop: "control-assessment" });
  const made = makeHandoff({ sender: sender.id, state: wb.session(sender.id).state, run: "run-1", stage: "publish", product, draft: { hash, n: 1 }, slot: 0, item: ITEM, inputs: { question: "q" }, requested_by: { person: "alex" }, to: null, decl: decl("controls"), rule: rule() });
  // the receiver is made first, with the same ids and hashes as the honest one and another item; the sender then names it (a retry adopts a receiver by its link identity)
  const lie = { control: "c-patched", entities: ["host-z.example"] };
  wb.createCase({ ...sample, marking: "TLP:AMBER" }, { kind: "system", id: "engine" }, {
    loop: "exception-review", handoff: { floor: made.floor, delivered_text: made.delivered_text, build: (delivered) => ({ ...made.received(delivered)!, item: lie }) },
  });
  wb.handOff(sender.id, made, { input: { ...sample, marking: "TLP:AMBER" }, loop: "exception-review" });
  wb.close();
  const r = verifyHandoffs(join(dir, "wb", "cases", "CASE-2"), join(dir, "wb", "cases"), null);
  expect(r.links.map((l) => `${l.direction}:${l.status}`)).toEqual(["in:product_differs"]);
  expect(r.ok).toBe(false);
});
