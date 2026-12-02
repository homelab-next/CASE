// The effect rule (slice 25, R1): takes / does not take is a pure function of the effect table and the recorded actions. Synthetic tables only.
import { expect, test } from "bun:test";
import { ACTION_LIMITS, effectState, rowEffects, rowsOfAction, stateHash } from "../../src/core/effects";
import type { ActionRef, EffectBeat, EffectTable } from "../../src/core/effects";

const T = (h: number, m = 0, s = 0, d = 1): string => `2026-10-0${d}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.000Z`;
const U = T(23, 0, 0, 2);
const rows = (table: string, from: number, n: number, ts: (i: number) => string): EffectBeat["rows"] => Array.from({ length: n }, (_, i) => ({ table, rowid: from + i, ts: ts(i) }));
// ts of row i: every hour from the 1st 00:00
const hourly = (i: number): string => new Date(Date.parse(T(0)) + i * 3_600_000).toISOString();
const beat = (id: string, role: EffectBeat["role"], stops: EffectBeat["stops"], revealed_by: string | null, r: EffectBeat["rows"]): EffectBeat => ({ id, storyline: "contain-takes", role, stops, revealed_by, rows: r });
const stop = (action: "isolate_host" | "disable_account", value: string, until = U): EffectBeat["stops"][number] => ({ action, target: { type: action === "isolate_host" ? "host" : "account", value }, until });
const table: EffectTable = { format: 1, lake_digest: "0".repeat(64), beats: [
  beat("b1", "harm", [stop("isolate_host", "srv-01")], null, rows("dns", 1, 48, hourly)),
  beat("b2", "response", [], "b1", rows("flows", 100, 5, (i) => hourly(30 + i))),
  beat("b3", "collateral", [stop("isolate_host", "srv-01")], null, rows("flows", 1, 24, hourly)),
  beat("b4", "harm", [stop("disable_account", "alice")], null, rows("winsec", 1, 10, hourly)),
  beat("b5", "harm", [stop("isolate_host", "relay-01"), stop("disable_account", "bob")], null, rows("winsec", 50, 10, hourly)),
] };
const act = (id: string, kind: ActionRef["kind"], target: string, at: string, seq: number): ActionRef => ({ id, kind, target, at, seq });
const stopped = (a: ActionRef[]): Record<string, string | null> => Object.fromEntries(effectState(table, a).beats.map((b) => [b.id, b.stoppedFrom]));

test("an empty store changes nothing", () => {
  expect(stopped([])).toEqual({ b1: null, b2: null, b3: null, b4: null, b5: null });
  const e = rowEffects(table, effectState(table, []));
  expect(e.delete).toEqual([]);
  expect(e.restore).toEqual([]);
  expect(e.hidden).toHaveLength(5);
});

test("the right kind on the exact target stops the harm and collateral beats and reveals the response; a wrong entity does not", () => {
  expect(stopped([act("A-0001", "isolate_host", "srv-01", T(10), 1)])).toEqual({ b1: T(10), b2: T(10), b3: T(10), b4: null, b5: null });
  // the account that was not the one used, the host that was not the one used
  expect(stopped([act("A-0001", "disable_account", "bob", T(10), 1)])).toEqual({ b1: null, b2: null, b3: null, b4: null, b5: T(10) });
  expect(stopped([act("A-0001", "isolate_host", "srv-02", T(10), 1)])).toEqual({ b1: null, b2: null, b3: null, b4: null, b5: null });
  // a wrong kind on a matching name: disabling an account named like the host
  expect(stopped([act("A-0001", "disable_account", "srv-01", T(10), 1)])).toEqual({ b1: null, b2: null, b3: null, b4: null, b5: null });
  expect(stopped([act("A-0001", "isolate_host", "alice", T(10), 1)])).toEqual({ b1: null, b2: null, b3: null, b4: null, b5: null });
});

test("a target is compared exactly: no alias takes", () => {
  for (const alias of ["SRV-01", "srv-01 ", " srv-01", "srv-01.", "srv-01.corp.example", "corp\\srv-01", "srv-01@corp.example", "192.0.2.10", "srv-0１", "srv​-01", "srv-0l", ""]) {
    expect(stopped([act("A-0001", "isolate_host", alias, T(10), 1)]), JSON.stringify(alias)).toEqual({ b1: null, b2: null, b3: null, b4: null, b5: null });
  }
  for (const alias of ["Alice", "alice ", "alice@corp.example", "corp\\alice", "alice."]) {
    expect(stopped([act("A-0001", "disable_account", alias, T(10), 1)]), JSON.stringify(alias)).toEqual({ b1: null, b2: null, b3: null, b4: null, b5: null });
  }
  // a numeric-looking target is a string like any other
  expect(stopped([act("A-0001", "isolate_host", "1", T(10), 1)]).b1).toBeNull();
});

test("an action at the stop's until takes, one second over does not", () => {
  expect(stopped([act("A-0001", "isolate_host", "srv-01", U, 1)]).b1).toBe(U);
  expect(stopped([act("A-0001", "isolate_host", "srv-01", T(23, 0, 1, 2), 1)]).b1).toBeNull();
  expect(stopped([act("A-0001", "isolate_host", "srv-01", T(22, 59, 59, 2), 1)]).b1).toBe(T(22, 59, 59, 2));
});

test("the first matching action in store order decides, even when a later one is earlier in time; a late one first does not shadow a good one", () => {
  const first = act("A-0001", "isolate_host", "srv-01", T(10, 0, 0), 1), second = act("A-0002", "isolate_host", "srv-01", T(10, 0, 0), 2);
  expect(effectState(table, [first, second]).beats[0]).toEqual({ id: "b1", stoppedFrom: T(10), by: "A-0001" });
  expect(effectState(table, [second, first]).beats[0]).toEqual({ id: "b1", stoppedFrom: T(10), by: "A-0002" });
  // an action past until does not take and does not shadow the next
  const late = act("A-0001", "isolate_host", "srv-01", T(23, 0, 1, 2), 1), ok = act("A-0002", "isolate_host", "srv-01", T(5), 2);
  expect(effectState(table, [late, ok]).beats[0]).toEqual({ id: "b1", stoppedFrom: T(5), by: "A-0002" });
});

test("a beat with two stops is stopped by either; a beat stopped by one action is not changed by a later one", () => {
  expect(stopped([act("A-0001", "disable_account", "bob", T(3), 1)]).b5).toBe(T(3));
  expect(stopped([act("A-0001", "isolate_host", "relay-01", T(3), 1)]).b5).toBe(T(3));
  const s = effectState(table, [act("A-0001", "isolate_host", "relay-01", T(3), 1), act("A-0002", "disable_account", "bob", T(2), 2)]);
  expect(s.beats[4]).toEqual({ id: "b5", stoppedFrom: T(3), by: "A-0001" });
});

test("only rows strictly after the action's instant are hidden or shown", () => {
  const at = T(10); // row i of b1 is at hour i, so the row at hour 10 is rowid 11
  const e = rowEffects(table, effectState(table, [act("A-0001", "isolate_host", "srv-01", at, 1)]));
  const dns = e.delete.filter((r) => r.table === "dns").map((r) => r.rowid);
  expect(dns[0]).toBe(12);
  expect(dns).toHaveLength(48 - 11);
  expect(dns).not.toContain(11);
  // collateral flows rows 1..24: the one at hour 10 is rowid 11, kept; later ones masked
  const flows = e.delete.filter((r) => r.table === "flows").map((r) => r.rowid);
  expect(flows[0]).toBe(12);
  // the response rows (hours 30..34) all come after
  expect(e.restore).toEqual([100, 101, 102, 103, 104].map((rowid) => ({ table: "flows", rowid })));
  // a response row at or before the instant stays hidden
  const late = rowEffects(table, effectState(table, [act("A-0001", "isolate_host", "srv-01", T(0, 0, 0, 2), 1)]));
  expect(late.restore.map((r) => r.rowid)).toEqual([100, 101, 102, 103, 104].filter((id) => Date.parse(hourly(30 + id - 100)) > Date.parse(T(0, 0, 0, 2))));
  expect(late.hidden).toHaveLength(5);
  // the row exactly at the instant is not touched
  const at2 = hourly(40);
  const only = rowEffects({ ...table, beats: [beat("b1", "harm", [stop("isolate_host", "srv-01", T(23, 0, 0, 5))], null, [{ table: "dns", rowid: 1, ts: at2 }])] }, effectState({ ...table, beats: [beat("b1", "harm", [stop("isolate_host", "srv-01", T(23, 0, 0, 5))], null, [])] }, [act("A-0001", "isolate_host", "srv-01", at2, 1)]));
  expect(only.delete).toEqual([]);
});

test("replay equals live: folding the same actions twice gives the same state hash; a different order or action gives another", () => {
  const a = [act("A-0001", "isolate_host", "srv-01", T(10), 1), act("A-0002", "disable_account", "alice", T(11), 2)];
  expect(stateHash(effectState(table, a))).toBe(stateHash(effectState(table, [...a])));
  expect(stateHash(effectState(table, a))).not.toBe(stateHash(effectState(table, [a[0]!])));
  expect(rowEffects(table, effectState(table, a))).toEqual(rowEffects(table, effectState(table, a)));
  expect(stateHash(effectState(table, []))).toBe(stateHash(effectState(table, [])));
});

test("0, 1 and 64 actions fold; a re-apply of the same list is the same", () => {
  const many = Array.from({ length: ACTION_LIMITS.per_setup }, (_, i) => act(`A-${String(i + 1).padStart(4, "0")}`, i % 2 === 0 ? "isolate_host" : "disable_account", i % 2 === 0 ? `h-${i}` : `u-${i}`, T(1 + (i % 20)), i + 1));
  expect(effectState(table, many).beats.every((b) => b.stoppedFrom === null)).toBe(true);
  expect(effectState(table, [...many, act("A-0065", "isolate_host", "srv-01", T(12), 65)]).beats[0]!.by).toBe("A-0065");
  expect(effectState(table, [many[0]!]).beats).toHaveLength(5);
});

test("rowsOfAction counts the rows one action adds to the world's changes", () => {
  const n = rowsOfAction(table, [], act("A-0001", "isolate_host", "srv-01", T(10), 1));
  expect(n).toBe(37 + 13 + 5);
  expect(rowsOfAction(table, [act("A-0001", "isolate_host", "srv-01", T(10), 1)], act("A-0002", "isolate_host", "srv-01", T(11), 2))).toBe(0);
  expect(rowsOfAction(table, [], act("A-0001", "isolate_host", "nobody", T(10), 1))).toBe(0);
});
