// Slice 21, Task 1: the source-side fold of register.requested and register.settled: skipped, with a reason, when out of order, by the wrong actor, malformed, or made twice.
import { expect, test } from "bun:test";
import { keyOf } from "../../../src/core/register";
import { applyRegisters, initial } from "../../../src/core/state";
import type { CaseState } from "../../../src/core/state";
import type { Entry } from "../../../src/core/types";

const AT = "2026-12-07T09:00:00.000Z";
const SUBJECT = { control: "c-patched", entities: ["host-a.example"] };
const BODY = { subject: SUBJECT, owner: ["ao"], reason: "later", expiry: "2027-01-07T09:00:00.000Z", conditions: [], at: AT };
const REQ = { id: "run-1/waive/0", decl: "waive", register: "exceptions", op: "grant", option: "authorize", key: keyOf(SUBJECT), body: BODY };
const person = { kind: "human", id: "analyst" };
const persona = { kind: "persona", id: "persona-ao", seat: "ao" };
const engine = { kind: "system", id: "engine" };
const E = (type: string, payload: unknown, actor: unknown, seq = 10): Entry => ({ seq, ts: AT, case: "CASE-1", actor, type, payload, cause: null, run: "run-1", stage: null, job: null, prev_hash: "", hash: "" }) as unknown as Entry;
const decided = (over: Partial<CaseState["org"]["decisions"][number]> = {}): CaseState => {
  const s = initial();
  return { ...s, drafts: [{ n: 1, hash: "d".repeat(64) } as never], org: { ...s.org, decisions: [{ seq: 9, stage: "publish", draft_hash: "d".repeat(64), option: "authorize", simulated: false, ...over }] } };
};
const reasonOf = (s: CaseState): string[] => s.skipped.map((k) => k.reason);

test("a request by a person in the commit of the decision that names its option is kept", () => {
  const s = applyRegisters(decided(), E("register.requested", REQ, person));
  expect(s.skipped).toEqual([]);
  expect(s.registers!.order).toEqual(["run-1/waive/0"]);
  expect(s.registers!.requested["run-1/waive/0"]).toMatchObject({ seq: 10, actor: person, settled: null, op: "grant" });
});

test("a persona's request is kept only when it says simulated, and a person's only when it does not", () => {
  expect(reasonOf(applyRegisters(decided(), E("register.requested", REQ, persona)))).toEqual(["a request is simulated exactly when a persona made the decision"]);
  expect(reasonOf(applyRegisters(decided(), E("register.requested", { ...REQ, simulated: true }, person)))).toEqual(["a request is simulated exactly when a persona made the decision"]);
  expect(applyRegisters(decided(), E("register.requested", { ...REQ, simulated: true }, persona)).skipped).toEqual([]);
});

test("code never requests: an engine, an agent or a missing decision is skipped", () => {
  expect(reasonOf(applyRegisters(decided(), E("register.requested", REQ, engine)))[0]).toMatch(/at a gate a person passes/);
  expect(reasonOf(applyRegisters(decided(), E("register.requested", REQ, { kind: "agent", id: "a", stage: "s", profile: "p", model: "m", effort: null, where: "machine" })))[0]).toMatch(/at a gate a person passes/);
  expect(reasonOf(applyRegisters(initial(), E("register.requested", REQ, person)))[0]).toMatch(/in the commit of the decision that names its option/);
  expect(reasonOf(applyRegisters(decided({ option: "deny" }), E("register.requested", REQ, person)))[0]).toMatch(/names its option/);
  const published = { ...decided(), published: [{ n: 1, draft_hash: "d".repeat(64), head_hash: "h", dir: "published/1", seq: 9, ts: AT }] };
  expect(reasonOf(applyRegisters(published, E("register.requested", REQ, person)))[0]).toMatch(/before the draft is published/);
});

test("malformed or repeated requests are skipped", () => {
  expect(reasonOf(applyRegisters(decided(), E("register.requested", { ...REQ, extra: 1 }, person)))).toEqual(["malformed register.requested"]);
  expect(reasonOf(applyRegisters(decided(), E("register.requested", { ...REQ, body: { ...BODY, reason: "" } }, person)))).toEqual(["malformed register.requested"]);
  const once = applyRegisters(decided(), E("register.requested", REQ, person));
  expect(reasonOf(applyRegisters(once, E("register.requested", REQ, person, 11)))).toEqual(["a request is made once"]);
});

test("register.settled: by the engine, for a request this case made, once", () => {
  const SET = { id: "run-1/waive/0", entry: `exceptions/${keyOf(SUBJECT)}/1`, head: { seq: 2, hash: "b".repeat(64) } };
  const one = applyRegisters(decided(), E("register.requested", REQ, person));
  const done = applyRegisters(one, E("register.settled", SET, engine, 11));
  expect(done.skipped).toEqual([]);
  expect(done.registers!.requested["run-1/waive/0"]!.settled).toEqual({ entry: SET.entry, head: SET.head, seq: 11 });
  expect(reasonOf(applyRegisters(done, E("register.settled", SET, engine, 12)))).toEqual(["a request is settled once"]);
  expect(reasonOf(applyRegisters(one, E("register.settled", SET, person, 11)))).toEqual(["a register entry is mirrored by the workbench"]);
  expect(reasonOf(applyRegisters(initial(), E("register.settled", SET, engine)))).toEqual(["only a request this case made is settled"]);
  expect(reasonOf(applyRegisters(one, E("register.settled", { ...SET, extra: 1 }, engine)))).toEqual(["malformed register.settled"]);
  expect(reasonOf(applyRegisters(one, E("register.settled", { ...SET, head: { seq: 2, hash: "x" } }, engine)))).toEqual(["malformed register.settled"]);
});

test("PIN: an old ledger folds as it always did, with no registers key", () => {
  expect(Object.hasOwn(initial(), "registers")).toBe(false);
});

test("register.bound: kept in a start commit by the workbench or a person, never by an agent or a persona, never during a run, and only well formed", () => {
  const BOUND = { version: "a".repeat(64), head: { seq: 3, hash: "b".repeat(64) }, blob: { blob: "a".repeat(64), bytes: 120 }, at: AT, entries: [] };
  const kept = applyRegisters(initial(), E("register.bound", BOUND, engine, 5));
  expect(kept.skipped).toEqual([]);
  expect(kept.registers!.bound).toMatchObject({ version: BOUND.version, seq: 5, entries: [] });
  expect(applyRegisters(initial(), E("register.bound", BOUND, person, 5)).skipped).toEqual([]);
  expect(reasonOf(applyRegisters(initial(), E("register.bound", BOUND, persona, 5)))[0]).toMatch(/bound by a person or the workbench/);
  expect(reasonOf(applyRegisters(initial(), E("register.bound", { ...BOUND, extra: 1 }, engine, 5)))).toEqual(["malformed register.bound"]);
  const running = { ...initial(), run: { ...initial().run, status: "running" as const } };
  expect(reasonOf(applyRegisters(running, E("register.bound", BOUND, engine, 5)))[0]).toMatch(/when it starts/);
});
