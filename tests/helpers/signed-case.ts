// Signed cases for the seats check (slice 17, Task 8): the sample's investigation loop with a rule on its gates, driven by the engine to a
// sign-off (a person's, a persona's, by policy), with the case folder copied out once the workbench is closed. And `rewrite`, which edits a
// copied case's entries and re-chains them, so the chain verifies and only what the edit broke is seen.
import { Database } from "bun:sqlite";
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Json } from "../../src/core/canonical";
import { canonical } from "../../src/core/canonical";
import { GENESIS, sha256Hex } from "../../src/core/hash";
import { entryHash } from "../../src/core/ledger";
import { orgOf, orgProblem, REQUESTER } from "../../src/core/org";
import type { Org } from "../../src/core/org";
import type { RegisterDecl, RegisterName } from "../../src/core/register";
import type { RegisterHost } from "../../src/pipeline/registers";
import type { BlobRef } from "../../src/core/types";
import type { CaseSession } from "../../src/core/session";
import { latestDraft } from "../../src/core/state";
import type { Actor, Entry, Product } from "../../src/core/types";
import { Workbench } from "../../src/core/workbench";
import { loadProfile } from "../../src/agents/context";
import { Providers } from "../../src/agents/providers";
import { ScriptedProvider } from "../../src/agents/providers/scripted";
import type { ScriptReply } from "../../src/agents/providers/scripted";
import { loadConfig } from "../../src/modules/config";
import type { LoadedOrg } from "../../src/modules/org";
import { loadRoles, EXTRA_SEAT_KINDS } from "../../src/reference/roles";
import { Engine } from "../../src/pipeline/engine";
import type { EngineDeps, StageEnd, StageRunner } from "../../src/pipeline/engine";
import { loadPipeline } from "../../src/pipeline/manifests";
import type { Pipeline, Role, StageManifest } from "../../src/pipeline/manifests";
import { publishRunner } from "../../src/pipeline/stages/publish";
import { feedbackRunner } from "../../src/pipeline/stages/feedback";
import { addStatement } from "../../src/pipeline/person";
import { card } from "./entries";
import { PLAN, START, WINDOW } from "./tools-fixture";
import { sampleRoot } from "./sample-root";

export const human: Actor = { kind: "human", id: "analyst" };
const planner: Actor = { kind: "agent", id: "planner", stage: "plan", profile: "investigation", model: "m", effort: null, where: "machine" };
const PASS: Extract<StageEnd, { kind: "finished" }> = { kind: "finished", outcome: "pass", draft_hash: null, output: null, reason: null };
const say = (x: unknown): ScriptReply => ({ content: JSON.stringify(x) });
const TITLES = Array.from({ length: 8 }, (_, i) => say({ title: `Title ${i + 1}`, note: `Note ${i + 1}` }));
export const persona = (id: string, seat: string): Actor => ({ kind: "persona", id, seat });

// ---------- orgs ----------
let kinds: { seatKinds: Set<string>; roleSeat: Map<string, string> } | null = null;
const roleKinds = () => {
  if (kinds === null) {
    const roleSeat = new Map(loadRoles().roles.map((r): [string, string] => [r.id, r.seat]));
    kinds = { seatKinds: new Set([...roleSeat.values(), ...EXTRA_SEAT_KINDS, REQUESTER]), roleSeat };
  }
  return kinds;
};
export type Body = Record<string, unknown>;
export const ORG: Body = {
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
/** A real org of one person with the single-signer policy on. */
export const SOLO: Body = {
  kind: "org", id: "solo", title: "Solo", version: 1,
  teams: [{ id: "me", title: "Me" }],
  seats: [
    { id: "soc", team: "me", title: "Analyst", work_roles: ["PD-WRL-001"], acts_as: ["soc-analyst"], views: ["analyst"] },
    { id: "ao", team: "me", title: "AO", work_roles: ["OG-WRL-013"], acts_as: ["authorizing-official"], views: ["analyst"] },
  ],
  persons: [{ id: "analyst", holds: [{ seat: "soc" }, { seat: "ao" }] }],
  policy: { single_signer_sod: true },
};
export function loaded(body: Body, synthetic = body.synthetic === true): LoadedOrg {
  const problem = orgProblem(body, { synthetic, ...roleKinds() });
  if (problem !== null) throw new Error(problem);
  const org: Org = orgOf(body);
  const bytes = canonical(org as unknown as Json);
  return { org, bytes, hash: sha256Hex(bytes) };
}

// ---------- gates ----------
export const AUTHORIZE = {
  variant: "authorization" as const,
  options: [
    { id: "authorize", title: "Authorize", conditions: "none" as const, expiry: "required" as const },
    { id: "authorize-with-conditions", title: "Authorize with conditions", conditions: "required" as const, expiry: "required" as const },
    { id: "deny", title: "Deny", conditions: "none" as const, expiry: "none" as const },
  ],
};
export const DESIGN = {
  variant: "design" as const,
  options: [
    { id: "approve", title: "Approve", conditions: "none" as const, expiry: "none" as const },
    { id: "approve-with-conditions", title: "Approve with conditions", conditions: "required" as const, expiry: "none" as const },
    { id: "reject", title: "Reject", conditions: "none" as const, expiry: "none" as const },
  ],
};
/** A decision gate's variant and options (a gate of a loop, as the signing rig builds its decision record). */
export interface GateDef { variant: "authorization" | "design"; options: readonly { id: string; title: string; conditions: "none" | "required"; expiry: "none" | "required" }[] }
export type Gates = { plan?: Partial<StageManifest>; publish?: Partial<StageManifest>; registers?: RegisterDecl[]; register_reads?: RegisterName[] };
export const AO_GATE: Partial<StageManifest> = { signers: { seats: ["authorizing-official"], quorum: 1, sod: [] }, decision: AUTHORIZE };
export const BOARD: Partial<StageManifest> = { signers: { seats: ["security-architect", "enterprise-architect"], quorum: 2, sod: ["not-author"] }, decision: DESIGN };
export const EXPIRY = "2027-06-01T00:00:00.000Z";

export interface Rig { engine: Engine; deps: EngineDeps }
export interface Signing {
  s: CaseSession;
  wb: Workbench;
  dir: string;
  rig(g: Gates, opts?: { org?: LoadedOrg | null; synthetic?: boolean; product?: (n: number) => Product; registers?: RegisterHost }): Rig;
  toPlanGate(r: Rig): Promise<void>;
  toPublishGate(r: Rig): Promise<void>;
  record(n: number, gate: GateDef): Product;
  /** Closes everything and returns a copy of the case folder under `into` (named `name`). */
  finish(into: string, name: string, opts?: { all?: boolean }): string;
  close(): void;
}

/** A workbench with one case and the sample root, in a fresh temporary folder; `finish` or `close` removes it. */
export interface SigningOptions {
  /** A synthetic workbench (a persona may sign in it, a register store is stamped synthetic). */
  synthetic?: boolean;
  /** The case was handed a subject: its received handoff's delivered blob names this control and these entities (slice 21). */
  subject?: { control: string; entities: string[] };
  /** The case was handed an item by a fan-out per controls (slice 21, Task 4): its received handoff's `item` is this control and these entities. */
  item?: { control: string; entities: string[] };
  /** A clock the test moves (slice 21): while `override` is an instant, every entry is stamped with it; null, the helper's own ticking clock. */
  clock?: { override: string | null };
}
export function signing(opts: SigningOptions = {}): Signing {
  const dir = mkdtempSync(join(tmpdir(), "signed-case-"));
  const sample = sampleRoot(dir);
  let t = Date.parse("2026-11-20T10:00:00.000Z");
  const tick = (): string => new Date((t += 1000)).toISOString();
  const wb = Workbench.open(join(dir, "wb"), { onError: () => {}, now: () => opts.clock?.override ?? tick(), ...(opts.synthetic === true ? { synthetic: true } : {}) });
  const made = { title: "t", asked: "a", why: "w", starting: [{ type: "address" as const, value: START }], window: WINDOW, objective: null, marking: "TLP:GREEN" as const };
  const delivered_text = canonical({ subject: opts.subject ?? null } as unknown as Json);
  const s = opts.subject === undefined && opts.item === undefined ? wb.createCase(made, human) : wb.createCase(made, human, {
    loop: "assess", handoff: {
      floor: "TLP:GREEN", delivered_text,
      build: (delivered: BlobRef) => ({ id: "run-0/hand/0", edge: "spawn", sender: { case: "CASE-9", run: "run-0", stage: "publish" }, product_hash: sha256Hex(delivered_text), input_hash: "i".repeat(64), floor: "TLP:GREEN", requested: false, requested_by: null, delivered, ...(opts.item === undefined ? {} : { item: opts.item }) }),
    },
  });
  const engines: Engine[] = [];
  let statement = "";
  let closed = false;
  const base: Product = { objective: "o", question: "q", marking: "TLP:AMBER", summary: "s", key_findings: [], gaps_and_limits: "gaps", alternatives: "alts", assessment: "assess", sources: [{ source: "assets", quality: "good" }], assumptions: ["a1"], change: "c" };
  const assessment = (n: number): Product => ({
    ...base, summary: `s${n}`,
    key_findings: [{ id: "f1", statement: "it is internal", likelihood: "likely", confidence: "high", confidence_basis: "the record", cites: ["c1"], assumptions: [], reasoning: "matches" }],
  });
  const record = (n: number, gate: GateDef): Product => ({
    ...assessment(n), kind: "decision-record", variant: gate.variant,
    options: gate.options.map((o) => ({ id: o.id, title: o.title, analysis: `why ${o.id}`, cites: ["c1"] })), recommendation: gate.options[0]!.id,
    package: [{ card: statement, sha256: sha256Hex(canonical(s.state.cards[statement]!.body as unknown as Json)) }], authority_ref: "the gate's seats",
  });
  const pipelineWith = (g: Gates): Pipeline => {
    const { pipeline, problems } = loadPipeline(sample.registry);
    if (pipeline === null) throw new Error(problems.join("; "));
    return { ...pipeline, ...(g.registers === undefined ? {} : { registers: g.registers }), ...(g.register_reads === undefined ? {} : { register_reads: g.register_reads }), stages: pipeline.stages.map((m) => (m.gate === "plan" && g.plan ? { ...m, ...g.plan } : m.gate === "publish" && g.publish ? { ...m, ...g.publish } : m)) };
  };
  const rig: Signing["rig"] = (g, opts = {}) => {
    const deps: EngineDeps = {
      config: loadConfig({ env: {}, home: dir, repoRoot: dir }), registry: sample.registry, runner: sample.deps, seeker: sample.seeker,
      providers: new Providers([new ScriptedProvider({ id: "scripted", scripts: [{ id: "sample-run", turns: TITLES.map((reply) => ({ actor: "publisher", reply })) }] })]),
      pipeline: pipelineWith(g), profile: loadProfile(sample.registry, "investigation"), onError: () => {},
      ...(opts.org === undefined ? {} : { org: opts.org }), ...(opts.synthetic === undefined ? {} : { synthetic: opts.synthetic }),
      ...(opts.registers === undefined ? {} : { registers: opts.registers }),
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
  };
  const toPlanGate = async (r: Rig): Promise<void> => {
    if (statement === "") {
      s.commit((_st, ids) => [{ type: "card.created", actor: planner, payload: { card: card(ids.next("card"), { title: "Asset record", source: "assets", marking: "TLP:GREEN" }) } }]);
      statement = addStatement(s, sample.deps, { actor: human, statement: "The system holds customer records.", basis: "did", detail: "", about: [], marking: null });
    }
    r.engine.start(human);
    const st = await r.engine.advance();
    if (st.status !== "waiting" || st.waiting !== "plan") throw new Error(`not at the plan gate: ${JSON.stringify(st)}`);
  };
  const toPublishGate = async (r: Rig): Promise<void> => {
    await toPlanGate(r);
    r.engine.acceptPlan({ actor: human, steps: ["s1"] });
    const st = await r.engine.advance();
    if (st.status !== "waiting" || st.waiting !== "publish") throw new Error(`not at the publish gate: ${JSON.stringify(st)}`);
  };
  const close = (): void => {
    if (closed) return;
    closed = true;
    try {
      for (const e of engines) e.close();
      if (s.state.skipped.length > 0) throw new Error(`the fold skipped: ${JSON.stringify(s.state.skipped)}`);
      wb.close();
    } finally {
      sample.close();
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const finish = (into: string, name: string, more: { all?: boolean } = {}): string => {
    const from = s.dir;
    for (const e of engines) e.close();
    engines.length = 0;
    const skipped = s.state.skipped;
    wb.close();
    const to = join(into, name);
    cpSync(from, to, { recursive: true });
    // every other case of the workbench (a case a trigger fired), beside it under its own id
    if (more.all === true) for (const id of readdirSync(join(dir, "wb", "cases")).filter((n) => /^CASE-\d+$/.test(n) && n !== s.id)) cpSync(join(dir, "wb", "cases", id), join(into, id), { recursive: true });
    // the register store (slice 21), when this workbench made one, beside the cases as _registers
    if (existsSync(join(dir, "wb", "registers"))) cpSync(join(dir, "wb", "registers"), join(into, "_registers"), { recursive: true });
    close();
    if (skipped.length > 0) throw new Error(`the fold skipped: ${JSON.stringify(skipped)}`);
    return to;
  };
  return { s, wb, dir, rig, toPlanGate, toPublishGate, record, finish, close };
}

// ---------- hand edits ----------
interface Row { seq: number; ts: string; actor: string; type: string; payload: string; cause: number | null; run: string | null; stage: string | null; job: string | null; prev_hash: string; hash: string }
/** A case's entries, as stored, with actor and payload parsed. */
export function readEntries(caseDir: string): Entry[] {
  const db = new Database(join(caseDir, "ledger.sqlite"), { readonly: true });
  try {
    const id = (db.query("SELECT value FROM meta WHERE key = 'case_id'").get() as { value: string }).value;
    return (db.query("SELECT * FROM entries ORDER BY seq").all() as Row[]).map((r) => ({
      seq: r.seq, ts: r.ts, case: id, actor: JSON.parse(r.actor), type: r.type, payload: JSON.parse(r.payload), cause: r.cause, run: r.run, stage: r.stage, job: r.job, prev_hash: r.prev_hash, hash: r.hash,
    }) as Entry);
  } finally {
    db.close();
  }
}
/** Rewrites a case's entries with `edit` (which may change, drop or add entries), renumbers them and re-chains every hash. */
export function rewrite(caseDir: string, edit: (entries: Entry[]) => Entry[]): void {
  const out = edit(readEntries(caseDir).map((e) => structuredClone(e)));
  const db = new Database(join(caseDir, "ledger.sqlite"));
  try {
    db.exec("DELETE FROM entries");
    const ins = db.prepare("INSERT INTO entries (seq, ts, actor, type, payload, cause, run, stage, job, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    let prev = GENESIS;
    out.forEach((e, i) => {
      const body = { ...e, seq: i + 1, prev_hash: prev };
      const hash = entryHash(body);
      ins.run(i + 1, e.ts, canonical(e.actor as unknown as Json), e.type, canonical(e.payload as unknown as Json), e.cause ?? null, e.run ?? null, e.stage ?? null, e.job ?? null, prev, hash);
      prev = hash;
    });
  } finally {
    db.close();
  }
}
/** A temporary folder for copies; remove it with rmSync. */
export const tempDir = (prefix: string): string => mkdtempSync(join(tmpdir(), prefix));
