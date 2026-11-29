// Slice 17, Task 6: the engine binds the org, records each gate's effective rule, and lets a person (and, in a synthetic setup, a persona) sign
// as a seat; the sign-off that completes the quorum passes the gate in the same commit, and a decision gate records the decision.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Json } from "../../src/core/canonical";
import { canonical } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { orgOf, orgProblem, REQUESTER } from "../../src/core/org";
import type { Org } from "../../src/core/org";
import type { CaseSession } from "../../src/core/session";
import { fold, latestDraft } from "../../src/core/state";
import type { CaseState } from "../../src/core/state";
import type { Actor, Entry, Product } from "../../src/core/types";
import { Workbench } from "../../src/core/workbench";
import { loadProfile } from "../../src/agents/context";
import { Providers } from "../../src/agents/providers";
import { ScriptedProvider } from "../../src/agents/providers/scripted";
import type { ScriptReply } from "../../src/agents/providers/scripted";
import { loadConfig } from "../../src/modules/config";
import type { LoadedOrg } from "../../src/modules/org";
import { loadRoles } from "../../src/reference/roles";
import { Engine, RunRefused } from "../../src/pipeline/engine";
import type { EngineDeps, StageEnd, StageRunner } from "../../src/pipeline/engine";
import { loadPipeline } from "../../src/pipeline/manifests";
import type { Pipeline, Role, StageManifest } from "../../src/pipeline/manifests";
import { publishRunner } from "../../src/pipeline/stages/publish";
import { feedbackRunner } from "../../src/pipeline/stages/feedback";
import { addStatement } from "../../src/pipeline/person";
import { PublishRefused } from "../../src/pipeline/publish";
import { SignRefused } from "../../src/pipeline/signoff";
import { Ledger } from "../../src/core/ledger";
import { verifySeats } from "../../src/core/verify";
import { card } from "../helpers/entries";
import { PLAN, START, WINDOW } from "../helpers/tools-fixture";
import { sampleRoot } from "../helpers/sample-root";

const human: Actor = { kind: "human", id: "analyst" };
const planner: Actor = { kind: "agent", id: "planner", stage: "plan", profile: "investigation", model: "m", effort: null, where: "machine" };
const PASS: Extract<StageEnd, { kind: "finished" }> = { kind: "finished", outcome: "pass", draft_hash: null, output: null, reason: null };
const say = (x: unknown): ScriptReply => ({ content: JSON.stringify(x) });
const TITLES = Array.from({ length: 8 }, (_, i) => say({ title: `Title ${i + 1}`, note: `Note ${i + 1}` }));

let dir: string;
let sample: ReturnType<typeof sampleRoot>;
let wb: Workbench;
let s: CaseSession;
let t: number;
const engines: Engine[] = [];
const tick = (): string => new Date((t += 1000)).toISOString();
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "signoff-"));
  sample = sampleRoot(dir);
  t = Date.parse("2026-11-20T10:00:00.000Z");
  wb = Workbench.open(join(dir, "wb"), { onError: () => {}, now: tick });
  s = wb.createCase({ title: "t", asked: "a", why: "w", starting: [{ type: "address", value: START }], window: WINDOW, objective: null, marking: "TLP:GREEN" }, human);
});
afterEach(() => {
  expect(s.state.skipped).toEqual([]);
  for (const e of engines) e.close();
  engines.length = 0;
  try { wb.close(); } finally { sample.close(); rmSync(dir, { recursive: true, force: true }); }
});

// ---------- the org ----------
let kinds: { seatKinds: Set<string>; roleSeat: Map<string, string> } | null = null;
const roleKinds = () => {
  if (kinds === null) {
    const roleSeat = new Map(loadRoles().roles.map((r): [string, string] => [r.id, r.seat]));
    kinds = { seatKinds: new Set([...roleSeat.values(), REQUESTER]), roleSeat };
  }
  return kinds;
};
type Body = Record<string, unknown>;
const ORG: Body = {
  kind: "org", id: "acme-test", title: "Acme (test)", version: 3, synthetic: true,
  teams: [{ id: "soc", title: "SOC" }, { id: "grc", title: "GRC" }, { id: "arch", title: "Architecture" }],
  seats: [
    { id: "soc-l2", team: "soc", title: "SOC L2", work_roles: ["PD-WRL-001"], acts_as: ["soc-analyst"], views: ["analyst"] },
    { id: "ao", team: "grc", title: "Authorizing official", work_roles: ["OG-WRL-013"], acts_as: ["authorizing-official"], views: ["leader"] },
    { id: "architect", team: "arch", title: "Architect", work_roles: ["DD-WRL-001"], acts_as: ["security-architect"], views: ["analyst"] },
    { id: "ea", team: "arch", title: "Enterprise architect", work_roles: ["DD-WRL-002"], acts_as: ["enterprise-architect"], views: ["analyst"] },
  ],
  persons: [{ id: "analyst", holds: [{ seat: "soc-l2" }, { seat: "ao" }] }],
  personas: [{ id: "persona-ao", seat: "ao" }, { id: "persona-architect", seat: "architect" }, { id: "persona-ea", seat: "ea" }],
};
function loaded(body: Body, synthetic = true): LoadedOrg {
  const problem = orgProblem(body, { synthetic, ...roleKinds() });
  if (problem !== null) throw new Error(problem);
  const org: Org = orgOf(body);
  const bytes = canonical(org as unknown as Json);
  return { org, bytes, hash: sha256Hex(bytes) };
}
/** A real org of one person with the single-signer policy on. */
const SOLO: Body = {
  kind: "org", id: "solo", title: "Solo", version: 1,
  teams: [{ id: "me", title: "Me" }],
  seats: [
    { id: "soc", team: "me", title: "Analyst", work_roles: ["PD-WRL-001"], acts_as: ["soc-analyst"], views: ["analyst"] },
    { id: "ao", team: "me", title: "AO", work_roles: ["OG-WRL-013"], acts_as: ["authorizing-official"], views: ["analyst"] },
  ],
  persons: [{ id: "analyst", holds: [{ seat: "soc" }, { seat: "ao" }] }],
  policy: { single_signer_sod: true },
};

// ---------- the gates ----------
const AUTHORIZE = {
  variant: "authorization" as const,
  options: [
    { id: "authorize", title: "Authorize", conditions: "none" as const, expiry: "required" as const },
    { id: "authorize-with-conditions", title: "Authorize with conditions", conditions: "required" as const, expiry: "required" as const },
    { id: "deny", title: "Deny", conditions: "none" as const, expiry: "none" as const },
  ],
};
const DESIGN = {
  variant: "design" as const,
  options: [
    { id: "approve", title: "Approve", conditions: "none" as const, expiry: "none" as const },
    { id: "approve-with-conditions", title: "Approve with conditions", conditions: "required" as const, expiry: "none" as const },
    { id: "reject", title: "Reject", conditions: "none" as const, expiry: "none" as const },
  ],
};
type Gates = { plan?: Partial<StageManifest>; publish?: Partial<StageManifest> };
function pipelineWith(g: Gates): Pipeline {
  const { pipeline, problems } = loadPipeline(sample.registry);
  if (pipeline === null) throw new Error(problems.join("; "));
  return { ...pipeline, stages: pipeline.stages.map((m) => (m.gate === "plan" && g.plan ? { ...m, ...g.plan } : m.gate === "publish" && g.publish ? { ...m, ...g.publish } : m)) };
}

// ---------- the drafts ----------
const base: Product = { objective: "o", question: "q", marking: "TLP:AMBER", summary: "s", key_findings: [], gaps_and_limits: "gaps", alternatives: "alts", assessment: "assess", sources: [{ source: "assets", quality: "good" }], assumptions: ["a1"], change: "c" };
let statement = "";
const assessment = (n: number): Product => ({
  ...base, summary: `s${n}`,
  key_findings: [{ id: "f1", statement: "it is internal", likelihood: "likely", confidence: "high", confidence_basis: "the record", cites: ["c1"], assumptions: [], reasoning: "matches" }],
});
const record = (n: number, gate: typeof AUTHORIZE | typeof DESIGN): Product => ({
  ...assessment(n), kind: "decision-record", variant: gate.variant,
  options: gate.options.map((o) => ({ id: o.id, title: o.title, analysis: `why ${o.id}`, cites: ["c1"] })), recommendation: gate.options[0]!.id,
  package: [{ card: statement, sha256: sha256Hex(canonical(s.state.cards[statement]!.body as unknown as Json)) }], authority_ref: "the gate's seats",
});

/** One card from the analyst, and one statement from the person. */
function cards(): void {
  s.commit((_st, ids) => [{ type: "card.created", actor: planner, payload: { card: card(ids.next("card"), { title: "Asset record", source: "assets", marking: "TLP:GREEN" }) } }]);
  statement = addStatement(s, sample.deps, { actor: human, statement: "The system holds customer records.", basis: "did", detail: "", about: [], marking: null });
}

interface Rig { engine: Engine; deps: EngineDeps }
function rig(g: Gates, opts: { org?: LoadedOrg | null; synthetic?: boolean; product?: (n: number) => Product } = {}): Rig {
  const pipeline = pipelineWith(g);
  const deps: EngineDeps = {
    config: loadConfig({ env: {}, home: dir, repoRoot: dir }), registry: sample.registry, runner: sample.deps, seeker: sample.seeker,
    providers: new Providers([new ScriptedProvider({ id: "scripted", scripts: [{ id: "sample-run", turns: TITLES.map((reply) => ({ actor: "publisher", reply })) }] })]),
    pipeline, profile: loadProfile(sample.registry, "investigation"), onError: () => {},
    ...(opts.org === undefined ? {} : { org: opts.org }), ...(opts.synthetic === undefined ? {} : { synthetic: opts.synthetic }),
  };
  const product = opts.product ?? assessment;
  const pass = (): StageEnd => ({ ...PASS, draft_hash: latestDraft(s.state)?.hash ?? null });
  const runners: Partial<Record<Role, StageRunner>> = {
    frame: async () => PASS,
    plan: async () => { s.commit((_st, ids) => [{ type: "plan.proposed", actor: planner, payload: { plan: PLAN(ids.next("plan")) } }]); return PASS; },
    research: async () => PASS,
    assemble: async () => {
      const p = product(s.state.drafts.length + 1);
      const hash = sha256Hex(canonical(p as unknown as Json));
      s.commit((st) => [{ type: "draft.revised", actor: planner, payload: { draft: { n: st.drafts.length + 1, hash, author: planner, product: p, reason: "r" } } }]);
      return { ...PASS, draft_hash: hash };
    },
    checks: async () => pass(), evaluate: async () => pass(), challenge: async () => pass(),
    publish: publishRunner, feedback: feedbackRunner,
  };
  const engine = Engine.open(s, deps, { runners });
  engines.push(engine);
  return { engine, deps };
}
async function toPlanGate(r: Rig): Promise<void> {
  cards();
  r.engine.start(human);
  expect(await r.engine.advance()).toMatchObject({ status: "waiting", waiting: "plan" });
}
async function toPublishGate(r: Rig, accept: Parameters<Engine["acceptPlan"]>[0] = { actor: human, steps: ["s1"] }): Promise<void> {
  await toPlanGate(r);
  r.engine.acceptPlan(accept);
  expect(await r.engine.advance()).toMatchObject({ status: "waiting", waiting: "publish" });
}
const ofType = <T extends Entry["type"]>(type: T): Extract<Entry, { type: T }>[] => s.entries().filter((e): e is Extract<Entry, { type: T }> => e.type === type);
const types = (from: number): string[] => s.entries(from).map((e) => e.type);
const refusal = (f: () => unknown): string => {
  try { f(); } catch (err) { return err instanceof Error ? err.message : String(err); }
  throw new Error("it was not refused");
};
const read = (rel: string, name: string): string => readFileSync(join(s.dir, rel, name), "utf8");
const persona = (id: string, seat: string): Actor => ({ kind: "persona", id, seat });

const AO_GATE: Partial<StageManifest> = { signers: { seats: ["authorizing-official"], quorum: 1, sod: [] }, decision: AUTHORIZE };
const BOARD: Partial<StageManifest> = { signers: { seats: ["security-architect", "enterprise-architect"], quorum: 2, sod: ["not-author"] }, decision: DESIGN };
const EXPIRY = "2027-06-01T00:00:00.000Z";

// ---------- Step 1: the bind ----------

test("a run with an org writes org.bound, its canonical bytes as a blob and their hash, in the start commit before run.started", () => {
  const org = loaded(ORG);
  const r = rig({}, { org, synthetic: true });
  const from = s.state.seq;
  r.engine.start(human);
  expect(types(from)).toEqual(["org.bound", "run.started"]);
  const bound = ofType("org.bound")[0]!;
  expect(bound.payload).toEqual({ org: "acme-test", version: 3, hash: org.hash, blob: bound.payload.blob, synthetic: true });
  expect(s.blobs.text(bound.payload.blob.blob)).toBe(org.bytes);
  expect(sha256Hex(org.bytes)).toBe(bound.payload.hash);
  expect(bound.ts).toBe(ofType("run.started")[0]!.ts);
  expect(bound.actor).toEqual(human);
  expect(s.state.org.bound).toMatchObject({ org: "acme-test", version: 3, synthetic: true });
});

test("a real org's org.bound carries no synthetic field; with no org nothing new is written and gate.waiting is today's", async () => {
  const r = rig({}, { org: loaded(SOLO, false) });
  r.engine.start(human);
  expect(Object.keys(ofType("org.bound")[0]!.payload).sort()).toEqual(["blob", "hash", "org", "version"]);
  r.engine.stop(human, "next");
  const plain = rig({});
  const from = s.state.seq;
  plain.engine.start(human);
  expect(types(from)).toEqual(["run.started"]);
  expect(await plain.engine.advance()).toMatchObject({ waiting: "plan" });
  expect(ofType("gate.waiting").at(-1)!.payload).toEqual({ gate: "plan" });
});

test("a rule that cannot be used refuses the start with its sentence and writes nothing", () => {
  const lower = loaded({ ...ORG, gates: [{ id: "low", loop: pipelineWith({}).id, stage: "publish", signers: { quorum: 1 } }] });
  const cases: [Gates, LoadedOrg | null, RegExp][] = [
    [{ publish: { signers: { seats: ["soc-analyst"], quorum: 2, sod: [] } } }, lower, /would lower the quorum/],
    [{ publish: { signers: { seats: ["not-a-kind"], quorum: 1, sod: [] } } }, null, /not-a-kind.*not a seat kind/],
    [{ plan: { signers: { seats: ["soc-analyst"], quorum: 2, sod: [] } } }, null, /plan gate is signed by exactly one signer/],
  ];
  for (const [g, org, why] of cases) {
    const r = rig(g, { org, synthetic: true });
    const before = s.state.seq;
    let err: unknown = null;
    try { r.engine.start(human); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(RunRefused);
    expect((err as Error).message).toMatch(why);
    expect(s.state.seq).toBe(before);
  }
});

// ---------- Step 3: the sign-offs ----------

test("each gated stage's gate.waiting carries its effective rule; the plan gate is signed in the plan.accepted commit", async () => {
  const org = loaded(ORG);
  const r = rig({ plan: { signers: { seats: ["soc-analyst"], quorum: 1, sod: [] } }, publish: AO_GATE }, { org, synthetic: true });
  await toPlanGate(r);
  const waiting = ofType("gate.waiting").at(-1)!;
  expect(waiting.payload).toEqual({ gate: "plan", signers: { gate: "plan", stage: "plan", seats: ["soc-analyst"], quorum: 1, sod: [], options: null, from: { stage: true, org: [] } } });
  const from = s.state.seq;
  r.engine.acceptPlan({ actor: human, steps: ["s1"], note: "free steps only" });
  const written = s.entries(from);
  expect(written.map((e) => e.type)).toEqual(["gate.signed", "plan.accepted", "lane.created", "gate.passed"]);
  expect(new Set(written.map((e) => e.ts)).size).toBe(1);
  expect(written[0]!.payload).toEqual({ gate: "plan", stage: "plan", seat: "soc-l2", draft_hash: null, plan: s.state.plan.current!.id, note: "free steps only" });
  expect(written[0]!.actor).toEqual(human);
  expect(await r.engine.advance()).toMatchObject({ waiting: "publish" });
  expect(ofType("gate.waiting").at(-1)!.payload).toMatchObject({ gate: "publish", signers: { seats: ["authorizing-official"], options: AUTHORIZE.options } });
});

test("a quorum-1 decision gate passes on one qualifying sign-off in one commit, and the bundle holds the decision and its signers", async () => {
  const org = loaded(ORG);
  const r = rig({ publish: AO_GATE }, { org, synthetic: true, product: (n) => record(n, AUTHORIZE) });
  await toPublishGate(r);
  const from = s.state.seq;
  const res = r.engine.approve({ actor: human, option: "authorize", expiry: EXPIRY, note: "for a year" });
  if (!("n" in res)) throw new Error("not published");
  const written = s.entries(from);
  expect(written.slice(0, 3).map((e) => e.type)).toEqual(["gate.signed", "gate.passed", "decision.recorded"]);
  expect(written.at(-1)!.type).toBe("product.published");
  expect(new Set(written.map((e) => e.ts)).size).toBe(1);
  const signed = written[0] as Extract<Entry, { type: "gate.signed" }>;
  const d = latestDraft(s.state)!;
  expect(signed.payload).toEqual({ gate: "publish", stage: "publish", seat: "ao", draft_hash: d.hash, plan: null, option: "authorize", expiry: EXPIRY, note: "for a year" });
  const decided = written[2] as Extract<Entry, { type: "decision.recorded" }>;
  expect(decided.payload).toEqual({
    stage: "publish", draft_hash: d.hash, option: "authorize", conditions: [], expiry: EXPIRY, authority: ["authorizing-official"],
    signed_by: [{ seq: signed.seq, seat: "ao", signer: { person: "analyst" } }],
  });
  expect(written.every((e) => e.actor.kind === "human")).toBe(true);
  expect(Object.keys(written.at(-1)!.payload)).not.toContain("simulated");
  expect(readdirSync(join(s.dir, res.dir)).sort()).toEqual(["decision-record.json", "manifest.json", "product.json", "product.md", "provenance.json", "provenance.md", "signoffs.json"]);
  const dr = JSON.parse(read(res.dir, "decision-record.json")) as Record<string, unknown>;
  expect(dr.decision).toEqual({ option: "authorize", conditions: [], expiry: EXPIRY });
  expect(dr.signed_by).toEqual([{ seq: signed.seq, seat: "ao", signer: { person: "analyst" } }]);
  expect(dr.recommendation).toBe("authorize");
  const signoffs = JSON.parse(read(res.dir, "signoffs.json")) as Record<string, unknown>[];
  expect(signoffs).toEqual([{ seq: signed.seq, ts: signed.ts, seat: "ao", signer: { person: "analyst" }, option: "authorize", expiry: EXPIRY, note: "for a year" }]);
  const md = read(res.dir, "product.md");
  expect(md).toContain("## Decision");
  expect(md).toContain("Authorize (authorize)");
  expect(md).toContain(EXPIRY);
  expect(read(res.dir, "product.json")).toBe(canonical(d.product as unknown as Json));
  const manifest = JSON.parse(read(res.dir, "manifest.json")) as { files: { name: string }[]; simulated?: true };
  expect(manifest.files.map((x) => x.name)).toEqual(["product.json", "product.md", "provenance.json", "provenance.md", "signoffs.json", "decision-record.json"]);
  expect(manifest.simulated).toBeUndefined();
  expect(s.state.org.decisions).toEqual([{ seq: decided.seq, stage: "publish", draft_hash: d.hash, option: "authorize", simulated: false }]);
  expect(s.state.published).toHaveLength(1);
});

test("Review Focus 2: the sole person of the small-org default at a not-author gate is refused, naming the entry and the policy", async () => {
  const r = rig({ publish: { signers: { seats: ["soc-analyst"], quorum: 1, sod: ["not-author"] } } });
  await toPublishGate(r);
  const accepted = ofType("plan.accepted")[0]!;
  const before = s.state.seq;
  let err: unknown = null;
  try { r.engine.approve({ actor: human }); } catch (e) { err = e; }
  expect(err).toBeInstanceOf(SignRefused);
  const msg = (err as Error).message;
  expect(msg).toContain(`not-author: analyst made statement card ${statement} at seq ${ofType("card.created").find((e) => e.actor.kind === "human")!.seq}`);
  expect(msg).toContain(`accepted the plan at seq ${accepted.seq}`);
  expect(msg).toContain("single_signer_sod: true");
  expect(s.state.seq).toBe(before);
});

test("Review Focus 3: with an org of one and the policy on, the person signs; the sign-off and the decision record what the policy waived", async () => {
  const r = rig({ publish: { signers: { seats: ["authorizing-official"], quorum: 1, sod: ["not-author", "not-requester"] }, decision: AUTHORIZE } }, { org: loaded(SOLO, false), product: (n) => record(n, AUTHORIZE) });
  await toPublishGate(r);
  const res = r.engine.approve({ actor: human, option: "deny" });
  expect("n" in res).toBe(true);
  const signed = ofType("gate.signed")[0]!;
  expect(signed.payload.by_policy).toEqual(["not-author", "not-requester"]);
  expect(ofType("decision.recorded")[0]!.payload.signed_by).toEqual([{ seq: signed.seq, seat: "ao", signer: { person: "analyst" }, by_policy: ["not-author", "not-requester"] }]);
});

test("Review Focus 10: an option's rules: authorize-with-conditions with no condition, deny with an expiry, an unknown option, no option", async () => {
  const r = rig({ publish: AO_GATE }, { org: loaded(ORG), synthetic: true, product: (n) => record(n, AUTHORIZE) });
  await toPublishGate(r);
  const before = s.state.seq;
  expect(refusal(() => r.engine.approve({ actor: human, option: "authorize-with-conditions", expiry: EXPIRY }))).toContain("authorize-with-conditions needs at least one condition");
  expect(refusal(() => r.engine.approve({ actor: human, option: "deny", expiry: EXPIRY }))).toContain("deny takes no expiry");
  expect(refusal(() => r.engine.approve({ actor: human, option: "maybe" }))).toContain("maybe is not an option of this gate (authorize, authorize-with-conditions, deny)");
  expect(refusal(() => r.engine.approve({ actor: human }))).toContain("this gate decides: name an option (authorize, authorize-with-conditions, deny)");
  expect(s.state.seq).toBe(before);
  const res = r.engine.approve({ actor: human, option: "authorize-with-conditions", conditions: ["patch monthly", "annual review", "patch monthly"], expiry: EXPIRY });
  expect("n" in res).toBe(true);
  expect(ofType("decision.recorded")[0]!.payload.conditions).toEqual(["annual review", "patch monthly"]);
});

test("a seat that does not qualify, and a hold whose window ended before the sign-off, are refused", async () => {
  const ended = { ...ORG, persons: [{ id: "analyst", holds: [{ seat: "soc-l2" }, { seat: "ao", to: "2026-11-01T00:00:00.000Z" }] }] };
  const r = rig({ publish: AO_GATE }, { org: loaded(ended), synthetic: true, product: (n) => record(n, AUTHORIZE) });
  await toPublishGate(r);
  const before = s.state.seq;
  expect(refusal(() => r.engine.approve({ actor: human, seat: "soc-l2", option: "deny" }))).toContain("seat soc-l2 acts as soc-analyst; this gate needs authorizing-official");
  expect(refusal(() => r.engine.approve({ actor: human, seat: "ao", option: "deny" }))).toMatch(/analyst does not hold seat ao at 2026-11-20T10:/);
  expect(refusal(() => r.engine.approve({ actor: human, option: "deny" }))).toContain("analyst holds no seat this gate accepts (authorizing-official)");
  expect(s.state.seq).toBe(before);
});

test("a gate with no rule refuses a seat, an option or a note, and is passed as today", async () => {
  const r = rig({});
  await toPlanGate(r);
  expect(refusal(() => r.engine.acceptPlan({ actor: human, steps: ["s1"], seat: "me" }))).toContain("this gate names no seats");
  r.engine.acceptPlan({ actor: human, steps: ["s1"] });
  expect(ofType("gate.signed")).toEqual([]);
  expect(await r.engine.advance()).toMatchObject({ waiting: "publish" });
  for (const extra of [{ seat: "me" }, { option: "authorize" }, { note: "n" }, { conditions: ["c"] }]) {
    expect(refusal(() => r.engine.approve({ actor: human, ...extra }))).toContain("this gate names no seats");
  }
  expect(refusal(() => r.engine.simulateSign({ actor: human, persona: "persona-ao" }))).toContain("this gate names no seats");
  const res = r.engine.approve({ actor: human });
  expect("n" in res).toBe(true);
  expect(ofType("gate.passed").at(-1)!.payload).toEqual({ gate: "publish" });
});

test("a persona's sign-off is refused when the configuration is not a synthetic setup's", async () => {
  const r = rig({ publish: AO_GATE }, { org: loaded(ORG), synthetic: false, product: (n) => record(n, AUTHORIZE) });
  await toPublishGate(r);
  expect(refusal(() => r.engine.simulateSign({ actor: human, persona: "persona-ao", option: "deny" }))).toContain("a persona signs only in a synthetic setup");
  expect(ofType("gate.signed")).toEqual([]);
});

test("a persona's sign-off is refused when the org the run bound is not synthetic", async () => {
  const r = rig({ publish: AO_GATE }, { org: loaded(SOLO, false), synthetic: true, product: (n) => record(n, AUTHORIZE) });
  await toPublishGate(r);
  expect(refusal(() => r.engine.simulateSign({ actor: human, persona: "persona-ao", option: "deny" }))).toContain("the org this run bound is not synthetic");
  expect(ofType("gate.signed")).toEqual([]);
});

test("a persona's sign-off is simulated, played by the person, and marks the publication; a persona never rejects", async () => {
  const r = rig({ publish: AO_GATE }, { org: loaded(ORG), synthetic: true, product: (n) => record(n, AUTHORIZE) });
  await toPublishGate(r);
  expect(refusal(() => r.engine.simulateSign({ actor: human, persona: "persona-nobody", option: "deny" }))).toContain("org acme-test lists no persona persona-nobody");
  expect(refusal(() => r.engine.simulateSign({ actor: human, persona: "persona-architect", option: "deny" }))).toContain("seat architect acts as security-architect; this gate needs authorizing-official");
  expect(refusal(() => r.engine.simulateSign({ actor: persona("persona-ao", "ao"), persona: "persona-ao", option: "deny" }))).toContain("only a person makes a persona sign");
  expect(ofType("gate.signed")).toEqual([]);
  // a persona never rejects or stops
  expect(() => r.engine.reject({ actor: persona("persona-ao", "ao"), reason: "no", stop: true })).toThrow(PublishRefused);
  const from = s.state.seq;
  const res = r.engine.simulateSign({ actor: human, persona: "persona-ao", option: "deny" });
  if (!("n" in res)) throw new Error("not published");
  const written = s.entries(from);
  expect(written.slice(0, 3).map((e) => e.type)).toEqual(["gate.signed", "gate.passed", "decision.recorded"]);
  expect(written.at(-1)!.type).toBe("product.published");
  expect(written.every((e) => e.actor.kind === "persona" && e.actor.id === "persona-ao" && e.actor.seat === "ao")).toBe(true);
  expect(written[0]!.payload).toMatchObject({ seat: "ao", option: "deny", simulated: true, played_by: "analyst" });
  expect(written.at(-1)!.payload).toMatchObject({ simulated: true });
  expect((written[2] as Extract<Entry, { type: "decision.recorded" }>).payload.signed_by).toEqual([{ seq: written[0]!.seq, seat: "ao", signer: { persona: "persona-ao" }, simulated: true }]);
  expect((JSON.parse(read(res.dir, "manifest.json")) as { simulated?: true }).simulated).toBe(true);
  expect(s.state.org.decisions.at(-1)!.simulated).toBe(true);
});

test("Review Focus 6: a quorum-2 board whose two members choose differently keeps waiting; when one changes, the decision is recorded with both", async () => {
  const r = rig({ publish: BOARD }, { org: loaded(ORG), synthetic: true, product: (n) => record(n, DESIGN) });
  await toPublishGate(r);
  const first = r.engine.simulateSign({ actor: human, persona: "persona-architect", option: "approve" });
  expect(first).toEqual({ signed: true, complete: false, draft_hash: latestDraft(s.state)!.hash });
  expect(s.state.run.waiting).toBe("publish");
  const second = r.engine.simulateSign({ actor: human, persona: "persona-ea", option: "reject" });
  expect(second).toMatchObject({ signed: true, complete: false });
  expect(ofType("decision.recorded")).toEqual([]);
  expect(s.state.org.wait!.signoffs.map((x) => x.option)).toEqual(["approve", "reject"]);
  const from = s.state.seq;
  const third = r.engine.simulateSign({ actor: human, persona: "persona-ea", option: "approve" });
  expect("n" in third).toBe(true);
  expect(types(from).slice(0, 3)).toEqual(["gate.signed", "gate.passed", "decision.recorded"]);
  expect(types(from).at(-1)).toBe("product.published");
  const signed = ofType("gate.signed");
  expect(ofType("decision.recorded")[0]!.payload).toMatchObject({
    option: "approve", authority: ["security-architect", "enterprise-architect"],
    signed_by: [
      { seq: signed[0]!.seq, seat: "architect", signer: { persona: "persona-architect" }, simulated: true },
      { seq: signed[2]!.seq, seat: "ea", signer: { persona: "persona-ea" }, simulated: true },
    ],
  });
  expect(ofType("gate.passed").at(-1)!.actor).toEqual(persona("persona-ea", "ea"));
});

test("Review Focus 8: a new draft after one board member signed starts the count again; a reject at a signed gate is today's send-back", async () => {
  const r = rig({ publish: BOARD }, { org: loaded(ORG), synthetic: true, product: (n) => record(n, DESIGN) });
  await toPublishGate(r);
  const old = latestDraft(s.state)!.hash;
  r.engine.simulateSign({ actor: human, persona: "persona-architect", option: "approve" });
  r.engine.reject({ actor: human, reason: "say more about the data flows", stop: false });
  expect(ofType("publish.rejected")).toHaveLength(1);
  expect(await r.engine.advance()).toMatchObject({ waiting: "publish" });
  expect(latestDraft(s.state)!.hash).not.toBe(old);
  expect(s.state.org.wait!.signoffs).toEqual([]);
  const res = r.engine.simulateSign({ actor: human, persona: "persona-ea", option: "approve" });
  expect(res).toMatchObject({ signed: true, complete: false });
  expect(ofType("decision.recorded")).toEqual([]);
});

test("the person is refused at a not-author board gate as an author; personas pass it", async () => {
  const board: Body = {
    ...ORG,
    teams: [...(ORG.teams as Body[]), { id: "review", title: "Review board" }],
    seats: [...(ORG.seats as Body[]), { id: "reviewer", team: "review", title: "Reviewer", work_roles: ["DD-WRL-001"], acts_as: ["security-architect"], views: ["analyst"] }],
    persons: [{ id: "analyst", holds: [{ seat: "architect" }] }],
    personas: [...(ORG.personas as Body[]), { id: "persona-reviewer", seat: "reviewer" }],
  };
  const r = rig({ publish: { signers: { seats: ["security-architect"], quorum: 1, sod: ["not-author", "not-requester", "not-same-team"] }, decision: DESIGN } }, {
    org: loaded(board), synthetic: true, product: (n) => record(n, DESIGN),
  });
  await toPublishGate(r);
  const msg = refusal(() => r.engine.approve({ actor: human, option: "approve" }));
  expect(msg).toContain("not-author: analyst");
  expect(msg).toContain("not-requester: analyst asked for the case at seq 1");
  expect(msg).toContain("not-same-team: analyst");
  // a persona of the requester's team fails not-same-team; one of another team passes
  expect(refusal(() => r.engine.simulateSign({ actor: human, persona: "persona-architect", option: "approve" }))).toContain("not-same-team: analyst");
  expect("n" in r.engine.simulateSign({ actor: human, persona: "persona-reviewer", option: "approve" })).toBe(true);
});

test("the replay of a signed case folds to the live state at every seq", async () => {
  const live: CaseState[] = [];
  const stop = s.subscribe((_e, st) => { live.push(structuredClone(st) as CaseState); });
  const from = s.state.seq;
  const r = rig({ plan: { signers: { seats: ["soc-analyst"], quorum: 1, sod: [] } }, publish: BOARD }, { org: loaded(ORG), synthetic: true, product: (n) => record(n, DESIGN) });
  await toPublishGate(r);
  r.engine.simulateSign({ actor: human, persona: "persona-architect", option: "approve" });
  r.engine.simulateSign({ actor: human, persona: "persona-ea", option: "approve-with-conditions", conditions: ["log every change"] });
  r.engine.simulateSign({ actor: human, persona: "persona-architect", option: "approve-with-conditions", conditions: ["log every change"] });
  await r.engine.advance();
  stop();
  expect(ofType("decision.recorded")[0]!.payload).toMatchObject({ option: "approve-with-conditions", conditions: ["log every change"] });
  const entries = s.entries();
  expect(live.length).toBe(entries.length - from);
  live.forEach((st, i) => {
    const seq = from + i + 1;
    expect(fold(entries.slice(0, seq))).toEqual(st);
  });
  expect(s.state.org.wait).toBeNull();
});

// ---------- final review (slice 17) ----------

test("final review 1: a paused run at a publish gate with a rule is not passed without its sign-offs (plain and decision gates)", async () => {
  // a plain gate of quorum 2: the person is one qualifying signer, so a pass by them alone is a pass without the quorum
  const plain = rig({ publish: { signers: { seats: ["soc-analyst"], quorum: 2, sod: [] } } }, { org: loaded(ORG), synthetic: true });
  await toPublishGate(plain);
  plain.engine.pause(human);
  expect(s.state.run).toMatchObject({ status: "paused", waiting: "publish" });
  const before = s.state.seq;
  expect(() => plain.engine.approve({ actor: human })).toThrow(SignRefused);
  expect(s.state.seq).toBe(before);
  expect(ofType("product.published")).toEqual([]);
  expect(ofType("gate.passed").filter((e) => e.payload.gate === "publish")).toEqual([]);
  plain.engine.stop(human, "next");
  // a decision gate the person holds no seat of
  const board = rig({ publish: BOARD }, { org: loaded(ORG), synthetic: true, product: (n) => record(n, DESIGN) });
  await toPublishGate(board);
  board.engine.pause(human);
  const at = s.state.seq;
  expect(() => board.engine.approve({ actor: human })).toThrow(SignRefused);
  expect(() => board.engine.approve({ actor: human, option: "approve" })).toThrow(SignRefused);
  expect(s.state.seq).toBe(at);
  expect(ofType("product.published")).toEqual([]);
});

test("final review 1: a paused run at a plan gate with a rule is not accepted without its sign-off", async () => {
  const r = rig({ plan: { signers: { seats: ["security-architect"], quorum: 1, sod: [] } } }, { org: loaded(ORG), synthetic: true });
  await toPlanGate(r);
  r.engine.pause(human);
  expect(s.state.run).toMatchObject({ status: "paused", waiting: "plan" });
  const before = s.state.seq;
  expect(() => r.engine.acceptPlan({ actor: human, steps: ["s1"] })).toThrow(SignRefused);
  expect(s.state.seq).toBe(before);
  expect(ofType("plan.accepted")).toEqual([]);
});

test("final review 1: the command reads the rule from the bound stage, not the fold's wait: a wait the fold dropped still needs its sign-offs", async () => {
  const r = rig({ publish: { signers: { seats: ["soc-analyst"], quorum: 2, sod: [] } } }, { org: loaded(ORG), synthetic: true });
  await toPublishGate(r);
  // the fold's wait, gone (as a draft.revised dropped it before final review 2): the gate still has its rule
  const state = s.state as { org: { wait: unknown } };
  const kept = state.org.wait;
  state.org.wait = null;
  try {
    const res = r.engine.approve({ actor: human });
    expect(res).toMatchObject({ signed: true, complete: false });
  } finally {
    state.org.wait = kept;
  }
  expect(ofType("product.published")).toEqual([]);
});

test("final review 2: an edit back to a reviewed draft keeps the wait and restarts the count (quorum 2, small-org default)", async () => {
  const r = rig({ publish: { signers: { seats: ["soc-analyst"], quorum: 2, sod: [] } } });
  await toPublishGate(r);
  const a = latestDraft(s.state)!;
  // A -> B: B was never reviewed, so review starts again; back at the gate
  r.engine.revise({ product: { ...a.product, summary: "edited" }, reason: "clearer", actor: human });
  expect(await r.engine.advance()).toMatchObject({ status: "waiting", waiting: "publish" });
  // B -> A: A was reviewed, so the run stays at the gate
  r.engine.revise({ product: a.product, reason: "back as it was", actor: human });
  expect(s.state.run).toMatchObject({ status: "waiting", waiting: "publish" });
  expect(s.state.org.wait).not.toBeNull();
  const res = r.engine.approve({ actor: human });
  expect(res).toMatchObject({ signed: true, complete: false });
  expect(ofType("product.published")).toEqual([]);
  // a second person completes the quorum on the draft the gate waits on
  const done = r.engine.approve({ actor: { kind: "human", id: "second" } });
  expect("n" in done).toBe(true);
  expect(verifySeats(s.dir)).toMatchObject({ ok: true, real: 2 });
});

test("final review 7: a sign-off's commit is never stamped earlier than an entry another writer appended before it", async () => {
  const r = rig({ publish: AO_GATE }, { org: loaded(ORG), synthetic: true, product: (n) => record(n, AUTHORIZE) });
  await toPublishGate(r);
  // the next read of the session's clock is the sign-off's time; just after it, another writer appends at a later instant
  const other = Ledger.open(join(s.dir, "ledger.sqlite"), s.id, { now: () => new Date(t + 500).toISOString(), onError: () => {} });
  const ledger = (s as unknown as { ledger: { now: () => string } }).ledger;
  const clock = ledger.now;
  let armed = true;
  ledger.now = () => {
    const at = clock();
    if (armed) { armed = false; other.append({ type: "case.phase_changed", payload: { phase: "theirs" }, actor: human }); }
    return at;
  };
  try {
    const res = r.engine.approve({ actor: human, option: "deny" });
    expect("n" in res).toBe(true);
  } finally {
    ledger.now = clock;
    other.close();
  }
  const es = s.entries();
  for (let i = 1; i < es.length; i++) expect(Date.parse(es[i]!.ts)).toBeGreaterThanOrEqual(Date.parse(es[i - 1]!.ts));
});

test("final review 6: a request for another plan at a plan gate with a rule passes it in a commit that names the request; it verifies", async () => {
  const r = rig({ plan: { signers: { seats: ["soc-analyst"], quorum: 1, sod: [] } } }, { org: loaded(ORG), synthetic: true });
  await toPlanGate(r);
  r.engine.replan({ actor: human, note: "look at the proxy too" });
  const asked = ofType("plan.replan_requested")[0]!;
  const passed = ofType("gate.passed").at(-1)!;
  expect(passed.seq).toBe(asked.seq + 1);
  expect(passed.cause).toBe(asked.seq);
  expect(verifySeats(s.dir)).toMatchObject({ ok: true });
});
