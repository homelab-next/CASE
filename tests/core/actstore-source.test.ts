// Slice 25 review (third), findings 1 and 2: the store verifies the SOURCE of an entry inside its own transaction, and refuses a second active entry for one kind and target. A source that is missing, has another hash, is a later
// duplicate execution the case's fold skipped, or fails the shared proof is refused with a sentence and writes nothing. And `verify` of the store runs the same proof on every stored entry (a forged ledger with recomputed hashes).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { signHashOf } from "../../src/core/actions-hash";
import { executionSourceProblem } from "../../src/core/action-proof";
import { ActionStore, ActionRefused } from "../../src/core/actstore";
import { verifyActionStore } from "../../src/core/verify-actions";
import type { Entry } from "../../src/core/types";
import { honest, HOST } from "../helpers/action-case";
import { readEntries, rewrite } from "../helpers/signed-case";
import { scratchDir } from "../helpers/scratch";

let tmp: string;
let n = 0;
beforeAll(() => { tmp = scratchDir("actstore-source-"); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

const pay = (e: Entry): Record<string, unknown> => e.payload as unknown as Record<string, unknown>;
const ofType = (es: Entry[], type: string): Entry[] => es.filter((e) => e.type === type);
const fresh = (): ActionStore => ActionStore.open(join(tmp, `store-${++n}`), { synthetic: true });
/** An honest executed case, closed; the source it would enter by, and the request. */
async function made(name: string, caseId?: string, target = HOST): Promise<{ dir: string; src: { case: string; seq: number; hash: string }; req: { kind: "isolate_host"; target: string; at: string; actor: string } }> {
  const c = await honest(tmp, name, { ...(caseId === undefined ? {} : { caseId }), target });
  c.done();
  const es = readEntries(c.dir);
  const x = ofType(es, "action.executed")[0]!;
  return { dir: c.dir, src: { case: es[0]!.case, seq: x.seq, hash: x.hash }, req: { kind: "isolate_host", target, at: x.ts, actor: (x.actor as { id: string }).id } };
}
const enter = (s: ActionStore, m: Awaited<ReturnType<typeof made>>, src = m.src) => s.enter(src, m.req, () => executionSourceProblem(m.dir, src, m.req));
const refusedWith = (fn: () => unknown, part: string): void => {
  let err: unknown;
  try { fn(); } catch (e) { err = e; }
  expect(err).toBeInstanceOf(ActionRefused);
  expect((err as Error).message).toContain(part);
};

test("an honest source is entered; the entry is written once, by its executed entry", async () => {
  const s = fresh();
  const m = await made("ok");
  expect(enter(s, m)).toMatchObject({ fresh: true });
  expect(enter(s, m)).toMatchObject({ fresh: false });
  expect(s.state.entries).toHaveLength(1);
  s.close();
});

test("a source that is missing, or that names another hash, is refused with a sentence and nothing is written", async () => {
  const s = fresh();
  const m = await made("missing");
  refusedWith(() => enter(s, m, { ...m.src, seq: 999 }), "no action.executed");
  refusedWith(() => enter(s, m, { ...m.src, hash: "0".repeat(64) }), "hash");
  expect(s.entries()).toHaveLength(1);
  expect(s.state.entries).toHaveLength(0);
  s.close();
});

test("a later duplicate execution the case's fold skipped is not a source: refused, nothing written", async () => {
  const s = fresh();
  const m = await made("dup");
  rewrite(m.dir, (es) => { const x = structuredClone(ofType(es, "action.executed")[0]!); x.ts = new Date(Date.parse(x.ts) + 5000).toISOString(); return [...es, x]; });
  const es = readEntries(m.dir);
  const second = ofType(es, "action.executed")[1]!;
  refusedWith(() => enter(s, m, { case: m.src.case, seq: second.seq, hash: second.hash }), "accepted execution");
  expect(s.state.entries).toHaveLength(0);
  s.close();
});

test("a source that fails the shared proof (one sign-off for a two-seat rule, hashes recomputed) is refused, nothing written", async () => {
  const s = fresh();
  const m = await made("quorum");
  rewrite(m.dir, (es) => {
    const kept = es.filter((e) => !(e.type === "action.signed" && pay(e).seat === "sysadmin"));
    pay(ofType(kept, "action.executed")[0]!).sign_hashes = ofType(kept, "action.signed").map((e) => signHashOf(e.payload));
    return kept;
  });
  const x = ofType(readEntries(m.dir), "action.executed")[0]!;
  refusedWith(() => enter(s, m, { case: m.src.case, seq: x.seq, hash: x.hash }), "approval");
  expect(s.state.entries).toHaveLength(0);
  s.close();
});

test("a second case's execution of the same kind and target is refused by the store while the first is active (the store's own unique key), and the store holds one", async () => {
  const s = fresh();
  const a = await made("one", "CASE-1");
  const b = await made("two", "CASE-2");
  enter(s, a);
  refusedWith(() => enter(s, b), "already");
  expect(s.state.entries).toHaveLength(1);
  expect(s.entries()).toHaveLength(2);
  s.close();
});

test("the store keeps its own unique key: a hand-written entry for a kind and target already held is not counted twice", async () => {
  const s = fresh();
  const a = await made("k1", "CASE-1");
  enter(s, a);
  const b = await made("k2", "CASE-2", "relay-01.example");
  expect(enter(s, b)).toMatchObject({ fresh: true });
  expect(s.state.entries.map((e) => e.target)).toEqual([HOST, "relay-01.example"]);
  s.close();
});

test("verify of the store names a stored entry whose source execution lacks the rule's quorum (a forged case ledger, hashes recomputed)", async () => {
  const m = await made("verify-forged", "CASE-1");
  const storeDir = join(tmp, `store-${++n}`);
  const s = ActionStore.open(storeDir, { synthetic: true });
  enter(s, m);
  s.close();
  rewrite(m.dir, (es) => {
    const kept = es.filter((e) => !(e.type === "action.signed" && pay(e).seat === "sysadmin"));
    pay(ofType(kept, "action.executed")[0]!).sign_hashes = ofType(kept, "action.signed").map((e) => signHashOf(e.payload));
    return kept;
  });
  // the forger re-chains the store too, so the stored entry names the (re-chained) executed entry: only the proof can see the lie
  const x = ofType(readEntries(m.dir), "action.executed")[0]!;
  rewrite(storeDir, (es) => { Object.assign(pay(ofType(es, "action.entered")[0]!), { seq: x.seq, hash: x.hash }); return es; });
  const cases = join(tmp, `cases-${++n}`);
  mkdirSync(cases, { recursive: true });
  cpSync(m.dir, join(cases, "CASE-1"), { recursive: true });
  const r = verifyActionStore(storeDir, cases);
  expect(r.ok).toBe(false);
  expect(r.problems.some((p) => p.includes("approval"))).toBe(true);
});

// slice 25, fourth review, finding 2: the source check is REQUIRED, by type and at run time.
test("an enter with no source check is a type error and, if it is made anyway, is refused and writes nothing", async () => {
  const s = fresh();
  const m = await made("nocheck");
  // @ts-expect-error the third argument (the source check) is required
  expect(() => s.enter(m.src, m.req)).toThrow(ActionRefused);
  expect(() => s.enter(m.src, m.req, null as never)).toThrow("source check");
  expect(s.state.entries).toHaveLength(0);
  expect(s.entries()).toHaveLength(1);
  s.close();
});
