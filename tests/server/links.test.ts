// Slice 19, Task 4: the links read and the accept and decline routes. A synthetic workbench with the sample org; the sender's publish is the person's (analyst),
// the request is for the authorizing-official seat, which persona-ao and sam hold and analyst, the requester, may not use.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SAMPLE_START, SAMPLE_WINDOW } from "../../scripts/make-sample-data";
import { compose } from "../../src/cli/compose";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { LinksView } from "../../src/core/wire";
import type { CaseSession } from "../../src/core/session";
import type { Actor, Draft, Product } from "../../src/core/types";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { createApp } from "../../src/server/app";
import type { App } from "../../src/server/app";
import { loaded, ORG } from "../helpers/signed-case";
import { sampleRoot } from "../helpers/sample-root";

const human: Actor = { kind: "human", id: "analyst" };
const ENGINE: Actor = { kind: "system", id: "engine" };
const AO = "authorizing-official";
const ORG2 = { ...ORG, persons: [{ id: "analyst", holds: [{ seat: "soc-l2" }, { seat: "ao" }] }, { id: "sam", holds: [{ seat: "ao" }] }] };
const ORIGIN = "http://127.0.0.1:47475";
const SECRET = "the summary the links read must never carry";
const AT = "2026-11-30T09:00:00.000Z";

let dir: string;
let sample: ReturnType<typeof sampleRoot>;
let config: Config;
let wb: Workbench;
let composed: ReturnType<typeof compose>;
let app: App;
let errors: unknown[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "links-"));
  sample = sampleRoot(dir);
  errors = [];
  const base = loadConfig({ env: {}, home: dir, repoRoot: dir });
  config = { ...base, data_dir: join(dir, "wb"), roots: [{ path: sample.root, trusted: true, credentials: [] }], synthetic: true, loops: { ...base.loops, store: join(dir, "wb", "loops"), imports: join(dir, "wb", "imported") } };
  mkdirSync(join(sample.root, "loops"), { recursive: true });
  for (const id of ["sender", "intake-triage"]) writeFileSync(join(sample.root, "loops", `${id}.yaml`), JSON.stringify({
    kind: "loop", id, title: id, version: 1, profile: "investigation", entry: "frame", outputs: { findings: { from: "findings" } },
    stages: [{ id: "frame", title: "Frame", order: 1, runs: "agent", role: "frame", tools: [], schema: "frame-output", model: { provider: "scripted", model: "sample-run", effort: null }, on_pass: null, on_fail: null }],
    handoffs: [{
      id: "tp-hub", edge: "request", loop: "investigation", on_product: { kind: "assessment" }, signers: { seats: [AO], sod: ["not-requester"] },
      inputs: { question: "case.question", observables: "case.observables", window: "case.window" },
    }],
  }));
  wb = Workbench.open(config.data_dir, { onError: (e) => void errors.push(e), synthetic: true });
  composed = compose(config, wb);
  composed.deps.org = loaded(ORG2, true);
  composed.deps.synthetic = true;
  app = createApp({ config, wb, deps: composed.deps, problems: [], assets: { html: "", js: "", css: "" }, origin: ORIGIN, onError: (e) => void errors.push(e), now: () => AT });
});
afterEach(async () => {
  await app.close();
  try { composed.close(); } catch { /* closed */ }
  try { wb.close(); } catch { /* closed */ }
  sample.close();
  rmSync(dir, { recursive: true, force: true });
  expect(errors).toEqual([]);
});

const send = (path: string, init: RequestInit = {}): Promise<Response> => app.handle(new Request(`${ORIGIN}${path}`, { ...init, headers: { host: "127.0.0.1:47475", origin: ORIGIN, "content-type": "application/json" } }));
const post = (path: string, body: unknown): Promise<Response> => send(path, { method: "POST", body: JSON.stringify(body) });
const links = async (id: string): Promise<LinksView> => (await send(`/api/cases/${id}/links`)).json() as Promise<LinksView>;

/** A sender whose run published, and the handoff fired by the host: CASE-1 and its receiver CASE-2. */
async function requested(loop = "sender"): Promise<{ sender: CaseSession; receiver: CaseSession }> {
  const sender = wb.createCase({ title: "Sample", asked: "Who?", why: "test", starting: [SAMPLE_START], window: SAMPLE_WINDOW, objective: "sample-objective", marking: "TLP:GREEN" }, human, { loop });
  app.hub.engine(sender.id).start(human);
  const product = { objective: "o", question: "q", marking: "TLP:AMBER", summary: SECRET, key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "a", sources: [], assumptions: [], change: "" } as unknown as Product;
  const run = sender.state.run.id!;
  const draft: Draft = { n: 1, hash: sha256Hex(canonical(product as unknown as Json)), author: ENGINE, product, reason: "r" };
  sender.commit(() => [
    { type: "draft.revised", actor: ENGINE, payload: { draft }, run, stage: "frame" },
    { type: "product.published", actor: human, payload: { n: 1, draft_hash: draft.hash, head_hash: "h", dir: "published/1", bundle: sender.blobs.put("{}") }, run, stage: "frame" },
  ]);
  await app.hub.completeHandoffs();
  return { sender, receiver: wb.session("CASE-2") };
}

test("the links read shows both sides with ids, loops, edge and status and no content, and the request with whether this person may decide it", async () => {
  const { sender } = await requested();
  const a = await links(sender.id);
  expect(a.links).toEqual([expect.objectContaining({ edge: "request", direction: "out", case: "CASE-2", loop: "investigation", status: "made" })]);
  expect(a.awaiting).toBeNull();
  const b = await links("CASE-2");
  expect(b.links).toEqual([expect.objectContaining({ edge: "request", direction: "in", case: sender.id, status: "requested" })]);
  expect(b.awaiting).toMatchObject({ status: "requested", sender: sender.id, requested_by: "analyst", seats: [AO], sod: ["not-requester"], may: false });
  expect(b.awaiting!.why).toMatch(/requester/);
  expect(JSON.stringify([a, b])).not.toContain(SECRET);
});

test("accept by the publish signer is refused in the server's words, and nothing starts", async () => {
  const { receiver } = await requested();
  const res = await post("/api/cases/CASE-2/handoff/accept", {});
  expect(res.status).toBe(409);
  expect(((await res.json()) as { refused: string[] }).refused.join(" ")).toMatch(/requester/);
  expect(receiver.state.run.status).toBe("none");
});

test("a persona of the bound synthetic org accepts, recorded simulated and played by the person, and the receiver's run starts to its first gate", async () => {
  const { sender, receiver } = await requested();
  const res = await post("/api/cases/CASE-2/handoff/accept", { persona: "persona-ao", note: "taking it" });
  expect(res.status).toBe(200);
  await app.hub.idle();
  expect(receiver.state.handoffs!.received!.decided).toMatchObject({ outcome: "accepted", seat: "ao", simulated: true, played_by: "analyst", note: "taking it" });
  expect(receiver.state.run).toMatchObject({ status: "waiting", waiting: "plan" });
  expect(sender.state.handoffs!.made[`${sender.state.run.id}/tp-hub/0`]!.status).toBe("accepted");
  expect((await links("CASE-2")).awaiting).toMatchObject({ status: "accepted", decided_by: "persona-ao", simulated: true });
});

test("decline stores the note and starts nothing; a decided request is not decided twice", async () => {
  const { receiver } = await requested();
  const res = await post("/api/cases/CASE-2/handoff/decline", { persona: "persona-ao", note: "not ours" });
  expect(res.status).toBe(200);
  expect(receiver.state.handoffs!.received).toMatchObject({ status: "declined", decided: { note: "not ours" } });
  expect(receiver.state.run.status).toBe("none");
  expect((await post("/api/cases/CASE-2/handoff/accept", { persona: "persona-ao" })).status).toBe(409);
});

test("a persona is refused when the setup is not synthetic; the body never names an actor or a field it should not have; a leader view may not read or decide", async () => {
  await requested();
  composed.deps.synthetic = false;
  expect((await post("/api/cases/CASE-2/handoff/accept", { persona: "persona-ao" })).status).toBe(409);
  composed.deps.synthetic = true;
  expect((await post("/api/cases/CASE-2/handoff/accept", { actor: { kind: "human", id: "sam" } })).status).toBe(400);
  expect((await post("/api/cases/CASE-2/handoff/accept", { colour: "red" })).status).toBe(400);
  expect((await post("/api/cases/CASE-2/handoff/accept", { note: 4 })).status).toBe(400);
  expect((await send("/api/cases/CASE-9/links")).status).toBe(404);
  config.role = "leader";
  expect((await send("/api/cases/CASE-2/links")).status).toBe(403);
  expect((await post("/api/cases/CASE-2/handoff/accept", {})).status).toBe(403);
});

test("the triage queue's row of the sender says where its handoff stands: requested, then accepted", async () => {
  await requested("intake-triage");
  const row = async (): Promise<Record<string, unknown>> => ((await (await send("/api/queue")).json()) as { rows: Record<string, unknown>[] }).rows.find((r) => r.case === "CASE-1")!;
  expect((await row()).handoff).toBe("requested");
  await post("/api/cases/CASE-2/handoff/accept", { persona: "persona-ao" });
  await app.hub.idle();
  expect((await row()).handoff).toBe("accepted");
});
