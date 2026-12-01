// Slice 23, Task 5 (step 1): the known answers of the insider cases, from PATH's storyline truths (the person's `synth answer` only). An insider inquiry's answer is the parts its product can state: the inquiry label, the entities
// (a set, and for the borrowed-badged-out pair a forbid on the cleared holder as the actor), the window; the cases whose product is a decision (the breach assessment's notify decision, the deconfliction check's white-cell decision) get no
// known answer, as no decision does, and `synth answer` checks the facts code made for them against the truth instead: the records within the tolerance, the categories, the recommendation, the match's verdict. The truth parts here are
// PATH's own (the shapes its insider storylines carry). Synthetic only.
import { expect, test } from "bun:test";
import { combineParts } from "../../src/core/parts";
import type { AnswerPart } from "../../src/core/parts";
import type { Product } from "../../src/core/types";
import type { GroundTruth } from "pivot/synth/truth";
import { breachCheck, deconflictionCheck, inquiryParts, storylineByEntities } from "../../src/synth/answer";

const DEPARTING: AnswerPart[] = [
  { id: "verdict", scorer: "label", field: "verdict", weight: 15, truth: "hostile" },
  { id: "not-benign", scorer: "forbid", field: "verdict", values: ["benign"] },
  { id: "inquiry", scorer: "label", field: "inquiry", weight: 20, truth: "violation", credit: { compromised: 250 } },
  { id: "notify", scorer: "label", field: "notify", weight: 10, truth: "notify" },
  { id: "entities", scorer: "set", field: "entities", weight: 10, beta2: 1, truth: [{ key: "account:a.leaver" }, { key: "host:ws-1" }, { key: "share:unit-a-records" }] },
  { id: "categories", scorer: "set", field: "items", weight: 10, beta2: 1, truth: [{ key: "category:identity" }, { key: "category:contact" }] },
  { id: "records", scorer: "metric", field: "items", weight: 10, truth: 3491, tolerance: 175, select: "records-exposed" },
  { id: "window", scorer: "interval", field: "window", weight: 5, truth: { from: "2026-10-02T10:00:00.000Z", to: "2026-10-06T10:56:15.000Z" }, slack_ms: 900_000 },
] as AnswerPart[];
const BORROWED: AnswerPart[] = [
  { id: "verdict", scorer: "label", field: "verdict", weight: 20, truth: "hostile" },
  { id: "inquiry", scorer: "label", field: "inquiry", weight: 25, truth: "compromised", credit: { violation: 0 } },
  { id: "entities", scorer: "set", field: "entities", weight: 15, beta2: 1, truth: [{ key: "account:a.holder" }, { key: "host:ws-9" }] },
  { id: "not-holder", scorer: "forbid", field: "entities", role: "actor", values: ["account:a.holder"] },
  { id: "window", scorer: "interval", field: "window", weight: 10, truth: { from: "2026-10-02T14:00:00.000Z", to: "2026-10-02T14:50:00.000Z" }, slack_ms: 7_200_000 },
] as AnswerPart[];
const assessment = (more: Record<string, unknown>): Product => ({ kind: "assessment", entities: [], findings: [], items: [], ...more }) as unknown as Product;

test("an inquiry's answer keeps the parts a product of its kind can state: inquiry, entities (set and forbid) and window; never the verdict, the notify or the breach's counts", () => {
  expect(inquiryParts({ parts: DEPARTING }).map((p) => p.id)).toEqual(["inquiry", "entities", "window"]);
  expect(inquiryParts({ parts: BORROWED }).map((p) => p.id)).toEqual(["inquiry", "entities", "not-holder", "window"]);
  expect(inquiryParts({ parts: undefined })).toEqual([]);
});

test("the cleared holder: a product that names the holder as the actor hits the forbid and scores nothing; one that finds the account was used by another, and says so, scores whole", () => {
  const parts = inquiryParts({ parts: BORROWED });
  const window = { from: "2026-10-02T14:00:00.000Z", to: "2026-10-02T14:50:00.000Z", cites: [] };
  const bad = combineParts(parts, 0, null, assessment({ inquiry: "compromised", window, entities: [{ role: "actor", type: "account", value: "a.holder", cites: [] }, { role: "context", type: "host", value: "ws-9", cites: [] }] }));
  expect(bad.failed).toEqual(["not-holder"]);
  expect(bad.score).toBe(0);
  const good = combineParts(parts, 0, null, assessment({ inquiry: "compromised", window, entities: [{ role: "context", type: "account", value: "a.holder", cites: [] }, { role: "context", type: "host", value: "ws-9", cites: [] }] }));
  expect(good).toMatchObject({ failed: [], score: 1000 });
  // the harmful label for the cleared holder costs the credit table's: a violation where the truth is compromised earns nothing of that part
  const wrong = combineParts(parts, 0, null, assessment({ inquiry: "violation", window, entities: [{ role: "context", type: "account", value: "a.holder", cites: [] }, { role: "context", type: "host", value: "ws-9", cites: [] }] }));
  expect(wrong.score!).toBeLessThan(good.score!);
});

test("a breach case's facts are checked against the truth: the records within the tolerance, the categories as a set, the recommendation", () => {
  const right = breachCheck({ parts: DEPARTING }, { records: 3400, categories: ["contact", "identity"] }, "notify");
  expect(right).toEqual({ records: { got: 3400, want: 3491, tolerance: 175, within: true }, categories: { got: ["contact", "identity"], want: ["contact", "identity"], equal: true }, notify: { got: "notify", want: "notify", right: true } });
  const wrong = breachCheck({ parts: DEPARTING }, { records: 3000, categories: ["identity"] }, "no-notify");
  expect(wrong.records!.within).toBe(false);
  expect(wrong.categories!.equal).toBe(false);
  expect(wrong.notify!.right).toBe(false);
  // at the tolerance and one over it
  expect(breachCheck({ parts: DEPARTING }, { records: 3491 + 175, categories: [] }, null).records!.within).toBe(true);
  expect(breachCheck({ parts: DEPARTING }, { records: 3491 + 176, categories: [] }, null).records!.within).toBe(false);
  // nothing counted, nothing recommended: nothing right
  const none = breachCheck({ parts: DEPARTING }, null, null);
  expect(none).toEqual({ records: { got: null, want: 3491, tolerance: 175, within: false }, categories: { got: null, want: ["contact", "identity"], equal: false }, notify: { got: null, want: "notify", right: false } });
  // a truth with none of the parts (the benign twin without a breach) checks nothing
  expect(breachCheck({ parts: BORROWED }, { records: 0, categories: [] }, null)).toEqual({ records: null, categories: null, notify: null });
});

test("a deconfliction case's match verdict is checked against the truth's label; a truth with no such label checks nothing", () => {
  const parts = [{ id: "deconfliction", scorer: "label", field: "deconfliction", weight: 30, truth: "not-exercise", credit: { partial: 250 } }] as AnswerPart[];
  expect(deconflictionCheck({ parts }, "not-exercise")).toEqual({ verdict: { got: "not-exercise", want: "not-exercise", right: true } });
  expect(deconflictionCheck({ parts }, "exercise")).toEqual({ verdict: { got: "exercise", want: "not-exercise", right: false } });
  expect(deconflictionCheck({ parts }, null)).toEqual({ verdict: { got: null, want: "not-exercise", right: false } });
  expect(deconflictionCheck({ parts: DEPARTING }, "exercise")).toEqual({ verdict: null });
});

// ---------- the boundary (slice 23): the insider truths are read only by `synth answer` ----------
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
const SRC = join(import.meta.dir, "..", "..", "src");
const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith(".ts") ? [join(d, e.name)] : []));
const sources = walk(SRC).map((p) => ({ path: relative(join(SRC, ".."), p), text: readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "") }));
const READS_INSIDER_TRUTH = /\b(?:insiderTruthOf|storylineOfItem|insiderAnswerOf|breachCheck|deconflictionCheck|inquiryParts)\b/;

test("the insider truths are read only by src/synth/answer.ts: no other module under src names the functions that read or apply them, and nothing the analyst's run reaches imports src/synth/answer or discipline", () => {
  const named = sources.filter((s) => READS_INSIDER_TRUTH.test(s.text)).map((s) => s.path);
  expect(named).toEqual(["src/synth/answer.ts"]);
  for (const s of sources.filter((x) => /^src\/(pipeline|agents|server|core|web|modules)\//.test(x.path))) expect(/synth\/(?:answer|discipline)["']/.test(s.text), s.path).toBe(false);
  // the discipline sheet is ledger-only: it names none of them either, and is not imported by answer
  expect(sources.find((s) => s.path === "src/synth/discipline.ts")!.text).not.toMatch(READS_INSIDER_TRUTH);
  expect(sources.find((s) => s.path === "src/synth/answer.ts")!.text).not.toMatch(/["']\.\/discipline["']/);
  // a planted module that applied a truth would be caught by the same test
  expect(READS_INSIDER_TRUTH.test(`import { insiderTruthOf } from "./answer";`)).toBe(true);
});

// ---------- a case made by hand, with no queue item behind it: the storyline whose entities it names ----------
const story = (id: string, entities: { type: string; value: string }[], parts: unknown[]): GroundTruth => ({ format: 2, storyline: id, title: id, malicious: true, seed: 1, events: [], entities: entities.map((e) => ({ role: "x", ...e })), findings: [], summary: id, parts } as unknown as GroundTruth);
const INSIDER_PART = { id: "inquiry", scorer: "label", field: "inquiry", weight: 20, truth: "violation" };

test("a case with no queue item behind it takes the one storyline whose entities hold what it starts from and whose truth is an insider's (it has an inquiry, deconfliction or notify part); none or two are a sentence", () => {
  const all = [story("a", [{ type: "account", value: "a.one" }, { type: "host", value: "ws-1" }], [INSIDER_PART]), story("b", [{ type: "account", value: "b.two" }], [INSIDER_PART]), story("noise", [{ type: "account", value: "a.one" }], [{ id: "verdict", scorer: "label", field: "verdict", weight: 1, truth: "benign" }])];
  expect((storylineByEntities(all, [{ type: "account", value: "a.one" }]) as GroundTruth).storyline).toBe("a");
  expect((storylineByEntities(all, [{ type: "host", value: "ws-1" }, { type: "address", value: "198.51.100.7" }]) as GroundTruth).storyline).toBe("a");
  expect(storylineByEntities(all, [{ type: "account", value: "nobody" }])).toMatch(/no storyline/);
  expect(storylineByEntities([...all, story("c", [{ type: "account", value: "a.one" }], [INSIDER_PART])], [{ type: "account", value: "a.one" }])).toMatch(/more than one/);
  expect(storylineByEntities(all, [])).toMatch(/no storyline/);
});
