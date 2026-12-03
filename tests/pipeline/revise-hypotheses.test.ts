// A person's edit of a draft that holds the flow's fields (a hypotheses part, a matrix, named sections): it is taken, the analyst's comparison stays as it was, the section rules apply and verify agrees.
import { afterEach, expect, test } from "bun:test";
import { latestDraft } from "../../src/core/state";
import type { Product } from "../../src/core/types";
import { verifyCase, verifyHypotheses, verifySections } from "../../src/core/verify";
import { reviseDraft } from "../../src/pipeline/revise";
import { calls, call, flowRig, FRAME, G1, G2, human, planOut, say } from "../helpers/flow-rig";
import type { FlowRig } from "../helpers/flow-rig";

let rig: FlowRig | null = null;
afterEach(() => { rig?.close(); rig = null; });

const finding = (claim: string, cites: string[]) => call("propose_assessment", { claim, likelihood: "likely", confidence: "high", confidence_basis: "the record", cites, assumptions: [], reasoning: "matches" });
const text = (s: string, t: string) => call("propose_narrative", { section: s, text: t, cites: [] });
const BODY = [calls(finding("it is internal", ["c1"]), finding("it talks to the proxy", ["c2"]), ...["summary", "gaps_and_limits", "alternatives", "assessment"].map((x) => text(x, "stated")))];
const hyp = { id: "H1", statement: "s", assumptions: [], would_confirm: "c", would_refute: "r" };
const H = [{ id: "H1", verdict: "supported", finding_ids: ["f1"], cites: ["c3"] }];
const MATRIX = { H1: { c3: "consistent" as const } };
const FLOW = { caps: { token_budget: 600000 }, sections: { required: ["narrative", "sources"], optional: ["outlook"] } };

test("a person edits a draft holding hypotheses, a matrix and sections; the comparison may not be changed or removed, and the section rules hold", async () => {
  const answer = say({ done: true, change_kind: "first judgment", change_detail: "first", assumptions: ["a"], note: "n", hypotheses: H, matrix: MATRIX, sections: [{ id: "narrative", text: "what happened", cites: ["c1"] }] });
  rig = flowRig({ orchestrator: [say(FRAME)], planner: [say(planOut("192.0.2.17", { hypotheses: [hyp] }))], "researcher-g1": G1, "researcher-g2": G2, analyst: [...BODY, answer] as never }, FLOW);
  rig.engine.start(human);
  await rig.engine.advance();
  rig.engine.acceptPlan({ actor: human, budgets: { s3: 1 } });
  await rig.engine.advance();
  const d = latestDraft(rig.s.state)!;
  expect(d.product.hypotheses).toEqual(H as never);
  const edit = (product: Product) => reviseDraft(rig!.s, rig!.deps.loops!.current("flowed")!.pipeline, { product, reason: "edit", actor: human });
  let taken: ReturnType<typeof edit> | null = null;
  expect(() => { taken = edit({ ...d.product, summary: "said by the person" }); }).not.toThrow();
  const made = taken as unknown as ReturnType<typeof edit>;
  expect(made.product.hypotheses).toEqual(H as never);
  expect(made.product.matrix).toEqual(MATRIX);
  // the card only the comparison cites stays cited and listed
  expect(made.cited).toContain("c3");
  expect(made.product.sections!.find((s) => s.id === "sources")!.cites).toContain("c3");
  const kept = "the hypotheses part and the matrix are the analyst's: an edit keeps them as they are";
  expect(() => edit({ ...made.product, hypotheses: [{ ...made.product.hypotheses![0]!, verdict: "open" }] })).toThrow(kept);
  expect(() => edit((({ hypotheses: _h, matrix: _m, ...rest }) => rest)(made.product))).toThrow(kept);
  expect(() => edit((({ matrix: _m, ...rest }) => rest)(made.product))).toThrow(kept);
  expect(() => edit({ ...made.product, key_findings: made.product.key_findings.slice(1) })).toThrow("hypothesis H1 names the finding f1, which is not a finding of this draft");
  expect(() => edit((({ sections: _s, ...rest }) => rest)(made.product))).toThrow("lacks narrative");
  expect(verifyCase(rig.s.dir).ok).toBe(true);
  expect(verifyHypotheses(rig.s.dir)).toEqual({ ok: true, checked: true, problems: [] });
  expect(verifySections(rig.s.dir).problems).toEqual([]);
});
