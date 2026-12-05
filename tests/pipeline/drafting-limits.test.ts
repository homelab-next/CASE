// `flow.audit: required`, `flow.section_caps` and `flow.review_calls: batch`: what a draft lacks or exceeds is said while it is being written, not after the pass; verify holds the ledger to the same rules.
// A loop without the keys is as it was. Synthetic sample only.
import { afterEach, expect, test } from "bun:test";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { latestDraft } from "../../src/core/state";
import type { Entry } from "../../src/core/types";
import { draftingLines, verifyCase, verifyDrafting, verifyRevisions } from "../../src/core/verify";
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
const REST = ["gaps_and_limits", "alternatives", "assessment"].map((x) => text(x, "stated"));
const WRITE = calls(...FINDINGS, text("summary", "all clear", ["c1"]), ...REST);
const BATCH = { caps: { token_budget: 600000 }, pack: "digest", drafting: "batch" };
const AUDIT = { ...BATCH, audit: "required" };
const CLAIMS = [{ claim_id: "CL-000001", verdict: "unverified" }];
const CAPS = { summary: 600, assessment: 4000, alternatives: 1500, gaps_and_limits: 2000 };

/** The sample's schemas given the claims audit, as a cti setup's are. */
function audit(root: string): void {
  const claims = '"claims": {"type": "array", "maxItems": 32, "items": {"type": "object", "additionalProperties": false, "required": ["claim_id", "verdict"], "properties": {"claim_id": {"type": "string", "minLength": 1}, "verdict": {"type": "string", "enum": ["accepted","rejected","unverified"]}}}}';
  for (const file of ["product.yaml", "assemble-output.yaml"]) {
    const path = join(root, "context", "schemas", file);
    writeFileSync(path, readFileSync(path, "utf8").replace('"properties": {', `"properties": {${claims}, `));
  }
}

/** A card that holds claim ids, as a lookup of the reporting makes. */
function claimsCard(r: FlowRig): void {
  const from = r.s.state.cards.c1!;
  r.s.commit((_s, ids) => {
    const { place: _p, lane: _l, pinned: _n, created_seq: _a, created_ts: _t, validated: _v, ...card } = from;
    return [{ type: "card.created", actor: { kind: "system", id: "engine" }, payload: { card: { ...card, id: ids.next("card"), title: "The claims", columns: ["claim_id"], column_types: [null], rows: [["CL-000001"], ["CL-000002"]], row_count: 2, kind: "note", query: null } } }];
  });
}

/** A run whose cards hold no claim id. */
async function toAssemble(analyst: unknown[], flow: Record<string, unknown>) {
  rig?.close();
  rig = flowRig({ orchestrator: [say(FRAME)], planner: [say(planOut())], "researcher-g1": G1, "researcher-g2": G2, analyst: analyst as never }, flow, { edit: audit });
  rig.engine.start(human);
  await rig.engine.advance();
  rig.engine.acceptPlan({ actor: human, budgets: { s3: 1 } });
  return rig.engine.advance();
}
const asked = (id = "analyst") => rig!.ofType("model.request").filter((e) => e.actor.id === id);
const sent = (i: number, id = "analyst") => JSON.parse(rig!.s.blobs.text(asked(id)[i]!.payload.messages.blob)) as { messages: { role: string; content: string }[]; response_format?: unknown };
const last = (i: number, id = "analyst") => sent(i, id).messages.at(-1)!.content;
const refusals = () => rig!.ofType("tool.returned").filter((e) => !e.payload.ok).map((e) => e.payload.summary);

/** The same with a claims card in the case before the run starts. */
async function withClaims(analyst: unknown[], flow: Record<string, unknown> = AUDIT, others: Record<string, unknown[]> = {}, runners?: Partial<Record<"evaluate", StageRunner>>) {
  rig?.close();
  let added = false;
  rig = flowRig({ orchestrator: [say(FRAME)], planner: [say(planOut())], "researcher-g1": G1, "researcher-g2": G2, analyst: analyst as never, ...(others as Record<string, never>) }, flow, { edit: audit, ...(runners === undefined ? {} : { runners }) });
  rig.engine.start(human);
  await rig.engine.advance();
  rig.engine.acceptPlan({ actor: human, budgets: { s3: 1 } });
  // the first analyst request is made after the card is there
  const commit = rig.s.commit.bind(rig.s);
  rig.s.commit = ((build: never, o?: never) => {
    const made = commit(build, o);
    if (!added && made.some((e) => e.type === "stage.started" && e.payload.stage === "assemble")) { added = true; claimsCard(rig!); }
    return made;
  }) as typeof rig.s.commit;
  return rig.engine.advance();
}

test("with audit required the task and the output schema ask for the claims audit, and the example holds one", async () => {
  await withClaims([WRITE, out({ claims: CLAIMS })]);
  const body = sent(0);
  expect(body.messages[1]!.content).toContain("claim audit");
  const system = body.messages[0]!.content;
  expect(system.slice(system.indexOf("Example:"))).toContain('"claims":[{"claim_id":"a claim id from the cards","verdict":"unverified"}]');
  expect(last(1)).toContain("claim audit");
  expect(latestDraft(rig!.s.state)!.product.claims).toEqual(CLAIMS as never);
  expect(verifyCase(rig!.s.dir).ok).toBe(true);
  expect(verifyDrafting(rig!.s.dir)).toEqual({ ok: true, checked: true, problems: [] });
  expect(draftingLines(verifyDrafting(rig!.s.dir))[0]).toStartWith("drafting: ok");
});

test("an answer without the audit is asked for it in the same turn, and says what is needed and nothing of what is graded", async () => {
  await withClaims([WRITE, out(), out({ claims: CLAIMS })]);
  expect(asked()).toHaveLength(3);
  const ask = last(2);
  expect(ask).toContain("give claims, a verdict (accepted, rejected or unverified) for each claim id you rely on");
  expect(ask).toContain("unverified is an honest verdict");
  expect(ask).not.toMatch(/grade|scor|at least [0-9]|[0-9]+ claims/i);
  expect(latestDraft(rig!.s.state)!.product.claims).toEqual(CLAIMS as never);
});

test("an audit of no claim the cards hold is asked for again; a case whose cards hold no claim id asks for none", async () => {
  await withClaims([WRITE, out({ claims: [{ claim_id: "a claim id from the cards", verdict: "unverified" }] }), out({ claims: CLAIMS })]);
  expect(last(2)).toContain("none of the claim ids in claims is in a card of this case");
  expect(latestDraft(rig!.s.state)!.product.claims).toEqual(CLAIMS as never);
  await toAssemble([WRITE, out()], AUDIT);
  expect(latestDraft(rig!.s.state)!.product.claims).toBeUndefined();
  expect(sent(0).messages[1]!.content).not.toContain("claim audit");
  expect(verifyDrafting(rig!.s.dir).problems).toEqual([]);
});

test("without the key an answer with no audit is accepted as before", async () => {
  await withClaims([WRITE, out()], BATCH);
  expect(asked()).toHaveLength(2);
  expect(latestDraft(rig!.s.state)!.product.claims).toBeUndefined();
  expect(verifyDrafting(rig!.s.dir)).toEqual({ ok: true, checked: false, problems: [] });
  expect(draftingLines(verifyDrafting(rig!.s.dir))).toEqual([]);
});

test("a revision that keeps its parts keeps the audit, and is not asked for it again", async () => {
  let seen = 0;
  const evaluate: StageRunner = async (env) => {
    const d = latestDraft(env.session.state)!;
    return seen++ === 0 ? { kind: "finished", outcome: "fail", draft_hash: d.hash, output: {}, reason: "say it again" } : { kind: "stalled", reason: "done here" };
  };
  await withClaims([WRITE, out({ claims: CLAIMS }), WRITE, out()], { ...AUDIT, revisions: "keep" }, {}, { evaluate });
  expect(rig!.s.state.drafts.length).toBeGreaterThan(1);
  expect(latestDraft(rig!.s.state)!.product.claims).toEqual(CLAIMS as never);
  expect(verifyRevisions(rig!.s.dir).problems).toEqual([]);
  expect(verifyDrafting(rig!.s.dir).problems).toEqual([]);
});

test("a section over its cap is refused at the call with the count and the limit, and the shorter one is kept", async () => {
  const long = "x".repeat(601);
  await withClaims([calls(...FINDINGS, text("summary", long, ["c1"]), ...REST), calls(text("summary", "short", ["c1"])), out()], { ...BATCH, section_caps: CAPS });
  expect(refusals()).toEqual([expect.stringContaining("summary is 601 characters; the most is 600")]);
  expect(latestDraft(rig!.s.state)!.product.summary).toBe("short");
  expect(verifyDrafting(rig!.s.dir)).toEqual({ ok: true, checked: true, problems: [] });
  await withClaims([calls(...FINDINGS, text("summary", long, ["c1"]), ...REST), out()], BATCH);
  expect(refusals()).toEqual([]);
});

test("verify names a forged draft with no audit and a forged accepted section over its cap", async () => {
  await withClaims([WRITE, out({ claims: CLAIMS })], { ...AUDIT, section_caps: CAPS });
  tmp = scratchDir("drafting-forgery-");
  const forged = (change: (es: Entry[]) => Entry[]): string => {
    const dir = join(tmp!, `c${Math.random().toString(36).slice(2)}`);
    cpSync(rig!.s.dir, dir, { recursive: true });
    rewrite(dir, change);
    expect(verifyCase(dir)).toMatchObject({ ok: true });
    const v = verifyDrafting(dir);
    expect(v.ok).toBe(false);
    return v.problems[0]!.replace(/^entry \d+: /, "");
  };
  expect(forged((es) => {
    const d = es.findLast((e) => e.type === "draft.revised") as Extract<Entry, { type: "draft.revised" }>;
    const old = d.payload.draft.hash;
    delete d.payload.draft.product.claims;
    return JSON.parse(JSON.stringify(es).replaceAll(old, sha256Hex(canonical(d.payload.draft.product as unknown as Json)))) as Entry[];
  })).toContain("holds no claim audit");
  expect(forged((es) => {
    const c = es.find((e) => e.type === "tool.called" && e.payload.tool === "propose_narrative") as Extract<Entry, { type: "tool.called" }>;
    (c.payload.args as Record<string, unknown>).text = "y".repeat(700);
    return es;
  })).toContain("summary is 700 characters; the most is 600");
});

test("with review_calls batch the challenge asks for every call in one reply, and says so again after a reply of one", async () => {
  const adversary = [calls(call("verify_card", { card: "c1" })), say({ done: true, summary: "nothing" })];
  const others = { evaluator: [say({ pass: true, findings: [] })], adversary };
  await withClaims([WRITE, out()], { ...BATCH, review_calls: "batch" }, others);
  expect(sent(0, "adversary").messages[1]!.content).toContain("Put every call you can into one reply");
  expect(last(1, "adversary")).toContain("That reply held one call");
  await withClaims([WRITE, out()], BATCH, others);
  expect(sent(0, "adversary").messages[1]!.content).not.toContain("Put every call");
  expect(sent(1, "adversary").messages.at(-1)!.role).toBe("tool");
});

test("a researcher sent back for a question is asked the same way with review_calls batch", async () => {
  const analyst = [calls(call("request_research", { question: "Which accounts used it?" })), out(), WRITE, out()];
  const back = { "researcher-r1": [calls(call("list_cards", {})), say({ outcome: "answered", found: [], note: "none" })] };
  await withClaims(analyst, { ...BATCH, review_calls: "batch" }, back);
  expect(sent(0, "researcher-r1").messages[1]!.content).toContain("Put every call you can into one reply");
  expect(last(1, "researcher-r1")).toContain("That reply held one call");
  // a researcher of the plan's own sub-goal is asked as before
  expect(sent(0, "researcher-g1").messages[1]!.content).not.toContain("Put every call you can");
});

test("with audit required the reviewers are told which card holds each audited claim id, so an uncited card's claim is not called missing", async () => {
  const others = { evaluator: [say({ pass: true, findings: [] })], adversary: [say({ done: true, summary: "nothing" })] };
  const claims = [...CLAIMS, { claim_id: "CL-999999", verdict: "unverified" }];
  await withClaims([WRITE, out({ claims })], AUDIT, others);
  const card = Object.values(rig!.s.state.cards).find((c) => c.title === "The claims")!.id;
  for (const id of ["evaluator", "adversary"]) {
    const system = sent(0, id).messages[0]!.content;
    expect(system, id).toContain(`CL-000001: ${card}`);
    expect(system, id).toContain("CL-999999: in no card of this case");
    expect(system, id).toContain("a card the draft does not cite");
  }
  await withClaims([WRITE, out({ claims: CLAIMS })], BATCH, others);
  expect(sent(0, "evaluator").messages[0]!.content).not.toContain("a card the draft does not cite");
});

test("an answer that fails its schema and compares no hypothesis is told both at once", async () => {
  const hyp = (id: string) => ({ id, statement: `statement ${id}`, assumptions: ["a1"], would_confirm: "c", would_refute: "r" });
  const compared = ["H1", "H2"].map((id) => ({ id, verdict: "open", finding_ids: [], cites: [] }));
  rig?.close();
  const plan = planOut("192.0.2.17", { hypotheses: [hyp("H1"), hyp("H2")] }, { tests: ["H1"] });
  rig = flowRig({ orchestrator: [say(FRAME)], planner: [say(plan)], "researcher-g1": G1, "researcher-g2": G2, analyst: [WRITE, out({ change_kind: "consistent with" }), out({ hypotheses: compared })] }, AUDIT, { edit: audit });
  rig.engine.start(human);
  await rig.engine.advance();
  rig.engine.acceptPlan({ actor: human, budgets: { s3: 1 } });
  await rig.engine.advance();
  expect(last(2)).toContain("the output compares no hypothesis: compare each of H1, H2 once in hypotheses");
  expect(latestDraft(rig!.s.state)!.product.hypotheses).toEqual(compared as never);
});
