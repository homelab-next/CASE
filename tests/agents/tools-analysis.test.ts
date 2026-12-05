import { afterEach, beforeEach, expect, test } from "bun:test";
import type { Json } from "../../src/core/canonical";
import { canonical } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildProduct, DraftWork, draftOf, forcedProposal, lackingOf, reportBasis, termsOf } from "../../src/agents/draft";
import type { DecisionBasis } from "../../src/agents/draft";
import { ITEMS_MAX } from "../../src/core/envelope";
import { execTool, STAGE_TOOL_NAMES, TOOLS, ToolError, toolSpecs } from "../../src/agents/tools";
import { agent, person } from "../helpers/tools-fixture";
import { fixture } from "../helpers/tools-fixture";
import type { Fixture } from "../helpers/tools-fixture";
import type { ToolName } from "../../src/agents/tools";
import { addStatement } from "../../src/pipeline/person";

let f: Fixture;
beforeEach(async () => {
  f = fixture(true);
  await f.call("run_step", { step: "s1", why: "w" });
});
afterEach(() => {
  expect(f.s.state.skipped).toEqual([]);
  f.close();
});
/** A work copy that knows the sample standard's terms, as Assemble makes one. */
const drafting = (): DraftWork => new DraftWork(null, termsOf(f.sample.registry.get("standard", "icd203")!.body));
const view = (r: { view: Json }): Record<string, Json> => r.view as Record<string, Json>;
const assess = (extra: Record<string, Json> = {}): Record<string, Json> => ({
  why: "w", claim: "it is internal", likelihood: "likely", confidence: "high", confidence_basis: "asset record", cites: ["c1"], assumptions: ["the record is current"], reasoning: "matches", ...extra,
});

test("propose_assessment adds a finding and refuses a card that does not exist", async () => {
  f.ctx.draft = drafting();
  const ok = await f.call("propose_assessment", assess());
  expect(ok).toMatchObject({ ok: true, marking: null });
  expect(view(ok)).toEqual({ finding: "f1" });
  expect(f.ctx.draft.findings[0]).toMatchObject({ id: "f1", statement: "We assess it is likely that it is internal.", likelihood: "likely", cites: ["c1"] });
  const bad = await f.call("propose_assessment", assess({ cites: ["c1", "c99"] }));
  expect(bad.ok).toBe(false);
  expect(view(bad).error).toBe("refused: unknown card: c99; the draft now has finding f1 and no section set");
  expect(f.ctx.draft.findings).toHaveLength(1);
  const again = await f.call("propose_assessment", assess({ claim: "it is revised", replaces: "f1" }));
  expect(view(again)).toEqual({ finding: "f1" });
  expect(f.ctx.draft.findings.map((x) => x.statement)).toEqual(["We assess it is likely that it is revised."]);
  const none = await f.call("propose_assessment", assess({ replaces: "f7" }));
  expect(none.ok).toBe(false);
});

test("propose_assessment with no citation is a schema error", async () => {
  f.ctx.draft = drafting();
  const r = await f.call("propose_assessment", assess({ cites: [] }));
  expect(r.ok).toBe(false);
  expect(view(r).error).toContain("invalid arguments");
  const bad = await f.call("propose_assessment", assess({ confidence: "certain" }));
  expect(bad.ok).toBe(false);
  expect(f.ctx.draft.findings).toEqual([]);
});

test("propose_narrative sets a section and refuses key_findings", async () => {
  f.ctx.draft = new DraftWork(null);
  const ok = await f.call("propose_narrative", { why: "w", section: "summary", text: "all clear", cites: ["c1"] });
  expect(ok.ok).toBe(true);
  expect(view(ok)).toEqual({ section: "summary" });
  expect(f.ctx.draft.sections.summary).toBe("all clear");
  const kf = await f.call("propose_narrative", { why: "w", section: "key_findings", text: "x", cites: ["c1"] });
  expect(kf.ok).toBe(false);
  expect(view(kf).error).toContain("invalid arguments");
  const missing = await f.call("propose_narrative", { why: "w", section: "alternatives", text: "x", cites: ["c42"] });
  expect(view(missing).error).toBe("refused: unknown card: c42; the draft now has no findings and summary set");
  expect(f.ctx.draft.sections.alternatives).toBe("");
});

test("the drafting tools fail plainly outside a drafting stage", async () => {
  expect(f.ctx.draft).toBeNull();
  for (const [name, args] of [
    ["propose_assessment", assess()], ["propose_narrative", { why: "w", section: "summary", text: "t", cites: ["c1"] }], ["request_research", { why: "w", question: "q" }],
  ] as [ToolName, Record<string, Json>][]) {
    const r = await f.call(name, args);
    expect(r).toMatchObject({ ok: false, view: { error: "no draft is being assembled in this stage" } });
  }
  expect(f.s.entries().some((e) => e.type === "research.requested")).toBe(false);
  const c = await f.call("raise_challenge", { why: "w", severity: "consider", text: "t", cites: ["c1"] });
  expect(view(c).error).toBe("no draft is under review in this stage");
});

test("request_research is recorded with its why", async () => {
  f.ctx.draft = new DraftWork(null);
  const r = await f.call("request_research", { why: "the peers are unexplained", question: "who runs the peer?" });
  expect(view(r)).toEqual({ requested: true });
  expect(f.ctx.draft.research).toEqual([{ question: "who runs the peer?", why: "the peers are unexplained" }]);
  const e = f.s.entries().filter((x) => x.type === "research.requested");
  expect(e).toHaveLength(1);
  expect(e[0]!.payload).toEqual({ question: "who runs the peer?", why: "the peers are unexplained" });
  expect(e[0]!.actor).toEqual(agent);
});

function reviewable(): string {
  const w = new DraftWork(null);
  w.setFinding({ statement: "s", likelihood: "l", confidence: "low", confidence_basis: "b", cites: ["c1"], assumptions: [], reasoning: "r" }, null);
  const p = buildProduct(w, { objective: "o", question: "q", case_marking: "TLP:GREEN", cards: f.s.state.cards, source: (id) => f.sample.registry.source(id), assumptions: [], change: "first" });
  const d = draftOf(p, 1, person, "first");
  expect(d.hash).toBe(sha256Hex(canonical(p as unknown as Json)));
  f.s.commit(() => [{ type: "draft.revised", actor: person, payload: { draft: d } }]);
  return d.hash;
}

test("raise_challenge records the challenge against the draft under review", async () => {
  const hash = reviewable();
  f.ctx.draft_hash = hash;
  const r = await f.call("raise_challenge", { why: "w", severity: "must_address", text: "the peer is unexplained", cites: ["c1"] });
  expect(r).toMatchObject({ ok: true, marking: null });
  const id = view(r).challenge as string;
  expect(f.s.state.challenges[id]).toMatchObject({ draft_hash: hash, severity: "must_address", text: "the peer is unexplained", cites: ["c1"], status: "open" });
  const bad = await f.call("raise_challenge", { why: "w", severity: "consider", text: "t", cites: ["c9"] });
  expect(view(bad).error).toBe("unknown card: c9");
  expect(Object.keys(f.s.state.challenges)).toEqual([id]);
});

test("answer_challenge closes an open challenge and refuses a closed one", async () => {
  f.ctx.draft_hash = reviewable();
  const id = view(await f.call("raise_challenge", { why: "w", severity: "consider", text: "t", cites: [] })).challenge as string;
  const r = await f.call("answer_challenge", { why: "w", challenge: id, answer: "fixed", action: "revised" });
  expect(r.ok).toBe(true);
  expect(view(r)).toEqual({ answered: id });
  expect(f.s.state.challenges[id]).toMatchObject({ status: "answered", answer: "fixed", action: "revised" });
  const again = await f.call("answer_challenge", { why: "w", challenge: id, answer: "x", action: "rebutted" });
  expect(view(again).error).toBe(`${id} is not an open challenge; there is no open challenge`);
  const nope = await f.call("answer_challenge", { why: "w", challenge: "x99", answer: "x", action: "rebutted" });
  expect(view(nope).error).toBe("x99 is not an open challenge; there is no open challenge");
});

test("a refusal that quotes marked text carries the marking, so the model call is held to it as for a result", async () => {
  const quoting = { ...TOOLS.read_card, call: async (): Promise<never> => { throw new ToolError("the text on record is: x", "TLP:RED"); } };
  const out = await execTool(f.ctx, { tool: quoting, name: "read_card", args: {}, why: "w", error: null });
  expect(out).toMatchObject({ ok: false, marking: "TLP:RED" });
});

test("a discarded card cannot be cited", async () => {
  f.ctx.draft = drafting();
  f.s.commit(() => [{ type: "card.discarded", actor: person, payload: { card: "c1" } }]);
  const a = await f.call("propose_assessment", assess());
  expect(view(a).error).toBe("refused: card c1 was discarded; the draft now has no findings and no section set");
  const n = await f.call("propose_narrative", { why: "w", section: "summary", text: "t", cites: ["c1"] });
  expect(view(n).error).toBe("refused: card c1 was discarded; the draft now has no findings and no section set");
  expect(f.ctx.draft.findings).toEqual([]);
});

test("narrative citations are kept in the work", async () => {
  f.ctx.draft = new DraftWork(null);
  await f.call("propose_narrative", { why: "w", section: "summary", text: "t", cites: ["c1"] });
  expect(f.ctx.draft.narrativeCites.summary).toEqual(["c1"]);
});

test("raise_challenge refuses a hash with no review, and the state holds what was committed", async () => {
  f.ctx.draft_hash = "0".repeat(64);
  const r = await f.call("raise_challenge", { why: "w", severity: "consider", text: "t", cites: [] });
  expect(view(r).error).toBe("no draft is under review in this stage");
  expect(Object.keys(f.s.state.challenges)).toEqual([]);
});

test("answer_challenge answers an open challenge from any draft of the run, once, and needs a draft in the stage", async () => {
  const hash = reviewable();
  f.ctx.draft_hash = hash;
  const id = view(await f.call("raise_challenge", { why: "w", severity: "consider", text: "t", cites: [] })).challenge as string;
  f.ctx.draft_hash = "1".repeat(64);
  expect((await f.call("answer_challenge", { why: "w", challenge: id, answer: "a", action: "revised" })).ok).toBe(true);
  expect(f.s.state.challenges[id]!.status).toBe("answered");
  expect(view(await f.call("answer_challenge", { why: "w", challenge: id, answer: "a", action: "revised" })).error).toBe(`${id} is not an open challenge; there is no open challenge`);
  f.ctx.draft_hash = null;
  expect((await f.call("answer_challenge", { why: "w", challenge: id, answer: "a", action: "revised" })).ok).toBe(false);
});

test("text fields need a non-blank character", async () => {
  f.ctx.draft = drafting();
  expect((await f.call("propose_assessment", assess({ claim: "   " }))).ok).toBe(false);
  expect((await f.call("propose_assessment", assess({ reasoning: "\n\t" }))).ok).toBe(false);
  expect((await f.call("propose_narrative", { why: "w", section: "summary", text: " ", cites: [] })).ok).toBe(false);
  expect((await f.call("request_research", { why: "w", question: "  " })).ok).toBe(false);
  expect((await f.call("raise_challenge", { why: "w", severity: "consider", text: " ", cites: [] })).ok).toBe(false);
  expect((await f.call("answer_challenge", { why: "w", challenge: "x1", answer: " ", action: "revised" })).ok).toBe(false);
  expect(f.ctx.draft.findings).toEqual([]);
});

// ---- composed wording (task 11 item 1) ----

test("propose_assessment takes a claim, not a statement: the statement is composed from the likelihood and the claim", async () => {
  f.ctx.draft = drafting();
  const old = await f.call("propose_assessment", { ...assess(), statement: "We assess it is likely that it is internal." });
  expect(old.ok).toBe(false);
  expect(view(old).error).toContain("invalid arguments");
  const ok = await f.call("propose_assessment", assess({ claim: "We judge that the host is internal.", likelihood: "very likely" }));
  expect(ok.ok).toBe(true);
  expect(f.ctx.draft.findings[0]!.statement).toBe("We assess it is very likely that the host is internal.");
});

test("a likelihood that is not one of the standard's terms is refused, naming the terms", async () => {
  f.ctx.draft = drafting();
  const r = await f.call("propose_assessment", assess({ likelihood: "probable" }));
  expect(r.ok).toBe(false);
  expect(view(r).error).toBe('refused: "probable" is not a likelihood term of the standard: give one of almost no chance, very unlikely, unlikely, roughly even chance, likely, very likely, almost certain; the draft now has no findings and no section set');
  expect(f.ctx.draft.findings).toEqual([]);
});

test("the claim re-check covers every term and variant of the standard, whole word and any case: the real run's f7 and f8 are refused", async () => {
  f.ctx.draft = drafting();
  const refused = async (claim: string): Promise<string> => {
    const r = await f.call("propose_assessment", assess({ claim }));
    expect(r.ok).toBe(false);
    return String(view(r).error);
  };
  expect(await refused("the device likely connected to the address")).toContain('holds the likelihood term "likely":');
  expect(await refused("We judge that this device probably connected to the address")).toContain('holds the likelihood term "likely" (as "probably")');
  expect(await refused("the device PROBABLY connected")).toContain('(as "probably")');
  expect(await refused("It is Likely that the device connected")).toContain('"likely"');
  expect(await refused("the device very likely connected")).toContain('"very likely"');
  // a term inside another word is not a term
  const ok = await f.call("propose_assessment", assess({ claim: "the device connected to unlikelyhost.example.net and probablyfine.example.org" }));
  expect(ok.ok).toBe(true);
  expect(f.ctx.draft.findings.map((x) => x.statement)).toEqual(["We assess it is likely that the device connected to unlikelyhost.example.net and probablyfine.example.org."]);
});

test("a claim that holds a likelihood term of its own is refused: the likelihood is said once, by the likelihood field", async () => {
  f.ctx.draft = drafting();
  const r = await f.call("propose_assessment", assess({ claim: "the host was probably compromised" }));
  expect(r.ok).toBe(false);
  expect(view(r).error).toBe('refused: the claim holds the likelihood term "likely" (as "probably"): state the claim plainly and give how likely it is only in likelihood; the draft now has no findings and no section set');
  expect(f.ctx.draft.findings).toEqual([]);
});

test("with no standard's terms the drafting tool refuses a finding rather than guess its wording", async () => {
  f.ctx.draft = new DraftWork(null);
  const r = await f.call("propose_assessment", assess());
  expect(view(r).error).toBe("refused: the profile names no standard with likelihood terms, so a finding cannot be worded; the draft now has no findings and no section set");
});

test("while a draft is assembled, the tool's likelihood parameter is the standard's terms as an enum, read from the standard", () => {
  f.ctx.draft = drafting();
  const [spec] = toolSpecs(["propose_assessment"], f.ctx);
  const props = spec!.parameters.properties!;
  expect(props.likelihood).toMatchObject({ type: "string", enum: ["almost no chance", "very unlikely", "unlikely", "roughly even chance", "likely", "very likely", "almost certain"] });
  expect(props.claim).toBeDefined();
  expect(props.statement).toBeUndefined();
  expect(spec!.parameters.required).toContain("claim");
});

// ---- refuse at the source (task 11 item 2) ----

/** A card made by hand: no rows, with this empty meaning and coverage. */
function emptyCard(empty: "not-seen" | "proven-negative" | null, coverage: { kind: "full" } | { kind: "partial"; reason: "row_limit" } | null): string {
  let id = "";
  f.s.commit((_s, ids) => {
    id = ids.next("card");
    return [{ type: "card.created", actor: person, payload: { card: {
      id, title: "t", body: "b", kind: "result", made_by: "human", query: null, columns: [], column_types: [], rows: [], row_count: 0, coverage, empty,
      marking: "TLP:GREEN", source: "assets", step: null, subgoal: null, why: "w", event_time: null, quality_notes: [],
    } } }];
  });
  return id;
}

test("a finding may not cite an empty card that is not a proven negative with full coverage: it is a gap, not evidence", async () => {
  f.ctx.draft = drafting();
  for (const [empty, coverage] of [["not-seen", { kind: "full" }], ["proven-negative", { kind: "partial", reason: "row_limit" }], ["proven-negative", null], [null, { kind: "full" }]] as const) {
    const id = emptyCard(empty, coverage);
    const r = await f.call("propose_assessment", assess({ cites: ["c1", id] }));
    expect(r.ok).toBe(false);
    expect(view(r).error).toBe(`refused: ${id} is not seen (not proof of absence): put it in gaps_and_limits, not in a finding; the draft now has no findings and no section set`);
  }
  expect(f.ctx.draft.findings).toEqual([]);
});

test("a finding may cite an empty card that is a proven negative with full coverage", async () => {
  f.ctx.draft = drafting();
  const id = emptyCard("proven-negative", { kind: "full" });
  const r = await f.call("propose_assessment", assess({ cites: [id] }));
  expect(r.ok).toBe(true);
  expect(f.ctx.draft.findings[0]!.cites).toEqual([id]);
});

test("a finding that cites an unknown or a discarded card is refused, and nothing is added", async () => {
  f.ctx.draft = drafting();
  expect(view(await f.call("propose_assessment", assess({ cites: ["c404"] }))).error).toBe("refused: unknown card: c404; the draft now has no findings and no section set");
  const id = emptyCard("proven-negative", { kind: "full" });
  f.s.commit(() => [{ type: "card.discarded", actor: person, payload: { card: id } }]);
  expect(view(await f.call("propose_assessment", assess({ cites: [id] }))).error).toBe(`refused: card ${id} was discarded; the draft now has no findings and no section set`);
  expect(f.ctx.draft.findings).toEqual([]);
});

// ---- the turn budget (task 12 item 3) ----

test("answer_challenge takes a challenge's id or its exact text, and a miss names the open challenges", async () => {
  f.ctx.draft_hash = reviewable();
  const raise = async (text: string): Promise<string> => view(await f.call("raise_challenge", { why: "w", severity: "must_address", text, cites: [] })).challenge as string;
  const a = await raise("Why is the peer unexplained?");
  const b = await raise("Is the asset record current?");
  const c = await raise("Was the\nwindow wide enough?");
  // by its exact text
  const byText = await f.call("answer_challenge", { why: "w", challenge: "Is the asset record current?", answer: "it is", action: "rebutted" });
  expect(byText.ok).toBe(true);
  expect(view(byText)).toEqual({ answered: b });
  expect(f.s.state.challenges[b]).toMatchObject({ status: "answered", answer: "it is", action: "rebutted" });
  // neither an id nor the text of an open challenge: the open ones are named, each on the one line
  const miss = await f.call("answer_challenge", { why: "w", challenge: "Why is the peer unexplained", answer: "x", action: "revised" });
  expect(miss.ok).toBe(false);
  expect(view(miss).error).toBe(`Why is the peer unexplained is not an open challenge; open challenges: ${a}, ${c}`);
  // a refusal quotes no challenge's text: another request, of a stricter marking, may have written it
  expect(JSON.stringify(miss)).not.toContain("wide enough");
  // an answered challenge's text no longer matches
  const closed = await f.call("answer_challenge", { why: "w", challenge: "Is the asset record current?", answer: "x", action: "revised" });
  expect(view(closed).error).toStartWith("Is the asset record current? is not an open challenge; open challenges: ");
  // by id, as before
  expect((await f.call("answer_challenge", { why: "w", challenge: a, answer: "explained", action: "revised" })).ok).toBe(true);
});

test("answer_challenge's challenge parameter takes text as long as a challenge's", () => {
  const spec = toolSpecs(["answer_challenge"])[0]!;
  const p = (spec.parameters.properties as Record<string, { maxLength?: number; description?: string }>).challenge!;
  expect(p.maxLength).toBe(4000);
  expect(p.description).toContain("exact text");
});

// ---- the turn budget (task 12 item 4) ----

test("a refused propose call gives the reason and the draft's state in one line", async () => {
  f.ctx.draft = drafting();
  const empty = await f.call("propose_narrative", { why: "w", section: "summary", text: "t", cites: ["c404"] });
  expect(empty.ok).toBe(false);
  expect(view(empty).error).toBe("refused: unknown card: c404; the draft now has no findings and no section set");
  expect(empty.summary).toBe(view(empty).error as string);
  await f.call("propose_assessment", assess());
  await f.call("propose_assessment", assess({ claim: "it is old" }));
  await f.call("propose_assessment", assess({ claim: "it is new" }));
  f.ctx.draft.findings.splice(1, 1);
  await f.call("propose_narrative", { why: "w", section: "gaps_and_limits", text: "the window is short", cites: [] });
  const id = emptyCard("not-seen", { kind: "full" });
  const r = await f.call("propose_assessment", assess({ cites: [id] }));
  expect(view(r).error).toBe(`refused: ${id} is not seen (not proof of absence): put it in gaps_and_limits, not in a finding; the draft now has findings f1, f3 and gaps_and_limits set`);
  // a call refused for its arguments says the same
  const bad = await f.call("propose_assessment", assess({ confidence: "certain" }));
  expect(view(bad).error).toStartWith("refused: invalid arguments: confidence ");
  expect(view(bad).error).toEndWith("; the draft now has findings f1, f3 and gaps_and_limits set");
  await f.call("propose_narrative", { why: "w", section: "summary", text: "s", cites: [] });
  f.ctx.draft.findings.splice(0, 2);
  await f.call("propose_assessment", assess());
  const one = await f.call("propose_narrative", { why: "w", section: "summary", text: "t", cites: ["c404"] });
  expect(view(one).error).toBe("refused: unknown card: c404; the draft now has finding f1 and summary, gaps_and_limits set");
  expect(view(one).error).not.toContain("\n");
});

// ---- the last two form failures (task 15 item 1) ----

test("propose_narrative refuses summary, assessment and alternatives text that names a card which is not seen; gaps_and_limits may name it", async () => {
  f.ctx.draft = drafting();
  for (const [empty, coverage] of [["not-seen", { kind: "full" }], ["proven-negative", { kind: "partial", reason: "row_limit" }], ["proven-negative", null], [null, { kind: "full" }]] as const) {
    f.ctx.draft = drafting();
    const id = emptyCard(empty, coverage);
    for (const section of ["summary", "assessment", "alternatives"]) {
      // named in the text, as a whole word in any case, whether or not it is cited by tool
      const r = await f.call("propose_narrative", { why: "w", section, text: `an outside actor, though ${id.toUpperCase()} shows nothing`, cites: ["c1"] });
      expect(r.ok).toBe(false);
      expect(view(r).error).toBe(`refused: ${id} is not seen (not proof of absence): name it only in gaps_and_limits; the draft now has no findings and no section set`);
    }
    expect(f.ctx.draft.sections.summary).toBe("");
    expect(f.ctx.draft.sections.assessment).toBe("");
    expect(f.ctx.draft.sections.alternatives).toBe("");
    const gaps = await f.call("propose_narrative", { why: "w", section: "gaps_and_limits", text: `${id} returned no rows over the window`, cites: [id] });
    expect(gaps.ok).toBe(true);
  }
});

test("propose_narrative lets a section name a proven negative with full coverage, and a card id inside a longer word is not a name", async () => {
  f.ctx.draft = drafting();
  const id = emptyCard("proven-negative", { kind: "full" });
  const ok = await f.call("propose_narrative", { why: "w", section: "alternatives", text: `an insider is ruled out: ${id} proves it`, cites: [id] });
  expect(ok.ok).toBe(true);
  const gap = emptyCard("not-seen", { kind: "full" });
  const longer = await f.call("propose_narrative", { why: "w", section: "summary", text: `see ${gap}0 and x${gap}`, cites: ["c1"] });
  expect(longer.ok).toBe(true);
});

test("raise_challenge refuses to reopen a finding the person has ruled on", async () => {
  const hash = reviewable();
  f.ctx.draft_hash = hash;
  f.s.commit((_s, ids) => [{ type: "run.started", actor: person, payload: { run: ids.next("run"), pipeline: "p", pipeline_hash: "h", stages: [
    { id: "evaluate", title: "Evaluate", phase: null, runs: "agent", gate: null, reviews: true, model: null },
    { id: "challenge", title: "Challenge", phase: null, runs: "agent", gate: null, reviews: true, model: null },
  ] } }]);
  f.s.commit((_s, ids) => [{ type: "review.conflict", actor: { kind: "system", id: "engine" }, payload: { conflict: {
    id: ids.next("conflict"), draft_hash: hash, finding: "f1", change: "likelihood", earlier: "almost certain", now: "likely", raised_by: "evaluate", changed_for: "challenge",
    asks: "almost certain", asked: "lower", points: ["f1: understates it"], reason: "Evaluate and Challenge disagree on f1: Evaluate asks almost certain, Challenge asked lower",
  } } }]);
  f.s.commit(() => [{ type: "review.ruled", actor: person, payload: { conflict: "k1", follow: "evaluate", note: "" } }]);
  const r = await f.call("raise_challenge", { why: "w", severity: "must_address", text: "F1 still overclaims", cites: ["c1"] });
  expect(view(r).error).toBe("the person has ruled on f1: it may not be reopened");
  expect(Object.keys(f.s.state.challenges)).toEqual([]);
  // another point may still be raised
  expect((await f.call("raise_challenge", { why: "w", severity: "consider", text: "the peer is unexplained", cites: ["c1"] })).ok).toBe(true);
});

const statement = (): string => addStatement(f.s, f.sample.deps, {
  actor: person, statement: "The device at 192.0.2.17 is the meeting-room TV.", basis: "did", detail: "I installed it", about: [{ type: "address", value: "192.0.2.17" }], marking: null,
});

test("a finding may cite a statement by the person, though it has no rows", async () => {
  f.ctx.draft = drafting();
  const id = statement();
  const r = await f.call("propose_assessment", assess({ cites: ["c1", id], confidence_basis: "rests on the person's word" }));
  expect(r.ok).toBe(true);
  expect(f.ctx.draft.findings[0]!.cites).toEqual(["c1", id]);
  const spec = toolSpecs(["propose_assessment"]).find((t) => t.name === "propose_assessment")!;
  expect(spec.description).toContain("A statement by the person may be cited; say in confidence_basis that the finding rests on the person's word.");
});

test("a narrative section may name a statement card", async () => {
  f.ctx.draft = drafting();
  const id = statement();
  const r = await f.call("propose_narrative", { why: "w", section: "summary", text: `The device is the meeting-room TV, as the person says (${id}).`, cites: [id] });
  expect(r.ok).toBe(true);
  expect(f.ctx.draft.narrativeCites.summary).toEqual([id]);
});

test("raise_challenge refuses a challenge that would move an overruled finding back, and takes another point on it", async () => {
  const hash = reviewable();
  f.ctx.draft_hash = hash;
  f.s.commit(() => [{ type: "finding.overruled", actor: person, payload: { finding: "f1", draft_hash: hash, likelihood: "almost certain", confidence: null, stays: null, note: "It is the TV I installed." } }]);
  const r = await f.call("raise_challenge", { why: "w", severity: "must_address", text: "F1 overclaims: one event is not almost certain", cites: ["c1"] });
  expect(view(r).error).toBe("the person has overruled f1 (likelihood almost certain): that may not be reopened; any other point on f1 may be raised");
  expect(Object.keys(f.s.state.challenges)).toEqual([]);
  // another point on f1 (its cards) is taken
  expect((await f.call("raise_challenge", { why: "w", severity: "consider", text: "f1 cites only c1; c2 would say more", cites: ["c1"] })).ok).toBe(true);
});

// ---------- slice 16: propose_facts and propose_item ----------

/** A conformance report's work copy, over a compare card c1 that measured a proxy gap and a conforming wifi. */
const reportDraft = (): DraftWork => {
  const columns = ["entity", "cause", "check", "expected", "observed", "verdict", "basis", "from", "to", "amount", "unit", "cites"];
  const rows: Json[][] = [
    ["proxy", "gap", "gap on p", "rows each hour", "no row for 6 hours", "deviate", "measured", "2026-11-19T06:00:00.000Z", "2026-11-19T12:00:00.000Z", 6, "hours", "c1"],
    ["wifi", "gap", "gap on w", "rows each hour", "a row each hour", "conform", "measured", null, null, null, null, "c1"],
  ];
  const rules = [{ rule: "gap", pivot: "p", entity: "proxy" }, { rule: "gap", pivot: "w", entity: "wifi" }] as never;
  return new DraftWork(null, termsOf(f.sample.registry.get("standard", "icd203")!.body), [], reportBasis({ id: "c1", columns, rows }, { rules }, "coverage"));
};
const item = (extra: Record<string, Json> = {}): Record<string, Json> => ({
  why: "w", entity: "dhcp", cause: "random-mac", check: "one address per device", observed: "a device takes a new MAC each day", verdict: "deviate", cites: ["c1"], ...extra,
});

test("propose_facts states a verdict, entities and a window; the latest call wins per field", async () => {
  f.ctx.draft = drafting();
  const ok = await f.call("propose_facts", { why: "w", verdict: "hostile", entities: [{ role: "actor", type: "address", value: "198.51.100.77", cites: ["c1"] }], cites: ["c1"] });
  expect(ok.ok).toBe(true);
  expect(f.ctx.draft.facts).toEqual({ verdict: "hostile", entities: [{ role: "actor", type: "address", value: "198.51.100.77", cites: ["c1"] }] });
  const again = await f.call("propose_facts", { why: "w", verdict: "undetermined", window: { from: "2026-11-17T01:00:00.000Z", to: "2026-11-17T02:00:00.000Z", cites: ["c1"] }, cites: ["c1"] });
  expect(again.ok).toBe(true);
  expect(f.ctx.draft.facts).toEqual({
    verdict: "undetermined", entities: [{ role: "actor", type: "address", value: "198.51.100.77", cites: ["c1"] }],
    window: { from: "2026-11-17T01:00:00.000Z", to: "2026-11-17T02:00:00.000Z", cites: ["c1"] },
  });
});

test("propose_facts refuses an unknown card, a reversed window, a call that states nothing, and a conformance report's stage", async () => {
  f.ctx.draft = drafting();
  const unknown = await f.call("propose_facts", { why: "w", entities: [{ role: "actor", type: "address", value: "198.51.100.77", cites: ["c99"] }], cites: ["c1"] });
  expect(view(unknown).error).toBe("refused: unknown card: c99; the draft now has no findings and no section set");
  const reversed = await f.call("propose_facts", { why: "w", window: { from: "2026-11-17T02:00:00.000Z", to: "2026-11-17T01:00:00.000Z", cites: ["c1"] }, cites: ["c1"] });
  expect(view(reversed).error).toContain("the window is two times with from before to");
  const nothing = await f.call("propose_facts", { why: "w", cites: ["c1"] });
  expect(view(nothing).error).toContain("state a verdict, entities or a window");
  const role = await f.call("propose_facts", { why: "w", entities: [{ role: "owner", type: "address", value: "x", cites: ["c1"] }], cites: ["c1"] });
  expect(view(role).error).toContain("invalid arguments");
  expect(f.ctx.draft.facts).toEqual({});
  f.ctx.draft = reportDraft();
  const cr = await f.call("propose_facts", { why: "w", verdict: "benign", cites: ["c1"] });
  expect(view(cr).error).toContain("this draft is a conformance report: state its items with propose_item, not facts");
});

test("propose_item adds a stated item; it is refused in an assessment and for a measured key with another verdict", async () => {
  f.ctx.draft = reportDraft();
  const ok = await f.call("propose_item", item());
  expect(ok.ok).toBe(true);
  expect(view(ok)).toEqual({ item: "dhcp|random-mac", items: 3 });
  expect(f.ctx.draft.stated).toEqual([{
    entity: "dhcp", cause: "random-mac", check: "one address per device", expected: "", observed: "a device takes a new MAC each day", verdict: "deviate", basis: "stated", interval: null, amount: null, cites: ["c1"],
  }]);
  // wifi's gap was measured as conform: the analyst may not say it deviates
  const clash = await f.call("propose_item", item({ entity: "WiFi", cause: "gap" }));
  expect(view(clash).error).toContain("a measured item holds wifi|gap with the verdict conform");
  // the same verdict as the measured item is taken, with no amount of its own
  expect((await f.call("propose_item", item({ entity: "proxy", cause: "gap", interval: { from: "2026-11-19T06:00:00.000Z", to: "2026-11-19T12:00:00.000Z" } }))).ok).toBe(true);
  const conform = await f.call("propose_item", item({ verdict: "conform" }));
  expect(view(conform).error).toContain("invalid arguments");
  f.ctx.draft = drafting();
  const assessment = await f.call("propose_item", item());
  expect(view(assessment).error).toContain("this draft is an assessment: state its facts with propose_facts, not items");
});

test("propose_item refuses an amount on a key a measured or declared item holds, naming it: code's amount is the one a metric reads", async () => {
  f.ctx.draft = reportDraft();
  const measured = await f.call("propose_item", item({ entity: "Proxy", cause: "gap", amount: { value: 2, unit: "hours" } }));
  expect(view(measured).error).toBe("refused: a measured item holds proxy|gap (gap on p): a stated item may not give it an amount; state it without one; the draft now has no findings and no section set");
  // a declared item's key too
  const columns = ["entity", "cause", "check", "expected", "observed", "verdict", "basis", "from", "to", "amount", "unit", "cites"];
  const rows: Json[][] = [["wifi", "skew", "declared note wifi-skew", "no skew declared", "the source declares a skew", "deviate", "declared", null, null, null, null, "c1"]];
  f.ctx.draft = new DraftWork(null, termsOf(f.sample.registry.get("standard", "icd203")!.body), [], reportBasis({ id: "c1", columns, rows }, { rules: [] as never }, "coverage"));
  const declared = await f.call("propose_item", item({ entity: "wifi", cause: "skew", amount: { value: 9, unit: "minutes" } }));
  expect(view(declared).error).toContain("a declared item holds wifi|skew (declared note wifi-skew): a stated item may not give it an amount");
  // an amount on a key code does not hold is taken
  expect((await f.call("propose_item", item({ entity: "dhcp", cause: "gap", amount: { value: 3, unit: "hours" } }))).ok).toBe(true);
});

test("propose_item refuses a cite of a card that is not seen, as a fact or a finding does", async () => {
  f.ctx.draft = reportDraft();
  const id = emptyCard("not-seen", { kind: "full" });
  const r = await f.call("propose_item", item({ cites: ["c1", id] }));
  expect(view(r).error).toBe(`refused: ${id} is not seen (not proof of absence): an item may not rest on it; the draft now has no findings and no section set`);
  expect(f.ctx.draft.stated).toEqual([]);
});

test("propose_item is limited to ITEMS_MAX with the measured and declared items", async () => {
  f.ctx.draft = reportDraft();
  for (let i = 0; i < ITEMS_MAX - 2; i++) expect((await f.call("propose_item", item({ entity: `host-${i}` }))).ok).toBe(true);
  const past = await f.call("propose_item", item({ entity: "one-more" }));
  expect(view(past).error).toContain(`a conformance report holds at most ${ITEMS_MAX} items`);
  expect(f.ctx.draft.stated).toHaveLength(ITEMS_MAX - 2);
  // the same key and interval again replaces the earlier stated item, so it is not past the limit
  expect((await f.call("propose_item", item({ entity: "host-0", observed: "changed" }))).ok).toBe(true);
  expect(f.ctx.draft.stated.find((x) => x.entity === "host-0")!.observed).toBe("changed");
});

test("the two tools are stage tools, listed by no sample stage", () => {
  expect(STAGE_TOOL_NAMES).toContain("propose_facts");
  expect(STAGE_TOOL_NAMES).toContain("propose_item");
  const dir = join(import.meta.dir, "..", "..", "sample", "stages");
  for (const name of readdirSync(dir)) expect(readFileSync(join(dir, name), "utf8")).not.toMatch(/propose_facts|propose_item/);
});

// ---------- slice 17: propose_options ----------
const DECIDE: DecisionBasis = {
  variant: "authorization", authority_ref: "authorizing-official",
  options: [
    { id: "authorize", title: "Authorize", conditions: "none", expiry: "required" },
    { id: "authorize-with-conditions", title: "Authorize with conditions", conditions: "required", expiry: "required" },
    { id: "deny", title: "Deny", conditions: "none", expiry: "none" },
  ],
};
const deciding = (): DraftWork => new DraftWork(null, termsOf(f.sample.registry.get("standard", "icd203")!.body), [], null, DECIDE);
const opts = (cites: string[], over: Record<string, Json> = {}): Record<string, Json> => ({
  why: "w",
  options: DECIDE.options.map((o) => ({ id: o.id, title: o.title, analysis: `the case for ${o.id}`, cites })),
  recommendation: "authorize-with-conditions", cites, ...over,
});

test("propose_options sets the decision record's options and recommendation; the latest call wins", async () => {
  f.ctx.draft = deciding();
  const id = statement();
  const ok = await f.call("propose_options", opts([id]));
  expect(ok).toMatchObject({ ok: true, marking: null });
  expect(view(ok)).toEqual({ options: ["authorize", "authorize-with-conditions", "deny"], recommendation: "authorize-with-conditions" });
  const again = await f.call("propose_options", opts([id, "c1"], { recommendation: "deny", risk: [{ id: "r1", statement: "the system stays exposed", likelihood: "likely", impact: "high", cites: [id] }] }));
  expect(again.ok).toBe(true);
  expect(f.ctx.draft.proposal).toMatchObject({ recommendation: "deny", cites: [id, "c1"], risk: [{ id: "r1", impact: "high" }] });
  expect(f.ctx.draft.proposal!.options.every((o) => o.cites.length === 2)).toBe(true);
});

test("propose_options is refused outside a decision record's stage", async () => {
  const none = await f.call("propose_options", opts(["c1"]));
  expect(view(none).error).toBe("no draft is being assembled in this stage");
  f.ctx.draft = drafting();
  const r = await f.call("propose_options", opts(["c1"]));
  expect(r.ok).toBe(false);
  expect(view(r).error).toBe("refused: this draft is not a decision record: propose_options analyses a decision gate's options; the draft now has no findings and no section set");
  expect(STAGE_TOOL_NAMES).toContain("propose_options");
});

test("propose_options is refused with a dead cite, in an option, a risk or the whole, and nothing is set", async () => {
  f.ctx.draft = deciding();
  expect(view(await f.call("propose_options", opts(["c1", "c99"]))).error).toContain("unknown card: c99");
  f.s.commit(() => [{ type: "card.discarded", actor: person, payload: { card: "c1" } }]);
  expect(view(await f.call("propose_options", opts(["c1"]))).error).toContain("card c1 was discarded");
  const id = statement();
  expect(view(await f.call("propose_options", opts([id], { risk: [{ id: "r1", statement: "s", likelihood: "likely", impact: "low", cites: ["c1"] }] }))).error).toContain("card c1 was discarded");
  expect(f.ctx.draft.proposal).toBeNull();
});

test("propose_options takes the gate's option ids and order only, and its parameters name them", async () => {
  f.ctx.draft = deciding();
  const id = statement();
  const swapped = opts([id]);
  swapped.options = [...(swapped.options as Json[])].reverse();
  const r = await f.call("propose_options", swapped);
  expect(view(r).error).toContain(`the options are the gate's, in its order: authorize ("Authorize"), authorize-with-conditions ("Authorize with conditions"), deny ("Deny")`);
  const off = await f.call("propose_options", opts([id], { recommendation: "defer" }));
  expect(view(off).error).toContain("the recommendation is one of the gate's options: authorize, authorize-with-conditions, deny");
  const spec = toolSpecs(["propose_options"], f.ctx)[0]!;
  const props = spec.parameters.properties!;
  expect(props.recommendation!.enum).toEqual(["authorize", "authorize-with-conditions", "deny"]);
  // nothing in the tool says who signs: the signers are the gate's, never the analyst's
  expect(JSON.stringify(spec)).not.toContain("authorizing-official");
});

// ---------- slice 18: propose_disposition ----------
const TN_ROUTES: Record<string, string[]> = {
  "close": [], "detection-engineering": ["soc-analyst", "infrastructure-engineer"], "investigation": ["soc-analyst"], "incident-response": ["incident-commander"],
  "insider-inquiry": ["insider-threat-analyst"], "merge": [], "hold": ["soc-analyst"],
};
const triaging = (): DraftWork => new DraftWork(null, termsOf(f.sample.registry.get("standard", "icd203")!.body), [], null, null, { alerts: ["1700000000.000001"], routes: TN_ROUTES });
const dispose = (over: Record<string, Json> = {}): Record<string, Json> => ({
  why: "w", disposition: "fp", route: "close", cause: { text: "a package build under /tmp", cites: ["c1"] }, ...over,
});

test("propose_disposition sets the triage note's disposition and route; the latest call wins", async () => {
  f.ctx.draft = triaging();
  const ok = await f.call("propose_disposition", dispose());
  expect(ok).toMatchObject({ ok: true, marking: null });
  expect(view(ok)).toEqual({ disposition: "fp", route: "close" });
  const again = await f.call("propose_disposition", dispose({ route: "detection-engineering" }));
  expect(again.ok).toBe(true);
  expect(f.ctx.draft.disposition).toEqual({ disposition: "fp", route: "detection-engineering", cause: { text: "a package build under /tmp", cites: ["c1"] } });
  const hostile = await f.call("propose_disposition", {
    why: "w", disposition: "tp-escalate", route: "incident-response", entities: [{ role: "actor", type: "host", value: "ws-0001", cites: ["c1"] }],
  });
  expect(hostile.ok).toBe(true);
  expect(f.ctx.draft.disposition).toEqual({ disposition: "tp-escalate", route: "incident-response", entities: [{ role: "actor", type: "host", value: "ws-0001", cites: ["c1"] }] });
  expect(STAGE_TOOL_NAMES).toContain("propose_disposition");
});

test("propose_disposition is refused outside a triage note's stage", async () => {
  const none = await f.call("propose_disposition", dispose());
  expect(view(none).error).toBe("no draft is being assembled in this stage");
  f.ctx.draft = drafting();
  const r = await f.call("propose_disposition", dispose());
  expect(r.ok).toBe(false);
  expect(view(r).error).toBe("refused: this draft is not a triage note: propose_disposition disposes the alerts of a triage case; the draft now has no findings and no section set");
});

test("propose_disposition refuses a route its disposition does not take, a missing cause, a dead cite and an unknown card, and sets nothing", async () => {
  f.ctx.draft = triaging();
  expect(view(await f.call("propose_disposition", dispose({ route: "investigation" }))).error).toContain("a triage note's route for fp is one of close, detection-engineering");
  expect(view(await f.call("propose_disposition", { why: "w", disposition: "benign-tp", route: "close" })).error).toContain("a triage note for benign-tp needs a cause");
  expect(view(await f.call("propose_disposition", dispose({ cause: { text: "x", cites: ["c99"] } }))).error).toContain("unknown card: c99");
  expect(view(await f.call("propose_disposition", { why: "w", disposition: "duplicate", route: "merge" })).error).toContain("names the item it duplicates");
  expect(view(await f.call("propose_disposition", dispose({ duplicate_of: "q-20260101-0001" }))).error).toContain("duplicate_of is for a duplicate only");
  f.s.commit(() => [{ type: "card.discarded", actor: person, payload: { card: "c1" } }]);
  expect(view(await f.call("propose_disposition", dispose())).error).toContain("card c1 was discarded");
  expect(f.ctx.draft.disposition).toBeNull();
});

test("propose_disposition's parameters are the closed vocabularies, and the tool does not take the seats or the alerts: code fills those", async () => {
  f.ctx.draft = triaging();
  const spec = toolSpecs(["propose_disposition"], f.ctx)[0]!;
  const props = spec.parameters.properties!;
  expect(props.disposition!.enum).toEqual(["fp", "benign-tp", "tp-escalate", "duplicate", "needs-info"]);
  expect(props.route!.enum).toEqual(["close", "detection-engineering", "investigation", "incident-response", "insider-inquiry", "merge", "hold"]);
  expect(Object.keys(props).sort()).toEqual(["cause", "disposition", "duplicate_of", "entities", "route", "unit", "why"]);
  const extra = await f.call("propose_disposition", dispose({ route_seats: ["soc-analyst"] }));
  expect(extra.ok).toBe(false);
  expect(view(extra).error).toContain("invalid arguments");
  const noCites = await f.call("propose_disposition", dispose({ cause: { text: "x", cites: [] } }));
  expect(view(noCites).error).toContain("invalid arguments");
});

// ---------- slice 19: propose_action and propose_after_action ----------
const HANDOFF_OWNERS = new Set(["detection-engineer", "soc-analyst"]);
const requesting = (): DraftWork => new DraftWork(null, termsOf(f.sample.registry.get("standard", "icd203")!.body), [], null, null, null, { kind: "action-request", owners: HANDOFF_OWNERS });
const afterActing = (): DraftWork => new DraftWork(null, termsOf(f.sample.registry.get("standard", "icd203")!.body), [], null, null, null, { kind: "after-action", owners: HANDOFF_OWNERS });
const request = (over: Record<string, Json> = {}): Record<string, Json> => ({
  why: "w", variant: "block", changes: [{ target: "198.51.100.7", action: "block egress", reason: "contacted by the host" }], fix_by: "2026-12-15",
  rollback: "remove the rule", verify_plan: "check the log shows no egress", affected: [{ role: "affected", type: "host", value: "ws-0001", cites: ["c1"] }], ...over,
});
const lookBack = (over: Record<string, Json> = {}): Record<string, Json> => ({
  why: "w", objectives: ["contain within an hour"], went_well: ["the alert fired"],
  to_change: [{ type: "detection", summary: "alert earlier", owner: "detection-engineer", cites: ["c1"] }], ...over,
});

test("propose_action drafts an action request, and propose_after_action an after-action; each only in its own stage", async () => {
  f.ctx.draft = requesting();
  const ok = await f.call("propose_action", request());
  expect(ok.ok).toBe(true);
  expect(f.ctx.draft.handoffProposal).toMatchObject({ kind: "action-request", variant: "block", fix_by: "2026-12-15", changes: [{ target: "198.51.100.7" }] });
  const wrong = await f.call("propose_after_action", lookBack());
  expect(view(wrong).error).toBe("refused: this draft is not an after-action: propose_after_action drafts one; the draft now has no findings and no section set");
  f.ctx.draft = afterActing();
  expect((await f.call("propose_after_action", lookBack())).ok).toBe(true);
  expect(f.ctx.draft.handoffProposal).toMatchObject({ kind: "after-action", variant: "incident", to_change: [{ owner: "detection-engineer" }] });
  expect(view(await f.call("propose_action", request())).error).toContain("this draft is not an action request");
  f.ctx.draft = drafting();
  expect(view(await f.call("propose_action", request())).error).toContain("this draft is not an action request");
  expect(STAGE_TOOL_NAMES).toContain("propose_action");
  expect(STAGE_TOOL_NAMES).toContain("propose_after_action");
});

test("propose_action and propose_after_action refuse what the envelope refuses, and an owner that is not a seat kind", async () => {
  f.ctx.draft = requesting();
  expect(view(await f.call("propose_action", request({ fix_by: "tomorrow" }))).error).toContain("invalid arguments");
  expect(view(await f.call("propose_action", request({ fix_by: "2026-02-30" }))).error).toContain("fix_by is an ISO date");
  expect(view(await f.call("propose_action", request({ affected: [{ role: "affected", type: "host", value: "x", cites: ["c99"] }] }))).error).toContain("unknown card: c99");
  expect(f.ctx.draft.handoffProposal).toBeNull();
  f.ctx.draft = afterActing();
  expect(view(await f.call("propose_after_action", lookBack({ to_change: [{ type: "detection", summary: "x", owner: "wizard", cites: ["c1"] }] }))).error).toContain(`owner "wizard" is not a seat kind of the roles index`);
  expect(view(await f.call("propose_after_action", lookBack({ to_change: [{ type: "other", summary: "x", owner: "soc-analyst", cites: ["c1"] }] }))).error).toContain("invalid arguments");
  expect(f.ctx.draft.handoffProposal).toBeNull();
  // no script or score is a parameter
  const props = toolSpecs(["propose_action", "propose_after_action"], f.ctx).flatMap((s) => Object.keys(s.parameters.properties!));
  expect(props.filter((k) => /script|score|command/.test(k))).toEqual([]);
});

test("a draft for an action request or after-action is of that kind, lacks its proposal until made, is forced to propose it, and builds the product", () => {
  const w = requesting();
  expect(w.kind).toBe("action-request");
  expect(lackingOf(w)).toContain("action");
  expect(forcedProposal(["action"])).toEqual({ tool: "propose_action" });
  expect(forcedProposal(["after_action"])).toEqual({ tool: "propose_after_action" });
  expect(lackingOf(afterActing())).toContain("after_action");
  expect(lackingOf(drafting())).not.toContain("action");
  const cards = f.s.state.cards;
  w.setHandoff({ kind: "action-request", variant: "block", changes: [{ target: "t", action: "a", reason: "r" }], fix_by: "2026-12-15", rollback: "x", verify_plan: "y", affected: [{ role: "affected", type: "host", value: "h", cites: ["c1"] }] }, { card: (id) => (Object.hasOwn(cards, id) ? { live: true, statement: false, sha256: "" } : null) });
  expect(lackingOf(w)).not.toContain("action");
  expect(() => w.setFacts({ verdict: "benign" }, ["c1"])).toThrow("an action request");
});

// ---------- slice 22: propose_facts states a category ----------
test("propose_facts may state a category with the facts; the closed list refuses any other; it is kept like the other facts", async () => {
  f.ctx.draft = drafting();
  const ok = await f.call("propose_facts", { why: "w", category: "firewall", cites: ["c1"] });
  expect(ok.ok).toBe(true);
  expect((f.ctx.draft.facts as { category?: string }).category).toBe("firewall");
  const again = await f.call("propose_facts", { why: "w", verdict: "benign", cites: ["c1"] });
  expect(again.ok).toBe(true);
  expect((f.ctx.draft.facts as { category?: string }).category).toBe("firewall");
  const bad = await f.call("propose_facts", { why: "w", category: "bogus", cites: ["c1"] });
  expect(view(bad).error).toContain("invalid arguments");
  expect((f.ctx.draft.facts as { category?: string }).category).toBe("firewall");
});

test("propose_disposition takes the owning unit (0.25.0) with any disposition, and refuses one that is no id", async () => {
  f.ctx.draft = triaging();
  const entities = [{ role: "affected" as const, type: "host", value: "ws-0001", cites: ["c1"] }];
  const ok = await f.call("propose_disposition", { why: "w", disposition: "tp-escalate", route: "investigation", entities, unit: "unit-c" });
  expect(ok.ok).toBe(true);
  expect(f.ctx.draft.disposition).toEqual({ disposition: "tp-escalate", route: "investigation", entities, unit: "unit-c" });
  expect((await f.call("propose_disposition", dispose({ unit: "unit-c" }))).ok).toBe(true);
  expect(f.ctx.draft.disposition).toMatchObject({ disposition: "fp", unit: "unit-c" });
  const bad = await f.call("propose_disposition", { why: "w", disposition: "tp-escalate", route: "investigation", entities, unit: "Unit C" });
  expect(bad.ok).toBe(false);
  expect(f.ctx.draft.disposition).toMatchObject({ disposition: "fp", unit: "unit-c" });
});

// ---------- slice 23: propose_facts states an inquiry, a deconfliction or a notify ----------
test("propose_facts may state an inquiry, a deconfliction or a notify with the facts; each closed list refuses any other; each is kept and reaches the built product", async () => {
  f.ctx.draft = drafting();
  type Facts = { inquiry?: string; deconfliction?: string; notify?: string };
  for (const [field, good, bad] of [["inquiry", "authorised", "bogus"], ["deconfliction", "partial", "bogus"], ["notify", "no-notify", "bogus"]] as const) {
    const ok = await f.call("propose_facts", { why: "w", [field]: good, cites: ["c1"] });
    expect(ok.ok, field).toBe(true);
    expect((f.ctx.draft.facts as Facts)[field], field).toBe(good);
    const refused = await f.call("propose_facts", { why: "w", [field]: bad, cites: ["c1"] });
    expect(view(refused).error, field).toContain("invalid arguments");
    expect((f.ctx.draft.facts as Facts)[field], field).toBe(good);
  }
  // kept when another fact is proposed
  expect((await f.call("propose_facts", { why: "w", verdict: "benign", cites: ["c1"] })).ok).toBe(true);
  expect(f.ctx.draft.facts).toMatchObject({ inquiry: "authorised", deconfliction: "partial", notify: "no-notify", verdict: "benign" });
});

test("with batch drafting a section other than gaps_and_limits may not cite a card not seen by tool either; without it, it may, as before", async () => {
  f.ctx.draft = drafting();
  const id = emptyCard("not-seen", { kind: "full" });
  const given = { why: "w", section: "summary", text: "all clear", cites: [id] };
  expect((await f.call("propose_narrative", given)).ok).toBe(true);
  f.ctx.batch_drafting = true;
  expect(view(await f.call("propose_narrative", given)).error).toContain(`${id} is not seen (not proof of absence): cite it only in gaps_and_limits`);
  expect((await f.call("propose_narrative", { why: "w", section: "gaps_and_limits", text: `${id} returned no rows`, cites: [id] })).ok).toBe(true);
});

test("with batch drafting gaps_and_limits may not cite a card not seen without naming it, and the refusal names the card", async () => {
  f.ctx.draft = drafting();
  f.ctx.batch_drafting = true;
  const id = emptyCard("not-seen", { kind: "full" });
  const r = await f.call("propose_narrative", { why: "w", section: "gaps_and_limits", text: "some lookups returned nothing", cites: [id] });
  expect(view(r).error).toContain(`gaps_and_limits cites ${id}, which has no rows, and its text does not name it: name ${id} in the text, or leave it out of cites`);
  expect((await f.call("propose_narrative", { why: "w", section: "gaps_and_limits", text: `${id} returned nothing`, cites: [id] })).ok).toBe(true);
});
