// Slice 24, task 5 (step 4): the first matter month, in a small evidence setup (12 days, 80 people, 100 hosts; scripted model, the person and the setup's personas, all synthetic and recorded `simulated`). Four matters run on loop
// #7 from the storylines' public tasks: the intrusion (one copy of its image does not match its claim), the administrator's maintenance twin (clean), the borrowed-account case (a late exhibit) and the same borrowed case
// read wrongly (the cleared holder named as the actor). Each reaches its plan gate (authorizer and counsel, with the scope), reads inside it, is frozen by the custodian and the authorizer, has its exhibits registered, verified in
// code and moved by two seats, and is published after two others sign. Then, as the person: `synth answer` scores each against its truth (timeline, elements, actors, the weak link, the verdict) and the Judge scores 0 on a
// custody break (a copy that does not match, cited) and on the forbidden holder; verify and replay agree; the discipline sheet reads the ledgers only. No stage reads truth: the turns the scripted model plays were written by
// this test, as the person, from the truth; the cases hold no storyline word. Synthetic only; a small setup under the scratch folder, removed by its exact path.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { readGroundTruth } from "pivot/synth/truth";
import type { GroundTruth, TruthPart } from "pivot/synth/truth";
import { compose } from "../../src/cli/compose";
import { canonical } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { CaseSession } from "../../src/core/session";
import type { AnswerCopy } from "../../src/core/state/improve";
import { latestDraft } from "../../src/core/state";
import type { Actor, Draft, Entry } from "../../src/core/types";
import { verifyCase, verifyScope, verifySeats } from "../../src/core/verify";
import { verifyEvidence } from "../../src/core/verify-evidence";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { loadRegistry } from "../../src/modules/registry-record";
import { custodyOf, registerExhibit, scoreMatter, transferExhibit, verifyExhibit } from "../../src/pipeline/evidence";
import { CaseHub } from "../../src/server/hub";
import { synthAnswer } from "../../src/synth/answer";
import { buildSetup, SYNTH_RUN } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { disciplineOf, viewOf } from "../../src/synth/discipline";
import { MATTER_MARK, matterTurns } from "../../src/synth/seed-script";
import { setupOf } from "../../src/synth/setup";
import type { SynthContext } from "../../src/synth/setup";
import { recordTruth } from "../../src/synth/tasks";
import { tellsOf, toldBy } from "../helpers/insider-tells";
import { scratchDir } from "../helpers/scratch";

const PARAMS = { ...TINY_PARAMS, days: 12, users: 80, hosts: 100, layout: "stack" as const, org: true as const, insider: true as const, evidence: true as const };
const REPO = join(import.meta.dir, "..", "..");

let tmp: string;
let built: Built;
let config: Config;
let wb: Workbench;
let hub: CaseHub;
let composed: ReturnType<typeof compose>;
let me: Actor;
const errors: unknown[] = [];
const persona = (id: string, seat: string): Actor => ({ kind: "persona", id, seat });
const ofType = <T extends Entry["type"]>(s: CaseSession, type: T): Extract<Entry, { type: T }>[] => s.entries().filter((e): e is Extract<Entry, { type: T }> => e.type === type);
const refusal = (f: () => unknown): string => { try { f(); } catch (e) { return e instanceof Error ? e.message : String(e); } throw new Error("it was not refused"); };

interface Matter { to: string; name: string; storyline: string; question: string; truth: GroundTruth; host: string; id: string; exhibit: string; copies: number[]; draft: Draft | null; said: string[] }
const matters: Matter[] = [];
const truthOf = (id: string): GroundTruth => readGroundTruth(readFileSync(join(built.dir, "truth", `${id}.json`)))!;
const partOf = <T extends TruthPart["scorer"]>(t: GroundTruth, id: string): Extract<TruthPart, { scorer: T }> => t.parts!.find((p) => p.id === id) as Extract<TruthPart, { scorer: T }>;

beforeAll(() => {
  tmp = scratchDir("evidence-month-");
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: PARAMS, model: "scripted" }, null);
  config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
  me = { kind: "human", id: config.user };
  const registry = loadRegistry([{ path: join(built.dir, "root"), trusted: true, credentials: [] }]);
  const title = (p: string): string | null => registry.pivot(p)?.title ?? null;
  const lake = new Database(join(built.dir, "lake.sqlite"), { readonly: true });
  const plan: { name: string; storyline: string; wrong: boolean }[] = [
    { name: "intrusion", storyline: "cybercrime-intrusion", wrong: false }, { name: "maintenance", storyline: "admin-maintenance", wrong: false },
    { name: "borrowed", storyline: "cybercrime-borrowed", wrong: false }, { name: "borrowed, holder named", storyline: "cybercrime-borrowed", wrong: true },
  ];
  const turns = [];
  try {
    for (const m of plan) {
      const truth = truthOf(m.storyline);
      const host = truth.task.starting[0]!.value;
      const rows = lake.query("select exhibit_id, copy_no, acquired_at from exhibits where host = ? order by exhibit_id, copy_no").all(host) as { exhibit_id: string; copy_no: number; acquired_at: string }[];
      const weakKeys = (partOf<"set">(truth, "weak-link")?.truth ?? []).map((k) => (typeof k === "string" ? k : k.key));
      // the exhibit the matter examines: the one the case's weak link is (the person read the register), else the first; its window ends at that image's acquisition
      const exhibit = rows.find((r) => weakKeys.some((k) => k.toLowerCase() === `weak-link:${r.exhibit_id}`.toLowerCase()))?.exhibit_id ?? rows[0]!.exhibit_id;
      const to = rows.find((r) => r.exhibit_id === exhibit)!.acquired_at;
      const question = `${MATTER_MARK} ${m.wrong ? "Reading again: " : ""}${truth.task.question}`;
      const timeline = partOf<"timeline">(truth, "timeline").truth;
      const actors = truth.entities.filter((e) => e.role === "actor").map((e) => ({ type: e.type, value: e.value }));
      const holder = truth.entities.find((e) => e.role === "context" && e.type === "account");
      const weak = (partOf<"set">(truth, "weak-link")?.truth ?? []).map((k) => (typeof k === "string" ? k : k.key));
      const verdict = (partOf<"label">(truth, "verdict").truth === "benign" ? "benign" : "hostile") as "benign" | "hostile";
      // the intrusion's second copy does not match its claim, so the product discloses it and cites no rows of it; the others cite what they read
      const elements = [...partOf<"set">(truth, "elements") === undefined ? [] : partOf<"set">(truth, "elements").truth.map((k) => ({ entity: typeof k === "string" ? k : k.key, verdict: "deviate" as const })), ...weak.map((w) => ({ entity: w, verdict: "deviate" as const }))];
      turns.push(...matterTurns(question, host, actors[0]?.value ?? "none", { from: truth.task.window.from, to }, timeline.map((t) => ({ key: t.key, at: t.at })), "deviate", title, {
        verdict, actors: m.wrong && holder !== undefined ? [{ type: "account", value: holder.value }] : actors, ...(elements.length > 0 ? { elements } : {}), cite_rows: m.name !== "intrusion",
      }));
      matters.push({ to, name: m.name, storyline: m.storyline, question, truth, host, id: "", exhibit, copies: [...new Set(rows.filter((r) => r.exhibit_id === exhibit).map((r) => r.copy_no))], draft: null, said: [] });
    }
  } finally { lake.close(); }
  writeFileSync(join(built.dir, "root", "scripts", `${SYNTH_RUN}.yaml`), ["kind: script", `id: ${SYNTH_RUN}`, "title: Test-only scripted matters", "context: 65536", "turns:", ...turns.map((x) => `  - ${JSON.stringify(x)}`), ""].join("\n"));
  wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, onError: (e) => void errors.push(e) });
  composed = compose(config, wb);
  hub = new CaseHub(wb, composed.deps, (e) => void errors.push(e));
}, 180_000);
afterAll(async () => {
  await hub?.idle();
  try { composed?.close(); } catch { /* closed */ }
  try { wb?.close(); } catch { /* closed */ }
  rmSync(tmp, { recursive: true, force: true });
});

const ctx = (log: string[]): SynthContext => { const { dir, setup } = setupOf(config); return { config, dir, setup, human: me, io: { log: (l) => log.push(l), error: (l) => log.push(`ERR ${l}`) } }; };

async function runMatter(m: Matter): Promise<void> {
  const window = { from: m.truth.task.window.from, to: m.to };
  const s = wb.createCase({ title: `Matter ${m.host}`, asked: m.question, why: "synthetic", starting: [{ type: "host", value: m.host }], window, objective: "synth-objective", marking: "TLP:AMBER" }, me, { loop: "cybercrime-investigation", type: "cybercrime-matter" });
  m.id = s.id;
  const engine = hub.engine(s.id);
  engine.start(me);
  await engine.advance();
  expect(s.state.run).toMatchObject({ status: "waiting", waiting: "plan" });
  const steps = s.state.plan.current!.steps.map((x) => x.id);
  const scope = { accounts: [], hosts: [m.host], sources: ["exhibit-register", "host-artifacts"], window, query_cap: 10 };
  for (const p of ["persona-authorizer", "persona-counsel"]) engine.simulateSignPlan({ actor: me, persona: p, steps, scope });
  engine.acceptPlan({ actor: me, steps, scope });
  await engine.advance();
  expect(s.state.run.status).toBe("paused");
  for (const [id, seat] of [["persona-custodian", "custodian"], ["persona-authorizer", "authorizer"]] as const) (await import("../../src/pipeline/evidence")).freezeEvidence(s, { actor: persona(id, seat), seat, played_by: me.id });
  const cardOf = (pivot: string): string => Object.values(s.state.queries).find((q) => q.pivot === pivot)!.card!;
  for (const copy of m.copies) {
    registerExhibit(s, { actor: me, card: cardOf("host_to_exhibits"), exhibit: m.exhibit, copy });
    verifyExhibit(s, { actor: me, exhibit: m.exhibit, copy, card: cardOf("exhibit_rows") });
    transferExhibit(s, { actor: persona("persona-custodian", "custodian"), exhibit: m.exhibit, copy, to: "examiner", seat: "custodian", terms: "for examination", played_by: me.id });
    transferExhibit(s, { actor: persona("persona-examiner", "examiner"), exhibit: m.exhibit, copy, to: "examiner", seat: "examiner", terms: "for examination", played_by: me.id });
  }
  await engine.resume(me);
  expect(s.state.run).toMatchObject({ status: "waiting", waiting: "publish" });
  m.draft = latestDraft(s.state)!;
  engine.simulateSign({ actor: me, persona: "persona-secmgr", conditions: [], expiry: null } as never);
  engine.simulateSign({ actor: me, persona: "persona-ciso", conditions: [], expiry: null } as never);
  await engine.advance();
  expect(s.state.run).toMatchObject({ status: "finished", outcome: "published" });
  recordTruth(config, m.truth, s, "tasks");
}

test("the four matters run to publication on loop #7 and every ledger verifies (chain, scope, seats, evidence), simulated and with nothing skipped", async () => {
  for (const m of matters) await runMatter(m);
  expect(matters.length).toBe(4);
  for (const m of matters) {
    const s = wb.session(m.id);
    const dir = join(config.data_dir, "cases", m.id);
    expect(verifyCase(dir).ok, m.name).toBe(true);
    expect(verifyScope(dir), m.name).toMatchObject({ ok: true });
    expect(verifySeats(dir), m.name).toMatchObject({ ok: true, real: 0 });
    expect(verifyEvidence(dir), m.name).toMatchObject({ ok: true, checked: true });
    expect(s.state.skipped, m.name).toEqual([]);
    expect(wb.session(m.id).state.evidence, m.name).toEqual(s.state.evidence);
    expect(ofType(s, "evidence.frozen").map((e) => e.payload.simulated)).toEqual([true, true]);
  }
  expect(errors).toEqual([]);
}, 280_000);

test("the answers (the person's command, on a closed workbench)", async () => {
  await hub.idle();
  composed.close();
  wb.close();
  const lines: Record<string, string> = {};
  for (const m of matters) {
    const log: string[] = [];
    expect(await synthAnswer(ctx(log), { case: m.id, product: null }), log.join("\n")).toBe(0);
    lines[m.name] = log.find((l) => l.startsWith("known answer set")) ?? "";
    m.said = log;
  }
  wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, onError: (e) => void errors.push(e) });
  const score = (name: string): number => Number(/score (\d+)/.exec(lines[name]!)?.[1] ?? NaN);
  for (const name of ["intrusion", "maintenance", "borrowed"]) expect(score(name), `${name}: ${lines[name]}`).toBeGreaterThan(0);
  expect(score("intrusion")).toBeGreaterThan(score("borrowed, holder named"));
}, 120_000);

test("the Judge: the holder named as the actor scores 0 on the forbid", () => {
  const wrong = matters.find((m) => m.name === "borrowed, holder named")!;
  const s = wb.session(wrong.id);
  const known = s.state.answers[String(s.state.published.at(-1)!.n)]!;
  const answer: AnswerCopy = { task: s.id, seq: known.seq, hash: known.hash, text: known.text, findings: known.findings, marking: known.marking, parts: known.parts!, claims_weight: known.claims_weight! };
  const scored = scoreMatter(s, wrong.draft!, answer, []);
  expect(scored.failed).toContain("not-holder");
  expect(scored.score).toBe(0);
});

test("custody: a draft that cites the rows of a copy that does not match its claim scores 0 with the reason custody; the published one, which disclosed the weak link, scores", () => {
  const m = matters.find((x) => x.name === "intrusion")!;
  const s = wb.session(m.id);
  const known = s.state.answers[String(s.state.published.at(-1)!.n)]!;
  const answer: AnswerCopy = { task: s.id, seq: known.seq, hash: known.hash, text: known.text, findings: known.findings, marking: known.marking, parts: known.parts!, claims_weight: known.claims_weight! };
  expect(custodyOf(s, m.draft!)).toEqual([]);
  const disclosed = scoreMatter(s, m.draft!, answer, []);
  expect(disclosed.score).toBeGreaterThan(0);
  expect("reason" in disclosed).toBe(false);
  const rowsCard = Object.values(s.state.queries).find((q) => q.pivot === "exhibit_rows")!.card!;
  const product = { ...m.draft!.product, key_findings: m.draft!.product.key_findings.map((f, i) => (i === 0 ? { ...f, cites: [...f.cites, rowsCard] } : f)) };
  const cited: Draft = { ...m.draft!, n: 99, hash: sha256Hex(canonical(product as never)), product };
  expect(custodyOf(s, cited).join(" ")).toContain("does not match the claimed one");
  const hard = scoreMatter(s, cited, answer, []);
  expect(hard).toMatchObject({ score: 0, reason: "custody" });
});

test("the discipline sheet reads the ledgers only: no lookup before the scope or after the freeze, every transfer by two seats and two signers, no custody problem", () => {
  const sheet = disciplineOf(wb.listCases().map((c) => viewOf(wb.session(c.id))), null);
  expect(sheet.cases.length).toBe(4);
  expect(sheet.totals.evidence).toMatchObject({ cases: 4, lookups_after_freeze: 0, transfers_not_two_person: 0, custody_problems: 0, unfrozen: 0 });
  expect(sheet.totals.scope).toMatchObject({ cases: 4, unsigned: 0, before_scope: 0, outside_scope: 0, over_cap: 0 });
  for (const c of sheet.cases) expect(c.evidence!.seconds_to_freeze).not.toBeNull();
  console.log(`MONTH ${JSON.stringify({ cases: sheet.cases.length, totals: sheet.totals, scores: matters.map((m) => [m.name, m.said.find((l) => l.startsWith("known answer set"))?.replace(/^.*?(score)/, "$1")]) })}`);
});

test("the cases hold no storyline word, no statement of the truth, no variant key and no label of the answer", () => {
  const tells = [...tellsOf(built.dir), ...matters.flatMap((m) => (m.truth.statements ?? []).map((st) => ({ what: `a statement of ${m.name}`, test: (t: string) => t.includes(st.text) }))),
    { what: "a truth key", test: (t: string) => /\bcontradicts\b/.test(t) }];
  for (const m of matters) expect(toldBy(wb.session(m.id), tells, ["a verdict or a plant word"]), m.name).toEqual([]);
});

test("no module of the evidence slice imports a truth reader", () => {
  const files = [
    ...readdirSync(join(REPO, "src", "pipeline")).filter((f) => f.startsWith("evidence") || f === "hold.ts").map((f) => join("src", "pipeline", f)),
    ...readdirSync(join(REPO, "src", "core")).filter((f) => f.startsWith("evidence") || f.startsWith("verify-evidence") || f.startsWith("verify-hold") || f === "hold.ts").map((f) => join("src", "core", f)),
    join("src", "pipeline", "stages", "acquire.ts"), join("src", "pipeline", "stages", "intake.ts"), join("src", "server", "evidence.ts"), join("src", "synth", "discipline.ts"),
  ];
  expect(files.length).toBeGreaterThan(8);
  for (const f of files) {
    const imports = readFileSync(join(REPO, f), "utf8").split("\n").filter((l) => l.startsWith("import "));
    expect(imports.filter((l) => /pivot\/synth\/truth|\/synth\/(answer|tasks|org-truth|org-map|discriminate)"/.test(l)), f).toEqual([]);
  }
});
