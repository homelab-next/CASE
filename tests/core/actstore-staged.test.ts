// Slice 25, fourth review (Codex), finding 3: what a transaction appends is STAGED. The in-memory state of the store, the ledger's subscribers and the world all see an entry only after the OUTER transaction commits; a rollback
// (the world's application throws inside `enter`) leaves the store unchanged on disk and in memory, and the next enter or sync is consistent without reopening. The ordinary ledger's hashes and delivery are unchanged.
import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ActionStore } from "../../src/core/actstore";
import { Ledger } from "../../src/core/ledger";
import { enterAction, materialiseWorld, worldPaths, worldProblem } from "../../src/modules/effects-world";
import { makeEffectSetup } from "../helpers/effect-world";
import { NO_CHECK } from "../helpers/no-check";
import { executedSource } from "../helpers/sources";

const dirs: string[] = [];
const fresh = (): string => { const d = mkdtempSync(join(tmpdir(), "actstore-staged-")); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const hash = (n: number): string => String(n).padStart(64, "a");
const at = (i: number): string => new Date(Date.parse("2026-10-02T09:00:00.000Z") + i * 1000).toISOString();
const req = (i: number) => ({ kind: "isolate_host" as const, target: `host-${i}.example`, at: at(i), actor: "synth-person" });
const SYS = { kind: "system", id: "engine" } as const;
const inp = (payload: object): never => ({ type: "action.opened", actor: SYS, payload }) as never;

test("an entry made inside a transaction that then rolls back is gone from the store in memory and on disk, and the next enter is the store's first", () => {
  const d = fresh();
  const s = ActionStore.open(join(d, "actions"), { synthetic: true });
  const head = s.head();
  expect(() => s.atomic(() => { s.enter({ case: "case-1", seq: 1, hash: hash(1) }, req(1), NO_CHECK); throw new Error("the world stopped"); })).toThrow("the world stopped");
  expect(s.head()).toEqual(head);
  expect(s.state.seq).toBe(head.seq);
  expect(s.state.entries).toEqual([]);
  expect(s.state.bySource).toEqual({});
  expect(s.entries()).toHaveLength(head.seq);
  // consistent without reopening: the next enter is action 1, and the store equals one opened fresh from the same file
  const done = s.enter({ case: "case-1", seq: 2, hash: hash(2) }, req(2), NO_CHECK);
  expect(done.entry.id).toBe("A-0001");
  const again = ActionStore.open(join(d, "actions"), { synthetic: true });
  expect(again.state).toEqual(s.state);
  expect(s.state.skipped).toEqual([]);
  again.close();
  s.close();
});

test("a world that cannot be applied inside enterAction leaves the store unchanged on disk and in memory, and a following enterAction works without reopening", async () => {
  const d = fresh();
  makeEffectSetup(d);
  materialiseWorld(d);
  const a = await executedSource(d, "CASE-1", "isolate_host", "srv-01.example", "2026-10-01T10:00:00.000Z");
  const b = await executedSource(d, "CASE-2", "disable_account", "alice", "2026-10-01T11:00:00.000Z");
  const s = ActionStore.open(join(d, "actions"), { synthetic: true });
  const head = s.head();
  const world = worldPaths(d).world;
  // break the world: the table the apply writes last is gone, so the apply throws after the entry was written
  const w = new Database(world, { readwrite: true });
  w.run("ALTER TABLE response_actions RENAME TO response_actions_gone");
  w.close();
  expect(() => enterAction(d, s, a.src, a.req, NO_CHECK)).toThrow();
  expect(s.head()).toEqual(head);
  expect(s.state.entries).toEqual([]);
  expect(s.state.seq).toBe(head.seq);
  expect(s.entries()).toHaveLength(head.seq);
  const mend = new Database(world, { readwrite: true });
  mend.run("ALTER TABLE response_actions_gone RENAME TO response_actions");
  mend.close();
  // no reopen: the next action is the store's first, the world equals a rebuild
  expect(enterAction(d, s, b.src, b.req, NO_CHECK).entry.id).toBe("A-0001");
  expect(worldProblem(d, s.state.entries)).toBeNull();
  const again = ActionStore.open(join(d, "actions"), { synthetic: true });
  expect(again.state).toEqual(s.state);
  again.close();
  s.close();
});

test("a ledger's subscribers hear an entry appended inside a transaction only after it commits, in order, once; a rollback tells them nothing", () => {
  const d = fresh();
  const l = Ledger.open(join(d, "l.sqlite"), "CASE-1");
  const heard: number[] = [];
  l.subscribe((e) => heard.push(e.seq));
  l.transaction(() => {
    l.append(inp({ synthetic: true }));
    l.appendMany([inp({ n: 2 }), inp({ n: 3 })]);
    expect(heard).toEqual([]);
  });
  expect(heard).toEqual([1, 2, 3]);
  expect(() => l.transaction(() => { l.append(inp({ n: 4 })); throw new Error("stop"); })).toThrow("stop");
  expect(heard).toEqual([1, 2, 3]);
  expect(l.head().seq).toBe(3);
  // a savepoint that rolls back inside a transaction that commits tells nothing of its entries
  l.transaction(() => {
    try { l.transaction(() => { l.append(inp({ n: 5 })); throw new Error("inner"); }); } catch { /* the inner step is undone */ }
    l.append(inp({ n: 6 }));
  });
  expect(heard).toEqual([1, 2, 3, 4]);
  l.close();
});

test("the ordinary ledger is unchanged: the same appends, in and out of a transaction, give the hashes they always gave", () => {
  const d = fresh();
  let t = 0;
  const l = Ledger.open(join(d, "l.sqlite"), "CASE-1", { now: () => new Date(Date.parse("2026-10-01T00:00:00.000Z") + 1000 * t++).toISOString() });
  l.append(inp({ synthetic: true }));
  l.transaction(() => { l.append(inp({ synthetic: true, n: 2 })); l.appendMany([inp({ n: 3 }), inp({ n: 4 })]); });
  expect(l.head()).toEqual({ seq: 4, hash: "01c3912411f4350ff2c2440056866dad05938c85f8a909cf005380b4dbecfe1b" });
  l.close();
});
