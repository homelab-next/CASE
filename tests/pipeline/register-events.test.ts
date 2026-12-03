// Slice 21, Task 3: the register event sources (`register.expiry`, `register.claim`) and the firing they make. An expiry opens a case through the trigger machinery and
// does nothing else: the store is the same after a tick. A pure function of the store's ledger and the clock; a second tick fires nothing; a renewal before the expiry
// means none fires. Synthetic only: a sim workbench with a clock the test moves, entries made in the store with invented sources.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keyOf } from "../../src/core/register";
import type { RegisterBody, RegisterName, RegisterOp } from "../../src/core/register";
import { linksOf } from "../../src/core/state";
import { verifyTriggers } from "../../src/core/verify";
import { rewrite } from "../helpers/signed-case";
import type { Entry } from "../../src/core/types";
import type { TriggerDecl } from "../../src/core/trigger";
import { Workbench } from "../../src/core/workbench";
import { CLAIMS_MAX, claimsProblem, composeSources, registerClaimSource, registerExpirySource } from "../../src/pipeline/register-events";
import type { Claim } from "../../src/pipeline/register-events";
import { subjectOf } from "../../src/pipeline/registers";
import { fireTriggers, reconcileTriggers } from "../../src/pipeline/triggers";
import type { EventSource, TriggerRef } from "../../src/pipeline/triggers";
import { readClaims } from "../../src/synth/events";

const START = "2026-11-30T00:00:00.000Z";
const DAY = 86_400_000;
const iso = (ms: number): string => new Date(ms).toISOString();
const T0 = Date.parse("2026-12-01T09:00:00.000Z");
let dir: string;
let wb: Workbench;
let clock: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "register-events-"));
  clock = START;
  wb = Workbench.open(join(dir, "wb"), { synthetic: true, sim_clock: { start: START }, now: () => clock, onError: () => {} });
});
afterEach(() => { try { wb.close(); } catch { /* closed */ } rmSync(dir, { recursive: true, force: true }); });

let seq = 0;
const subject = (i: number) => ({ control: "c-patched", entities: [`host-${i}.example`] });
/** An entry made in the store the way a settled request would be, from an invented source case. */
function enter(register: RegisterName, op: RegisterOp, i: number, at: number, expiryDays: number | null, sourceCase = "CASE-4") {
  seq++;
  const sub = subject(i);
  const body: RegisterBody = { subject: sub, owner: ["ao"], reason: "because", expiry: expiryDays === null ? null : iso(at + expiryDays * DAY), conditions: [], at: iso(at) };
  return wb.registers.enter({ case: sourceCase, seq, hash: seq.toString(16).padStart(64, "0") }, { id: `run-1/decl/${seq}`, decl: "decl", register, op, option: "opt", key: keyOf(sub), body });
}
const exp: TriggerRef[] = [{ loop: "exception-review", decl: { id: "lapsed", event: "register.expiry", overlap: "allow" } }];
const clm: TriggerRef[] = [{ loop: "remediation-verify", decl: { id: "claimed", event: "register.claim", overlap: "allow" } }];
const expiry = (): EventSource => registerExpirySource(() => wb.registerState());
const tick = (refs: TriggerRef[], source: EventSource | null, now: string, cap = 16) => { clock = now; return fireTriggers(wb, refs, { now, since: START, cap, source, mode: "sim" }); };
const DECL: TriggerDecl = exp[0]!.decl;
void DECL;

test("an exception's expiry fires one case at the expiry instant, never before it, and a second tick fires nothing", () => {
  clock = iso(T0);
  enter("exceptions", "grant", 1, T0, 14);
  const e = iso(T0 + 14 * DAY);
  expect(tick(exp, expiry(), iso(T0 + 13 * DAY)).made).toEqual([]);
  const r = tick(exp, expiry(), e);
  expect(r.made).toHaveLength(1);
  const f = wb.session(r.made[0]!.case).state.trigger!.fired!;
  expect(f).toMatchObject({ kind: "event", at: e, register: { register: "exceptions", key: keyOf(subject(1)), n: 1, reason: "expiry", source_case: "CASE-4", subject: subject(1) } });
  expect(f.occurrence).toBe(`exceptions/${keyOf(subject(1))}/1/expiry`);
  expect(f.id).toBe(`exception-review/lapsed/${f.occurrence}`);
  expect(tick(exp, expiry(), e).made).toEqual([]);
  expect(tick(exp, expiry(), iso(T0 + 20 * DAY)).made).toEqual([]);
});

test("the tick changes nothing in the register store: an expiry signs, renews, revokes and closes nothing", () => {
  clock = iso(T0);
  enter("exceptions", "grant", 1, T0, 14);
  enter("poam", "open", 2, T0, 30);
  const head = wb.registers.head();
  const entries = wb.registers.entries();
  tick(exp, expiry(), iso(T0 + 40 * DAY));
  expect(wb.registers.head()).toEqual(head);
  expect(wb.registers.entries()).toEqual(entries);
});

test("a case it fires holds a reopens link to the case that wrote the entry, and that case records it was reopened, once", () => {
  clock = iso(T0);
  const src = wb.createCase({ title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" }, { kind: "human", id: "analyst" });
  enter("exceptions", "grant", 1, T0, 14, src.id);
  const r = tick(exp, expiry(), iso(T0 + 14 * DAY));
  expect(r.made).toHaveLength(1);
  const id = wb.session(r.made[0]!.case).state.trigger!.fired!.id;
  expect(linksOf(wb.session(r.made[0]!.case).state)).toEqual([{ id, edge: "reopens", direction: "out", case: src.id, loop: "exception-review", status: "fired" }]);
  expect(linksOf(src.state)).toEqual([{ id, edge: "reopens", direction: "in", case: r.made[0]!.case, loop: null, status: "reopened" }]);
  expect(reconcileTriggers(wb)).toBe(0);
  expect(src.state.skipped).toEqual([]);
});

test("a renewal before the expiry means the old version does not fire; the renewed one fires at its own expiry", () => {
  clock = iso(T0);
  enter("exceptions", "grant", 1, T0, 14);
  enter("exceptions", "renew", 1, T0 + 10 * DAY, 30);
  expect(tick(exp, expiry(), iso(T0 + 14 * DAY)).made).toEqual([]);
  const r = tick(exp, expiry(), iso(T0 + 40 * DAY));
  expect(r.made).toHaveLength(1);
  expect(wb.session(r.made[0]!.case).state.trigger!.fired!.register).toMatchObject({ n: 2, reason: "expiry" });
});

test("a grant that expired and was renewed before the next tick still fires its own expiry once (the renewal does not hide it)", () => {
  clock = iso(T0);
  enter("exceptions", "grant", 1, T0, 14);
  enter("exceptions", "renew", 1, T0 + 19 * DAY, 30);
  expect(tick(exp, expiry(), iso(T0 + 10 * DAY)).made).toEqual([]);
  const r = tick(exp, expiry(), iso(T0 + 25 * DAY));
  expect(r.made).toHaveLength(1);
  const f = wb.session(r.made[0]!.case).state.trigger!.fired!;
  expect(f).toMatchObject({ register: { n: 1, reason: "expiry" } });
  expect(tick(exp, expiry(), iso(T0 + 26 * DAY)).made).toEqual([]);
  expect(tick(exp, expiry(), iso(T0 + 60 * DAY)).made).toHaveLength(1);
});

test("a revoked exception and a closed POA&M item fire nothing; an open overdue item fires once, even after a refused claim", () => {
  clock = iso(T0);
  enter("exceptions", "grant", 1, T0, 14);
  enter("exceptions", "revoke", 1, T0 + 2 * DAY, null);
  enter("poam", "open", 2, T0, 14);
  enter("poam", "close", 2, T0 + 3 * DAY, null);
  enter("poam", "open", 3, T0, 14);
  enter("poam", "reject", 3, T0 + 5 * DAY, null);
  const r = tick(exp, expiry(), iso(T0 + 30 * DAY));
  expect(r.made).toHaveLength(1);
  expect(wb.session(r.made[0]!.case).state.trigger!.fired!.register).toMatchObject({ register: "poam", key: keyOf(subject(3)), n: 1, reason: "expiry" });
});

test("nothing is backfilled: an expiry before the tick's start fires nothing", () => {
  clock = iso(T0);
  enter("exceptions", "grant", 1, Date.parse("2026-10-01T00:00:00.000Z"), 14);
  expect(tick(exp, expiry(), iso(T0 + 40 * DAY)).made).toEqual([]);
});

test("a workbench with no register store has no register events, and asking makes no store", () => {
  expect(wb.registerState()).toBeNull();
  expect(expiry().due("register.expiry", START, iso(T0 + 400 * DAY))).toEqual([]);
  expect(wb.registerState()).toBeNull();
});

test("per tick: at most `cap` fire, the rest the next tick; at the cap and one over", () => {
  clock = iso(T0);
  for (let i = 1; i <= 3; i++) enter("exceptions", "grant", i, T0, 14);
  const e = iso(T0 + 14 * DAY);
  expect(tick(exp, expiry(), e, 3).made).toHaveLength(3);
  expect(tick(exp, expiry(), e, 3).made).toEqual([]);
  clock = iso(T0);
  for (let i = 4; i <= 6; i++) enter("exceptions", "grant", i, T0, 20);
  const later = iso(T0 + 20 * DAY);
  expect(tick(exp, expiry(), later, 2).made).toHaveLength(2);
  expect(tick(exp, expiry(), later, 2).made).toHaveLength(1);
  expect(tick(exp, expiry(), later, 2).made).toEqual([]);
});

test("the same subject's expiry names a source case that is the entry's own, and the subject is the entry's", () => {
  clock = iso(T0);
  enter("exceptions", "grant", 1, T0, 14, "CASE-7");
  const due = expiry().due("register.expiry", START, iso(T0 + 14 * DAY));
  expect(due).toHaveLength(1);
  expect(due[0]).toMatchObject({ key: `exceptions/${keyOf(subject(1))}/1/expiry`, at: iso(T0 + 14 * DAY), register: { source_case: "CASE-7", subject: subject(1), reason: "expiry" } });
  expect(expiry().due("register.claim", START, iso(T0 + 40 * DAY))).toEqual([]);
  expect(expiry().due("alert.item", START, iso(T0 + 40 * DAY))).toEqual([]);
});

// ---------- claims ----------
const claim = (i: number, at: number): Claim => ({ key: keyOf(subject(i)), claimed_by: { person: "analyst" }, at: iso(at) });
const claims = (list: Claim[]): EventSource => registerClaimSource(() => wb.registerState(), () => list);

test("a claim on an open POA&M item fires one case at the claim's instant, for the claimant, once", () => {
  clock = iso(T0);
  enter("poam", "open", 1, T0, 30);
  const when = T0 + 5 * DAY;
  const r = tick(clm, claims([claim(1, when)]), iso(when));
  expect(r.made).toHaveLength(1);
  const s = wb.session(r.made[0]!.case);
  expect(s.state.trigger!.fired!).toMatchObject({ kind: "event", at: iso(when), register: { register: "poam", key: keyOf(subject(1)), n: 1, reason: "claim", claimed_by: { person: "analyst" }, subject: subject(1) } });
  expect(s.state.org.requested_by).toEqual({ person: "analyst" });
  expect(tick(clm, claims([claim(1, when)]), iso(when)).made).toEqual([]);
});

test("a claim on a key that is not an open item (closed, never opened, or not yet opened at the claim) fires nothing", () => {
  clock = iso(T0);
  enter("poam", "open", 1, T0, 30);
  enter("poam", "close", 1, T0 + 2 * DAY, null);
  enter("exceptions", "grant", 2, T0, 30);
  enter("poam", "open", 4, T0 + 6 * DAY, 30);
  const list = [claim(1, T0 + 5 * DAY), claim(2, T0 + 5 * DAY), claim(3, T0 + 5 * DAY), claim(4, T0 + 5 * DAY)];
  expect(tick(clm, claims(list), iso(T0 + 7 * DAY)).made).toEqual([]);
});

test("a second claim of an item whose first claim was refused is a new occurrence", () => {
  clock = iso(T0);
  enter("poam", "open", 1, T0, 60);
  enter("poam", "reject", 1, T0 + 6 * DAY, null);
  const list = [claim(1, T0 + 5 * DAY), claim(1, T0 + 9 * DAY)];
  const r = tick(clm, claims(list), iso(T0 + 10 * DAY));
  expect(r.made).toHaveLength(2);
  expect(r.made.map((m) => wb.session(m.case).state.trigger!.fired!.register!.n).sort()).toEqual([1, 2]);
});

test("a persona's claim in a workbench that is not synthetic is refused, and nothing is written", () => {
  const real = Workbench.open(join(dir, "real"), { now: () => clock, onError: () => {} });
  try {
    clock = iso(T0);
    seq++;
    const sub = subject(1);
    const body: RegisterBody = { subject: sub, owner: ["ao"], reason: "because", expiry: iso(T0 + 30 * DAY), conditions: [], at: iso(T0) };
    real.registers.enter({ case: "CASE-4", seq, hash: "a".repeat(64) }, { id: "run-1/decl/1", decl: "decl", register: "poam", op: "open", option: "opt", key: keyOf(sub), body });
    clock = iso(T0 + 5 * DAY);
    const r = fireTriggers(real, clm, { now: clock, since: START, cap: 16, source: registerClaimSource(() => real.registerState(), () => [{ key: keyOf(sub), claimed_by: { persona: "persona-ao" }, at: clock }]), mode: "wall" });
    expect(r.made).toEqual([]);
    expect(r.refused).toHaveLength(1);
    expect(real.listCases()).toEqual([]);
  } finally {
    real.close();
  }
});

test("the claims file: format, the shape of each claim and at most 200 of them", () => {
  const f = join(dir, "claims.json");
  const one = { key: keyOf(subject(1)), claimed_by: { persona: "persona-ao" }, at: iso(T0) };
  writeFileSync(f, JSON.stringify({ format: 1, claims: [one] }));
  expect(readClaims(dir)).toEqual([one]);
  expect(claimsProblem({ format: 1, claims: Array.from({ length: CLAIMS_MAX }, () => one) })).toBeNull();
  expect(claimsProblem({ format: 1, claims: Array.from({ length: CLAIMS_MAX + 1 }, () => one) })).toMatch(/at most 200/);
  const bad: unknown[] = [
    null, { format: 2, claims: [] }, { format: 1 }, { format: 1, claims: [], extra: 1 },
    { format: 1, claims: [{ ...one, extra: 1 }] }, { format: 1, claims: [{ ...one, key: "x" }] }, { format: 1, claims: [{ ...one, claimed_by: "analyst" }] },
    { format: 1, claims: [{ ...one, claimed_by: { person: "a", persona: "b" } }] }, { format: 1, claims: [{ ...one, at: "tomorrow" }] },
  ];
  for (const b of bad) expect([b, claimsProblem(b)]).not.toEqual([b, null]);
  writeFileSync(f, JSON.stringify({ format: 1, claims: [{ ...one, key: "x" }] }));
  expect(() => readClaims(dir)).toThrow(/claims\.json/);
  rmSync(f);
  expect(readClaims(dir)).toEqual([]);
});

test("composed sources offer each subject once and a null source is no source", () => {
  clock = iso(T0);
  enter("exceptions", "grant", 1, T0, 14);
  const src = composeSources(null, expiry(), claims([]));
  expect(src!.due("register.expiry", START, iso(T0 + 14 * DAY))).toHaveLength(1);
  expect(composeSources(null, null)).toBeNull();
});

test("a case a register event fired is about the subject the event carries: the gate's subject, never a model's", () => {
  clock = iso(T0);
  enter("exceptions", "grant", 1, T0, 14);
  const r = tick(exp, expiry(), iso(T0 + 14 * DAY));
  const s = wb.session(r.made[0]!.case);
  expect(subjectOf(s.state, s.blobs)).toEqual(subject(1));
  // a case with neither a handoff nor a firing is about nothing
  const plain = wb.createCase({ title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" }, { kind: "human", id: "analyst" });
  expect(subjectOf(plain.state, plain.blobs)).toBeNull();
});

test("the source-side write stop: a stop after the fired case is made and before the source case records `reopens` is completed once by the next call, with no second case", () => {
  clock = iso(T0);
  const src = wb.createCase({ title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" }, { kind: "human", id: "analyst" });
  enter("exceptions", "grant", 1, T0, 14, src.id);
  const commit = src.commit.bind(src);
  let armed = true;
  src.commit = ((fn: Parameters<typeof src.commit>[0], o?: Parameters<typeof src.commit>[1]) => { if (armed) { armed = false; throw new Error("the process stopped"); } return commit(fn, o); }) as typeof src.commit;
  const r = tick(exp, expiry(), iso(T0 + 14 * DAY));
  expect(r.made).toHaveLength(1);
  const fired = r.made[0]!.case;
  // the fired case stands; the source does not yet say it was reopened
  expect(wb.session(fired).state.trigger!.fired!.register).toMatchObject({ source_case: src.id });
  expect(src.state.trigger?.followed ?? []).toEqual([]);
  expect(reconcileTriggers(wb)).toBe(1);
  expect(src.state.trigger!.followed).toEqual([expect.objectContaining({ next: fired, edge: "reopens" })]);
  expect(reconcileTriggers(wb)).toBe(0);
  expect(tick(exp, expiry(), iso(T0 + 15 * DAY)).made).toEqual([]);
  expect(wb.listCases().map((c) => c.id).sort()).toEqual([src.id, fired].sort());
  expect(src.state.skipped).toEqual([]);
});

test("an expiry of an entry whose publication is held fires nothing and is not consumed; once the verdict is ok it fires once", () => {
  clock = iso(T0);
  const src = wb.createCase({ title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" }, { kind: "human", id: "analyst" });
  const engine = { kind: "system" as const, id: "engine" };
  src.commit(() => [{ type: "loop.bound", actor: engine, payload: { loop: "x", hash: "h", lock: src.blobs.put('{"validate":"validate"}') }, run: "run-1" } as never]);
  // the request's commit is just before the publication it was signed with
  const request = src.head().seq;
  src.commit(() => [{ type: "product.published", actor: { kind: "human", id: "analyst" }, payload: { n: 1, draft_hash: "h", head_hash: "h", dir: "published/1", bundle: src.blobs.put("{}") }, run: "run-1", stage: "publish" }]);
  const sub = subject(1);
  wb.registers.enter({ case: src.id, seq: request, hash: "a".repeat(64) }, { id: "run-1/decl/0", decl: "decl", register: "exceptions", op: "grant", option: "opt", key: keyOf(sub), body: { subject: sub, owner: ["ao"], reason: "because", expiry: iso(T0 + 14 * DAY), conditions: [], at: iso(T0) } });
  const r = tick(exp, expiry(), iso(T0 + 14 * DAY));
  expect(r.made).toEqual([]);
  expect(r.held).toEqual([`${src.id} publication 1 held: awaiting validation`]);
  src.commit(() => [{ type: "publish.validated", actor: engine, payload: { ok: true, problems: [] }, run: "run-1", stage: "validate" }]);
  expect(tick(exp, expiry(), iso(T0 + 15 * DAY)).made).toHaveLength(1);
  expect(tick(exp, expiry(), iso(T0 + 16 * DAY)).made).toEqual([]);
});

test("verify flags a register firing made while its source publication was held", () => {
  clock = iso(T0);
  const src = wb.createCase({ title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" }, { kind: "human", id: "analyst" });
  const engine = { kind: "system" as const, id: "engine" };
  src.commit(() => [{ type: "loop.bound", actor: engine, payload: { loop: "x", hash: "h", lock: src.blobs.put('{"validate":"validate"}') }, run: "run-1" } as never]);
  const request = src.head().seq;
  src.commit(() => [{ type: "product.published", actor: { kind: "human", id: "analyst" }, payload: { n: 1, draft_hash: "h", head_hash: "h", dir: "published/1", bundle: src.blobs.put("{}") }, run: "run-1", stage: "publish" }]);
  src.commit(() => [{ type: "publish.validated", actor: engine, payload: { ok: true, problems: [] }, run: "run-1", stage: "validate" }]);
  const sub = subject(1);
  wb.registers.enter({ case: src.id, seq: request, hash: "a".repeat(64) }, { id: "run-1/decl/0", decl: "decl", register: "exceptions", op: "grant", option: "opt", key: keyOf(sub), body: { subject: sub, owner: ["ao"], reason: "because", expiry: iso(T0 + 14 * DAY), conditions: [], at: iso(T0) } });
  const two = tick(exp, expiry(), iso(T0 + 14 * DAY)).made[0]!.case;
  const cases = join(dir, "wb", "cases");
  const check = (from: string): string => verifyTriggers(join(from, two), from, null, { store: join(dir, "wb", "registers") }).problems.join("\n");
  expect(check(cases)).not.toContain("held");
  wb.close();
  const forged = join(dir, "forged");
  cpSync(cases, forged, { recursive: true });
  rewrite(join(forged, src.id), (es) => es.filter((e) => e.type !== "publish.validated"));
  // the source no longer holds what the firing recorded it judged
  expect(check(forged)).toContain(`what it judged is not in ${src.id}'s ledger`);
  // a firing with no record (an older one) is judged as of its time
  rewrite(join(forged, two), (es) => es.map((e) => { if (e.type !== "trigger.fired") return e; const { judged: _gone, ...rest } = e.payload as unknown as Record<string, unknown>; return { ...e, payload: rest } as unknown as Entry; }));
  expect(check(forged)).toContain(`was fired from ${src.id} while publication 1 was held: awaiting validation`);
});

test("in a validate loop, a request with no publication yet holds its register event and does not consume it", () => {
  clock = iso(T0);
  const src = wb.createCase({ title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" }, { kind: "human", id: "analyst" });
  const engine = { kind: "system" as const, id: "engine" };
  src.commit(() => [{ type: "loop.bound", actor: engine, payload: { loop: "x", hash: "h", lock: src.blobs.put('{"validate":"validate"}') }, run: "run-1" } as never]);
  const sub = subject(1);
  wb.registers.enter({ case: src.id, seq: src.head().seq, hash: "a".repeat(64) }, { id: "run-1/decl/0", decl: "decl", register: "exceptions", op: "grant", option: "opt", key: keyOf(sub), body: { subject: sub, owner: ["ao"], reason: "because", expiry: iso(T0 + 14 * DAY), conditions: [], at: iso(T0) } });
  const r = tick(exp, expiry(), iso(T0 + 14 * DAY));
  expect(r.made).toEqual([]);
  expect(r.held).toEqual([`${src.id} not yet published, held: awaiting validation`]);
  src.commit(() => [{ type: "product.published", actor: { kind: "human", id: "analyst" }, payload: { n: 1, draft_hash: "h", head_hash: "h", dir: "published/1", bundle: src.blobs.put("{}") }, run: "run-1", stage: "publish" }]);
  expect(tick(exp, expiry(), iso(T0 + 14 * DAY)).made).toEqual([]);
  src.commit(() => [{ type: "publish.validated", actor: engine, payload: { ok: true, problems: [] }, run: "run-1", stage: "validate" }]);
  expect(tick(exp, expiry(), iso(T0 + 15 * DAY)).made).toHaveLength(1);
  expect(tick(exp, expiry(), iso(T0 + 16 * DAY)).made).toEqual([]);
});
