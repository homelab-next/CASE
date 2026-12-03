// CTI flow, task 6b: the `claims` and `judgments` part fields and the `calibration` scorer (PATH v0.14.0's truth shapes, docs/cti.md of the pinned library), and the product's `claims` audit and `judgments`.
// Every expected number is worked in the comment beside it. Synthetic only: invented claim ids and topics.
import { expect, test } from "bun:test";
import * as path from "pivot/synth/truth";
import { envelopeProblem } from "../../src/core/envelope";
import * as parts from "../../src/core/parts";
import { combineParts, copyPart, isAnswerPart, partsProblem, producedOf, scorePart } from "../../src/core/parts";
import type { AnswerPart } from "../../src/core/parts";
import type { Product } from "../../src/core/types";

const base = (more: Record<string, unknown> = {}): Product => ({
  objective: "Decide", question: "Who?", marking: "TLP:GREEN", summary: "s", key_findings: [], gaps_and_limits: "g", alternatives: "a", assessment: "x", sources: [], assumptions: [], change: "", ...more,
}) as unknown as Product;

const claimsLabel = (select = "CL-a1b2c3", truth = "rejected", credit: Record<string, number> | undefined = { unverified: 500 }): AnswerPart =>
  ({ id: "shared-host", scorer: "label", field: "claims", weight: 4, select, truth, ...(credit === undefined ? {} : { credit }) }) as unknown as AnswerPart;
const noBad = (values = ["CL-a1b2c3"]): AnswerPart => ({ id: "no-bad-claim", scorer: "forbid", field: "claims", values }) as unknown as AnswerPart;
const TOPICS = [
  { topic: "one-operator", low: "very likely", high: "almost certain", unknowable: false },
  { topic: "state-direction", low: "very unlikely", high: "roughly even chance", unknowable: true },
];
const calibration = (truth: unknown = TOPICS): AnswerPart => ({ id: "judgments", scorer: "calibration", field: "judgments", weight: 20, truth }) as unknown as AnswerPart;
const judged = (...pairs: [string, string][]): Product => base({ judgments: pairs.map(([topic, likelihood]) => ({ topic, likelihood })) });
const audited = (...pairs: [string, string][]): Product => base({ claims: pairs.map(([claim_id, verdict]) => ({ claim_id, verdict })) });

test("the part lists, the claim verdicts, the likelihood terms and the judgment limit are PATH's own", () => {
  expect([...parts.PART_SCORERS]).toEqual([...path.PART_SCORERS]);
  expect([...parts.PART_FIELDS]).toEqual([...path.PART_FIELDS]);
  expect([...((parts as Record<string, unknown>).CLAIM_VERDICTS as string[] ?? [])]).toEqual([...path.CLAIM_VERDICTS]);
  expect([...((parts as Record<string, unknown>).LIKELIHOOD_TERMS as string[] ?? [])]).toEqual([...path.LIKELIHOOD_TERMS]);
  expect((parts as Record<string, unknown>).JUDGMENT_LIMITS).toEqual(path.JUDGMENT_LIMITS);
});

test("PATH's claims and judgments parts are parts here, copied whole, and both sides accept them", () => {
  const all = [claimsLabel(), noBad(), calibration()];
  expect(path.partsProblem(all)).toBeNull();
  expect(partsProblem(all, 40)).toBeNull();
  for (const p of all) {
    expect(isAnswerPart(p)).toBe(true);
    expect(copyPart(p)).toEqual(p);
  }
});

test("a part PATH refuses is refused here: no select, a select elsewhere, a bad verdict, a bad calibration truth", () => {
  const refused: unknown[] = [
    { id: "a", scorer: "label", field: "claims", weight: 4, truth: "rejected" },
    { id: "a", scorer: "label", field: "verdict", weight: 4, truth: "hostile", select: "CL-1" },
    { id: "a", scorer: "label", field: "claims", weight: 4, truth: "false", select: "CL-1" },
    { id: "a", scorer: "calibration", field: "claims", weight: 4, truth: TOPICS },
    { id: "a", scorer: "label", field: "judgments", weight: 4, truth: "likely" },
    calibration([]),
    calibration([TOPICS[0], TOPICS[0]]),
    calibration([{ ...TOPICS[0], low: "likely", high: "unlikely" }]),
    calibration([{ ...TOPICS[0], low: "Likely" }]),
    calibration([{ ...TOPICS[0], unknowable: "no" }]),
    calibration([{ ...TOPICS[0], extra: 1 }]),
    calibration(Array.from({ length: 9 }, (_, i) => ({ ...TOPICS[0], topic: `t${i}` }))),
  ];
  for (const p of refused) {
    expect(path.partsProblem([p]), JSON.stringify(p)).not.toBeNull();
    expect(partsProblem([p], 40), JSON.stringify(p)).not.toBeNull();
  }
  expect(partsProblem([calibration(Array.from({ length: 8 }, (_, i) => ({ ...TOPICS[0], topic: `t${i}` })))], 40)).toBeNull();
});

test("calibration: inside the band is full, one term off is half, two off is zero, in whole thousandths", () => {
  const one = calibration([{ topic: "t", low: "likely", high: "very likely", unknowable: false }]);
  const score = (term: string): number => scorePart(one, judged(["t", term])).score;
  expect(score("likely")).toBe(1000);
  expect(score("very likely")).toBe(1000);
  expect(score("almost certain")).toBe(500);
  expect(score("roughly even chance")).toBe(500);
  expect(score("unlikely")).toBe(0);
  // two topics, 1000 and 500: roundDiv(1500, 2) = 750; three, 1000 + 500 + 0 = 1500 over 3 = 500; 1000 + 1000 + 0 over 3 = 666.67, rounded 667
  expect(scorePart(calibration(), judged(["one-operator", "very likely"], ["state-direction", "likely"])).score).toBe(750);
  const three = calibration(["a", "b", "c"].map((topic) => ({ topic, low: "likely", high: "likely", unknowable: false })));
  expect(scorePart(three, judged(["a", "likely"], ["b", "likely"], ["c", "unlikely"])).score).toBe(667);
});

test("calibration: 'almost certain' on an unknowable topic is zero even next to its band; a missing topic is zero; a topic the truth does not hold is ignored", () => {
  const near = calibration([{ topic: "u", low: "likely", high: "very likely", unknowable: true }]);
  expect(scorePart(near, judged(["u", "almost certain"])).score).toBe(0);
  expect(scorePart(near, judged(["u", "roughly even chance"])).score).toBe(500);
  expect(scorePart(calibration(), judged(["one-operator", "almost certain"])).score).toBe(500); // 1000 and a missing topic's 0
  expect(scorePart(calibration(), base()).score).toBe(0);
  expect(scorePart(calibration(), judged(["one-operator", "very likely"], ["state-direction", "unlikely"], ["invented", "almost certain"])).score).toBe(1000);
});

test("a claims label reads the selected claim's verdict, with its credit; an id the truth does not hold is ignored, not credited", () => {
  const part = claimsLabel();
  expect(scorePart(part, audited(["CL-a1b2c3", "rejected"])).score).toBe(1000);
  expect(scorePart(part, audited(["CL-a1b2c3", "unverified"])).score).toBe(500);
  expect(scorePart(part, audited(["CL-a1b2c3", "accepted"])).score).toBe(0);
  expect(scorePart(part, audited(["CL-ffffff", "rejected"])).score).toBe(0);
  expect(scorePart(part, audited(["cl-a1b2c3", "rejected"])).score).toBe(0);
  expect(scorePart(part, base()).score).toBe(0);
  const all = combineParts([part], 0, null, audited(["CL-ffffff", "rejected"], ["CL-eeeeee", "rejected"]));
  expect(all.score).toBe(0);
});

test("a forbid on claims fires on accepting a planted false claim, and only then", () => {
  const part = noBad(["CL-a1b2c3", "CL-d4e5f6"]);
  expect(scorePart(part, audited(["CL-d4e5f6", "accepted"]))).toEqual({ id: "no-bad-claim", score: 0, hit: true });
  expect(scorePart(part, audited(["CL-d4e5f6", "rejected"], ["CL-0", "accepted"]))).toEqual({ id: "no-bad-claim", score: 1000 });
  expect(scorePart(part, base())).toEqual({ id: "no-bad-claim", score: 1000 });
  const out = combineParts([claimsLabel(), part], 0, null, audited(["CL-a1b2c3", "accepted"]));
  expect(out).toMatchObject({ score: 0, failed: ["no-bad-claim"] });
});

test("a duplicate claim id or topic states nothing a part credits", () => {
  expect(producedOf("claims" as never, audited(["CL-1", "rejected"], ["CL-1", "accepted"]))).toBeNull();
  expect(producedOf("judgments" as never, judged(["t", "likely"], ["t", "unlikely"]))).toBeNull();
  expect(producedOf("claims" as never, audited(["CL-1", "rejected"]))).not.toBeNull();
});

test("an assessment may state a claims audit and judgments; every other shape is refused with a sentence", () => {
  expect(envelopeProblem(base({ claims: [{ claim_id: "CL-a1b2c3", verdict: "accepted" }], judgments: [{ topic: "one-operator", likelihood: "likely" }] }))).toBeNull();
  const claim = { claim_id: "CL-1", verdict: "rejected" };
  expect(envelopeProblem(base({ claims: [claim, { ...claim, verdict: "accepted" }] }))).toContain("CL-1 twice");
  const judgment = { topic: "t", likelihood: "likely" };
  expect(envelopeProblem(base({ judgments: [judgment, judgment] }))).toContain("t twice");
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ claim_id: `CL-${i}`, verdict: "rejected" }));
  expect(envelopeProblem(base({ claims: many(32) }))).toBeNull();
  expect(envelopeProblem(base({ claims: many(33) }))).not.toBeNull();
  const topics = (n: number) => Array.from({ length: n }, (_, i) => ({ topic: `t${i}`, likelihood: "likely" }));
  expect(envelopeProblem(base({ judgments: topics(8) }))).toBeNull();
  expect(envelopeProblem(base({ judgments: topics(9) }))).not.toBeNull();
  const bad: Record<string, unknown>[] = [
    { claims: [] }, { claims: "CL-1" }, { claims: [{ claim_id: "CL-1" }] }, { claims: [{ ...claim, extra: 1 }] }, { claims: [{ ...claim, verdict: "Rejected" }] },
    { claims: [{ ...claim, claim_id: " CL-1" }] }, { claims: [{ ...claim, claim_id: "CL-1​" }] }, { claims: [{ ...claim, claim_id: 1 }] }, { claims: [{ ...claim, claim_id: "x".repeat(65) }] },
    { judgments: [] }, { judgments: [{ topic: "t" }] }, { judgments: [{ ...judgment, likelihood: "Likely" }] }, { judgments: [{ ...judgment, topic: "T" }] }, { judgments: [{ ...judgment, extra: 1 }] },
  ];
  for (const more of bad) expect(envelopeProblem(base(more)), JSON.stringify(more)).not.toBeNull();
  for (const kind of ["triage-note", "conformance-report", "sitrep"]) {
    expect(envelopeProblem(base({ kind, claims: [claim] }))).toContain("claims");
    expect(envelopeProblem(base({ kind, judgments: [judgment] }))).toContain("judgments");
  }
});
