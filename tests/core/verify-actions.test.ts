// Slice 25, task 4: verify for actions. An honest case verifies; every forgery (a hash recomputed by the forger, a sign-off copied from another case, a persona outside synth, a plain-quorum rule, an execute before the last
// sign, two executes of one id, a store entry without a case entry, a world head beyond the store, an extra key, a numeric id, alias spellings) is named, re-chained so only this check can see it.
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";
import { requestHashOf, signHashOf } from "../../src/core/actions-hash";
import { ActionStore } from "../../src/core/actstore";
import { BlobStore } from "../../src/core/blobs";
import { verifyLedger } from "../../src/core/verify";
import { actionLines, verifyActions, verifyActionStore } from "../../src/core/verify-actions";
import type { Entry } from "../../src/core/types";
import { actionCase, ACT_ORG, analyst, colleague, honest, HOST, REAL_ACT_ORG, stageBody } from "../helpers/action-case";
import type { ActionCase } from "../helpers/action-case";
import { readEntries, rewrite } from "../helpers/signed-case";
import { scratchDir } from "../helpers/scratch";
import { NO_CHECK } from "../helpers/no-check";

let tmp: string;
let n = 0;
beforeAll(() => { tmp = scratchDir("verify-actions-"); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

type Edit = (entries: Entry[]) => Entry[];
const of = (es: Entry[], type: string): Entry[] => es.filter((e) => e.type === type);
const pay = (e: Entry): Record<string, unknown> => e.payload as unknown as Record<string, unknown>;
/** An honest case, closed, then edited and re-chained; the problems verify finds (with the store when `store`). */
async function forged(edit: Edit, o: Parameters<typeof honest>[2] = {}, opts: { store?: boolean; inventory?: boolean; chain?: false } = {}): Promise<string[]> {
  const c = await honest(tmp, `f${++n}`, o);
  c.done();
  rewrite(c.dir, edit);
  if (opts.chain !== false) expect(verifyLedger(join(c.dir, "ledger.sqlite"), join(c.dir, "blobs")).ok).toBe(true);
  return verifyActions(c.dir, { ...(opts.store === true ? { store: c.storeDir } : {}), ...(opts.inventory === true ? { inventory: { hosts: new Set([HOST, "relay-01.example"]), accounts: new Set(["alice"]) } } : {}) }).problems;
}
/** An honest case whose run bound another execute stage: the live command now holds a case to its own rule, so a case that breaks it is made by swapping the lock the run bound (after the fact), then re-chaining. */
async function restaged(name: string, stage: string): ReturnType<typeof honest> {
  const c = await honest(tmp, name);
  c.done();
  const blobs = new BlobStore(join(c.dir, "blobs"));
  const manifest = blobs.put(stage, "text/yaml");
  const lock = blobs.put(JSON.stringify({ loop: "act-loop", items: [{ kind: "stage", id: "act", hash: manifest.blob }] }), "application/json");
  rewrite(c.dir, (es) => { Object.assign(es.find((e) => e.type === "loop.bound")!.payload as object, { lock }); return es; });
  return c;
}
const said = (problems: string[], part: string): boolean => problems.some((p) => p.includes(part));

test("an honest case verifies, with and without the store; nothing is printed for a case with no action", async () => {
  const c = await honest(tmp, "ok");
  c.done();
  const r = verifyActions(c.dir, { store: c.storeDir, inventory: { hosts: new Set([HOST]), accounts: new Set() } });
  expect(r).toMatchObject({ ok: true, checked: true, problems: [], notChecked: [] });
  expect(actionLines(r)).toEqual(["actions: ok, the requests, approvals, executions and world heads recompute"]);
  const bare = verifyActions(c.dir);
  expect(bare).toMatchObject({ ok: true, checked: true });
  expect(bare.notChecked.length).toBeGreaterThan(0);
  expect(actionLines(bare)[1]).toContain("NOT CHECKED");
  expect(verifyActions(c.dir, { strict: true }).ok).toBe(false);
  const none = actionCase(tmp, "none");
  none.done();
  expect(verifyActions(none.dir)).toEqual({ ok: true, checked: false, problems: [], notChecked: [] });
  expect(actionLines(verifyActions(none.dir))).toEqual([]);
  // the store's own chain and fold, joined to the case
  const s = verifyActionStore(c.storeDir, join(c.dir, ".."));
  expect(s).toMatchObject({ ok: true, entries: 2, problems: [], notChecked: [] });
  expect(s.lines).toEqual([expect.stringContaining("A-0001: from CASE-1")]);
});

test("forged requests: the target changed after signing (request hash recomputed), a changed kind or reason, a dropped or swapped approval", async () => {
  const hashes = (e: Entry): void => { pay(e).request_hash = requestHashOf(pay(e) as never); };
  expect(said(await forged((es) => { const r = of(es, "action.requested")[0]!; pay(r).target = "relay-01.example"; hashes(r); return es; }), "request hash")).toBe(true);
  expect(said(await forged((es) => { const r = of(es, "action.requested")[0]!; pay(r).kind = "disable_account"; pay(r).target = "alice"; hashes(r); return es; }), "request hash")).toBe(true);
  expect(said(await forged((es) => { const r = of(es, "action.requested")[0]!; pay(r).reason = "something else"; hashes(r); return es; }), "request hash")).toBe(true);
  // a request hash NOT recomputed: the shape check names it
  expect(said(await forged((es) => { pay(of(es, "action.requested")[0]!).target = "relay-01.example"; return es; }), "request_hash")).toBe(true);
  // a dropped approval: the execution rests on fewer than the rule needs, and its sign_hashes are not those of what is there
  const dropped = await forged((es) => es.filter((e) => !(e.type === "action.signed" && pay(e).seat === "sysadmin")));
  expect(said(dropped, "sign_hashes are not the hashes")).toBe(true);
  expect(said(dropped, "of the 2 its rule needs")).toBe(true);
  // an approval copied from another case (another request): another request hash
  const other = await honest(tmp, `o${++n}`, { target: "relay-01.example" });
  other.done();
  const foreign = readEntries(other.dir).find((e) => e.type === "action.signed" && pay(e).seat === "sysadmin")!;
  const swapped = await forged((es) => (es.map((e) => (e.type === "action.signed" && pay(e).seat === "sysadmin" ? { ...e, payload: foreign.payload } : e)) as Entry[]));
  expect(said(swapped, "another request hash")).toBe(true);
});

test("forged sign hashes: a forger who edits an approval and recomputes its hash in sign_hashes is still caught (the approval no longer matches the request); a wrong list is named", async () => {
  expect(said(await forged((es) => { pay(of(es, "action.executed")[0]!).sign_hashes = ["f".repeat(64), "e".repeat(64)]; return es; }), "sign_hashes are not the hashes")).toBe(true);
  const reorder = await forged((es) => { const x = pay(of(es, "action.executed")[0]!); x.sign_hashes = [...(x.sign_hashes as string[])].reverse(); return es; });
  expect(said(reorder, "in seat order")).toBe(true);
  const edited = await forged((es) => {
    const s = of(es, "action.signed")[1]!;
    pay(s).request_hash = "9".repeat(64);
    pay(of(es, "action.executed")[0]!).sign_hashes = [signHashOf(pay(of(es, "action.signed")[0]!)), signHashOf(pay(s))].sort();
    return es;
  });
  expect(edited.length).toBeGreaterThan(0);
});

test("forged signers: a person who does not hold the seat, a persona on a real org, a persona with no simulated flag, an agent, one signer on two seats", async () => {
  // a person signs the commander seat but holds only the sysadmin seats
  expect(said(await forged((es) => { const s = of(es, "action.signed")[0]!; s.actor = { kind: "human", id: "bystander" }; return es; }), "does not hold the seat")).toBe(true);
  // a persona on a real org
  const real = await honest(tmp, `real${++n}`, { org: REAL_ACT_ORG });
  real.done();
  rewrite(real.dir, (es) => { const s = of(es, "action.signed")[0]!; s.actor = { kind: "persona", id: "persona-commander", seat: "commander" }; Object.assign(pay(s), { simulated: true, played_by: "analyst" }); return es; });
  expect(said(verifyActions(real.dir).problems, "a persona signs only in a synthetic setup")).toBe(true);
  // a persona on the synthetic org without the flag
  expect(said(await forged((es) => { const s = of(es, "action.signed")[0]!; s.actor = { kind: "persona", id: "persona-commander", seat: "commander" }; return es; }), "recorded simulated")).toBe(true);
  // a persona in another's seat
  expect(said(await forged((es) => { const s = of(es, "action.signed")[0]!; s.actor = { kind: "persona", id: "persona-sysadmin", seat: "sysadmin" }; Object.assign(pay(s), { simulated: true, played_by: "analyst" }); return es; }), "plays the seat")).toBe(true);
  // a persona that is in no org
  expect(said(await forged((es) => { const s = of(es, "action.signed")[0]!; s.actor = { kind: "persona", id: "persona-ghost", seat: "commander" }; Object.assign(pay(s), { simulated: true, played_by: "analyst" }); return es; }), "is not in the org")).toBe(true);
  // an agent, a system actor
  expect(said(await forged((es) => { of(es, "action.signed")[0]!.actor = { kind: "system", id: "engine" } as never; return es; }), "signs nothing")).toBe(true);
  // one signer on both seats
  expect(said(await forged((es) => { of(es, "action.signed")[1]!.actor = { kind: "human", id: "analyst" }; return es; }), "does not hold the seat")).toBe(true);
  // the executor is a person
  expect(said(await forged((es) => { of(es, "action.executed")[0]!.actor = { kind: "agent", id: "a" } as never; return es; }), "action.executed is not written by")).toBe(true);
});

test("a plain-quorum rule is not each_seat: a case whose bound execute stage names no each_seat, or one signer's seats, fails", async () => {
  const c = await restaged(`plain${++n}`, stageBody("  seats: [incident-commander, system-administrator]\n  quorum: 1\n"));
  c.done();
  const r = verifyActions(c.dir);
  expect(said(r.problems, "each_seat")).toBe(true);
  // one seat kind named twice by the stage is no each_seat either
  const dup = await restaged(`dup${++n}`, stageBody("  seats: [incident-commander]\n  quorum: 1\n  each_seat: true\n"));
  dup.done();
  expect(said(verifyActions(dup.dir).problems, "each_seat")).toBe(true);
  // a rule whose seats are not the ones the signers cover
  const wrong = await restaged(`wrong${++n}`, stageBody("  seats: [incident-commander, security-manager]\n  quorum: 2\n  each_seat: true\n"));
  wrong.done();
  expect(verifyActions(wrong.dir).ok).toBe(false);
});

test("order: an execute before the last approval, two executes of one id, an entry after a freeze, an action with no clock", async () => {
  const early = await forged((es) => {
    const at = es.findIndex((e) => e.type === "action.executed");
    const ex = es.splice(at, 1)[0]!;
    const last = es.map((e) => e.type).lastIndexOf("action.signed");
    es.splice(last, 0, ex);
    return es;
  });
  expect(early.length).toBeGreaterThan(0);
  expect(said(early, "fold skipped") || said(early, "of the 2 its rule needs")).toBe(true);
  expect(said(await forged((es) => { const ex = of(es, "action.executed")[0]!; es.splice(es.indexOf(ex) + 1, 0, structuredClone(ex)); return es; }), "executed twice")).toBe(true);
  expect(said(await forged((es) => { const r = of(es, "action.requested")[0]!; es.splice(es.indexOf(r), 0, { ...structuredClone(es[0]!), type: "evidence.frozen", actor: { kind: "human", id: "analyst" }, payload: { set_hash: "a".repeat(64), count: 1, blob: { blob: "b".repeat(64), bytes: 1 }, seat: "custodian" } } as unknown as Entry); return es; }, {}, { chain: false }), "after the evidence freeze")).toBe(true);
  expect(said(await forged((es) => es.filter((e) => e.type !== "clock.bound")), "simulated clock")).toBe(true);
  // an approval written after the execution
  expect(said(await forged((es) => { const s = of(es, "action.signed")[1]!; es.splice(es.indexOf(s), 1); es.splice(es.indexOf(of(es, "action.executed")[0]!) + 1, 0, s); return es; }), "fold skipped")).toBe(true);
});

test("the typed inputs, compared exactly: a numeric id, A-1, a-0001, a padded id, ISOLATE_HOST, HOST-1, a trailing dot, an FQDN, an address, user@domain, domain\\user, an extra key, a key in another place", async () => {
  const edit = (set: (r: Record<string, unknown>) => void, rehash = true): Edit => (es) => { const r = of(es, "action.requested")[0]!; set(pay(r)); if (rehash) pay(r).request_hash = requestHashOf(pay(r) as never); return es; };
  for (const id of [1, "1", "A-1", "a-0001", "A-0001 ", " A-0001", "A-00001"]) expect(said(await forged(edit((r) => { r.id = id; })), "id"), JSON.stringify(id)).toBe(true);
  expect(said(await forged(edit((r) => { r.kind = "ISOLATE_HOST"; })), "kind")).toBe(true);
  for (const target of ["HOST-1", "srv-01.example.", " srv-01.example", "192.0.2.10", "corp\\srv-01", "srv-01@corp.example", "4242"]) expect(said(await forged(edit((r) => { r.target = target; })), "target"), target).toBe(true);
  // an FQDN or a short name the shape accepts: only the inventory refuses it
  const fqdn = await forged(edit((r) => { r.target = "srv-01.example.corp"; }), {}, { inventory: true });
  expect(said(fqdn, "no host of the public inventory") || said(fqdn, "request hash")).toBe(true);
  expect(said(await forged(edit((r) => { r.target = "srv-01"; }), {}, { inventory: true }), "public inventory")).toBe(true);
  expect(said(await forged(edit((r) => { r.note = "x"; }, false)), 'no "note"')).toBe(true);
  expect(said(await forged(edit((r) => { delete r.target; r.host = HOST; }, false)), 'no "host"')).toBe(true);
  expect(said(await forged(edit((r) => { delete r.target; r.value = HOST; }, false)), 'no "value"')).toBe(true);
  expect(said(await forged(edit((r) => { delete r.target; r.account = HOST; }, false)), 'no "account"')).toBe(true);
  expect(said(await forged((es) => { pay(of(es, "action.executed")[0]!).connector = "Simulator"; return es; }), "connector")).toBe(true);
  expect(said(await forged((es) => { pay(of(es, "action.signed")[0]!).note = "x"; return es; }), 'no "note"')).toBe(true);
});

test("a duplicated key in the raw JSON of a payload breaks the ledger's own chain (its text is not the canonical one); it is never read either way", async () => {
  const c = await honest(tmp, `dupkey${++n}`);
  c.done();
  const db = new Database(join(c.dir, "ledger.sqlite"));
  const row = db.query("SELECT seq, payload FROM entries WHERE type = 'action.requested'").get() as { seq: number; payload: string };
  db.run("UPDATE entries SET payload = ? WHERE seq = ?", [row.payload.replace('"id":"A-0001"', '"id":"A-0001","id":"A-0001"'), row.seq]);
  db.close();
  const chain = verifyLedger(join(c.dir, "ledger.sqlite"), join(c.dir, "blobs"));
  expect(chain.ok).toBe(false);
  expect(chain.firstBad?.seq).toBe(row.seq);
});

test("the store: each execution joined to its entry and back; a world head beyond the store, a changed before or after, a lookup with no world, a lookup that goes back", async () => {
  // a world head beyond the store, on the execution and on a lookup
  expect(said(await forged((es) => { (pay(of(es, "action.executed")[0]!).world as { head: unknown }).head = { seq: 99, hash: "a".repeat(64) }; return es; }, {}, { store: true }), "not a prefix")).toBe(true);
  expect(said(await forged((es) => { (pay(of(es, "query.issued")[1]!).world as { head: unknown }).head = { seq: 99, hash: "a".repeat(64) }; return es; }, {}, { store: true }), "not a prefix")).toBe(true);
  // the head's seq right, its hash another: a prefix of some other store
  expect(said(await forged((es) => { (pay(of(es, "query.issued")[0]!).world as { head: unknown }).head = { seq: 1, hash: "a".repeat(64) }; return es; }, {}, { store: true }), "not a prefix")).toBe(true);
  // a lookup that carries no world in a case that acted
  expect(said(await forged((es) => { delete pay(of(es, "query.issued")[0]!).world; return es; }), "carries no world head")).toBe(true);
  // a lookup whose head goes back
  expect(said(await forged((es) => { (pay(of(es, "query.issued")[1]!).world as { head: unknown }).head = { seq: 0, hash: "0".repeat(64) }; return es; }), "goes back")).toBe(true);
  // the connector's before and after are the fold of the store
  expect(said(await forged((es) => { Object.assign(pay(of(es, "action.executed")[0]!), { before: "isolated", after: "isolated" }); return es; }, {}, { store: true }), "accepted action changes")).toBe(true);
  expect(said(await forged((es) => { Object.assign(pay(of(es, "action.executed")[0]!), { before: "enabled", after: "disabled" }); return es; }, {}, { store: true }), "not the fold of the store")).toBe(true);
  // a case entry the store does not have (the store is another one, empty)
  const c = await honest(tmp, `miss${++n}`);
  c.done();
  const empty = ActionStore.open(join(tmp, `empty${n}`), { synthetic: true });
  empty.close();
  expect(said(verifyActions(c.dir, { store: join(tmp, `empty${n}`) }).problems, "holds no entry for this execution")).toBe(true);
  // a store entry the case does not have: the store holds an entry from CASE-1 that no execution of CASE-1 made
  const extra = ActionStore.open(join(tmp, `extra${n}`), { synthetic: true });
  extra.enter({ case: "CASE-1", seq: 99, hash: "a".repeat(64) }, { kind: "isolate_host", target: "relay-01.example", at: "2026-10-02T09:00:05.000Z", actor: "analyst" }, NO_CHECK);
  extra.close();
  cpSync(c.dir, join(tmp, `cases${n}`, "CASE-1"), { recursive: true });
  const r = verifyActionStore(join(tmp, `extra${n}`), join(tmp, `cases${n}`));
  expect(r.ok).toBe(false);
  expect(r.problems.join(" ")).toContain("no action.executed of CASE-1 at seq 99");
  expect(r.problems.join(" ")).toContain("an accepted execution the store has no entry for");
});

test("a store entry whose source case is not loaded is NOT CHECKED, a failure only under strict; the store must be stamped synthetic", async () => {
  const c = await honest(tmp, `nc${++n}`);
  c.done();
  const loose = verifyActionStore(c.storeDir, join(tmp, `nowhere${n}`));
  expect(loose.ok).toBe(true);
  expect(loose.notChecked).toEqual([expect.stringContaining("not loaded")]);
  expect(verifyActionStore(c.storeDir, join(tmp, `nowhere${n}`), { strict: true }).ok).toBe(false);
  expect(ACT_ORG.id).toBe("action-test");
  expect([analyst.id, colleague.id]).toEqual(["analyst", "colleague"]);
});
