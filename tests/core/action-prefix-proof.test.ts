// Slice 25, fourth review (Codex), finding 1: the source proof has no gap between the check and the entry. The proof judges an execution ONLY from the case ledger's entries BEFORE its own sequence number, and the case ledger is
// append-only, so nothing appended later, by any process, can change an already recorded execution's verdict; and the case fold refuses an approval written after the execution (live: nothing written; read back: flagged and ignored).
// The interleaving test is two real processes: one has passed its source check and waits, the other appends a late approval of the same request to the case ledger, then the first enters the action. Synthetic data only, in tmpdir().
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "bun:test";
import { executionSourceProblem, storedExecutionProblem } from "../../src/core/action-proof";
import { ActionStore } from "../../src/core/actstore";
import { Ledger } from "../../src/core/ledger";
import { fold } from "../../src/core/state";
import { verifyActions, verifyActionStore } from "../../src/core/verify-actions";
import { materialiseWorld, rebuildWorld, worldProblem } from "../../src/modules/effects-world";
import { approveAction, executeAction, requestAction } from "../../src/pipeline/actions";
import { actionCase, analyst, colleague, reopenCase } from "../helpers/action-case";
import { cleanEnv } from "../helpers/clean-env";
import { HOSTS, makeEffectSetup } from "../helpers/effect-world";
import { executedSource } from "../helpers/sources";
import { readEntries } from "../helpers/signed-case";

const CHILD = join(import.meta.dir, "..", "helpers", "toctou-child.ts");
const dirs: string[] = [];
afterAll(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const home = (): string => { const d = mkdtempSync(join(tmpdir(), "prefix-proof-")); dirs.push(d); return d; };
const START = "2026-10-01T20:00:00.000Z";

/** What a process with a stale session writes: an approval of the (already executed) request, straight into the case's ledger. */
function appendLate(dir: string, caseId: string, id: string, requestHash: string): number {
  const l = Ledger.open(join(dir, "ledger.sqlite"), caseId);
  try { return l.append({ type: "action.signed", actor: { kind: "human", id: "bystander" }, payload: { id, seat: "manager", request_hash: requestHash } } as never).seq; } finally { l.close(); }
}
const requestOf = (dir: string): { id: string; request_hash: string } => readEntries(dir).find((e) => e.type === "action.requested")!.payload as never;

test("an approval written after the execution does not change the execution's verdict (the proof reads only the entries before it)", async () => {
  const root = home();
  const m = await executedSource(root, "CASE-1", "isolate_host", HOSTS[0]!, START);
  const before = readEntries(m.dir);
  expect(storedExecutionProblem(m.dir, before, m.src.seq)).toBeNull();
  expect(executionSourceProblem(m.dir, m.src, m.req)).toBeNull();
  const r = requestOf(m.dir);
  const late = appendLate(m.dir, "CASE-1", r.id, r.request_hash);
  const after = readEntries(m.dir);
  expect(after.length).toBe(before.length + 1);
  expect(storedExecutionProblem(m.dir, after, m.src.seq)).toBeNull();
  expect(executionSourceProblem(m.dir, m.src, m.req)).toBeNull();
  // the fold ignores it (the request is executed already) and read back it is flagged, on ITS entry only
  const st = fold(after);
  expect(st.skipped.some((s) => s.seq === late)).toBe(true);
  expect(st.actions!.signs[r.id]!.map((x) => x.seq)).not.toContain(late);
  const rep = verifyActions(m.dir);
  expect(rep.problems.length).toBeGreaterThan(0);
  expect(rep.problems.every((p) => p.startsWith(`entry ${late}:`))).toBe(true);
  expect(rep.problems.some((p) => p.includes("after its execution"))).toBe(true);
});

test("a live approval of an executed request writes nothing, even from a session that has not seen the execution (a stale one)", async () => {
  const root = home();
  const c = actionCase(root, "stale", { start: START });
  const r = requestAction(c.session, c.host, c.deps, { actor: analyst, kind: "isolate_host", target: HOSTS[0]!, reason: "contain" });
  approveAction(c.session, c.host, c.deps, { actor: analyst, id: r.id, seat: "commander" });
  approveAction(c.session, c.host, c.deps, { actor: colleague, id: r.id, seat: "sysadmin" });
  // another process executes; this session has not read it
  const other = reopenCase(c.dir, "CASE-1");
  await executeAction(other.session, c.host, other.deps, { actor: analyst, id: r.id });
  other.close();
  expect(c.session.state.actions!.executed[r.id]).toBeUndefined();
  const head = c.ledger.head().seq;
  expect(() => approveAction(c.session, c.host, c.deps, { actor: { kind: "human", id: "bystander" }, id: r.id, seat: "manager" })).toThrow("executed already");
  expect(c.ledger.head().seq).toBe(head);
  c.done();
});

test("two processes: a late approval written right after the source check and before the entry changes neither the verdict, the store, nor the world; the world equals a rebuild", async () => {
  const root = home();
  makeEffectSetup(root);
  materialiseWorld(root);
  const m = await executedSource(root, "CASE-1", "isolate_host", HOSTS[0]!, START);
  const r = requestOf(m.dir);
  const barrier = join(root, "barrier");
  mkdirSync(barrier);
  const storeDir = join(root, "actions");
  ActionStore.open(storeDir, { synthetic: true }).close();
  const job = JSON.stringify({ caseId: "CASE-1", src: m.src, req: m.req, late: { id: r.id, seat: "manager", request_hash: r.request_hash, by: "bystander" } });
  const spawn = (role: string) => Bun.spawn([process.execPath, CHILD, role, root, storeDir, m.dir, barrier, job], { env: cleanEnv(root), stdout: "pipe", stderr: "pipe" });
  const a = spawn("enter"), b = spawn("late");
  const out = async (p: ReturnType<typeof spawn>): Promise<{ text: string; err: string }> => { const text = await new Response(p.stdout).text(); const err = await new Response(p.stderr).text(); await p.exited; return { text, err }; };
  const [ea, eb] = await Promise.all([out(a), out(b)]);
  expect(JSON.parse(ea.text.trim().split("\n").pop()!)).toEqual({ entered: true });
  expect(JSON.parse(eb.text.trim().split("\n").pop()!)).toEqual({ late: true });
  const all = readEntries(m.dir);
  const late = all[all.length - 1]!;
  expect(late.type).toBe("action.signed");
  expect(late.seq).toBeGreaterThan(m.src.seq);
  // the verdict, on the ledger as it is now, is the verdict at the time of the check
  expect(storedExecutionProblem(m.dir, all, m.src.seq)).toBeNull();
  expect(executionSourceProblem(m.dir, m.src, m.req)).toBeNull();
  const store = ActionStore.open(storeDir, { synthetic: true });
  try {
    expect(store.state.entries.map((e) => [e.kind, e.target, e.source.seq])).toEqual([["isolate_host", HOSTS[0], m.src.seq]]);
    expect(store.state.skipped).toEqual([]);
    expect(worldProblem(root, store.state.entries)).toBeNull();
    // a rebuild from the case ledgers (which now hold the late entry) keeps the entry in the world and says nothing against it
    const said: string[] = [];
    rebuildWorld(root, store, (id) => (id === "CASE-1" ? m.dir : null), (s) => said.push(s));
    expect(said).toEqual([]);
    expect(worldProblem(root, store.state.entries)).toBeNull();
    // verify: the store is clean; the case flags the late entry and nothing about the execution or its store entry
    const rep = verifyActions(m.dir, { store: storeDir });
    // (the case was made against a store of its own, so its recorded world head is not this store's: the one problem this test's setup makes by design)
    expect(rep.problems.filter((p) => !p.startsWith(`entry ${late.seq}:`) && !p.includes("world head"))).toEqual([]);
    const st = verifyActionStore(storeDir, join(root, "src-CASE-1"));
    expect(st.problems).toEqual([]);
  } finally { store.close(); }
}, 60_000);
