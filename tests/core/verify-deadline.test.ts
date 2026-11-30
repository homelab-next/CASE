// Slice 20, Task 3 Part B: verify recomputes every deadline from the case's own ledger and the loop version its run bound (its lock names the deadlines and the
// handoffs they fire). Each lie is a re-chained copy (every hash recomputed), so the chain is intact and only the deadline check can name it. What no ledger alone
// proves: a rewrite of the case together with its lock and a consistent story; and, before a run binds a loop version, which `within` the loop really declared.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import type { Entry } from "../../src/core/types";
import { deadlineLines, verifyDeadlines, verifyLedger } from "../../src/core/verify";
import { passDeadlines } from "../../src/pipeline/deadlines";
import { readEntries, rewrite } from "../helpers/signed-case";
import { DEADLINE, env, LATE, refs, signPublish, stubLoops } from "../helpers/standing-fixture";

const W1 = "2026-12-07T09:00:00.000Z";
const SIGNED = { ...DEADLINE, id: "signed-due", starts: { signed: "publish" }, within: "1d" };
let root: string;
let honest: string; // CASE-1 met, CASE-2 lapsed + notified, CASE-3 started by a signed gate and open
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "verify-deadline-"));
  honest = join(root, "honest");
  const e = env();
  try {
    const decls = [DEADLINE, SIGNED];
    const lock = canonical({ format: 1, loop: "posture", deadlines: decls, deadline_handoffs: [{ id: LATE.id, deadline: DEADLINE.id }] } as unknown as Json);
    const bind = (id: string): void => {
      const s = e.wb.session(id);
      s.commit(() => [{ type: "loop.bound", actor: { kind: "system", id: "engine" }, payload: { loop: "posture", version: 1, hash: "h", lock: s.blobs.put(lock) } }]);
    };
    const ids = e.fire(W1, refs().map((r) => ({ ...r, deadlines: [DEADLINE] })));
    const one = ids[0]!;
    bind(one);
    e.at("2026-12-08T09:00:00.000Z");
    e.publish(one, 1);
    const two = e.fire("2026-12-14T09:00:00.000Z", refs().map((r) => ({ ...r, deadlines: [DEADLINE] })))[0]!;
    bind(two);
    const three = e.fire("2026-12-21T09:00:00.000Z", refs())[0]!;
    bind(three);
    e.at("2026-12-21T10:00:00.000Z");
    signPublish(e.wb.session(three));
    const d = { loops: stubLoops({ deadlines: decls, handoffs: [LATE] }), config: e.config, org: null } as never;
    passDeadlines(e.wb, d, { now: "2026-12-21T11:00:00.000Z" });
    e.at("2026-12-30T09:00:00.000Z");
    passDeadlines(e.wb, d, { now: "2026-12-30T09:00:00.000Z" });
    e.wb.close();
    cpSync(join(e.dir, "wb"), join(honest, "wb"), { recursive: true });
  } finally { e.close(); }
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const cases = (d: string): string => join(d, "wb", "cases");
let n = 0;
const copy = (): string => { const d = join(root, `c${n++}`); cpSync(honest, d, { recursive: true }); return d; };
const check = (d: string, id: string) => verifyDeadlines(join(cases(d), id));
const broken = (d: string, id: string): string => { const r = check(d, id); expect(r.ok).toBe(false); return r.problems.join("\n"); };
const edit = (d: string, id: string, f: (xs: Entry[]) => void): void => rewrite(join(cases(d), id), (xs) => { f(xs); return xs; });
const of = (xs: Entry[], type: string, id = DEADLINE.id): Entry => xs.find((x) => x.type === type && (x.payload as { id?: string }).id === id)!;
const pl = (x: Entry): Record<string, unknown> => x.payload as unknown as Record<string, unknown>;

test("an honest set is clean: one line per deadline, with its due time and state, and the chains verify", () => {
  for (const id of ["CASE-1", "CASE-2", "CASE-3"]) expect(verifyLedger(join(cases(honest), id, "ledger.sqlite"), join(cases(honest), id, "blobs")).ok).toBe(true);
  expect(check(honest, "CASE-1")).toMatchObject({ ok: true, checked: true, problems: [] });
  expect(deadlineLines(check(honest, "CASE-1"))).toEqual(["deadline report-due: due 2026-12-09T09:00:00.000Z met"]);
  expect(deadlineLines(check(honest, "CASE-2"))).toEqual(["deadline report-due: due 2026-12-16T09:00:00.000Z lapsed, notified by late"]);
  expect(check(honest, "CASE-2").ok).toBe(true);
  expect(deadlineLines(check(honest, "CASE-3"))).toEqual(["deadline signed-due: due 2026-12-22T10:00:00.000Z lapsed"]);
  expect(check(honest, "CASE-3").ok).toBe(true);
});

test("a case with no deadline entry is not checked and prints nothing", () => {
  const d = copy();
  rewrite(join(cases(d), "CASE-1"), (xs) => xs.filter((x) => !x.type.startsWith("deadline.")));
  expect(check(d, "CASE-1")).toMatchObject({ ok: true, checked: false });
  expect(deadlineLines(check(d, "CASE-1"))).toEqual([]);
});

test("FORGERY 1: deadline.started with a due moved later", () => {
  const d = copy();
  edit(d, "CASE-2", (xs) => { pl(of(xs, "deadline.started")).due = "2026-12-30T09:00:00.000Z"; });
  expect(broken(d, "CASE-2")).toContain("its due time 2026-12-30T09:00:00.000Z is not the start plus 2d (2026-12-16T09:00:00.000Z)");
});

test("FORGERY 2: a fired start outside the first commit, one naming the wrong entry, and one the loop never declared", () => {
  const d = copy();
  edit(d, "CASE-1", (xs) => { const s = xs.splice(xs.findIndex((x) => x.type === "deadline.started"), 1)[0]!; xs.push(s); });
  expect(broken(d, "CASE-1")).toContain("is not in the case's first commit");
  const e = copy();
  edit(e, "CASE-1", (xs) => { ((pl(of(xs, "deadline.started")).started_by) as Record<string, unknown>).seq = 1; });
  expect(broken(e, "CASE-1")).toContain("names entry 1, which is not the trigger.fired");
  const f = copy();
  edit(f, "CASE-1", (xs) => { pl(of(xs, "deadline.started")).id = "nowhere"; });
  expect(broken(f, "CASE-1")).toContain("the loop version the case bound declares no deadline nowhere");
});

test("FORGERY 3: a signed start naming a seq that is not a gate.signed of that stage", () => {
  const d = copy();
  edit(d, "CASE-3", (xs) => { ((pl(of(xs, "deadline.started", "signed-due")).started_by) as Record<string, unknown>).seq = 1; });
  expect(broken(d, "CASE-3")).toContain("names entry 1, which is not a gate.signed of stage publish");
  const e = copy();
  edit(e, "CASE-3", (xs) => { (pl(xs.find((x) => x.type === "gate.signed")!)).stage = "plan"; });
  expect(broken(e, "CASE-3")).toContain("which is not a gate.signed of stage publish");
});

test("FORGERY 4: deadline.met with no matching product, and with a product published after the due time", () => {
  const d = copy();
  edit(d, "CASE-2", (xs) => { xs.push({ ...structuredClone(xs.find((x) => x.type === "deadline.lapsed")!), type: "deadline.met", payload: { id: "report-due", draft_hash: "a".repeat(64) } } as Entry); });
  expect(broken(d, "CASE-2")).toContain("deadline.met names a draft no product of the declared kind was published as at or before the due time");
  const e = copy();
  edit(e, "CASE-1", (xs) => {
    const pub = xs.find((x) => x.type === "product.published")!;
    pub.ts = "2026-12-20T09:00:00.000Z";
    const m = xs.find((x) => x.type === "deadline.met")!;
    m.ts = "2026-12-20T09:00:00.000Z";
  });
  expect(broken(e, "CASE-1")).toContain("at or before the due time");
});

test("FORGERY 5: deadline.lapsed before the due time, and after a matching product", () => {
  const d = copy();
  edit(d, "CASE-2", (xs) => { const l = xs.find((x) => x.type === "deadline.lapsed")!; l.ts = "2026-12-15T09:00:00.000Z"; pl(l).at = "2026-12-15T09:00:00.000Z"; });
  expect(broken(d, "CASE-2")).toContain("lapsed before its due time");
  const e = copy();
  edit(e, "CASE-1", (xs) => { xs.push({ ...structuredClone(xs.find((x) => x.type === "deadline.met")!), type: "deadline.lapsed", ts: "2026-12-30T09:00:00.000Z", payload: { id: "report-due", at: "2026-12-30T09:00:00.000Z" } } as Entry); });
  const r = broken(e, "CASE-1");
  expect(r).toContain("a matching product was published at or before the due time");
  expect(r).toContain("is both met and lapsed");
});

test("FORGERY 6: a lapse whose declared notify was never made, a lapse by a person, and a lapse whose time is not the entry's", () => {
  const d = copy();
  edit(d, "CASE-2", (xs) => { xs.splice(xs.findIndex((x) => x.type === "handoff.made"), 1); });
  expect(broken(d, "CASE-2")).toContain("the loop declares the handoff late for this deadline, and the case never made it");
  const e = copy();
  edit(e, "CASE-2", (xs) => { xs.find((x) => x.type === "deadline.lapsed")!.actor = { kind: "human", id: "alex" }; });
  expect(broken(e, "CASE-2")).toContain("was not written by the workbench");
  const f = copy();
  edit(f, "CASE-2", (xs) => { pl(xs.find((x) => x.type === "deadline.lapsed")!).at = "2026-12-30T09:00:00.000Z"; });
  expect(broken(f, "CASE-2")).toContain("its time 2026-12-30T09:00:00.000Z is not the entry's own time");
});

test("FORGERY 7: a lapse that signed or published something: a gate.signed or a product.published written in the lapse's own commit by the workbench", () => {
  const d = copy();
  edit(d, "CASE-2", (xs) => {
    const l = xs.findIndex((x) => x.type === "deadline.lapsed");
    xs.splice(l + 1, 0, { ...structuredClone(xs[l]!), type: "gate.signed", actor: { kind: "system", id: "engine" }, payload: { gate: "publish", stage: "publish", seat: "x", draft_hash: null, plan: null } } as Entry);
  });
  expect(broken(d, "CASE-2")).toContain("a lapse signs nothing");
});

test("FORGERY 8: a product.published and a run.finished far down a lapse's commit, behind more than three allowed entries", () => {
  for (const bad of ["product.published", "run.finished"]) {
    const d = copy();
    edit(d, "CASE-2", (xs) => {
      const l = xs.findIndex((x) => x.type === "deadline.lapsed");
      const filler = (): Entry => ({ ...structuredClone(xs[l]!), type: "setting.changed", actor: { kind: "system", id: "engine" }, payload: { key: "k", value: 1 } } as Entry);
      xs.splice(l + 1, 0, filler(), filler(), filler(), filler(), { ...structuredClone(xs[l]!), type: bad, actor: { kind: "system", id: "engine" }, payload: {} } as Entry);
    });
    expect(broken(d, "CASE-2")).toContain(`entry ${(readEntries(join(cases(d), "CASE-2")).findIndex((x) => x.type === bad)) + 1} is a ${bad}`);
  }
});

test("the entries the check names exist in the honest ledgers (a guard against a vacuous check)", () => {
  expect(readEntries(join(cases(honest), "CASE-2")).map((x) => x.type)).toEqual(expect.arrayContaining(["deadline.started", "deadline.lapsed", "handoff.made", "loop.bound"]));
  expect(readEntries(join(cases(honest), "CASE-1")).map((x) => x.type)).toEqual(expect.arrayContaining(["deadline.started", "deadline.met"]));
});
