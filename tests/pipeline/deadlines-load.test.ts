// Slice 20, Task 3 Part B: a loop manifest's `deadlines` key, as `triggers` is: optional, schema-listed, each deadline checked with its sentence, a duplicate id
// refused, a handoff's `on_deadline` naming a declared deadline, and a loop without the key parses to the manifest it always did.
import { expect, test } from "bun:test";
import type { LoadedManifest } from "../../src/modules/manifests";
import { parseLoop } from "../../src/pipeline/loops";
import type { LoopManifest } from "../../src/pipeline/loops";

const inline = (id: string): Record<string, unknown> => ({ id, title: id, order: 1, runs: "agent", role: "frame", tools: [], schema: "frame-output", model: { provider: "scripted", model: "m", effort: null }, on_pass: null, on_fail: null });
const mini = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ kind: "loop", id: "posture", title: "Posture", version: 1, profile: "investigation", entry: "frame", stages: [inline("frame")], ...over });
const manifestOf = (body: Record<string, unknown>): LoadedManifest => ({ kind: "loop", id: String(body.id), title: "Posture", hash: "0".repeat(64), root: "/r", path: "/r/loops/x.yaml", dir: "/r/loops", body: body as never, text: null });
const D = { id: "report-due", starts: "fired", within: "2d", product: { kind: "assessment" } };

test("a loop with no deadlines key has none on its manifest, and its manifest is as it was", () => {
  expect(Object.hasOwn(parseLoop(manifestOf(mini())) as LoopManifest, "deadlines")).toBe(false);
});

test("a loop's deadlines are kept as declared; a bad one is refused with its sentence, a duplicate id too", () => {
  expect((parseLoop(manifestOf(mini({ deadlines: [D, { ...D, id: "two", starts: { signed: "frame" } }] }))) as LoopManifest).deadlines).toEqual([D, { ...D, id: "two", starts: { signed: "frame" } }] as never);
  expect(parseLoop(manifestOf(mini({ deadlines: [{ ...D, within: "30s" }] })))).toContain("1 minute to 400 days");
  expect(parseLoop(manifestOf(mini({ deadlines: [D, D] })))).toBe('deadline "report-due" is declared twice');
  expect(typeof parseLoop(manifestOf(mini({ deadlines: "soon" })))).toBe("string");
  expect(parseLoop(manifestOf(mini({ deadlines: [{ ...D, starts: { signed: "nowhere" } }] })))).toContain('"nowhere" is not a stage of this loop');
});

test("a handoff fired by a deadline names a declared deadline; its on_lapse names a handoff that is fired by it", () => {
  const late = { id: "late", edge: "notify", owner_seat: "soc-lead", on_deadline: "report-due" };
  expect(typeof parseLoop(manifestOf(mini({ deadlines: [D], handoffs: [late] })))).toBe("object");
  expect(parseLoop(manifestOf(mini({ deadlines: [D], handoffs: [{ ...late, on_deadline: "other" }] })))).toBe('handoff "late": on_deadline names "other", which is no deadline of this loop');
  expect(parseLoop(manifestOf(mini({ handoffs: [late] })))).toBe('handoff "late": on_deadline names "report-due", which is no deadline of this loop');
  expect(parseLoop(manifestOf(mini({ deadlines: [{ ...D, on_lapse: "ghost" }], handoffs: [late] })))).toBe('deadline "report-due": on_lapse names "ghost", which is no handoff of this loop');
  expect(parseLoop(manifestOf(mini({ deadlines: [{ ...D, on_lapse: "late" }], handoffs: [late] })))).toEqual(expect.objectContaining({ id: "posture" }));
  expect(parseLoop(manifestOf(mini({ deadlines: [{ ...D, on_lapse: "other" }], handoffs: [late, { id: "other", edge: "notify", owner_seat: "x", on_product: { kind: "assessment" } }] })))).toBe('deadline "report-due": on_lapse names "other", which is not fired by this deadline');
});
