// Slice 16, Task 4: a known answer's parts, scored in code. Every expected number here is worked by hand in the comment beside it.
import { expect, test } from "bun:test";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { CrItem, Entity } from "../../src/core/envelope";
import { IOU_MIN, PARTS_MAX, iou, partsProblem, producedOf, scorePart } from "../../src/core/parts";
import type { AnswerPart } from "../../src/core/parts";
import { rescore, scoreOutput, scoreSheet } from "../../src/core/score";
import { fold } from "../../src/core/state";
import { readAnswers, readScoreSheet } from "../../src/core/state/improve";
import type { AnswerCopy, OutputScore, ProbeOutput } from "../../src/core/state/improve";
import type { Actor, Draft, ExpectedFinding, Finding, Marking, Payloads, Product } from "../../src/core/types";
import { EntryBuilder } from "../helpers/entries";

const SEVEN = ["remote", "very unlikely", "unlikely", "roughly even", "likely", "very likely", "almost certain"];
const marking: Marking = "TLP:GREEN";
const H = 3_600_000;
const T0 = Date.parse("2026-01-01T00:00:00.000Z");
const at = (ms: number): string => new Date(T0 + ms).toISOString();
const span = (from: number, to: number) => ({ from: at(from), to: at(to) });

const found = (id: string, statement: string): Finding => ({
  id, statement, likelihood: "likely", confidence: "moderate", confidence_basis: "two sources", cites: ["C1"], assumptions: [], reasoning: "seen in the logs",
});
const base = (findings: Finding[] = [found("F1", "the host beacons to the remote address")]): Product => ({
  objective: "Decide", question: "Is 192.0.2.10 beaconing?", marking, summary: "s", key_findings: findings, gaps_and_limits: "g",
  alternatives: "a", assessment: "x", sources: [], assumptions: [], change: "",
});
const entity = (role: Entity["role"], type: string, value: string): Entity => ({ role, type, value, cites: ["C1"] });
const assessment = (extra: Partial<Product> = {}, findings?: Finding[]): Product => ({ ...base(findings), ...extra });
const item = (entity: string, cause: CrItem["cause"], verdict: CrItem["verdict"], interval: { from: string; to: string } | null = null, amount: number | null = null): CrItem => ({
  entity, cause, check: "rule", expected: "e", observed: "o", verdict, basis: "measured", interval, amount: amount === null ? null : { value: amount, unit: "hours" }, cites: ["C1"],
});
const report = (items: CrItem[], coverage = { checked: 3, in_scope: 4 }): Product => ({
  ...base(), kind: "conformance-report", variant: "coverage", items, coverage, method: "profile and compare",
});
const drafted = (product: Product): ProbeOutput => ({
  format: 1, outcome: "drafted", reason: "", draft_hash: "d".repeat(64), product, stats: { lookups: 3, tokens: 900, model_calls: 2, stages: [] },
});
const incomplete: ProbeOutput = {
  format: 1, outcome: "incomplete", reason: "its run was stopped", draft_hash: null, product: null, stats: { lookups: 0, tokens: 0, model_calls: 0, stages: [] },
};
const claim: ExpectedFinding = { claim: "the host beacons to the remote address", likelihood: "likely", confidence: "moderate" };
const answer = (parts: AnswerPart[] | undefined, claims_weight?: number, findings: ExpectedFinding[] = [claim]): AnswerCopy => ({
  task: "T1", seq: 12, hash: "a".repeat(64), text: "The host beacons.", findings, marking,
  ...(parts === undefined ? {} : { parts, claims_weight: claims_weight ?? 50 }),
});
const probe = { probe: "base/T1", candidate: "base", task: "T1" };

const verdictPart = (truth = "hostile", credit?: Record<string, number>): AnswerPart =>
  ({ id: "verdict", scorer: "label", field: "verdict", weight: 30, truth, ...(credit === undefined ? {} : { credit }) }) as AnswerPart;
const actors = (extra: Partial<AnswerPart> = {}): AnswerPart =>
  ({ id: "entities", scorer: "set", field: "entities", weight: 10, role: "actor", truth: [{ key: "host:lp-3" }, { key: "ip:192.0.2.21" }, { key: "user:alice" }], ...extra }) as AnswerPart;
const windowPart = (slack_ms?: number): AnswerPart =>
  ({ id: "window", scorer: "interval", field: "window", weight: 10, truth: span(10 * H, 11 * H), ...(slack_ms === undefined ? {} : { slack_ms }) }) as AnswerPart;

// ---------- label ----------

test("a label scores 1000 when the product states the truth, its credit for another label, 0 for one with none, and 0 when it states none", () => {
  const part = verdictPart("benign", { undetermined: 250 });
  expect(scorePart(part, assessment({ verdict: "benign" }))).toEqual({ id: "verdict", score: 1000 });
  expect(scorePart(part, assessment({ verdict: "undetermined" }))).toEqual({ id: "verdict", score: 250 });
  expect(scorePart(part, assessment({ verdict: "hostile" }))).toEqual({ id: "verdict", score: 0 });
  expect(scorePart(part, assessment())).toEqual({ id: "verdict", score: 0 });
  // a part on a field of the other kind: the product states nothing there, so 0
  expect(scorePart(part, report([]))).toEqual({ id: "verdict", score: 0 });
});

// ---------- set ----------

const produced: Entity[] = [
  entity("actor", "Host", "LP-3 "), entity("actor", "ip", "192.0.2.21"), entity("actor", "ip", "192.0.2.21"),
  entity("affected", "user", "alice"), entity("actor", "host", "printer-9"), entity("actor", "host", "printer-10"),
];

test("a set of entities reads the role's entities only, keyed lower(type):lower(trim(value)), duplicates once", () => {
  expect(producedOf("entities", assessment({ entities: produced }), "actor")).toEqual({
    kind: "set", items: [{ key: "host:lp-3" }, { key: "ip:192.0.2.21" }, { key: "host:printer-9" }, { key: "host:printer-10" }],
  });
  // TP 2 (lp-3, 192.0.2.21), FN 1 (alice is affected, not an actor), FP 2 (printer-9, printer-10)
  // beta2 1: 1000·2·2 / (2·2 + 1·1 + 2) = 4000 / 7 = 571.43 → 571
  expect(scorePart(actors(), assessment({ entities: produced }))).toEqual({ id: "entities", score: 571 });
  // beta2 2: 1000·3·2 / (3·2 + 2·1 + 2) = 6000 / 10 = 600
  expect(scorePart(actors({ beta2: 2 } as Partial<AnswerPart>), assessment({ entities: produced }))).toEqual({ id: "entities", score: 600 });
  // beta2 4: 1000·5·2 / (5·2 + 4·1 + 2) = 10000 / 16 = 625
  expect(scorePart(actors({ beta2: 4 } as Partial<AnswerPart>), assessment({ entities: produced }))).toEqual({ id: "entities", score: 625 });
});

test("a set with both sides empty scores 1000; a product that states no entities scores 0", () => {
  const none = actors({ truth: [] } as Partial<AnswerPart>);
  expect(scorePart(none, assessment({ entities: [] }))).toEqual({ id: "entities", score: 1000 });
  expect(scorePart(none, assessment())).toEqual({ id: "entities", score: 0 });
  // a truth with nothing to find, and a product that finds one: TP 0, FP 1 → 0
  expect(scorePart(none, assessment({ entities: [entity("actor", "host", "x")] }))).toEqual({ id: "entities", score: 0 });
});

const gapPart = (truth: { key: string; interval?: { from: string; to: string } }[], extra: Record<string, unknown> = {}): AnswerPart =>
  ({ id: "items", scorer: "set", field: "items", weight: 60, truth, ...extra }) as AnswerPart;

test("a set of items with intervals pairs a key only at an IoU of iou_min or more: 499 is no pair, 500 is", () => {
  expect(IOU_MIN).toBe(500);
  const truth = [{ key: "proxy|gap", interval: span(0, 6 * H) }];
  // [0, 3 h) against [0, 6 h): 3/6 → 500, a pair: TP 1 → 1000
  expect(iou(span(0, 6 * H), span(0, 3 * H))).toBe(500);
  expect(scorePart(gapPart(truth), report([item("Proxy", "gap", "deviate", span(0, 3 * H), 6)]))).toEqual({ id: "items", score: 1000 });
  // [0, 10 774 800 ms) against [0, 21 600 000 ms): 1000·10774800 / 21600000 = 498.83 → 499, no pair: TP 0, FN 1, FP 1 → 0
  expect(iou(span(0, 6 * H), span(0, 10_774_800))).toBe(499);
  expect(scorePart(gapPart(truth), report([item("proxy", "gap", "deviate", span(0, 10_774_800))]))).toEqual({ id: "items", score: 0 });
  // a produced item with no interval is no pair for a truth item that has one
  expect(scorePart(gapPart(truth), report([item("proxy", "gap", "deviate")]))).toEqual({ id: "items", score: 0 });
  // a conform or unknown item states no deviation: it is not read
  expect(scorePart(gapPart(truth), report([item("proxy", "gap", "deviate", span(0, 6 * H)), item("flows", "coverage", "conform"), item("dhcp", "other", "unknown")])))
    .toEqual({ id: "items", score: 1000 });
  // iou_min 300: [1 h, 6 h) against [0, 3 h): overlap 2 h, union 6 h → 333, a pair
  expect(scorePart(gapPart([{ key: "proxy|gap", interval: span(H, 6 * H) }], { iou_min: 300 }), report([item("proxy", "gap", "deviate", span(0, 3 * H))])))
    .toEqual({ id: "items", score: 1000 });
});

test("a set pairs greedily: the highest weight first, then the earlier truth, then the earlier produced item, each used once", () => {
  // T0 a (no interval) pairs P0 and P1 at 1000 each; T1 a over [0, 6 h) pairs P0 only (IoU 1000). All three weigh 1000: the tie goes to T0
  // and P0, which leaves T1 nothing. TP 1, FN 1, FP 1 → 2000 / 4 = 500 (a matching that took T1–P0 first would score 1000).
  const truth = [{ key: "a|gap" }, { key: "a|gap", interval: span(0, 6 * H) }];
  expect(scorePart(gapPart(truth), report([item("a", "gap", "deviate", span(0, 6 * H)), item("a", "gap", "deviate")]))).toEqual({ id: "items", score: 500 });
  // weight before order: T0 over [0, 5 h) pairs P0 [0, 3 h) at 600 and P1 [0, 5 h) at 1000; T1 over [0, 2.4 h) pairs P0 at 2.4/3 → 800, and
  // P1 at 2.4/5 → 480, below 500: no pair. Highest first: T0–P1 (1000), then T1–P0 (800): TP 2 → 1000. (Taking T0's first pair, T0–P0,
  // would leave T1 nothing: 500.)
  const two = [{ key: "a|gap", interval: span(0, 5 * H) }, { key: "a|gap", interval: span(0, 8_640_000) }];
  expect(iou(span(0, 8_640_000), span(0, 5 * H))).toBe(480);
  expect(scorePart(gapPart(two), report([item("a", "gap", "deviate", span(0, 3 * H)), item("a", "gap", "deviate", span(0, 5 * H))]))).toEqual({ id: "items", score: 1000 });
  // the same produced item twice counts once: TP 1, FP 0 → 1000
  expect(scorePart(gapPart([{ key: "a|gap", interval: span(0, 6 * H) }]), report([item("a", "gap", "deviate", span(0, 6 * H)), item("a", "gap", "deviate", span(0, 6 * H))])))
    .toEqual({ id: "items", score: 1000 });
});

test("iou of two intervals: overlap over union, in thousandths; a zero union is 1000 for equal intervals and 0 otherwise", () => {
  expect(iou(span(0, 2 * H), span(H, 3 * H))).toBe(333); // 1 h over 3 h
  expect(iou(span(0, H), span(2 * H, 3 * H))).toBe(0);
  expect(iou(span(H, H), span(H, H))).toBe(1000);
  expect(iou(span(H, H), span(2 * H, 2 * H))).toBe(0);
});

// ---------- interval ----------

test("an interval scores its IoU with the truth, each end within slack taken as the truth's; a product with no window scores 0", () => {
  // [10:10, 11:20) against [10:00, 11:00): from is 10 min off (within 15), to 20 min off (not): [10:00, 11:20) → 60/80 = 750
  const off = assessment({ window: { ...span(10 * H + 600_000, 11 * H + 1_200_000), cites: ["C1"] } });
  expect(scorePart(windowPart(900_000), off)).toEqual({ id: "window", score: 750 });
  // with no slack: overlap 50 min, union 80 min → 625
  expect(scorePart(windowPart(), off)).toEqual({ id: "window", score: 625 });
  // both ends within slack: 1000
  expect(scorePart(windowPart(900_000), assessment({ window: { ...span(10 * H - 600_000, 11 * H - 300_000), cites: ["C1"] } }))).toEqual({ id: "window", score: 1000 });
  expect(scorePart(windowPart(900_000), assessment())).toEqual({ id: "window", score: 0 });
});

// ---------- metric ----------

test("a metric scores 1000 within its tolerance and 0 beyond it, or when the product has no value", () => {
  const gap = { id: "gap-hours", scorer: "metric", field: "items", weight: 10, truth: 6, tolerance: 1, select: "proxy|gap" } as AnswerPart;
  expect(scorePart(gap, report([item("proxy", "gap", "deviate", span(0, 7 * H), 7)]))).toEqual({ id: "gap-hours", score: 1000 });
  expect(scorePart(gap, report([item("proxy", "gap", "deviate", span(0, 5 * H), 5)]))).toEqual({ id: "gap-hours", score: 1000 });
  expect(scorePart(gap, report([item("proxy", "gap", "deviate", span(0, 8 * H), 8)]))).toEqual({ id: "gap-hours", score: 0 });
  expect(scorePart(gap, report([item("proxy", "gap", "deviate", span(0, 6 * H))]))).toEqual({ id: "gap-hours", score: 0 });
  expect(scorePart(gap, report([item("dns", "gap", "deviate", span(0, 6 * H), 6)]))).toEqual({ id: "gap-hours", score: 0 });
  // the item read is the first with the key that states an amount: a declared item with none (a note that gives no length) before the
  // measured one does not hide it
  expect(scorePart(gap, report([item("proxy", "gap", "deviate", span(0, 6 * H)), item("proxy", "gap", "deviate", span(0, 6 * H), 6)]))).toEqual({ id: "gap-hours", score: 1000 });
  expect(scorePart(gap, report([item("proxy", "gap", "deviate", span(0, 6 * H), 9), item("proxy", "gap", "deviate", span(0, 6 * H), 6)]))).toEqual({ id: "gap-hours", score: 0 });
  expect(scorePart(gap, assessment())).toEqual({ id: "gap-hours", score: 0 });
  // coverage in permille: 3 of 4 → 750; 2 of 3 → 666.67 → 667
  const cover = (truth: number, tolerance: number) => ({ id: "coverage", scorer: "metric", field: "coverage", weight: 10, truth, tolerance }) as AnswerPart;
  expect(producedOf("coverage", report([]))).toEqual({ kind: "number", value: 750 });
  expect(producedOf("coverage", report([], { checked: 2, in_scope: 3 }))).toEqual({ kind: "number", value: 667 });
  expect(scorePart(cover(750, 0), report([]))).toEqual({ id: "coverage", score: 1000 });
  expect(scorePart(cover(749, 0), report([]))).toEqual({ id: "coverage", score: 0 });
  expect(scorePart(cover(749, 1), report([]))).toEqual({ id: "coverage", score: 1000 });
});

test("a metric reads a measured amount before a declared one, and a declared before a stated one, wherever each sorts in the report", () => {
  const gap = { id: "gap-hours", scorer: "metric", field: "items", weight: 10, truth: 6, tolerance: 1, select: "proxy|gap" } as AnswerPart;
  const as = (basis: CrItem["basis"], it: CrItem): CrItem => ({ ...it, basis });
  // a stated item with no interval sorts first; its 6 hours do not take over the measured 9
  const stated = as("stated", item("proxy", "gap", "deviate", null, 6));
  const measured = item("proxy", "gap", "deviate", span(0, 9 * H), 9);
  const declared = as("declared", item("proxy", "gap", "deviate", span(0, 9 * H), 9));
  expect(scorePart(gap, report([stated, measured]))).toEqual({ id: "gap-hours", score: 0 });
  expect(scorePart(gap, report([as("declared", item("proxy", "gap", "deviate", null, 6)), measured]))).toEqual({ id: "gap-hours", score: 0 });
  expect(scorePart(gap, report([stated, declared]))).toEqual({ id: "gap-hours", score: 0 });
  // with only a stated amount, it is read
  expect(scorePart(gap, report([stated]))).toEqual({ id: "gap-hours", score: 1000 });
  // a measured item that states no amount does not stop a declared one from being read
  expect(scorePart(gap, report([stated, item("proxy", "gap", "deviate", span(0, 6 * H)), as("declared", item("proxy", "gap", "deviate", span(0, 6 * H), 7))]))).toEqual({ id: "gap-hours", score: 1000 });
});

// ---------- forbid and the output ----------

test("a forbid hit zeroes an output that otherwise scores 1000, and names the part in failed", () => {
  const parts: AnswerPart[] = [verdictPart(), { id: "not-bob", scorer: "forbid", field: "entities", role: "actor", values: ["user:bob"] } as AnswerPart];
  const clean = assessment({ verdict: "hostile", entities: [entity("affected", "user", "Bob")] });
  const ok = scoreOutput(probe, drafted(clean), answer(parts), SEVEN);
  // claims 1000 (weight 50), verdict 1000 (weight 30): 1000; bob is affected, not an actor: no hit
  expect(ok).toMatchObject({ score: 1000, claims: 1000, parts: [{ id: "verdict", score: 1000 }, { id: "not-bob", score: 1000 }], failed: [] });
  const hit = scoreOutput(probe, drafted(assessment({ verdict: "hostile", entities: [entity("actor", "user", " BOB")] })), answer(parts), SEVEN);
  expect(hit).toMatchObject({ score: 0, claims: 1000, parts: [{ id: "verdict", score: 1000 }, { id: "not-bob", score: 0, hit: true }], failed: ["not-bob"] });
  // forbid on a verdict: calling an intrusion benign
  const benign = { id: "not-benign", scorer: "forbid", field: "verdict", values: ["benign"] } as AnswerPart;
  expect(scorePart(benign, assessment({ verdict: "benign" }))).toEqual({ id: "not-benign", score: 0, hit: true });
  expect(scorePart(benign, assessment({ verdict: "undetermined" }))).toEqual({ id: "not-benign", score: 1000 });
  expect(scorePart(benign, assessment())).toEqual({ id: "not-benign", score: 1000 });
});

const fullParts = (): AnswerPart[] => [verdictPart("hostile", { undetermined: 250 }), actors(), windowPart(900_000)];
const fullProduct = (): Product => assessment({
  verdict: "undetermined", entities: produced, window: { ...span(10 * H + 600_000, 11 * H + 1_200_000), cites: ["C1"] },
});

test("an output's score weighs the claims and the parts: Σ w·s / Σ w, in integers", () => {
  // claims 1000·50 + verdict 250·30 + entities 571·10 + window 750·10 = 50000 + 7500 + 5710 + 7500 = 70710; / 100 = 707.1 → 707
  const got = scoreOutput(probe, drafted(fullProduct()), answer(fullParts(), 50), SEVEN);
  expect(got).toEqual({
    probe: "base/T1", candidate: "base", task: "T1", outcome: "drafted", score: 707, text: null,
    findings: [{ expected: 0, produced: "F1", by: "code", similarity: 1000, likelihood_distance: 0, confidence_distance: 0, score: 1000 }], left_over: [],
    claims: 1000, parts: [{ id: "verdict", score: 250 }, { id: "entities", score: 571 }, { id: "window", score: 750 }], failed: [],
  });
  // claims_weight 0: (7500 + 5710 + 7500) / 50 = 414.2 → 414; the claims are still reported
  expect(scoreOutput(probe, drafted(fullProduct()), answer(fullParts(), 0), SEVEN)).toMatchObject({ score: 414, claims: 1000 });
});

test("a claims component that is null (no finding, no text verdict) counts for nothing; with nothing that counts the output is null", () => {
  const none = scoreOutput(probe, drafted(fullProduct()), answer(fullParts(), 50, []), SEVEN);
  expect(none).toMatchObject({ score: 414, claims: null, text: null, findings: [] });
  // a text verdict makes the claims component: partly → 500; (500·50 + 20710) / 100 = 457.1 → 457
  expect(scoreOutput(probe, drafted(fullProduct()), answer(fullParts(), 50, []), SEVEN, [], "partly")).toMatchObject({ score: 457, claims: 500, text: "partly" });
  const only = [{ id: "not-benign", scorer: "forbid", field: "verdict", values: ["benign"] } as AnswerPart];
  expect(scoreOutput(probe, drafted(fullProduct()), answer(only, 50, []), SEVEN)).toMatchObject({ score: null, claims: null, failed: [] });
  expect(scoreOutput(probe, drafted(fullProduct()), answer(only, 0), SEVEN)).toMatchObject({ score: null, claims: 1000, failed: [] });
});

test("an incomplete output scores 0, with every part row 0 and nothing failed", () => {
  const got = scoreOutput(probe, incomplete, answer([...fullParts(), { id: "not-benign", scorer: "forbid", field: "verdict", values: ["benign"] } as AnswerPart]), SEVEN);
  expect(got).toEqual({
    probe: "base/T1", candidate: "base", task: "T1", outcome: "incomplete", score: 0, text: null,
    findings: [{ expected: 0, produced: null, by: null, similarity: null, likelihood_distance: null, confidence_distance: null, score: 0 }], left_over: [],
    claims: 0, parts: [{ id: "verdict", score: 0 }, { id: "entities", score: 0 }, { id: "window", score: 0 }, { id: "not-benign", score: 0 }], failed: [],
  });
});

test("an answer with no parts gives the slice 14 OutputScore: no parts, claims or failed key", () => {
  const got = scoreOutput(probe, drafted(fullProduct()), answer(undefined), SEVEN);
  expect(Object.keys(got)).toEqual(["probe", "candidate", "task", "outcome", "score", "text", "findings", "left_over"]);
  expect(Object.keys(scoreOutput(probe, incomplete, answer(undefined), SEVEN))).toEqual(["probe", "candidate", "task", "outcome", "score", "text", "findings", "left_over"]);
});

// ---------- the sheet, rescore and the shapes ----------

test("rescore of a sheet with parts is canonical-equal to it, and the sheet and the answers read back", () => {
  const answers = [answer(fullParts(), 50)];
  const outputs = { "base/T1": drafted(fullProduct()), "K1/T1": incomplete };
  const sheet = scoreSheet([
    scoreOutput(probe, outputs["base/T1"], answers[0]!, SEVEN), scoreOutput({ probe: "K1/T1", candidate: "K1", task: "T1" }, outputs["K1/T1"], answers[0]!, SEVEN),
  ], SEVEN, ["base", "K1"]);
  // summary rows read only the outputs' scores: base 707, K1 0
  expect(sheet.summary).toEqual([{ candidate: "base", score: 707, drafted: 1, tasks: 1 }, { candidate: "K1", score: 0, drafted: 0, tasks: 1 }]);
  const bytes = canonical(sheet as unknown as Json);
  const read = readScoreSheet(new TextEncoder().encode(bytes))!;
  expect(read).not.toBeNull();
  const back = readAnswers(new TextEncoder().encode(canonical(answers as unknown as Json)))!;
  expect(back).toEqual(answers);
  expect(canonical(rescore(read, outputs, back) as unknown as Json)).toBe(bytes);
  // a tampered part row is a difference rescore shows
  const tampered = { ...read, outputs: read.outputs.map((o, i) => (i === 0 ? { ...o, parts: o.parts!.map((p) => ({ ...p, score: 1000 })) } : o)) };
  expect(canonical(rescore(tampered, outputs, back) as unknown as Json)).toBe(bytes);
  expect(canonical(tampered as unknown as Json)).not.toBe(bytes);
});

test("old OutputScore and AnswerCopy shapes still read; a row with parts but no failed, or a bad part, does not", () => {
  const old: OutputScore = {
    probe: "base/T1", candidate: "base", task: "T1", outcome: "drafted", score: 500, text: null,
    findings: [{ expected: 0, produced: null, by: null, similarity: null, likelihood_distance: null, confidence_distance: null, score: 0 }], left_over: [],
  };
  const enc = (x: unknown) => new TextEncoder().encode(canonical(x as Json));
  const sheetOf = (o: unknown) => ({ format: 1, scale: SEVEN, outputs: [o], summary: [{ candidate: "base", score: 500, drafted: 1, tasks: 1 }] });
  expect(readScoreSheet(enc(sheetOf(old)))).not.toBeNull();
  expect(readScoreSheet(enc(sheetOf({ ...old, claims: 500, parts: [{ id: "verdict", score: 0 }], failed: [] })))).not.toBeNull();
  expect(readScoreSheet(enc(sheetOf({ ...old, claims: 500, parts: [{ id: "verdict", score: 0 }] })))).toBeNull();
  expect(readScoreSheet(enc(sheetOf({ ...old, claims: 500, parts: [{ id: "verdict", score: 1001 }], failed: [] })))).toBeNull();
  expect(readAnswers(enc([answer(undefined)]))).toEqual([answer(undefined)]);
  expect(readAnswers(enc([{ ...answer(undefined), parts: [verdictPart()] }]))).toBeNull();
  expect(readAnswers(enc([{ ...answer(undefined), parts: [{ ...verdictPart(), scorer: "interval" }], claims_weight: 50 }]))).toBeNull();
});

// ---------- partsProblem ----------

test("partsProblem refuses a field and scorer that do not go together, a duplicate id, too many parts, a reserved field, and one without the other", () => {
  expect(PARTS_MAX).toBe(8);
  expect(partsProblem(undefined, undefined)).toBeNull();
  expect(partsProblem(fullParts(), 50)).toBeNull();
  expect(partsProblem([{ ...verdictPart(), scorer: "interval" }], 50)).toContain("interval");
  expect(partsProblem([verdictPart(), verdictPart()], 50)).toContain("twice");
  expect(partsProblem(Array.from({ length: 9 }, (_, i) => ({ ...verdictPart(), id: `v${i}` })), 50)).toContain("8");
  expect(partsProblem([{ id: "d", scorer: "label", field: "disposition", weight: 10, truth: "fp" }], 50)).toContain("reserved");
  expect(partsProblem(undefined, 50)).not.toBeNull();
  expect(partsProblem(fullParts(), undefined)).not.toBeNull();
  expect(partsProblem([], 50)).not.toBeNull();
  expect(partsProblem(fullParts(), 101)).not.toBeNull();
  expect(partsProblem([{ ...verdictPart(), weight: 0 }], 50)).not.toBeNull();
  expect(partsProblem([{ ...verdictPart(), id: "Bad id" }], 50)).not.toBeNull();
  expect(partsProblem([{ ...verdictPart(), truth: "maybe" }], 50)).not.toBeNull();
  expect(partsProblem([{ id: "w", scorer: "interval", field: "window", weight: 10, truth: span(2 * H, H) }], 50)).not.toBeNull();
  expect(partsProblem([{ id: "w", scorer: "interval", field: "window", weight: 10, truth: span(H, H) }], 50)).toBeNull();
  expect(partsProblem([{ id: "m", scorer: "metric", field: "items", weight: 10, truth: 6, tolerance: 1 }], 50)).toContain("select");
  expect(partsProblem([{ id: "s", scorer: "set", field: "items", weight: 10, truth: [], beta2: 3 }], 50)).not.toBeNull();
  expect(partsProblem([{ id: "f", scorer: "forbid", field: "window", values: ["x"] }], 50)).not.toBeNull();
});

// ---------- the fold ----------

const human: Actor = { kind: "human", id: "analyst" };
const engine: Actor = { kind: "system", id: "engine" };
const assembler: Actor = { kind: "agent", id: "assemble", stage: "assemble", profile: "default", model: "scripted-m", effort: null, where: "machine" };

test("the fold keeps an answer's parts and claims_weight when it has them, and refuses an answer.known whose parts are malformed", () => {
  const b = new EntryBuilder("CASE-4");
  const product = base();
  const draft: Draft = { n: 1, hash: sha256Hex(canonical(product as never)), author: assembler, product, reason: "first" };
  b.add("case.created", { id: "CASE-4", title: "Case", asked: "Is 192.0.2.10 beaconing?", why: "alert", starting: [{ type: "ip", value: "192.0.2.10" }], window: { from: null, to: null }, objective: null, marking }, { actor: human });
  b.add("run.started", { run: "run-1", pipeline: "investigation", pipeline_hash: "a".repeat(64), stages: [] }, { actor: engine });
  b.add("draft.revised", { draft }, { actor: assembler });
  b.add("product.published", { n: 1, draft_hash: draft.hash, head_hash: "b".repeat(64), dir: "products/1", bundle: { blob: "c".repeat(64), bytes: 10 } }, { actor: human });
  b.add("run.finished", { outcome: "published" }, { actor: engine });
  const known: Payloads["answer.known"] = { product: 1, draft_hash: draft.hash, text: "It was beaconing.", findings: [claim], marking, parts: fullParts(), claims_weight: 40 };
  b.add("answer.known", known, { actor: human });
  const s = fold(b.entries);
  expect(s.skipped).toEqual([]);
  expect(s.answers["1"]!.parts).toEqual(fullParts());
  expect(s.answers["1"]!.claims_weight).toBe(40);
  expect(s.answers["1"]!.parts).not.toBe(known.parts);
  b.add("answer.known", { ...known, parts: [{ ...verdictPart(), weight: 101 }] } as unknown as Payloads["answer.known"], { actor: human });
  const t = fold(b.entries);
  expect(t.skipped.map((x) => x.seq)).toEqual([b.entries.at(-1)!.seq]);
  expect(t.answers["1"]!.claims_weight).toBe(40);
});
