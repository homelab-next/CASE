// Server correctness: a read writes nothing, a case being packed does not stop the queue, over-long text is the sender's fault, a lookup holds an
// unload back.
import { afterEach, expect, test } from "bun:test";
import type { CaseSession } from "../../src/core/session";
import { Workbench, CaseRefused } from "../../src/core/workbench";
import { queueView } from "../../src/server/queue";
import type { CaseHub } from "../../src/server/hub";
import { served } from "../helpers/served";
import type { Served } from "../helpers/served";

let s: Served | null = null;
afterEach(async () => { await s?.close(); s = null; });
const human = { kind: "human", id: "analyst" } as const;

test("the explorer's graph is read without writing: a question left pending by a stopped process stays as it is", async () => {
  s = await served();
  const session: CaseSession = s.wb.createCase({ title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" }, human);
  session.commit((_s, ids) => [{ type: "agent.asked", actor: human, payload: { turn: ids.next("turn"), text: "q", left_out: [], added: [] } }]);
  const n = session.entries().length;
  expect((await s.get(`/api/cases/${session.id}/explorer/graph`)).status).toBe(200);
  expect((await s.get(`/api/cases/${session.id}/explorer/prefill`)).status).toBe(200);
  expect(session.entries()).toHaveLength(n);
});

test("the queue leaves out a case that is being unloaded, and answers", () => {
  const wb = { listCases: () => [{ id: "CASE-1", created_ts: "2026-11-27T00:00:00.000Z" }] } as unknown as Workbench;
  const hub = { read: () => { throw new CaseRefused("CASE-1 is being unloaded"); } } as unknown as CaseHub;
  expect(queueView(wb, hub, null)).toEqual({ rows: [], summary: null });
});

test("a reason too long for an entry is the request's fault, not the server's", async () => {
  s = await served();
  const id = await s.newCase();
  await s.toPlanGate(id);
  const res = await s.command(id, "stop", { reason: "r".repeat(900_000) });
  expect(res.status).toBe(400);
});

test("an unload waits for a lookup still on its way", async () => {
  s = await served();
  const id = await s.newCase();
  let done!: () => void;
  const work = new Promise<void>((resolve) => { done = resolve; });
  s.app.hub.lookup(id, work);
  let ended = false;
  const unload = s.app.hub.unload(id, human).catch(() => null).then(() => { ended = true; });
  await Bun.sleep(50);
  expect(ended).toBe(false);
  done();
  await unload;
  expect(ended).toBe(true);
});
