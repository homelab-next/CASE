// `flow.revisions: keep`: a revision holds the claims audit, judgments, comparison and named sections of the draft before unless it replaces or removes them; a kept part that cites a discarded card is
// not kept silently; verify rebuilds the same parts. A loop without the key is as it was. Synthetic sample only.
import { afterEach, expect, test } from "bun:test";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { latestDraft } from "../../src/core/state";
import type { Entry } from "../../src/core/types";
import { revisionLines, verifyCase, verifyRevisions } from "../../src/core/verify";
import type { StageRunner } from "../../src/pipeline/engine";
import { call, calls, flowRig, FRAME, G1, G2, human, planOut, say } from "../helpers/flow-rig";
import type { FlowRig } from "../helpers/flow-rig";
import { scratchDir } from "../helpers/scratch";
import { rewrite } from "../helpers/signed-case";

let rig: FlowRig | null = null;
let tmp: string | null = null;
afterEach(() => { rig?.close(); rig = null; if (tmp !== null) rmSync(tmp, { recursive: true, force: true }); tmp = null; });

const finding = (claim: string, cites: string[]) =>
  call("propose_assessment", { claim, likelihood: "likely", confidence: "high", confidence_basis: "the record", cites, assumptions: [], reasoning: "matches" });
const text = (s: string, t: string, cites: string[] = []) => call("propose_narrative", { section: s, text: t, cites });
const out = (extra: Record<string, unknown> = {}) => say({ done: true, change_kind: "first judgment", change_detail: "first", assumptions: ["the records are current"], note: "n", ...extra });
const FINDINGS = [finding("it is internal", ["c1"]), finding("it talks to the proxy", ["c2"])];
const TEXTS = [text("summary", "all clear", ["c1"]), ...["gaps_and_limits", "alternatives", "assessment"].map((x) => text(x, "stated"))];
const FIRST = [calls(...FINDINGS, ...TEXTS, text("narrative", "what happened", ["c1"]), text("outlook", "calm", ["c3"]))];
const CLAIMS = [{ claim_id: "CL-000001", verdict: "rejected" }];
const JUDGMENTS = [{ topic: "one-operator", likelihood: "likely" }];
const hyp = (id: string) => ({ id, statement: `statement ${id}`, assumptions: ["a1"], would_confirm: "c", would_refute: "r" });
const HYPS = [{ id: "H1", verdict: "supported", finding_ids: ["f1"], cites: ["c1"] }, { id: "H2", verdict: "open", finding_ids: [], cites: [] }];
const MATRIX = { H1: { c1: "consistent" } };
const SECTIONS = { required: ["narrative", "sources"], optional: ["outlook"] };
const BATCH = { caps: { token_budget: 600000 }, pack: "digest", sections: SECTIONS, drafting: "batch" };
const KEEP = { ...BATCH, revisions: "keep" };

/** The sample's schemas given the claims audit and the judgments, as a cti setup's are. */
function audit(root: string): void {
  const claims = '"claims": {"type": "array", "items": {"type": "object", "additionalProperties": false, "required": ["claim_id", "verdict"], "properties": {"claim_id": {"type": "string"}, "verdict": {"type": "string"}}}}';
  const judgments = '"judgments": {"type": "array", "items": {"type": "object", "additionalProperties": false, "required": ["topic", "likelihood"], "properties": {"topic": {"type": "string"}, "likelihood": {"type": "string"}}}}';
  for (const file of ["product.yaml", "assemble-output.yaml"]) {
    const path = join(root, "context", "schemas", file);
    writeFileSync(path, readFileSync(path, "utf8").replace('"properties": {', `"properties": {${claims}, ${judgments}, `));
  }
}

/** Two assemble passes: the evaluate stage here sends the first draft back (after `between`) and passes the second. */
async function twice(second: unknown[], flow: Record<string, unknown> = KEEP, between: (r: FlowRig) => void = () => {}) {
  rig?.close();
  let seen = 0;
  const evaluate: StageRunner = async (env) => {
    const d = latestDraft(env.session.state)!;
    if (seen++ === 0) { between(rig!); return { kind: "finished", outcome: "fail", draft_hash: d.hash, output: {}, reason: "say it again" }; }
    return { kind: "stalled", reason: "done here" };
  };
  const plan = planOut("192.0.2.17", { hypotheses: [hyp("H1"), hyp("H2")] }, { tests: ["H1"] });
  rig = flowRig({ orchestrator: [say(FRAME)], planner: [say(plan)], "researcher-g1": G1, "researcher-g2": G2, analyst: [...FIRST, out({ claims: CLAIMS, judgments: JUDGMENTS, hypotheses: HYPS, matrix: MATRIX }), ...second] as never }, flow, { runners: { evaluate }, edit: audit });
  rig.engine.start(human);
  await rig.engine.advance();
  rig.engine.acceptPlan({ actor: human, budgets: { s3: 1 } });
  const at = await rig.engine.advance();
  return at;
}
const drafts = () => rig!.s.state.drafts;
const requests = () => rig!.ofType("model.request").filter((e) => e.actor.id === "analyst");
const sent = (i: number) => JSON.parse(rig!.s.blobs.text(requests()[i]!.payload.messages.blob)) as { messages: { role: string; content: string }[] };

test("a revision that restates only its findings and texts keeps the claims audit, judgments, comparison and named sections, and verify rebuilds them", async () => {
  await twice([calls(...FINDINGS, ...TEXTS), out()]);
  const [a, b] = [drafts()[0]!.product, latestDraft(rig!.s.state)!.product];
  expect(drafts().length).toBeGreaterThan(1);
  expect(b.claims).toEqual(CLAIMS as never);
  expect(b.judgments).toEqual(JUDGMENTS as never);
  expect(b.hypotheses).toEqual(HYPS as never);
  expect(b.matrix).toEqual(MATRIX as never);
  expect(b.sections).toEqual(a.sections!);
  // a finding said again in the same words keeps its id, so the kept comparison still names it
  expect(b.key_findings.map((f) => f.id)).toEqual(["f1", "f2"]);
  expect(latestDraft(rig!.s.state)!.cited).toContain("c3");
  expect(sent(2).messages[1]!.content).toContain("are kept from draft 1");
  expect(verifyCase(rig!.s.dir).ok).toBe(true);
  expect(verifyRevisions(rig!.s.dir)).toEqual({ ok: true, checked: true, problems: [] });
  expect(revisionLines(verifyRevisions(rig!.s.dir))[0]).toStartWith("revisions: ok");
});

test("a revision that gives a part replaces it, an empty one removes it, and the text - removes an optional section", async () => {
  await twice([calls(...FINDINGS, ...TEXTS, text("outlook", "-")), out({ claims: [], judgments: [{ topic: "one-operator", likelihood: "unlikely" }], matrix: {} })]);
  const b = latestDraft(rig!.s.state)!.product;
  expect(b.claims).toBeUndefined();
  expect(b.judgments).toEqual([{ topic: "one-operator", likelihood: "unlikely" }] as never);
  expect(b.matrix).toBeUndefined();
  expect(b.hypotheses).toEqual(HYPS as never);
  expect(b.sections!.map((s) => s.id)).toEqual(["narrative", "sources"]);
  expect(verifyRevisions(rig!.s.dir).problems).toEqual([]);
});

test("without the key a revision is as it was: what the answer leaves out is gone", async () => {
  const open = ["H1", "H2"].map((id) => ({ id, verdict: "open", finding_ids: [], cites: [] }));
  await twice([calls(...FINDINGS, ...TEXTS, text("narrative", "what happened", ["c1"])), out({ hypotheses: open })], BATCH);
  const b = latestDraft(rig!.s.state)!.product;
  expect(drafts().length).toBeGreaterThan(1);
  expect([b.claims, b.judgments, b.matrix]).toEqual([undefined, undefined, undefined]);
  expect(b.sections!.map((s) => s.id)).toEqual(["narrative", "sources"]);
  expect(verifyRevisions(rig!.s.dir)).toEqual({ ok: true, checked: false, problems: [] });
});

test("a kept section that cites a card discarded since is not kept: the answer is not accepted until it is set again", async () => {
  const discard = (r: FlowRig) => { r.s.commit(() => [{ type: "card.discarded", actor: human, payload: { card: "c3" } }]); };
  await twice([calls(...FINDINGS, ...TEXTS), out({ hypotheses: HYPS }), calls(text("outlook", "-")), out({ hypotheses: HYPS })], KEEP, discard);
  expect(sent(2).messages[1]!.content).toContain("Section outlook of draft 1 cites c3, which was discarded");
  expect(latestDraft(rig!.s.state)!.product.sections!.map((s) => s.id)).toEqual(["narrative", "sources"]);
  expect(rig!.ofType("model.request").filter((e) => e.actor.id === "analyst")).toHaveLength(6);
});

test("verify names a forged revision that dropped or changed what it should have kept", async () => {
  // the second draft differs from the first, so a forged hash names it alone
  await twice([calls(...FINDINGS, ...TEXTS), out({ assumptions: ["the records were read again"] })]);
  tmp = scratchDir("keep-forgery-");
  const forged = (change: (p: Record<string, unknown>) => void): string => {
    const dir = join(tmp!, `c${Math.random().toString(36).slice(2)}`);
    cpSync(rig!.s.dir, dir, { recursive: true });
    rewrite(dir, (es) => {
      const d = es.findLast((e) => e.type === "draft.revised") as Extract<Entry, { type: "draft.revised" }>;
      const old = d.payload.draft.hash;
      change(d.payload.draft.product as unknown as Record<string, unknown>);
      return JSON.parse(JSON.stringify(es).replaceAll(old, sha256Hex(canonical(d.payload.draft.product as unknown as Json)))) as Entry[];
    });
    expect(verifyCase(dir)).toMatchObject({ ok: true });
    const v = verifyRevisions(dir);
    expect(v.ok).toBe(false);
    return v.problems[0]!.replace(/^entry \d+: draft \d+: /, "");
  };
  expect(forged((p) => { delete p.claims; })).toBe("its claims are not those the answer gave or the draft before held");
  expect(forged((p) => { (p.judgments as { likelihood: string }[])[0]!.likelihood = "unlikely"; })).toContain("its judgments are not");
  expect(forged((p) => { delete p.matrix; })).toContain("its matrix are not");
  expect(forged((p) => { (p.sections as { id: string; text: string }[])[0]!.text = "rewritten"; })).toContain("its sections are not");
});
