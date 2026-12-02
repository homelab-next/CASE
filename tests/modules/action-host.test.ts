// Slice 25, task 4: the action host over a real simulator, a real action store and a real world lake (a hand-made synthetic effects setup). An executed action is entered in the store and applied to the world in order; a stop between
// them is completed by reconcile; the runner records the store's head in every lookup of an effects setup and in no other; a setup that did not record effects has no host and no action path.
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "bun:test";
import { loadConfig } from "../../src/modules/config";
import { makeActionHost, reconcileHost, worldOf } from "../../src/modules/response/host";
import { Workbench } from "../../src/core/workbench";
import { approveAction, completeExecutions, executeAction, requestAction } from "../../src/pipeline/actions";
import { verifyActions } from "../../src/core/verify-actions";
import { actionCase, analyst, colleague } from "../helpers/action-case";
import { HOSTS, makeConnectorSetup } from "../helpers/effect-world";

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
  const c = actionCase(s.dir, "case");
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
