// Slice 24, Task 3 (P11 core): once a set of cards is being frozen (from the first sign-off) the runner refuses every lookup of the case, whatever its source, window or value, and the reason names the set; a refusal
// writes nothing; before the freeze, and in a case with none, a lookup runs as it did. What a case may ask, never who may see it.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { CaseSession } from "../../src/core/session";
import type { Actor } from "../../src/core/types";
import { Workbench } from "../../src/core/workbench";
import { NO_SCOPE } from "../../src/core/scope";
import type { ScopeRecord } from "../../src/core/scope";
import { ConnectorPool } from "../../src/modules/connectors";
import { Observables } from "../../src/modules/observables";
import { loadRegistry } from "../../src/modules/registry-record";
import { revalidateCard } from "../../src/modules/revalidate";
import { runQuery } from "../../src/modules/runner";
import type { RunQueryInput } from "../../src/modules/runner";
import { Secrets } from "../../src/modules/secrets";
import { PLAN } from "../helpers/tools-fixture";
import { freezeEvidence } from "../../src/pipeline/evidence";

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


test("a lookup runs before the freeze; from the first sign-off every lookup is refused with the set named, and nothing is written", async () => {
  const s = newCase(true);
  sign(s);
  const first = await ask(s);
  expect(first.status).toBe("done");
  expect(s.state.evidence).toBeUndefined();
  freezeEvidence(s, { actor: human, seat: "custodian" });
  const f = s.state.evidence!.frozen!;
  const why = await refusal(s);
  expect(why).toContain("frozen");
  expect(why).toContain(f.set_hash.slice(0, 12));
  expect(why).toContain("1 card");
  // whatever else the lookup is: another value, another source, an ad-hoc text, a verify, an estimate
  expect(await refusal(s, { bound: { value: "ws-14" } })).toContain("frozen");
  expect(await refusal(s, { source: "other", pivot: null })).toContain("frozen");
  expect(await refusal(s, { purpose: "estimate" } as unknown as Partial<RunQueryInput>)).toContain("frozen");
  freezeEvidence(s, { actor: { kind: "human", id: "colleague" }, seat: "authorizer" });
  expect(await refusal(s)).toContain("frozen");
  expect(s.entries().filter((e) => e.type === "query.issued")).toHaveLength(1);
});

test("the refusal reads neither a label nor who is asking", async () => {
  const s = newCase(true);
  sign(s);
  await ask(s);
  freezeEvidence(s, { actor: human, seat: "custodian" });
  const mine = await refusal(s);
  const theirs = await refusal(s, { actor: { kind: "human", id: "someone-else" } });
  expect(theirs).toBe(mine);
  expect(mine).not.toMatch(/TLP|compartment|clearance|label/i);
});

test("a case with no freeze asks as before", async () => {
  const s = newCase(true);
  sign(s);
  expect((await ask(s)).status).toBe("done");
  expect((await ask(s, { bound: { value: "ws-14" } })).status).toBe("done");
});
