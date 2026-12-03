// Named product sections (flow.sections): the declaration, the one shared rule for a product's sections, and the sources section code builds from the cited cards. Caps are held at the cap and one over.
import { expect, test } from "bun:test";
import { flowProblem, flowSaveProblem } from "../../src/core/flow";
import { productSectionsProblem, SECTION_CITES_MAX, SECTION_TEXT_MAX, sectionsDeclProblem, SECTIONS_MAX, sourcesCited, sourcesSection } from "../../src/core/sections";
import type { ProductSection, SectionCard, SectionsCtx, SectionsDecl } from "../../src/core/sections";
import { envelopeProblem } from "../../src/core/envelope";

const refusal = (raw: unknown): string => { const r = sectionsDeclProblem(raw); return typeof r === "string" ? r : "accepted"; };
const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `s${i}`);

test("a declaration: ids in lower snake case, each once, none in both lists, 16 in all and not 17", () => {
  expect(SECTIONS_MAX).toBe(16);
  expect(sectionsDeclProblem({ required: ["narrative", "sources"], optional: ["executive_summary"] })).toEqual({ sections: { required: ["narrative", "sources"], optional: ["executive_summary"] } });
  expect(sectionsDeclProblem({ optional: ["outlook"] })).toEqual({ sections: { required: [], optional: ["outlook"] } });
  expect(refusal({ required: ids(10), optional: ids(16).slice(10) })).toBe("accepted");
  expect(refusal({ required: ids(10), optional: ids(17).slice(10) })).toBe("the loop's flow.sections declares 17 ids; the most is 16");
  for (const bad of ["Narrative", "narrative ", "two-words", "_x", "x__y", "x_", "9x", "a".repeat(41)]) {
    expect(refusal({ required: [bad] })).toBe(`the loop's flow.sections.required names ${JSON.stringify(bad)}, which is not a section id: lower snake case, at most 40 characters`);
  }
  expect(refusal({ required: ["a".repeat(40)] })).toBe("accepted");
  expect(refusal({ required: ["narrative", "narrative"] })).toBe('the loop\'s flow.sections.required lists "narrative" twice');
  expect(refusal({ required: ["narrative"], optional: ["narrative"] })).toBe('the loop\'s flow.sections lists "narrative" as both required and optional');
  expect(refusal({ required: [], optional: [] })).toBe("the loop's flow.sections declares no section");
  expect(refusal({ required: ["narrative"], extra: [] })).toBe('the loop\'s flow.sections names "extra", which is no part of it (required, optional)');
  expect(refusal(["narrative"])).toBe("the loop's flow.sections must be a mapping of required and optional");
  expect(refusal({ required: "narrative" })).toBe("the loop's flow.sections.required must be a list of section ids");
  expect(refusal({ optional: [1] })).toBe("the loop's flow.sections.optional must be a list of section ids");
  expect(refusal({ optional: ["sources"] })).toBe("the loop's flow.sections.optional names \"sources\", which code builds from the cited cards: it can only be required");
});

test("the flow block holds the declaration to the same rule and needs an assemble stage", () => {
  const stage = (id: string) => ({ role: id, on_fail: null });
  const of = (sections: unknown, stages = ["frame", "assemble"]) => flowProblem({ sections }, stages, "frame", { stage });
  expect(of({ required: ["narrative"] })).toEqual({ flow: { sections: { required: ["narrative"], optional: [] } } });
  expect(of({ required: ["Narrative"] })).toContain("is not a section id");
  expect(of({ required: ["narrative"] }, ["frame"])).toBe("the loop's flow.sections needs an assemble stage, and the loop has none");
});

const DECL: SectionsDecl = { required: ["narrative", "sources"], optional: ["outlook", "ransomware"] };
const CARDS: Record<string, SectionCard> = { c1: { live: true, source: "dns", person: false }, c2: { live: true, source: "assets", person: false }, c3: { live: false, source: "dns", person: false }, c4: { live: true, source: null, person: true }, c10: { live: true, source: "dns", person: false }, c11: { live: true, source: null, person: false } };
const card = (id: string): SectionCard | null => (Object.hasOwn(CARDS, id) ? CARDS[id]! : null);
const CITED = ["c1", "c2"];
const SOURCES = (): ProductSection => ({ id: "sources", text: "- assets: [c2]\n- dns: [c1]", cites: ["c1", "c2"] });
const nar = (over: Partial<ProductSection> = {}): ProductSection => ({ id: "narrative", text: "what happened [c1]", cites: ["c1"], ...over });
const extra = (id: string): ProductSection => ({ id, text: "t", cites: [] });
const full = [nar(), SOURCES(), extra("outlook"), extra("ransomware")];
const why = (sections: unknown, more: Record<string, unknown> = {}, cited: readonly string[] = CITED, decl: SectionsDecl | null = DECL): string | null =>
  productSectionsProblem({ sections, ...more }, decl, { cited, card });

test("code builds the sources section from the cited cards: one line a source in order, the person's statements and derived cards named, nothing for no card", () => {
  expect(sourcesSection(["c2", "c1"], card)).toEqual(SOURCES());
  expect(sourcesSection(["c11", "c10", "c4", "c1", "c99"], card)).toEqual({
    id: "sources", text: "- dns: [c1], [c10]\n- the person's statements (not data from a source): [c4]\n- derived by the workbench: [c11]", cites: ["c1", "c4", "c10", "c11"],
  });
  expect(sourcesSection([], card)).toBeNull();
  expect(sourcesSection(["c99"], card)).toBeNull();
});

test("a product with every declared section in order is accepted; omitted optional ones must be recorded exactly", () => {
  expect(why(full)).toBeNull();
  expect(why([nar(), SOURCES()], { sections_omitted: ["outlook", "ransomware"] })).toBeNull();
  expect(why([nar(), SOURCES(), extra("ransomware")], { sections_omitted: ["outlook"] })).toBeNull();
  expect(why([nar(), SOURCES()])).toBe("the product records sections omitted (none) and the draft omits (outlook, ransomware)");
  expect(why([nar(), SOURCES()], { sections_omitted: ["outlook"] })).toBe("the product records sections omitted (outlook) and the draft omits (outlook, ransomware)");
  expect(why(full, { sections_omitted: [] })).toBe("a product records sections_omitted only when it omits one");
  expect(why(full, { sections_omitted: ["outlook"] })).toBe("the product records sections omitted (outlook) and the draft omits (none)");
});

test("what the rule refuses, each in a sentence", () => {
  expect(why([SOURCES()], { sections_omitted: ["outlook", "ransomware"] })).toBe("the loop requires the sections narrative, sources, and this draft lacks narrative");
  expect(why([], {})).toBe("the loop requires the sections narrative, sources, and this draft lacks narrative, sources");
  expect(why(undefined)).toBe("the loop requires the sections narrative, sources, and this draft lacks narrative, sources");
  expect(why("narrative")).toBe("a product's sections must be a list");
  expect(why(["narrative"])).toBe("a section must be a mapping of id, text and cites");
  expect(why([...full, extra("appendix")])).toBe('section "appendix" is not one this loop declares (narrative, sources, outlook, ransomware)');
  expect(why([nar({ id: "Narrative" })])).toBe('section "Narrative" is not one this loop declares (narrative, sources, outlook, ransomware)');
  expect(why([nar(), nar(), SOURCES()])).toBe('section "narrative" appears twice');
  expect(why([nar({ text: "" })])).toBe('section "narrative" has no text');
  expect(why([nar({ text: " \n\t " })])).toBe('section "narrative" has no text');
  expect(why([{ ...nar(), title: "x" }])).toBe('section "narrative" holds "title", which is no part of a section (id, text, cites)');
  expect(why([{ id: "narrative", text: "t" }])).toBe('section "narrative" lacks "cites"');
  expect(why([nar({ cites: "c1" as never })])).toBe('section "narrative"\'s cites must be a list of card ids');
  expect(why([nar({ cites: ["c99"] })])).toBe('section "narrative" cites c99, which is not a card of this case');
  expect(why([nar({ cites: ["c3"] })])).toBe('section "narrative" cites c3, which was discarded');
  expect(why([SOURCES(), nar()], { sections_omitted: ["outlook", "ransomware"] })).toBe("the product's sections are not in the declared order (narrative, sources, outlook, ransomware)");
});

test("a text of 4000 characters is taken and 4001 is not; 24 cites are taken and 25 are not", () => {
  expect([SECTION_TEXT_MAX, SECTION_CITES_MAX]).toEqual([4000, 24]);
  const rest = [SOURCES(), extra("outlook"), extra("ransomware")];
  expect(why([nar({ text: "x".repeat(4000) }), ...rest])).toBeNull();
  expect(why([nar({ text: "x".repeat(4001) }), ...rest])).toBe('section "narrative" is 4001 characters; the most is 4000');
  expect(why([nar({ cites: Array(24).fill("c1") }), ...rest])).toBeNull();
  expect(why([nar({ cites: Array(25).fill("c1") }), ...rest])).toBe('section "narrative" names 25 cards; the most is 24');
});

test("the sources section is the one code builds, a draft that cites nothing is refused, and a loop that declares none takes no sections", () => {
  expect(why([nar(), { id: "sources", text: "- a source the model typed", cites: ["c1", "c2"] }, extra("outlook"), extra("ransomware")])).toBe("the sources section is not the list code builds from the cards the product cites");
  expect(why([nar(), { ...SOURCES(), cites: ["c1"] }, extra("outlook"), extra("ransomware")])).toBe("the sources section is not the list code builds from the cards the product cites");
  expect(why([nar({ cites: [] })], { sections_omitted: ["outlook", "ransomware"] }, [])).toBe("the sources section lists the sources the product cites, and this draft cites no card");
  expect(why(full, {}, CITED, null)).toBe('this loop declares no sections, so a product may not hold "sections"');
  expect(productSectionsProblem({ sections_omitted: ["x"] }, null, { cited: [], card })).toBe('this loop declares no sections, so a product may not hold "sections_omitted"');
  expect(productSectionsProblem({}, null, { cited: [], card })).toBeNull();
});

test("a candidate may not change a loop's sections; the envelope takes them only on an assessment, as lists of the right types", () => {
  const base = { sections: { required: ["narrative"], optional: ["outlook"] } };
  expect(flowSaveProblem(base, { sections: { required: [], optional: ["outlook"] } }, { personas: [], skills: [] })).toContain("not its sections");
  const of = (x: Record<string, unknown>) => envelopeProblem(x as never);
  expect(of({ sections: [{ id: "narrative", text: "t", cites: [] }], sections_omitted: ["outlook"] })).toBeNull();
  expect(of({ sections: "x" })).toBe("a product's sections are a list of { id, text, cites }");
  expect(of({ sections: [{ id: "narrative", text: "t", cites: "c1" }] })).toBe("a product's sections are a list of { id, text, cites }");
  expect(of({ sections_omitted: [1] })).toBe("a product's sections_omitted is a list of section ids");
  expect(of({ kind: "triage-note", sections: [] })).toContain('may not hold "sections"');
});

const marked = (m: string) => (id: string): SectionCard | null => { const c = card(id); return c === null ? null : { ...c, marking: id === "c2" ? m : "TLP:GREEN" }; };
const base = (more: Record<string, unknown> = {}) => ({ sections: full, ...more });
const judged = (product: Record<string, unknown>, cited: readonly string[] = CITED, of: SectionsCtx["card"] = card): string | null => productSectionsProblem(product, DECL, { cited, card: of });
const finding = (more: Record<string, unknown>) => ({ id: "f1", statement: "s", confidence_basis: "b", reasoning: "r", assumptions: [], cites: ["c1"], ...more });

test("every card a section's text or a finding names must be a live card of the case, whether or not it is in cites", () => {
  const rest = [SOURCES(), extra("outlook"), extra("ransomware")];
  const with_ = (text: string) => base({ sections: [nar({ text, cites: [] }), ...rest] });
  expect(judged(with_("see [c9]"))).toBe('section "narrative" names c9, which is not a card of this case');
  expect(judged(with_("see [c3]"))).toBe('section "narrative" names c3, which was discarded');
  expect(judged(with_("see [c1], [c99]"))).toBe('section "narrative" names c99, which is not a card of this case');
  expect(judged(base({ summary: "as [c9] shows" }))).toBe("summary names c9, which is not a card of this case");
  expect(judged(base({ gaps_and_limits: "as [c3] shows" }))).toBe("gaps_and_limits names c3, which was discarded");
  for (const key of ["statement", "confidence_basis", "reasoning"]) expect(judged(base({ key_findings: [finding({ [key]: "see c9" })] }))).toBe("finding f1 names c9, which is not a card of this case");
  expect(judged(base({ key_findings: [finding({ assumptions: ["c3 holds"] })] }))).toBe("finding f1 names c3, which was discarded");
  expect(judged(base({ key_findings: [finding({ cites: ["c9"] })] }))).toBe("finding f1 cites c9, which is not a card of this case");
  expect(judged(base({ key_findings: [finding({ cites: ["c3"] })] }))).toBe("finding f1 cites c3, which was discarded");
  expect(sourcesCited({ key_findings: [finding({ statement: "see [c10]" })] })).toEqual(["c1", "c10"]);
});

test("the product is marked no lower than any card it cites or names", () => {
  expect(judged(base({ marking: "TLP:AMBER" }), CITED, marked("TLP:AMBER"))).toBeNull();
  expect(judged(base({ marking: "TLP:GREEN" }), CITED, marked("TLP:AMBER"))).toBe("the product is marked TLP:GREEN, which is less restrictive than c2 (TLP:AMBER)");
});

test("a text with no visible letter or digit is no text", () => {
  const rest = [SOURCES(), extra("outlook"), extra("ransomware")];
  for (const text of ["​", "​⁠﻿", "ㅤᅟ", "\u0007‎", "--- ...", "⠀"]) {
    expect(judged(base({ sections: [nar({ text, cites: [] }), ...rest] }))).toBe('section "narrative" has no text');
  }
  for (const text of ["​a", "7", "é"]) expect(judged(base({ sections: [nar({ text, cites: [] }), ...rest] }))).toBeNull();
});
