import { expect, test } from "bun:test";
import type { Json } from "../../src/core/canonical";
import { canonical } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { CardState } from "../../src/core/state/types";
import type { Actor, Finding, Product } from "../../src/core/types";
import { readFileSync } from "node:fs";
import { join } from "node:path";
const likelihoodTermsIn = (text: string, terms: Parameters<typeof likelihoodMatches>[1]): string[] => likelihoodMatches(text, terms).map((m) => m.term);
import { buildProduct, CARD_REF, cardRefs, citedBy, composeChange, composeStatement, DraftWork, draftOf, forcedProposal, lackingOf, likelihoodMatches, reportBasis, termsOf, withFormExceptions } from "../../src/agents/draft";
import type { DecisionBasis, DispositionProposal, OptionsProposal, TriageBasis } from "../../src/agents/draft";
import { envelopeProblem, ITEMS_MAX } from "../../src/core/envelope";
import type { CrItem } from "../../src/core/envelope";
import { ToolError } from "../../src/agents/tools";
import type { SourceManifest } from "../../src/modules/manifests";

const analyst: Actor = { kind: "agent", id: "analyst", stage: "analysis", profile: "investigation", model: "s", effort: null, where: "machine" };
const f = (statement: string, cites: string[] = ["c1"]): Omit<Finding, "id"> => ({
  statement, likelihood: "likely", confidence: "moderate", confidence_basis: "two sources", cites, assumptions: [], reasoning: "because",
});
const card = (id: string, source: string | null, marking: string, notes: string[] = []): CardState => ({ id, source, marking, quality_notes: notes } as unknown as CardState);
const src = (id: string, quality: string, notes: { id: string; text: string }[]): SourceManifest => ({ id, quality, quality_notes: notes } as unknown as SourceManifest);
const SOURCES: Record<string, SourceManifest> = {
  dns: src("dns", "good", [{ id: "n1", text: "duplicated" }, { id: "n2", text: "gap on Monday" }]),
  assets: src("assets", "fair", []),
};
const facts = (cards: Record<string, CardState>, extra: Partial<Parameters<typeof buildProduct>[1]> = {}): Parameters<typeof buildProduct>[1] => ({
  objective: "obj", question: "q?", case_marking: "TLP:GREEN", cards, source: (id) => SOURCES[id] ?? null, assumptions: ["a1"], change: "first", ...extra,
});

test("findings are numbered in order and a replacement keeps its id", () => {
  const w = new DraftWork(null);
  expect(w.setFinding(f("a"), null)).toBe("f1");
  expect(w.setFinding(f("b"), null)).toBe("f2");
  expect(w.setFinding(f("a2"), "f1")).toBe("f1");
  expect(w.findings.map((x) => x.statement)).toEqual(["a2", "b"]);
});

test("replacing a finding that does not exist is a ToolError", () => {
  const w = new DraftWork(null);
  expect(() => w.setFinding(f("a"), "f9")).toThrow(ToolError);
});

test("a new revision starts from the previous one's sections; its findings are only those proposed for it", () => {
  const w = new DraftWork(null);
  w.setFinding(f("a"), null);
  w.setSection("summary", "sum");
  const p = buildProduct(w, facts({ c1: card("c1", "dns", "TLP:GREEN") }));
  const next = new DraftWork(p);
  expect(next.findings).toEqual([]);
  expect(next.sections.summary).toBe("sum");
  expect(next.setFinding(f("b"), null)).toBe("f2");
  expect(w.findings).toHaveLength(1);
  expect(next.findings.map((x) => x.statement)).toEqual(["b"]);
});

test("a new revision holds only the findings proposed for it: the previous ones are reference, an id is kept by replaces and new ids follow the previous ones", () => {
  const w = new DraftWork(null);
  w.setFinding(f("a"), null);
  w.setFinding(f("b"), null);
  const p = buildProduct(w, facts({ c1: card("c1", "dns", "TLP:GREEN") }));
  const next = new DraftWork(p);
  expect(next.findings).toEqual([]);
  expect(next.previous!.key_findings.map((x) => x.id)).toEqual(["f1", "f2"]);
  expect(next.setFinding(f("c"), null)).toBe("f3");
  expect(next.setFinding(f("b2"), "f2")).toBe("f2");
  expect(next.setFinding(f("b3"), "f2")).toBe("f2");
  expect(next.findings.map((x) => [x.id, x.statement])).toEqual([["f3", "c"], ["f2", "b3"]]);
  expect(() => next.setFinding(f("z"), "f9")).toThrow(ToolError);
  expect(buildProduct(next, facts({ c1: card("c1", "dns", "TLP:GREEN") })).key_findings.map((x) => x.id)).toEqual(["f3", "f2"]);
});

test("the product's marking is the strictest of the case and the cited cards", () => {
  const w = new DraftWork(null);
  w.setFinding(f("a", ["c1"]), null);
  const cards = { c1: card("c1", "dns", "TLP:AMBER"), c2: card("c2", "dns", "TLP:RED") };
  expect(buildProduct(w, facts(cards)).marking).toBe("TLP:AMBER");
  expect(buildProduct(w, facts(cards, { case_marking: "TLP:RED" })).marking).toBe("TLP:RED");
  expect(buildProduct(new DraftWork(null), facts(cards)).marking).toBe("TLP:GREEN");
});

test("each cited source appears once with its quality and the notes on the cited cards", () => {
  const w = new DraftWork(null);
  w.setFinding(f("a", ["c1", "c2"]), null);
  w.setFinding(f("b", ["c3", "c4"]), null);
  const cards = {
    c1: card("c1", "dns", "TLP:GREEN", ["n1"]), c2: card("c2", "dns", "TLP:GREEN", ["n2"]),
    c3: card("c3", "assets", "TLP:GREEN"), c4: card("c4", null, "TLP:GREEN"), c5: card("c5", "dns", "TLP:GREEN", ["n1"]),
  };
  const p = buildProduct(w, facts(cards));
  expect(p.sources).toEqual([{ source: "assets", quality: "fair" }, { source: "dns", quality: "good duplicated gap on Monday" }]);
});

test("draftOf hashes the canonical product", () => {
  const w = new DraftWork(null);
  w.setFinding(f("a"), null);
  const p = buildProduct(w, facts({ c1: card("c1", "dns", "TLP:GREEN") }));
  const d = draftOf(p, 1, analyst, "first draft");
  expect(d.hash).toBe(sha256Hex(canonical(p as unknown as Json)));
  expect(d).toMatchObject({ n: 1, author: analyst, reason: "first draft" });
});

test("the same work and facts always give the same hash", () => {
  const make = (): string => {
    const w = new DraftWork(null);
    w.setFinding(f("a", ["c1", "c2"]), null);
    w.setSection("assessment", "x");
    const cards = { c1: card("c1", "dns", "TLP:GREEN", ["n1"]), c2: card("c2", "assets", "TLP:AMBER") };
    return draftOf(buildProduct(w, facts(cards)), 1, analyst, "r").hash;
  };
  expect(make()).toBe(make());
  const p: Product = buildProduct(new DraftWork(null), facts({}));
  expect(draftOf(p, 1, analyst, "r").hash).not.toBe(draftOf({ ...p, summary: "changed" }, 1, analyst, "r").hash);
});

test("a finding proposed again that cites a card since discarded refuses the build, naming the finding", () => {
  const w = new DraftWork(null);
  w.setFinding(f("a", ["c1"]), null);
  const prev = buildProduct(w, facts({ c1: card("c1", "dns", "TLP:GREEN") }));
  const gone = { ...card("c1", "dns", "TLP:GREEN"), place: "discarded" } as unknown as CardState;
  const again = new DraftWork(prev);
  again.setFinding(f("a", ["c1"]), "f1");
  expect(() => buildProduct(again, facts({ c1: gone }))).toThrow(/f1.*c1.*discarded/);
});

test("a narrative's citations count toward the product's marking and sources", () => {
  const w = new DraftWork(null);
  w.setFinding(f("a", ["c1"]), null);
  w.setSection("summary", "text", ["c2"]);
  const cards = { c1: card("c1", "assets", "TLP:GREEN"), c2: card("c2", "dns", "TLP:AMBER", ["n1"]) };
  const p = buildProduct(w, facts(cards));
  expect(p.marking).toBe("TLP:AMBER");
  expect(p.sources).toEqual([{ source: "assets", quality: "fair" }, { source: "dns", quality: "good duplicated" }]);
  expect(Object.keys(p)).not.toContain("cites");
  const gone = { ...cards.c2, place: "discarded" } as unknown as CardState;
  expect(() => buildProduct(w, facts({ ...cards, c2: gone }))).toThrow(/summary.*c2.*discarded/);
});

test("a missing source manifest and a missing quality note are shown, not dropped", () => {
  const w = new DraftWork(null);
  w.setFinding(f("a", ["c1", "c2"]), null);
  const cards = { c1: card("c1", "gone", "TLP:GREEN"), c2: card("c2", "dns", "TLP:GREEN", ["n1", "n9"]) };
  expect(buildProduct(w, facts(cards)).sources).toEqual([
    { source: "dns", quality: "good duplicated n9 (note no longer in the source manifest)" },
    { source: "gone", quality: "source manifest not loaded" },
  ]);
});

test("a carried-over narrative keeps its cards' marking and sources in the next revision", () => {
  const cards = { c1: card("c1", "assets", "TLP:GREEN"), c2: card("c2", "dns", "TLP:AMBER", ["n1"]) };
  const w1 = new DraftWork(null);
  w1.setFinding(f("a", ["c1"]), null);
  w1.setSection("summary", "text", ["c2"]);
  const p1 = buildProduct(w1, facts(cards));
  const w2 = new DraftWork(p1);
  w2.setFinding(f("a2", ["c1"]), "f1");
  const p2 = buildProduct(w2, facts(cards));
  expect(p2.marking).toBe("TLP:AMBER");
  expect(p2.sources).toEqual(p1.sources);
  expect(p2.sources.map((x) => x.source)).toContain("dns");
});

test("a revision never has a lower marking than the one before it", () => {
  const cards = { c1: card("c1", "dns", "TLP:AMBER"), c2: card("c2", "assets", "TLP:GREEN") };
  const w1 = new DraftWork(null);
  w1.setFinding(f("a", ["c1"]), null);
  const p1 = buildProduct(w1, facts(cards));
  const w2 = new DraftWork(p1);
  w2.setFinding(f("b", ["c2"]), "f1");
  expect(buildProduct(w2, facts(cards)).marking).toBe("TLP:AMBER");
});

test("the refusal for a discarded card is a ToolError", () => {
  const w = new DraftWork(null);
  w.setFinding(f("a", ["c1"]), null);
  const gone = { ...card("c1", "dns", "TLP:GREEN"), place: "discarded" } as unknown as CardState;
  expect(() => buildProduct(w, facts({ c1: gone }))).toThrow(ToolError);
});

test("a card is named in text as [c1], [c1, c2], [Card c1] or a bare c1, the same pattern check 6 uses", () => {
  expect(cardRefs("see [c1]")).toEqual(["c1"]);
  expect(cardRefs("see [c1, c2]")).toEqual(["c1", "c2"]);
  expect(cardRefs("see [Card c3]")).toEqual(["c3"]);
  expect(cardRefs("c4 shows it")).toEqual(["c4"]);
  expect(cardRefs("(see C2)")).toEqual([]);
  expect(cardRefs("abc1, c1x, 0c1 and c12345abc are not cards")).toEqual([]);
  const product = { summary: "[c1, c2]", gaps_and_limits: "[Card c3]", alternatives: "c4", assessment: "none", key_findings: [] } as unknown as Product;
  expect(citedBy(product)).toEqual(["c1", "c2", "c3", "c4"]);
  // check 6 runs alone and cannot import the helper: its source spells the same pattern
  const check6 = readFileSync(join(import.meta.dir, "../../sample/checks/06-assumptions-and-judgments.ts"), "utf8");
  expect(check6).toContain(`/${CARD_REF.source}/.test(`);
  expect(CARD_REF.flags).not.toContain("i");
});

test("only lower-case card ids are citations", () => {
  expect(cardRefs("C2 traffic to c3, [c1, c2] and [Card c4]; C5.")).toEqual(["c3", "c1", "c2", "c4"]);
});

test("CARD_REF and cardRefs live in src/core/state/cites.ts (browser-safe) and src/agents/draft.ts re-exports the same ones", async () => {
  const cites = await import("../../src/core/state/cites");
  expect(cites.CARD_REF).toBe(CARD_REF);
  expect(cites.cardRefs).toBe(cardRefs);
  expect(cites.cardRefs("see [c1, c2] and C3")).toEqual(["c1", "c2"]);
});

test("a source from an untrusted root contributes no free text to the product's sources", () => {
  const w = new DraftWork(null);
  w.setFinding(f("a"), null);
  const cards = { c1: { ...card("c1", "dns", "TLP:GREEN"), quality_notes: ["n1"] } };
  const p = buildProduct(w, facts(cards, { untrusted: (id: string) => id === "dns" }));
  expect(p.sources).toEqual([{ source: "dns", quality: "quality text withheld: untrusted root" }]);
  const trusted = buildProduct(w, facts(cards));
  expect(trusted.sources[0]!.quality).toContain("good");
});

// ---- composed wording (task 11 item 1) ----

const ICD203 = (): NonNullable<ReturnType<typeof termsOf>> => {
  const body = Bun.YAML.parse(readFileSync(join(import.meta.dir, "..", "..", "sample", "context", "standards", "icd203.yaml"), "utf8"));
  const t = termsOf(body);
  if (t === null) throw new Error("the sample standard gives no terms");
  return t;
};

test("the standard's terms are read from the standard itself: the likelihood terms, their variants, the judgment markers and the change terms", () => {
  const t = ICD203();
  expect(t.likelihood).toEqual(["almost no chance", "very unlikely", "unlikely", "roughly even chance", "likely", "very likely", "almost certain"]);
  expect(t.judgment_markers).toEqual(["we assess", "we judge", "we estimate"]);
  expect(t.change_terms).toEqual(["first judgment", "consistent with", "changes"]);
  expect(termsOf(null)).toBeNull();
  expect(termsOf({ likelihood: "x" })).toBeNull();
});

test("a statement is composed from the likelihood and the claim", () => {
  const t = ICD203();
  expect(composeStatement("very likely", "the address belongs to ws-17", t)).toBe("We assess it is very likely that the address belongs to ws-17.");
  expect(composeStatement("likely", "The host was used by j.doe.", t)).toBe("We assess it is likely that the host was used by j.doe.");
  expect(composeStatement("unlikely", "198.51.100.77 is internal ", t)).toBe("We assess it is unlikely that 198.51.100.77 is internal.");
});

test("a claim already beginning with a judgment marker is not doubled", () => {
  const t = ICD203();
  expect(composeStatement("likely", "We assess that the address is external.", t)).toBe("We assess it is likely that the address is external.");
  expect(composeStatement("likely", "we judge the address is external", t)).toBe("We assess it is likely that the address is external.");
  expect(composeStatement("likely", "We estimate, that the address is external", t)).toBe("We assess it is likely that the address is external.");
});

test("composition always carries exactly one likelihood term: a leading marker and a leading \"it is <term> that\" are removed, in any case", () => {
  const t = ICD203();
  // the f1 shape from the real run: the claim begins with the marker and holds no term
  expect(composeStatement("likely", "We assess that the device 192.0.2.10 connected to the address", t)).toBe("We assess it is likely that the device 192.0.2.10 connected to the address.");
  expect(composeStatement("likely", "WE ASSESS THAT the device connected", t)).toBe("We assess it is likely that the device connected.");
  // the "it is likely that" shape, alone and after a marker, with a variant and in any case
  expect(composeStatement("very likely", "it is likely that the device connected", t)).toBe("We assess it is very likely that the device connected.");
  expect(composeStatement("likely", "We assess that it is likely that the device connected", t)).toBe("We assess it is likely that the device connected.");
  expect(composeStatement("likely", "We judge it is probable that the device connected.", t)).toBe("We assess it is likely that the device connected.");
  expect(composeStatement("unlikely", "It Is Very Likely That the device connected", t)).toBe("We assess it is unlikely that the device connected.");
  for (const claim of ["We assess that the device connected", "it is likely that the device connected", "We estimate that it is almost certain that the device connected"]) {
    for (const term of t.likelihood) expect(likelihoodTermsIn(composeStatement(term, claim, t), t)).toEqual([term]);
  }
});

test("the likelihood terms a claim holds are found as whole phrases, longest first", () => {
  const t = ICD203();
  expect(likelihoodTermsIn("the host is probably compromised", t)).toEqual(["likely"]);
  expect(likelihoodTermsIn("it is very likely, not unlikely", t)).toEqual(["very likely", "unlikely"]);
  expect(likelihoodTermsIn("the address belongs to ws-17", t)).toEqual([]);
});

test("the change is composed from its kind and its detail", () => {
  expect(composeChange("first judgment", "on this question", "first judgment")).toBe("First judgment: on this question.");
  expect(composeChange("first judgment", "", "first judgment")).toBe("First judgment.");
  expect(composeChange("consistent with", "the judgment published as product 1", "first judgment")).toBe("Consistent with the judgment published as product 1.");
  expect(composeChange("changes", "the earlier judgment: the account is now named.", "first judgment")).toBe("Changes the earlier judgment: the account is now named.");
  expect(composeChange("changes", "", "first judgment")).toBe("Changes the earlier judgment.");
  expect(composeChange("consistent with", "", "first judgment")).toBe("Consistent with the earlier judgment.");
  // a detail that repeats its kind is not doubled
  expect(composeChange("consistent with", "Consistent with product 1", "first judgment")).toBe("Consistent with product 1.");
  expect(composeChange("first judgment", "First judgment on this question.", "first judgment")).toBe("First judgment: on this question.");
});

test("the form exceptions note is appended to gaps_and_limits, replaces an earlier one, and leaves text with no note untouched", () => {
  const x = [{ check: "change", where: "change", message: "empty" }, { check: "gaps-and-negatives", where: "f1", message: "f1 cites c17, which has no rows" }];
  const noted = withFormExceptions("Flows were cut off. ", x);
  expect(noted).toBe("Flows were cut off.\n\nForm exceptions noted:\n- change (change): empty\n- gaps-and-negatives (f1): f1 cites card 17, which has no rows");
  expect(cardRefs(noted)).toEqual([]);
  expect(withFormExceptions(noted, x)).toBe(noted);
  expect(withFormExceptions(noted, [])).toBe("Flows were cut off.");
  expect(withFormExceptions("", [x[0]!])).toBe("Form exceptions noted:\n- change (change): empty");
  expect(withFormExceptions("untouched \n", [])).toBe("untouched \n");
});

test("the first change term is the standard's first; a standard with no change terms gives no terms", () => {
  expect(ICD203().first_change).toBe("first judgment");
  const body = Bun.YAML.parse(readFileSync(join(import.meta.dir, "..", "..", "sample", "context", "standards", "icd203.yaml"), "utf8")) as Record<string, unknown>;
  expect(termsOf({ ...body, change_terms: [] })).toBeNull();
  expect(termsOf({ ...body, change_terms: ["premier avis", "conforme a"] })!.first_change).toBe("premier avis");
  expect(composeChange("premier avis", "", "premier avis")).toBe("Premier avis.");
  expect(composeChange("conforme a", "", "premier avis")).toBe("Conforme a the earlier judgment.");
});

const said = (id: string, basis: "saw" | "did" | "told" | "unstated"): CardState =>
  ({ id, source: null, marking: "TLP:GREEN", quality_notes: [], row_count: 0, person: { basis, detail: "", about: [], answers: null } } as unknown as CardState);
const personLine = (p: Product): string | undefined => p.sources.find((x) => x.source === "the person")?.quality;

test("a product that cites a statement names the person in its sources, with each statement and what cites it", () => {
  const w = new DraftWork(null);
  w.setFinding(f("a", ["c1", "c5"]), null);
  w.setSection("summary", "as the person was told", ["c6"]);
  const cards = { c1: card("c1", "dns", "TLP:GREEN"), c5: said("c5", "did"), c6: said("c6", "told") };
  const product = buildProduct(w, facts(cards));
  expect(product.sources.find((x) => x.source === "the person")!.quality).toBe(
    "Statements by the person running the investigation, not data from a source and not checked by the workbench: c5 (did it myself; cited by f1), c6 (was told; cited in the narrative).");
  expect(product.sources.map((x) => x.source)).toEqual(["dns", "the person"]);
  // several findings, a finding and the narrative, and ids in number order
  const w2 = new DraftWork(null);
  w2.setFinding(f("a", ["c10"]), null);
  w2.setFinding(f("b", ["c10", "c9"]), null);
  w2.setSection("assessment", "x", ["c9"]);
  expect(personLine(buildProduct(w2, facts({ c9: said("c9", "saw"), c10: said("c10", "unstated") })))).toBe(
    "Statements by the person running the investigation, not data from a source and not checked by the workbench: c9 (saw it myself; cited by f2 and in the narrative), c10 (did not say how; cited by f1, f2).");
});

test("the person's line is rebuilt each time: a draft that no longer cites a statement drops it, though other sources are kept", () => {
  const cards = { c1: card("c1", "dns", "TLP:GREEN"), c2: card("c2", "assets", "TLP:GREEN"), c5: said("c5", "did"), c6: said("c6", "told") };
  const w1 = new DraftWork(null);
  w1.setFinding(f("a", ["c1", "c5"]), null);
  w1.setFinding(f("b", ["c2", "c6"]), null);
  const p1 = buildProduct(w1, facts(cards));
  expect(personLine(p1)).toContain("c5 (did it myself; cited by f1), c6 (was told; cited by f2)");
  const w2 = new DraftWork(p1);
  w2.setFinding(f("a2", ["c1", "c5"]), "f1");
  const p2 = buildProduct(w2, facts(cards));
  expect(personLine(p2)).toBe("Statements by the person running the investigation, not data from a source and not checked by the workbench: c5 (did it myself; cited by f1).");
  // assets is kept from the earlier revision, as every source is
  expect(p2.sources.map((x) => x.source)).toEqual(["assets", "dns", "the person"]);
  const w3 = new DraftWork(p2);
  w3.setFinding(f("a3", ["c1"]), "f1");
  const p3 = buildProduct(w3, facts(cards));
  expect(personLine(p3)).toBeUndefined();
  expect(p3.sources.map((x) => x.source)).toEqual(["assets", "dns"]);
});

test("a product citing no statement has the sources it had before this change", () => {
  const w = new DraftWork(null);
  w.setFinding(f("a", ["c1", "c3"]), null);
  const cards = { c1: card("c1", "dns", "TLP:GREEN", ["n1"]), c3: card("c3", "assets", "TLP:GREEN"), c5: said("c5", "did") };
  expect(buildProduct(w, facts(cards)).sources).toEqual([{ source: "assets", quality: "fair" }, { source: "dns", quality: "good duplicated" }]);
});

test("a new finding is numbered after the reserved ids too: every id a draft of the case held and every id an overrule names (final review I1)", () => {
  const w = new DraftWork(null, null, ["f1", "f2", "f7", "q3"]);
  expect(w.setFinding(f("a"), null)).toBe("f8");
  // a reserved id is not one this revision may replace: only the previous revision's and its own are
  expect(() => w.setFinding(f("b"), "f2")).toThrow(ToolError);
});

// ---------- slice 16: products of both kinds ----------

const live = (id: string, source: string | null, marking: string, notes: string[] = []): CardState => ({ ...card(id, source, marking, notes), place: "kept" } as unknown as CardState);
const COLUMNS = ["entity", "cause", "check", "expected", "observed", "verdict", "basis", "from", "to", "amount", "unit", "cites"];
const ROWS: Json[][] = [
  ["dns", "duplicate", "dup on d", "one row per event", "12 rows twice", "deviate", "declared", "2026-11-18T00:00:00.000Z", "2026-11-18T01:00:00.000Z", null, null, ""],
  ["proxy", "gap", "gap on p", "rows each hour", "no row for 6 hours", "deviate", "measured", "2026-11-19T06:00:00.000Z", "2026-11-19T12:00:00.000Z", 6, "hours", "c2"],
  ["wifi", "other", "gap on w", "rows each hour", "not measured", "unknown", "measured", "2026-11-17T00:00:00.000Z", "2026-11-20T00:00:00.000Z", null, null, ""],
];
const RULES = [{ rule: "gap", pivot: "p", entity: "proxy" }, { rule: "gap", pivot: "w", entity: "wifi" }, { rule: "duplicate", pivot: "d", entity: "dns" }] as never;
const REPORT_CARDS = { c1: live("c1", null, "TLP:AMBER"), c2: live("c2", "dns", "TLP:GREEN") };

test("an assessment draft that proposes no facts hashes as it did before slice 16", () => {
  const w = new DraftWork(null);
  w.setFinding(f("a"), null);
  w.setSection("summary", "sum", ["c2"]);
  const p = buildProduct(w, facts({ c1: live("c1", "dns", "TLP:GREEN", ["n1"]), c2: live("c2", "assets", "TLP:AMBER") }));
  // computed on a6bc622-era code (Task 7's head) before this change
  expect(draftOf(p, 1, { kind: "human", id: "analyst" }, "first draft").hash).toBe("2cd2da10e1d6b62533c314a04172779ac40073ecf325a03c0df6ddb708f68aa7");
  expect(Object.keys(p).sort()).toEqual(["alternatives", "assessment", "assumptions", "change", "gaps_and_limits", "key_findings", "marking", "objective", "question", "sources", "summary"]);
});

test("an assessment's facts are in the product only when proposed, each from its latest proposal, and their cards count", () => {
  const w = new DraftWork(null);
  w.setFinding(f("a"), null);
  w.setFacts({ verdict: "hostile" }, ["c1"]);
  w.setFacts({ verdict: "benign", window: { from: "2026-11-17T01:00:00.000Z", to: "2026-11-17T02:00:00.000Z", cites: ["c2"] } }, ["c1"]);
  const p = buildProduct(w, facts({ c1: live("c1", "dns", "TLP:GREEN"), c2: live("c2", "assets", "TLP:AMBER") }));
  expect(p.verdict).toBe("benign");
  expect(p.window).toEqual({ from: "2026-11-17T01:00:00.000Z", to: "2026-11-17T02:00:00.000Z", cites: ["c2"] });
  expect(Object.hasOwn(p, "entities")).toBe(false);
  expect(p.marking).toBe("TLP:AMBER");
  expect(draftOf(p, 1, analyst, "r").cited).toEqual(["c1", "c2"]);
  // a revision keeps the facts it does not set again, as it keeps its sections
  const next = new DraftWork(p);
  expect(next.facts).toEqual({ verdict: "benign", window: { from: "2026-11-17T01:00:00.000Z", to: "2026-11-17T02:00:00.000Z", cites: ["c2"] } });
});

test("a conformance report copies the compare card's items verbatim, cited by the card, then the stated ones, sorted as compare sorts", () => {
  const basis = reportBasis({ id: "c1", columns: COLUMNS, rows: ROWS }, { rules: RULES }, "health");
  expect(basis.coverage).toEqual({ checked: 1, in_scope: 3 });
  expect(basis.method).toBe("compare: gap, duplicate");
  const w = new DraftWork(null, null, [], basis);
  expect(w.kind).toBe("conformance-report");
  w.setFinding(f("a", ["c1"]), null);
  w.addItem({ entity: "dhcp", cause: "random-mac", check: "one MAC per device", expected: "", observed: "a new MAC each day", verdict: "deviate", basis: "stated", interval: null, amount: null, cites: ["c2"] });
  const p = buildProduct(w, facts(REPORT_CARDS));
  expect(p).toMatchObject({ kind: "conformance-report", variant: "health", coverage: { checked: 1, in_scope: 3 }, method: "compare: gap, duplicate" });
  expect(p.items!.map((i) => `${i.entity}|${i.cause}|${i.basis}`)).toEqual(["dhcp|random-mac|stated", "dns|duplicate|declared", "proxy|gap|measured", "wifi|other|measured"]);
  expect(p.items![2]).toEqual({
    entity: "proxy", cause: "gap", check: "gap on p", expected: "rows each hour", observed: "no row for 6 hours", verdict: "deviate", basis: "measured",
    interval: { from: "2026-11-19T06:00:00.000Z", to: "2026-11-19T12:00:00.000Z" }, amount: { value: 6, unit: "hours" }, cites: ["c2", "c1"],
  });
  // an item compare made with no citation cites the compare card itself
  expect(p.items![1]!.cites).toEqual(["c1"]);
  expect(p.items![3]!.cites).toEqual(["c1"]);
  expect(envelopeProblem(p)).toBeNull();
  // the compare card's marking is a floor
  expect(p.marking).toBe("TLP:AMBER");
  expect(draftOf(p, 1, analyst, "r").cited).toEqual(["c1", "c2"]);
  // the code's items are the card's, whatever is stated: the basis holds copies a caller cannot reach into
  basis.items[0]!.observed = "edited";
  expect(buildProduct(w, facts(REPORT_CARDS)).items![1]!.observed).toBe("12 rows twice");
});

test("a report's variant defaults to coverage, and a stated item is refused on a measured key with another verdict or past ITEMS_MAX", () => {
  const w = new DraftWork(null, null, [], reportBasis({ id: "c1", columns: COLUMNS, rows: ROWS }, { rules: RULES }));
  expect(w.report!.variant).toBe("coverage");
  const stated = (entity: string, cause: CrItem["cause"], verdict: CrItem["verdict"] = "deviate"): CrItem =>
    ({ entity, cause, check: "c", expected: "", observed: "o", verdict, basis: "stated", interval: null, amount: null, cites: ["c2"] });
  expect(() => w.addItem(stated("Wifi", "other", "deviate"))).toThrow("a measured item holds wifi|other with the verdict unknown");
  expect(() => w.addItem(stated("proxy", "gap", "unknown"))).toThrow(ToolError);
  w.addItem(stated("proxy", "gap", "deviate"));
  for (let i = w.stated.length + ROWS.length; i < ITEMS_MAX; i++) w.addItem(stated(`host-${i}`, "partial"));
  expect(() => w.addItem(stated("one-more", "partial"))).toThrow(`a conformance report holds at most ${ITEMS_MAX} items`);
});

// ---------- slice 17: the decision record ----------
const GATE: DecisionBasis = {
  variant: "risk", authority_ref: "security-manager, leader",
  options: [{ id: "accept", title: "Accept the risk", conditions: "none", expiry: "required" }, { id: "mitigate", title: "Mitigate it", conditions: "required", expiry: "none" }],
};
const stated = (id: string): CardState => ({ ...live(id, null, "TLP:GREEN"), person: { basis: "told", detail: "the risk register", about: [], answers: null } } as unknown as CardState);
const DR_CARDS = { c1: live("c1", "dns", "TLP:GREEN"), c2: stated("c2"), c3: stated("c3"), c10: stated("c10") };
const HASHES: Record<string, string> = { c2: "2".repeat(64), c3: "3".repeat(64), c10: "a".repeat(64) };
const proposal = (over: Partial<OptionsProposal> = {}): OptionsProposal => ({
  options: [{ id: "accept", title: "Accept the risk", analysis: "cheap", cites: ["c10"] }, { id: "mitigate", title: "Mitigate it", analysis: "safer", cites: ["c1"] }],
  recommendation: "mitigate", cites: ["c3"], ...over,
});
const drFacts = (extra: Partial<Parameters<typeof buildProduct>[1]> = {}) => facts(DR_CARDS, { cardHash: (id) => HASHES[id] ?? null, ...extra });

test("a decision record's product: the gate's options as analysed, the recommendation, each cited statement with its card's sha256, and the authority", () => {
  const w = new DraftWork(null, null, [], null, GATE);
  expect(w.kind).toBe("decision-record");
  w.setFinding(f("a", ["c1", "c2"]), null);
  w.setOptions(proposal());
  const p = buildProduct(w, drFacts());
  expect(p).toMatchObject({ kind: "decision-record", variant: "risk", recommendation: "mitigate", authority_ref: "security-manager, leader" });
  expect(p.options).toEqual(proposal().options);
  // every statement the draft cites, wherever it cites it, in card order; a result card is not a statement
  expect(p.package).toEqual([{ card: "c2", sha256: HASHES.c2 }, { card: "c3", sha256: HASHES.c3 }, { card: "c10", sha256: HASHES.c10 }]);
  expect(Object.hasOwn(p, "risk")).toBe(false);
  for (const k of ["decision", "conditions", "expiry", "signed_by", "verdict", "items"]) expect(Object.hasOwn(p, k)).toBe(false);
  expect(envelopeProblem(p)).toBeNull();
  expect(draftOf(p, 1, analyst, "r").cited).toEqual(["c1", "c2", "c3", "c10"]);
});

test("a decision record's risks are in it only when proposed, and the latest proposal wins", () => {
  const w = new DraftWork(null, null, [], null, GATE);
  w.setFinding(f("a", ["c2"]), null);
  w.setOptions(proposal({ recommendation: "accept", risk: [{ id: "r1", statement: "s", likelihood: "likely", impact: "high", cites: ["c2"] }] }));
  w.setOptions(proposal());
  expect(Object.hasOwn(buildProduct(w, drFacts()), "risk")).toBe(false);
  w.setOptions(proposal({ risk: [{ id: "r1", statement: "s", likelihood: "likely", impact: "high", cites: ["c2"] }] }));
  const p = buildProduct(w, drFacts());
  expect(p.recommendation).toBe("mitigate");
  expect(p.risk).toEqual([{ id: "r1", statement: "s", likelihood: "likely", impact: "high", cites: ["c2"] }]);
  // a revision starts from the options, recommendation and risks of the one before, as it does from its sections
  const next = new DraftWork(p, null, [], null, GATE);
  expect(next.proposal).toEqual({ options: p.options!, recommendation: "mitigate", risk: p.risk!, cites: [] });
});

test("options are a decision record's: refused in an assessment and a report, and refused unless they are the gate's, in order, with a recommendation among them", () => {
  expect(() => new DraftWork(null).setOptions(proposal())).toThrow("this draft is not a decision record: propose_options analyses a decision gate's options");
  const w = new DraftWork(null, null, [], null, GATE);
  expect(() => w.setOptions(proposal({ options: [...proposal().options].reverse() }))).toThrow(`the options are the gate's, in its order: accept ("Accept the risk"), mitigate ("Mitigate it")`);
  expect(() => w.setOptions(proposal({ recommendation: "avoid" }))).toThrow("the recommendation is one of the gate's options: accept, mitigate");
  expect(w.proposal).toBeNull();
  expect(() => w.setFacts({ verdict: "benign" }, ["c1"])).toThrow("this draft is a decision record: analyse its options with propose_options, not facts");
});

test("a decision record with no options proposed, or a package card whose hash is unknown, is not built", () => {
  const w = new DraftWork(null, null, [], null, GATE);
  w.setFinding(f("a", ["c2"]), null);
  expect(lackingOf(w)).toContain("options");
  expect(forcedProposal(["options"])).toEqual({ tool: "propose_options" });
  expect(() => buildProduct(w, drFacts())).toThrow("the decision record has no options yet: analyse them with propose_options");
  w.setOptions(proposal());
  expect(lackingOf(w)).not.toContain("options");
  expect(() => buildProduct(w, drFacts({ cardHash: () => null }))).toThrow("statement c2 has no recorded card.created to hash");
  // an assessment never lacks options
  expect(lackingOf(new DraftWork(null))).not.toContain("options");
});

// ---------- slice 18: a triage note's draft ----------
const TN_BASIS: TriageBasis = {
  alerts: ["1700000000.000001", "1700000000.000002"],
  routes: { "close": [], "detection-engineering": ["soc-analyst", "infrastructure-engineer"], "investigation": ["soc-analyst"], "incident-response": ["incident-commander"], "insider-inquiry": ["insider-threat-analyst"], "merge": [], "hold": ["soc-analyst"] },
};
const triaging = (): DraftWork => new DraftWork(null, null, [], null, null, TN_BASIS);
const FP: DispositionProposal = { disposition: "fp", route: "detection-engineering", cause: { text: "a package build", cites: ["c1"] } };
const ESCALATE: DispositionProposal = {
  disposition: "tp-escalate", route: "incident-response", entities: [{ role: "affected", type: "host", value: "ws-0001", cites: ["c1"] }],
};
const TN_CARDS = { c1: live("c1", "dns", "TLP:GREEN"), c2: live("c2", "assets", "TLP:AMBER") };
const tnCards = { card: (id: string) => (id in TN_CARDS ? { live: true, statement: false, sha256: "a".repeat(64) } : null) };

test("a draft for a triage note is of that kind, lacks its disposition until proposed, and is forced to propose one", () => {
  const w = triaging();
  expect(w.kind).toBe("triage-note");
  expect(lackingOf(w)).toContain("disposition");
  expect(forcedProposal(["disposition"])).toEqual({ tool: "propose_disposition" });
  w.setDisposition(FP, tnCards);
  expect(lackingOf(w)).not.toContain("disposition");
  // an assessment never lacks one
  expect(lackingOf(new DraftWork(null))).not.toContain("disposition");
});

test("a disposition is refused outside a triage note, for a route its disposition does not take, without a cause where one is needed, and for a dead cite", () => {
  expect(() => new DraftWork(null).setDisposition(FP, null)).toThrow("this draft is not a triage note: propose_disposition disposes the alerts of a triage case");
  const w = triaging();
  expect(() => w.setDisposition({ ...FP, route: "investigation" }, tnCards)).toThrow("a triage note's route for fp is one of close, detection-engineering");
  expect(() => w.setDisposition({ disposition: "fp", route: "close" }, tnCards)).toThrow("a triage note for fp needs a cause");
  expect(() => w.setDisposition({ ...FP, cause: { text: "x", cites: ["c9"] } }, tnCards)).toThrow("the cause cites c9, which is not a live card");
  expect(() => w.setDisposition({ disposition: "tp-escalate", route: "investigation" }, tnCards)).toThrow("a triage note for tp-escalate names at least one affected or actor entity");
  expect(() => w.setDisposition({ ...FP, duplicate_of: "q-20260101-0001" }, tnCards)).toThrow("a triage note's duplicate_of is for a duplicate only");
  expect(w.disposition).toBeNull();
  // facts are an assessment's
  expect(() => w.setFacts({ verdict: "benign" }, ["c1"])).toThrow("this draft is a triage note: give its disposition with propose_disposition, not facts");
});

test("a triage note's product: the disposition and route as proposed, the alerts and the route's seat kinds from code, and no verdict or window", () => {
  const w = triaging();
  w.setFinding(f("a", ["c1"]), null);
  w.setDisposition(FP, tnCards);
  const p = buildProduct(w, facts(TN_CARDS));
  expect(p).toMatchObject({
    kind: "triage-note", variant: "alert", disposition: "fp", route: "detection-engineering",
    route_seats: ["soc-analyst", "infrastructure-engineer"], alerts: ["1700000000.000001", "1700000000.000002"], cause: { text: "a package build", cites: ["c1"] },
  });
  for (const k of ["verdict", "window", "items", "options", "duplicate_of", "entities"]) expect(Object.hasOwn(p, k)).toBe(false);
  expect(envelopeProblem(p, null, tnCards)).toBeNull();
  // code's, not the model's: copies, so a later change to the basis does not move the product
  expect(p.alerts).not.toBe(TN_BASIS.alerts);
  expect(draftOf(p, 1, analyst, "r").cited).toEqual(["c1"]);
  // a route that reaches no seat, and one that reaches one
  const close = triaging();
  close.setFinding(f("a", ["c1"]), null);
  close.setDisposition({ ...FP, route: "close" }, tnCards);
  expect(buildProduct(close, facts(TN_CARDS)).route_seats).toEqual([]);
  const ir = triaging();
  ir.setFinding(f("a", ["c1"]), null);
  ir.setDisposition(ESCALATE, tnCards);
  const q = buildProduct(ir, facts(TN_CARDS));
  expect(q).toMatchObject({ disposition: "tp-escalate", route: "incident-response", route_seats: ["incident-commander"], entities: [{ role: "affected", type: "host", value: "ws-0001" }] });
  expect(Object.hasOwn(q, "cause")).toBe(false);
});

test("a triage note's marking is at least its case's and the strictest card it cites, through the cause and the entities too", () => {
  const w = triaging();
  w.setFinding(f("a", ["c1"]), null);
  w.setDisposition({ ...FP, cause: { text: "a package build", cites: ["c2"] } }, tnCards);
  expect(buildProduct(w, facts(TN_CARDS)).marking).toBe("TLP:AMBER");
  expect(buildProduct(w, facts(TN_CARDS, { case_marking: "TLP:RED" })).marking).toBe("TLP:RED");
  const u = triaging();
  u.setFinding(f("a", ["c1"]), null);
  u.setDisposition({ ...ESCALATE, entities: [{ role: "actor", type: "host", value: "ws-0001", cites: ["c2"] }] }, tnCards);
  expect(buildProduct(u, facts(TN_CARDS)).marking).toBe("TLP:AMBER");
  // the draft's cited list holds the cards the cause and entities cite
  expect(draftOf(buildProduct(u, facts(TN_CARDS)), 1, analyst, "r").cited).toEqual(["c1", "c2"]);
});

test("the latest disposition wins, a revision starts from the one before, and a card the cause cites that was discarded is not built", () => {
  const w = triaging();
  w.setFinding(f("a", ["c1"]), null);
  w.setDisposition(FP, tnCards);
  w.setDisposition({ ...FP, route: "close" }, tnCards);
  const p = buildProduct(w, facts(TN_CARDS));
  expect(p.route).toBe("close");
  const next = new DraftWork(p, null, [], null, null, TN_BASIS);
  expect(next.disposition).toEqual({ disposition: "fp", route: "close", cause: { text: "a package build", cites: ["c1"] } });
  expect(lackingOf(next)).not.toContain("disposition");
  const discarded = { c1: { ...live("c1", "dns", "TLP:GREEN"), place: "discarded" } as unknown as CardState, c2: TN_CARDS.c2 };
  const d = triaging();
  d.setFinding(f("a", ["c2"]), null);
  d.setDisposition(FP, tnCards);
  expect(() => buildProduct(d, facts(discarded))).toThrow("the cause cites card c1, which was discarded");
  // a draft with no disposition proposed is not built
  expect(() => buildProduct(triaging(), facts(TN_CARDS))).toThrow("the triage note has no disposition yet: propose it with propose_disposition");
});

// ---------- slice 19: an action request's and an after-action's draft ----------
const HB_CARDS = { c1: live("c1", "dns", "TLP:GREEN"), c2: live("c2", "assets", "TLP:AMBER") };
const hbCards = { card: (id: string) => (id in HB_CARDS ? { live: true, statement: false, sha256: "a".repeat(64) } : null) };
const requestWork = (): DraftWork => new DraftWork(null, null, [], null, null, null, { kind: "action-request", owners: null });
const lookWork = (owners: ReadonlySet<string> | null = null): DraftWork => new DraftWork(null, null, [], null, null, null, { kind: "after-action", owners });

test("an action request's product holds its fields as proposed, takes the strictest cited marking, and a revision starts from it", () => {
  const w = requestWork();
  w.setFinding(f("a"), null);
  w.setHandoff({
    kind: "action-request", variant: "block", changes: [{ target: "198.51.100.7", action: "block egress", reason: "beacon" }], fix_by: "2026-12-15", rollback: "remove the rule",
    verify_plan: "check the log", affected: [{ role: "affected", type: "host", value: "ws-0001", cites: ["c2"] }], backtest: "last week's logs",
  }, hbCards);
  const p = buildProduct(w, facts(HB_CARDS));
  expect(p).toMatchObject({ kind: "action-request", variant: "block", fix_by: "2026-12-15", rollback: "remove the rule", verify_plan: "check the log", backtest: "last week's logs", marking: "TLP:AMBER" });
  expect(p.changes).toEqual([{ target: "198.51.100.7", action: "block egress", reason: "beacon" }]);
  for (const k of ["verdict", "window", "items", "disposition", "objectives", "entities"]) expect(Object.hasOwn(p, k)).toBe(false);
  expect(envelopeProblem(p, null, hbCards)).toBeNull();
  expect(draftOf(p, 1, analyst, "r").cited).toEqual(["c1", "c2"]);
  const next = new DraftWork(p, null, [], null, null, null, { kind: "action-request", owners: null });
  expect(next.handoffProposal).toMatchObject({ kind: "action-request", variant: "block", fix_by: "2026-12-15" });
  expect(() => buildProduct(requestWork(), facts(HB_CARDS))).toThrow("the action request has no changes yet");
});

test("an after-action's product holds its objectives, what went well and its changes; an owner outside the seat kinds is refused", () => {
  const w = lookWork(new Set(["detection-engineer"]));
  w.setFinding(f("a"), null);
  expect(() => w.setHandoff({ kind: "after-action", variant: "incident", objectives: ["o"], went_well: [], to_change: [{ type: "lesson", summary: "s", owner: "nobody", cites: ["c1"] }] }, hbCards)).toThrow("is not a seat kind of the roles index");
  w.setHandoff({ kind: "after-action", variant: "incident", objectives: ["o"], went_well: ["w"], to_change: [{ type: "detection", summary: "s", owner: "detection-engineer", cites: ["c1", "c2"] }] }, hbCards);
  const p = buildProduct(w, facts(HB_CARDS));
  expect(p).toMatchObject({ kind: "after-action", variant: "incident", objectives: ["o"], went_well: ["w"], marking: "TLP:AMBER" });
  expect(p.to_change).toEqual([{ type: "detection", summary: "s", owner: "detection-engineer", cites: ["c1", "c2"] }]);
  expect(envelopeProblem(p, null, hbCards)).toBeNull();
  expect(() => buildProduct(lookWork(), facts(HB_CARDS))).toThrow("the after-action has no objectives yet");
});

test("a triage note's unit (0.25.0) is the analyst's: it reaches the product, is carried to the next draft, whatever its disposition, and is refused when it is not an id", () => {
  const w = triaging();
  w.setFinding(f("a", ["c1"]), null);
  w.setDisposition({ ...ESCALATE, unit: "unit-b" }, tnCards);
  const p = buildProduct(w, facts(TN_CARDS));
  expect(p.unit).toBe("unit-b");
  expect(envelopeProblem(p, null, tnCards)).toBeNull();
  const next = new DraftWork(p, null, [], null, null, TN_BASIS);
  expect(next.disposition).toMatchObject({ unit: "unit-b" });
  const closed = triaging();
  closed.setDisposition({ ...FP, unit: "unit-b" }, tnCards);
  expect(closed.disposition).toMatchObject({ unit: "unit-b" });
  expect(() => triaging().setDisposition({ ...FP, unit: "Unit B" }, tnCards)).toThrow("a triage note's unit is an id");
  const plain = triaging();
  plain.setFinding(f("a", ["c1"]), null);
  plain.setDisposition(ESCALATE, tnCards);
  expect(Object.hasOwn(buildProduct(plain, facts(TN_CARDS)), "unit")).toBe(false);
});

// ---- Slice 23: compartment labels on a product

const labelled = (id: string, labels: string[] | undefined): CardState => ({ ...card(id, "dns", "TLP:GREEN"), ...(labels === undefined ? {} : { compartments: labels }) } as unknown as CardState);

test("a product carries at least the case's labels, the cited cards' and the previous draft's, sorted and each once; with none it holds no key", () => {
  const w = new DraftWork(null);
  w.setFinding(f("a", ["c1"]), null);
  const cards = { c1: labelled("c1", ["privileged-legal"]), c2: labelled("c2", ["exercise"]) };
  const p = buildProduct(w, facts(cards, { case_compartments: ["insider"] }));
  expect(p.compartments).toEqual(["insider", "privileged-legal"]);
  // an uncited card adds nothing; none at all is exactly the old product
  expect(buildProduct(w, facts(cards)).compartments).toEqual(["privileged-legal"]);
  const none = buildProduct(new DraftWork(null), facts({ c1: labelled("c1", undefined) }));
  expect(Object.keys(none)).not.toContain("compartments");
  // the next revision never loses what the previous carried
  const next = buildProduct(new DraftWork(p), facts({ c1: labelled("c1", undefined) }));
  expect(next.compartments).toEqual(["insider", "privileged-legal"]);
  expect(envelopeProblem(p)).toBeNull();
});
