// The effect table's format and limits are PATH's (v0.13.0), kept here beside the fold; this holds the two equal, and the reader the workbench uses is PATH's own.
import { expect, test } from "bun:test";
import { EFFECT_ACTIONS as P_ACTIONS, EFFECT_FORMAT as P_FORMAT, EFFECT_ROLES as P_ROLES, effectTableProblem as pProblem, readEffectTable as pRead, writeEffectTable } from "pivot/synth/effects/table";
import { EFFECTS_LIMITS as P_LIMITS, EFFECTS_MAX_LAKE_BYTES as P_MAX } from "pivot/synth/effects/limits";
import { EFFECT_ACTIONS, EFFECT_FORMAT, EFFECT_ROLES, EFFECTS_LIMITS, EFFECTS_MAX_LAKE_BYTES } from "../../src/core/effects";
import { effectTableProblem, readEffectTable } from "../../src/modules/effect-table";

const table = { format: 1, lake_digest: "a".repeat(64), beats: [
  { id: "b1", storyline: "contain-takes", role: "harm", stops: [{ action: "isolate_host", target: { type: "host", value: "srv-01" }, until: "2026-10-02T23:00:00.000Z" }], revealed_by: null, rows: [{ table: "dns", rowid: 3, ts: "2026-10-01T09:00:00.000Z" }] },
  { id: "b2", storyline: "contain-takes", role: "response", stops: [], revealed_by: "b1", rows: [{ table: "flows", rowid: 9, ts: "2026-10-01T10:00:00.000Z" }] },
] };

test("the format, kinds, roles and every cap are PATH's", () => {
  expect(EFFECT_FORMAT).toBe(P_FORMAT);
  expect([...EFFECT_ACTIONS]).toEqual([...P_ACTIONS]);
  expect([...EFFECT_ROLES]).toEqual([...P_ROLES]);
  expect(EFFECTS_LIMITS).toEqual({ ...P_LIMITS });
  expect(EFFECTS_MAX_LAKE_BYTES).toBe(P_MAX);
  expect(EFFECTS_LIMITS).toMatchObject({ beats_per_storyline: 8, rows_per_beat: 2000, stops_per_beat: 4, file_bytes: 262144 });
});

test("the reader agrees with PATH's on a good table, and on every case of the problem matrix", () => {
  const bytes = writeEffectTable(table as never);
  expect(readEffectTable(bytes)).toEqual(pRead(bytes) as never);
  const bad: [string, unknown][] = [
    ["not an object", []], ["format 2", { ...table, format: 2 }], ["extra key", { ...table, extra: 1 }], ["digest case", { ...table, lake_digest: "A".repeat(64) }],
    ["beat id", { ...table, beats: [{ ...table.beats[0], id: "B1" }] }], ["no stops", { ...table, beats: [{ ...table.beats[0], stops: [] }] }],
    ["alias target", { ...table, beats: [{ ...table.beats[0], stops: [{ action: "isolate_host", target: { type: "host", value: "srv 01" }, until: "2026-10-02T23:00:00.000Z" }] }] }],
    ["until no ms", { ...table, beats: [{ ...table.beats[0], stops: [{ action: "isolate_host", target: { type: "host", value: "srv-01" }, until: "2026-10-02T23:00:00Z" }] }] }],
    ["rowid string", { ...table, beats: [{ ...table.beats[0], rows: [{ table: "dns", rowid: "3", ts: "2026-10-01T09:00:00.000Z" }] }] }],
    ["unsorted rows", { ...table, beats: [{ ...table.beats[0], rows: [{ table: "dns", rowid: 5, ts: "2026-10-01T09:00:00.000Z" }, { table: "dns", rowid: 3, ts: "2026-10-01T09:00:00.000Z" }] }] }],
    ["response reveals non-harm", { ...table, beats: [table.beats[0], { ...table.beats[1], revealed_by: "b9" }] }],
    ["2001 rows", { ...table, beats: [{ ...table.beats[0], rows: Array.from({ length: 2001 }, (_, i) => ({ table: "dns", rowid: i + 1, ts: "2026-10-01T09:00:00.000Z" })) }] }],
  ];
  for (const [name, t] of bad) {
    const mine = effectTableProblem(t);
    expect(mine, name).toBe(pProblem(t));
    expect(typeof mine, name).toBe("string");
  }
  expect(effectTableProblem(table)).toBeNull();
  expect(readEffectTable(new Uint8Array(262145))).toBe(pRead(new Uint8Array(262145)));
  expect(typeof readEffectTable(new TextEncoder().encode('{"format":1,"format":1}'))).toBe("string");
});
