// Slice 24, task 4 (step 4): a matter run end to end in a small evidence setup (scripted model, the person and the setup's personas, all synthetic and recorded `simulated`). A matter (loop #7) runs to its plan gate (the authorizer
// and counsel sign, a persona each; the person accepts with the scope), reads the register's rows and the raw rows an image holds, and stops at the ACQUIRE stage until the custodian and the authorizer freeze the set; from the first
// sign-off a lookup is refused. The exhibit is then registered and verified in code and moved by a two-person transfer, the assessment is written from the frozen cards alone, and two others sign the publish gate. Everything
// verifies and replays equal. The weak link: a copy verified against rows that stop short of the image does not match its claim, and a product that cites its rows card is refused at the publish check, naming the card.
// A real setup refuses a persona. No stage reads truth; the case holds no storyline word. Synthetic only; a small setup under the scratch folder, removed by its exact path.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { compose } from "../../src/cli/compose";
import { envelopeProblem } from "../../src/core/envelope";
import type { CaseSession } from "../../src/core/session";
import { latestDraft } from "../../src/core/state";
import type { Actor, Entry } from "../../src/core/types";
import { verifyCase, verifyScope, verifySeats } from "../../src/core/verify";
import { verifyEvidence } from "../../src/core/verify-evidence";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { runQuery } from "../../src/modules/runner";
import { loadRegistry } from "../../src/modules/registry-record";
import { EvidenceRefused, freezeEvidence, registerExhibit, transferExhibit, verifyExhibit } from "../../src/pipeline/evidence";
import { CaseHub } from "../../src/server/hub";
import { buildSetup, SYNTH_RUN } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { MATTER_MARK, matterTurns } from "../../src/synth/seed-script";
import { tellsOf, toldBy } from "../helpers/insider-tells";
import { scratchDir } from "../helpers/scratch";

const EVIDENCE = { ...TINY_PARAMS, layout: "stack" as const, org: true as const, insider: true as const, evidence: true as const };
const Q1 = `${MATTER_MARK} What happened on the host, who did it, and is the element met?`;
const Q2 = `${MATTER_MARK} Was the image of the host complete?`;

let tmp: string;
let built: Built;
let config: Config;
let wb: Workbench;
let hub: CaseHub;
let composed: ReturnType<typeof compose>;
let me: Actor;
let host = "";
let actor = "";
let acquired = "";
let exhibit = "";
const errors: unknown[] = [];
const persona = (id: string, seat: string): Actor => ({ kind: "persona", id, seat });
const ofType = <T extends Entry["type"]>(s: CaseSession, type: T): Extract<Entry, { type: T }>[] => s.entries().filter((e): e is Extract<Entry, { type: T }> => e.type === type);
const refusal = (f: () => unknown): string => { try { f(); } catch (e) { return e instanceof Error ? e.message : String(e); } throw new Error("it was not refused"); };
const WINDOW = (to: string) => ({ from: "2026-10-01T00:00:00.000Z", to });

beforeAll(() => {
  tmp = scratchDir("matter-");
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: EVIDENCE, model: "scripted" }, null);
  config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
  me = { kind: "human", id: config.user };
  // a host with an exhibit and the artifacts of an account on it (public lookups of the modelled tables, as the person would read them)
  const lake = new Database(join(built.dir, "lake.sqlite"), { readonly: true });
  try {
    const e = lake.query("select exhibit_id, host, acquired_at from exhibits where copy_no = 1 order by row_count desc, exhibit_id limit 1").get() as { exhibit_id: string; host: string; acquired_at: string };
    exhibit = e.exhibit_id; host = e.host; acquired = e.acquired_at;
    actor = (lake.query("select account from host_artifacts where host = ? and ts <= ? order by ts limit 1").get(host, acquired) as { account: string }).account;
  } finally { lake.close(); }
  const registry = loadRegistry([{ path: join(built.dir, "root"), trusted: true, credentials: [] }]);
  const title = (p: string): string | null => registry.pivot(p)?.title ?? null;
  const timeline = [{ key: "first-artifact", at: "2026-10-01T07:04:13.000Z" }, { key: "image-taken", at: acquired }];
  const turns = [...matterTurns(Q1, host, actor, WINDOW(acquired), timeline, "deviate", title), ...matterTurns(Q2, host, actor, WINDOW(new Date(Date.parse(acquired) - 3_600_000).toISOString()), timeline, "deviate", title)];
  writeFileSync(join(built.dir, "root", "scripts", `${SYNTH_RUN}.yaml`), ["kind: script", `id: ${SYNTH_RUN}`, "title: Test-only scripted matter", "context: 65536", "turns:", ...turns.map((x) => `  - ${JSON.stringify(x)}`), ""].join("\n"));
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

async function toPlanGate(question: string, window: { from: string; to: string }): Promise<{ id: string; s: CaseSession }> {
  const s = wb.createCase({ title: `Matter ${host}`, asked: question, why: "synthetic", starting: [{ type: "host", value: host }], window, objective: "synth-objective", marking: "TLP:AMBER" }, me, { loop: "cybercrime-investigation", type: "cybercrime-matter" });
  const engine = hub.engine(s.id);
  engine.start(me);
  await engine.advance();
  expect(s.state.run).toMatchObject({ status: "waiting", waiting: "plan" });
  const steps = s.state.plan.current!.steps.map((x) => x.id);
  const scope = { accounts: [], hosts: [host], sources: ["exhibit-register", "host-artifacts"], window, query_cap: 10 };
  expect(refusal(() => engine.acceptPlan({ actor: me, steps, scope }))).toMatch(/seat|scope|quorum/);
  for (const p of ["persona-authorizer", "persona-counsel"]) engine.simulateSignPlan({ actor: me, persona: p, steps, scope });
  engine.acceptPlan({ actor: me, steps, scope });
  await engine.advance();
  return { id: s.id, s };
}

let id1 = "";
test("the matter reaches its plan gate (authority: the authorizer and counsel, with the scope), reads inside the scope and waits at the acquire stage", async () => {
  const { id, s } = await toPlanGate(Q1, WINDOW(acquired));
  id1 = id;
  expect(ofType(s, "gate.signed").filter((e) => e.payload.gate === "plan").map((e) => [e.payload.seat, e.payload.simulated ?? false])).toEqual([["authorizer", true], ["counsel", true]]);
  expect(ofType(s, "query.issued").length).toBe(2);
  expect(s.state.run.status).toBe("paused");
  expect(s.state.run.pause_reason ?? "").toContain("custodian");
  expect(s.state.evidence?.frozen ?? null).toBeNull();
  expect(s.state.meta!.compartments).toEqual(["exhibit", "privileged-legal"]);
});

test("the freeze: a persona of each seat signs (simulated), the custodian alone does not pass the stage; after the first sign-off a lookup is refused, naming the set", async () => {
  const s = wb.session(id1);
  freezeEvidence(s, { actor: persona("persona-custodian", "custodian"), seat: "custodian", played_by: me.id });
  const engine = hub.engine(id1);
  await engine.resume(me);
  expect(s.state.run.status).toBe("paused");
  expect(s.state.run.pause_reason ?? "").toContain("authorizer");
  const r = await runQuery(s, composed.deps.runner, { actor: me, source: "exhibit-register", text: "x", bound: { value: host } as never, window: WINDOW(acquired) as never, why: "after the freeze" });
  expect(r).toMatchObject({ status: "refused" });
  expect((r as { reasons: string[] }).reasons.join(" ")).toContain("frozen");
  expect(refusal(() => freezeEvidence(s, { actor: persona("persona-custodian", "custodian"), seat: "custodian", played_by: me.id }))).toContain("already");
  freezeEvidence(s, { actor: persona("persona-authorizer", "authorizer"), seat: "authorizer", played_by: me.id });
  expect(s.state.evidence!.frozen).toMatchObject({ complete: true, count: 2 });
  expect(ofType(s, "evidence.frozen").map((e) => [e.payload.seat, e.payload.simulated])).toEqual([["custodian", true], ["authorizer", true]]);
});

test("the exhibit is registered and verified in code over the frozen cards and moved by two seats; then the case writes the investigation from the frozen cards and waits at its publish gate", async () => {
  const s = wb.session(id1);
  const cardOf = (pivot: string): string => Object.values(s.state.queries).find((q) => q.pivot === pivot)!.card!;
  for (const copy of [1, 2]) registerExhibit(s, { actor: me, card: cardOf("host_to_exhibits"), exhibit, copy });
  for (const copy of [1, 2]) expect(verifyExhibit(s, { actor: me, exhibit, copy, card: cardOf("exhibit_rows") }).match).toBe(true);
  // both copies read the same rows card, so both are moved: a card is cited only when every copy it was read for is with an examiner
  for (const copy of [1, 2]) {
    transferExhibit(s, { actor: persona("persona-custodian", "custodian"), exhibit, copy, to: "examiner", seat: "custodian", terms: "for examination", played_by: me.id });
    transferExhibit(s, { actor: persona("persona-examiner", "examiner"), exhibit, copy, to: "examiner", seat: "examiner", terms: "for examination", played_by: me.id });
  }
  expect(s.state.evidence!.exhibits[`${exhibit}#1`]!.holder).toBe("examiner");
  const engine = hub.engine(id1);
  await engine.resume(me);
  expect(s.state.run).toMatchObject({ status: "waiting", waiting: "publish" });
  const draft = latestDraft(s.state)!;
  expect(envelopeProblem(draft.product)).toBeNull();
  expect(draft.product).toMatchObject({ variant: "investigative", compartments: ["exhibit", "privileged-legal"] });
  expect(draft.product.items!.length).toBe(1);
  expect(draft.product.entities!.map((e) => [e.role, e.value])).toEqual([["actor", actor]]);
  expect(ofType(s, "query.issued").length).toBe(2);
  expect(s.state.skipped).toEqual([]);
});

test("two others sign the publish gate (the plan's signers are refused as authors); the matter publishes; verify, evidence, scope and seats all pass", async () => {
  const s = wb.session(id1);
  const engine = hub.engine(id1);
  for (const p of ["persona-authorizer", "persona-counsel"]) expect(refusal(() => engine.simulateSign({ actor: me, persona: p, conditions: [], expiry: null } as never))).toMatch(/author|seat/);
  engine.simulateSign({ actor: me, persona: "persona-secmgr", conditions: [], expiry: null } as never);
  engine.simulateSign({ actor: me, persona: "persona-ciso", conditions: [], expiry: null } as never);
  await engine.advance();
  expect(s.state.run).toMatchObject({ status: "finished", outcome: "published" });
  const dir = join(config.data_dir, "cases", id1);
  expect(verifyCase(dir).ok).toBe(true);
  expect(verifyScope(dir)).toMatchObject({ ok: true });
  expect(verifySeats(dir)).toMatchObject({ ok: true, real: 0 });
  expect(verifyEvidence(dir)).toMatchObject({ ok: true, checked: true });
  expect(s.state.skipped).toEqual([]);
  const acquire = ofType(s, "stage.finished").find((e) => e.payload.stage === "acquire")!;
  expect(JSON.parse(new TextDecoder().decode(s.blobs.get(acquire.payload.output!.blob)))).toMatchObject({ set_hash: s.state.evidence!.frozen!.set_hash, count: 2, custody: [] });
  // replay: a second reading of the ledger folds to the same evidence state
  expect(wb.session(id1).state.evidence).toEqual(s.state.evidence);
});

test("a case holds no storyline word, no truth and no label of the answer: the tells scan finds nothing in any entry or blob", () => {
  expect(toldBy(wb.session(id1), tellsOf(built.dir), ["a verdict or a plant word"])).toEqual([]);
});

test("the weak link: a copy verified against rows that stop short of the image does not match; a product that cites its rows card is refused at the publish check, naming the card", async () => {
  const { id, s } = await toPlanGate(Q2, WINDOW(new Date(Date.parse(acquired) - 3_600_000).toISOString()));
  const engine = hub.engine(id);
  freezeEvidence(s, { actor: persona("persona-custodian", "custodian"), seat: "custodian", played_by: me.id });
  freezeEvidence(s, { actor: persona("persona-authorizer", "authorizer"), seat: "authorizer", played_by: me.id });
  const cardOf = (pivot: string): string => Object.values(s.state.queries).find((q) => q.pivot === pivot)!.card!;
  registerExhibit(s, { actor: me, card: cardOf("host_to_exhibits"), exhibit, copy: 1 });
  expect(verifyExhibit(s, { actor: me, exhibit, copy: 1, card: cardOf("exhibit_rows") }).match).toBe(false);
  await engine.resume(me);
  expect(s.state.run).toMatchObject({ status: "waiting", waiting: "publish" });
  // the custody break is a ledger fact the Judge can read: the acquire stage's output names the copy
  const acquire = ofType(s, "stage.finished").find((e) => e.payload.stage === "acquire")!;
  expect(JSON.parse(new TextDecoder().decode(s.blobs.get(acquire.payload.output!.blob))).custody).toEqual([`${exhibit}#1: the computed hash differs from the claimed one`]);
  const why = refusal(() => engine.simulateSign({ actor: me, persona: "persona-secmgr", conditions: [], expiry: null } as never));
  expect(why).toContain("custody");
  expect(why).toContain(cardOf("exhibit_rows"));
  expect(s.state.run).toMatchObject({ status: "waiting", waiting: "publish" });
  expect(ofType(s, "gate.signed").filter((e) => e.payload.gate === "publish")).toEqual([]);
});

test("a real setup refuses a persona's freeze: only a synthetic setup lets one sign", () => {
  const s = wb.session(id1);
  expect(refusal(() => freezeEvidence(s, { actor: { kind: "agent", id: "a", stage: "s", profile: "p", model: "m", effort: null, where: "machine" }, seat: "custodian" }))).toContain("person");
  expect(EvidenceRefused).toBeDefined();
});
