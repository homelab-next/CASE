// Slice 20, Task 2: a loop manifest's `triggers` key, as `handoffs` is: optional, schema-listed, each trigger checked with its sentence, a duplicate id refused,
// inbox refused at load, and a loop without the key parses to the manifest it always did.
import { expect, test } from "bun:test";
import type { LoadedManifest } from "../../src/modules/manifests";
import { parseLoop } from "../../src/pipeline/loops";
import type { LoopManifest } from "../../src/pipeline/loops";

const inline = (id: string): Record<string, unknown> => ({ id, title: id, order: 1, runs: "agent", role: "frame", tools: [], schema: "frame-output", model: { provider: "scripted", model: "m", effort: null }, on_pass: null, on_fail: null });
const mini = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ kind: "loop", id: "posture", title: "Posture", version: 1, profile: "investigation", entry: "frame", stages: [inline("frame")], ...over });
const manifestOf = (body: Record<string, unknown>): LoadedManifest => ({ kind: "loop", id: String(body.id), title: "Posture", hash: "0".repeat(64), root: "/r", path: "/r/loops/x.yaml", dir: "/r/loops", body: body as never, text: null });

test("a loop with no triggers key has no triggers on its manifest", () => {
  const m = parseLoop(manifestOf(mini())) as LoopManifest;
  expect(Object.hasOwn(m, "triggers")).toBe(false);
});

test("a loop's triggers are kept, as declared", () => {
  const triggers = [{ id: "weekly", schedule: { oncalendar: "weekly" }, question: "What changed?", window: { last: "7d" }, link: { baseline: "previous" } }, { id: "now", manual: true }];
  const m = parseLoop(manifestOf(mini({ triggers }))) as LoopManifest;
  expect(m.triggers).toEqual(triggers as never);
});

test("a bad trigger is refused with its sentence; a duplicate id, and an inbox, too", () => {
  expect(parseLoop(manifestOf(mini({ triggers: [{ id: "w", schedule: { oncalendar: "monthly" } }] })))).toContain("OnCalendar is hourly, daily, weekly");
  expect(parseLoop(manifestOf(mini({ triggers: [{ id: "w", manual: true }, { id: "w", manual: true }] })))).toBe('trigger "w" is declared twice');
  expect(parseLoop(manifestOf(mini({ triggers: [{ id: "w", inbox: "triage" }] })))).toBe("trigger w: CASE has no inbox lane");
  expect(parseLoop(manifestOf(mini({ triggers: [{ id: "w", schedule: { oncalendar: "weekly" }, cron: "x" }] })))).toContain("cron is not accepted");
  expect(typeof parseLoop(manifestOf(mini({ triggers: "weekly" })))).toBe("string");
});

test("a trigger's objective is kept as declared, and a bad one is refused with its sentence", () => {
  const triggers = [{ id: "weekly", schedule: { oncalendar: "weekly" }, objective: "synth-objective" }];
  expect((parseLoop(manifestOf(mini({ triggers }))) as LoopManifest).triggers).toEqual(triggers as never);
  expect(parseLoop(manifestOf(mini({ triggers: [{ id: "weekly", schedule: { oncalendar: "weekly" }, objective: "Not An Id" }] })))).toContain("objective is the id of an objective");
});
