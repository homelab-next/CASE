// Slice 18, Task 4: the bytes a parts score sheet scores to, pinned before the triage scorer (`cost`) is added. A fixed fixture of outputs and
// answers using every slice 16 scorer is scored by the real code; the canonical JSON of the sheet (one repeat, and three) and of its rescore
// is pinned by sha256. An answer with none of the new parts scores and sums byte-identically after every later task. A guard: it passes on the base.
// Synthetic values only: RFC 5737 addresses, the sample's names.
import { expect, test } from "bun:test";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { CrItem, Entity } from "../../src/core/envelope";
import type { AnswerPart } from "../../src/core/parts";
import { rescore, scoreOutput, scoreSheet } from "../../src/core/score";
import type { AnswerCopy, OutputScore, ProbeOutput, ScoreSheet } from "../../src/core/state/improve";
import type { ExpectedFinding, Finding, Marking, Product } from "../../src/core/types";

const SEVEN = ["remote", "very unlikely", "unlikely", "roughly even", "likely", "very likely", "almost certain"];
const marking: Marking = "TLP:GREEN";
const H = 3_600_000;
const T0 = Date.parse("2026-01-01T00:00:00.000Z");
const at = (ms: number): string => new Date(T0 + ms).toISOString();
const span = (from: number, to: number) => ({ from: at(from), to: at(to) });

const found = (id: string, statement: string): Finding => ({
  id, statement, likelihood: "likely", confidence: "moderate", confidence_basis: "two sources", cites: ["C1"], assumptions: [], reasoning: "seen in the logs",
});
const base = (): Product => ({
  objective: "Decide", question: "Is 192.0.2.10 beaconing?", marking, summary: "s", key_findings: [found("F1", "the host beacons to the remote address")],
  gaps_and_limits: "g", alternatives: "a", assessment: "x", sources: [], assumptions: [], change: "",
});
const entity = (role: Entity["role"], type: string, value: string): Entity => ({ role, type, value, cites: ["C1"] });
const assessment = (extra: Partial<Product>): Product => ({ ...base(), ...extra });
const item = (e: string, cause: CrItem["cause"], verdict: CrItem["verdict"], interval: { from: string; to: string } | null, amount: number | null, basis: CrItem["basis"] = "measured"): CrItem => ({
  entity: e, cause, check: "rule", expected: "e", observed: "o", verdict, basis, interval, amount: amount === null ? null : { value: amount, unit: "hours" }, cites: ["C1"],
});
const report = (items: CrItem[], coverage: { checked: number; in_scope: number }): Product => ({
  ...base(), kind: "conformance-report", variant: "coverage", items, coverage, method: "profile and compare",
});
const drafted = (product: Product): ProbeOutput => ({
  format: 1, outcome: "drafted", reason: "", draft_hash: "d".repeat(64), product, stats: { lookups: 3, tokens: 900, model_calls: 2, stages: [] },
});
const notDrafted: ProbeOutput = { format: 1, outcome: "incomplete", reason: "its run was stopped", draft_hash: null, product: null, stats: { lookups: 0, tokens: 0, model_calls: 0, stages: [] } };

const claim: ExpectedFinding = { claim: "the host beacons to the remote address", likelihood: "likely", confidence: "moderate" };
const answer = (task: string, parts: AnswerPart[] | undefined, claims_weight = 40): AnswerCopy => ({
  task, seq: 12, hash: "a".repeat(64), text: "The host beacons.", findings: [claim], marking, ...(parts === undefined ? {} : { parts, claims_weight }),
});

const ASSESS: AnswerPart[] = [
  { id: "verdict", scorer: "label", field: "verdict", weight: 30, truth: "hostile", credit: { undetermined: 250 } },
  { id: "entities", scorer: "set", field: "entities", weight: 20, role: "actor", beta2: 2, truth: [{ key: "host:lp-3" }, { key: "ip:192.0.2.21" }, { key: "user:alice" }] },
  { id: "window", scorer: "interval", field: "window", weight: 10, truth: span(10 * H, 11 * H), slack_ms: H / 2 },
  { id: "no-benign", scorer: "forbid", field: "verdict", values: ["benign"] },
  { id: "no-printer", scorer: "forbid", field: "entities", values: ["host:printer-9"], role: "actor" },
];
const CONFORM: AnswerPart[] = [
  { id: "items", scorer: "set", field: "items", weight: 30, iou_min: 400, truth: [{ key: "lp-3|gap", interval: span(2 * H, 4 * H) }, { key: "lp-4|gap" }, { key: "lp-5|gap" }] },
  { id: "hours", scorer: "metric", field: "items", weight: 20, truth: 6, tolerance: 2, select: "lp-3|gap" },
  { id: "coverage", scorer: "metric", field: "coverage", weight: 10, truth: 750, tolerance: 100 },
  { id: "no-lp-9", scorer: "forbid", field: "items", values: ["lp-9|gap"] },
];

const answers: AnswerCopy[] = [
  answer("T1", ASSESS), answer("T2", ASSESS, 50), answer("T3", ASSESS), answer("T4", CONFORM), answer("T5", ASSESS), answer("T6", undefined),
];
const GOOD = assessment({
  verdict: "hostile", window: { ...span(10 * H + 600_000, 11 * H + 600_000), cites: ["C1"] },
  entities: [entity("actor", "Host", "LP-3 "), entity("actor", "ip", "192.0.2.21"), entity("affected", "user", "alice"), entity("actor", "host", "printer-10")],
});
const CREDIT = assessment({ verdict: "undetermined", entities: [entity("actor", "host", "lp-3")], window: { ...span(0, H), cites: ["C1"] } });
const FORBID = assessment({ verdict: "benign", entities: [entity("actor", "host", "lp-3")], window: { ...span(10 * H, 11 * H), cites: ["C1"] } });
const REPORT = report([
  item("LP-3", "gap", "deviate", span(2 * H + 300_000, 4 * H), 5, "stated"), item("LP-3", "gap", "deviate", span(2 * H + 300_000, 4 * H), 7, "measured"),
  item("lp-4", "gap", "deviate", null, null), item("lp-6", "gap", "conform", null, null), item("lp-7", "gap", "deviate", null, 2),
], { checked: 3, in_scope: 4 });
const BARE = assessment({});

// the outputs of the first repeat, by task; later repeats and the second candidate rotate through them
const SET: ProbeOutput[] = [drafted(GOOD), drafted(CREDIT), drafted(FORBID), drafted(REPORT), notDrafted, drafted(BARE)];
const probeId = (candidate: string, task: string, repeat: number): string => (repeat === 1 ? `${candidate}/${task}` : `${candidate}/${task}#${repeat}`);

function run(repeats: number): { sheet: ScoreSheet; outputs: Record<string, ProbeOutput> } {
  const outputs: Record<string, ProbeOutput> = {};
  const scored: OutputScore[] = [];
  ["base", "k1"].forEach((candidate, c) => {
    for (let r = 1; r <= repeats; r++) {
      answers.forEach((a, i) => {
        const probe = probeId(candidate, a.task, r);
        const output = SET[(i + c + r - 1) % SET.length]!;
        outputs[probe] = output;
        scored.push(scoreOutput({ probe, candidate, task: a.task }, output, a, SEVEN));
      });
    }
  });
  return { sheet: scoreSheet(scored, SEVEN, ["base", "k1"], repeats), outputs };
}
const digest = (x: unknown): string => sha256Hex(canonical(x as Json));

test("the fixture scores every scorer: a credit row, a forbid hit, deviate items, coverage, a not-drafted output and an answer with no parts", () => {
  const { sheet } = run(1);
  const row = (probe: string) => sheet.outputs.find((o) => o.probe === probe)!;
  expect(row("base/T3").failed).toEqual(["no-benign"]);
  expect(row("base/T3").score).toBe(0);
  expect(row("base/T2").parts!.find((p) => p.id === "verdict")!.score).toBe(250);
  expect(row("base/T4").parts!.map((p) => p.score)).toEqual([667, 1000, 1000, 1000]);
  expect(row("base/T4").parts!.map((p) => p.id)).toEqual(["items", "hours", "coverage", "no-lp-9"]);
  expect(row("base/T5").score).toBe(0);
  expect(row("base/T6").parts).toBeUndefined();
  expect(row("base/T6").failed).toBeUndefined();
});

const PINS = {
  one: "52c0478777cd8b56b6735e3bae558e195a9e6af5bf327b360111dcb8231cf1a0", three: "51f02b097d050edbed982b0c0b0fc3cb97a72dd5c5c7c5b312fd332973d0487b",
  oneRescored: "52c0478777cd8b56b6735e3bae558e195a9e6af5bf327b360111dcb8231cf1a0", threeRescored: "51f02b097d050edbed982b0c0b0fc3cb97a72dd5c5c7c5b312fd332973d0487b",
};

test("the parts score sheet, for one repeat and for three, and its rescore, are the bytes recorded before triage scoring", () => {
  const one = run(1);
  const three = run(3);
  const got = {
    one: digest(one.sheet), three: digest(three.sheet),
    oneRescored: digest(rescore(one.sheet, one.outputs, answers)), threeRescored: digest(rescore(three.sheet, three.outputs, answers)),
  };
  expect(got.oneRescored).toBe(got.one);
  expect(got.threeRescored).toBe(got.three);
  expect(got).toEqual(PINS);
});
