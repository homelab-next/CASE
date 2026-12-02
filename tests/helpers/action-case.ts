// Slice 25, task 4: a small case folder for the action checks, written straight into a ledger (no engine): a case on a simulated clock, a synthetic org bound at a run's start (an incident commander and a system administrator, two
// real people and a persona of each seat), a loop lock that names an execute stage whose manifest the case keeps (each_seat), and a fake host over a REAL action store (the connector's own rule, without a lake). MODELLED data only:
// invented hosts and accounts (`*.example`). `rewrite` (signed-case) edits a copy and re-chains every hash, so the chain verifies and only a check of this slice can name the lie.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { BlobStore } from "../../src/core/blobs";
import { sha256Hex } from "../../src/core/hash";
import { Ledger } from "../../src/core/ledger";
import { ActionStore } from "../../src/core/actstore";
import { targetStateAfter, targetStateBefore } from "../../src/core/actions";
import { CaseSession } from "../../src/core/session";
import type { EntryInput } from "../../src/core/types";
import { makeExclusive } from "../../src/pipeline/actions";
import type { ActionDeps, ActionHost } from "../../src/pipeline/actions";
import { loaded } from "./signed-case";
import type { Body } from "./signed-case";

export const CASE_ID = "CASE-1";
export const HOST = "srv-01.example";
export const ACCOUNT = "alice";
export const START = "2026-10-02T09:00:00.000Z";
const SYS = { kind: "system", id: "test" } as const;
export const STAGE_BODY = `id: act\nrole: execute\nruns: script\ngate: null\nsigners:\n  seats: [incident-commander, system-administrator]\n  quorum: 2\n  each_seat: true\n`;
export const stageBody = (signers: string): string => `id: act\nrole: execute\nruns: script\ngate: null\nsigners:\n${signers}`;

export const ACT_ORG: Body = {
  kind: "org", id: "action-test", title: "Action (test)", version: 1, synthetic: true,
  teams: [{ id: "ir", title: "Incident response" }, { id: "ops", title: "Operations" }],
  seats: [
    { id: "commander", team: "ir", title: "Incident commander", work_roles: ["PD-WRL-003"], acts_as: ["incident-commander"], views: ["analyst"] },
    { id: "sysadmin", team: "ops", title: "System administrator", work_roles: ["IO-WRL-005"], acts_as: ["system-administrator"], views: ["analyst"] },
    { id: "sysadmin-2", team: "ops", title: "Second administrator", work_roles: ["IO-WRL-005"], acts_as: ["system-administrator"], views: ["analyst"] },
    { id: "manager", team: "ir", title: "Security manager", work_roles: ["OG-WRL-014"], acts_as: ["security-manager"], views: ["analyst"] },
  ],
  persons: [
    { id: "analyst", holds: [{ seat: "commander" }] },
    { id: "colleague", holds: [{ seat: "sysadmin" }, { seat: "sysadmin-2" }] },
    { id: "bystander", holds: [{ seat: "manager" }] },
  ],
  personas: [{ id: "persona-commander", seat: "commander" }, { id: "persona-sysadmin", seat: "sysadmin" }],
};
export const REAL_ACT_ORG: Body = { ...ACT_ORG, id: "action-real", synthetic: false, personas: [] };

export interface ActionCase { dir: string; session: CaseSession; ledger: Ledger; store: ActionStore; storeDir: string; host: ActionHost; deps: ActionDeps; calls: { enter: number }; done: () => void; tick: () => string }
export interface ActionCaseOptions { /** separation-of-duties clauses the execute stage declares: in the stage's manifest the run's lock keeps and in the pipeline the live commands read; `lockSod` only in the lock (the live commands then read none). */ sod?: string[]; lockSod?: string[]; org?: Body; stage?: string; clock?: boolean; store?: ActionStore; storeDir?: string; syntheticStore?: boolean; name?: string; seats?: string[]; scoped?: boolean; caseId?: string; /** the simulated clock's start (default START) */ start?: string }

const exclusives = new WeakMap<ActionStore, ActionHost["exclusive"]>();
/** The fake host: the store is real, the connector's answer is the simulator's rule (held equal to the simulator by a test); no lake and no world are made. */
export function fakeHost(store: ActionStore, over: Partial<ActionHost> = {}, calls = { enter: 0 }): ActionHost {
  const exclusive = exclusives.get(store) ?? makeExclusive();
  exclusives.set(store, exclusive);
  return {
    exclusive,
    head: () => store.head(),
    refusal: () => null,
    execute: async (_clock, kind, target) => {
      const before = targetStateBefore(kind, target, store.state.entries);
      const done = before === "isolated" || before === "disabled";
      return done ? { result: "refused", reason: kind === "isolate_host" ? "already isolated" : "already disabled", before, after: before } : { result: "accepted", reason: null, before, after: targetStateAfter(kind) };
    },
    enter: (source, req, check) => { calls.enter++; return { fresh: store.enter(source, req, check).fresh }; },
    entered: () => store.state.entries.map((e) => ({ ...e.source, kind: e.kind, target: e.target })),
    ...over,
  };
}

export function actionCase(tmp: string, name: string, o: ActionCaseOptions = {}): ActionCase {
  const cid = o.caseId ?? CASE_ID;
  const dir = join(tmp, name, cid);
  mkdirSync(dir, { recursive: true });
  const blobs = new BlobStore(join(dir, "blobs"));
  let t = 0;
  const startAt = o.start ?? START;
  const base = Date.parse(startAt);
  const tick = (): string => new Date(base + 1000 * t++).toISOString();
  const ledger = Ledger.open(join(dir, "ledger.sqlite"), cid, { now: tick });
  const human = (id: string) => ({ kind: "human", id }) as const;
  ledger.append({ type: "case.created", payload: { id: cid, title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:AMBER" }, actor: human("analyst") });
  if (o.clock !== false) ledger.append({ type: "clock.bound", payload: { mode: "sim", start: startAt }, actor: SYS } as EntryInput);
  const lockSod = o.lockSod ?? o.sod ?? [];
  const seatList = o.seats ?? ["incident-commander", "system-administrator"];
  const manifestText = o.stage ?? (lockSod.length === 0 ? STAGE_BODY : `${stageBody(`  seats: [${seatList.join(", ")}]\n  quorum: ${seatList.length}\n  each_seat: true\n`)}  sod: [${lockSod.join(", ")}]\n`);
  const manifest = blobs.put(manifestText, "text/yaml");
  const lock = blobs.put(JSON.stringify({ loop: "act-loop", ...(o.scoped === true ? { scope: "required" } : {}), items: [{ kind: "stage", id: "act", hash: manifest.blob }] }), "application/json");
  const orgFile = loaded(o.org ?? ACT_ORG);
  const orgBlob = blobs.put(orgFile.bytes, "application/json");
  ledger.appendMany([
    { type: "loop.bound", payload: { loop: "act-loop", version: 1, hash: "c".repeat(64), lock }, actor: SYS },
    { type: "org.bound", payload: { org: orgFile.org.id, version: orgFile.org.version, synthetic: orgFile.org.synthetic, hash: orgFile.hash, blob: orgBlob }, actor: SYS },
    { type: "run.started", payload: { run: "run-1", pipeline: "act-loop", pipeline_hash: "c".repeat(64), stages: [] }, actor: SYS },
  ] as EntryInput[], tick());
  const session = new CaseSession({ id: cid, dir, ledger, blobs, onError: () => {} });
  const storeDir = o.storeDir ?? join(tmp, name, "actions");
  const store = o.store ?? ActionStore.open(storeDir, { synthetic: o.syntheticStore !== false });
  const calls = { enter: 0 };
  const seats = o.seats ?? ["incident-commander", "system-administrator"];
  const deps = { pipeline: { id: "act-loop", stages: [{ id: "act", title: "Act", role: "execute", signers: { seats, quorum: seats.length, sod: o.sod ?? [], each_seat: true } }] }, config: { loops: { default: "act-loop" } } } as unknown as ActionDeps;
  return { dir, session, ledger, store, storeDir, host: fakeHost(store, {}, calls), deps, calls, tick, done: () => { store.close(); ledger.close(); } };
}
export { sha256Hex };

// ---------- an honest case: a lookup before the action, the action, a lookup after ----------
import { card } from "./entries";
import { approveAction, executeAction, requestAction } from "../../src/pipeline/actions";
import { rowsHashOf } from "../../src/core/evidence-set";
import type { Actor } from "../../src/core/types";

export const human = (id: string): Actor => ({ kind: "human", id });
export const analyst = human("analyst"), colleague = human("colleague");
/** One finished lookup with its card, carrying the world head the action store had when it was issued. */
export function look(c: ActionCase, name: string, world = true): string {
  const head = c.store.head();
  c.session.commit((_s, ids) => [{ type: "query.issued", actor: { kind: "system", id: "runner" }, payload: { query: ids.next("query"), source: "dns", source_hash: "a".repeat(64), pivot: null, pivot_hash: null, connector: "x", text: `select ${name}`, bound: {}, window: { from: null, to: null }, why: "w", estimate: null, step: null, verifies: null, purpose: "result", ...(world ? { world: { head } } : {}) } } as never]);
  const q = Object.values(c.session.state.queries).find((x) => x.text === `select ${name}`)!;
  const result = c.session.blobs.put(JSON.stringify({ columns: ["a"], rows: [["x"]] }), "application/json");
  c.session.commit(() => [{ type: "query.result", actor: { kind: "system", id: "runner" }, payload: { query: q.id, result, rows: 1, rows_hash: rowsHashOf(["a"], [["x"]]), coverage: { kind: "full" }, duration_ms: 1, cost: null } } as never]);
  let id = "";
  c.session.commit((_s, ids) => { id = ids.next("card"); return [{ type: "card.created", actor: { kind: "system", id: "runner" }, payload: { card: card(id, { query: q.id }) } } as never]; });
  return id;
}
/** A case that did it all: look "before", request, two approvals, execute, look "after". */
export async function honest(tmp: string, name: string, o: ActionCaseOptions & { target?: string } = {}): Promise<ActionCase & { cards: { before: string; after: string } }> {
  const c = actionCase(tmp, name, o);
  const before = look(c, "before");
  const r = requestAction(c.session, c.host, c.deps, { actor: analyst, kind: "isolate_host", target: o.target ?? HOST, reason: "contain the relay" });
  approveAction(c.session, c.host, c.deps, { actor: analyst, id: r.id, seat: "commander" });
  approveAction(c.session, c.host, c.deps, { actor: colleague, id: r.id, seat: "sysadmin" });
  await executeAction(c.session, c.host, c.deps, { actor: analyst, id: r.id });
  const after = look(c, "after");
  return { ...c, cards: { before, after } };
}

/** A case folder made by `actionCase`, opened again (by another process, say): the session and the deps the commands take, on the real clock. */
export function reopenCase(dir: string, caseId: string): { session: CaseSession; deps: ActionDeps; close: () => void } {
  const ledger = Ledger.open(join(dir, "ledger.sqlite"), caseId);
  const session = new CaseSession({ id: caseId, dir, ledger, blobs: new BlobStore(join(dir, "blobs")), onError: () => {} });
  const seats = ["incident-commander", "system-administrator"];
  const deps = { pipeline: { id: "act-loop", stages: [{ id: "act", title: "Act", role: "execute", signers: { seats, quorum: seats.length, sod: [], each_seat: true } }] }, config: { loops: { default: "act-loop" } } } as unknown as ActionDeps;
  return { session, deps, close: () => ledger.close() };
}
