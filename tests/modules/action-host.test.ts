// Slice 25, task 4: the action host over a real simulator, a real action store and a real world lake (a hand-made synthetic effects setup). An executed action is entered in the store and applied to the world in order; a stop between
// them is completed by reconcile; the runner records the store's head in every lookup of an effects setup and in no other; a setup that did not record effects has no host and no action path.
import { Database } from "bun:sqlite";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "bun:test";
import { loadConfig } from "../../src/modules/config";
import { makeActionHost, reconcileHost, worldOf } from "../../src/modules/response/host";
import { Workbench } from "../../src/core/workbench";
import { approveAction, completeExecutions, executeAction, requestAction } from "../../src/pipeline/actions";
import { verifyActions } from "../../src/core/verify-actions";
import { actionCase, analyst, colleague, REAL_ACT_ORG } from "../helpers/action-case";
import { signHashOf } from "../../src/core/actions-hash";
import type { Entry } from "../../src/core/types";
import { rewrite } from "../helpers/signed-case";
import { HOSTS, makeConnectorSetup } from "../helpers/effect-world";
import { NO_CHECK } from "../helpers/no-check";

const dirs: string[] = [];
const wbs: Workbench[] = [];
afterEach(() => { for (const w of wbs.splice(0)) w.close(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
function setup(params: Record<string, unknown> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "action-host-")); dirs.push(dir);
  const file = makeConnectorSetup(dir, { params });
  const config = loadConfig({ path: file, env: {}, home: dir });
  const wb = Workbench.open(config.data_dir, { synthetic: true, actions: config.actions.store, onError: () => {} }); wbs.push(wb);
  return { dir, config, wb };
}
const rows = (dir: string, sql: string): unknown[] => { const db = new Database(join(dir, "lake.sqlite"), { readonly: true }); try { return db.query(sql).all(); } finally { db.close(); } };

test("a host exists only for a synthetic setup that recorded effects; the runner's world head likewise", () => {
  const on = setup();
  expect(makeActionHost(on.config, on.wb)).not.toBeNull();
  expect(typeof worldOf(on.config, on.wb).world).toBe("function");
  const off = setup({ effects: false });
  expect(makeActionHost(off.config, off.wb)).toBeNull();
  expect(worldOf(off.config, off.wb)).toEqual({});
  const bare = setup();
  expect(makeActionHost({ ...bare.config, path: null } as never, bare.wb)).toBeNull();
});

test("execute enters the action in the store and applies the world, in order: the world lake has lost the beat's later rows and holds the action's row", async () => {
  const s = setup();
  const host = makeActionHost(s.config, s.wb)!;
  const c = actionCase(join(s.dir), "case");
  const h = { ...c, host };
  const before = rows(s.dir, "SELECT count(*) AS n FROM dns")[0] as { n: number };
  const r = requestAction(c.session, host, c.deps, { actor: analyst, kind: "isolate_host", target: HOSTS[0]!, reason: "contain" });
  approveAction(c.session, host, c.deps, { actor: analyst, id: r.id, seat: "commander" });
  approveAction(c.session, host, c.deps, { actor: colleague, id: r.id, seat: "sysadmin" });
  const done = await executeAction(h.session, host, h.deps, { actor: analyst, id: r.id });
  expect(done).toMatchObject({ result: "accepted", before: "reachable", after: "isolated", entered: true });
  expect(s.wb.actions.state.entries.map((e) => [e.kind, e.target])).toEqual([["isolate_host", HOSTS[0]]]);
  expect((rows(s.dir, "SELECT count(*) AS n FROM dns")[0] as { n: number }).n).toBeLessThan(before.n);
  expect(rows(s.dir, "SELECT action, target, ticket, result FROM response_actions")).toEqual([{ action: "isolate_host", target: HOSTS[0], ticket: "A-0001", result: "accepted" }]);
  // the connector says nothing of what stopped: the result carries a state and a sentence only
  expect(Object.keys(done).sort()).toEqual(["after", "before", "entered", "id", "reason", "result"]);
  // a second case acting on the same host is refused by the connector, writing nothing
  const d = actionCase(s.dir, "case2", { store: s.wb.actions });
  const q = requestAction(d.session, host, d.deps, { actor: analyst, kind: "isolate_host", target: HOSTS[0]!, reason: "again" });
  approveAction(d.session, host, d.deps, { actor: analyst, id: q.id, seat: "commander" });
  approveAction(d.session, host, d.deps, { actor: colleague, id: q.id, seat: "sysadmin" });
  expect(await executeAction(d.session, host, d.deps, { actor: analyst, id: q.id })).toMatchObject({ result: "refused", reason: "already isolated", entered: false });
  c.ledger.close(); d.ledger.close();
});

test("a stop between the case's entry and the store's is completed at start-up: reconcile enters it once and re-makes the world", async () => {
  const s = setup();
  const host = makeActionHost(s.config, s.wb)!;
  const c = actionCase(s.config.data_dir, "cases");
  const r = requestAction(c.session, host, c.deps, { actor: analyst, kind: "isolate_host", target: HOSTS[0]!, reason: "contain" });
  approveAction(c.session, host, c.deps, { actor: analyst, id: r.id, seat: "commander" });
  approveAction(c.session, host, c.deps, { actor: colleague, id: r.id, seat: "sysadmin" });
  const stopped = { ...host, enter: () => { throw new Error("stopped here"); } };
  await expect(executeAction(c.session, stopped, c.deps, { actor: analyst, id: r.id })).rejects.toThrow("stopped here");
  expect(s.wb.actions.state.entries).toHaveLength(0);
  expect(completeExecutions(c.session, host)).toEqual(["A-0001"]);
  reconcileHost(s.config, s.wb, host);
  reconcileHost(s.config, s.wb, host);
  expect(s.wb.actions.state.entries).toHaveLength(1);
  expect(rows(s.dir, "SELECT ticket FROM response_actions")).toEqual([{ ticket: "A-0001" }]);
  c.ledger.close();
});

// ---------- review fix: recovery completes only what the case-side gate allowed ----------
type Forge = (es: Entry[]) => Entry[];
const pay = (e: Entry): Record<string, unknown> => e.payload as unknown as Record<string, unknown>;
const ofType = (es: Entry[], type: string): Entry[] => es.filter((e) => e.type === type);
/** An honest two-seat case made with a throwaway store, copied into the workbench's cases as CASE-1, then edited and re-chained: the store and the world have never heard of it. */
async function planted(s: ReturnType<typeof setup>, edit: Forge, org?: Parameters<typeof actionCase>[2]): Promise<void> {
  const scratch = mkdtempSync(join(tmpdir(), "action-plant-")); dirs.push(scratch);
  const c = actionCase(scratch, "plant", org ?? {});
  const r = requestAction(c.session, c.host, c.deps, { actor: analyst, kind: "isolate_host", target: HOSTS[0]!, reason: "contain" });
  approveAction(c.session, c.host, c.deps, { actor: analyst, id: r.id, seat: "commander" });
  approveAction(c.session, c.host, c.deps, { actor: colleague, id: r.id, seat: "sysadmin" });
  await executeAction(c.session, c.host, c.deps, { actor: analyst, id: r.id });
  c.done();
  mkdirSync(join(s.config.data_dir, "cases"), { recursive: true });
  cpSync(c.dir, join(s.config.data_dir, "cases", "CASE-1"), { recursive: true });
  rewrite(join(s.config.data_dir, "cases", "CASE-1"), edit);
}
/** After the edit, the executed entry still carries one hash per approval the fold counted (so the fold takes it and only the proof can refuse it). */
const rehash = (es: Entry[]): Entry[] => {
  const signs = ofType(es, "action.signed").map((e) => ({ seat: pay(e).seat as string, h: signHashOf(e.payload) })).sort((a, b) => (a.seat < b.seat ? -1 : 1));
  pay(ofType(es, "action.executed")[0]!).sign_hashes = signs.map((x) => x.h);
  return es;
};
const forgeries: [string, Forge, Parameters<typeof actionCase>[2]?][] = [
  ["one sign-off for a two-seat rule", (es) => rehash(es.filter((e) => !(e.type === "action.signed" && pay(e).seat === "sysadmin")))],
  ["a sign-off by a person who does not hold the seat", (es) => { const x = ofType(es, "action.signed").find((e) => pay(e).seat === "sysadmin")!; x.actor = { kind: "human", id: "bystander" }; return rehash(es); }],
  ["a sign-off in a seat the rule does not accept (the manager)", (es) => { const x = ofType(es, "action.signed").find((e) => pay(e).seat === "sysadmin")!; x.actor = { kind: "human", id: "bystander" }; pay(x).seat = "manager"; return rehash(es); }],
  ["a persona in a real org", (es) => { const x = ofType(es, "action.signed")[1]!; x.actor = { kind: "persona", id: "persona-sysadmin", seat: "sysadmin" } as never; Object.assign(pay(x), { simulated: true, played_by: "analyst" }); return rehash(es); }, { org: REAL_ACT_ORG }],
  ["a sign-off replayed with another request hash", (es) => { pay(ofType(es, "action.signed")[1]!).request_hash = "0".repeat(64); return rehash(es); }],
  ["a request whose target spelling is an alias", (es) => { const r = ofType(es, "action.requested")[0]!; pay(r).target = HOSTS[0]!.toUpperCase(); return es; }],
  ["an execution before the last approval (instants out of order)", (es) => { const x = ofType(es, "action.executed")[0]!; x.ts = "2020-01-01T00:00:00.000Z"; return es; }],
];
for (const [name, edit, o] of forgeries) {
  test(`recovery never applies a forged execution (${name}): the store has no entry, the world lake is unchanged, and it is said`, async () => {
    const s = setup();
    const host = makeActionHost(s.config, s.wb)!;
    reconcileHost(s.config, s.wb, host);
    await planted(s, edit, o);
    const before = JSON.stringify([rows(s.dir, "SELECT * FROM dns"), rows(s.dir, "SELECT * FROM flows"), rows(s.dir, "SELECT * FROM response_actions")]);
    const said: string[] = [];
    reconcileHost(s.config, s.wb, host, (m) => said.push(m));
    expect(s.wb.actions.state.entries).toHaveLength(0);
    expect(JSON.stringify([rows(s.dir, "SELECT * FROM dns"), rows(s.dir, "SELECT * FROM flows"), rows(s.dir, "SELECT * FROM response_actions")])).toBe(before);
    expect(said.some((m) => m.includes("CASE-1") && m.includes("A-0001"))).toBe(true);
    // verify names it too
    const { verifyActions } = await import("../../src/core/verify-actions");
    expect(verifyActions(join(s.config.data_dir, "cases", "CASE-1")).ok).toBe(false);
  });
}

test("recovery enters an honest execution; a store entry whose source case-side proof cannot be found is kept out of the world", async () => {
  const s = setup();
  const host = makeActionHost(s.config, s.wb)!;
  await planted(s, (es) => es);
  const said: string[] = [];
  reconcileHost(s.config, s.wb, host, (m) => said.push(m));
  expect(s.wb.actions.state.entries.map((e) => e.target)).toEqual([HOSTS[0]]);
  expect(said).toEqual([]);
  expect(rows(s.dir, "SELECT ticket FROM response_actions")).toEqual([{ ticket: "A-0001" }]);
  // an entry in the store naming a case that is not there (a forged or lost case) is not applied to the world
  s.wb.actions.enter({ case: "CASE-9", seq: 7, hash: "a".repeat(64) }, { kind: "disable_account", target: "alice", at: "2026-10-02T09:30:00.000Z", actor: "analyst" }, NO_CHECK);
  reconcileHost(s.config, s.wb, host, (m) => said.push(m));
  expect(rows(s.dir, "SELECT ticket FROM response_actions")).toEqual([{ ticket: "A-0001" }]);
  expect(said.some((m) => m.includes("CASE-9"))).toBe(true);
});

test("two cases execute isolate_host on one target at once through the real simulator and world: one accepted, one refused, one store entry, one response row", async () => {
  const s = setup();
  const host = makeActionHost(s.config, s.wb)!;
  const a = actionCase(s.dir, "ca"), b = actionCase(s.dir, "cb");
  const ready = (c: typeof a): string => {
    const r = requestAction(c.session, host, c.deps, { actor: analyst, kind: "isolate_host", target: HOSTS[0]!, reason: "contain" });
    approveAction(c.session, host, c.deps, { actor: analyst, id: r.id, seat: "commander" });
    approveAction(c.session, host, c.deps, { actor: colleague, id: r.id, seat: "sysadmin" });
    return r.id;
  };
  const ia = ready(a), ib = ready(b);
  const out = await Promise.all([executeAction(a.session, host, a.deps, { actor: analyst, id: ia }), executeAction(b.session, host, b.deps, { actor: analyst, id: ib })]);
  expect(out.map((o) => o.result).sort()).toEqual(["accepted", "refused"]);
  expect(s.wb.actions.state.entries).toHaveLength(1);
  expect(rows(s.dir, "SELECT ticket FROM response_actions")).toEqual([{ ticket: "A-0001" }]);
  a.ledger.close(); b.ledger.close();
});
