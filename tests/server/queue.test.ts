// Slice 18, Task 8: GET /api/queue. Triage cases of a temporary data folder with hand-made ledgers (cases made, drafts and publications written
// through the real session API); the read gives rows, statuses, the seats a published route reaches, a score only once an answer is set, and the
// class-balanced summary; and it never holds a truth, a storyline or an answer's text.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { orgOf } from "../../src/core/org";
import type { AnswerPart } from "../../src/core/parts";
import { queueScore } from "../../src/core/queue";
import type { QueueRow } from "../../src/core/queue";
import type { CaseSession } from "../../src/core/session";
import type { Disposition, Route } from "../../src/core/triage";
import type { Actor, Product } from "../../src/core/types";
import type { QueueRowView, QueueView } from "../../src/core/wire";
import { setKnownAnswer } from "../../src/pipeline/improve/answers";
import { served } from "../helpers/served";
import type { Served } from "../helpers/served";

const REPO = join(import.meta.dir, "..", "..");
const human: Actor = { kind: "human", id: "analyst" };
const agent: Actor = { kind: "agent", id: "analyst", stage: "assemble-triage", profile: "intake-triage", model: "m", effort: null, where: "machine" };
const WINDOW = { from: "2026-03-01T00:00:00.000Z", to: "2026-03-02T00:00:00.000Z" };
/** What the answers say; none of it may be in the read. */
const CLAIM = "A nightly package build on the build host tripped the temp-folder rule";
const STORYLINE = "password-spray";
const TRUTH_COSTS = { fp: { "benign-tp": 100, "tp-escalate": 300, duplicate: 300, "needs-info": 200 }, "benign-tp": { fp: 100, "tp-escalate": 300, duplicate: 300, "needs-info": 200 },
  "tp-escalate": { fp: 1000, "benign-tp": 1000, duplicate: 1000, "needs-info": 500 } } as const;

let s: Served;
beforeAll(async () => { s = await served(); });
afterAll(async () => { const d = s.dir; await s.close(); rmSync(d, { recursive: true, force: true }); });

let n = 0;
/** A triage case on the loop intake-triage (the loop need not be loaded: the read looks at the case's own ledger). */
function triageCase(over: { why?: string; item?: string; loop?: string | null } = {}): CaseSession {
  n++;
  const item = over.item ?? `q-20260301-${String(n).padStart(4, "0")}`;
  const id = s.wb.createCase({
    title: `[synthetic] Alerts on ws-${n}: a rule`, asked: `Is the alert group ${item} on ws-${n} (1 alerts from 2026-03-01T01:00:00.000Z: a rule) malicious, and what should happen next?`,
    why: over.why ?? "synthetic task, seed 1", starting: [{ type: "alert", value: `17000000${n}0.00000${n}` }, { type: "host", value: `ws-${n}` }], window: WINDOW, objective: null, marking: "TLP:GREEN",
  }, human, over.loop === null ? {} : { loop: over.loop ?? "intake-triage" }).id;
  return s.app.hub.read(id);
}
const finding = { id: "f1", statement: "The alerts were disposed.", likelihood: "likely", confidence: "low" as const, confidence_basis: "b", cites: [], assumptions: [], reasoning: "r" };
const tnProduct = (disposition: Disposition, route: Route, route_seats: string[], alerts: string[]): Product => ({
  objective: "o", question: "q", marking: "TLP:GREEN", summary: "s", key_findings: [finding], gaps_and_limits: "g", alternatives: "a", assessment: "x", sources: [], assumptions: [], change: "first judgment",
  kind: "triage-note", variant: "alert", disposition, route, route_seats, alerts,
  ...(disposition === "tp-escalate" ? { entities: [{ role: "affected" as const, type: "host", value: "ws-1", cites: ["c1"] }] } : { cause: { text: "a routine job", cites: ["c1"] } }),
});
/** The note drafted by the agent, and (when `publish`) published: the entries a run's assemble and approve write. */
function draftTn(x: CaseSession, disposition: Disposition, route: Route, seats: string[], publish: boolean): Product {
  const alerts = x.state.meta!.starting.filter((o) => o.type === "alert").map((o) => o.value);
  const product = tnProduct(disposition, route, seats, alerts);
  const hash = sha256Hex(canonical(product as unknown as Json));
  const n1 = x.state.drafts.length + 1;
  x.commit(() => [{ type: "draft.revised", actor: agent, payload: { draft: { n: n1, hash, author: agent, product, reason: "triage" } } }]);
  if (publish) {
    const bundle = x.blobs.put(canonical({}));
    x.commit((st) => [{ type: "product.published", actor: human, payload: { n: st.published.length + 1, draft_hash: hash, head_hash: "0".repeat(64), dir: `published/${st.published.length + 1}`, bundle } }]);
  }
  return product;
}
const row = (v: QueueView, id: string): QueueRowView => v.rows.find((r) => r.case === id)!;
const read = async (): Promise<{ text: string; view: QueueView }> => {
  const res = await s.get("/api/queue");
  expect(res.status).toBe(200);
  const text = await res.text();
  return { text, view: JSON.parse(text) as QueueView };
};
const costPart = (truth: Disposition): AnswerPart => ({ id: "disposition", scorer: "cost", field: "disposition", truth, costs: { ...TRUTH_COSTS[truth as keyof typeof TRUTH_COSTS] } } as unknown as AnswerPart);
const routePart = (truth: Route, credit: Partial<Record<Route, number>>, weight: number): AnswerPart => ({ id: "route", scorer: "label", field: "route", weight, truth, credit } as unknown as AnswerPart);
function answer(x: CaseSession, parts: AnswerPart[], claims_weight: number): void {
  setKnownAnswer(x, { runner: s.app.hub.deps.runner }, { product: 1, text: CLAIM, findings: [], marking: "TLP:GREEN", actor: human, parts, claims_weight });
}

test("one row per triage case: its item, first alert, status and mark; a case of another loop, an improve case and a plain case are no rows", async () => {
  const fresh = triageCase({ item: "q-20260301-0101" });
  const seeded = triageCase({ why: "seeded synthetic task, seed 1" });
  // a case of the investigation loop, and an improve case: neither is a row
  const other = await s.newCase({ title: "Odd traffic" });
  const improve = ((await (await s.post("/api/improve", { loop: "investigation", case_type: "unknown-device", tasks: 1, candidates: 1, marking: "TLP:AMBER" })).json()) as { id: string }).id;
  // a case of no triage loop whose latest draft is a triage note is a row
  const drafted = triageCase({ loop: null });
  draftTn(drafted, "fp", "close", [], false);
  const { view } = await read();
  const ids = view.rows.map((r) => r.case);
  expect(ids).toContain(fresh.id); expect(ids).toContain(seeded.id); expect(ids).toContain(drafted.id);
  expect(ids).not.toContain(other); expect(ids).not.toContain(improve);
  expect(row(view, fresh.id)).toMatchObject({ title: fresh.state.meta!.title, item: "q-20260301-0101", alert: fresh.state.meta!.starting[0]!.value, status: "new", seeded: false, disposition: null, route: null, route_seats: null, seats: null, score: null });
  expect(row(view, fresh.id).opened).toBe(fresh.state.meta === null ? "" : s.wb.listCases().find((c) => c.id === fresh.id)!.created_ts);
  expect(row(view, seeded.id).seeded).toBe(true);
  // a drafted, unpublished note shows no disposition
  expect(row(view, drafted.id)).toMatchObject({ status: "new", disposition: null, route: null });
  for (const x of [fresh, seeded, drafted]) expect(x.state.skipped).toEqual([]);
});

test("the status follows the run: plan gate, working, publish gate, published, stopped", async () => {
  const stages = [
    { id: "plan", title: "Plan", phase: null, runs: "agent" as const, gate: "plan" as const, reviews: false, model: null },
    { id: "assemble-triage", title: "Assemble", phase: null, runs: "agent" as const, gate: null, reviews: false, model: null },
    { id: "publish", title: "Publish", phase: null, runs: "agent" as const, gate: "publish" as const, reviews: false, model: null },
  ];
  const start = (x: CaseSession): void => { x.commit((_, ids) => [{ type: "run.started", actor: human, payload: { run: ids.next("run"), pipeline: "intake-triage", pipeline_hash: "0".repeat(64), stages } }]); };
  const at = triageCase(); start(at);
  at.commit(() => [{ type: "gate.waiting", actor: human, payload: { gate: "plan" } }]);
  const working = triageCase(); start(working);
  const atPublish = triageCase(); start(atPublish);
  atPublish.commit(() => [{ type: "gate.waiting", actor: human, payload: { gate: "publish" } }]);
  const stopped = triageCase(); start(stopped);
  stopped.commit(() => [{ type: "run.finished", actor: human, payload: { outcome: "stopped", reason: "the person stopped it" } }]);
  const done = triageCase(); draftTn(done, "benign-tp", "close", [], true);
  const { view } = await read();
  expect([at, working, atPublish, stopped, done].map((x) => row(view, x.id).status)).toEqual(["plan gate", "working", "publish gate", "stopped", "published"]);
  for (const x of [at, working, atPublish, stopped, done]) expect(x.state.skipped).toEqual([]);
});

test("a published note shows its disposition, route and the seat kinds it reaches; with the org bound, the seats acting as them (acme: incident-response to ir-lead)", async () => {
  const plain = triageCase(); draftTn(plain, "tp-escalate", "incident-response", ["incident-commander"], true);
  const { view: none } = await read();
  expect(row(none, plain.id)).toMatchObject({ status: "published", disposition: "tp-escalate", route: "incident-response", route_seats: ["incident-commander"], seats: null });
  // the org the run bound: the synthetic acme, put in the case as the engine puts it
  const acme = orgOf(Bun.YAML.parse(readFileSync(join(REPO, "synth", "root", "orgs", "acme.yaml"), "utf8")));
  const bytes = canonical(acme as unknown as Json);
  const bound = triageCase();
  bound.commit(() => [{ type: "org.bound", actor: human, payload: { org: acme.id, version: acme.version, hash: sha256Hex(bytes), blob: bound.blobs.put(bytes), synthetic: true } }]);
  bound.commit((_, ids) => [{ type: "run.started", actor: human, payload: { run: ids.next("run"), pipeline: "intake-triage", pipeline_hash: "0".repeat(64), stages: [] } }]);
  draftTn(bound, "fp", "detection-engineering", ["soc-analyst", "infrastructure-engineer"], true);
  const ir = triageCase();
  ir.commit(() => [{ type: "org.bound", actor: human, payload: { org: acme.id, version: acme.version, hash: sha256Hex(bytes), blob: ir.blobs.put(bytes), synthetic: true } }]);
  ir.commit((_, ids) => [{ type: "run.started", actor: human, payload: { run: ids.next("run"), pipeline: "intake-triage", pipeline_hash: "0".repeat(64), stages: [] } }]);
  draftTn(ir, "tp-escalate", "incident-response", ["incident-commander"], true);
  const { view } = await read();
  expect(row(view, ir.id).seats).toEqual([{ kind: "incident-commander", seats: ["ir-lead"] }]);
  expect(row(view, bound.id).seats).toEqual([{ kind: "soc-analyst", seats: ["soc-l1", "soc-l2", "soc-l3", "shift-lead"] }, { kind: "infrastructure-engineer", seats: [] }]);
  for (const x of [plain, bound, ir]) expect(x.state.skipped).toEqual([]);
});

test("a score only when the case holds a known answer; the summary is queueScore over the scored rows that are not seeded; no truth, storyline or claim is in the JSON", async () => {
  const q0 = await read();
  const before = q0.view.rows.filter((r) => r.score !== null).length;
  expect(before).toBe(0);
  expect(q0.view.summary).toBeNull();
  // fp answered fp: 1000. tp-escalate answered fp: a cost of 1000. benign-tp answered fp: a cost of 100. A seeded fp answered tp-escalate: scored, left out.
  const a = triageCase(); draftTn(a, "fp", "detection-engineering", ["soc-analyst", "infrastructure-engineer"], true);
  const b = triageCase(); draftTn(b, "fp", "close", [], true);
  const c = triageCase(); draftTn(c, "fp", "close", [], true);
  const d = triageCase({ why: "seeded synthetic task, seed 1" }); draftTn(d, "tp-escalate", "investigation", ["soc-analyst"], true);
  const unanswered = triageCase(); draftTn(unanswered, "fp", "close", [], true);
  answer(a, [costPart("fp"), routePart("detection-engineering", { close: 800 }, 50)], 50);
  answer(b, [costPart("tp-escalate"), routePart("incident-response", { investigation: 800 }, 20)], 20);
  answer(c, [costPart("benign-tp"), routePart("close", { "detection-engineering": 800 }, 50)], 50);
  answer(d, [costPart("fp"), routePart("detection-engineering", { close: 800 }, 50)], 50);
  const { text, view } = await read();
  expect([a, b, c, d].map((x) => row(view, x.id).score)).toEqual([1000, 0, 900, 0]);
  expect(row(view, unanswered.id).score).toBeNull();
  // d: tp-escalate answered where fp was true: its route is not credited and its cost is 300, so 0
  const rows: QueueRow[] = [
    { case: a.id, item: null, seeded: false, truth: "fp", answered: "fp", score: 1000, cost: 0 },
    { case: b.id, item: null, seeded: false, truth: "tp-escalate", answered: "fp", score: 0, cost: 1000 },
    { case: c.id, item: null, seeded: false, truth: "benign-tp", answered: "fp", score: 900, cost: 100 },
    { case: d.id, item: null, seeded: true, truth: "fp", answered: "tp-escalate", score: 0, cost: 300 },
  ];
  expect(view.summary).toEqual(queueScore(rows));
  expect(view.summary).toMatchObject({ scored: 3, cost: 1100, score: 633 });
  expect(view.summary!.matrix["tp-escalate"].fp).toBe(1);
  // nothing of a truth, a storyline or an answer
  for (const secret of ["synth-truth", "ground-truth", "truth/", STORYLINE, CLAIM, "claims_weight", "\"parts\"", "\"costs\""]) expect(text).not.toContain(secret);
  for (const x of [a, b, c, d, unanswered]) expect(x.state.skipped).toEqual([]);
});

test("a view that may not read the queue is refused", async () => {
  const closed = await served({ role: "requester" });
  try {
    expect((await closed.get("/api/queue")).status).toBe(403);
  } finally {
    const d = closed.dir; await closed.close(); rmSync(d, { recursive: true, force: true });
  }
});
