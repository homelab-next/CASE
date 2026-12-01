// Slice 23, Task 3 (step 4): the scope record of an inquiry. Its shape is exact (key set, types, caps at and one over, the window of at most 90 days); the one rule the runner applies and verify
// applies again refuses a lookup by source, window, account or host and count; the fold keeps a signed record on the accepted plan and skips an acceptance whose record is bad; a loop file may
// declare `scope: required`. What a case may QUERY: nothing here reads who is asking.
import { expect, test } from "bun:test";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { isScopeRecord, NO_SCOPE, SCOPE_LIMITS, scopeProblem, scopeRefusal } from "../../src/core/scope";
import type { ScopeRecord } from "../../src/core/scope";
import { fold } from "../../src/core/state";
import type { StageDef } from "../../src/core/types";
import { parseLoop } from "../../src/pipeline/loops";
import type { LoadedManifest } from "../../src/modules/manifests";
import { PLAN } from "../helpers/tools-fixture";
import { EntryBuilder } from "../helpers/entries";

const GOOD: ScopeRecord = { accounts: ["j.ruiz"], hosts: ["ws-14"], sources: ["badge", "file-audit"], window: { from: "2026-10-01T00:00:00.000Z", to: "2026-10-31T00:00:00.000Z" }, query_cap: 10 };
const withKey = (k: string, v: unknown): unknown => ({ ...GOOD, [k]: v });
const names = (n: number, p = "a"): string[] => Array.from({ length: n }, (_, i) => `${p}${i}`);

test("the limits are the ruling's", () => {
  expect(SCOPE_LIMITS).toMatchObject({ list: 32, window_days: 90, query_cap: 200 });
});

test("a record is exactly accounts, hosts, sources, window and query_cap: a good one passes, a missing or extra key is named", () => {
  expect(scopeProblem(GOOD)).toBeNull();
  expect(isScopeRecord(GOOD)).toBe(true);
  for (const k of ["accounts", "hosts", "sources", "window", "query_cap"]) { const { [k as keyof ScopeRecord]: _x, ...rest } = GOOD; expect(scopeProblem(rest), k).toContain(`names its ${k}`); }
  expect(scopeProblem({ ...GOOD, tenant: "x" })).toContain('no "tenant"');
  for (const bad of [null, [], "scope", 3]) expect(scopeProblem(bad)).toContain("a scope is a mapping");
});

test("each list holds at most 32 trimmed non-empty texts, each once; at the cap it passes, one over it is refused", () => {
  for (const k of ["accounts", "hosts", "sources"] as const) {
    const others = k === "sources" ? { accounts: ["a"], hosts: [] } : { sources: ["s"] };
    const at = { ...GOOD, accounts: [], hosts: [], sources: ["s"], ...others, [k]: names(32) };
    expect(scopeProblem(at), `${k} at the cap`).toBeNull();
    expect(scopeProblem({ ...at, [k]: names(33) }), `${k} over`).toContain("at most 32");
    expect(scopeProblem({ ...at, [k]: ["x", "x"] }), `${k} twice`).toContain("twice");
    for (const bad of [[""], [" x"], [3], ["y".repeat(201)]]) expect(scopeProblem({ ...at, [k]: bad }), `${k} ${JSON.stringify(bad)}`).toContain("texts of 1 to 200");
    expect(scopeProblem({ ...at, [k]: "x" }), k).toContain("is a list");
  }
  expect(scopeProblem(withKey("sources", []))).toContain("at least one source");
  expect(scopeProblem({ ...GOOD, accounts: [], hosts: [] })).toContain("at least one account or host");
});

test("query_cap is a whole number from 1 to 200: 1 and 200 pass; 0, 201, a fraction and a text are refused", () => {
  expect(scopeProblem(withKey("query_cap", 1))).toBeNull();
  expect(scopeProblem(withKey("query_cap", 200))).toBeNull();
  for (const bad of [0, 201, 1.5, "10", null, -1]) expect(scopeProblem(withKey("query_cap", bad)), JSON.stringify(bad)).toContain("query_cap");
});

test("the window is two instants, ends after it starts and spans at most 90 days: 90 days passes, a millisecond over does not", () => {
  const w = (from: string, to: string): unknown => withKey("window", { from, to });
  expect(scopeProblem(w("2026-10-01T00:00:00.000Z", "2026-12-30T00:00:00.000Z"))).toBeNull();
  expect(scopeProblem(w("2026-10-01T00:00:00.000Z", "2026-12-30T00:00:00.001Z"))).toContain("at most 90 days");
  expect(scopeProblem(w("2026-10-02T00:00:00.000Z", "2026-10-01T00:00:00.000Z"))).toContain("ends after it starts");
  expect(scopeProblem(w("2026-10-01T00:00:00.000Z", "2026-10-01T00:00:00.000Z"))).toContain("ends after it starts");
  for (const bad of [{ from: "2026-10-01" }, { from: "x", to: "y" }, { from: null, to: null }, null, { from: "2026-10-01T00:00:00.000Z", to: "2026-10-02T00:00:00.000Z", extra: 1 }]) expect(scopeProblem(withKey("window", bad)), JSON.stringify(bad)).toContain("window");
});

const ask = (over: Partial<Parameters<typeof scopeRefusal>[1]> = {}): Parameters<typeof scopeRefusal>[1] => ({ source: "badge", window: { from: "2026-10-05T00:00:00.000Z", to: "2026-10-06T00:00:00.000Z" }, bound: { value: "j.ruiz" }, made: 0, ...over });

test("the one rule: a lookup inside the scope passes; outside its source, window, account or host, or past the cap, it is refused", () => {
  expect(scopeRefusal(GOOD, ask())).toBeNull();
  expect(scopeRefusal(GOOD, ask({ bound: { value: "ws-14" } }))).toBeNull();
  expect(scopeRefusal(GOOD, ask({ bound: { value: null } }))).toContain("aggregate-only");
  expect(scopeRefusal(GOOD, ask({ source: "payments" }))).toContain("does not list the source payments");
  // the window edges are inside; a millisecond either side is not; open ends are refused
  expect(scopeRefusal(GOOD, ask({ window: { from: GOOD.window.from, to: GOOD.window.to } }))).toBeNull();
  expect(scopeRefusal(GOOD, ask({ window: { from: "2026-09-30T23:59:59.999Z", to: "2026-10-02T00:00:00.000Z" } }))).toContain("not inside the scope's window");
  expect(scopeRefusal(GOOD, ask({ window: { from: "2026-10-02T00:00:00.000Z", to: "2026-10-31T00:00:00.001Z" } }))).toContain("not inside the scope's window");
  expect(scopeRefusal(GOOD, ask({ window: { from: null, to: "2026-10-02T00:00:00.000Z" } }))).toContain("both ends");
  expect(scopeRefusal(GOOD, ask({ bound: { value: "k.lee" } }))).toContain("not in the scope");
  expect(scopeRefusal(GOOD, ask({ made: 9 }))).toBeNull();
  expect(scopeRefusal(GOOD, ask({ made: 10 }))).toContain("allows 10 lookups");
  expect(NO_SCOPE).toContain("requires a signed scope");
});

const stages: StageDef[] = [{ id: "plan", title: "Plan", phase: "direction", runs: "agent", gate: "plan", reviews: false, model: null }];
const hashOf = (r: unknown): string => sha256Hex(canonical(r as Json));
const planned = (accepted: Record<string, unknown>) => {
  const b = new EntryBuilder();
  b.add("case.created", { id: "case-1", title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:AMBER" });
  b.add("run.started", { run: "run-1", pipeline: "p", pipeline_hash: "h", stages });
  b.add("plan.proposed", { plan: PLAN("p1") });
  b.add("plan.accepted", { plan: "p1", steps: ["s1"], budgets: {}, ...accepted } as never);
  return fold(b.entries);
};

test("the fold keeps the signed record and its hash on the accepted plan, and an acceptance with no scope keeps none; a bad record or a missing hash skips the entry", () => {
  const s = planned({ scope: GOOD, scope_hash: hashOf(GOOD) });
  expect(s.skipped).toEqual([]);
  expect(s.plan.status).toBe("accepted");
  expect(s.plan.scope).toEqual({ record: GOOD, hash: hashOf(GOOD), seq: 4 });
  const plain = planned({});
  expect(plain.plan.scope).toBeUndefined();
  for (const bad of [{ scope: { ...GOOD, query_cap: 201 }, scope_hash: "h" }, { scope: GOOD }, { scope_hash: "h" }, { scope: "x", scope_hash: "h" }]) {
    const x = planned(bad);
    expect(x.skipped.map((k) => k.type), JSON.stringify(bad)).toEqual(["plan.accepted"]);
    expect(x.plan.status).toBe("proposed");
  }
});

test("a new plan clears the scope: it is signed again with the next acceptance", () => {
  const b = new EntryBuilder();
  b.add("case.created", { id: "case-1", title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:AMBER" });
  b.add("plan.proposed", { plan: PLAN("p1") });
  b.add("plan.accepted", { plan: "p1", steps: ["s1"], budgets: {}, scope: GOOD, scope_hash: hashOf(GOOD) });
  b.add("plan.proposed", { plan: PLAN("p2") });
  expect(fold(b.entries).plan.scope).toBeUndefined();
});

const loopBody = (extra: Record<string, unknown>): LoadedManifest => ({
  kind: "loop", id: "lp", title: "Lp", hash: "h".repeat(64), root: "", path: "lp.yaml", dir: "", body: { kind: "loop", id: "lp", title: "Lp", version: 1, profile: "p", entry: "s1", stages: ["s1"], ...extra },
} as unknown as LoadedManifest);

test("a loop file may declare scope: required, and no other value; the manifest carries it only when declared", () => {
  expect((parseLoop(loopBody({ scope: "required" })) as { scope?: string }).scope).toBe("required");
  expect(Object.keys(parseLoop(loopBody({})) as object)).not.toContain("scope");
  for (const bad of ["optional", true, "", ["required"]]) expect(typeof parseLoop(loopBody({ scope: bad })), JSON.stringify(bad)).toBe("string");
});
