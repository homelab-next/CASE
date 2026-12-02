// Slice 23, task 4b (loop #10): the insider inquiry in a small insider setup (the scripted model, the person and the setup's personas). A triage note routed to insider-inquiry would spawn it; here the case is
// made with the question the turns hold, and run to its gates. Its plan gate is the open-watch gate: counsel, the HR partner and the security manager sign (personas, simulated), the person accepts the plan with
// the scope record, and only then do the lookups run, inside the scope. The assessment states an inquiry label. The publish gate is signed by the privacy officer and a leader (quorum 2, not-author): the plan
// gate's three signers count as authors, so those two are the seats a valid quorum exists in; an author's persona is refused. Everything verifies and nothing a truth holds is in any case. Synthetic only; a
// small setup under the scratch folder, removed by its exact path.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { compose } from "../../src/cli/compose";
import { envelopeProblem } from "../../src/core/envelope";
import type { CaseSession } from "../../src/core/session";
import { latestDraft } from "../../src/core/state";
import type { Actor, Entry } from "../../src/core/types";
import { verifyCase, verifyScope, verifySeats } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { loadRegistry } from "../../src/modules/registry-record";
import { CaseHub } from "../../src/server/hub";
import { buildSetup, SYNTH_RUN } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { INSIDER_MARK, breachTurns, insiderInquiryTurns } from "../../src/synth/seed-script";
import { tellsOf, toldBy } from "../helpers/insider-tells";
import { scratchDir } from "../helpers/scratch";

const INSIDER = { ...TINY_PARAMS, layout: "stack" as const, org: true as const, insider: true as const };
const QUESTION = `${INSIDER_MARK} What did the account do with the company's files in the window, and was it authorised?`;

let tmp: string;
let built: Built;
let config: Config;
let wb: Workbench;
let hub: CaseHub;
let composed: ReturnType<typeof compose>;
let me: Actor;
const QUESTION2 = `${INSIDER_MARK} Was the account used by somebody else in the window?`;
let account = "";
let window: { from: string; to: string };
let id = "";
const errors: unknown[] = [];
const ofType = <T extends Entry["type"]>(s: CaseSession, type: T): Extract<Entry, { type: T }>[] => s.entries().filter((e): e is Extract<Entry, { type: T }> => e.type === type);

beforeAll(() => {
  tmp = scratchDir("insider-inquiry-");
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: INSIDER, model: "scripted" }, null);
  config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
  me = { kind: "human", id: config.user };
  // an account that did something in the lake and the window it did it in (public lookups of the modelled table, as the person would read them)
  const lake = new Database(join(built.dir, "lake.sqlite"), { readonly: true });
  try {
    const row = lake.query("select account, min(ts) as a, max(ts) as b from file_access group by account order by count(*) desc limit 1").get() as { account: string; a: string; b: string };
    account = row.account;
  } finally { lake.close(); }
  window = { from: "2026-10-01T00:00:00.000Z", to: "2026-10-05T00:00:00.000Z" };
  const registry = loadRegistry([{ path: join(built.dir, "root"), trusted: true, credentials: [] }]);
  const title = (p: string): string | null => registry.pivot(p)?.title ?? null;
  const turns = [...insiderInquiryTurns(QUESTION, account, window, "violation", title), ...insiderInquiryTurns(QUESTION2, account, window, "compromised", title), ...breachTurns(QUESTION, account, window, "Statement: none", "notify", title)];
  writeFileSync(join(built.dir, "root", "scripts", `${SYNTH_RUN}.yaml`), ["kind: script", `id: ${SYNTH_RUN}`, "title: Test-only scripted inquiry", "context: 65536", "turns:", ...turns.map((x) => `  - ${JSON.stringify(x)}`), ""].join("\n"));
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
const caseOf = (): CaseSession => wb.session(id);
const refusal = (f: () => unknown): string => { try { f(); } catch (e) { return e instanceof Error ? e.message : String(e); } throw new Error("it was not refused"); };

test("an insider setup holds the insider inquiry and triage's version 5; the org layout's triage is still version 4", () => {
  const root = join(built.dir, "root");
  expect(existsSync(join(root, "loops", "insider-inquiry.yaml"))).toBe(true);
  const loop = Bun.YAML.parse(readFileSync(join(root, "loops", "insider-inquiry.yaml"), "utf8")) as Record<string, unknown> & { stages: { id: string; signers?: unknown }[] };
  expect(loop).toMatchObject({ id: "insider-inquiry", scope: "required", compartments: ["insider"], case_type: "insider-inquiry" });
  expect(loop.stages.find((s) => s.id === "plan")!.signers).toEqual({ seats: ["counsel", "hr-partner", "security-manager"], quorum: 3, sod: ["not-author"], each_seat: true });
  expect(loop.stages.find((s) => s.id === "publish")!.signers).toEqual({ seats: ["privacy-officer", "leader"], quorum: 2, sod: ["not-author"], each_seat: true });
  const triage = Bun.YAML.parse(readFileSync(join(root, "loops", "intake-triage.yaml"), "utf8")) as { version: number; handoffs: { id: string; edge: string; loop: string; when: unknown }[] };
  expect(triage.version).toBe(5);
  expect(triage.handoffs.find((h) => h.id === "tp-escalate-insider")).toMatchObject({ edge: "spawn", loop: "insider-inquiry", when: { disposition: "tp-escalate", route: "insider-inquiry" } });
  const org = Bun.YAML.parse(readFileSync(join(import.meta.dir, "..", "..", "synth", "layouts", "stack-org", "loops", "intake-triage.yaml"), "utf8")) as { version: number };
  expect(org.version).toBe(4);
});

test("the case runs to its plan gate, which waits for three seats with the scope record; the person alone signs nothing and nothing has queried", async () => {
  const s = wb.createCase({ title: `Inquiry ${account}`, asked: QUESTION, why: "synthetic", starting: [{ type: "account", value: account }], window, objective: "synth-objective", marking: "TLP:AMBER" }, me, { loop: "insider-inquiry", type: "insider-inquiry" });
  id = s.id;
  const engine = hub.engine(id);
  engine.start(me);
  await engine.advance();
  expect(s.state.run).toMatchObject({ status: "waiting", waiting: "plan" });
  expect(ofType(s, "gate.waiting").at(-1)!.payload).toMatchObject({ gate: "plan", signers: { quorum: 3, seats: ["counsel", "hr-partner", "security-manager"], sod: ["not-author"], each_seat: true } });
  expect(s.state.meta!.compartments).toEqual(["insider"]);
  expect(ofType(s, "query.issued")).toHaveLength(0);
  const before = s.state.seq;
  expect(refusal(() => engine.acceptPlan({ actor: me, steps: s.state.plan.current!.steps.map((x) => x.id) }))).toMatch(/seat|scope/);
  expect(s.state.seq).toBe(before);
});

test("three personas sign the open-watch gate with the scope; the person accepts; the lookups run inside the scope and the case reaches its publish gate", async () => {
  const s = caseOf();
  const engine = hub.engine(id);
  const steps = s.state.plan.current!.steps.map((x) => x.id);
  const scope = { accounts: [account], hosts: [], sources: ["file-audit", "badge"], window, query_cap: 10 };
  for (const persona of ["persona-counsel", "persona-hr", "persona-secmgr"]) engine.simulateSignPlan({ actor: me, persona, steps, scope });
  expect(ofType(s, "query.issued")).toHaveLength(0);
  engine.acceptPlan({ actor: me, steps, scope });
  await engine.advance();
  expect(s.state.run).toMatchObject({ status: "waiting", waiting: "publish" });
  const issued = ofType(s, "query.issued");
  expect(issued.length).toBe(2);
  const draft = latestDraft(s.state)!;
  expect(envelopeProblem(draft.product)).toBeNull();
  expect(draft.product).toMatchObject({ inquiry: "violation", compartments: ["insider"] });
  expect(draft.product.entities!.map((e) => e.value)).toEqual([account]);
  expect(s.state.skipped).toEqual([]);
});

test("the publish gate: the three plan signers' personas are refused as authors; the privacy officer and a leader complete the quorum of two; the case verifies", async () => {
  const s = caseOf();
  const engine = hub.engine(id);
  for (const persona of ["persona-counsel", "persona-hr", "persona-secmgr"]) expect(refusal(() => engine.simulateSign({ actor: me, persona, conditions: [], expiry: null } as never))).toMatch(/author|seat/);
  engine.simulateSign({ actor: me, persona: "persona-privacy", conditions: [], expiry: null } as never);
  expect(s.state.run).toMatchObject({ status: "waiting", waiting: "publish" });
  engine.simulateSign({ actor: me, persona: "persona-ciso", conditions: [], expiry: null } as never);
  await engine.advance();
  expect(s.state.run).toMatchObject({ status: "finished", outcome: "published" });
  expect(ofType(s, "gate.signed").filter((e) => e.payload.gate === "publish").map((e) => [e.payload.seat, e.payload.simulated ?? false])).toEqual([["privacy-officer", true], ["ciso", true]]);
  const dir = join(config.data_dir, "cases", id);
  expect(verifyCase(dir).ok).toBe(true);
  expect(verifyScope(dir)).toMatchObject({ ok: true });
  expect(verifySeats(dir)).toMatchObject({ ok: true, real: 0 });
  expect(s.state.skipped).toEqual([]);
  expect(errors).toEqual([]);
});

test("the scan itself names a storyline id, a twin and a title when one is planted in a text", () => {
  const tells = tellsOf(built.dir);
  for (const planted of ["departing-insider", "role-change", "exercise-intrusion", "holder-badged-in"]) expect(tells.some((t) => t.test(`x ${planted} y`)), planted).toBe(true);
});

test("the finished inquiry is blind: no entry or blob of the case, what a model was sent included, names a storyline, a twin, a title, a variant key or a verdict word", () => {
  const s = caseOf();
  // the verdict words are the stack's own vocabulary (a tool's verdict enum, the rules' benign hypothesis), excused as insider-blind.test.ts excuses them for model requests
  expect(toldBy(s, tellsOf(built.dir), ["a verdict or a plant word"])).toEqual([]);
});

/** Runs an inquiry of the given question to the end: three personas sign the plan with the scope, the person accepts, two others sign the publish gate. */
async function runInquiry(question: string): Promise<CaseSession> {
  const s = wb.createCase({ title: `Inquiry ${account}`, asked: question, why: "synthetic", starting: [{ type: "account", value: account }], window, objective: "synth-objective", marking: "TLP:AMBER" }, me, { loop: "insider-inquiry", type: "insider-inquiry" });
  const engine = hub.engine(s.id);
  engine.start(me);
  await engine.advance();
  const steps = s.state.plan.current!.steps.map((x) => x.id);
  const scope = { accounts: [account], hosts: [], sources: ["file-audit", "badge"], window, query_cap: 10 };
  for (const persona of ["persona-counsel", "persona-hr", "persona-secmgr"]) engine.simulateSignPlan({ actor: me, persona, steps, scope });
  engine.acceptPlan({ actor: me, steps, scope });
  await engine.advance();
  for (const persona of ["persona-privacy", "persona-ciso"]) engine.simulateSign({ actor: me, persona, conditions: [], expiry: null } as never);
  await engine.advance();
  return s;
}

test("an inquiry that finds the account was somebody else's use of it spawns the deconfliction check, handed the account and the window and nothing of the registry", async () => {
  const s = await runInquiry(QUESTION2);
  expect(s.state.run).toMatchObject({ status: "finished", outcome: "published" });
  expect(latestDraft(s.state)!.product).toMatchObject({ inquiry: "compromised" });
  await hub.completeHandoffs();
  const made = Object.values(s.state.handoffs!.made);
  expect(made.map((m) => [m.edge, m.loop, m.status])).toEqual([["spawn", "deconfliction-check", "made"]]);
  const child = wb.session(made[0]!.receiver!.case);
  expect(child.state.loop.id).toBe("deconfliction-check");
  expect(child.state.meta!.starting.map((o) => [o.type, o.value])).toEqual([["account", account]]);
  expect(child.state.meta!.compartments).toEqual(expect.arrayContaining(["exercise", "insider"]));
  expect(Object.values(child.state.cards).some((c) => c.derived?.by === "match")).toBe(true);
  expect(toldBy(child, tellsOf(built.dir), ["a verdict or a plant word"])).toEqual([]);
});

test("an inquiry that finds a violation spawns the breach assessment, handed the account and the window; it runs to its first gate, the plan gate that starts its clock, and nothing is signed for anyone", async () => {
  await hub.completeHandoffs();
  const s = caseOf();
  const made = Object.values(s.state.handoffs!.made);
  expect(made.map((m) => [m.edge, m.loop, m.status])).toEqual([["spawn", "breach-assessment", "made"]]);
  const child = wb.session(made[0]!.receiver!.case);
  expect(child.state.loop.id).toBe("breach-assessment");
  expect(child.state.meta!.starting.map((o) => [o.type, o.value])).toEqual([["account", account]]);
  expect(child.state.meta!.compartments).toEqual(expect.arrayContaining(["insider"]));
  expect(child.state.run).toMatchObject({ status: "waiting", waiting: "plan" });
  expect(ofType(child, "gate.signed")).toHaveLength(0);
  expect(toldBy(child, tellsOf(built.dir), ["a verdict or a plant word"])).toEqual([]);
  expect(child.state.skipped).toEqual([]);
});
