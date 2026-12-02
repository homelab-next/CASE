// Slice 25, fifth review (Codex), finding 1: the source proof is a function of a CHAIN-VERIFIED prefix. The execution's own hash matching the store is not enough: an earlier row (the loop's or the org's binding) edited in place with its
// recorded hash left stale, a row deleted (a seq gap), two rows swapped, or a stale prev link is a proof failure, in the live execute, in recovery (rebuildWorld, executionSourceProblem), in storedExecutionProblem and in verifyActions.
// Synthetic data only, in tmpdir().
import { Database } from "bun:sqlite";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "bun:test";
import { executionSourceProblem, storedExecutionProblem } from "../../src/core/action-proof";
import { ActionStore } from "../../src/core/actstore";
import { entriesOf } from "../../src/core/verify";
import { verifyActions } from "../../src/core/verify-actions";
import { materialiseWorld, rebuildWorld, worldProblem } from "../../src/modules/effects-world";
import { approveAction, executeAction, requestAction } from "../../src/pipeline/actions";
import { actionCase, analyst, colleague } from "../helpers/action-case";
import { HOSTS, makeEffectSetup } from "../helpers/effect-world";
import { NO_CHECK } from "../helpers/no-check";
import { executedSource } from "../helpers/sources";

const dirs: string[] = [];
afterAll(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const home = (): string => { const d = mkdtempSync(join(tmpdir(), "prefix-chain-")); dirs.push(d); return d; };
const START = "2026-10-01T20:00:00.000Z";

type Tamper = (db: Database, seqOf: (type: string) => number) => void;
const TAMPERS: Record<string, Tamper> = {
  // an earlier binding row edited in place: its recorded hash is stale
  "an edited loop.bound row, its hash left stale": (db, at) => { db.run("UPDATE entries SET ts = '2026-10-01T19:59:59.000Z' WHERE seq = ?", [at("loop.bound")]); },
  "an edited org binding row, its hash left stale": (db, at) => { db.run("UPDATE entries SET run = 'tampered' WHERE seq = ?", [at("org.bound") || at("run.started")]); },
  // a deleted middle row: a gap in the sequence
  "a deleted middle row (a seq gap)": (db, at) => { db.run("DELETE FROM entries WHERE seq = ?", [at("action.requested")]); },
  // two rows swapped: the order is not the chain's
  "two rows swapped": (db, at) => { const a = at("action.requested"); db.run("UPDATE entries SET seq = -1 WHERE seq = ?", [a]); db.run("UPDATE entries SET seq = ? WHERE seq = ?", [a, a + 1]); db.run("UPDATE entries SET seq = ? WHERE seq = -1", [a + 1]); },
  // a stale prev link
  "a stale prev link": (db, at) => { db.run("UPDATE entries SET prev_hash = ? WHERE seq = ?", ["f".repeat(64), at("action.requested")]); },
};

for (const [name, tamper] of Object.entries(TAMPERS)) {
  test(`${name}: the source proof, recovery and verify refuse it with a sentence, the world is unchanged`, async () => {
    const root = home();
    makeEffectSetup(root);
    materialiseWorld(root);
    const m = await executedSource(root, "CASE-1", "isolate_host", HOSTS[0]!, START);
    const copy = join(root, "copy");
    cpSync(m.dir, copy, { recursive: true });
    const at = (type: string): number => entriesOf(join(copy, "ledger.sqlite")).find((e) => e.type === type)?.seq ?? 0;
    const hit = at("action.requested");
    expect(hit).toBeGreaterThan(0);
    // the honest copy stands
    expect(executionSourceProblem(copy, m.src, m.req)).toBeNull();
    const db = new Database(join(copy, "ledger.sqlite"), { readwrite: true });
    try { tamper(db, at); } finally { db.close(); }
    const why = executionSourceProblem(copy, m.src, m.req);
    expect(why).not.toBeNull();
    expect(why).toContain("ledger chain");
    expect(storedExecutionProblem(copy, entriesOf(join(copy, "ledger.sqlite")), m.src.seq)).toContain("ledger chain");
    const rep = verifyActions(copy);
    expect(rep.problems.some((p) => p.includes("ledger chain"))).toBe(true);
    // recovery: a store entry whose source is the tampered case is not applied, and says why; the world is the pristine one
    const store = ActionStore.open(join(root, "actions"), { synthetic: true });
    try {
      store.enter(m.src, m.req, NO_CHECK);
      const said: string[] = [];
      rebuildWorld(root, store, (id) => (id === "CASE-1" ? copy : null), (s) => said.push(s));
      expect(said.length).toBe(1);
      expect(said[0]).toContain("ledger chain");
      expect(worldProblem(root, [])).toBeNull();
    } finally { store.close(); }
  }, 60_000);
}

test("the live execute refuses a case whose earlier row was edited in place with its hash left stale, and writes nothing", async () => {
  const root = home();
  const c = actionCase(root, "live", { start: START });
  const r = requestAction(c.session, c.host, c.deps, { actor: analyst, kind: "isolate_host", target: HOSTS[0]!, reason: "contain" });
  approveAction(c.session, c.host, c.deps, { actor: analyst, id: r.id, seat: "commander" });
  approveAction(c.session, c.host, c.deps, { actor: colleague, id: r.id, seat: "sysadmin" });
  const db = new Database(join(c.dir, "ledger.sqlite"), { readwrite: true });
  const lb = entriesOf(join(c.dir, "ledger.sqlite")).find((e) => e.type === "loop.bound")!.seq;
  try { db.run("UPDATE entries SET ts = '2026-10-01T19:59:59.000Z' WHERE seq = ?", [lb]); } finally { db.close(); }
  const head = c.ledger.head().seq;
  await expect(executeAction(c.session, c.host, c.deps, { actor: analyst, id: r.id })).rejects.toThrow("ledger chain");
  expect(c.ledger.head().seq).toBe(head);
  c.done();
}, 60_000);
