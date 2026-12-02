// Slice 23, task 4b (loop #35): the breach assessment in a small insider setup (the scripted model, the person and the setup's personas). An account that touched stores of personal data; the person signs the plan gate (the
// start of the synthetic-72h clock: 72 simulated hours from that signed event); the COMPUTE stage counts the records and categories in code from the stored result of the stores-touched lookup; the record analyses notify and
// no-notify; the privacy officer and counsel sign the decision gate (quorum 2, not-author). The counts are what the lake holds (read here by the test as the person would read it), a published notify record before the due time
// meets the clock, and a clock past its due time with none lapses and notifies, signing nothing. verify recomputes the counts from the stored rows; a forgery with every hash re-chained is caught. Synthetic only.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { compose } from "../../src/cli/compose";
import { BlobStore } from "../../src/core/blobs";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import type { CaseSession } from "../../src/core/session";
import { latestDraft } from "../../src/core/state";
import type { Actor, Entry } from "../../src/core/types";
import { verifyCase, verifyCompute, verifyDeadlines } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { loadRegistry } from "../../src/modules/registry-record";
import { addStatement, statementTitle } from "../../src/pipeline/person";
import { passDeadlines } from "../../src/pipeline/deadlines";
import { CaseHub } from "../../src/server/hub";
import { buildSetup, SYNTH_RUN } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { BREACH_MARK, breachTurns } from "../../src/synth/seed-script";
import { tellsOf, toldBy } from "../helpers/insider-tells";
import { rewrite, tempDir } from "../helpers/signed-case";
import { scratchDir } from "../helpers/scratch";

const INSIDER = { ...TINY_PARAMS, layout: "stack" as const, org: true as const, insider: true as const };
const STATEMENT = "Counsel has asked that the breach decision be taken on the counts alone.";
const Q = (k: string): string => `${BREACH_MARK} Which personal data did the account of case ${k} touch, and is a notification owed?`;

let tmp: string;
let built: Built;
let config: Config;
let wb: Workbench;
let hub: CaseHub;
let composed: ReturnType<typeof compose>;
let me: Actor;
let account = "";
let window: { from: string; to: string };
let want: { records: number; stores: number; categories: string[] } = { records: 0, stores: 0, categories: [] };
const ids: Record<string, string> = {};
const errors: unknown[] = [];
const ofType = <T extends Entry["type"]>(s: CaseSession, type: T): Extract<Entry, { type: T }>[] => s.entries().filter((e): e is Extract<Entry, { type: T }> => e.type === type);
const dirOf = (id: string): string => join(config.data_dir, "cases", id);

beforeAll(() => {
  tmp = scratchDir("breach-");
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: INSIDER, model: "scripted" }, null);
  config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
  me = { kind: "human", id: config.user };
  window = { from: "2026-10-01T00:00:00.000Z", to: "2026-10-05T00:00:00.000Z" };
  const lake = new Database(join(built.dir, "lake.sqlite"), { readonly: true });
  try {
    account = (lake.query("select f.account as a from file_access f join data_inventory i on i.share = f.share where i.data_class = 'personal' group by f.account order by sum(f.record_count) desc limit 1").get() as { a: string }).a;
    const rows = lake.query("select i.store as store, i.share as share, i.pii_categories as cats, sum(f.record_count) as r from file_access f join data_inventory i on i.share = f.share where i.data_class = 'personal' and f.account = ? and f.ts >= ? and f.ts < ? group by i.store, i.share, i.pii_categories").all(account, window.from, window.to) as { cats: string; r: number }[];
    want = { records: rows.reduce((n, r) => n + r.r, 0), stores: rows.length, categories: [...new Set(rows.flatMap((r) => r.cats.split(",").filter((c) => c !== "")))].sort() };
  } finally { lake.close(); }
  const registry = loadRegistry([{ path: join(built.dir, "root"), trusted: true, credentials: [] }]);
  const title = (p: string): string | null => registry.pivot(p)?.title ?? null;
  const turns = ["met", "lapsed"].flatMap((k) => breachTurns(Q(k), account, window, statementTitle(STATEMENT), "notify", title));
  writeFileSync(join(built.dir, "root", "scripts", `${SYNTH_RUN}.yaml`), ["kind: script", `id: ${SYNTH_RUN}`, "title: Test-only scripted breach assessments", "context: 65536", "turns:", ...turns.map((x) => `  - ${JSON.stringify(x)}`), ""].join("\n"));
  wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, onError: (e) => void errors.push(e) });
  composed = compose(config, wb);
  hub = new CaseHub(wb, composed.deps, (e) => void errors.push(e));
}, 120_000);
afterAll(async () => {
  await hub?.idle();
  try { composed?.close(); } catch { /* closed */ }
  try { wb?.close(); } catch { /* closed */ }
  rmSync(tmp, { recursive: true, force: true });
});

async function toGate(k: string): Promise<CaseSession> {
  const s = wb.createCase({ title: `Breach ${k}`, asked: Q(k), why: "synthetic", starting: [{ type: "account", value: account }], window, objective: "synth-objective", marking: "TLP:AMBER" }, me, { loop: "breach-assessment", type: "breach-assessment" });
  ids[k] = s.id;
  addStatement(s, composed.deps.runner, { actor: me, statement: STATEMENT, basis: "told", detail: "", about: [], marking: null });
  const engine = hub.engine(s.id);
  engine.start(me);
  await engine.advance();
  expect(s.state.run, k).toMatchObject({ status: "waiting", waiting: "plan" });
  engine.acceptPlan({ actor: me, steps: s.state.plan.current!.steps.map((x) => x.id), seat: "ir-lead" });
  await engine.advance();
  expect(s.state.run, k).toMatchObject({ status: "waiting", waiting: "publish" });
  return s;
}

test("the breach loop is the insider overlay's: the plan gate is signed (it starts the clock), the decision gate is the privacy officer and counsel, notify or no-notify, and a 72-hour clock is declared", () => {
  const file = join(built.dir, "root", "loops", "breach-assessment.yaml");
  expect(existsSync(file)).toBe(true);
  const loop = Bun.YAML.parse(readFileSync(file, "utf8")) as Record<string, unknown> & { stages: { id: string; role?: string; compute?: unknown; signers?: unknown; decision?: { variant: string; options: { id: string }[] } }[]; deadlines: unknown[]; handoffs: unknown[] };
  expect(loop).toMatchObject({ id: "breach-assessment", case_type: "breach-assessment", compartments: ["insider"] });
  expect(loop.stages.find((s) => s.role === "compute")).toMatchObject({ compute: { pivot: "account_touched_stores" } });
  expect(loop.stages.find((s) => s.id === "plan")!.signers).toEqual({ seats: ["incident-commander"], quorum: 1 });
  const gate = loop.stages.find((s) => s.id === "publish")!;
  expect(gate.signers).toEqual({ seats: ["privacy-officer", "counsel"], quorum: 2, sod: ["not-author"], each_seat: true });
  expect(gate.decision!.variant).toBe("notify");
  expect(gate.decision!.options.map((o) => o.id)).toEqual(["notify", "no-notify"]);
  expect(loop.deadlines).toEqual([{ id: "synthetic-72h", starts: { signed: "plan" }, within: "72h", product: { kind: "decision-record", variant: "notify" }, on_lapse: "tell-privacy" }]);
});

test("the compute stage counts in code what the lake holds: the records, the personal stores and the categories; the card says it is code's", async () => {
  const s = await toGate("met");
  const card = Object.values(s.state.cards).find((c) => c.derived?.by === "compute")!;
  expect(want.records).toBeGreaterThan(0);
  expect(card.rows).toEqual([[want.records, want.stores, want.categories.join(",")]]);
  expect(card.columns).toEqual(["records", "stores", "categories"]);
  expect(card.compartments).toEqual(expect.arrayContaining(["insider"]));
  expect(latestDraft(s.state)!.product).toMatchObject({ kind: "decision-record", variant: "notify" });
  expect(s.state.skipped).toEqual([]);
});

test("the privacy officer and counsel complete the quorum of two; the clock started at the signed plan is due 72 hours on, and a published notify record before then meets it", async () => {
  const s = wb.session(ids.met!);
  const engine = hub.engine(ids.met!);
  engine.simulateSign({ actor: me, persona: "persona-privacy", option: "notify", conditions: [], expiry: null } as never);
  expect(s.state.run).toMatchObject({ status: "waiting", waiting: "publish" });
  engine.simulateSign({ actor: me, persona: "persona-counsel", option: "notify", conditions: [], expiry: null } as never);
  await engine.advance();
  expect(s.state.run).toMatchObject({ status: "finished", outcome: "published" });
  expect(ofType(s, "decision.recorded").map((e) => e.payload.option)).toEqual(["notify"]);
  const signedPlan = ofType(s, "gate.signed").find((e) => e.payload.gate === "plan")!;
  const report = passDeadlines(wb, composed.deps, { now: new Date(Date.parse(signedPlan.ts) + 10 * 3_600_000).toISOString() });
  expect(report.started).toEqual([`${s.id}/synthetic-72h`]);
  expect(report.met).toEqual([`${s.id}/synthetic-72h`]);
  expect(s.state.deadline!.started[0]!.due).toBe(new Date(Date.parse(signedPlan.ts) + 72 * 3_600_000).toISOString());
  expect(verifyDeadlines(dirOf(s.id))).toMatchObject({ ok: true });
  expect(verifyCase(dirOf(s.id)).ok).toBe(true);
  expect(s.state.skipped).toEqual([]);
});

test("a clock past its due time with no notify record lapses and notifies the privacy officer, once, and signs nothing; the second pass writes nothing", async () => {
  const s = await toGate("lapsed");
  const signedPlan = ofType(s, "gate.signed").find((e) => e.payload.gate === "plan")!;
  const due = Date.parse(signedPlan.ts) + 72 * 3_600_000;
  const before = s.state.seq;
  const early = passDeadlines(wb, composed.deps, { now: new Date(due - 1000).toISOString() });
  expect(early.lapsed).toEqual([]);
  const signedCount = ofType(s, "gate.signed").length;
  const late = passDeadlines(wb, composed.deps, { now: new Date(due + 1000).toISOString() });
  expect(late.lapsed).toEqual([`${s.id}/synthetic-72h`]);
  expect(late.notified.length).toBe(1);
  expect(ofType(s, "gate.signed")).toHaveLength(signedCount);
  expect(s.state.run).toMatchObject({ status: "waiting", waiting: "publish" });
  const after = s.state.seq;
  expect(after).toBeGreaterThan(before);
  expect(passDeadlines(wb, composed.deps, { now: new Date(due + 5000).toISOString() })).toMatchObject({ started: [], met: [], lapsed: [], notified: [] });
  expect(s.state.seq).toBe(after);
  expect(verifyDeadlines(dirOf(s.id))).toMatchObject({ ok: true });
});

test("verify recomputes the counts from the stored rows; the cases are blind", () => {
  for (const k of ["met", "lapsed"]) {
    expect(verifyCompute(dirOf(ids[k]!))).toMatchObject({ ok: true, cards: 1, problem: null });
    expect(toldBy(wb.session(ids[k]!), tellsOf(built.dir), ["a verdict or a plant word"])).toEqual([]);
  }
});

/** A copy of a case's folder in a temporary folder, its ledger rewritten (every hash re-chained) by `edit`. */
function forged(id: string, edit: (entries: Entry[], put: (text: string) => { blob: string; bytes: number }) => void): string {
  const copy = tempDir("breach-forge-");
  cpSync(dirOf(id), copy, { recursive: true });
  const store = new BlobStore(join(copy, "blobs"));
  rewrite(copy, (entries) => { edit(entries, (t) => store.put(t)); return entries; });
  return copy;
}
const computeEntry = (entries: Entry[]): Entry => entries.find((e) => e.type === "card.created" && (e.payload as { card: { derived?: { by: string } } }).card.derived?.by === "compute")!;

test("FORGERY: counts that lie, with the inputs, the card's row and the stage's output rewritten to agree and every hash re-chained, are caught by the recomputation; so are a key more, a list unsorted and a result that is not the case's", () => {
  const id = ids.met!;
  const lie = (edit: (out: Record<string, unknown>, inputs: { results: { blob: string }[] }) => void, row: Json[] | null) => (entries: Entry[], put: (t: string) => { blob: string; bytes: number }) => {
    const e = computeEntry(entries);
    const card = (e.payload as { card: { derived: { inputs: { blob: string; bytes: number } }; rows: Json[][] } }).card;
    const inputs = JSON.parse(new TextDecoder().decode(wb.session(id).blobs.get(card.derived.inputs.blob))) as { output: Record<string, unknown>; results: { blob: string }[] };
    edit(inputs.output, inputs);
    card.derived.inputs = put(canonical(inputs as unknown as Json));
    if (row !== null) card.rows = [row];
    const fin = entries.find((x) => x.type === "stage.finished" && x.seq > e.seq && (x.payload as { stage: string }).stage === e.stage)!;
    (fin.payload as { output: unknown }).output = put(canonical(inputs.output as unknown as Json));
  };
  const check = (f: ReturnType<typeof lie>): { ok: boolean; problem: string | null } => { const d = forged(id, f); try { return verifyCompute(d); } finally { rmSync(d, { recursive: true, force: true }); } };
  const records = check(lie((o) => { o.records = (o.records as number) + 1000; }, [want.records + 1000, want.stores, want.categories.join(",")]));
  expect(records.ok).toBe(false);
  expect(records.problem).toContain("recomputed");
  const cats = check(lie((o) => { o.categories = [...(o.categories as string[]), "zzz"]; }, [want.records, want.stores, [...want.categories, "zzz"].join(",")]));
  expect(cats.ok).toBe(false);
  expect(check(lie((o) => { o.note = "x"; }, null)).problem).toContain("note");
  expect(check(lie((o) => { o.categories = [...(o.categories as string[])].reverse().concat(["a"]); }, null)).problem).toContain("sorted");
  expect(check(lie((_o, i) => { i.results[0]!.blob = "f".repeat(64); }, null)).problem).toContain("result");
});
