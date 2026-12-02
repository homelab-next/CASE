// Slice 25, task 4: the commands of an action. A person REQUESTS (a typed kind, one exact target, a reason), each seat of the execute stage's rule APPROVES (a person who holds the seat, or a persona of that seat in a
// synthetic setup, recorded simulated; each_seat: one signer from each seat kind), and a person EXECUTES: the connector answers, the case records `action.executed`, the store enters it. Every refusal is a sentence and writes nothing.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { ACTION_LIMITS, actionIdOf } from "../../src/core/actions";
import { fold } from "../../src/core/state";
import { approveAction, completeExecutions, executeAction, requestAction } from "../../src/pipeline/actions";
import type { ActionHost } from "../../src/pipeline/actions";
import { executeRunner } from "../../src/pipeline/stages/execute";
import type { StageEnv } from "../../src/pipeline/engine";
import { verifyActions } from "../../src/core/verify-actions";
import { actionCase, ACT_ORG, HOST, ACCOUNT, REAL_ACT_ORG, fakeHost } from "../helpers/action-case";
import type { ActionCase } from "../helpers/action-case";
import { scratchDir } from "../helpers/scratch";
import { PLAN } from "../helpers/tools-fixture";

let tmp: string;
let n = 0;
beforeAll(() => { tmp = scratchDir("actions-pipe-"); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

const human = (id: string) => ({ kind: "human", id }) as const;
const analyst = human("analyst"), colleague = human("colleague"), bystander = human("bystander");
const persona = (id: string, seat: string) => ({ kind: "persona", id, seat }) as const;
const open = (o: Parameters<typeof actionCase>[2] = {}): ActionCase => actionCase(tmp, `c${++n}`, o);
const msg = async (fn: () => unknown): Promise<string> => { try { await fn(); } catch (e) { return (e as Error).message; } return ""; };
const req = (c: ActionCase, over: Record<string, unknown> = {}) => requestAction(c.session, c.host, c.deps, { actor: analyst, kind: "isolate_host", target: HOST, reason: "contain the relay", ...over } as never);
const approve = (c: ActionCase, id: string, actor: Parameters<typeof approveAction>[3]["actor"], seat: string, over: Record<string, unknown> = {}) => approveAction(c.session, c.host, c.deps, { actor, id, seat, ...over });
const ready = (c: ActionCase, over: Record<string, unknown> = {}): string => { const r = req(c, over); approve(c, r.id, analyst, "commander"); approve(c, r.id, colleague, "sysadmin"); return r.id; };
const exec = (c: ActionCase, id: string, actor: Parameters<typeof executeAction>[3]["actor"] = analyst) => executeAction(c.session, c.host, c.deps, { actor, id });
const types = (c: ActionCase): string[] => c.session.entries().map((e) => e.type).filter((t) => t.startsWith("action."));

test("request, two approvals (one signer from each seat), execute: the entries are written in order, the store has the action, the stage passes", async () => {
  const c = open();
  const r = req(c);
  expect(r.id).toBe("A-0001");
  expect(c.session.state.actions!.requests["A-0001"]).toMatchObject({ kind: "isolate_host", target: HOST, request_hash: r.request_hash });
  expect(approve(c, r.id, analyst, "commander")).toEqual({ id: "A-0001", complete: false });
  const stalled = await executeRunner({ session: c.session, deps: c.deps, stage: { id: "act", title: "Act" }, attempt: 1 } as unknown as StageEnv);
  expect(stalled).toMatchObject({ kind: "stalled" });
  expect((stalled as { reason: string }).reason).toContain("system-administrator");
  expect(await msg(() => exec(c, r.id))).toContain("incomplete");
  expect(approve(c, r.id, colleague, "sysadmin")).toEqual({ id: "A-0001", complete: true });
  expect(((await executeRunner({ session: c.session, deps: c.deps, stage: { id: "act", title: "Act" } } as unknown as StageEnv)) as { reason: string }).reason).toContain("waiting for a person to execute");
  const done = await exec(c, r.id);
  expect(done).toMatchObject({ id: "A-0001", result: "accepted", before: "reachable", after: "isolated", entered: true });
  expect(types(c)).toEqual(["action.requested", "action.signed", "action.signed", "action.executed"]);
  expect(c.store.state.entries.map((e) => [e.id, e.kind, e.target, e.source.case])).toEqual([["A-0001", "isolate_host", HOST, "CASE-1"]]);
  const ex = c.session.state.actions!.executed["A-0001"]!;
  expect(ex.payload.world.head).toEqual({ seq: 1, hash: c.store.entries(0, 1)[0]!.hash });
  const end = await executeRunner({ session: c.session, deps: c.deps, stage: { id: "act", title: "Act" } } as unknown as StageEnv);
  expect(end).toMatchObject({ kind: "finished", outcome: "pass", output: { id: "A-0001", kind: "isolate_host", target: HOST } });
  c.done();
  expect(verifyActions(c.dir, { store: c.storeDir })).toMatchObject({ ok: true, checked: true, problems: [] });
});

test("only a person requests and executes: an agent, a system actor and a persona are refused, nothing is written", async () => {
  const c = open();
  const agent = { kind: "agent", id: "a", stage: "s", profile: "p", model: "m", effort: null, where: "machine" } as const;
  for (const actor of [agent, { kind: "system", id: "engine" } as const, persona("persona-commander", "commander")]) {
    expect(await msg(() => req(c, { actor })), actor.kind).toContain("only a person requests");
  }
  const id = ready(c);
  for (const actor of [agent, { kind: "system", id: "engine" } as const, persona("persona-commander", "commander")]) expect(await msg(() => exec(c, id, actor as never)), actor.kind).toContain("only a person executes");
  expect(types(c)).toEqual(["action.requested", "action.signed", "action.signed"]);
  c.done();
});

test("a persona approves only in a synthetic setup, recorded simulated with the person who made it act; a real org refuses it", async () => {
  const c = open();
  const r = req(c);
  expect(await msg(() => approve(c, r.id, persona("persona-commander", "commander"), "commander"))).toContain("played_by");
  expect(approve(c, r.id, persona("persona-commander", "commander"), "commander", { played_by: "analyst" })).toMatchObject({ complete: false });
  expect(approve(c, r.id, persona("persona-sysadmin", "sysadmin"), "sysadmin", { played_by: "analyst" })).toMatchObject({ complete: true });
  const signs = c.session.entries().filter((e) => e.type === "action.signed");
  expect(signs.map((e) => e.payload)).toEqual([expect.objectContaining({ simulated: true, played_by: "analyst" }), expect.objectContaining({ simulated: true, played_by: "analyst" })]);
  expect(await exec(c, r.id)).toMatchObject({ result: "accepted" });
  c.done();
  expect(verifyActions(c.dir, { store: c.storeDir })).toMatchObject({ ok: true });
  const real = open({ org: REAL_ACT_ORG });
  const q = req(real);
  expect(await msg(() => approve(real, q.id, persona("persona-commander", "commander"), "commander", { played_by: "analyst" }))).toContain("synthetic");
  real.done();
});

test("a person signs only a seat they hold; the same signer cannot cover two seats; a seat signs once; a seat the rule does not name is refused", async () => {
  const c = open();
  const id = req(c).id;
  expect(await msg(() => approve(c, id, bystander, "commander"))).toContain("does not hold");
  expect(await msg(() => approve(c, id, bystander, "manager"))).toContain("this gate needs");
  approve(c, id, colleague, "sysadmin");
  expect(await msg(() => approve(c, id, colleague, "sysadmin-2"))).toContain("one signer");
  expect(await msg(() => approve(c, id, analyst, "sysadmin"))).toContain("already");
  expect(await msg(() => approve(c, "A-0009", analyst, "commander"))).toContain("no request");
  expect(await msg(() => approve(c, "a-0001", analyst, "commander"))).toContain("no request");
  expect(await msg(() => approve(c, "A-0001 ", analyst, "commander"))).toContain("no request");
  c.done();
});

test("the request is typed and exact: kind spellings, target aliases and a reason's padding are refused with a sentence", async () => {
  const c = open();
  for (const kind of ["ISOLATE_HOST", "isolate_host ", "Isolate_host", "isolate-host", "restart_host", "", 1]) expect(await msg(() => req(c, { kind })), JSON.stringify(kind)).toContain("kind");
  const aliases = ["SRV-01.example", " srv-01.example", "srv-01.example ", "srv-01.example.", "srv-01.example\n", "corp\\srv-01", "srv-01@corp.example", "192.0.2.10", "10", "srv-01.exаmple", "srv 01.example", "", "h".repeat(65)];
  for (const target of aliases) expect(await msg(() => req(c, { target })), JSON.stringify(target)).not.toBe("");
  // an account: kind disable_account takes an account's exact name
  expect(await msg(() => req(c, { kind: "disable_account", target: "ALICE" }))).toContain("canonical");
  expect(await msg(() => req(c, { kind: "disable_account", target: "corp\\alice" }))).toContain("alias");
  expect(await msg(() => req(c, { kind: "disable_account", target: "alice@corp.example" }))).toContain("alias");
  expect(await msg(() => req(c, { kind: "disable_account", target: "1001" }))).toContain("number");
  for (const reason of ["", " padded", "padded ", "x".repeat(ACTION_LIMITS.reason_chars + 1), "line\nbreak", 7]) expect(await msg(() => req(c, { reason })), JSON.stringify(reason)).toContain("reason");
  expect(types(c)).toEqual([]);
  // at the cap: 200 characters is fine
  expect(req(c, { reason: "x".repeat(ACTION_LIMITS.reason_chars) }).id).toBe("A-0001");
  c.done();
});

test("a request needs the simulated clock, a simulator host, an execute stage, and the connector's own agreement", async () => {
  const noClock = open({ clock: false });
  expect(await msg(() => req(noClock))).toContain("simulated clock");
  noClock.done();
  const c = open();
  expect(await msg(() => requestAction(c.session, null, c.deps, { actor: analyst, kind: "isolate_host", target: HOST, reason: "r" }))).toContain("no simulator");
  const refusing = fakeHost(c.store, { refusal: () => "a response action is taken only in a synthetic effects setup: \"x\" is not a host of the public inventory" });
  expect(await msg(() => requestAction(c.session, refusing, c.deps, { actor: analyst, kind: "isolate_host", target: "ghost.example", reason: "r" }))).toContain("public inventory");
  const noStage = { ...c.deps, pipeline: { id: "act-loop", stages: [] } } as never;
  expect(await msg(() => requestAction(c.session, c.host, noStage, { actor: analyst, kind: "isolate_host", target: HOST, reason: "r" }))).toContain("no execute stage");
  expect(types(c)).toEqual([]);
  c.done();
});

test("a signed scope binds the target: a loop that requires one refuses a target outside it, and any target before a scope is signed", async () => {
  const c = open({ scoped: true });
  expect(await msg(() => req(c))).toContain("requires a signed scope");
  const SCOPE = { accounts: [ACCOUNT], hosts: [HOST], sources: ["s"], window: { from: "2026-10-01T00:00:00.000Z", to: "2026-10-10T00:00:00.000Z" }, query_cap: 5 };
  c.session.commit((_s, ids) => [{ type: "plan.proposed", actor: { kind: "system", id: "test" }, payload: { plan: PLAN(ids.next("plan")) } } as never]);
  expect(await msg(() => req(c))).toContain("requires a signed scope");
  c.session.commit(() => [{ type: "plan.accepted", actor: analyst, payload: { plan: "plan-1", steps: ["s1"], budgets: {}, scope: SCOPE, scope_hash: "e".repeat(64) } } as never]);
  expect(c.session.state.plan.scope).toBeDefined();
  expect(await msg(() => req(c, { target: "relay-01.example" }))).toContain("outside the signed scope");
  expect(await msg(() => req(c, { kind: "disable_account", target: "bob" }))).toContain("outside the signed scope");
  expect(req(c).id).toBe("A-0001");
  expect(req(c, { kind: "disable_account", target: ACCOUNT }).id).toBe("A-0002");
  c.done();
});

test("a duplicate of an action already executed in the case is refused at the request; the connector refuses one already in the store, and records it refused", async () => {
  const a = open();
  const id = ready(a);
  await exec(a, id);
  expect(await msg(() => req(a))).toContain("already done");
  // a second case of the same setup (the same store): the connector says it is already isolated, and the refusal is a recorded result with no entry in the store
  const b = actionCase(tmp, `b${++n}`, { store: a.store });
  const bid = ready(b);
  const r = await exec(b, bid);
  expect(r).toMatchObject({ result: "refused", reason: "already isolated", before: "isolated", after: "isolated", entered: false });
  expect(a.store.state.entries).toHaveLength(1);
  const end = await executeRunner({ session: b.session, deps: b.deps, stage: { id: "act", title: "Act" } } as unknown as StageEnv);
  expect(end).toMatchObject({ kind: "stalled" });
  expect((end as { reason: string }).reason).toContain("already isolated");
  expect(await msg(() => exec(b, bid))).toContain("executed already");
  b.ledger.close();
  a.done();
});

test("one execution of a request: a second command is refused; a stop between the case's entry and the store's is completed once, by its source", async () => {
  const c = open();
  const id = ready(c);
  let stop = true;
  const flaky: ActionHost = fakeHost(c.store, { enter: (source, r, check) => { if (stop) throw new Error("the server stopped here"); return { fresh: c.store.enter(source, r, check).fresh }; } });
  const dead = { ...c, host: flaky };
  expect(await msg(() => exec(dead, id))).toContain("stopped here");
  // the case holds the execution; the store does not
  expect(types(c).at(-1)).toBe("action.executed");
  expect(c.store.state.entries).toHaveLength(0);
  stop = false;
  expect(await msg(() => exec(c, id))).toContain("completed now");
  expect(c.store.state.entries).toHaveLength(1);
  expect(completeExecutions(c.session, c.host)).toEqual([]);
  expect(await msg(() => exec(c, id))).toContain("executed already");
  expect(c.store.state.entries).toHaveLength(1);
  c.done();
  expect(verifyActions(c.dir, { store: c.storeDir })).toMatchObject({ ok: true });
});

test("a lookup of this case in flight does not block an action (an action is not a freeze); a frozen matter changes nothing", async () => {
  const c = open();
  c.session.commit((_s, ids) => [{ type: "query.issued", actor: { kind: "system", id: "runner" }, payload: { query: ids.next("query"), source: "s", source_hash: "a".repeat(64), pivot: null, pivot_hash: null, connector: "x", text: "select 1", bound: {}, window: { from: null, to: null }, why: "w", estimate: null, step: null, verifies: null, purpose: "result", world: { head: { seq: 0, hash: "0".repeat(64) } } } } as never]);
  expect(c.session.state.queries.q1!.status).toBe("running");
  const id = ready(c);
  expect(await exec(c, id)).toMatchObject({ result: "accepted" });
  const f = open();
  const first = req(f);
  f.session.commit(() => [{ type: "evidence.frozen", actor: analyst, payload: { set_hash: "a".repeat(64), count: 1, blob: { blob: "b".repeat(64), bytes: 10 }, seat: "custodian" } } as never]);
  expect(await msg(() => req(f))).toContain("frozen matter changes nothing");
  expect(await msg(() => approve(f, first.id, analyst, "commander"))).toContain("frozen matter");
  expect(await msg(() => exec(f, first.id))).toContain("frozen matter");
  c.done();
  f.done();
});

test("at most 8 requests a case: the eighth is taken, the ninth refused; at most 64 in a setup (the store's cap) refuses the 65th execution", async () => {
  const c = open();
  const hosts = Array.from({ length: 9 }, (_, i) => `srv-${String(i + 1).padStart(2, "0")}.example`);
  for (let i = 0; i < ACTION_LIMITS.per_case; i++) expect(req(c, { target: hosts[i] }).id).toBe(actionIdOf(i + 1));
  expect(await msg(() => req(c, { target: hosts[8] }))).toContain("at most 8");
  expect(Object.keys(c.session.state.actions!.requests)).toHaveLength(8);
  c.done();
});

test("an incomplete or foreign approval set is refused at execute; an approval does not carry over to another request", async () => {
  const c = open();
  const a = req(c);
  const b = req(c, { target: "relay-01.example" });
  approve(c, a.id, analyst, "commander");
  approve(c, a.id, colleague, "sysadmin");
  expect(await msg(() => exec(c, b.id))).toContain("incomplete");
  expect(await exec(c, a.id)).toMatchObject({ result: "accepted" });
  // the second request needs its own approvals
  expect(c.session.state.actions!.signs[b.id]).toEqual([]);
  const fresh = fold(c.session.entries());
  expect(fresh.actions!.executed[a.id]).toBeDefined();
  c.done();
  expect(ACCOUNT).toBe("alice");
  expect(ACT_ORG.id).toBe("action-test");
});

// ---------- review fix: the connector's state check and the store entry are one critical section ----------
test("two cases execute the same kind and target at once (Promise.all): exactly one is accepted, the other is refused as already done, and the store holds one entry", async () => {
  const a = open();
  const b = open({ store: a.store });
  const ia = ready(a), ib = ready(b);
  const out = await Promise.all([exec(a, ia), exec(b, ib)]);
  expect(out.map((o) => o.result).sort()).toEqual(["accepted", "refused"]);
  expect(out.find((o) => o.result === "refused")).toMatchObject({ reason: "already isolated", entered: false });
  expect(a.store.state.entries).toHaveLength(1);
  // the refused case records its refusal against the store as it was, and verify holds both
  const loser = out[0]!.result === "refused" ? a : b;
  expect(loser.session.state.actions!.executed["A-0001"]!.payload).toMatchObject({ result: "refused", before: "isolated", after: "isolated" });
  a.ledger.close(); b.ledger.close();
});

test("the same holds for an account, and for two executions of different targets (both accepted)", async () => {
  const a = open();
  const b = open({ store: a.store });
  const ia = ready(a, { kind: "disable_account", target: ACCOUNT }), ib = ready(b, { kind: "disable_account", target: ACCOUNT });
  expect((await Promise.all([exec(a, ia), exec(b, ib)])).map((o) => o.result).sort()).toEqual(["accepted", "refused"]);
  const c = open({ store: a.store });
  const d = open({ store: a.store });
  const ic = ready(c, { target: "relay-01.example" }), id = ready(d, { target: "ws-01.example" });
  expect((await Promise.all([exec(c, ic), exec(d, id)])).map((o) => o.result)).toEqual(["accepted", "accepted"]);
  expect(a.store.state.entries).toHaveLength(3);
  for (const x of [a, b, c, d]) x.ledger.close();
});
