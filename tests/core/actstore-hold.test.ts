// Slice 25, fifth review (Codex), finding 2: an atomic() inside hold() is NESTED. Only the outermost transaction (the hold) promotes the in-memory state and only when its commit stands; a reader that is not inside an atomic sees the
// committed state until then; if the outer commit does not stand, memory equals disk. Synthetic data only, in tmpdir().
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "bun:test";
import { ActionStore } from "../../src/core/actstore";
import { NO_CHECK } from "../helpers/no-check";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const fresh = (): string => { const d = mkdtempSync(join(tmpdir(), "actstore-hold-")); dirs.push(d); return d; };
const hash = (n: number): string => String(n).padStart(64, "a");
const req = { kind: "isolate_host" as const, target: "host-1.example", at: "2026-10-02T09:00:01.000Z", actor: "synth-person" };

test("an atomic inside a hold is not promoted until the hold commits: a reader during the hold sees the committed state", async () => {
  const d = fresh();
  const s = ActionStore.open(join(d, "actions"), { synthetic: true });
  let seen = -1;
  await s.hold(async () => {
    s.atomic(() => { s.enter({ case: "case-1", seq: 1, hash: hash(1) }, req, NO_CHECK); });
    await Promise.resolve();
    seen = s.state.entries.length;
  });
  expect(seen).toBe(0);
  expect(s.state.entries).toHaveLength(1);
  const again = ActionStore.open(join(d, "actions"), { synthetic: true });
  expect(again.state).toEqual(s.state);
  again.close();
  s.close();
});

test("a hold whose outer transaction does not stand leaves memory equal to disk", async () => {
  const d = fresh();
  const s = ActionStore.open(join(d, "actions"), { synthetic: true });
  const head = s.head();
  await s.hold(async () => {
    s.atomic(() => { s.enter({ case: "case-1", seq: 1, hash: hash(1) }, req, NO_CHECK); });
    // the outer transaction is lost (what a failed commit leaves)
    (s as unknown as { ledger: { sql(t: string): unknown } }).ledger.sql("ROLLBACK");
  });
  expect(s.head()).toEqual(head);
  expect(s.state.entries).toEqual([]);
  expect(s.state.seq).toBe(head.seq);
  const again = ActionStore.open(join(d, "actions"), { synthetic: true });
  expect(again.state).toEqual(s.state);
  again.close();
  // and the store still works
  expect(s.enter({ case: "case-1", seq: 2, hash: hash(2) }, req, NO_CHECK).entry.id).toBe("A-0001");
  s.close();
});
