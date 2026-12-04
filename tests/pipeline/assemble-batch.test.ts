// `flow.drafting: batch`: the assemble stage is made to cost few requests: the task asks for every call in one reply, the cards come in full where they fit, and the loop's named sections are set by
// propose_narrative instead of the answer. A loop without the key is as it was. Synthetic sample only.
import { afterEach, expect, test } from "bun:test";
import { latestDraft } from "../../src/core/state";
import { verifyCase, verifySections } from "../../src/core/verify";
import { call, calls, flowRig, FRAME, G1, G2, human, planOut, say } from "../helpers/flow-rig";
import type { FlowRig } from "../helpers/flow-rig";

let rig: FlowRig | null = null;
afterEach(() => { rig?.close(); rig = null; });

const finding = (claim: string, cites: string[]) =>
  call("propose_assessment", { claim, likelihood: "likely", confidence: "high", confidence_basis: "the record", cites, assumptions: [], reasoning: "matches" });
const text = (s: string, t: string, cites: string[] = []) => call("propose_narrative", { section: s, text: t, cites });
const out = (extra: Record<string, unknown> = {}) => say({ done: true, change_kind: "first judgment", change_detail: "first", assumptions: ["the records are current"], note: "n", ...extra });
const REST = [finding("it is internal", ["c1"]), finding("it talks to the proxy", ["c2"]), text("summary", "all clear", ["c1"]), ...["gaps_and_limits", "alternatives", "assessment"].map((x) => text(x, "stated"))];
const NAR = text("narrative", "what happened", ["c3"]);
const SECTIONS = { required: ["narrative", "sources"], optional: ["outlook", "ransomware"] };
const PLAIN = { caps: { token_budget: 600000 }, pack: "digest", sections: SECTIONS };
const BATCH = { ...PLAIN, drafting: "batch" };

async function toAssemble(analyst: unknown[], flow: Record<string, unknown> = BATCH) {
  rig?.close();
  rig = flowRig({ orchestrator: [say(FRAME)], planner: [say(planOut())], "researcher-g1": G1, "researcher-g2": G2, analyst: analyst as never }, flow);
  rig.engine.start(human);
  await rig.engine.advance();
  rig.engine.acceptPlan({ actor: human, budgets: { s3: 1 } });
  return rig.engine.advance();
}
const asked = () => rig!.ofType("model.request").filter((e) => e.actor.id === "analyst");
const sent = (i: number) => JSON.parse(rig!.s.blobs.text(asked()[i]!.payload.messages.blob)) as { messages: { role: string; content: string }[]; tools: { name: string; parameters: { properties: { section?: { enum: string[] } } } }[] };
const refusals = () => rig!.ofType("tool.returned").filter((e) => !e.payload.ok).map((e) => e.payload.summary);

test("one reply of tool calls writes the findings, every section and the named ones; the answer holds no sections; two requests in all", async () => {
  await toAssemble([calls(...REST, NAR, text("outlook", "calm")), out()]);
  const d = latestDraft(rig!.s.state)!;
  expect(d.product.sections!.map((x) => x.id)).toEqual(["narrative", "sources", "outlook"]);
  expect(d.product.sections![0]).toEqual({ id: "narrative", text: "what happened", cites: ["c3"] });
  expect(d.product.sections_omitted).toEqual(["ransomware"]);
  expect(d.cited).toContain("c3");
  expect(asked()).toHaveLength(2);
  expect(refusals()).toEqual([]);
  expect(verifyCase(rig!.s.dir).ok).toBe(true);
  expect(verifySections(rig!.s.dir)).toMatchObject({ ok: true, checked: true, problems: [] });
});

test("the task asks for every call in one reply, names the named sections as the tool's, and says there is no open challenge", async () => {
  await toAssemble([calls(...REST, NAR), out()]);
  const body = sent(0);
  const task = body.messages[1]!.content;
  expect(task).toContain("Put every call you can into one reply");
  expect(task).toContain("required narrative; optional outlook, ransomware");
  expect(task).toContain("There is no open challenge");
  expect(task).toContain("one propose_narrative call for each of these section values: summary, gaps_and_limits, alternatives, assessment, narrative (each is a section of its own)");
  expect(task).toContain("and for each of these you can support: outlook, ransomware");
  expect(task).not.toContain("one finding at a time");
  expect(task).not.toContain(`your answer's "sections"`);
  expect(body.tools.find((t) => t.name === "propose_narrative")!.parameters.properties.section!.enum).toEqual(["summary", "gaps_and_limits", "alternatives", "assessment", "narrative", "outlook", "ransomware"]);
  expect(body.messages[0]!.content).not.toContain(`"sections"`);
});

test("every live card comes in full in the first request, so no read turn is needed; without the key the digest pack is as it was", async () => {
  await toAssemble([calls(...REST, NAR), out()]);
  const cards = (i: number) => asked()[i]!.payload.pack.filter((p) => p.kind === "card").map((p) => p.id).sort();
  const live = Object.values(rig!.s.state.cards).filter((c) => c.place !== "discarded").map((c) => c.id).sort();
  expect(cards(0)).toEqual(live);
  await toAssemble([calls(...REST), out({ sections: [{ id: "narrative", text: "what happened", cites: ["c3"] }] })], PLAIN);
  expect(cards(0)).toEqual([]);
  expect(sent(0).messages[1]!.content).toContain("Propose one finding at a time");
  expect(sent(0).tools.find((t) => t.name === "propose_narrative")!.parameters.properties.section!.enum).not.toContain("narrative");
});

test("a named section is refused at the tool with the reason: too long, too many cards, or a card not seen named as evidence", async () => {
  const many = Array.from({ length: 25 }, () => "c1");
  await toAssemble([calls(...REST, text("narrative", "x".repeat(4001)), text("narrative", "t", many)), calls(NAR), out()]);
  expect(refusals()).toEqual([expect.stringContaining("text longer than 4000 characters"), expect.stringContaining("section narrative names 25 cards; the most is 24")]);
  expect(refusals()[0]).not.toContain(`your final answer's "sections"`);
  expect(latestDraft(rig!.s.state)!.product.sections![0]!.text).toBe("what happened");
});

test("an answer over a missing required named section is not accepted: the tool is forced for it", async () => {
  await toAssemble([calls(...REST), out(), calls(NAR), out()]);
  expect(latestDraft(rig!.s.state)!.product.sections!.map((x) => x.id)).toEqual(["narrative", "sources"]);
  expect(sent(2).tools.find((t) => t.name === "propose_narrative")!.parameters.properties.section!.enum).toEqual(["narrative"]);
});

const lastSaid = (i: number): string => sent(i).messages.at(-1)!.content;

test("after a reply of proposals the analyst is told what is kept and what to do next", async () => {
  await toAssemble([calls(...REST), calls(NAR), out()]);
  expect(lastSaid(1)).toBe("Kept: the draft now has findings f1, f2 and summary, gaps_and_limits, alternatives, assessment set. Do not send again what you have sent and had accepted. Still missing: narrative. Propose what is missing now, in one reply.");
  expect(lastSaid(2)).toContain("Nothing required is missing.");
  expect(lastSaid(2)).toContain("reply now with the output");
});

test("a finding proposed again with the same claim replaces it, and a second reply over a complete draft is followed by the answer turn, with no tool to call", async () => {
  await toAssemble([calls(...REST, NAR), calls(...REST, NAR), out()]);
  expect(latestDraft(rig!.s.state)!.product.key_findings.map((f) => f.id)).toEqual(["f1", "f2"]);
  expect(asked()).toHaveLength(3);
  expect((sent(1) as { tool_choice?: unknown }).tool_choice).toBeUndefined();
  expect((sent(2) as { tool_choice?: unknown }).tool_choice).toBe("none");
});

test("with a plan that states hypotheses, an answer whose comparison would not hold is asked again with the rule's sentence, not stalled", async () => {
  rig?.close();
  const hyp = (id: string) => ({ id, statement: `statement ${id}`, assumptions: ["a1"], would_confirm: "c", would_refute: "r" });
  const plan = planOut("192.0.2.17", { hypotheses: [hyp("H1"), hyp("H2")] }, { tests: ["H1"] });
  rig = flowRig({ orchestrator: [say(FRAME)], planner: [say(plan)], "researcher-g1": G1, "researcher-g2": G2, analyst: [calls(...REST, NAR), out(), out({ hypotheses: ["H1", "H2"].map((id) => ({ id, verdict: "open", finding_ids: [], cites: [] })) })] as never }, BATCH);
  rig.engine.start(human);
  await rig.engine.advance();
  rig.engine.acceptPlan({ actor: human, budgets: { s3: 1 } });
  await rig.engine.advance();
  expect(sent(0).messages[1]!.content).toContain("In your answer compare each hypothesis (H1, H2) once. A refuted one cites at least one card.");
  expect(latestDraft(rig.s.state)?.product.hypotheses?.map((h) => h.id)).toEqual(["H1", "H2"]);
});

