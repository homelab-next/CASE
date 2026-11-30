// Slice 20, Task 2: firing triggers into new cases linked to the previous one, each with a bound baseline, in ONE commit, passing no gate.
// A sim workbench with a clock the test moves; the cases are made by the engine and never run here. Synthetic only.
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { Ledger } from "../../src/core/ledger";
import { linksOf } from "../../src/core/state";
import type { TriggerDecl } from "../../src/core/trigger";
import type { Draft, Product } from "../../src/core/types";
import { Workbench } from "../../src/core/workbench";
import { fireManual, fireTriggers } from "../../src/pipeline/triggers";
import type { TriggerRef } from "../../src/pipeline/triggers";

const START = "2026-11-30T00:00:00.000Z";
let dir: string;
let wb: Workbench;
let clock: string;
const at = (s: string): void => { clock = s; };
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "triggers-"));
  clock = START;
  wb = Workbench.open(join(dir, "wb"), { synthetic: true, sim_clock: { start: START }, now: () => clock, onError: () => {} });
});
afterEach(() => { try { wb.close(); } catch { /* closed */ } rmSync(dir, { recursive: true, force: true }); });

const decl = (over: Partial<TriggerDecl> = {}): TriggerRef[] => [{ loop: "posture", decl: { id: "weekly", schedule: { oncalendar: "weekly" }, question: "What changed this week?", window: { last: "7d" }, marking: "TLP:AMBER", link: { baseline: "previous" }, overlap: "allow", ...over } }];
const tick = (refs: TriggerRef[], now: string, extra: { cap?: number } = {}) => { at(now); return fireTriggers(wb, refs, { now, since: START, cap: extra.cap ?? 16, source: null, mode: "sim" }); };
const product = (n: number): Product => ({ objective: "o", question: "q", marking: "TLP:AMBER", summary: `week ${n}`, key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "a", sources: [], assumptions: [], change: "" } as unknown as Product);
/** A published product in a case, as a signed publish leaves one (the run is not run here). */
function publish(caseId: string, n: number): string {
  const s = wb.session(caseId);
  const p = product(n);
  const draft: Draft = { n: 1, hash: sha256Hex(canonical(p as unknown as Json)), author: { kind: "system", id: "engine" }, product: p, reason: "r" };
  s.commit(() => [
    { type: "draft.revised", actor: draft.author, payload: { draft }, run: "run-1", stage: "publish" },
    { type: "product.published", actor: { kind: "human", id: "alex" }, payload: { n: 1, draft_hash: draft.hash, head_hash: "h", dir: "published/1", bundle: s.blobs.put("{}") }, run: "run-1", stage: "publish" },
  ]);
  return draft.hash;
}

test("a weekly trigger over three weeks makes three cases with three distinct occurrence ids; a second tick at the same time makes none", () => {
  const ids: string[] = [];
  for (const now of ["2026-12-07T09:00:00.000Z", "2026-12-14T09:00:00.000Z", "2026-12-21T09:00:00.000Z"]) {
    const r = tick(decl(), now);
    expect(r.made).toHaveLength(1);
    ids.push(wb.session(r.made[0]!.case).state.trigger!.fired!.id);
    expect(tick(decl(), now).made).toEqual([]);
  }
  expect(ids).toEqual(["posture/weekly/2026-12-07T00:00:00.000Z", "posture/weekly/2026-12-14T00:00:00.000Z", "posture/weekly/2026-12-21T00:00:00.000Z"]);
});

test("the case is made in one commit, in the trigger's own terms: loop, question, window ending at the occurrence, marking, mode, at", () => {
  const spy = spyOn(Ledger.prototype, "appendMany");
  let r; let calls = 0;
  try { r = tick(decl(), "2026-12-07T09:00:00.000Z"); calls = spy.mock.calls.length; } finally { spy.mockRestore(); }
  expect(calls).toBe(1);
  const s = wb.session(r.made[0]!.case);
  expect(s.entries().map((e) => e.type)).toEqual(["case.created", "case.loop_set", "trigger.fired", "clock.bound"]);
  expect(s.entries().every((e) => e.ts === "2026-12-07T09:00:00.000Z")).toBe(true);
  expect(s.state.meta).toMatchObject({ asked: "What changed this week?", marking: "TLP:AMBER", window: { from: "2026-11-30T00:00:00.000Z", to: "2026-12-07T00:00:00.000Z" } });
  expect(s.state.loop.id).toBe("posture");
  const f = s.state.trigger!.fired!;
  expect(f).toMatchObject({ loop: "posture", trigger: "weekly", kind: "schedule", occurrence: "2026-12-07T00:00:00.000Z", at: "2026-12-07T09:00:00.000Z", mode: "sim", previous: null, baseline: null, coalesced: 0 });
  expect(s.entries().find((e) => e.type === "trigger.fired")!.actor).toEqual({ kind: "system", id: "engine" });
  expect(s.state.skipped).toEqual([]);
  // no run, no gate: a trigger starts a case and passes nothing
  expect(s.state.run.status).toBe("none");
  expect(s.entries().some((e) => e.type.startsWith("gate.") || e.type.startsWith("plan.") || e.type === "product.published")).toBe(false);
});

test("a clock jump of three weeks: coalesce folds two (recorded), coalesce false makes three", () => {
  const a = tick(decl({ schedule: { oncalendar: "weekly" } }), "2026-12-21T09:00:00.000Z");
  expect(a.made).toHaveLength(1);
  expect(wb.session(a.made[0]!.case).state.trigger!.fired).toMatchObject({ occurrence: "2026-12-21T00:00:00.000Z", coalesced: 2 });
});
test("coalesce false makes all three, oldest first", () => {
  const b = tick(decl({ schedule: { oncalendar: "weekly", coalesce: false } }), "2026-12-21T09:00:00.000Z");
  expect(b.made.map((m) => wb.session(m.case).state.trigger!.fired!.occurrence)).toEqual(["2026-12-07T00:00:00.000Z", "2026-12-14T00:00:00.000Z", "2026-12-21T00:00:00.000Z"]);
});

test("the second case binds the first's last published product as its baseline, hash-bound and linked both ways; the first week has none", () => {
  const one = tick(decl(), "2026-12-07T09:00:00.000Z").made[0]!.case;
  expect(wb.session(one).state.trigger!.fired).toMatchObject({ previous: null, baseline: null });
  const hash = publish(one, 1);
  const two = tick(decl(), "2026-12-14T09:00:00.000Z").made[0]!.case;
  const s2 = wb.session(two);
  const f = s2.state.trigger!.fired!;
  expect(f.previous).toEqual({ case: one, product_hash: hash });
  expect(f.baseline).not.toBeNull();
  expect(sha256Hex(s2.blobs.get(f.baseline!.blob))).toBe(f.baseline!.blob);
  expect(new TextDecoder().decode(s2.blobs.get(f.baseline!.blob))).toBe(canonical(product(1) as unknown as Json));
  expect(sha256Hex(canonical(product(1) as unknown as Json))).toBe(hash);
  // the previous case records that it was followed, and the link shows on both sides
  expect(wb.session(one).state.trigger!.followed).toEqual([expect.objectContaining({ id: f.id, next: two })]);
  expect(linksOf(wb.session(one).state).filter((l) => l.edge === "recurrence")).toEqual([{ id: f.id, edge: "recurrence", direction: "out", case: two, loop: "posture", status: "followed" }]);
  expect(linksOf(s2.state).filter((l) => l.edge === "recurrence")).toEqual([{ id: f.id, edge: "recurrence", direction: "in", case: one, loop: "posture", status: "fired" }]);
  // the marking is at least the baseline's
  expect(s2.state.meta!.marking).toBe("TLP:AMBER");
});

test("overlap skip with an open previous case makes none and writes trigger.skipped in the open case, once", () => {
  const refs = decl({ overlap: "skip" });
  const one = tick(refs, "2026-12-07T09:00:00.000Z").made[0]!.case;
  const r = tick(refs, "2026-12-14T09:00:00.000Z");
  expect(r.made).toEqual([]);
  expect(r.skipped).toEqual(["posture/weekly/2026-12-14T00:00:00.000Z"]);
  expect(wb.session(one).state.trigger!.skipped).toEqual([expect.objectContaining({ id: "posture/weekly/2026-12-14T00:00:00.000Z", occurrence: "2026-12-14T00:00:00.000Z" })]);
  // the same tick again writes nothing more
  expect(tick(refs, "2026-12-14T09:00:00.000Z")).toMatchObject({ made: [], skipped: [] });
  expect(wb.session(one).state.trigger!.skipped).toHaveLength(1);
  expect(wb.session(one).state.skipped).toEqual([]);
});

test("a cap of 2 with five due occurrences (coalesce false) makes 2, 2, then 1 across three ticks", () => {
  const refs = decl({ schedule: { oncalendar: "daily", coalesce: false } });
  const n = (): number => tick(refs, "2026-12-05T09:00:00.000Z", { cap: 2 }).made.length;
  expect([n(), n(), n(), n()]).toEqual([2, 2, 1, 0]);
});

test("a manual trigger fires now, once per instant; a schedule has no source of occurrences it did not declare", () => {
  const refs = decl({ schedule: undefined, manual: true } as Partial<TriggerDecl>).map((r) => ({ loop: r.loop, decl: { id: "now", manual: true as const, question: "Run it" } }));
  at("2026-12-02T10:00:00.000Z");
  const r = fireManual(wb, refs, { loop: "posture", trigger: "now" }, { now: clock, mode: "sim" });
  expect(r.made).toHaveLength(1);
  const f = wb.session(r.made[0]!.case).state.trigger!.fired!;
  expect(f).toMatchObject({ kind: "manual", occurrence: "2026-12-02T10:00:00.000Z", at: "2026-12-02T10:00:00.000Z" });
  expect(fireManual(wb, refs, { loop: "posture", trigger: "now" }, { now: clock, mode: "sim" }).made).toEqual([]);
  expect(() => fireManual(wb, refs, { loop: "posture", trigger: "nope" }, { now: clock, mode: "sim" })).toThrow("no manual trigger");
});

test("a fired case in a real (non-synthetic) workbench is made on wall time, with no clock.bound", () => {
  wb.close();
  wb = Workbench.open(join(dir, "real"), { now: () => clock, onError: () => {} });
  const refs: TriggerRef[] = [{ loop: "posture", decl: { id: "now", manual: true, question: "Run it" } }];
  at("2026-12-02T10:00:00.000Z");
  const r = fireManual(wb, refs, { loop: "posture", trigger: "now" }, { now: clock, mode: "wall" });
  const s = wb.session(r.made[0]!.case);
  expect(s.entries().map((e) => e.type)).toEqual(["case.created", "case.loop_set", "trigger.fired"]);
  expect(s.state.trigger!.fired!.mode).toBe("wall");
  expect(Object.hasOwn(s.state, "clock")).toBe(false);
});

test("a trigger's objective is the case's objective (a registry id); with none the case has none, as before", () => {
  const withObjective = tick(decl({ objective: "synth-objective" }), "2026-12-07T09:00:00.000Z");
  expect(wb.session(withObjective.made[0]!.case).state.meta!.objective).toBe("synth-objective");
  const without = tick(decl({ id: "other" }), "2026-12-14T09:00:00.000Z");
  expect(wb.session(without.made[0]!.case).state.meta!.objective).toBeNull();
});
