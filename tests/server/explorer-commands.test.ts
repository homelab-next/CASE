// Slice 19, task 2: the explorer's routes and commands over the server. The three routes read only; the two commands write a person's plan.
import { afterEach, expect, test } from "bun:test";
import { explore } from "pivot/plan/explore";
import { explorerGraph } from "pivot/plan/graph";
import type { ExplorerEdit, ExplorerPrefill } from "../../src/core/explorer";
import { verifyCase } from "../../src/core/verify";
import { prefillOf } from "../../src/pipeline/explorer";
import { served } from "../helpers/served";
import type { Served } from "../helpers/served";
import { signStage, SIGNER, writeOrg } from "../helpers/seats";

let s: Served;
const cases: string[] = [];
afterEach(async () => {
  try {
    for (const id of cases) expect(s.app.hub.read(id).state.skipped).toEqual([]);
  } finally {
    cases.length = 0;
    await s?.close();
  }
});
const state = (id: string) => s.app.hub.read(id).state;
const types = (id: string): string[] => s.entries(id).map((e) => e.type);
const atGate = async (opts: Parameters<typeof served>[0] = {}): Promise<string> => {
  s = await served(opts);
  const id = await s.newCase();
  cases.push(id);
  await s.toPlanGate(id);
  return id;
};
const prefill = async (id: string): Promise<ExplorerPrefill> => (await (await s.get(`/api/cases/${id}/explorer/prefill`)).json()) as ExplorerPrefill;
/** The person's change to the agent's explorer: keep its picks and add one waypoint. */
const withWaypoint = (p: ExplorerPrefill): ExplorerEdit => ({ ...p.edit, picks: [...p.edit.picks, { goal: null, hops: ["address_to_wifi"] }] });

test("the three routes read only: the ledger does not move, and what they answer is what PATH's functions say on the case's frame", async () => {
  const id = await atGate();
  const before = s.entries(id).length;
  const registry = s.app.hub.engine(id).bound.registry;
  const graph = await s.get(`/api/cases/${id}/explorer/graph`);
  expect(graph.status).toBe(200);
  expect(await graph.json()).toEqual(JSON.parse(JSON.stringify(explorerGraph(registry))));
  const p = await prefill(id);
  expect(p).toEqual(JSON.parse(JSON.stringify(prefillOf(state(id).plan.current!, { window: state(id).meta!.window, limits: { max_hops: 4, max_weight: null, allow_unconfirmed: false } }))));
  expect(p.plan).toBe(state(id).plan.current!.id);
  expect(p.edit.picks.length).toBeGreaterThan(0);
  const req = { starts: [{ type: "address", value: "198.51.100.77" }], goals: [{ kind: "type", type: "account" }], sort: "hops" };
  const found = await s.post(`/api/cases/${id}/explorer/explore`, req);
  expect(found.status).toBe(200);
  const want = explore(registry, s.app.hub.engine(id).bound.runner.observables, { ...req, window: p.window, limits: p.limits } as never);
  expect(await found.json()).toEqual(JSON.parse(JSON.stringify(want)));
  expect(s.entries(id).length).toBe(before);
});

test("prefill is null for a case with no plan at the gate; a search over a cap or a bad body is a sentence, not a crash", async () => {
  s = await served();
  const fresh = await s.newCase();
  cases.push(fresh);
  expect(await (await s.get(`/api/cases/${fresh}/explorer/prefill`)).json()).toBeNull();
  expect((await s.post(`/api/cases/${fresh}/explorer/explore`, { starts: [], goals: [] })).status).toBe(409);
  const id = await atGate();
  const many = await s.post(`/api/cases/${id}/explorer/explore`, { starts: Array.from({ length: 51 }, () => ({ type: "address", value: "198.51.100.77" })), goals: [{ kind: "type", type: "account" }] });
  expect(many.status).toBe(400);
  expect(await many.json()).toEqual({ ok: false, refused: ["at most 50 starts"] });
  const taken = await s.post(`/api/cases/${id}/explorer/explore`, { starts: [{ type: "address", value: "198.51.100.77" }], goals: [{ kind: "type", type: "account" }], taken: ["nope"] });
  expect(taken.status).toBe(400);
  expect(await taken.json()).toEqual({ ok: false, refused: ["taken 1: there is no pivot nope"] });
  for (const bad of [{ goals: [] }, { starts: [], goals: [], window: { from: null, to: null } }, { starts: [], goals: [{ kind: "x" }] }, { starts: [], goals: [], sort: "big" }]) {
    expect((await s.post(`/api/cases/${id}/explorer/explore`, bad)).status).toBe(400);
  }
  expect(s.entries(id).length).toBe(types(id).length);
});

test("the other views may not read the explorer", async () => {
  s = await served({ role: "requester" });
  for (const path of ["graph", "prefill"]) expect((await s.get(`/api/cases/CASE-1/explorer/${path}`)).status).toBe(403);
  expect((await s.post("/api/cases/CASE-1/explorer/explore", { starts: [], goals: [] })).status).toBe(403);
});

test("propose_explorer_plan writes the person's plan.proposed and nothing more; accept_plan then accepts it", async () => {
  const id = await atGate();
  const p = await prefill(id);
  const before = s.entries(id).length;
  const r = await s.command(id, "propose_explorer_plan", { edit: withWaypoint(p) as never });
  expect(r.status).toBe(200);
  await s.app.hub.idle();
  expect(types(id).slice(before)).toEqual(["plan.proposed"]);
  expect(state(id).plan.status).toBe("proposed");
  const plan = state(id).plan.current!;
  expect(plan.id).not.toBe(p.plan);
  expect(plan.steps.some((x) => x.pivot === "address_to_wifi")).toBe(true);
  expect(plan.explorer?.basis).toBe(p.plan);
  // the form the person saw is the old plan: editing from it again is refused, writing nothing
  const len = s.entries(id).length;
  expect(await s.command(id, "propose_explorer_plan", { edit: withWaypoint(p) as never })).toEqual({ status: 409, body: { ok: false, refused: ["a newer plan arrived; review it before editing"] } });
  expect(s.entries(id).length).toBe(len);
  const costly = plan.steps.find((x) => !x.free)!;
  expect((await s.command(id, "accept_plan", { plan: plan.id, budgets: { [costly.id]: 1 } })).status).toBe(200);
  await s.app.hub.idle();
  expect(state(id).plan.status).toBe("accepted");
  expect(verifyCase(s.app.hub.read(id).dir).ok).toBe(true);
});

test("accept_explorer_plan is one commit by the person; refused arguments write nothing", async () => {
  const id = await atGate();
  const p = await prefill(id);
  const len = s.entries(id).length;
  for (const args of [{ edit: { ...withWaypoint(p), basis: "plan-9" } }, { edit: withWaypoint(p), budgets: { address_to_wifi: 1 } }, { edit: withWaypoint(p), option: "x" }, { edit: withWaypoint(p), seat: "me" }]) {
    expect((await s.command(id, "accept_explorer_plan", args as never)).status).toBe(409);
  }
  expect((await s.command(id, "accept_explorer_plan", { edit: withWaypoint(p) as never, extra: 1 } as never)).status).toBe(400);
  expect(s.entries(id).length).toBe(len);
  const r = await s.command(id, "accept_explorer_plan", { edit: withWaypoint(p) as never, budgets: { address_to_verdict: 2 } });
  expect(r.status).toBe(200);
  await s.app.hub.idle();
  const added = s.entries(id).slice(len);
  expect(added.slice(0, 2).map((e) => e.type)).toEqual(["plan.proposed", "plan.accepted"]);
  expect(added.slice(0, 2).every((e) => e.actor.kind === "human" && e.ts === added[0]!.ts)).toBe(true);
  expect(added.map((e) => e.type)).toContain("gate.passed");
  expect(state(id).plan.budgets).toEqual({ [state(id).plan.current!.steps.find((x) => x.pivot === "address_to_verdict")!.id]: 2 });
  expect(verifyCase(s.app.hub.read(id).dir).ok).toBe(true);
});

test("at a plan gate with a rule, accept_explorer_plan signs as the seat named, in the same commit, and the ledger verifies", async () => {
  const id = await atGate({ before: (root) => { writeOrg(root, { synthetic: false }); signStage(root, "plan", "{ seats: [soc-analyst] }"); }, config: { user: SIGNER, org: "acme-test" } });
  const p = await prefill(id);
  const len = s.entries(id).length;
  expect(await s.command(id, "accept_explorer_plan", { edit: withWaypoint(p) as never, seat: "ao" }))
    .toEqual({ status: 409, body: { ok: false, refused: ["seat ao acts as authorizing-official; this gate needs soc-analyst"] } });
  expect(s.entries(id).length).toBe(len);
  const r = await s.command(id, "accept_explorer_plan", { edit: withWaypoint(p) as never, seat: "soc-l2", note: "my own edit", budgets: { address_to_verdict: 2 } });
  expect(r.status).toBe(200);
  await s.app.hub.idle();
  const added = s.entries(id).slice(len);
  expect(added.slice(0, 3).map((e) => e.type)).toEqual(["plan.proposed", "gate.signed", "plan.accepted"]);
  const plan = state(id).plan.current!;
  expect(added[1]!.payload).toMatchObject({ gate: "plan", seat: "soc-l2", plan: plan.id, note: "my own edit" });
  expect(state(id).plan.status).toBe("accepted");
  const report = verifyCase(s.app.hub.read(id).dir);
  expect(report.ok).toBe(true);
});
