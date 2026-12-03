// CTI flow, task 4: the senior analyst's checks, each run as the script a loop would run on a fixture draft. BLUF, banned phrases and section lengths are SAMPLE rules the owner replaces; the hypothesis comparison, the ACH matrix and read-before-cite
// are computed in code (src/core/senior.ts) and given to their script. A loop lists them in flow.checks; no other loop runs them.
import { beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import type { Json } from "../../src/core/canonical";
import { canonical } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { achProblems } from "../../src/core/senior";
import { flowProblem, flowSaveProblem } from "../../src/core/flow";
import { MARKINGS } from "../../src/core/types";
import type { Product } from "../../src/core/types";
import { loadRegistry } from "../../src/modules/registry-record";
import type { Registry } from "../../src/modules/registry";
import { runCheck } from "../../src/pipeline/checks";
import type { CheckInput } from "../../src/pipeline/checks";
import { loadChecks } from "../../src/pipeline/manifests";
import type { CheckManifest } from "../../src/pipeline/manifests";

const SAMPLE = join(import.meta.dir, "..", "..", "sample");
const FILES: [string, string, number][] = [["bluf", "12-bluf", 12], ["banned-phrases", "13-banned-phrases", 13], ["section-lengths", "14-section-lengths", 14], ["hypothesis-comparison", "15-hypothesis-comparison", 15], ["ach", "16-ach", 16], ["read-before-cite", "17-read-before-cite", 17]];
const manifest = (id: string): CheckManifest => { const [, file, order] = FILES.find((x) => x[0] === id)!; return { id, title: id, order, hash: "h", path: join(SAMPLE, "checks", `${file}.yaml`), script: `${file}.ts`, runner: "bun", timeout_ms: 10000, blocking: true }; };

const CLAIM = "We assess it is very likely that the address belongs to the managed laptop ws-17.";
const product = (over: Partial<Product> = {}): Product => ({
  objective: "o", question: "q", marking: "TLP:GREEN",
  summary: "The address belongs to the managed laptop ws-17. Two sources agree.",
  key_findings: [{ id: "f1", statement: CLAIM, likelihood: "very likely", confidence: "high", confidence_basis: "b", cites: ["c1"], assumptions: [], reasoning: "r" }],
  gaps_and_limits: "none", alternatives: "none", assessment: "a", sources: [], assumptions: [], change: "first", ...over,
});
const input = (p: Product, senior?: Record<string, string[]>): CheckInput => ({
  check: "", draft: { n: 1, hash: sha256Hex(canonical(p as unknown as Json)), product: p }, cards: {}, sources: {}, schema: {}, standard: {}, markings: [...MARKINGS], objective: null, question: "q", earlier: [],
  ...(senior === undefined ? {} : { senior: { hypotheses: [], ach: [], unread: [], ...senior } }),
});
const run = async (id: string, p: Product, senior?: Record<string, string[]>) => {
  const r = await runCheck(manifest(id), { ...input(p, senior), check: id });
  return { pass: r.pass, findings: r.findings.map((x) => [x.where, x.message]) };
};
const PASS = { pass: true, findings: [] };

let registry: Registry;
beforeAll(() => { registry = loadRegistry([{ path: SAMPLE, trusted: true, credentials: [] }]); });

test("the six checks are opt-in: the sample root still gives eleven checks to every loop, and the six apart", () => {
  const r = loadChecks(registry);
  expect(r.problems).toEqual([]);
  expect(r.checks).toHaveLength(11);
  expect(r.opt_in.map((c) => [c.id, c.order, c.blocking])).toEqual(FILES.map(([id, , order]) => [id, order, true]));
});

test("BLUF: the first sentence of summary holds at least half of the headline finding's claim words", async () => {
  expect(await run("bluf", product())).toEqual(PASS);
  const fail = (message: string) => ({ pass: false, findings: [["summary", message]] });
  expect(await run("bluf", product({ summary: "We looked at the proxy logs for a week. The address belongs to the managed laptop ws-17." })))
    .toEqual(fail("the first sentence does not state the headline judgment: it holds 0 of the 5 claim words of f1 and needs 3"));
  // three of five (address, belongs, laptop) passes; two does not
  expect(await run("bluf", product({ summary: "The address belongs to a laptop." }))).toEqual(PASS);
  expect(await run("bluf", product({ summary: "The address belongs elsewhere." }))).toEqual(fail("the first sentence does not state the headline judgment: it holds 2 of the 5 claim words of f1 and needs 3"));
  // an ASCII capital is folded; a lookalike letter (Cyrillic a, e) is a different word
  expect(await run("bluf", product({ summary: "ADDRESS BELONGS LAPTOP." }))).toEqual(PASS);
  expect(await run("bluf", product({ summary: "The аddress bеlongs to a lаptop." }))).toEqual(fail("the first sentence does not state the headline judgment: it holds 0 of the 5 claim words of f1 and needs 3"));
  expect(await run("bluf", product({ summary: "" }))).toEqual(fail("the summary is empty: it opens with the headline judgment"));
  expect(await run("bluf", product({ key_findings: [] }))).toEqual(PASS);
});

test("banned phrases: whole words, ASCII case folded, runs of white space read as one space, no unicode folding", async () => {
  const fail = (where: string, phrase: string) => ({ pass: false, findings: [[where, `the banned phrase "${phrase}" is used: say what the evidence supports`]] });
  expect(await run("banned-phrases", product())).toEqual(PASS);
  expect(await run("banned-phrases", product({ summary: "It Cannot Be Ruled Out." }))).toEqual(fail("summary", "cannot be ruled out"));
  expect(await run("banned-phrases", product({ assessment: "It may or\n   may not be." }))).toEqual(fail("assessment", "may or may not"));
  expect(await run("banned-phrases", product({ alternatives: "Arguably not." }))).toEqual(fail("alternatives", "arguably"));
  expect(await run("banned-phrases", product({ gaps_and_limits: "it seems partial" }))).toEqual(fail("gaps_and_limits", "it seems"));
  expect(await run("banned-phrases", product({ key_findings: [{ ...product().key_findings[0]!, statement: "We assess it is possible that it is possible that x." }] }))).toEqual(fail("f1", "it is possible that"));
  // part of a longer word, and a lookalike letter, are not the phrase
  expect(await run("banned-phrases", product({ summary: "Unarguably so; it seemsly; аrguably." }))).toEqual(PASS);
});

test("section length caps: at the cap passes, one over fails", async () => {
  for (const [field, cap] of [["summary", 600], ["assessment", 4000], ["alternatives", 1500], ["gaps_and_limits", 2000]] as const) {
    expect(await run("section-lengths", product({ [field]: "x".repeat(cap) }))).toEqual(PASS);
    expect(await run("section-lengths", product({ [field]: "x".repeat(cap + 1) }))).toEqual({ pass: false, findings: [[field, `${field} is ${cap + 1} characters; the most is ${cap}`]] });
  }
});

test("hypothesis comparison, ACH and read-before-cite: the script reports what code found, each with where, and passes when code found nothing", async () => {
  for (const [id, key, where] of [["hypothesis-comparison", "hypotheses", "hypotheses"], ["ach", "ach", "matrix"], ["read-before-cite", "unread", "cites"]] as const) {
    expect(await run(id, product(), {})).toEqual(PASS);
    expect(await run(id, product(), { [key]: ["first", "second"] })).toEqual({ pass: false, findings: [[where, "first"], [where, "second"]] });
    // with no facts at all (a loop that did not ask for them) the check cannot pass
    expect((await run(id, product())).pass).toBe(false);
  }
});

const hyp = (id: string, verdict: "supported" | "refuted" | "open", cites: string[] = ["c1"]) => ({ id, verdict, finding_ids: ["f1"], cites });
const matrixed = (alternatives: string, verdict: "supported" | "refuted" | "open", cells: { H1: number; H2: number }) => product({
  alternatives, hypotheses: [hyp("H1", verdict), hyp("H2", "open", ["c2", "c3"])],
  matrix: { H1: Object.fromEntries(["c1", "c2", "c3"].map((c, i) => [c, i < cells.H1 ? "inconsistent" : "consistent"])), H2: Object.fromEntries(["c1", "c2", "c3"].map((c, i) => [c, i < cells.H2 ? "inconsistent" : "neutral"])) },
} as Partial<Product>);

test("ACH: a supported verdict on the hypothesis with strictly the most inconsistencies needs alternatives that names it", () => {
  const SAY = "the matrix counts 2 inconsistent cards against H1, the most of any hypothesis, and it is marked supported: say why under alternatives, naming H1";
  expect(achProblems(matrixed("", "supported", { H1: 2, H2: 1 }))).toEqual([SAY]);
  expect(achProblems(matrixed("The other cards are older.", "supported", { H1: 2, H2: 1 }))).toEqual([SAY]);
  expect(achProblems(matrixed("h1 and H12 are odd.", "supported", { H1: 2, H2: 1 }))).toEqual([SAY]);
  expect(achProblems(matrixed("H1 stands: both conflicting cards are from a skewed clock.", "supported", { H1: 2, H2: 1 }))).toEqual([]);
  // not strictly the most, not supported, or no inconsistency at all
  expect(achProblems(matrixed("", "supported", { H1: 2, H2: 2 }))).toEqual([]);
  expect(achProblems(matrixed("", "open", { H1: 2, H2: 1 }))).toEqual([]);
  expect(achProblems(matrixed("", "supported", { H1: 0, H2: 0 }))).toEqual([]);
});

test("ACH: a matrix cell naming a card no finding or hypothesis cites is named", () => {
  const p = matrixed("", "open", { H1: 0, H2: 0 });
  p.matrix!.H1!.c9 = "neutral";
  expect(achProblems(p)).toEqual(["the matrix weighs c9, which no finding or hypothesis of this draft cites"]);
});

test("a flow lists its checks as ids, each once, and the improve loop may not change them", () => {
  expect(flowProblem({ checks: ["bluf", "ach"] }, ["a"], "a")).toEqual({ flow: { checks: ["bluf", "ach"] } });
  expect(flowProblem({ checks: ["bluf", "bluf"] }, ["a"], "a")).toBe(`the loop's flow.checks lists "bluf" twice`);
  expect(flowProblem({ checks: "bluf" }, ["a"], "a")).toBe("the loop's flow.checks must be a list of check ids");
  expect(flowProblem({ checks: [1] }, ["a"], "a")).toBe("the loop's flow.checks must be a list of check ids");
  expect(flowSaveProblem({ checks: ["bluf"] }, { checks: [] }, { personas: [], skills: [] })).toBe("a candidate changes the caps, personas and skills of a flow only (lower caps, fewer personas and skills): not its checks");
});
