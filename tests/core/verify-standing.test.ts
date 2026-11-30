// Slice 20, Task 3 Part A: verify recomputes every standing budget (grant, binding, draw, settlement) from the ledgers. Each lie is a re-chained copy (every hash
// recomputed), so the chain is intact and only the standing check can name it. What no ledger alone proves: a rewrite of the grant and its draws together with a
// consistent story; the configuration's per-step maximum; a draw whose grantor's case is not here (judged on the terms bound at fire time).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Entry } from "../../src/core/types";
import { standingLines, verifyLedger, verifyStanding } from "../../src/core/verify";
import { acceptPlan } from "../../src/pipeline/plans";
import { reconcileStanding } from "../../src/pipeline/standing";
import { readEntries, rewrite } from "../helpers/signed-case";
import { grantHash } from "../../src/pipeline/standing";
import { env, person } from "../helpers/standing-fixture";
const grantHashOf = (terms: Record<string, unknown>): string => grantHash(terms as never);

const W1 = "2026-12-07T09:00:00.000Z", W2 = "2026-12-14T09:00:00.000Z";
let root: string;
let honest: string; // CASE-1 grants (2 uses) and has one draw settled; CASE-2 drew on it
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "verify-standing-"));
  honest = join(root, "honest");
  const e = env();
  try {
    const one = e.toPlanGate(e.fire(W1)[0]!);
    acceptPlan(one, { actor: person, budgets: { s2: 3, s3: 9, s4: 1 }, standing: { steps: ["verdict"], per_step: 4, total: 40, uses: 2, until: null } }, e.deps());
    const two = e.toPlanGate(e.fire(W2)[0]!);
    acceptPlan(two, { actor: person, use_standing: true, budgets: { s3: 9 } }, e.deps());
    reconcileStanding(e.wb);
    e.wb.close();
    cpSync(join(e.dir, "wb"), join(honest, "wb"), { recursive: true });
  } finally { e.close(); }
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const cases = (d: string): string => join(d, "wb", "cases");
let n = 0;
const copy = (): string => { const d = join(root, `c${n++}`); cpSync(honest, d, { recursive: true }); return d; };
const check = (d: string, id: string) => verifyStanding(join(cases(d), id), cases(d));
const broken = (d: string, id: string): string => { const r = check(d, id); expect(r.ok).toBe(false); return r.problems.join("\n"); };
const edit = (d: string, id: string, f: (xs: Entry[]) => void): void => rewrite(join(cases(d), id), (xs) => { f(xs); return xs; });
const of = (xs: Entry[], type: string): Entry => xs.find((x) => x.type === type)!;
const pl = (x: Entry): Record<string, unknown> => x.payload as unknown as Record<string, unknown>;

test("an honest pair is clean: one line per grant and per draw, both sides, and the chains verify", () => {
  for (const id of ["CASE-1", "CASE-2"]) expect(verifyLedger(join(cases(honest), id, "ledger.sqlite"), join(cases(honest), id, "blobs")).ok).toBe(true);
  const a = check(honest, "CASE-1"), b = check(honest, "CASE-2");
  expect(a).toMatchObject({ ok: true, checked: true, problems: [], warnings: [] });
  expect(b).toMatchObject({ ok: true, checked: true, problems: [], warnings: [] });
  expect(standingLines(a)).toEqual(["standing CASE-1/plan-1: 1 of 2 uses open"]);
  expect(standingLines(b)).toEqual(["standing CASE-1/plan-1: drawn by this case, use 1 of 2 matches"]);
});

test("a case with no standing entry is not checked and prints nothing; an unloaded grantor is not a failure", () => {
  const d = copy();
  rewrite(join(cases(d), "CASE-2"), (xs) => xs.filter((e) => !e.type.startsWith("standing.")));
  expect(check(d, "CASE-2")).toMatchObject({ ok: true, checked: false });
  expect(standingLines(check(d, "CASE-2"))).toEqual([]);
  const e = copy();
  rmSync(join(cases(e), "CASE-1"), { recursive: true });
  const r = check(e, "CASE-2");
  expect(r.ok).toBe(true);
  expect(standingLines(r)).toEqual(["standing CASE-1/plan-1: drawn by this case, use 1 of 2 (CASE-1 not available here, its ledger not checked)"]);
});

test("a draw not yet settled in the grant's ledger is a warning, not a failure (a stop between the two is completed by the next reconcile)", () => {
  const d = copy();
  edit(d, "CASE-1", (xs) => { xs.splice(xs.findIndex((x) => x.type === "standing.settled"), 1); });
  const r = check(d, "CASE-2");
  expect(r.ok).toBe(true);
  expect(r.warnings.join()).toContain("has not yet settled this draw");
});

test("FORGERY 1: a grant written by a persona, and by the system", () => {
  for (const actor of [{ kind: "persona", id: "persona-ao", seat: "ao" }, { kind: "system", id: "engine" }]) {
    const d = copy();
    edit(d, "CASE-1", (xs) => { of(xs, "standing.granted").actor = actor as Entry["actor"]; });
    expect(broken(d, "CASE-1")).toContain("was not written by a person");
  }
});

test("FORGERY 2: a grant outside its limits: 53 uses, no end, an end past 400 days", () => {
  const d = copy();
  edit(d, "CASE-1", (xs) => { pl(of(xs, "standing.granted")).uses = 53; });
  expect(broken(d, "CASE-1")).toContain("53 uses is outside 1 to 52");
  const e = copy();
  edit(e, "CASE-1", (xs) => { pl(of(xs, "standing.granted")).until = "2030-01-01T00:00:00.000Z"; });
  expect(broken(e, "CASE-1")).toContain("lasts more than 400 days");
  const f = copy();
  edit(f, "CASE-1", (xs) => { pl(of(xs, "standing.granted")).until = "2026-12-01T00:00:00.000Z"; });
  expect(broken(f, "CASE-1")).toContain("does not end after it was granted");
});

test("FORGERY 3: a grant moved out of the commit of its plan.accepted, and one naming no plan.accepted", () => {
  const d = copy();
  edit(d, "CASE-1", (xs) => {
    const g = xs.splice(xs.findIndex((x) => x.type === "standing.granted"), 1)[0]!;
    // a later commit: another entry stands between the acceptance and the grant
    xs.push({ ...structuredClone(xs[0]!), type: "case.phase_changed", payload: { phase: "x" } } as Entry, g);
  });
  expect(broken(d, "CASE-1")).toContain("is not in the commit of the plan.accepted it names");
  const e = copy();
  edit(e, "CASE-1", (xs) => { pl(of(xs, "standing.granted")).plan_seq = 1; });
  expect(broken(e, "CASE-1")).toContain("names no plan.accepted");
});

test("FORGERY 4: a draw over the grant's amount per step (the acceptance made to agree)", () => {
  const d = copy();
  edit(d, "CASE-2", (xs) => { (pl(of(xs, "standing.drew")).steps as Record<string, number>).s2 = 5; (pl(of(xs, "plan.accepted")).budgets as Record<string, number>).s2 = 5; });
  expect(broken(d, "CASE-2")).toContain("above the grant's 4 per step");
});

test("FORGERY 5: a draw made after the grant was revoked", () => {
  const d = copy();
  edit(d, "CASE-1", (xs) => {
    const at = xs.findIndex((x) => x.type === "standing.granted");
    const g = xs[at]!;
    xs.splice(at + 1, 0, { ...structuredClone(g), type: "standing.revoked", actor: { kind: "human", id: "alex" }, payload: { id: pl(g).id, reason: "no" } } as Entry);
  });
  expect(broken(d, "CASE-2")).toContain("the grant was revoked at or before this draw");
  expect(broken(d, "CASE-1")).toContain("drew at or after the grant was revoked");
});

test("FORGERY 6: more settled draws than the grant has uses", () => {
  const d = copy();
  edit(d, "CASE-1", (xs) => {
    const s = of(xs, "standing.settled");
    for (const c of ["CASE-7", "CASE-8"]) xs.push({ ...structuredClone(s), payload: { ...pl(s), case: c } } as Entry);
  });
  expect(broken(d, "CASE-1")).toContain("3 draws are settled against 2 uses");
});

test("FORGERY 7: a plan.accepted whose budgets differ from what the draw says", () => {
  const d = copy();
  edit(d, "CASE-2", (xs) => { (pl(of(xs, "plan.accepted")).budgets as Record<string, number>).s2 = 2; });
  expect(broken(d, "CASE-2")).toContain("step s2 drew 3 and the plan was accepted with 2");
});

test("FORGERY 8: a binding whose terms were changed (a larger per-step amount), a draw on a grant never bound, a draw by the system", () => {
  const d = copy();
  edit(d, "CASE-2", (xs) => { ((pl(of(xs, "standing.bound")).terms) as Record<string, unknown>).per_step = 40; });
  expect(broken(d, "CASE-2")).toContain("its terms do not hash to the grant it names");
  const e = copy();
  edit(e, "CASE-2", (xs) => { ((pl(of(xs, "standing.drew")).grant) as Record<string, unknown>).id = "CASE-1/plan-9"; });
  expect(broken(e, "CASE-2")).toContain("it draws on a grant this case was not bound to");
  const f = copy();
  edit(f, "CASE-2", (xs) => { of(xs, "standing.drew").actor = { kind: "system", id: "engine" }; });
  expect(broken(f, "CASE-2")).toContain("standing.drew (entry");
  expect(broken(f, "CASE-2")).toContain("was not written by a person");
});

test("FORGERY 9: a binding after the first commit, a drew for a step the grant does not name, a use number past the uses", () => {
  const d = copy();
  edit(d, "CASE-2", (xs) => { const b = xs.splice(xs.findIndex((x) => x.type === "standing.bound"), 1)[0]!; xs.splice(xs.findIndex((x) => x.type === "run.started") + 1, 0, b); });
  expect(broken(d, "CASE-2")).toContain("is not in the case's first commit");
  const e = copy();
  edit(e, "CASE-2", (xs) => { const p = pl(of(xs, "standing.drew")); p.steps = { s3: 3 }; (pl(of(xs, "plan.accepted")).budgets as Record<string, number>).s3 = 3; });
  expect(broken(e, "CASE-2")).toContain("is not a costly step of a pivot the grant names");
  const f = copy();
  edit(f, "CASE-2", (xs) => { pl(of(xs, "standing.drew")).uses_after = 3; });
  expect(broken(f, "CASE-2")).toContain("it is use 3 of a grant of 2");
});

test("FORGERY 10: a settled entry whose mirror names another entry, and a settled draw that is not in the drawing case", () => {
  const d = copy();
  edit(d, "CASE-1", (xs) => { (pl(of(xs, "standing.settled")).head as Record<string, unknown>).hash = "0".repeat(64); });
  expect(broken(d, "CASE-1")).toContain("is not in that case's ledger");
  expect(broken(d, "CASE-2")).toContain("the mirror in CASE-1 names another entry");
});

test("the entries the check names exist in the honest ledgers (a guard against a vacuous check)", () => {
  const xs = readEntries(join(cases(honest), "CASE-2")).map((x) => x.type);
  expect(xs).toContain("standing.bound");
  expect(xs).toContain("standing.drew");
  expect(readEntries(join(cases(honest), "CASE-1")).map((x) => x.type)).toEqual(expect.arrayContaining(["standing.granted", "standing.settled"]));
});

test("FORGERY 9: a grant whose total is gone, below its per-step amount, or below what was drawn", () => {
  const d = copy();
  edit(d, "CASE-1", (xs) => { delete pl(of(xs, "standing.granted")).total; });
  expect(broken(d, "CASE-1")).toContain("it has no total amount above zero");
  const e = copy();
  edit(e, "CASE-1", (xs) => { pl(of(xs, "standing.granted")).total = 2; });
  const text = broken(e, "CASE-1");
  expect(text).toContain("is below its amount per step");
  expect(text).toContain("its draws add up to 3, above the grant's total of 2");
});

test("FORGERY 9b: a draw above the total the grant was bound with (the drawing case alone, grantor not loaded)", () => {
  const d = copy();
  rmSync(join(cases(d), "CASE-1"), { recursive: true });
  edit(d, "CASE-2", (xs) => {
    const terms = pl(of(xs, "standing.bound")).terms as Record<string, unknown>;
    terms.total = 2;
    pl(of(xs, "standing.bound")).grant = { ...(pl(of(xs, "standing.bound")).grant as Record<string, unknown>), hash: grantHashOf(terms) };
  });
  expect(broken(d, "CASE-2")).toContain("it draws 3, above the grant's total of 2");
});

test("FORGERY 9c: draws in loaded cases that add up past the total, with no settled mirror to say so", () => {
  const d = copy();
  edit(d, "CASE-1", (xs) => { xs.splice(xs.findIndex((x) => x.type === "standing.settled"), 1); pl(of(xs, "standing.granted")).total = 4; pl(of(xs, "standing.granted")).per_step = 4; });
  // CASE-2's single draw is 3 (within 4); a second drawing case that drew 3 more makes 6
  cpSync(join(cases(d), "CASE-2"), join(cases(d), "CASE-3"), { recursive: true });
  edit(d, "CASE-3", (xs) => { for (const x of xs) if (x.type === "standing.drew") pl(x).plan = "plan-9"; });
  expect(broken(d, "CASE-1")).toContain("its draws add up to 6, above the grant's total of 4");
});
