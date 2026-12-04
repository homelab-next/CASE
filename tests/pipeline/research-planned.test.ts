// Planned research: in a loop with `flow.research: planned` the research stage runs the accepted plan's lookups by code, and the researcher only reads. Synthetic sample only.
import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { plannedLines, verifyCase, verifyPlanned } from "../../src/core/verify";
import { answered, human, planOut, say } from "../helpers/flow-rig";
import type { FlowRig } from "../helpers/flow-rig";
import { fanPlan, planCaps, PLANNED_FLOW, runPlanned } from "../helpers/planned-rig";

let rig: FlowRig | null = null;
afterEach(() => { rig?.close(); rig = null; });

type Lookup = { value: string; query: string | null; outcome: string; reused: boolean };
type Record_ = { plan: string; from: { step: string; columns: string[]; cards: string[] } | null; lookups: Lookup[]; skipped: number; left: number; unrun: string | null };
const finished = (step: string) => rig!.ofType("step.finished").filter((e) => e.payload.step === step).at(-1)!;
const record = (step: string) => (finished(step).payload as unknown as { planned?: Record_ }).planned!;
const queries = () => rig!.ofType("query.issued").map((e) => e.payload as typeof e.payload & { planned?: { plan: string } });
const researchOut = (): { subgoals: { id: string; outcome: string; issues?: { kind: string; text: string; step?: string }[] }[] } =>
  JSON.parse(rig!.s.blobs.text(rig!.ofType("stage.finished").filter((e) => e.payload.stage === "research").at(-1)!.payload.output!.blob));
const caseDir = (): string => join(rig!.s.dir);
const requests = () => rig!.ofType("model.request").filter((e) => e.actor.id.startsWith("researcher"));

test("every hop of every accepted step runs by code, a later hop on the value the earlier one found, and the researcher reads only", async () => {
  rig = await runPlanned();
  expect(queries().filter((q) => q.step === "s1" || q.step === "s2").map((q) => [q.step, q.pivot, q.bound.value, q.planned])).toEqual([
    ["s1", "address_to_asset", "192.0.2.17", { plan: "plan-1" }],
    ["s2", "asset_to_accounts", "ws-17.example.net", { plan: "plan-1" }],
  ]);
  expect(rig.ofType("step.started").map((e) => e.payload.by)).toEqual(["workbench", "workbench", "workbench"]);
  expect(record("s2")).toMatchObject({ plan: "plan-1", from: { step: "s1", columns: ["asset"] }, lookups: [{ value: "ws-17.example.net", outcome: "answered", reused: false }], skipped: 0, left: 0, unrun: null });
  expect(rig.ofType("query.issued")[0]!.payload.why).toBe("plan plan-1 step s1: run by code under the signed plan");
  // one interpret turn a sub-goal, with no run_step to call and the other tools as the stage lists them
  expect(requests().map((e) => e.actor.id).sort()).toEqual(["researcher-g1", "researcher-g2"]);
  for (const r of requests()) {
    expect(r.payload.tools).not.toContain("run_step");
    expect(r.payload.tools).toContain("run_pivot");
  }
  expect(researchOut().subgoals[0]).toMatchObject({ id: "g1", outcome: "answered" });
  expect(verifyPlanned(caseDir())).toEqual({ ok: true, checked: true, problems: [] });
  expect(plannedLines(verifyPlanned(caseDir()))[0]).toStartWith("planned research: ok");
});

test("a costly step with no budget is not run: it is recorded with the reason and becomes an issue", async () => {
  rig = await runPlanned();
  expect(finished("s3").payload).toMatchObject({ outcome: "blocked", cards: [] });
  expect(finished("s3").payload.note).toContain("budget");
  expect(record("s3").lookups).toEqual([{ value: "198.51.100.77", query: null, outcome: "needs_budget", reused: false }]);
  expect(queries().filter((q) => q.step === "s3" && q.purpose === "result")).toEqual([]);
  const g2 = researchOut().subgoals.find((g) => g.id === "g2")!;
  expect(g2.outcome).toBe("blocked");
  expect(g2.issues).toEqual([{ kind: "blocked", text: expect.stringContaining("budget"), step: "s3" }]);
  expect(verifyPlanned(caseDir()).problems).toEqual([]);
});

test("a costly step runs on the budget the person signed, as the person's spend, and still carries the plan's mark", async () => {
  rig = await runPlanned({ budgets: { s3: 1 } });
  const paid = rig.ofType("query.issued").filter((e) => e.payload.step === "s3" && e.payload.purpose === "result");
  expect(paid.map((e) => [e.actor.kind, (e.payload as { planned?: unknown }).planned])).toEqual([["human", { plan: "plan-1" }]]);
  expect(finished("s3").payload.outcome).toBe("answered");
  expect(verifyPlanned(caseDir()).problems).toEqual([]);
});

test("a hop whose earlier hop found nothing is not run, and says why; nothing is invented", async () => {
  rig = await runPlanned({ plan: planOut("192.0.2.200") });
  expect(finished("s1").payload.outcome).toBe("empty");
  expect(queries().filter((q) => q.step === "s2")).toEqual([]);
  expect(finished("s2").payload).toMatchObject({ outcome: "blocked", note: "not run: step s1 before it returned no asset to look up" });
  expect(record("s2")).toMatchObject({ lookups: [], unrun: "no-values", from: { step: "s1" } });
  expect(researchOut().subgoals[0]!.issues).toEqual([{ kind: "blocked", text: "s2: not run: step s1 before it returned no asset to look up", step: "s2" }]);
  expect(verifyPlanned(caseDir()).problems).toEqual([]);
});

test("a hop follows at most 5 values, in the order the earlier hop returned them, and records what it left", async () => {
  rig = await runPlanned({ plan: fanPlan("www.example.com") });
  const first = rig.s.state.queries[queries().find((q) => q.step === "s1")!.query]!;
  const back = JSON.parse(rig.s.blobs.text(first.result!.blob)) as { columns: string[]; rows: string[][] };
  const clients = [...new Set(back.rows.map((r) => r[0]!))];
  expect(clients.length).toBeGreaterThan(5);
  expect(queries().filter((q) => q.step === "s2").map((q) => q.bound.value)).toEqual(clients.slice(0, 5));
  expect(record("s2")).toMatchObject({ left: clients.length - 5, skipped: 0 });
  expect(finished("s2").payload.cards).toHaveLength(5);
  expect(finished("s2").payload.outcome).toBe("partial");
  expect(finished("s2").payload.note).toContain(`${clients.length - 5} more`);
  expect(researchOut().subgoals[0]!.issues).toEqual([{ kind: "gap", text: expect.stringContaining(`${clients.length - 5} more`), step: "s2" }]);
  expect(verifyPlanned(caseDir()).problems).toEqual([]);
});

test("a costly later hop follows one value only: the plan's budget pays once", async () => {
  rig = await runPlanned({ plan: fanPlan("www.example.com", "address_to_verdict"), budgets: { s2: 1 } });
  expect(queries().filter((q) => q.step === "s2" && q.purpose === "result")).toHaveLength(1);
  expect(record("s2").lookups).toHaveLength(1);
  expect(record("s2").left).toBeGreaterThan(0);
  expect(rig.ofType("proposal.created")).toHaveLength(1);
  expect(verifyPlanned(caseDir()).problems).toEqual([]);
});

test("run again after its researcher failed, the stage sends no lookup twice", async () => {
  rig = await runPlanned({ replies: { "researcher-g1": [say({ no: 1 }), say({ no: 2 }), answered("read")] } });
  expect(rig.s.state.run.status).toBe("paused");
  const sent = queries().length;
  const done = rig.ofType("step.finished").length;
  rig.engine.resume(human);
  await rig.engine.advance();
  expect(queries()).toHaveLength(sent);
  expect(rig.ofType("step.finished")).toHaveLength(done);
  expect(researchOut().subgoals.map((g) => g.id)).toEqual(["g1", "g2"]);
  expect(researchOut().subgoals[1]!.issues?.[0]?.step).toBe("s3");
  expect(verifyPlanned(caseDir()).problems).toEqual([]);
});

test("a loop that does not opt in is as it was: no mark, no record, run_step offered, later hops left to the researcher", async () => {
  rig = await runPlanned({ flow: { caps: { token_budget: PLANNED_FLOW.caps.token_budget } } });
  expect(queries().some((q) => Object.hasOwn(q, "planned"))).toBe(false);
  expect(rig.ofType("step.finished").some((e) => Object.hasOwn(e.payload, "planned"))).toBe(false);
  expect(queries().filter((q) => q.step === "s2")).toEqual([]);
  expect(requests()[0]!.payload.tools).toContain("run_step");
  expect(verifyPlanned(caseDir())).toEqual({ ok: true, checked: false, problems: [] });
});

/** `n` sub-goals, each the same two hops from one address. */
const many = (n: number) => ({ goal: "g", subgoals: Array.from({ length: n }, (_, i) => ({ title: `Goal ${i + 1}`, question: "Which accounts?", have: [{ type: "address", value: "192.0.2.17" }], want: "account", route: ["address_to_asset", "asset_to_accounts"] })) });
const lookupsRecorded = (): number => rig!.ofType("step.finished").reduce((n, e) => n + (e.payload.planned?.lookups.length ?? 0), 0);

test("a plan of as many sub-goals as the cap is proposed; one over is refused with a sentence the planner is told, and asked again", async () => {
  rig = await runPlanned({ flow: planCaps(40, 2), plan: many(2) });
  expect(rig.ofType("plan.proposed")).toHaveLength(1);
  expect(rig.s.state.plan.current!.subgoals).toHaveLength(2);
  rig.close();
  rig = await runPlanned({ flow: planCaps(40, 2), plan: many(2), replies: { planner: [say(many(3)), say(many(3))] } });
  expect(rig.ofType("plan.proposed")).toHaveLength(0);
  expect(rig.s.state.run.status).toBe("paused");
  expect(rig.ofType("run.paused").at(-1)!.payload.reason).toContain("the plan has 3 sub-goals, and this loop's plan holds at most 2 (flow.caps.plan_subgoals)");
  expect(rig.ofType("model.request").filter((e) => e.actor.id === "planner")).toHaveLength(2);
});

test("code runs as many lookups as the plan-wide cap and no more: what is left is recorded, said as unrun, and verifies", async () => {
  // two sub-goals of two hops each: four lookups
  rig = await runPlanned({ flow: planCaps(4), plan: many(2) });
  expect(lookupsRecorded()).toBe(4);
  expect(rig.ofType("step.finished").some((e) => e.payload.planned!.unrun === "cap")).toBe(false);
  expect(verifyPlanned(caseDir()).problems).toEqual([]);
  rig.close();
  rig = await runPlanned({ flow: planCaps(3), plan: many(2) });
  expect(lookupsRecorded()).toBe(3);
  const cut = rig.ofType("step.finished").filter((e) => e.payload.planned!.unrun === "cap");
  expect(cut).toHaveLength(1);
  expect(cut[0]!.payload.note).toBe("not run: the cap of 3 lookups a plan is used up (1 value left)");
  const issues = researchOut().subgoals.flatMap((g) => g.issues ?? []);
  expect(issues).toEqual([{ kind: "blocked", text: `${cut[0]!.payload.step}: ${cut[0]!.payload.note}`, step: cut[0]!.payload.step }]);
  expect(verifyPlanned(caseDir()).problems).toEqual([]);
});

test("a fan-out is cut at the plan-wide room, and the plan-wide cap holds across sub-goals run side by side", async () => {
  rig = await runPlanned({ flow: planCaps(4), plan: fanPlan("www.example.com") });
  expect(record("s2").lookups).toHaveLength(3);
  expect(record("s2").left).toBeGreaterThan(0);
  expect(finished("s2").payload.note).toContain("4 a plan");
  expect(lookupsRecorded()).toBe(4);
  expect(verifyPlanned(caseDir()).problems).toEqual([]);
  rig.close();
  rig = await runPlanned({ flow: planCaps(5), plan: many(4), parallel: 3 });
  expect(lookupsRecorded()).toBe(5);
  expect(verifyPlanned(caseDir()).problems).toEqual([]);
});

test("a sub-goal whose planned lookups all ran and found nothing is sent back to Plan, unless the loop records it as a gap", async () => {
  const opts = { plan: planOut("192.0.2.200"), budgets: { s3: 1 } };
  const caps = { ...PLANNED_FLOW.caps, replans: 2 };
  const research = () => rig!.ofType("stage.finished").filter((e) => e.payload.stage === "research")[0]!.payload;
  rig = await runPlanned({ ...opts, flow: { research: "planned", caps } });
  expect(research()).toMatchObject({ outcome: "fail", reason: expect.stringContaining("A sub-goal is not met: g1") });
  rig.close();
  rig = await runPlanned({ ...opts, flow: { research: "planned", empty_lookups: "gap", caps } });
  expect(research()).toMatchObject({ outcome: "pass", reason: null });
  expect(rig.ofType("plan.proposed")).toHaveLength(1);
  const g1 = researchOut().subgoals[0]!;
  expect(g1.outcome).toBe("blocked");
  expect(g1.issues).toContainEqual({ kind: "gap", text: "s1: every planned lookup ran and found nothing: a recorded gap, not proof of absence", step: "s1" });
  expect(verifyPlanned(caseDir()).problems).toEqual([]);
  expect(verifyCase(caseDir()).ok).toBe(true);
});

test("a gap is only what ran whole: a sub-goal with a lookup that did not run still goes back", async () => {
  rig = await runPlanned({ plan: planOut("192.0.2.200"), flow: { research: "planned", empty_lookups: "gap", caps: { ...PLANNED_FLOW.caps, replans: 2 } } });
  const reason = rig.ofType("stage.finished").filter((e) => e.payload.stage === "research")[0]!.payload.reason!;
  expect(reason).toContain("g2");
  expect(reason).not.toContain("g1");
});
