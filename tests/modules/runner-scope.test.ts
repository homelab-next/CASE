// Slice 23, Task 3 (step 4): the runner refuses a lookup of a case whose loop requires a scope: all of them before the plan gate signed one, and after it every lookup whose source, window,
// account or host is not listed and every lookup past the cap (at the cap it runs, one over it is refused). A refusal writes nothing. A case whose loop requires none is as before.
// What a case may query, never who may see it.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { CaseSession } from "../../src/core/session";
import type { Actor } from "../../src/core/types";
import { Workbench } from "../../src/core/workbench";
import { NO_SCOPE } from "../../src/core/scope";
import { verifyScope } from "../../src/core/verify";
import type { ScopeRecord } from "../../src/core/scope";
import { ConnectorPool } from "../../src/modules/connectors";
import { Observables } from "../../src/modules/observables";
import { loadRegistry } from "../../src/modules/registry-record";
import { revalidateCard } from "../../src/modules/revalidate";
import { runQuery } from "../../src/modules/runner";
import type { RunQueryInput } from "../../src/modules/runner";
import { Secrets } from "../../src/modules/secrets";
import { PLAN } from "../helpers/tools-fixture";

const human: Actor = { kind: "human", id: "analyst" };
const engine: Actor = { kind: "system", id: "engine" };
const win = { from: "2026-10-01T00:00:00.000Z", to: "2026-10-31T00:00:00.000Z" };
const observables = new Observables([{ id: "address", title: "Address", pattern: "^(?:\\d{1,3}\\.){3}\\d{1,3}$" }, { id: "account", title: "Account", pattern: "^[a-z][a-z0-9._-]*$" }]);
const SCOPE: ScopeRecord = { accounts: ["j.ruiz"], hosts: ["ws-14"], sources: ["badge", "costly", "adhoc"], window: { from: "2026-10-05T00:00:00.000Z", to: "2026-10-20T00:00:00.000Z" }, query_cap: 3 };

let dir: string;
let wb: Workbench;
let pool: ConnectorPool;
let deps: Parameters<typeof runQuery>[1];
const sessions: CaseSession[] = [];
const source = (id: string): string => `kind: source\nid: ${id}\ntitle: ${id}\nconnector: files\nlocation: data\nmarking: "TLP:AMBER"\nwhere: machine\ntables:\n  - { name: t, file: t.csv, format: csv, time_column: null, columns: [{ name: who, type: null }] }\n`;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "runner-scope-"));
  const root = join(dir, "root");
  mkdirSync(join(root, "sources", "data"), { recursive: true });
  writeFileSync(join(root, "sources", "data", "t.csv"), "who\nperson-a\n");
  writeFileSync(join(root, "sources", "badge.yaml"), source("badge"));
  writeFileSync(join(root, "sources", "costly.yaml"), source("costly").replace("where: machine", "where: machine\nadhoc: true\ncost: { weight: 5, unit: lookups }"));
  writeFileSync(join(root, "sources", "other.yaml"), source("other"));
  writeFileSync(join(root, "sources", "adhoc.yaml"), `kind: source\nid: adhoc\ntitle: adhoc\nconnector: sql\nlocation: adhoc.db\nmarking: "TLP:AMBER"\nwhere: machine\nadhoc: true\ntables:\n  - { name: t, time_column: null, columns: [{ name: account, type: null }] }\n`);
  writeFileSync(join(root, "types.yaml"), `kind: types\ntypes:\n  - { id: account, title: Account, pattern: '^[a-z][a-z0-9._-]*$' }\n`);
  writeFileSync(join(root, "pivots.yaml"), `kind: pivots\npivots:\n  - id: scope_lookup\n    from: account\n    to: account\n    source: badge\n    query: "select who from t"\n    empty_means: not-seen\n    yields: { who: account }\n`);
  const registry = loadRegistry([{ path: root, trusted: true, credentials: [] }]);
  pool = new ConnectorPool({ secrets: new Secrets({}, null), observables });
  expect(registry.problems.map((p) => p.error)).toEqual([]);
  deps = { registry, pool: { for: () => ({
    kind: "files", render: (r: { text: string }) => r.text, estimate: async () => null, estimateRequest: () => null, readEstimate: () => null,
    run: async () => ({ columns: ["who"], rows: [["j.ruiz"]], raw: new TextEncoder().encode("[]"), media: "application/json", coverage: { kind: "full" }, cost: null }), close: () => {},
  }) } as unknown as ConnectorPool, observables };
  wb = Workbench.open(join(dir, "data"), { onError: () => {} });
  sessions.length = 0;
});
afterEach(() => { for (const s of sessions) if (s.open) expect(s.state.skipped).toEqual([]); pool.closeAll(); try { wb.close(); } catch { /* closed */ } rmSync(dir, { recursive: true, force: true }); });

/** A case whose run bound a lock that says `scope: required` (or not), with a plan proposed. */
function newCase(scopeRequired: boolean): CaseSession {
  const s = wb.createCase({ title: "t", asked: "a", why: "w", starting: [], window: win, objective: null, marking: "TLP:AMBER" }, human);
  sessions.push(s);
  const lock = s.blobs.put(JSON.stringify({ loop: "inquiry", items: [], ...(scopeRequired ? { scope: "required" } : {}) }), "application/json");
  s.commit((_st, ids) => [
    { type: "loop.bound", payload: { loop: "inquiry", version: 1, hash: "b".repeat(64), lock }, actor: engine },
    { type: "run.started", payload: { run: ids.next("run"), pipeline: "inquiry", pipeline_hash: "b".repeat(64), stages: [{ id: "plan", title: "Plan", phase: "direction", runs: "agent", gate: "plan", reviews: false, model: null }] }, actor: engine },
    { type: "plan.proposed", payload: { plan: PLAN(ids.next("plan")) }, actor: engine },
  ]);
  return s;
}
const sign = (s: CaseSession, scope: ScopeRecord = SCOPE): void => {
  s.commit(() => [{ type: "plan.accepted", payload: { plan: s.state.plan.current!.id, steps: ["s1"], budgets: {}, scope, scope_hash: sha256Hex(canonical(scope as unknown as Json)) }, actor: human }]);
};
const ask = (s: CaseSession, over: Partial<RunQueryInput> = {}) => runQuery(s, deps, { source: "badge", text: "select who from t", bound: { value: "j.ruiz" }, window: { from: "2026-10-06T00:00:00.000Z", to: "2026-10-07T00:00:00.000Z" }, why: "look", actor: human, pivot: (over.source ?? "badge") === "badge" ? deps.registry.pivot("scope_lookup") : null, ...over });
const refusal = async (s: CaseSession, over: Partial<RunQueryInput> = {}): Promise<string> => {
  const before = s.state.seq;
  const r = await ask(s, over);
  expect(r.status).toBe("refused");
  expect(s.state.seq, "a refusal writes nothing").toBe(before);
  return (r as { reasons: string[] }).reasons.join(" ");
};

test("before a scope is signed no lookup runs, and the reason names the missing scope", async () => {
  const s = newCase(true);
  expect(await refusal(s)).toBe(NO_SCOPE);
  expect(s.entries().filter((e) => e.type === "query.issued")).toEqual([]);
});

test("after it is signed a lookup inside the scope runs; each of source, window, account or host outside it is refused", async () => {
  const s = newCase(true);
  sign(s);
  expect((await ask(s)).status).toBe("done");
  expect(await refusal(s, { source: "other" })).toContain("does not list the source other");
  expect(s.entries().find((e) => e.type === "query.issued")!.payload).toMatchObject({ pivot: "scope_lookup", text: "select who from t" });
  expect(await refusal(s, { window: { from: "2026-10-04T00:00:00.000Z", to: "2026-10-07T00:00:00.000Z" } })).toContain("not inside the scope's window");
  expect(await refusal(s, { window: { from: "2026-10-06T00:00:00.000Z", to: "2026-10-21T00:00:00.000Z" } })).toContain("not inside the scope's window");
  expect(await refusal(s, { bound: { value: "k.lee" } })).toContain("not in the scope");
  expect((await ask(s, { bound: { value: "ws-14" } })).status).toBe("done");
});

test("a scoped case refuses ad-hoc SQL even when its bound account is in scope", async () => {
  const s = newCase(true);
  sign(s);
  const before = s.state.seq;
  const r = await ask(s, {
    source: "adhoc",
    text: "SELECT * FROM t WHERE account = {account} OR account = 'k.lee'",
    bound: { account: "j.ruiz" },
    pivot: null,
  });
  expect(r.status).toBe("refused");
  expect((r as { reasons: string[] }).reasons.join(" ")).toContain("catalogue pivot");
  expect(s.state.seq).toBe(before);
});

test("a case without scope can still run ad-hoc query text", async () => {
  const s = newCase(false);
  const text = "SELECT * FROM t WHERE account = {account} OR account = 'k.lee'";
  const r = await ask(s, { source: "adhoc", text, bound: { account: "j.ruiz" }, pivot: null });
  expect(r.status).toBe("done");
  expect(s.entries().find((e) => e.type === "query.issued")!.payload).toMatchObject({ text, pivot: null });
});

test("the cap: the lookups up to query_cap run, the next is refused", async () => {
  const s = newCase(true);
  sign(s);
  for (let i = 0; i < SCOPE.query_cap; i++) expect((await ask(s)).status, `lookup ${i + 1}`).toBe("done");
  expect(await refusal(s)).toContain("allows 3 lookups");
});

test("a new plan voids the scope until the next acceptance signs one", async () => {
  const s = newCase(true);
  sign(s);
  expect((await ask(s)).status).toBe("done");
  s.commit((_st, ids) => [{ type: "plan.proposed", payload: { plan: PLAN(ids.next("plan")) }, actor: engine }]);
  expect(await refusal(s)).toBe(NO_SCOPE);
});

test("a case whose loop requires no scope asks what it likes, as before", async () => {
  const s = newCase(false);
  expect((await ask(s, { source: "other", bound: { value: "anyone" } })).status).toBe("done");
});

// ---- review finding (Codex, critical): EVERY bound value of a lookup is checked, not only `value` ----
const NARROW: ScopeRecord = { ...SCOPE, accounts: ["m.ito"] };
const resign = (s: CaseSession, scope: ScopeRecord): void => {
  s.commit((_st, ids) => [{ type: "plan.proposed", payload: { plan: PLAN(ids.next("plan")) }, actor: engine }]);
  sign(s, scope);
};

test("Codex input: bound { account: k.lee } with no value, scope [j.ruiz], is refused and writes nothing", async () => {
  const s = newCase(true);
  sign(s);
  expect(await refusal(s, { bound: { account: "k.lee" } })).toContain("not in the scope");
  expect((await ask(s, { bound: { account: "j.ruiz" } })).status).toBe("done");
});

test("every bound key is checked: a listed value beside an unlisted one, a name that is no account or host, the wrong kind, and no entity at all are refused", async () => {
  const s = newCase(true);
  sign(s);
  expect(await refusal(s, { bound: { value: "j.ruiz", account: "k.lee" } })).toContain("not in the scope");
  expect(await refusal(s, { bound: { value: "j.ruiz", other: "x" } })).toContain("{other}");
  expect(await refusal(s, { bound: { host: "j.ruiz" } })).toContain("not in the scope");
  expect(await refusal(s, { bound: { account: "ws-14" } })).toContain("not in the scope");
  expect(await refusal(s, { bound: {} })).toContain("aggregate-only");
  expect(await refusal(s, { bound: { value: null } })).toContain("aggregate-only");
  expect((await ask(s, { bound: { account: "j.ruiz", host: "ws-14" } })).status).toBe("done");
});

test("a case with no scope is unchanged: any bound names, or none, run", async () => {
  const s = newCase(false);
  expect((await ask(s, { bound: { account: "anyone", n: 3 } })).status).toBe("done");
  expect((await ask(s, { bound: {} })).status).toBe("done");
});

test("a costly ad-hoc proposal is refused in a scope-required case without writing", async () => {
  const s = newCase(true);
  sign(s);
  const agent: Actor = { kind: "agent", id: "a1", stage: "gather", profile: "p", model: "m", effort: null, where: "machine" };
  const before = s.state.seq;
  const r = await ask(s, { source: "costly", actor: agent, bound: { account: "j.ruiz" }, text: "select who from t" });
  expect(r).toMatchObject({ status: "refused", reasons: [expect.stringContaining("catalogue pivots only")] });
  expect(s.state.seq).toBe(before);
  expect(s.state.proposals).toEqual({});
});

test("a re-run of a stored lookup (revalidate) is held to the scope in force, bound values and all", async () => {
  const s = newCase(true);
  sign(s);
  const r = await ask(s, { bound: { account: "j.ruiz" } });
  expect(r.status).toBe("done");
  const card = Object.keys(s.state.cards)[0]!;
  resign(s, NARROW);
  const before = s.entries().filter((e) => e.type === "query.issued").length;
  const v = await revalidateCard(s, deps, { card, actor: human, why: "again" });
  expect(v).toMatchObject({ outcome: "could_not_run" });
  expect(JSON.stringify(v)).toContain("not in the scope");
  expect(s.entries().filter((e) => e.type === "query.issued")).toHaveLength(before);
});

test("a lookup records the pivot's item hash and says which rule it is, and verify holds it to the pivot files the run bound", async () => {
  const s = newCase(true);
  const files = [...new Set(deps.registry.manifests().filter((m) => m.kind === "pivot").map((m) => m.path))];
  const catalogue = files.map((p) => s.blobs.put(new Uint8Array(readFileSync(p)), "text/yaml").blob);
  const lock = s.blobs.put(JSON.stringify({ loop: "inquiry", items: [], scope: "required", pivot_catalogue: catalogue }), "application/json");
  s.commit(() => [{ type: "loop.bound", payload: { loop: "inquiry", version: 1, hash: "b".repeat(64), lock }, actor: engine }]);
  sign(s);
  expect((await ask(s)).status).toBe("done");
  const issued = s.entries().find((e) => e.type === "query.issued")!.payload as { pivot_hash: string; pivot_hash_of?: string };
  expect(issued).toMatchObject({ pivot_hash: deps.registry.pivot("scope_lookup")!.hash, pivot_hash_of: "item" });
  expect(verifyScope(join(dir, "data", "cases", s.id)).problems).toEqual([]);
});
