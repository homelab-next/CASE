// CTI flow, task 2: the senior analyst states a `hypotheses` part (and an optional ACH matrix) in its answer when the accepted plan holds hypotheses. The schema is narrowed to the plan's own ids, code
// writes the part into the product only after envelopeProblem (the shared rule) accepts it, the cards it cites count as cited (marking, sources, the draft's `cited`), and verify of the case agrees.
import { afterEach, expect, test } from "bun:test";
import type { Json } from "../../src/core/canonical";
import { latestDraft } from "../../src/core/state";
import { verifyCase, verifyHypotheses } from "../../src/core/verify";
import { calls, call, flowRig, FRAME, G1, G2, human, planOut, say } from "../helpers/flow-rig";
import type { FlowRig } from "../helpers/flow-rig";

let rig: FlowRig | null = null;
afterEach(() => { rig?.close(); rig = null; });

const hyp = (id: string) => ({ id, statement: `statement ${id}`, assumptions: ["a1"], would_confirm: "c", would_refute: "r" });
const finding = (claim: string, cites: string[]) =>
  call("propose_assessment", { claim, likelihood: "likely", confidence: "high", confidence_basis: "the record", cites, assumptions: [], reasoning: "matches" });
const section = (s: string, text: string, cites: string[] = []) => call("propose_narrative", { section: s, text, cites });
const out = (extra: Record<string, unknown>) => say({ done: true, change_kind: "first judgment", change_detail: "first", assumptions: ["the records are current"], note: "n", ...extra });
const BODY = [calls(finding("it is internal", ["c1"]), finding("it talks to the proxy", ["c2"]), section("summary", "all clear", ["c1"]), ...["gaps_and_limits", "alternatives", "assessment"].map((x) => section(x, "stated")))];
const FLOW = { caps: { token_budget: 600000 }, personas: ["analyst"], skills: ["sat-ach"] };
const PLAN = (extra: Record<string, unknown> = {}) => planOut("192.0.2.17", { hypotheses: [hyp("H1"), hyp("H2")], ...extra }, { tests: ["H1"] });

async function toAssemble(analyst: unknown[], flow: Record<string, unknown> | null = FLOW, plan: Record<string, unknown> = PLAN()) {
  rig = flowRig({ orchestrator: [say(FRAME)], planner: [say(plan)], "researcher-g1": G1, "researcher-g2": G2, analyst: analyst as never }, flow);
  rig.engine.start(human);
  await rig.engine.advance();
  rig.engine.acceptPlan({ actor: human, budgets: { s3: 1 } });
  return rig.engine.advance();
}
const H = [{ id: "H1", verdict: "supported", finding_ids: ["f1"], cites: ["c1"] }, { id: "H2", verdict: "open", finding_ids: [], cites: ["c3"] }];

test("the answer's hypotheses and matrix become the product's part, the cards they cite count as cited, and verify of the case agrees", async () => {
  await toAssemble([...BODY, out({ hypotheses: H, matrix: { H1: { c1: "consistent", c2: "neutral" }, H2: { c3: "inconsistent" } } })]);
  const d = latestDraft(rig!.s.state)!;
  expect(d.product.hypotheses).toEqual(H as never);
  expect(d.product.matrix).toEqual({ H1: { c1: "consistent", c2: "neutral" }, H2: { c3: "inconsistent" } });
  expect(d.cited).toContain("c3");
  expect(verifyCase(rig!.s.dir).ok).toBe(true);
  expect(verifyHypotheses(rig!.s.dir)).toEqual({ ok: true, checked: true, problems: [] });
});

test("an id the plan did not hold is refused by the narrowed schema; the stage stalls and no draft is written", async () => {
  const bad = [{ ...H[0]!, id: "H3" }, H[1]!];
  const sum = await toAssemble([...BODY, out({ hypotheses: bad }), out({ hypotheses: bad })]);
  expect(sum.pause_reason).toContain("output failed its schema twice");
  expect(latestDraft(rig!.s.state)).toBeNull();
});

test("a comparison the shared rule refuses (refuted with no cite; a finding the draft does not hold) stalls the stage with the rule's sentence and writes no draft", async () => {
  const refuted = await toAssemble([...BODY, out({ hypotheses: [{ ...H[0]!, verdict: "refuted", cites: [] }, H[1]!] })]);
  expect(refuted.pause_reason).toBe("Assemble: hypothesis H1 is refuted and cites no card");
  expect(latestDraft(rig!.s.state)).toBeNull();
  rig!.close();
  rig = null;
  const gone = await toAssemble([...BODY, out({ hypotheses: [{ ...H[0]!, finding_ids: ["f9"] }, H[1]!] })]);
  expect(gone.pause_reason).toBe("Assemble: hypothesis H1 names the finding f9, which is not a finding of this draft");
});

test("a comparison that leaves a hypothesis of the accepted plan out is refused; one that leaves the part out entirely is refused when the plan states hypotheses, and needs none when it states none", async () => {
  const left = await toAssemble([...BODY, out({ hypotheses: [H[0]!] })]);
  expect(left.pause_reason).toBe("Assemble: the accepted plan's hypothesis H2 is not compared: each appears exactly once");
  rig!.close();
  rig = null;
  const none = await toAssemble([...BODY, out({})]);
  expect(none.pause_reason).toBe("Assemble: the accepted plan states hypotheses (H1, H2), and this draft compares none: compare each once");
  expect(latestDraft(rig!.s.state)).toBeNull();
  rig!.close();
  rig = null;
  const matrixOnly = await toAssemble([...BODY, out({ matrix: { H1: { c1: "neutral" } } })]);
  expect(matrixOnly.pause_reason).toBe("Assemble: a product's matrix needs its hypotheses part");
  rig!.close();
  rig = null;
  // a plan with no hypotheses needs none
  await toAssemble([...BODY, out({})], FLOW, planOut());
  expect(Object.hasOwn(latestDraft(rig!.s.state)!.product, "hypotheses")).toBe(false);
});

test("a plan with no hypotheses, and a loop with no flow, give the answer schema it always had: a hypotheses part is refused there", async () => {
  const bad = [...BODY, out({ hypotheses: H }), out({ hypotheses: H })];
  const noPlan = await toAssemble(bad, FLOW, planOut());
  expect(noPlan.pause_reason).toContain("output failed its schema twice");
  rig!.close();
  rig = null;
  const noFlow = await toAssemble(bad, null, planOut());
  expect(noFlow.pause_reason).toContain("output failed its schema twice");
});

test("a card the matrix cites that is not in the case, or an unknown cell, is refused", async () => {
  const absent = await toAssemble([...BODY, out({ hypotheses: H, matrix: { H1: { c77: "neutral" } } })]);
  expect(absent.pause_reason).toBe("Assemble: the matrix cell H1 x c77 names a card that is not in this case");
  rig!.close();
  rig = null;
  const cell = await toAssemble([...BODY, out({ hypotheses: H, matrix: { H1: { c1: "Consistent" } } }), out({ hypotheses: H, matrix: { H1: { c1: "Consistent" } } })]);
  expect(cell.pause_reason).toContain("output failed its schema twice");
});
