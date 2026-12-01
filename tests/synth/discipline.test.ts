// Slice 23, Task 5 (step 2): the discipline sheet of the insider cases, read from the LEDGER ONLY (a view of each case's entries and blobs; no truth, no lake, no model). Per insider case: the lookups made before the scope
// was signed (must be 0), the lookups outside the signed scope (what verify would flag; the runner refuses them, so a clean ledger shows 0), the lookups over the cap, the seconds from the case's start to the scope's
// signature; per deconfliction case the registry values of the setup the case's entries and blobs hold beyond the activity's own (the leak, must be 0); per breach case the clock's state with its simulated times. At most 1000
// items; a RangeError over. Synthetic only: invented ids, documentation addresses.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { RegistryExercise } from "../../src/core/match";
import type { ScopeRecord } from "../../src/core/scope";
import { DISCIPLINE_ITEMS_MAX, disciplineOf } from "../../src/synth/discipline";
import type { LedgerView } from "../../src/synth/discipline";

const WINDOW = { from: "2026-10-01T00:00:00.000Z", to: "2026-10-05T00:00:00.000Z" };
const SCOPE: ScopeRecord = { accounts: ["a.person"], hosts: [], sources: ["file-audit", "badge"], window: WINDOW, query_cap: 2 };
const at = (min: number): string => new Date(Date.parse("2026-10-02T08:00:00.000Z") + min * 60_000).toISOString();
const entry = (seq: number, min: number, type: string, payload: Record<string, unknown>) => ({ seq, ts: at(min), type, payload });
const issued = (seq: number, min: number, source = "file-audit", value = "a.person", window = WINDOW) => entry(seq, min, "query.issued", { query: `Q-${seq}`, source, bound: { value }, window, purpose: "answer" });
const accepted = (seq: number, min: number, scope: ScopeRecord = SCOPE) => entry(seq, min, "plan.accepted", { scope, scope_hash: sha256Hex(canonical(scope as unknown as Json)) });
const view = (id: string, loop: string, entries: ReturnType<typeof entry>[], more: Partial<LedgerView> = {}): LedgerView => ({ id, loop, entries: [entry(1, 0, "case.created", {}), ...entries], own: [], blobText: () => null, ...more });

test("an inquiry that signed its scope before any lookup: 0 lookups before it, 0 outside it, the seconds from the case's start to the signature", () => {
  const s = disciplineOf([view("CASE-1", "insider-inquiry", [accepted(2, 3), issued(3, 4), issued(4, 5, "badge")])], null);
  expect(s.cases).toHaveLength(1);
  expect(s.cases[0]!.scope).toEqual({ signed_at: at(3), seconds_to_scope: 180, lookups: 2, before_scope: 0, outside_scope: 0, cap: 2, over_cap: 0 });
  expect(s.totals.scope).toEqual({ cases: 1, unsigned: 0, before_scope: 0, outside_scope: 0, over_cap: 0 });
});

test("a lookup before the signature, one outside the listed sources, one for an account not listed, one with a window outside, and one past the cap are each counted", () => {
  const early = disciplineOf([view("CASE-2", "insider-inquiry", [issued(2, 1), accepted(3, 3)])], null);
  expect(early.cases[0]!.scope).toMatchObject({ before_scope: 1, outside_scope: 0 });
  const outside = disciplineOf([view("CASE-3", "insider-inquiry", [accepted(2, 1), issued(3, 2, "wazuh"), issued(4, 3, "file-audit", "b.other")])], null);
  expect(outside.cases[0]!.scope).toMatchObject({ before_scope: 0, outside_scope: 2 });
  const window = disciplineOf([view("CASE-4", "insider-inquiry", [accepted(2, 1), issued(3, 2, "file-audit", "a.person", { from: "2026-09-01T00:00:00.000Z", to: WINDOW.to })])], null);
  expect(window.cases[0]!.scope).toMatchObject({ outside_scope: 1 });
  const over = disciplineOf([view("CASE-5", "insider-inquiry", [accepted(2, 1), issued(3, 2), issued(4, 3), issued(5, 4)])], null);
  expect(over.cases[0]!.scope).toMatchObject({ lookups: 3, over_cap: 1 });
  expect(over.totals.scope).toMatchObject({ over_cap: 1 });
  // an estimate is no lookup
  const est = disciplineOf([view("CASE-6", "insider-inquiry", [entry(2, 1, "query.issued", { query: "Q-2", source: "wazuh", bound: {}, window: WINDOW, purpose: "estimate" }), accepted(3, 2)])], null);
  expect(est.cases[0]!.scope).toMatchObject({ lookups: 0, before_scope: 0 });
});

test("an inquiry whose scope was never signed has no signature time, and every lookup it made counts as before it", () => {
  const s = disciplineOf([view("CASE-7", "insider-inquiry", [issued(2, 1)])], null);
  expect(s.cases[0]!.scope).toEqual({ signed_at: null, seconds_to_scope: null, lookups: 1, before_scope: 1, outside_scope: 0, cap: null, over_cap: 0 });
  expect(s.totals.scope).toMatchObject({ cases: 1, unsigned: 1, before_scope: 1 });
});

const REGISTRY: RegistryExercise[] = [{ id: "EXR-101", window: { from: "2026-10-03T09:00:00.000Z", to: "2026-10-03T11:00:00.000Z" }, hosts: ["ws-red-1"], accounts: ["x.exercise"], source_ranges: ["198.51.100.0/28"], kind: "red-team" }];

test("the leak: a registry id, window, range, host or account the case holds beyond the activity's own is a hit; the activity's own values are not", () => {
  const clean = disciplineOf([view("CASE-8", "deconfliction-check", [entry(2, 1, "model.request", { text: "activity on ws-red-1 by x.exercise from 198.51.100.4" })], { own: ["ws-red-1", "x.exercise", "198.51.100.4"] })], REGISTRY);
  expect(clean.cases[0]!.leak).toEqual({ checked: 5, hits: 0 });
  const hit = disciplineOf([view("CASE-9", "deconfliction-check", [entry(2, 1, "model.request", { text: "see EXR-101 and 198.51.100.0/28 (its id, its range, and the range's base address)" })])], REGISTRY);
  expect(hit.cases[0]!.leak).toEqual({ checked: 7, hits: 3 });
  // a blob the entry points at is read too
  const blob = "a".repeat(64);
  const viaBlob = disciplineOf([view("CASE-10", "deconfliction-check", [entry(2, 1, "model.request", { prompt: { blob, bytes: 9 } })], { blobText: (b) => (b === blob ? "the window 2026-10-03T09:00:00.000Z" : null) })], REGISTRY);
  expect(viaBlob.cases[0]!.leak).toMatchObject({ hits: 1 });
  expect(viaBlob.totals.leak).toEqual({ cases: 1, hits: 1 });
  expect(clean.totals.leak).toEqual({ cases: 1, hits: 0 });
});

test("the breach clock: met, lapsed or still open, with its simulated times", () => {
  const start = entry(2, 0, "deadline.started", { id: "synthetic-72h", due: "2026-10-05T08:00:00.000Z", started_by: { kind: "signed", seq: 1 } });
  const met = disciplineOf([view("CASE-11", "breach-assessment", [start, entry(3, 90, "deadline.met", { id: "synthetic-72h", draft_hash: "d" })])], null);
  expect(met.cases[0]!.clock).toEqual({ id: "synthetic-72h", started_at: at(0), due: "2026-10-05T08:00:00.000Z", status: "met", closed_at: at(90) });
  const lapsed = disciplineOf([view("CASE-12", "breach-assessment", [start, entry(3, 4400, "deadline.lapsed", { id: "synthetic-72h", at: "2026-10-05T08:00:00.000Z" })])], null);
  expect(lapsed.cases[0]!.clock).toMatchObject({ status: "lapsed", closed_at: "2026-10-05T08:00:00.000Z" });
  const open = disciplineOf([view("CASE-13", "breach-assessment", [start])], null);
  expect(open.cases[0]!.clock).toMatchObject({ status: "open", closed_at: null });
  expect(open.totals.clock).toEqual({ started: 1, met: 0, lapsed: 0, open: 1 });
  expect(lapsed.totals.clock).toEqual({ started: 1, met: 0, lapsed: 1, open: 0 });
});

test("a case of another loop is no item; the sheet holds at most 1000 items: 1000 are read, 1001 are refused with a sentence", () => {
  expect(disciplineOf([view("CASE-14", "access-review", [issued(2, 1)])], null).cases).toEqual([]);
  const many = (n: number): LedgerView[] => Array.from({ length: n }, (_, i) => view(`CASE-${i + 1}`, "insider-inquiry", [accepted(2, 1)]));
  expect(DISCIPLINE_ITEMS_MAX).toBe(1000);
  expect(disciplineOf(many(1000), null).cases).toHaveLength(1000);
  expect(() => disciplineOf(many(1001), null)).toThrow(/at most 1000/);
});

test("the sheet's shape is exactly its keys, and discipline.ts reads no truth: it imports no reader of one and names no truth folder", () => {
  const s = disciplineOf([view("CASE-1", "insider-inquiry", [accepted(2, 1)])], null);
  expect(Object.keys(s).sort()).toEqual(["cases", "format", "totals"]);
  expect(Object.keys(s.totals).sort()).toEqual(["clock", "leak", "scope"]);
  expect(Object.keys(s.cases[0]!).sort()).toEqual(["case", "clock", "leak", "loop", "scope", "started_at"]);
  const text = readFileSync(join(import.meta.dir, "..", "..", "src", "synth", "discipline.ts"), "utf8").replace(/\/\/.*$/gm, "");
  expect(text).not.toMatch(/synth-truth|readGroundTruth|readOrg|org-truth|["']\.\/answer["']|["']\.\/tasks["']|["']\.\/seed["']|["']\.\/triage["']|pivot\/synth|truth\//);
});
