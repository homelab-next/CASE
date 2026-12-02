// The world lake (slice 25, R1): the pristine lake stays in truth/, the world lake is a copy of it with the response rows absent, and applying the store's actions deletes the masked
// rows and brings back the response rows by rowid, writes the response_actions rows, and is idempotent, deterministic and equal to a rebuild from scratch. Hand-made setup folders; synthetic only.
import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "bun:test";
import { writeEffectTable } from "pivot/synth/effects/table";
import { ActionStore } from "../../src/core/actstore";
import type { ActionEntry } from "../../src/core/actstore";
import { ACTION_LIMITS } from "../../src/core/effects";
import { sha256Hex } from "../../src/core/hash";
import { enterAction, materialiseWorld, rebuildWorld, worldPaths, worldProblem } from "../../src/modules/effects-world";
import { effectTable, hourly, makeEffectSetup } from "../helpers/effect-world";

/** A store test with no case behind its sources (the source proof is the host's and is tested in actstore-source). */
const NO_CHECK = (): null => null;
const dirs: string[] = [];
const fresh = (): string => { const d = mkdtempSync(join(tmpdir(), "effects-world-")); dirs.push(d); makeEffectSetup(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const rowsOf = (file: string, table: string): { r: number; ts: string }[] => {
  const db = new Database(file, { readonly: true });
  try { return db.query(`SELECT rowid AS r, ts FROM ${table} ORDER BY rowid`).all() as { r: number; ts: string }[]; } finally { db.close(); }
};
const ids = (file: string, table: string): number[] => rowsOf(file, table).map((x) => x.r);
const SRC = (n: number): { case: string; seq: number; hash: string } => ({ case: "case-1", seq: n, hash: String(n).padStart(64, "a") });
const store = (d: string): ActionStore => ActionStore.open(join(d, "actions"), { synthetic: true, now: () => "2026-10-02T00:00:00.000Z" });
const rowsHash = (rows: unknown[]): string => sha256Hex(JSON.stringify(rows));
const iso = (i: number): string => hourly(i);

test("materialising the world moves nothing out of truth/, copies the pristine lake, and starts with the response rows absent and everything else there", () => {
  const d = fresh();
  materialiseWorld(d);
  const { base, world } = worldPaths(d);
  expect(existsSync(base)).toBe(true);
  expect(ids(world, "flows")).toEqual([...ids(base, "flows").filter((r) => r < 100 || r > 104)]);
  expect(ids(world, "dns")).toEqual(ids(base, "dns"));
  expect(rowsOf(world, "response_actions")).toEqual([]);
  // the pristine lake is untouched, and doing it again changes nothing
  expect(ids(base, "flows")).toContain(100);
  const before = rowsHash(rowsOf(world, "flows"));
  materialiseWorld(d);
  expect(rowsHash(rowsOf(world, "flows"))).toBe(before);
});

test("an action hides the masked rows after its instant, shows the response rows, writes one response_actions row, and keeps every rowid", () => {
  const d = fresh();
  materialiseWorld(d);
  const s = store(d);
  const { entry } = enterAction(d, s, SRC(1), { kind: "isolate_host", target: "srv-01.example", at: iso(10), actor: "synth-person" }, NO_CHECK);
  const { base, world } = worldPaths(d);
  expect(entry.id).toBe("A-0001");
  // dns beat rows 1..48 (hour i at rowid i+1): hours 0..10 stay (rowids 1..11), later ones are gone
  expect(ids(world, "dns").filter((r) => r < 500)).toEqual(Array.from({ length: 11 }, (_, i) => i + 1));
  // the collateral flows 1..24 the same; the response rows (hours 30..34) are back at their own rowids; the background stays
  expect(ids(world, "flows")).toEqual([...Array.from({ length: 11 }, (_, i) => i + 1), 100, 101, 102, 103, 104, ...Array.from({ length: 20 }, (_, i) => 500 + i)]);
  expect(rowsOf(world, "flows").find((x) => x.r === 100)).toEqual(rowsOf(base, "flows").find((x) => x.r === 100));
  // the other account's beat is untouched
  expect(ids(world, "winsec").filter((r) => r < 500)).toEqual(ids(base, "winsec").filter((r) => r < 500));
  const db = new Database(world, { readonly: true });
  expect(db.query("SELECT ts, action, target, actor, ticket, result FROM response_actions").all()).toEqual([{ ts: iso(10), action: "isolate_host", target: "srv-01.example", actor: "synth-person", ticket: "A-0001", result: "accepted" }]);
  db.close();
  s.close();
});

test("a wrong target or a late action changes no beat; only its response_actions row appears", () => {
  const d = fresh();
  materialiseWorld(d);
  const s = store(d);
  const before = ids(worldPaths(d).world, "dns");
  enterAction(d, s, SRC(1), { kind: "isolate_host", target: "relay-01.example", at: iso(10), actor: "synth-person" }, NO_CHECK);
  enterAction(d, s, SRC(2), { kind: "isolate_host", target: "srv-01.example", at: "2026-10-03T00:00:00.000Z", actor: "synth-person" }, NO_CHECK);
  expect(ids(worldPaths(d).world, "dns")).toEqual(before);
  expect(rowsOf(worldPaths(d).world, "response_actions")).toHaveLength(2);
  s.close();
});

test("applying is idempotent, and the world equals a rebuild from scratch of the same actions in the same order", () => {
  const d = fresh();
  materialiseWorld(d);
  const s = store(d);
  enterAction(d, s, SRC(1), { kind: "disable_account", target: "alice", at: iso(5), actor: "synth-person" }, NO_CHECK);
  enterAction(d, s, SRC(2), { kind: "isolate_host", target: "srv-01.example", at: iso(12), actor: "synth-person" }, NO_CHECK);
  const actions = s.state.entries as ActionEntry[];
  const world = worldPaths(d).world;
  const once = [ids(world, "dns"), ids(world, "flows"), ids(world, "winsec")];
  rebuildWorld(d, s, () => null);
  rebuildWorld(d, s, () => null);
  expect([ids(world, "dns"), ids(world, "flows"), ids(world, "winsec")]).toEqual(once);
  expect(worldProblem(d, actions)).toBeNull();
  // a world that has drifted (a row put back, a row removed) is found, and reconcile mends it
  const db = new Database(world, { readwrite: true });
  db.run("DELETE FROM dns WHERE rowid = 3");
  db.close();
  expect(worldProblem(d, actions)).toContain("dns");
  rebuildWorld(d, s, () => null);
  expect(worldProblem(d, actions)).toBeNull();
  expect(ids(world, "dns")).toEqual(once[0]!);
  s.close();
});

test("a stop between entering and applying is completed once by the reconcile; a stop inside the apply changes nothing and the apply can be redone", () => {
  const d = fresh();
  materialiseWorld(d);
  const s = store(d);
  const world = worldPaths(d).world;
  // the store has the entry, the world has not been touched (a crash between the two steps)
  s.enter(SRC(1), { kind: "isolate_host", target: "srv-01.example", at: iso(10), actor: "synth-person" });
  expect(ids(world, "dns")).toHaveLength(48 + 20);
  rebuildWorld(d, s, () => null);
  expect(ids(world, "dns").filter((r) => r < 500)).toHaveLength(11);
  rebuildWorld(d, s, () => null);
  expect(ids(world, "dns").filter((r) => r < 500)).toHaveLength(11);
  // a crash in the middle of the apply, after each step: nothing is half done
  for (const step of ["deleted", "restored", "recorded"]) {
    const e = fresh();
    materialiseWorld(e);
    const t = store(e);
    t.enter(SRC(1), { kind: "isolate_host", target: "srv-01.example", at: iso(10), actor: "synth-person" });
    const w = worldPaths(e).world;
    expect(() => rebuildWorld(e, t, () => null, undefined, (x) => { if (x === step) throw new Error("killed"); })).toThrow("killed");
    expect(ids(w, "dns")).toHaveLength(48 + 20);
    expect(rowsOf(w, "response_actions")).toEqual([]);
    rebuildWorld(e, t, () => null);
    expect(worldProblem(e, t.state.entries as ActionEntry[])).toBeNull();
    expect(ids(w, "dns").filter((r) => r < 500)).toHaveLength(11);
    t.close();
  }
  s.close();
});

test("a query in flight is unchanged: every query up to the action's instant returns the same rows before and after", () => {
  const d = fresh();
  materialiseWorld(d);
  const s = store(d);
  const world = worldPaths(d).world;
  const T = iso(10);
  const ask = (): string => {
    const db = new Database(world, { readonly: true });
    try { return rowsHash([...db.query("SELECT rowid AS r, ts FROM dns WHERE ts <= ? ORDER BY rowid").all(T), ...db.query("SELECT rowid AS r, ts FROM flows WHERE ts <= ? ORDER BY rowid").all(T)]); } finally { db.close(); }
  };
  const count = (): number => { const db = new Database(world, { readonly: true }); try { return (db.query("SELECT count(*) AS n FROM dns").get() as { n: number }).n; } finally { db.close(); } };
  const before = [ask(), count()];
  enterAction(d, s, SRC(1), { kind: "isolate_host", target: "srv-01.example", at: T, actor: "synth-person" }, NO_CHECK);
  expect(ask()).toBe(before[0] as string);
  // while a count over a later window does change (the effect is visible only in later simulated time)
  expect(count()).toBeLessThan(before[1] as number);
  s.close();
});

test("an action that would change more rows of the world than the limit is refused and nothing is entered; exactly the limit is taken; the limit is 5000", () => {
  expect(ACTION_LIMITS.world_rows_per_action).toBe(5000);
  // the effect table's own file cap (256 KiB) holds fewer than 5000 rows, so the limit is a parameter here: this action changes 37 + 13 + 5 rows
  for (const [limit, ok] of [[55, true], [54, false]] as const) {
    const d = fresh();
    materialiseWorld(d);
    const s = store(d);
    const run = (): unknown => enterAction(d, s, SRC(1), { kind: "isolate_host", target: "srv-01.example", at: iso(10), actor: "synth-person" }, NO_CHECK, { limit });
    if (ok) expect(run()).toMatchObject({ fresh: true });
    else { expect(run).toThrow("55 rows"); expect(s.state.entries).toHaveLength(0); expect(ids(worldPaths(d).world, "dns")).toHaveLength(48 + 20); }
    s.close();
  }
});

test("an effect table that does not read (a damaged file) stops the apply with a sentence and changes nothing", () => {
  const d = fresh();
  materialiseWorld(d);
  const s = store(d);
  writeFileSync(join(d, "truth", "effects.json"), writeEffectTable(effectTable()).slice(0, 40));
  expect(() => enterAction(d, s, SRC(1), { kind: "isolate_host", target: "srv-01.example", at: iso(10), actor: "synth-person" }, NO_CHECK)).toThrow("effect table");
  expect(s.state.entries).toHaveLength(0);
  s.close();
});
