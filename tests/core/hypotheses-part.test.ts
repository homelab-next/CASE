// CTI flow, task 2: an assessment may carry a `hypotheses` part (and an ACH `matrix`) comparing the accepted plan's hypotheses with its own findings and cards. envelopeProblem judges it by the one
// shared function (src/core/hypotheses.ts): every accepted-plan hypothesis exactly once, spelt exactly; a finding of the draft; a live card of this case; a refuted verdict cites a card; a supported and a
// refuted hypothesis over the same findings need an open one. A product without the part is judged as it was.
import { expect, test } from "bun:test";
import { envelopeProblem } from "../../src/core/envelope";
import type { Product } from "../../src/core/types";

const finding = (id: string) => ({ id, statement: "s", likelihood: "likely", confidence: "low" as const, confidence_basis: "b", cites: ["c1"], assumptions: [], reasoning: "r" });
const base = (extra: Record<string, unknown> = {}): Product => ({
  objective: "o", question: "q", marking: "TLP:GREEN", summary: "s", key_findings: [finding("f1"), finding("f2")], gaps_and_limits: "", alternatives: "", assessment: "", sources: [], assumptions: [], change: "", ...extra,
} as unknown as Product);
const comparison = (id: string, over: Record<string, unknown> = {}) => ({ id, verdict: "supported", finding_ids: ["f1"], cites: ["c1"], ...over });
const CARDS = { card: (id: string) => (/^c\d+$/.test(id) ? { live: id !== "c99", statement: false, sha256: "" } : null) };
const PLAN = ["H1", "H2"];
const problem = (p: Product, ids: readonly string[] | null = PLAN): string | null => envelopeProblem(p, null, CARDS, null, ids);

test("a product without the part is unchanged where the plan states no hypotheses", () => {
  expect(problem(base(), null)).toBeNull();
  expect(envelopeProblem(base())).toBeNull();
  // but a plan that states hypotheses wants them compared: a draft that omits the part is refused, and a plan with none wants none
  expect(problem(base())).toBe("the accepted plan states hypotheses (H1, H2), and this draft compares none: compare each once");
  expect(problem(base(), [])).toBeNull();
  expect(envelopeProblem(base({ kind: "triage-note" }), null, CARDS, null, PLAN)).not.toBe("the accepted plan states hypotheses (H1, H2), and this draft compares none: compare each once");
});

test("every accepted-plan hypothesis appears exactly once: both compared is accepted; one left out is refused with its sentence", () => {
  expect(problem(base({ hypotheses: [comparison("H1"), comparison("H2", { verdict: "open", finding_ids: [], cites: [] })] }))).toBeNull();
  expect(problem(base({ hypotheses: [comparison("H1")] }))).toBe("the accepted plan's hypothesis H2 is not compared: each appears exactly once");
});

test("an invented id, a duplicate and a different spelling are each refused", () => {
  const open = comparison("H2", { verdict: "open", finding_ids: [], cites: [] });
  expect(problem(base({ hypotheses: [comparison("H1"), open, comparison("H3")] }))).toBe('hypothesis "H3" is not one the accepted plan held (H1, H2)');
  expect(problem(base({ hypotheses: [comparison("H1"), comparison("H1"), open] }))).toBe('hypothesis "H1" is compared twice: each appears exactly once');
  for (const bad of ["h1", "H1 ", "H01", "H 1", "1"]) {
    expect(problem(base({ hypotheses: [comparison(bad), open] }))).toBe(`a hypothesis id must be one of H1, H2, H3, H4, H5, H6 exactly as spelt, not ${JSON.stringify(bad)}`);
  }
});

test("a finding_ids entry that is not a finding of this draft is refused", () => {
  const open = comparison("H2", { verdict: "open", finding_ids: [], cites: [] });
  expect(problem(base({ hypotheses: [comparison("H1", { finding_ids: ["f1", "f9"] }), open] }))).toBe("hypothesis H1 names the finding f9, which is not a finding of this draft");
  expect(problem(base({ hypotheses: [comparison("H1", { finding_ids: ["F1"] }), open] }))).toBe("hypothesis H1 names the finding F1, which is not a finding of this draft");
});

test("a cite that is discarded, in another case or absent is refused", () => {
  const open = comparison("H2", { verdict: "open", finding_ids: [], cites: [] });
  expect(problem(base({ hypotheses: [comparison("H1", { cites: ["c99"] }), open] }))).toBe("hypothesis H1 cites c99, which was discarded");
  expect(problem(base({ hypotheses: [comparison("H1", { cites: ["x1"] }), open] }))).toBe("hypothesis H1 cites x1, which is not a card of this case");
  expect(problem(base({ hypotheses: [comparison("H1", { cites: ["C1"] }), open] }))).toBe("hypothesis H1 cites C1, which is not a card of this case");
});

test("refuted with no cite is refused; refuted with a cite is accepted", () => {
  const open = comparison("H2", { verdict: "open", finding_ids: [], cites: [] });
  expect(problem(base({ hypotheses: [comparison("H1", { verdict: "refuted", cites: [] }), open] }))).toBe("hypothesis H1 is refuted and cites no card");
  expect(problem(base({ hypotheses: [comparison("H1", { verdict: "refuted", cites: ["c1"] }), open] }))).toBeNull();
});

test("supported and refuted over the same findings need an open hypothesis over them; with one, or over other findings, they stand", () => {
  const same = [comparison("H1", { verdict: "supported", finding_ids: ["f1", "f2"] }), comparison("H2", { verdict: "refuted", finding_ids: ["f2", "f1"], cites: ["c1"] })];
  expect(problem(base({ hypotheses: same }))).toBe("hypotheses H1 (supported) and H2 (refuted) rest on the same findings, and no open hypothesis states the doubt");
  const three = ["H1", "H2", "H3"];
  expect(problem(base({ hypotheses: [...same, comparison("H3", { verdict: "open", finding_ids: ["f1", "f2"], cites: [] })] }), three)).toBeNull();
  expect(problem(base({ hypotheses: [comparison("H1", { finding_ids: ["f1"] }), comparison("H2", { verdict: "refuted", finding_ids: ["f2"], cites: ["c1"] })] }))).toBeNull();
});

test("the shape: a verdict is exactly supported, refuted or open; no other key; every key; lists are lists; at most 6, at least 1; at most 24 findings and 24 cards each", () => {
  const open = comparison("H2", { verdict: "open", finding_ids: [], cites: [] });
  expect(problem(base({ hypotheses: [comparison("H1", { verdict: "Supported" }), open] }))).toBe('hypothesis H1\'s verdict is one of supported, refuted, open, not "Supported"');
  expect(problem(base({ hypotheses: [comparison("H1", { why: "x" }), open] }))).toBe('the comparison of H1 holds "why", which is no part of one (id, verdict, finding_ids, cites)');
  const { cites: _c, ...lacking } = comparison("H1");
  expect(problem(base({ hypotheses: [lacking, open] }))).toBe('the comparison of H1 lacks "cites"');
  expect(problem(base({ hypotheses: [comparison("H1", { cites: "c1" }), open] }))).toBe("hypothesis H1's cites must be a list of card ids");
  expect(problem(base({ hypotheses: "H1" }))).toBe("a product's hypotheses must be a list");
  expect(problem(base({ hypotheses: [] }))).toBe("a product that compares hypotheses compares at least one");
  const seven = ["H1", "H2", "H3", "H4", "H5", "H6", "H7"].map((i) => comparison(i, { verdict: "open", finding_ids: [], cites: [] }));
  expect(problem(base({ hypotheses: seven }), null)).toBe("a product compares at most 6 hypotheses, not 7");
  const cards = (n: number) => Array.from({ length: n }, (_, i) => `c${i + 1}`);
  expect(problem(base({ hypotheses: [comparison("H1", { cites: cards(24) }), open] }))).toBeNull();
  expect(problem(base({ hypotheses: [comparison("H1", { cites: cards(25) }), open] }))).toBe("hypothesis H1 names 25 cards; the most is 24");
  const findings = (n: number) => Array.from({ length: n }, (_, i) => `f${i + 1}`);
  const many = base({ key_findings: findings(25).map(finding) });
  expect(problem({ ...many, hypotheses: [comparison("H1", { finding_ids: findings(24) }), open] } as unknown as Product)).toBeNull();
  expect(problem({ ...many, hypotheses: [comparison("H1", { finding_ids: findings(25) }), open] } as unknown as Product)).toBe("hypothesis H1 names 25 findings; the most is 24");
  // six compared at once is the most, and each is accepted
  const six = ["H1", "H2", "H3", "H4", "H5", "H6"];
  expect(problem(base({ hypotheses: six.map((i) => comparison(i, { verdict: "open", finding_ids: [], cites: [] })) }), six)).toBeNull();
});

const six = ["H1", "H2", "H3", "H4", "H5", "H6"];
const sixOpen = () => six.map((i) => comparison(i, { verdict: "open", finding_ids: [], cites: [] }));
const row = (n: number, cell = "consistent") => Object.fromEntries(Array.from({ length: n }, (_, i) => [`c${i + 1}`, cell]));

test("the matrix: 6 rows of 24 cells is the most; a seventh row, a 25th cell, an unknown cell value and a row for an id the plan did not hold are refused", () => {
  const full = Object.fromEntries(six.map((i) => [i, row(24)]));
  expect(problem(base({ hypotheses: sixOpen(), matrix: full }), six)).toBeNull();
  expect(problem(base({ hypotheses: sixOpen(), matrix: { ...full, H7: row(1) } }), six)).toBe("the matrix has 7 rows; the most is 6");
  expect(problem(base({ hypotheses: sixOpen(), matrix: { ...full, H1: row(25) } }), six)).toBe("the matrix row H1 has 25 cells; the most is 24");
  expect(problem(base({ hypotheses: sixOpen(), matrix: { H1: row(1, "Consistent") } }), six)).toBe('the matrix cell H1 x c1 is "Consistent"; it is one of consistent, inconsistent, neutral');
  expect(problem(base({ hypotheses: sixOpen(), matrix: { H1: row(1, "") } }), six)).toBe('the matrix cell H1 x c1 is ""; it is one of consistent, inconsistent, neutral');
  // a row for an id the plan did not hold
  expect(problem(base({ hypotheses: [comparison("H1", { verdict: "open", finding_ids: [], cites: [] }), comparison("H2", { verdict: "open", finding_ids: [], cites: [] })], matrix: { H3: row(1) } }))).toBe("the matrix has a row for H3, which is not a hypothesis the accepted plan held (H1, H2)");
  expect(problem(base({ hypotheses: sixOpen(), matrix: { h1: row(1) } }), six)).toBe('a hypothesis id must be one of H1, H2, H3, H4, H5, H6 exactly as spelt, not "h1"');
  // a card that is discarded, absent
  expect(problem(base({ hypotheses: sixOpen(), matrix: { H1: { c99: "neutral" } } }), six)).toBe("the matrix cell H1 x c99 names a card that was discarded");
  expect(problem(base({ hypotheses: sixOpen(), matrix: { H1: { x1: "neutral" } } }), six)).toBe("the matrix cell H1 x x1 names a card that is not in this case");
  // shape: a matrix without the part, an empty one, a list
  expect(problem(base({ matrix: { H1: row(1) } }), null)).toBe("a product's matrix needs its hypotheses part");
  expect(problem(base({ hypotheses: sixOpen(), matrix: {} }), six)).toBe("a product's matrix holds at least one row");
  expect(problem(base({ hypotheses: sixOpen(), matrix: [] }), six)).toBe("a product's matrix must be a mapping of hypothesis ids to cards");
});

test("only an assessment holds the part: another kind of product that does is refused", () => {
  const triage = base({ kind: "triage-note", hypotheses: [comparison("H1")] });
  expect(envelopeProblem(triage)).toBe('a triage-note may not hold "hypotheses": it is an assessment\'s');
});
