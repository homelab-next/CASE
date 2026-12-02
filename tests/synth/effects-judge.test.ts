// Slice 25, task 5: the Judge reads a setup. From the effect table and the action store's RECORDED actions it answers a verification case (by its occurrence `<action id>/24h`) and a change case (by the case id),
// and `effects check` recomputes the world lake from the store and the table. Hand-made setup (invented names); the real world-lake writer makes the world.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { ActionStore } from "../../src/core/actstore";
import type { ActionEntry } from "../../src/core/actstore";
import { enterAction, materialiseWorld, worldPaths } from "../../src/modules/effects-world";
import { changeAnswer, effectsCheck, verificationAnswer } from "../../src/synth/effects-answer";
import { hourly, makeEffectSetup } from "../helpers/effect-world";

let tmp: string;
let n = 0;
beforeAll(() => { tmp = mkdtempSync(join(tmpdir(), "effects-judge-")); });
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
/** A store test with no case behind its sources. */
const NO_CHECK = (): null => null;
const SRC = (i: number) => ({ case: i === 1 ? "CASE-1" : "CASE-2", seq: 10 + i, hash: String(i).padStart(64, "a") });
function setup(): { dir: string; store: ActionStore } {
  const dir = join(tmp, `s${n++}`);
  makeEffectSetup(dir);
  materialiseWorld(dir);
  return { dir, store: ActionStore.open(join(dir, "actions"), { synthetic: true }) };
}
const entries = (s: ActionStore): ActionEntry[] => s.state.entries as ActionEntry[];
const ids = (p: { parts: { id: string }[] } | string): string[] => (typeof p === "string" ? [p] : p.parts.map((x) => x.id));

test("a verification case: the label is the pure rule over the recorded actions (one of two harm beats stopped is partial, with the collateral beat the host also cut)", () => {
  const { dir, store } = setup();
  enterAction(dir, store, SRC(1), { kind: "isolate_host", target: "srv-01.example", at: hourly(10), actor: "synth-person" }, NO_CHECK);
  const a = verificationAnswer(dir, entries(store), "A-0001/24h");
  expect(typeof a).not.toBe("string");
  const parts = (a as { parts: { id: string; truth?: unknown }[] }).parts;
  expect(parts.find((p) => p.id === "effect")).toMatchObject({ truth: "partial" });
  expect(parts.find((p) => p.id === "residual")).toMatchObject({ truth: [{ key: "alice" }] });
  store.close();
});

test("a verification case refuses an occurrence that is not <action id>/24h of an action in the store, in any other spelling", () => {
  const { dir, store } = setup();
  enterAction(dir, store, SRC(1), { kind: "isolate_host", target: "srv-01.example", at: hourly(10), actor: "synth-person" }, NO_CHECK);
  for (const bad of ["A-0009/24h", "A-0001/7d", "a-0001/24h", "A-0001/24h ", "A-1/24h", "A-0001", ""]) expect(typeof verificationAnswer(dir, entries(store), bad), bad).toBe("string");
  store.close();
});

test("a change case: the targets its own executed actions took are credited; a target in no stop clause is a false containment", () => {
  const { dir, store } = setup();
  enterAction(dir, store, SRC(1), { kind: "isolate_host", target: "srv-01.example", at: hourly(10), actor: "synth-person" }, NO_CHECK);
  expect(ids(changeAnswer(dir, entries(store), "CASE-1"))).toEqual(["contained"]);
  enterAction(dir, store, SRC(2), { kind: "isolate_host", target: "ws-01.example", at: hourly(11), actor: "synth-person" }, NO_CHECK);
  expect(ids(changeAnswer(dir, entries(store), "CASE-2"))).toEqual(["false-containment"]);
  expect(typeof changeAnswer(dir, entries(store), "CASE-7")).toBe("string");
  store.close();
});

test("effects check: counts only, clean for a world the store made; a drifted world is named", () => {
  const { dir, store } = setup();
  enterAction(dir, store, SRC(1), { kind: "isolate_host", target: "srv-01.example", at: hourly(10), actor: "synth-person" }, NO_CHECK);
  const ok = effectsCheck(dir, entries(store));
  expect(ok).toEqual({ ok: true, executed: 1, problem: null });
  const db = new Database(worldPaths(dir).world, { readwrite: true });
  db.run("DELETE FROM dns WHERE rowid = 3");
  db.close();
  const bad = effectsCheck(dir, entries(store));
  expect(bad.ok).toBe(false);
  expect(bad.problem).toContain("dns");
  store.close();
});
