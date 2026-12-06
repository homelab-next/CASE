// Slice 23, Task 3 (step 4): verify rescans every lookup of a case whose loop requires a scope against the scope its plan gate signed, by the rule the runner applied: none before the signature, none outside
// its sources, window, accounts and hosts, at most the cap; the record's shape and hash are recomputed. Every lie is a re-chained copy (every hash recomputed), so the chain is intact and only the scope
// check can name it. A case with no scope prints nothing.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { BlobStore } from "../../src/core/blobs";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { Ledger } from "../../src/core/ledger";
import type { ScopeRecord } from "../../src/core/scope";
import type { Entry } from "../../src/core/types";
import { scopeLines, verifyCase, verifyScope } from "../../src/core/verify";
import { rewrite } from "../helpers/signed-case";
import { scratchDir } from "../helpers/scratch";

const SCOPE: ScopeRecord = { accounts: ["j.ruiz"], hosts: ["ws-14"], sources: ["badge"], window: { from: "2026-10-05T00:00:00.000Z", to: "2026-10-20T00:00:00.000Z" }, query_cap: 2 };
const hashOf = (r: unknown): string => sha256Hex(canonical(r as Json));
const PIVOT_TEXT = "select who from badge where who = {value}";
const PIVOT_MANIFEST = `kind: pivots\npivots:\n  - id: scope_lookup\n    query: "${PIVOT_TEXT}"\n    title:\n`;
const issued = (n: number, over: Record<string, unknown> = {}) => ({ type: "query.issued", payload: { query: `q${n}`, source: "badge", pivot: "scope_lookup", pivot_hash: sha256Hex(PIVOT_MANIFEST), text: PIVOT_TEXT, bound: { value: "j.ruiz" }, window: { from: "2026-10-06T00:00:00.000Z", to: "2026-10-07T00:00:00.000Z" }, purpose: "lookup", ...over } });
const accepted = (scope: unknown = SCOPE, hash: unknown = hashOf(scope)) => ({ type: "plan.accepted", payload: { plan: "p1", steps: ["s1"], budgets: {}, scope, scope_hash: hash } });

let tmp: string;
let n = 0;
beforeAll(() => { tmp = scratchDir("verify-scope-"); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

function make(entries: { type: string; payload: unknown }[], required = true): string {
  n += 1;
  const dir = join(tmp, `r${n}`, "CASE-1");
  mkdirSync(dir, { recursive: true });
  const blobs = new BlobStore(join(dir, "blobs"));
  let tick = 0;
  const ledger = Ledger.open(join(dir, "ledger.sqlite"), "CASE-1", { now: () => new Date(Date.UTC(2026, 9, 1, 0, 0, tick++)).toISOString() });
  const pivotHash = blobs.put(PIVOT_MANIFEST, "text/yaml").blob;
  const lock = blobs.put(JSON.stringify({ loop: "inquiry", items: [], pivot_catalogue: [pivotHash], ...(required ? { scope: "required" } : {}) }), "application/json");
  const sys = { kind: "system", id: "test" } as const;
  ledger.append({ type: "case.created", payload: { id: "CASE-1", title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:AMBER" }, actor: sys } as never);
  ledger.append({ type: "loop.bound", payload: { loop: "inquiry", version: 1, hash: "b".repeat(64), lock }, actor: sys } as never);
  for (const e of entries) ledger.append({ ...e, actor: sys } as never);
  ledger.close();
  return dir;
}
const copyOf = (dir: string): string => { n += 1; const out = join(tmp, `c${n}`, "CASE-1"); mkdirSync(join(tmp, `c${n}`), { recursive: true }); cpSync(dir, out, { recursive: true }); return out; };
const problems = (dir: string): string => verifyScope(dir).problems.join(" | ");

test("an honest case verifies with one line, and the chain is intact; the cap is at the cap", () => {
  const dir = make([accepted(), issued(1), issued(2, { bound: { value: "ws-14" } })]);
  expect(verifyCase(dir).ok).toBe(true);
  expect(verifyScope(dir)).toEqual({ ok: true, checked: true, lookups: 2, problems: [] });
  expect(scopeLines(verifyScope(dir))).toEqual(["scope: ok, 2 lookups inside the signed scope"]);
});

test("a lookup of a pivot the engine locked at bind (the loop lock's pivot_catalogue, not a lock item) is not flagged, and one outside it is", () => {
  const ok = make([accepted(), issued(1)]);
  expect(problems(ok)).toBe("");
  // a sql source records the rendered text: each {name} as $name
  expect(problems(make([accepted(), issued(1, { text: "select who from badge where who = $value" })]))).toBe("");
  const out = make([accepted(), issued(1, { pivot: "not_in_catalogue" })]);
  expect(problems(out)).toContain("is not in the catalogue locked for this case");
});

test("a case whose loop requires none, and carries none, is not checked and prints nothing", () => {
  const dir = make([issued(1, { source: "anything" })], false);
  expect(verifyScope(dir)).toEqual({ ok: true, checked: false, lookups: 0, problems: [] });
  expect(scopeLines(verifyScope(dir))).toEqual([]);
});

test("the pivot hash rule is versioned: an entry that says `item` records the pivot's own item hash, one that says nothing records its file's", () => {
  const item = hashOf({ id: "scope_lookup", query: PIVOT_TEXT });
  expect(problems(make([accepted(), issued(1, { pivot_hash: item, pivot_hash_of: "item" })]))).toBe("");
  const wrong = "differs from the catalogue pivot scope_lookup locked for this run";
  expect(problems(make([accepted(), issued(1, { pivot_hash_of: "item" })]))).toContain(wrong);
  expect(problems(make([accepted(), issued(1, { pivot_hash: item })]))).toContain(wrong);
  expect(problems(make([accepted(), issued(1, { pivot_hash: item, pivot_hash_of: "other" })]))).toContain(wrong);
});

test("a case recorded by 0.39.0, before the pivot hash rule changed, still verifies", () => {
  n += 1;
  const dir = join(tmp, `old${n}`);
  mkdirSync(dir, { recursive: true });
  const tar = Bun.spawnSync(["tar", "-xzf", join(import.meta.dir, "../fixtures/golden/scoped-lookup-0.39.0.tar.gz"), "-C", dir]);
  expect(tar.exitCode).toBe(0);
  expect(verifyCase(join(dir, "CASE-1")).ok).toBe(true);
  expect(verifyScope(join(dir, "CASE-1"))).toEqual({ ok: true, checked: true, lookups: 1, problems: [] });
});

test("a re-chained ad-hoc query in a scoped case is BROKEN even when its bindings fit", () => {
  const dir = make([accepted(), issued(1, {
    pivot: null,
    pivot_hash: null,
    text: "SELECT * FROM t WHERE account = {account} OR account = 'k.lee'",
    bound: { account: "j.ruiz" },
  })]);
  expect(verifyCase(dir).ok).toBe(true);
  expect(problems(dir)).toContain("has no catalogue pivot");
});

test("a re-chained query that keeps a pivot id but changes its locked catalogue text is BROKEN", () => {
  const dir = make([accepted(), issued(1, { text: `${PIVOT_TEXT} or who = 'k.lee'` })]);
  expect(problems(dir)).toContain("differs from the catalogue pivot scope_lookup locked for this run");
});

test("forgery: a lookup appended outside the scope (source, window, account) or past the cap, every hash recomputed, fails", () => {
  const honest = make([accepted(), issued(1)]);
  const lies: [string, Record<string, unknown>, string][] = [
    ["source", { source: "payments" }, "does not list the source payments"],
    ["window", { window: { from: "2026-10-04T00:00:00.000Z", to: "2026-10-07T00:00:00.000Z" } }, "not inside the scope's window"],
    ["account", { bound: { value: "k.lee" } }, "not in the scope"],
  ];
  for (const [what, over, why] of lies) {
    const dir = copyOf(honest);
    rewrite(dir, (es: Entry[]) => [...es, { ...es.at(-1)!, ...issued(2, over) } as unknown as Entry]);
    expect(verifyCase(dir).ok, what).toBe(true);
    expect(problems(dir), what).toContain(why);
    expect(scopeLines(verifyScope(dir))[0]).toContain("scope: BROKEN");
  }
  const over = copyOf(honest);
  rewrite(over, (es: Entry[]) => [...es, { ...es.at(-1)!, ...issued(2) } as unknown as Entry, { ...es.at(-1)!, ...issued(3) } as unknown as Entry]);
  expect(problems(over)).toContain("allows 2 lookups");
});

test("forgery: a lookup before the scope was signed, and a plan accepted without the scope its loop requires, fail", () => {
  expect(problems(make([issued(1), accepted()]))).toContain("a lookup was issued before a scope was signed");
  expect(problems(make([{ type: "plan.accepted", payload: { plan: "p1", steps: ["s1"], budgets: {} } }]))).toContain("accepted without the scope its loop requires");
  const noScope = make([accepted(), { type: "plan.proposed", payload: { plan: { id: "p2" } } }, issued(1)]);
  expect(problems(noScope)).toContain("before a scope was signed");
});

test("forgery: a record changed after its hash was recorded (re-chained), a hash that lies, and a loop that requires none carrying one, fail", () => {
  const honest = make([accepted(), issued(1)]);
  const widened = copyOf(honest);
  rewrite(widened, (es: Entry[]) => es.map((e) => (e.type === "plan.accepted" ? ({ ...e, payload: { ...(e.payload as object), scope: { ...SCOPE, sources: ["badge", "payments"] } } } as unknown as Entry) : e)));
  expect(verifyCase(widened).ok).toBe(true);
  expect(problems(widened)).toContain("recorded hash is not the hash of the scope it says");
  expect(problems(make([accepted(SCOPE, "0".repeat(64))]))).toContain("recorded hash");
  expect(problems(make([accepted()], false))).toContain("requires none");
});

test("forgery: a record that is not exactly the shape (every key, type, cap, the window) is named, even with its hash recomputed", () => {
  const bad: unknown[] = [
    { ...SCOPE, tenant: "x" }, { ...SCOPE, query_cap: 201 }, { ...SCOPE, query_cap: 0 }, { ...SCOPE, accounts: Array.from({ length: 33 }, (_, i) => `a${i}`) }, { ...SCOPE, sources: [] },
    { ...SCOPE, window: { from: "2026-10-01T00:00:00.000Z", to: "2027-01-30T00:00:00.000Z" } }, { ...SCOPE, hosts: "ws-14" }, "scope",
  ];
  for (const b of bad) {
    const dir = make([accepted(b, hashOf(b)), issued(1)]);
    expect(verifyScope(dir).ok, JSON.stringify(b).slice(0, 60)).toBe(false);
    expect(problems(dir)).toMatch(/a scope/);
  }
});

test("forgery: a lookup that binds an unlisted account under a name other than value (the Codex input), an unknown name, the wrong kind, or no entity at all, every hash recomputed, fails", () => {
  const honest = make([accepted(), issued(1)]);
  const lies: [string, unknown, string][] = [
    ["account key", { account: "k.lee" }, "not in the scope"],
    ["beside a listed value", { value: "j.ruiz", account: "k.lee" }, "not in the scope"],
    ["unknown name", { value: "j.ruiz", n: "x" }, "{n}"],
    ["wrong kind", { host: "j.ruiz" }, "not in the scope"],
    ["no entity", {}, "aggregate-only"],
    ["not a mapping", "j.ruiz", "must be a mapping"],
  ];
  for (const [what, bound, why] of lies) {
    const dir = copyOf(honest);
    rewrite(dir, (es: Entry[]) => [...es, { ...es.at(-1)!, ...issued(2, { bound }) } as unknown as Entry]);
    expect(verifyCase(dir).ok, what).toBe(true);
    expect(problems(dir), what).toContain(why);
    expect(scopeLines(verifyScope(dir))[0], what).toContain("scope: BROKEN");
  }
  const fine = copyOf(honest);
  rewrite(fine, (es: Entry[]) => [...es, { ...es.at(-1)!, ...issued(2, { bound: { account: "j.ruiz", host: "ws-14" } }) } as unknown as Entry]);
  expect(verifyScope(fine).ok).toBe(true);
});
