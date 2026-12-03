// CTI flow, task 2: an analyst logs `issues` for its sub-goal (blocked, gap, conflict, weak-source; 8 at most, 300 characters each). The schema is the model's validator and
// the same rule (src/pipeline/unmet.ts issuesProblem) holds the stage's recorded output in verify. An issue is text a model wrote: a pack part as strict as the request that wrote it.
// The outcome (answered | blocked) stays code's: what a researcher claims changes nothing. A loop with no flow has the research answer it always had.
import { afterEach, expect, test } from "bun:test";
import type { Json } from "../../src/core/canonical";
import type { StageEnd, StageRunner } from "../../src/pipeline/engine";
import { researchRunner } from "../../src/pipeline/stages/research";
import { answered, calls, call, flowRig, FRAME, G1, G2, human, planOut, say } from "../helpers/flow-rig";
import type { FlowRig } from "../helpers/flow-rig";

let rig: FlowRig | null = null;
afterEach(() => { rig?.close(); rig = null; });

const issue = (n: number, over: Record<string, unknown> = {}) => ({ kind: "gap", text: `gap ${n}`.padEnd(300, "x"), ...over });
const G1_WITH = (issues: unknown[]) => [G1[0]!, answered("accounts found", { issues })];
/** Plan, accept (steps s1..s3; s3 is costly and has no budget), run the research stage once. */
async function researchWith(replies: Parameters<typeof flowRig>[0], flow: Record<string, unknown> | null, runners?: Partial<Record<"research", StageRunner>>) {
  rig = flowRig({ orchestrator: [say(FRAME)], planner: [say(planOut())], ...replies }, flow, runners === undefined ? {} : { runners });
  rig.engine.start(human);
  expect(await rig.engine.advance()).toMatchObject({ status: "waiting", waiting: "plan" });
  rig.engine.acceptPlan({ actor: human });
  return rig.engine.advance();
}
const researchOut = (): { subgoals: { id: string; outcome: string; issues?: unknown[]; note: string }[] } =>
  JSON.parse(rig!.s.blobs.text(rig!.ofType("stage.finished").filter((e) => e.payload.stage === "research")[0]!.payload.output!.blob));

test("issues are accepted per sub-goal: 8 issues of 300 characters (the cap) are kept in the stage's output, each sub-goal its own", async () => {
  const eight = Array.from({ length: 8 }, (_, i) => issue(i));
  const sum = await researchWith({ "researcher-g1": G1_WITH(eight), "researcher-g2": [G2[0]!, answered("verdict asked for", { issues: [{ kind: "blocked", text: "the lookup is costly and no budget was given", step: "s3" }] })] }, { caps: { token_budget: 600000 } });
  expect(sum.pause_reason).not.toContain("schema");
  const out = researchOut();
  expect(out.subgoals.map((g) => [g.id, g.issues])).toEqual([["g1", eight], ["g2", [{ kind: "blocked", text: "the lookup is costly and no budget was given", step: "s3" }]]]);
});

test("a sub-goal with no issues has none in its output: the key is written only when the analyst logged some", async () => {
  await researchWith({ "researcher-g1": G1, "researcher-g2": G2 }, { caps: { token_budget: 600000 } });
  for (const g of researchOut().subgoals) expect(Object.hasOwn(g, "issues")).toBe(false);
});

test("one over the cap is refused by the schema: 9 issues, a 301-character text", async () => {
  const bad = (issues: unknown[]) => [G1[0]!, answered("x", { issues }), answered("x", { issues })];
  const nine = Array.from({ length: 9 }, (_, i) => issue(i));
  const sum = await researchWith({ "researcher-g1": bad(nine), "researcher-g2": G2 }, { caps: { token_budget: 600000 } });
  expect(sum.status).toBe("paused");
  expect(sum.pause_reason).toContain("output failed its schema twice");
  rig!.close();
  const long = await researchWith({ "researcher-g1": bad([issue(1, { text: "y".repeat(301) })]), "researcher-g2": G2 }, { caps: { token_budget: 600000 } });
  expect(long.pause_reason).toContain("output failed its schema twice");
});

test("an unknown kind is refused, spelt exactly: Blocked, weak source, weak_source, an empty text, an extra key, a step of another sub-goal", async () => {
  for (const bad of [issue(1, { kind: "Blocked" }), issue(1, { kind: "weak source" }), issue(1, { kind: "weak_source" }), issue(1, { kind: "other" }), issue(1, { text: "" }), issue(1, { severity: "high" }), issue(1, { step: "s3" }), issue(1, { step: "S1" })]) {
    const replies = [G1[0]!, answered("x", { issues: [bad] }), answered("x", { issues: [bad] })];
    const sum = await researchWith({ "researcher-g1": replies, "researcher-g2": G2 }, { caps: { token_budget: 600000 } });
    expect(sum.pause_reason).toContain("output failed its schema twice");
    rig!.close();
    rig = null;
  }
  // each kind is accepted as spelt, and a step of its own sub-goal
  const kinds = ["blocked", "gap", "conflict", "weak-source"].map((kind, i) => issue(i, { kind, step: "s1" }));
  const ok = await researchWith({ "researcher-g1": G1_WITH(kinds), "researcher-g2": G2 }, { caps: { token_budget: 600000 } });
  expect(ok.pause_reason).not.toContain("schema");
  expect(researchOut().subgoals[0]!.issues).toEqual(kinds);
});

test("the outcome stays code's: a researcher claiming answered for a blocked sub-goal, with an issue saying so, changes nothing", async () => {
  await researchWith({ "researcher-g1": G1, "researcher-g2": [G2[0]!, answered("it is benign", { issues: [{ kind: "conflict", text: "two sources disagree" }] })] }, { caps: { token_budget: 600000 } });
  const g2 = researchOut().subgoals.find((g) => g.id === "g2")!;
  expect(g2).toMatchObject({ outcome: "blocked", note: "it is benign" });
  expect(g2.issues).toEqual([{ kind: "conflict", text: "two sources disagree" }]);
});

test("a loop with no flow has the research answer it always had: issues are refused there", async () => {
  const bad = [G1[0]!, answered("x", { issues: [issue(1)] }), answered("x", { issues: [issue(1)] })];
  const sum = await researchWith({ "researcher-g1": bad, "researcher-g2": G2 }, null);
  expect(sum.pause_reason).toContain("output failed its schema twice");
});

test("an issue is a pack part as strict as the request that wrote it: the planner's part is left out under a pack limit the researcher's request passes", async () => {
  // research is wrapped: before the real runner, a request at TLP:RED is recorded in the stage, as a researcher's would be had it read a card that strict
  const researcher = { kind: "agent", id: "researcher-g2", stage: "research", profile: "investigation", model: "m", effort: null, where: "machine" } as const;
  const wrapped: StageRunner = async (env): Promise<StageEnd> => {
    env.session.commit((st, ids) => [{ type: "model.request", actor: researcher, run: st.run.id, stage: "research", payload: { request: ids.next("request"), provider: "scripted", model: "sample-run", effort: null, where: "machine", marking: "TLP:RED", pack: [], left_out: [], messages: env.session.blobs.put("{}"), tools: [] } }]);
    return researchRunner(env);
  };
  const flow = { caps: { replans: 2, token_budget: 600000 } };
  const replies = { "researcher-g1": G1, "researcher-g2": [G2[0]!, answered("v", { issues: [{ kind: "blocked", text: "the red-only detail", step: "s3" }] })], planner: [say(planOut()), say(planOut("192.0.2.18"))] };
  rig = flowRig({ orchestrator: [say(FRAME)], ...replies }, flow, { runners: { research: wrapped } });
  rig.engine.setPackLimit("plan", "TLP:AMBER", human);
  rig.engine.start(human);
  await rig.engine.advance();
  rig.engine.acceptPlan({ actor: human });
  await rig.engine.advance();
  const planner = rig.ofType("model.request").filter((e) => e.actor.id === "planner");
  expect(planner).toHaveLength(2);
  expect(planner[1]!.payload.left_out.map((i) => i.id)).toContain("unmet-goals");
  const text = (JSON.parse(rig.s.blobs.text(planner[1]!.payload.messages.blob)) as { messages: { content: string }[] }).messages.map((m) => m.content).join("\n");
  expect(text).not.toContain("the red-only detail");
});
