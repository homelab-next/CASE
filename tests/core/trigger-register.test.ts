// Slice 21, Task 3: the register event subjects and the register a firing carries (`trigger.fired.register`), pure. Every field of the payload is checked: a fired
// register of a wrong type, an extra field, a key that is not the key of its subject's shape, 17 entities, a claim's signer on an expiry, an occurrence that is not
// `<register>/<key>/<n>/<reason>` or a register on a firing that is not an event is malformed, so the fold skips it.
import { expect, test } from "bun:test";
import { keyOf } from "../../src/core/register";
import { applyTrigger, initial, recurrenceLinks } from "../../src/core/state";
import { EVENT_SUBJECTS, isFired, isFollowed, registerOccurrence, triggerProblem } from "../../src/core/trigger";
import type { Entry } from "../../src/core/types";

const SUBJECT = { control: "c-patched", entities: ["host-a.example", "host-b.example"] };
const KEY = keyOf(SUBJECT);
const register = (over: Record<string, unknown> = {}) => ({ register: "exceptions", key: KEY, n: 1, reason: "expiry", source_case: "CASE-4", subject: SUBJECT, ...over });
const fired = (reg: Record<string, unknown> = register(), over: Record<string, unknown> = {}) => {
  const occurrence = registerOccurrence(String(reg.register), String(reg.key), Number(reg.n), String(reg.reason));
  return {
    id: `exception-review/lapsed/${occurrence}`, loop: "exception-review", trigger: "lapsed", kind: "event", occurrence, at: "2026-12-04T10:00:00.000Z", mode: "sim", oncalendar: null,
    previous: null, baseline: null, coalesced: 0, register: reg, ...over,
  };
};
const E = (type: string, payload: unknown, actor: unknown = { kind: "system", id: "engine" }): Entry => ({ seq: 2, ts: "2026-12-04T10:00:00.000Z", case: "CASE-9", actor, type, payload, cause: null, run: null, stage: null, job: null, prev_hash: "", hash: "" }) as unknown as Entry;
const base = () => ({ ...initial(), meta: { id: "CASE-9" } as never });

test("the two register subjects are event subjects a loop may declare, and an unknown one is not", () => {
  expect(EVENT_SUBJECTS).toContain("register.expiry");
  expect(EVENT_SUBJECTS).toContain("register.claim");
  expect(triggerProblem({ id: "lapsed", event: "register.expiry", overlap: "allow" })).toBeNull();
  expect(triggerProblem({ id: "claimed", event: "register.claim", overlap: "allow" })).toBeNull();
  expect(triggerProblem({ id: "x", event: "register.expired" })).toMatch(/event is one of/);
});

test("the occurrence of a register event is <register>/<key>/<n>/<reason>", () => {
  expect(registerOccurrence("poam", KEY, 3, "claim")).toBe(`poam/${KEY}/3/claim`);
});

test("a firing that carries a register is well formed; one without it is as it always was", () => {
  expect(isFired(fired())).toBe(true);
  expect(isFired(fired(register({ register: "poam", reason: "claim", claimed_by: { person: "analyst" } })))).toBe(true);
  expect(isFired(fired(register({ register: "poam", reason: "claim", claimed_by: { persona: "persona-ao" } })))).toBe(true);
  const { register: _r, ...plain } = fired();
  expect(isFired({ ...plain, kind: "schedule", occurrence: "2026-12-07T00:00:00.000Z", id: "l/t/2026-12-07T00:00:00.000Z", oncalendar: "weekly" })).toBe(true);
});

test("every field of a fired register is checked: type, length, enum and unknown fields", () => {
  const bad: [string, Record<string, unknown>][] = [
    ["an unknown register", register({ register: "systems" })],
    ["a key that is not a key", register({ key: "c-patched" })],
    ["an n of 0", register({ n: 0 })],
    ["an n of 1.5", register({ n: 1.5 })],
    ["an unknown reason", register({ reason: "revoked" })],
    ["a source case that is not a case id", register({ source_case: "../CASE-4" })],
    ["no source case", (({ source_case: _s, ...r }) => r)(register())],
    ["an unknown field", register({ extra: 1 })],
    ["no subject", (({ subject: _s, ...r }) => r)(register())],
    ["a subject with an extra field", register({ subject: { ...SUBJECT, extra: 1 } })],
    ["no entities", register({ subject: { control: "c-patched", entities: [] } })],
    ["17 entities", register({ subject: { control: "c-patched", entities: Array.from({ length: 17 }, (_, i) => `h${i}.example`) } })],
    ["an entity of 201 characters", register({ subject: { control: "c-patched", entities: ["h".repeat(201)] } })],
    ["a claimant on an expiry", register({ claimed_by: { person: "analyst" } })],
    ["a claim with no claimant", register({ register: "poam", reason: "claim" })],
    ["a claimant of the wrong shape", register({ register: "poam", reason: "claim", claimed_by: { person: "a", persona: "b" } })],
    ["a claimant that is a string", register({ register: "poam", reason: "claim", claimed_by: "analyst" })],
    ["a claim on an exception", register({ reason: "claim", claimed_by: { person: "analyst" } })],
  ];
  for (const [what, reg] of bad) {
    const occ = typeof reg.register === "string" && typeof reg.key === "string" && typeof reg.n === "number" && typeof reg.reason === "string" ? registerOccurrence(reg.register, reg.key, reg.n, reg.reason) : "x";
    expect([what, isFired({ ...fired(register()), occurrence: occ, id: `exception-review/lapsed/${occ}`, register: reg })]).toEqual([what, false]);
  }
  // at the cap: 16 entities of 200 characters
  const sixteen = { control: "c-patched", entities: Array.from({ length: 16 }, (_, i) => `${i.toString(16)}${"h".repeat(199)}`) };
  expect(isFired(fired(register({ key: keyOf(sixteen), subject: sixteen })))).toBe(true);
});

test("a register belongs to an event firing whose occurrence and id name it, and nothing else", () => {
  expect(isFired(fired(register(), { kind: "schedule", oncalendar: "weekly" }))).toBe(false);
  expect(isFired(fired(register(), { kind: "manual" }))).toBe(false);
  expect(isFired(fired(register(), { occurrence: "q-1" }))).toBe(false);
  expect(isFired(fired(register(), { id: "exception-review/lapsed/other" }))).toBe(false);
  expect(isFired(fired(register(), { extra: true }))).toBe(false);
});

test("the fold keeps a register firing and skips a malformed one", () => {
  const s = applyTrigger(base(), E("trigger.fired", fired(register({ register: "poam", reason: "claim", claimed_by: { person: "analyst" } }))));
  expect(s.skipped).toEqual([]);
  expect(s.trigger!.fired!.register).toEqual(register({ register: "poam", reason: "claim", claimed_by: { person: "analyst" } }) as never);
  const lie = applyTrigger(base(), E("trigger.fired", fired(register({ n: 0 }))));
  expect(lie.trigger?.fired ?? null).toBeNull();
  expect(lie.skipped).toHaveLength(1);
});

test("a fired case reopens the case that wrote the entry, and that case records it was reopened by, ids and status only", () => {
  const s = applyTrigger(base(), E("trigger.fired", fired()));
  expect(recurrenceLinks(s)).toEqual([{ id: fired().id, edge: "reopens", direction: "out", case: "CASE-4", loop: "exception-review", status: "fired" }]);
  const src = applyTrigger(base(), E("trigger.followed", { id: fired().id, next: "CASE-9", edge: "reopens" }));
  expect(src.skipped).toEqual([]);
  expect(recurrenceLinks(src)).toEqual([{ id: fired().id, edge: "reopens", direction: "in", case: "CASE-9", loop: null, status: "reopened" }]);
});

test("trigger.followed is strict: an unknown field or an unknown edge is malformed", () => {
  expect(isFollowed({ id: "a", next: "CASE-1" })).toBe(true);
  expect(isFollowed({ id: "a", next: "CASE-1", edge: "reopens" })).toBe(true);
  expect(isFollowed({ id: "a", next: "CASE-1", edge: "spawn" })).toBe(false);
  expect(isFollowed({ id: "a", next: "CASE-1", extra: 1 })).toBe(false);
});
