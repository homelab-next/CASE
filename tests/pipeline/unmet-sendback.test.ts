// CTI flow, task 2: a sub-goal that ends blocked can send the run back to Plan (a re-plan, signed at the plan gate as any is) within `flow.caps.replans`. Glean send-backs count against the
// same cap (one edge, research>plan, one counter folded from the ledger). A loop with replans 0, or none, or no flow, behaves as it did. The planner's pack lists what was not met.
import { afterEach, expect, test } from "bun:test";
import type { StageEnd, StageRunner } from "../../src/pipeline/engine";
import { GLEAN_PREFIX } from "../../src/pipeline/glean";
import { researchRunner } from "../../src/pipeline/stages/research";
import { UNMET_PREFIX } from "../../src/pipeline/unmet";
import { answered, flowRig, FRAME, G1, G2, human, planOut, say } from "../helpers/flow-rig";
import type { FlowRig } from "../helpers/flow-rig";

let rig: FlowRig | null = null;
afterEach(() => { rig?.close(); rig = null; });

const G2_ISSUE = (n: string) => [G2[0]!, answered("verdict asked for", { issues: [{ kind: "blocked", text: `needs a budget ${n}`, step: "s3" }] })];
/** Three plans (each from another address, so each pass finds something new), a researcher script for each. */
const replies = () => ({
  orchestrator: [say(FRAME)], planner: [say(planOut("192.0.2.17")), say(planOut("192.0.2.18")), say(planOut("192.0.2.19")), say(planOut("192.0.2.20"))],
  "researcher-g1": [...G1, ...G1, ...G1, ...G1], "researcher-g2": [...G2_ISSUE("a"), ...G2_ISSUE("b"), ...G2_ISSUE("c"), ...G2_ISSUE("d")],
});
const start = (flow: Record<string, unknown> | null, runners?: Parameters<typeof flowRig>[2]) => {
  rig = flowRig(replies(), flow, runners);
  rig.engine.start(human);
  return rig;
};
/** Advance; at the plan gate a person signs; until the run pauses or passes the gate `n` times. */
async function drive(r: FlowRig, signs: number) {
  let sum = await r.engine.advance();
  for (let i = 0; i < signs && sum.status === "waiting" && sum.waiting === "plan"; i++) {
    r.engine.acceptPlan({ actor: human });
    sum = await r.engine.advance();
  }
  return sum;
}
const research = (r: FlowRig) => r.ofType("stage.finished").filter((e) => e.payload.stage === "research").map((e) => [e.payload.outcome, e.payload.reason ?? ""] as const);
const edges = (r: FlowRig) => r.ofType("stage.sent_back").map((e) => `${e.payload.from}>${e.payload.to}`);

test("replans 2: a blocked sub-goal sends research to plan twice (reason UNMET_PREFIX), and the third time the run pauses with the send_back hold", async () => {
  const r = start({ caps: { replans: 2, token_budget: 600000 } });
  const sum = await drive(r, 3);
  expect(edges(r)).toEqual(["research>plan", "research>plan"]);
  const done = research(r);
  expect(done).toHaveLength(3);
  for (const [outcome, reason] of done) { expect(outcome).toBe("fail"); expect(reason.startsWith(UNMET_PREFIX)).toBe(true); }
  expect(done[0]![1]).toBe(`${UNMET_PREFIX}: g2 "Reputation". Re-plan a route for it, or leave it.`);
  expect(sum.status).toBe("paused");
  expect(sum.pause_reason).toStartWith("Research has sent work back to Plan: the cap on replans is 2 and 2 are used. Last reason: ");
  expect(r.s.state.run.hold).toEqual({ kind: "send_back", edge: "research>plan" });
  // each re-plan is a new proposal at the plan gate, which a person signs again
  expect(r.ofType("plan.proposed")).toHaveLength(3);
  expect(r.ofType("plan.accepted")).toHaveLength(3);
});

test("glean send-backs count against the same cap: one glean and one unmet use both replans, and the next pauses", async () => {
  let first = true;
  const stub: StageRunner = async (env): Promise<StageEnd> => {
    if (first) { first = false; return { kind: "finished", outcome: "fail", draft_hash: null, output: null, reason: `${GLEAN_PREFIX}: a value opens a route` }; }
    return researchRunner(env);
  };
  const r = start({ caps: { replans: 2, token_budget: 600000 } }, { runners: { research: stub } });
  const sum = await drive(r, 3);
  expect(edges(r)).toEqual(["research>plan", "research>plan"]);
  expect(research(r).map(([, reason]) => reason.split(":")[0])).toEqual([GLEAN_PREFIX, UNMET_PREFIX, UNMET_PREFIX]);
  expect(sum.pause_reason).toContain("the cap on replans is 2 and 2 are used");
});

test("replans 0, no replans cap, and a loop with no flow: research passes as it did, with the blocked sub-goal in its output", async () => {
  for (const flow of [{ caps: { replans: 0, token_budget: 600000 } }, { caps: { token_budget: 600000 } }, null]) {
    rig = flowRig({ orchestrator: [say(FRAME)], planner: [say(planOut())], "researcher-g1": G1, "researcher-g2": G2 }, flow);
    const r = rig;
    r.engine.start(human);
    const sum = await drive(r, 1);
    expect(research(r)).toEqual([["pass", ""]]);
    expect(edges(r)).toEqual([]);
    expect(sum.pause_reason ?? "").not.toContain("replans");
    r.close();
    rig = null;
  }
});

test("a sub-goal that is answered by its steps does not send the work back; every sub-goal answered passes", async () => {
  rig = flowRig({ orchestrator: [say(FRAME)], planner: [say(planOut())], "researcher-g1": G1, "researcher-g2": G2 }, { caps: { replans: 2, token_budget: 600000 } });
  rig.engine.start(human);
  await rig.engine.advance();
  // a budget for the costly step: both sub-goals are answered
  rig.engine.acceptPlan({ actor: human, budgets: { s3: 1 } });
  await rig.engine.advance();
  expect(research(rig)).toEqual([["pass", ""]]);
});

test("the planner's pack lists the blocked sub-goals and their issues, after an unmet send-back", async () => {
  const r = start({ caps: { replans: 2, token_budget: 600000 } });
  await drive(r, 1);
  const planner = r.ofType("model.request").filter((e) => e.actor.id === "planner");
  expect(planner).toHaveLength(2);
  expect(planner[0]!.payload.pack.map((i) => i.id)).not.toContain("unmet-goals");
  expect(planner[1]!.payload.pack.map((i) => i.id)).toContain("unmet-goals");
  const text = (JSON.parse(r.s.blobs.text(planner[1]!.payload.messages.blob)) as { messages: { content: string }[] }).messages.map((m) => m.content).join("\n");
  expect(text).toContain("## What was not met");
  expect(text).toContain('g2 "Reputation": blocked');
  expect(text).toContain("blocked: needs a budget a (step s3)");
  // the answered sub-goal is not listed
  expect(text).not.toContain('g1 "Who uses it": blocked');
});
