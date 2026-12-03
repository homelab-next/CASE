// CTI flow, task 4: a challenge carries a class. Only evidence and reasoning block; a bias or fallacy challenge blocks only when it names a finding of the draft under review and quotes words of its claim exactly. Values are compared exactly.
import { afterEach, beforeEach, expect, test } from "bun:test";
import type { Json } from "../../src/core/canonical";
import { canonical } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { buildProduct, DraftWork, draftOf } from "../../src/agents/draft";
import { execTool, parseCall, TOOL_NAMES, toolSpecs } from "../../src/agents/tools";
import { flowProblem } from "../../src/core/flow";
import { CHALLENGE_QUOTE_MAX } from "../../src/core/challenge";
import { openMustAddress } from "../../src/core/state";
import { fixture, person } from "../helpers/tools-fixture";
import type { Fixture } from "../helpers/tools-fixture";

let f: Fixture;
beforeEach(async () => {
  f = fixture(true);
  await f.call("run_step", { step: "s1", why: "w" });
});
afterEach(() => { f.close(); });

const CLAIM = "We assess it is likely that the peer is an internal host.";
function draft(n: number, ids: string[]): string {
  const w = new DraftWork(null);
  for (const id of ids) w.setFinding({ statement: id === "f1" ? CLAIM : `We assess it is likely that ${id} holds.`, likelihood: "likely", confidence: "low", confidence_basis: "b", cites: ["c1"], assumptions: [], reasoning: "r" }, null);
  const p = buildProduct(w, { objective: "o", question: "q", case_marking: "TLP:GREEN", cards: f.s.state.cards, source: (id) => f.sample.registry.source(id), assumptions: [], change: "first" });
  const d = draftOf(p, n, person, "first");
  expect(d.hash).toBe(sha256Hex(canonical(p as unknown as Json)));
  f.s.commit(() => [{ type: "draft.revised", actor: person, payload: { draft: d } }]);
  return d.hash;
}
const view = (r: { view: Json }): Record<string, Json> => r.view as Record<string, Json>;
// as the agent loop calls it: the arguments are checked against the parameters in the stage's own context
const raise = (extra: Record<string, Json>) => execTool(f.ctx, parseCall(TOOL_NAMES, "raise_challenge", JSON.stringify({ why: "w", severity: "must_address", text: "the claim is not shown", cites: ["c1"], ...extra }), f.ctx));
const stored = (id: unknown) => f.s.state.challenges[id as string]!;
const under = (ids: string[] = ["f1"]): string => {
  const hash = draft(1, ids);
  f.ctx.draft_hash = hash;
  f.ctx.challenge_classes = true;
  return hash;
};

test("each of the four classes is accepted; evidence and reasoning block", async () => {
  under();
  for (const cls of ["evidence", "reasoning"]) {
    const r = await raise({ class: cls });
    expect(r.ok).toBe(true);
    expect(stored(view(r).challenge)).toMatchObject({ severity: "must_address", class: cls });
  }
  for (const cls of ["bias", "fallacy"]) {
    const r = await raise({ class: cls, severity: "consider" });
    expect(r.ok).toBe(true);
    expect(stored(view(r).challenge)).toMatchObject({ severity: "consider", class: cls });
  }
});

test("a class spelt any other way is refused, and nothing is written", async () => {
  under();
  expect((await raise({ class: "evidence" })).ok).toBe(true);
  for (const cls of ["Evidence", " evidence", "evidence ", "evidence-", "EVIDENCE", "еvidence", "", 1 as unknown as string]) {
    const r = await raise({ class: cls });
    expect(r.ok).toBe(false);
  }
  expect(Object.keys(f.s.state.challenges)).toHaveLength(1);
});

test("no class is reasoning: the recorded challenge holds no class key and blocks", async () => {
  under();
  const r = await raise({});
  expect(r.ok).toBe(true);
  const c = stored(view(r).challenge);
  expect(Object.hasOwn(c, "class")).toBe(false);
  expect(c.severity).toBe("must_address");
  const e = f.s.entries().find((x) => x.type === "challenge.raised")!;
  expect(Object.keys((e.payload as { challenge: object }).challenge).sort()).toEqual(["cites", "draft_hash", "id", "severity", "text"]);
});

test("a bias or fallacy must_address with no quote is stored as consider, and the result says why", async () => {
  under();
  for (const cls of ["bias", "fallacy"]) {
    const r = await raise({ class: cls });
    expect(r.ok).toBe(true);
    expect(stored(view(r).challenge)).toMatchObject({ severity: "consider", class: cls });
    expect(view(r).note).toBe(`a ${cls} challenge blocks only when it names a finding of this draft and quotes words of its claim exactly; recorded as consider`);
    expect(r.summary).toContain("recorded as consider");
  }
  expect(openMustAddress(f.s.state, f.ctx.draft_hash)).toEqual([]);
  // a finding with no quote, and a quote with no finding, are no more than that
  expect(stored(view(await raise({ class: "bias", finding: "f1" })).challenge).severity).toBe("consider");
  expect(stored(view(await raise({ class: "bias", quote: "an internal host" })).challenge).severity).toBe("consider");
});

test("with a finding id and a quote that is a substring of that finding's claim it blocks; the pair is recorded", async () => {
  under();
  const r = await raise({ class: "bias", finding: "f1", quote: "the peer is an internal host" });
  expect(r.ok).toBe(true);
  expect(stored(view(r).challenge)).toMatchObject({ severity: "must_address", class: "bias", finding: "f1", quote: "the peer is an internal host" });
  expect(view(r).note).toBeUndefined();
});

test("a quote differing by case or by a collapsed space does not match: consider, and no quote is recorded", async () => {
  under();
  expect((await raise({ class: "fallacy", finding: "f1", quote: "an internal host" })).ok).toBe(true);
  for (const quote of ["The peer is an internal host", "the peer is an  internal host", "the peer is an internal\nhost", "the peer is аn internal host"]) {
    const r = await raise({ class: "fallacy", finding: "f1", quote });
    const c = stored(view(r).challenge);
    expect(c.severity).toBe("consider");
    expect(Object.hasOwn(c, "quote")).toBe(false);
    expect(view(r).note).toBe("the quote is not words of f1's claim as written (case and spacing count); recorded as consider");
  }
});

test("a finding that is not in the draft under review is refused, one from an earlier draft too", async () => {
  draft(1, ["f1", "f2"]);
  const hash = draft(2, ["f1"]);
  f.ctx.draft_hash = hash;
  f.ctx.challenge_classes = true;
  for (const finding of ["f2", "f9", "F1", "f1 "]) {
    const r = await raise({ class: "bias", finding, quote: "internal" });
    expect(r.ok).toBe(false);
    expect(view(r).error).toBe(`there is no finding ${finding} in the draft under review`);
  }
  expect(Object.keys(f.s.state.challenges)).toEqual([]);
});

test("an evidence or reasoning challenge may point at a finding only with a quote that matches; otherwise it is refused", async () => {
  under();
  expect(view(await raise({ class: "evidence", finding: "f1", quote: "nothing like it" })).error).toBe("the quote is not words of f1's claim as written (case and spacing count)");
  expect(view(await raise({ class: "reasoning", finding: "f1" })).error).toBe("name a finding with a quote of its claim, and a quote with its finding");
  expect(Object.keys(f.s.state.challenges)).toEqual([]);
});

test("a quote at the length cap is taken and one over is refused", async () => {
  under();
  const long = "x".repeat(CHALLENGE_QUOTE_MAX);
  expect(view(await raise({ class: "bias", finding: "f1", quote: long })).challenge).toBeDefined();
  expect((await raise({ class: "bias", finding: "f1", quote: `${long}x` })).ok).toBe(false);
});

test("a loop with no route-backs is offered no class: the tool's parameters are as they were", async () => {
  draft(1, ["f1"]);
  const before = toolSpecs(["raise_challenge"], f.ctx)[0]!.parameters;
  expect(Object.keys(before.properties!).sort()).toEqual(["cites", "severity", "text", "why"].filter((k) => Object.hasOwn(before.properties!, k)).sort());
  expect(Object.hasOwn(before.properties!, "class")).toBe(false);
  f.ctx.challenge_classes = true;
  expect(Object.keys(toolSpecs(["raise_challenge"], f.ctx)[0]!.parameters.properties!)).toEqual(expect.arrayContaining(["class", "finding", "quote"]));
});

test("an evidence route-back may never be declared to a plan stage, and only evidence may route to research", () => {
  const roles: Record<string, string> = { plan: "plan", research: "research", assemble: "assemble", challenge: "challenge" };
  const ids = Object.keys(roles);
  const ctx = { stage: (id: string) => ({ role: roles[id]!, on_fail: null }) };
  expect(flowProblem({ routes_back: { evidence: "plan" } }, ids, "plan", ctx)).toBe(`the loop's flow.routes_back.evidence names "plan", a plan stage: an evidence challenge asks research a question and never goes straight to plan`);
  expect(flowProblem({ routes_back: { evidence: "assemble" } }, ids, "plan", ctx)).toBe(`the loop's flow.routes_back.evidence names "assemble", which is not a research stage: an evidence challenge asks research a question`);
  expect(flowProblem({ routes_back: { evidence: "challenge" } }, ids, "plan", ctx)).toBe(`the loop's flow.routes_back.evidence names "challenge", which is not a research stage: an evidence challenge asks research a question`);
  expect(flowProblem({ routes_back: { reasoning: "assemble" } }, ids, "plan", ctx)).toEqual({ flow: { routes_back: { reasoning: "assemble" } } });
  expect(flowProblem({ routes_back: { bias: "research" } }, ids, "plan", ctx)).toBe(`the loop's flow.routes_back.bias names "research", a research stage: only an evidence challenge writes research a question`);
  expect(flowProblem({ routes_back: { evidence: "research", reasoning: "assemble" } }, ids, "plan", ctx)).toEqual({ flow: { routes_back: { evidence: "research", reasoning: "assemble" } } });
});
