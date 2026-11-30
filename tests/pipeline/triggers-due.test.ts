// Slice 20, Task 2: what a tick fires is a pure fold of the triggers, their history, the clock and the source (replay == live).
import { expect, test } from "bun:test";
import type { TriggerDecl } from "../../src/core/trigger";
import { dueTriggers, firedId, triggerKey } from "../../src/pipeline/triggers";
import type { EventSource, TriggerHistory, TriggerRef } from "../../src/pipeline/triggers";

const SINCE = "2026-11-30T00:00:00.000Z";
const weekly = (over: Partial<TriggerDecl> = {}): TriggerRef => ({ loop: "posture", decl: { id: "weekly", schedule: { oncalendar: "weekly" }, ...over } });
const none: TriggerHistory = { fired: [], skipped: [] };
const plan = (refs: TriggerRef[], now: string, hist: Record<string, TriggerHistory> = {}, extra: { cap?: number; source?: EventSource | null } = {}) =>
  dueTriggers({ triggers: refs, history: (k) => hist[k] ?? none, now, since: SINCE, cap: extra.cap ?? 16, source: extra.source ?? null });
const ids = (p: ReturnType<typeof plan>): string[] => p.fire.map((d) => d.id);

test("a weekly trigger over three weeks fires three distinct occurrences, one tick at a time; a second tick at the same instant fires none", () => {
  const hist: Record<string, TriggerHistory> = {};
  const seen: string[] = [];
  for (const now of ["2026-12-07T09:00:00.000Z", "2026-12-14T09:00:00.000Z", "2026-12-21T09:00:00.000Z"]) {
    const p = plan([weekly()], now, hist);
    expect(p.fire).toHaveLength(1);
    const d = p.fire[0]!;
    seen.push(d.id);
    hist[triggerKey("posture", "weekly")] = { fired: [...(hist[triggerKey("posture", "weekly")]?.fired ?? []), { occurrence: d.occurrence, case: `CASE-${seen.length}`, open: false }], skipped: [] };
    expect(plan([weekly()], now, hist).fire).toEqual([]);
  }
  expect(seen).toEqual([firedId("posture", "weekly", "2026-12-07T00:00:00.000Z"), firedId("posture", "weekly", "2026-12-14T00:00:00.000Z"), firedId("posture", "weekly", "2026-12-21T00:00:00.000Z")]);
});

test("a three-week jump: coalesce (the default) fires the latest and folds two; coalesce false fires all three", () => {
  const now = "2026-12-21T09:00:00.000Z";
  const a = plan([weekly()], now);
  expect(a.fire.map((d) => [d.occurrence, d.coalesced])).toEqual([["2026-12-21T00:00:00.000Z", 2]]);
  const b = plan([weekly({ schedule: { oncalendar: "weekly", coalesce: false } })], now);
  expect(b.fire.map((d) => [d.occurrence, d.coalesced])).toEqual([["2026-12-07T00:00:00.000Z", 0], ["2026-12-14T00:00:00.000Z", 0], ["2026-12-21T00:00:00.000Z", 0]]);
});

test("nothing before `since` is due: no backfill", () => {
  expect(plan([weekly()], "2026-11-30T00:00:00.000Z").fire).toEqual([]);
  expect(plan([weekly()], "2026-12-06T23:00:00.000Z").fire).toEqual([]);
});

test("overlap skip with an open previous case fires none and plans a skip in that case, once consumed it is not due again; allow fires", () => {
  const open: Record<string, TriggerHistory> = { [triggerKey("posture", "weekly")]: { fired: [{ occurrence: "2026-12-07T00:00:00.000Z", case: "CASE-1", open: true }], skipped: [] } };
  const p = plan([weekly()], "2026-12-14T09:00:00.000Z", open);
  expect(p.fire).toEqual([]);
  expect(p.skip).toEqual([{ case: "CASE-1", id: firedId("posture", "weekly", "2026-12-14T00:00:00.000Z"), occurrence: "2026-12-14T00:00:00.000Z" }]);
  const after: Record<string, TriggerHistory> = { [triggerKey("posture", "weekly")]: { fired: open[triggerKey("posture", "weekly")]!.fired, skipped: ["2026-12-14T00:00:00.000Z"] } };
  expect(plan([weekly()], "2026-12-14T09:00:00.000Z", after)).toEqual({ fire: [], skip: [] });
  expect(ids(plan([weekly({ overlap: "allow" })], "2026-12-14T09:00:00.000Z", open))).toEqual([firedId("posture", "weekly", "2026-12-14T00:00:00.000Z")]);
});

const source = (n: number): EventSource => ({
  due: (_s, after, until) => Array.from({ length: n }, (_, k) => ({ key: `item-${k + 1}`, at: new Date(Date.parse("2026-12-01T00:00:00.000Z") + k * 3_600_000).toISOString(), observables: [], window: { from: null, to: null } }))
    .filter((e) => e.at > after && e.at <= until),
});

test("a cap of 2 with 5 due events fires 2, then 2, then 1 across three ticks, none dropped", () => {
  const ev: TriggerRef = { loop: "triage", decl: { id: "closed", event: "alert.item", overlap: "allow" } };
  const hist: Record<string, TriggerHistory> = {};
  const got: string[][] = [];
  for (let tick = 0; tick < 4; tick++) {
    const p = plan([ev], "2026-12-02T00:00:00.000Z", hist, { cap: 2, source: source(5) });
    got.push(p.fire.map((d) => d.occurrence));
    hist[triggerKey("triage", "closed")] = { fired: [...(hist[triggerKey("triage", "closed")]?.fired ?? []), ...p.fire.map((d) => ({ occurrence: d.occurrence, case: "CASE-x", open: false }))], skipped: [] };
  }
  expect(got).toEqual([["item-1", "item-2"], ["item-3", "item-4"], ["item-5"], []]);
});

test("a real setup has no event source: an event trigger fires nothing and raises nothing; the order is (instant, loop, trigger, key)", () => {
  expect(plan([{ loop: "triage", decl: { id: "closed", event: "alert.item" } }], "2026-12-02T00:00:00.000Z").fire).toEqual([]);
  const refs: TriggerRef[] = [{ loop: "b", decl: { id: "t", schedule: { oncalendar: "daily" } } }, { loop: "a", decl: { id: "t", schedule: { oncalendar: "daily" } } }];
  expect(ids(plan(refs, "2026-12-01T09:00:00.000Z"))).toEqual(["a/t/2026-12-01T00:00:00.000Z", "b/t/2026-12-01T00:00:00.000Z"]);
});
