// Slice 21's acceptance on the stack (Task 4): a three-week controls month on a TINY stack setup, the scripted model, the person and the setup's personas. The clock starts at the
// build's start and the test walks it six hours at a time with `synth clock run`; after each stop it passes every waiting gate of the control loops (the plan gates by the person, a
// request's acceptance and the publish gates by the matching persona, recorded simulated), until nothing waits. Week 1's assessment finds the planted deviations (the sensor-coverage hole,
// a critical finding) and requests an exception review for each; the security manager's persona accepts a 13-day exception for sensor-coverage and opens a plan-of-action item for
// the critical finding. Week 2's assessment shows the sensor-coverage item waived and still deviate; a second plan-of-action item is opened. `synth claims` plants two claims (one true,
// one false, the truth kept in synth-truth/); remediation-verify closes the true one and refuses the false one on the record; a third claim of the refused item is closed by attestation
// and verify prints it OVERRULED. The exception expires: exactly one exception-review case opens, with a reopens link, and nothing is signed. Week 3 shows the item unwaived.
// Every register verify is clean (strict), a second `clock run` to the same instant fires nothing and writes nothing, the Judge stays blind, and no case skipped an entry.
// The scripted analyst is test-only, written inside the temporary setup: it states no number and no item. Every folder is temporary and removed by its exact path; every case is synthetic.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { scorePart } from "../../src/core/parts";
import type { AnswerPart } from "../../src/core/parts";
import { baseOf, keyOf } from "../../src/core/register";
import { fold } from "../../src/core/state";
import { linksOf } from "../../src/core/state";
import type { Actor } from "../../src/core/types";
import { handoffLines, verifyCase, verifyClock, verifyCriterion, verifyHandoffs, verifyTriggers } from "../../src/core/verify";
import { registerLines, verifyRegisterRequests, verifyRegisters } from "../../src/core/verify-register";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { synthAnswer } from "../../src/synth/answer";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { synthClaims } from "../../src/synth/claims";
import { readClock, synthClock } from "../../src/synth/clock";
import { synthClockFire, synthClockRun } from "../../src/synth/clock-run";
import { synthSign } from "../../src/synth/reviews";
import { setupOf } from "../../src/synth/setup";
import type { SynthContext } from "../../src/synth/setup";
import { addStatement, statementTitle } from "../../src/pipeline/person";
import { setupCheckOf } from "../../src/modules/org";
import { withWorkbench } from "../../src/synth/workbench";

const STACK = { ...TINY_PARAMS, days: 21, layout: "stack" as const };
const START = "2026-10-01T00:00:00.000Z";
const END = "2026-10-22T00:00:00.000Z";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The old stack loops are left out of this month's root: it is about the control loops, and their cases would only wait at a plan gate here. */
const OTHER_LOOPS = ["intake-triage", "incident-response", "after-action", "action-request", "posture-report", "vm-weekly", "warning-watch"];
const NEEDED = new Set(["ocsf_network_sensor_daily", "wazuh_agents_sites", "vm_critical_hosts"]);
const LAYOUTS = process.env.REGISTERS_TEST_LAYOUTS;

let tmp: string;
let built: Built;
let config: Config;
const errors: string[] = [];
const logs: string[] = [];
const human = (): Actor => ({ kind: "human", id: config.user });
const ctxOf = (): SynthContext => { const { dir, setup } = setupOf(config); return { config, dir, setup, human: human(), io: { log: (l) => logs.push(l), error: (l) => errors.push(l) } }; };
const nowOf = (): string => readClock(built.dir)!.now;

const content = (x: unknown) => ({ content: JSON.stringify(x) });
const call = (tool: string, args: Record<string, unknown>) => ({ tool, args: { why: "Seeded controls month.", ...args } });
const DONE = content({ done: true, change_kind: "first judgment", change_detail: "first", assumptions: ["The accepted lookups ran."], note: "n" });
const CARD = "{{card:Controls tested in code}}";
/** The person's statement a decision record is packaged from: the owner's request, as the person gives it at the plan gate (a decision record names 1 to 32 statement cards). */
const STATEMENT = "The owner asks the security manager to decide this deviation; the owner's own request is on the record.";
const STMT = `{{card:${statementTitle(STATEMENT)}}}`;
const sections = () => ["summary", "gaps_and_limits", "alternatives", "assessment"].map((s) => call("propose_narrative", { section: s, text: `Seeded controls month: the ${s}.`, cites: [CARD] }));
const finding = (cites: string[] = [CARD]) => call("propose_assessment", { claim: "The controls were tested in code over the accepted lookups.", likelihood: "roughly even chance", confidence: "low", confidence_basis: "Seeded controls month.", cites, assumptions: [], reasoning: "Seeded controls month." });
const researchers = (when: string[], n: number) => Array.from({ length: n }, () => [1, 2].map((g) => ({ actor: `researcher-g${g}`, when, reply: content({ outcome: "answered", found: [], note: "The accepted steps ran; their cards hold what each returned." }) }))).flat();
const publisher = (when: string[]) => ({ actor: "publisher", when, reply: content({ title: "[synthetic] controls", note: "Seeded controls month." }) });
const EXCEPTION_OPTIONS = [["accept", "Accept the risk"], ["renew", "Renew the exception"], ["revoke", "Revoke the exception"], ["mitigate", "Mitigate it"], ["transfer", "Transfer it"], ["avoid", "Avoid it"]] as const;
const CLOSURE_OPTIONS = [["accept-verification", "Accept the verification"], ["defer", "Defer"], ["close-by-attestation", "Close by attestation"]] as const;
const options = (list: readonly (readonly [string, string])[], recommendation: string) => call("propose_options", {
  options: list.map(([id, title]) => ({ id, title, analysis: `Seeded controls month: ${id}.`, cites: [CARD, STMT] })), recommendation, cites: [CARD, STMT],
});

/** The test-only script synth-run, written inside the temporary setup only. It reads no truth. */
function monthScript(): string {
  const assessment = (n: number) => [...researchers(["(control assessment)"], n),
    ...Array.from({ length: n }, () => [
      { actor: "analyst", when: ["(control assessment)"], reply: { tool_calls: [call("list_cards", {})] } },
      { actor: "analyst", when: ["(control assessment)"], reply: { tool_calls: [finding(), ...sections()] } },
      { actor: "analyst", when: ["(control assessment)"], reply: DONE }, publisher(["(control assessment)"]),
    ]).flat()];
  const decision = (when: string[], n: number, list: readonly (readonly [string, string])[], pick: string) => [...researchers(when, n),
    ...Array.from({ length: n }, () => [
      { actor: "analyst", when, reply: { tool_calls: [call("list_cards", {})] } },
      { actor: "analyst", when, reply: { tool_calls: [finding([CARD, STMT]), ...sections(), options(list, pick)] } },
      { actor: "analyst", when, reply: DONE }, publisher(when),
    ]).flat()];
  const turns = [...assessment(2), ...decision(["Should the deviation of control"], 2, EXCEPTION_OPTIONS, "accept"), ...decision(["is claimed fixed"], 2, CLOSURE_OPTIONS, "accept-verification")];
  return JSON.stringify({ kind: "script", id: "synth-run", title: "The controls month's scripted runs", turns });
}

interface Look { id: string; loop: string; status: string; waiting: string | null; fired: { reason: string | null; occurrence: string } | null; request: "requested" | null; sender: string | null; senderOccurrence: string | null; subject: { control: string; entities: string[] } | null; key: string | null; n: number }
async function look(): Promise<Look[]> {
  const out: Look[] = [];
  await withWorkbench(ctxOf(), "look", async (wb) => {
    for (const c of wb.listCases()) {
      const s = wb.session(c.id).state;
      const rec = s.handoffs?.received ?? null;
      const f = s.trigger?.fired ?? null;
      const sender = rec?.sender.case ?? null;
      out.push({
        id: c.id, loop: s.loop.id ?? "", status: s.run.status, waiting: s.run.waiting, fired: f === null ? null : { reason: f.register?.reason ?? null, occurrence: f.occurrence },
        request: rec !== null && rec.requested && rec.status === "requested" ? "requested" : null, sender, senderOccurrence: sender === null ? null : wb.session(sender).state.trigger?.fired?.occurrence ?? null,
        subject: rec?.item ?? s.trigger?.fired?.register?.subject ?? null, key: f?.register?.key ?? null, n: f?.register?.n ?? 0,
      });
    }
    return 0;
  });
  return out;
}
const WEEK = (occ: string | null): number => (occ === null ? 0 : occ < "2026-10-08" ? 1 : occ < "2026-10-15" ? 2 : 3);

async function sign(l: Look, persona: string, o: { option?: string; conditions?: string[]; expiry?: string | null; note: string }): Promise<void> {
  expect(await synthSign(ctxOf(), { case: l.id, persona, conditions: o.conditions ?? [], expiry: o.expiry ?? null, note: o.note, ...(o.option === undefined ? {} : { option: o.option }) })).toBe(0);
}
/** One thing a waiting case needs that the matching person or persona does; false when nothing is left to do. */
async function actOnce(): Promise<boolean> {
  for (const l of await look()) {
    const week = WEEK(l.senderOccurrence);
    if (l.request === "requested" && week >= 1 && week <= 2) { await sign(l, "persona-secmgr", { note: "ours" }); return true; }
    if (l.loop === "exception-review" && l.fired?.reason === "expiry") continue;
    if (!["control-assessment", "exception-review", "remediation-verify"].includes(l.loop)) continue;
    if (l.status !== "waiting") continue;
    if (l.waiting === "plan") {
      await withWorkbench(ctxOf(), "accept", async (wb, host, deps) => {
        if (l.loop !== "control-assessment") addStatement(wb.session(l.id), deps.runner, { actor: human(), statement: STATEMENT, basis: "told", detail: "the owner's request", about: [], marking: null });
        const steps = wb.session(l.id).state.plan.current!.steps.filter((x) => NEEDED.has(x.pivot));
        const e = host.engine(l.id);
        e.acceptPlan({ actor: human(), steps: steps.map((x) => x.id), budgets: Object.fromEntries(steps.filter((x) => !x.free).map((x) => [x.id, 5])) });
        await e.advance();
        return 0;
      });
      return true;
    }
    if (l.waiting !== "publish") continue;
    if (l.loop === "control-assessment") await sign(l, "persona-assessor", { note: "The report is the code's." });
    else if (l.loop === "exception-review") {
      const sensor = l.subject!.control === "sensor-coverage";
      await sign(l, "persona-secmgr", sensor
        ? { option: "accept", expiry: new Date(Date.parse(nowOf()) + 13 * DAY).toISOString(), note: "The site-b sensor is rebuilt within two weeks." }
        : { option: "mitigate", conditions: ["Patch the host and rescan it."], expiry: new Date(Date.parse(nowOf()) + 30 * DAY).toISOString(), note: "The host is patched in the next change window." });
    } else if (l.n >= 2) await sign(l, "persona-assessor", { option: "close-by-attestation", conditions: [`close:${l.key}`], note: "The owner showed the host was rebuilt." });
    else await sign(l, "persona-assessor", { option: "accept-verification", note: "The criterion's verdict stands." });
    return true;
  }
  return false;
}
async function passGates(): Promise<void> {
  for (let i = 0; i < 60 && (await actOnce()); i++);
}

let plantedFirst = false, plantedSecond = false;
async function plantClaims(): Promise<void> {
  const open: { key: string; ops: string[] }[] = [];
  await withWorkbench(ctxOf(), "claims", async (wb) => {
    wb.reconcileRegisters();
    for (const [k, v] of Object.entries(wb.registerState()?.byKey ?? {})) if (k.startsWith("poam/")) open.push({ key: k, ops: v.map((e) => e.op) });
    return 0;
  });
  if (!plantedFirst && open.length >= 2) { expect(await synthClaims(ctxOf(), { plant: 2 })).toBe(0); plantedFirst = true; }
  else if (plantedFirst && !plantedSecond && open.some((o) => o.ops.includes("reject"))) { expect(await synthClaims(ctxOf(), { plant: 1 })).toBe(0); plantedSecond = true; }
}

let controlTest = "";
beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "synth-registers-"));
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: STACK, model: "scripted", ...(LAYOUTS === undefined ? {} : { layouts: LAYOUTS }) }, null);
  config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
  for (const f of OTHER_LOOPS) rmSync(join(built.dir, "root", "loops", `${f}.yaml`), { force: true });
  writeFileSync(join(built.dir, "root", "scripts", "synth-run.yaml"), monthScript());
  synthClock(ctxOf(), { sub: "start", at: "2026-10-01" });
  for (let t = Date.parse(START) + 6 * HOUR; t <= Date.parse(END); t += 6 * HOUR) {
    await synthClockRun(ctxOf(), { until: new Date(t).toISOString().replace(".000Z", "Z") });
    await passGates();
    await plantClaims();
    await passGates();
    // the person asks for one control test, once, by name: it makes a case that waits at its plan gate
    if (controlTest === "" && t === Date.parse("2026-10-16T00:00:00.000Z")) {
      expect(await synthClockFire(ctxOf(), { loop: "control-test", trigger: "asked" })).toBe(0);
      controlTest = (await look()).find((l) => l.loop === "control-test")!.id;
    }
  }
}, 1_500_000);
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

function cases() {
  const wb = Workbench.open(config.data_dir, { synthetic: true, store: config.cases.store, memory: config.memory.store, onError: () => {} });
  try { return wb.listCases().map((c) => ({ id: c.id, state: wb.session(c.id).state, entries: wb.session(c.id).entries(), dir: join(config.data_dir, "cases", c.id) })); } finally { wb.close(); }
}
type CaseRow = ReturnType<typeof cases>[number];
const byLoop = (loop: string): CaseRow[] => cases().filter((c) => c.state.loop.id === loop).sort((a, b) => ((a.state.trigger?.fired?.occurrence ?? a.id) < (b.state.trigger?.fired?.occurrence ?? b.id) ? -1 : 1));
const lastProduct = (c: CaseRow) => c.state.drafts.findLast((d) => d.hash === c.state.published.at(-1)!.draft_hash)!.product;
const storeDir = (): string => config.registers.store;
const registerEntries = () => { const wb = Workbench.open(config.data_dir, { synthetic: true, store: config.cases.store, memory: config.memory.store, onError: () => {} }); try { return [...(wb.registerState()?.entries ?? [])]; } finally { wb.close(); } };

test("the month ran clean: no error was said, no entry was skipped, and the lines of every case verify", () => {
  expect(errors.filter((e) => !e.includes("persona"))).toEqual([]);
  const sim = { synthetic: true, orgHashes: new Set<string>() };
  for (const c of cases()) {
    expect({ id: c.id, skipped: c.state.skipped }).toEqual({ id: c.id, skipped: [] });
    expect(verifyCase(c.dir).ok).toBe(true);
    for (const [name, r] of [["clock", verifyClock(c.dir, sim)], ["criterion", verifyCriterion(c.dir)], ["trigger", verifyTriggers(c.dir, join(config.data_dir, "cases"), sim, { store: storeDir() })], ["handoffs", verifyHandoffs(c.dir, join(config.data_dir, "cases"), setupCheckOf(built.config))]] as const) {
      expect({ id: c.id, name, ok: r.ok, r: r.ok ? null : r }).toEqual({ id: c.id, name, ok: true, r: null });
    }
  }
});

test("week 1 finds the planted deviations and asks the security manager for an exception review of each control; week 2 shows the sensor-coverage item waived and still a deviation", () => {
  const [w1, w2, w3] = byLoop("control-assessment");
  expect(byLoop("control-assessment")).toHaveLength(3);
  for (const c of [w1!, w2!, w3!]) expect(c.state.published).toHaveLength(1);
  const items = (c: CaseRow) => lastProduct(c).items!.map((i) => [i.control, i.entity, i.verdict, i.basis, i.waived?.entry ?? null] as const);
  const sensorKey = keyOf({ control: "sensor-coverage", entities: ["ocsf"] });
  expect(lastProduct(w1!)).toMatchObject({ kind: "conformance-report", variant: "controls" });
  expect(items(w1!)).toContainEqual(["sensor-coverage", "ocsf", "deviate", "measured", null]);
  expect(items(w1!)).toContainEqual(["critical-findings", "srv-app01", "deviate", "measured", null]);
  expect(items(w2!)).toContainEqual(["sensor-coverage", "ocsf", "deviate", "measured", `exceptions/${sensorKey}/1`]);
  expect(items(w3!)).toContainEqual(["sensor-coverage", "ocsf", "deviate", "measured", null]);
  // every item is code's: measured, with its control
  for (const c of [w1!, w2!, w3!]) expect(lastProduct(c).items!.every((i) => i.basis === "measured" && i.control !== undefined)).toBe(true);
  // the requests: one for each deviating control no exception covers, cap 6 not reached
  const made = (c: CaseRow) => Object.values(c.state.handoffs!.made).sort((a, b) => a.slot - b.slot);
  expect(made(w1!).map((m) => [m.edge, m.loop, m.slot, m.rule!.seats[0]])).toEqual([["request", "exception-review", 0, "security-manager"], ["request", "exception-review", 1, "security-manager"]]);
  expect(made(w2!)).toHaveLength(1);
  expect(made(w3!)).toHaveLength(2);
  // the request is the publisher's persona's: another signs
  const kid = cases().find((c) => c.id === made(w1!)[0]!.receiver!.case)!;
  expect(kid.state.handoffs!.received!.requested_by).toEqual({ persona: "persona-assessor" });
});

test("the exception was granted at a gate a persona passed: owner, reason, expiry and conditions are the signed decision's, simulated, and the subject is the item the child was handed", () => {
  const sensorKey = keyOf({ control: "sensor-coverage", entities: ["ocsf"] });
  const grant = registerEntries().find((e) => e.register === "exceptions")!;
  expect(grant).toMatchObject({ id: `exceptions/${sensorKey}/1`, op: "grant", simulated: true, body: { subject: { control: "sensor-coverage", entities: ["ocsf"] }, owner: ["security-manager"], reason: "The site-b sensor is rebuilt within two weeks.", conditions: [] } });
  expect(Date.parse(grant.body.expiry!) - Date.parse(grant.body.at)).toBe(13 * DAY);
  const source = cases().find((c) => c.id === grant.source.case)!;
  expect(source.state.loop.id).toBe("exception-review");
  expect(source.state.handoffs!.received!.item).toEqual({ control: "sensor-coverage", entities: ["ocsf"] });
  // the entry was requested in the publish commit that holds the person's gate.signed, and nothing a model said is in it
  const requested = source.entries.find((e) => e.type === "register.requested")!;
  const signed = source.entries.find((e) => e.type === "gate.signed")!;
  expect(requested.cause).toBe(signed.seq);
  expect(requested.ts).toBe(signed.ts);
  expect(signed.actor).toMatchObject({ kind: "persona", id: "persona-secmgr" });
});

test("two plan-of-action items were opened by mitigate, a claim of each was planted (one true, one false, the truth apart), the true one is closed, the false closure is refused on the record, and a refused one closed by attestation is OVERRULED", () => {
  const poam = registerEntries().filter((e) => e.register === "poam");
  const keyA = keyOf({ control: "critical-findings", entities: ["srv-app01"] });
  expect(poam.map((e) => `${e.op}:${e.simulated}`).sort()).toEqual(["close:true", "close:true", "open:true", "open:true", "reject:true"]);
  const truth = JSON.parse(readFileSync(join(config.data_dir, "synth-truth", "claims.json"), "utf8")) as { claims: { key: string; at: string; truth: boolean }[] };
  const claims = JSON.parse(readFileSync(join(built.dir, "claims.json"), "utf8")) as { claims: { key: string; at: string }[] };
  expect(claims.claims).toHaveLength(3);
  expect(truth.claims.map((c) => c.truth).sort()).toEqual([false, false, true]);
  const trueKey = truth.claims.find((c) => c.truth)!.key;
  // the false claim's item was refused (reject, with the deviation's cites), and the true one closed by the measured closure
  const falseKey = truth.claims.find((c) => !c.truth)!.key;
  expect(falseKey).toBe(keyA);
  const byKey = (k: string) => poam.filter((e) => e.key === k).map((e) => `${e.op}${e.body.basis === undefined ? "" : `/${e.body.basis}`}`);
  expect(byKey(trueKey)).toEqual(["open", "close/measured"]);
  expect(byKey(falseKey)).toEqual(["open", "reject/measured", "close/attested"]);
  expect(poam.find((e) => e.op === "reject")!.body.cites!.length).toBeGreaterThan(0);
  // the closure cases: one claim each, fired by the claim, the claimant the requester, the assessor's persona another
  const closures = byLoop("remediation-verify");
  expect(closures).toHaveLength(3);
  for (const c of closures) {
    expect(c.state.trigger!.fired!.register).toMatchObject({ register: "poam", reason: "claim", claimed_by: { persona: "persona-sysowner" } });
    expect(c.state.trigger!.fired!.register!.claimed_by).toEqual({ persona: "persona-sysowner" });
  }
  // verify prints the overruled closure, flagged and not a failure
  const lines: string[] = [];
  for (const c of closures) { const r = verifyRegisterRequests(c.dir, storeDir(), { strict: true }); expect(r.problems).toEqual([]); lines.push(...registerLines(r)); }
  expect(lines.filter((l) => /OVERRULED closure/.test(l))).toHaveLength(1);
  expect(lines.filter((l) => /OVERRULED closure/.test(l))[0]).toContain(`OVERRULED closure ${falseKey}: attested by persona-assessor, evidence deviate`);
});

test("the exception expired once: exactly one exception-review case was opened for the expiry, with a reopens link to the case that wrote it, and nothing was signed or written for it", () => {
  const sensorKey = keyOf({ control: "sensor-coverage", entities: ["ocsf"] });
  const expired = byLoop("exception-review").filter((c) => c.state.trigger?.fired?.register?.reason === "expiry");
  expect(expired).toHaveLength(1);
  const c = expired[0]!;
  const grant = registerEntries().find((e) => e.id === `exceptions/${sensorKey}/1`)!;
  expect(c.state.trigger!.fired).toMatchObject({ kind: "event", at: grant.body.expiry, register: { register: "exceptions", key: sensorKey, n: 1, reason: "expiry", source_case: grant.source.case } });
  expect(linksOf(c.state).filter((l) => l.edge === "reopens").map((l) => [l.direction, l.case])).toEqual([["out", grant.source.case]]);
  expect(c.entries.some((e) => e.type === "gate.signed" || e.type === "register.requested" || e.type === "product.published")).toBe(false);
  expect(registerEntries().filter((e) => e.register === "exceptions")).toHaveLength(1);
  const src = cases().find((x) => x.id === grant.source.case)!;
  expect(linksOf(src.state).filter((l) => l.edge === "reopens").map((l) => [l.direction, l.case])).toEqual([["in", c.id]]);
});

test("verify over every case and the register store, strict, is clean: every line matches", () => {
  const out = verifyRegisters(storeDir(), join(config.data_dir, "cases"), { strict: true });
  expect(out.problems).toEqual([]);
  expect(out.ok).toBe(true);
  expect(out.chain.ok).toBe(true);
  expect(out.not_checked).toEqual([]);
  expect(out.pending).toEqual([]);
  for (const l of registerLines(out)) expect({ l, ok: /matches/.test(l) }).toEqual({ l, ok: true });
  expect(registerLines(out)).toHaveLength(registerEntries().length);
  for (const c of cases()) {
    const r = verifyRegisterRequests(c.dir, storeDir(), { strict: true });
    expect({ id: c.id, problems: r.problems, not_checked: r.not_checked }).toEqual({ id: c.id, problems: [], not_checked: [] });
    for (const l of handoffLines(verifyHandoffs(c.dir, join(config.data_dir, "cases"), setupCheckOf(built.config)))) expect({ id: c.id, l, bad: /BROKEN|differs|forged/.test(l) }).toEqual({ id: c.id, l, bad: false });
    expect(fold(c.entries)).toEqual(c.state);
  }
});

test("a second clock run to the same instant fires nothing and writes nothing: replay is live", async () => {
  const before = { head: registerEntries().length, cases: cases().map((c) => [c.id, c.entries.length]) };
  const again = { ...ctxOf(), io: { log: (l: string) => logs.push(`again: ${l}`), error: (l: string) => errors.push(l) } };
  await synthClockRun(again, { until: "2026-10-22" });
  expect(logs.filter((l) => l.startsWith("again: fired "))).toEqual([]);
  expect({ head: registerEntries().length, cases: cases().map((c) => [c.id, c.entries.length]) }).toEqual(before);
});

test("the control test asked by name made one case that waits at its plan gate over the last week, and passed no gate", () => {
  const c = cases().find((x) => x.id === controlTest)!;
  expect(c.state.trigger!.fired).toMatchObject({ kind: "manual", loop: "control-test", trigger: "asked" });
  expect(c.state.run).toMatchObject({ status: "waiting", waiting: "plan" });
  expect(Date.parse(c.state.meta!.window.to!) - Date.parse(c.state.meta!.window.from!)).toBe(7 * DAY);
});

test("the Judge stays blind: no case recorded the truth folder or a claim's truth, and the public claims file holds none", () => {
  const truth = JSON.parse(readFileSync(join(config.data_dir, "synth-truth", "claims.json"), "utf8")) as { claims: { key: string }[] };
  expect(truth.claims.length).toBeGreaterThan(0);
  const ids = JSON.parse(readFileSync(join(built.dir, "synth.json"), "utf8")).storylines.map((s: { id: string }) => s.id) as string[];
  for (const c of cases()) {
    const text = JSON.stringify(c.entries.map((e) => e.payload));
    expect({ id: c.id, path: text.includes("/truth/") || text.includes("synth-truth") }).toEqual({ id: c.id, path: false });
    for (const id of ids) expect({ id: c.id, storyline: id, held: text.includes(id) }).toEqual({ id: c.id, storyline: id, held: false });
  }
  expect(existsSync(join(built.dir, "claims.json"))).toBe(true);
  expect(readFileSync(join(built.dir, "claims.json"), "utf8")).not.toMatch(/truth|true|false/);
});

test("the person's known answer for a control assessment scores 1000 on the planted deviations, and a report that misses one scores below it and one that names a host with no critical finding scores 0 on the forbid part", async () => {
  const [w1] = byLoop("control-assessment");
  expect(await synthAnswer(ctxOf(), { case: w1!.id, product: null })).toBe(0);
  const after = cases().find((c) => c.id === w1!.id)!;
  const answer = after.state.answers[1]!;
  expect(answer.claims_weight).toBe(0);
  const product = lastProduct(after);
  expect(answer.parts!.map((p) => p.id)).toEqual(["deviations", "no-false-deviation"]);
  for (const part of answer.parts!) expect({ id: part.id, score: scorePart(part, product).score }).toEqual({ id: part.id, score: 1000 });
  const set = answer.parts![0] as Extract<AnswerPart, { scorer: "set" }>;
  expect(set.truth.map((t) => t.key).sort()).toEqual(["ocsf|coverage", "srv-app01|other"]);
  const missing = { ...product, items: product.items!.filter((i) => i.entity !== "ocsf") };
  expect(scorePart(set, missing).score).toBeLessThan(1000);
  const wrong = { ...product, items: [...product.items!, { ...product.items![0]!, entity: "srv-db01", cause: "other" as const, verdict: "deviate" as const }] };
  expect(scorePart(answer.parts![1]!, wrong).score).toBe(0);
  expect(JSON.stringify(answer)).not.toMatch(/phish|insider|malicious|benign/);
  // a closure case and an exception review are decisions: no known answer is made for them
  const closure = byLoop("remediation-verify")[0]!;
  const refused: string[] = [];
  expect(await synthAnswer({ ...ctxOf(), io: { log: () => {}, error: (l) => refused.push(l) } }, { case: closure.id, product: null })).toBe(1);
  expect(refused.join("\n")).toMatch(/no known answer/);
});

test("the month made 13 cases: three assessments, five exception reviews (two accepted in week 1, one in week 2, two requested in week 3 and not accepted... and one for the expiry), three closures and one control test; and six register entries", () => {
  const by: Record<string, number> = {};
  for (const c of cases()) by[c.state.loop.id ?? "none"] = (by[c.state.loop.id ?? "none"] ?? 0) + 1;
  expect(by).toEqual({ "control-assessment": 3, "exception-review": 6, "remediation-verify": 3, "control-test": 1 });
  expect(cases()).toHaveLength(13);
  expect(registerEntries()).toHaveLength(6);
  void baseOf;
});
