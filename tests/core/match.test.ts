// Slice 23, task 4b (loop #12): the match of an activity descriptor against the exercise registry is deterministic, in code, and says only a verdict, a count of extras and the registry's version: never a row, an id, a host or
// a window of the registry. A descriptor holds at most 64 values; a registry at most 12 exercises. Synthetic names and the documentation address ranges only.
import { expect, test } from "bun:test";
import { descriptorProblem, inCidr, MATCH_LIMITS, matchOf, matchOutputProblem, registryProblem } from "../../src/core/match";
import type { Descriptor, RegistryExercise } from "../../src/core/match";

const E1: RegistryExercise = { id: "EXR-1", window: { from: "2026-10-01T10:00:00.000Z", to: "2026-10-01T14:00:00.000Z" }, hosts: ["ws-1", "ws-2"], accounts: ["a.one"], source_ranges: ["203.0.113.0/28"], kind: "drill" };
const E2: RegistryExercise = { id: "EXR-2", window: { from: "2026-10-02T00:00:00.000Z", to: "2026-10-02T06:00:00.000Z" }, hosts: ["ws-9"], accounts: ["a.two"], source_ranges: ["192.0.2.45/32"], kind: "pen-test" };
const V = "a".repeat(64);
const win = { from: "2026-10-01T11:00:00.000Z", to: "2026-10-01T12:00:00.000Z" };
const d = (over: Partial<Descriptor>): Descriptor => ({ hosts: ["ws-1"], accounts: ["a.one"], addresses: ["203.0.113.5"], window: win, ...over });

test("every value covered by one exercise whose window holds the descriptor's: exercise, no extras", () => {
  expect(matchOf(d({}), [E1, E2], V)).toEqual({ verdict: "exercise", extras: 0, registry_version: V });
});

test("a value the exercise does not cover is an extra: partial; a source address outside its ranges is one", () => {
  expect(matchOf(d({ addresses: ["198.51.100.9"] }), [E1, E2], V)).toEqual({ verdict: "partial", extras: 1, registry_version: V });
  expect(matchOf(d({ hosts: ["ws-1", "ws-7"], addresses: ["198.51.100.9"] }), [E1, E2], V)).toEqual({ verdict: "partial", extras: 2, registry_version: V });
});

test("a window no exercise overlaps, or nothing the registry covers: not-exercise, every value an extra", () => {
  expect(matchOf(d({ window: { from: "2026-10-03T00:00:00.000Z", to: "2026-10-03T01:00:00.000Z" } }), [E1, E2], V)).toEqual({ verdict: "not-exercise", extras: 3, registry_version: V });
  expect(matchOf(d({ hosts: ["ws-7"], accounts: ["a.x"], addresses: ["198.51.100.9"] }), [E1, E2], V)).toEqual({ verdict: "not-exercise", extras: 3, registry_version: V });
});

test("a window only partly inside the exercise is partial even when every value is covered; it is a count of one", () => {
  const r = matchOf(d({ window: { from: "2026-10-01T13:00:00.000Z", to: "2026-10-01T15:00:00.000Z" } }), [E1], V);
  expect(r.verdict).toBe("partial");
  expect(r.extras).toBe(1);
});

test("it is the same however the registry and the descriptor are ordered", () => {
  expect(matchOf(d({}), [E2, E1], V)).toEqual(matchOf(d({}), [E1, E2], V));
  expect(matchOf(d({ hosts: ["ws-2", "ws-1"] }), [E1], V)).toEqual(matchOf(d({ hosts: ["ws-1", "ws-2"] }), [E1], V));
});

test("the output is exactly three keys and never a registry value", () => {
  const out = matchOf(d({}), [E1, E2], V);
  expect(Object.keys(out).sort()).toEqual(["extras", "registry_version", "verdict"]);
  const text = JSON.stringify(out);
  for (const secret of ["EXR-1", "EXR-2", "ws-2", "a.two", "203.0.113.0/28", "192.0.2.45"]) expect(text).not.toContain(secret);
});

test("a CIDR range holds the addresses inside it and none outside; a bad one holds none", () => {
  expect(inCidr("203.0.113.15", "203.0.113.0/28")).toBe(true);
  expect(inCidr("203.0.113.16", "203.0.113.0/28")).toBe(false);
  expect(inCidr("192.0.2.45", "192.0.2.45/32")).toBe(true);
  expect(inCidr("192.0.2.46", "192.0.2.45/32")).toBe(false);
  expect(inCidr("not-an-address", "192.0.2.0/24")).toBe(false);
  expect(inCidr("192.0.2.1", "192.0.2.0/33")).toBe(false);
});

test("a descriptor holds at most 64 values in all and a registry at most 12 exercises: at the cap it is fine, one over is refused", () => {
  const values = (n: number): string[] => Array.from({ length: n }, (_, i) => `h-${i}`);
  expect(descriptorProblem(d({ hosts: values(64), accounts: [], addresses: [] }))).toBeNull();
  expect(descriptorProblem(d({ hosts: values(64), accounts: ["a"], addresses: [] }))).toContain("64");
  expect(descriptorProblem(d({ hosts: values(32), accounts: values(32), addresses: ["203.0.113.1"] }))).toContain("64");
  const ex = (n: number): RegistryExercise[] => Array.from({ length: n }, (_, i) => ({ ...E1, id: `EXR-${i}` }));
  expect(registryProblem({ exercises: ex(12) })).toBeNull();
  expect(registryProblem({ exercises: ex(13) })).toContain("12");
  expect(MATCH_LIMITS).toMatchObject({ values: 64, exercises: 12 });
});

test("a descriptor and a registry are exactly their shapes: key sets, types, a window of two instants in order", () => {
  expect(descriptorProblem(d({}))).toBeNull();
  expect(descriptorProblem({ ...d({}), extra: 1 })).toContain("extra");
  expect(descriptorProblem({ ...d({}), hosts: "ws-1" })).toContain("hosts");
  expect(descriptorProblem(d({ window: { from: win.to, to: win.from } }))).toContain("window");
  expect(registryProblem({ exercises: [{ ...E1, extra: 1 }] })).toContain("extra");
  expect(registryProblem({ exercises: [{ ...E1, window: { from: E1.window.to, to: E1.window.from } }] })).toContain("window");
  expect(registryProblem({ exercises: [E1, { ...E1 }] })).toContain("twice");
});

test("an output is exactly {verdict, extras, registry_version}: its enum, a count no more than the descriptor's, a lowercase sha256, and the relations a verdict implies", () => {
  const ok = { verdict: "partial", extras: 1, registry_version: V };
  expect(matchOutputProblem(ok, d({}))).toBeNull();
  expect(matchOutputProblem({ ...ok, id: "EXR-1" }, null)).toContain("id");
  expect(matchOutputProblem({ verdict: "partial", extras: 1 }, null)).toContain("registry_version");
  expect(matchOutputProblem({ ...ok, verdict: "bogus" }, null)).toContain("verdict");
  expect(matchOutputProblem({ ...ok, extras: -1 }, null)).toContain("extras");
  expect(matchOutputProblem({ ...ok, registry_version: "x" }, null)).toContain("registry_version");
  expect(matchOutputProblem({ ...ok, extras: 4 }, d({}))).toContain("extras");
  expect(matchOutputProblem({ verdict: "exercise", extras: 1, registry_version: V }, d({}))).toContain("exercise");
  expect(matchOutputProblem({ verdict: "not-exercise", extras: 2, registry_version: V }, d({}))).toContain("not-exercise");
});
