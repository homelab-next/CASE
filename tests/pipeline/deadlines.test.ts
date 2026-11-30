// Slice 20, Task 3 Part B: deadline clocks. Started by a trigger's firing (in its first commit) or by a signed gate (the next tick), met by a published product at or
// before the due time, lapsed by a tick after it: the lapse notifies (a declared handoff) and writes nothing else, signs nothing, publishes nothing, closes nothing.
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { Ledger } from "../../src/core/ledger";
import { passDeadlines } from "../../src/pipeline/deadlines";
import { DEADLINE, env, LATE, person, refs, signPublish, stubLoops } from "../helpers/standing-fixture";
import type { Env } from "../helpers/standing-fixture";

let e: Env;
beforeEach(() => { e = env(); });
afterEach(() => e.close());

const W1 = "2026-12-07T09:00:00.000Z";
const types = (id: string): string[] => e.wb.session(id).entries().map((x) => x.type);
const withDeadline = (over = {}) => refs().map((r) => ({ ...r, deadlines: [{ ...DEADLINE, ...over }] }));
const pass = (iso: string, d = { deadlines: [DEADLINE], handoffs: [LATE] }) => { e.at(iso); return passDeadlines(e.wb, { loops: stubLoops(d), config: e.config, org: null } as never, { now: iso }); };

test("a deadline that starts at the fire is written in the case's first commit, with its due time", () => {
  const id = e.fire(W1, withDeadline())[0]!;
  expect(types(id)).toEqual(["case.created", "case.loop_set", "trigger.fired", "deadline.started", "clock.bound"]);
  const s = e.wb.session(id);
  expect(s.entries().find((x) => x.type === "deadline.started")!.payload).toEqual({ id: "report-due", due: "2026-12-09T09:00:00.000Z", started_by: { kind: "fired", seq: 3 } });
  expect(s.state.deadline!.started).toEqual([expect.objectContaining({ id: "report-due", due: "2026-12-09T09:00:00.000Z" })]);
  expect(s.state.skipped).toEqual([]);
});

test("a deadline that starts at a signed gate is started by the next tick, once", () => {
  const id = e.fire(W1)[0]!;
  const s = e.wb.session(id);
  const d = { deadlines: [{ ...DEADLINE, starts: { signed: "publish" as const } }].map((x) => ({ ...x, starts: { signed: "publish" } })) as never, handoffs: [] };
  expect(pass("2026-12-08T09:00:00.000Z", d).started).toEqual([]);
  e.at("2026-12-08T10:00:00.000Z");
  const seq = signPublish(s);
  const r = pass("2026-12-08T11:00:00.000Z", d);
  expect(r.started).toEqual([`${id}/report-due`]);
  expect(s.entries().find((x) => x.type === "deadline.started")!.payload).toEqual({ id: "report-due", due: "2026-12-10T10:00:00.000Z", started_by: { kind: "signed", seq } });
  expect(pass("2026-12-08T12:00:00.000Z", d).started).toEqual([]);
  expect(s.entries().filter((x) => x.type === "deadline.started")).toHaveLength(1);
  // a sign-off of another stage starts nothing
  expect(pass("2026-12-08T13:00:00.000Z", { deadlines: [{ ...DEADLINE, id: "other", starts: { signed: "plan" } }] as never, handoffs: [] }).started).toEqual([]);
});

test("met by a product published before the due time; a second tick writes nothing", () => {
  const id = e.fire(W1, withDeadline())[0]!;
  e.at("2026-12-08T09:00:00.000Z");
  e.publish(id, 1);
  const r = pass("2026-12-08T12:00:00.000Z");
  expect(r.met).toEqual([`${id}/report-due`]);
  const s = e.wb.session(id);
  expect(s.entries().find((x) => x.type === "deadline.met")!.payload).toEqual({ id: "report-due", draft_hash: s.state.published.at(-1)!.draft_hash });
  const n = s.entries().length;
  expect(pass("2026-12-20T09:00:00.000Z")).toMatchObject({ met: [], lapsed: [], notified: [] });
  expect(s.entries().length).toBe(n);
});

test("lapsed by a tick after the due time: one deadline.lapsed and one notify; a second tick writes nothing; no gate, no product, nothing closed", () => {
  const id = e.fire(W1, withDeadline())[0]!;
  const s = e.toPlanGate(id);
  const before = s.entries().map((x) => x.type);
  expect(pass("2026-12-09T08:59:00.000Z")).toMatchObject({ lapsed: [], notified: [] });
  const r = pass("2026-12-09T09:01:00.000Z");
  expect(r.lapsed).toEqual([`${id}/report-due`]);
  const added = s.entries(before.length).map((x) => x.type);
  expect(added).toEqual(["deadline.lapsed", "handoff.made"]);
  expect(s.entries().find((x) => x.type === "deadline.lapsed")!.payload).toEqual({ id: "report-due", at: "2026-12-09T09:01:00.000Z" });
  const made = Object.values(s.state.handoffs!.made);
  expect(made).toHaveLength(1);
  expect(made[0]).toMatchObject({ edge: "notify", to: { seat: "soc-lead" }, from: { stage: "deadline:report-due" }, receiver: null });
  // nothing was signed, accepted, published or closed
  expect(s.entries().some((x) => x.type === "gate.signed" || x.type === "gate.passed" || x.type === "plan.accepted" || x.type === "product.published")).toBe(false);
  expect(s.state.run.status).toBe("waiting");
  expect(s.state.plan.status).toBe("proposed");
  // a second tick (and a later one) writes nothing
  const n = s.entries().length;
  expect(pass("2026-12-09T09:01:00.000Z")).toMatchObject({ lapsed: [], notified: [] });
  expect(pass("2026-12-30T09:00:00.000Z")).toMatchObject({ lapsed: [], notified: [] });
  expect(s.entries().length).toBe(n);
  expect(s.state.skipped).toEqual([]);
});

test("a product published after the due time does not meet it, and a lapsed deadline is never met afterwards", () => {
  const id = e.fire(W1, withDeadline())[0]!;
  e.at("2026-12-10T09:00:00.000Z");
  e.publish(id, 1);
  const r = pass("2026-12-10T10:00:00.000Z");
  expect(r.met).toEqual([]);
  expect(r.lapsed).toEqual([`${id}/report-due`]);
  expect(types(id).filter((t) => t === "deadline.met")).toEqual([]);
});

test("a product of another kind or variant does not meet it", () => {
  const id = e.fire(W1, withDeadline({ product: { kind: "triage-note" } }))[0]!;
  e.at("2026-12-08T09:00:00.000Z");
  e.publish(id, 1);
  const r = pass("2026-12-08T10:00:00.000Z", { deadlines: [{ ...DEADLINE, product: { kind: "triage-note" } }], handoffs: [LATE] });
  expect(r.met).toEqual([]);
});

test("a lapse stopped between deadline.lapsed and the notify is completed by the next tick, once", () => {
  const id = e.fire(W1, withDeadline())[0]!;
  // the loop declares no notify yet: the lapse is written alone
  e.at("2026-12-09T09:30:00.000Z");
  pass("2026-12-09T09:30:00.000Z", { deadlines: [DEADLINE], handoffs: [] });
  expect(types(id).filter((t) => t === "deadline.lapsed")).toHaveLength(1);
  expect(types(id)).not.toContain("handoff.made");
  const r = pass("2026-12-09T10:00:00.000Z");
  expect(r.lapsed).toEqual([]);
  expect(r.notified).toHaveLength(1);
  expect(pass("2026-12-09T11:00:00.000Z").notified).toEqual([]);
  expect(types(id).filter((t) => t === "handoff.made")).toHaveLength(1);
});

test("the deadline start is in the same commit as the firing: one append for the case, the firing, the deadline and the clock", () => {
  const spy = spyOn(Ledger.prototype, "appendMany");
  let calls = 0;
  try { e.fire(W1, withDeadline()); calls = spy.mock.calls.length; } finally { spy.mockRestore(); }
  expect(calls).toBe(1);
});

test("a person is never asked: the pass writes no entry by a person and passes no gate", () => {
  const id = e.fire(W1, withDeadline())[0]!;
  pass("2026-12-30T09:00:00.000Z");
  expect(e.wb.session(id).entries().filter((x) => x.actor.kind === "human")).toEqual([]);
  expect(person.kind).toBe("human");
});

test("old ledgers fold as before: a case with no deadline entry has no deadline state, and a loop that declares none writes none", () => {
  const id = e.fire(W1)[0]!;
  expect(Object.hasOwn(e.wb.session(id).state, "deadline")).toBe(false);
  expect(types(id)).toEqual(["case.created", "case.loop_set", "trigger.fired", "clock.bound"]);
  expect(pass("2026-12-30T09:00:00.000Z", { deadlines: [], handoffs: [] })).toMatchObject({ started: [], met: [], lapsed: [], notified: [] });
  expect(types(id)).toEqual(["case.created", "case.loop_set", "trigger.fired", "clock.bound"]);
});
