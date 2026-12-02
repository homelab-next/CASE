// Slice 25, separation of duties for actions. The execute stage's `sod` clauses (the org grammar's: not-requester, not-author, not-same-team) hold for the approvals of an action in the ONE shared proof
// (src/core/action-proof.ts): the live approval, the live execute, start-up recovery and verify refuse the same case in the same words. The requester is whoever wrote `action.requested`; a persona is judged by its
// id and by the person who made it act (played_by); an alias of the requester (case, padding, width, a look-alike letter) is the requester. A case with no clause behaves as before. Cases are written in tmpdir(),
// invented names only; forged ledgers are re-chained so only this check can see the lie.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { BlobStore } from "../../src/core/blobs";
import { storedExecutionProblem } from "../../src/core/action-proof";
import { verifyLedger } from "../../src/core/verify";
import { verifyActions } from "../../src/core/verify-actions";
import type { Entry } from "../../src/core/types";
import { approveAction, executeAction, requestAction } from "../../src/pipeline/actions";
import { card } from "../helpers/entries";
import { actionCase, analyst, colleague, HOST, honest, stageBody } from "../helpers/action-case";
import type { ActionCase } from "../helpers/action-case";
import { readEntries, rewrite } from "../helpers/signed-case";
import { scratchDir } from "../helpers/scratch";

let tmp: string;
let n = 0;
beforeAll(() => { tmp = scratchDir("action-sod-"); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

const persona = (id: string, seat: string) => ({ kind: "persona", id, seat }) as const;
const bystander = { kind: "human", id: "bystander" } as const;
const msg = async (fn: () => unknown): Promise<string> => { try { await fn(); } catch (e) { return (e as Error).message; } return ""; };
const open = (o: Parameters<typeof actionCase>[2] = {}): ActionCase => actionCase(tmp, `s${++n}`, o);
const req = (c: ActionCase) => requestAction(c.session, c.host, c.deps, { actor: analyst, kind: "isolate_host", target: HOST, reason: "contain the relay" });
const approve = (c: ActionCase, id: string, actor: Parameters<typeof approveAction>[3]["actor"], seat: string, played_by?: string) => approveAction(c.session, c.host, c.deps, { actor, id, seat, ...(played_by === undefined ? {} : { played_by }) });
const pay = (e: Entry): Record<string, unknown> => e.payload as unknown as Record<string, unknown>;
const said = (problems: string[], part: string): boolean => problems.some((p) => p.includes(part));
const stage = (clauses: string[], seats = "[incident-commander, system-administrator]"): string => `${stageBody(`  seats: ${seats}\n  quorum: 2\n  each_seat: true\n  sod: [${clauses.join(", ")}]\n`)}`;

/** A closed copy of an honest case (the requester analyst signs the commander's seat, colleague the administrator's; no clause), the run's lock then swapped to an execute stage that declares `clauses`, and re-chained. */
async function restaged(clauses: string[], edit: (es: Entry[]) => Entry[] = (es) => es, o: Parameters<typeof honest>[2] = {}, seats?: string): Promise<{ dir: string; seq: number }> {
  const c = await honest(tmp, `r${++n}`, o);
  c.done();
  const blobs = new BlobStore(join(c.dir, "blobs"));
  const manifest = blobs.put(stage(clauses, seats), "text/yaml");
  const lock = blobs.put(JSON.stringify({ loop: "act-loop", items: [{ kind: "stage", id: "act", hash: manifest.blob }] }), "application/json");
  rewrite(c.dir, (es) => { Object.assign(es.find((e) => e.type === "loop.bound")!.payload as object, { lock }); return edit(es); });
  expect(verifyLedger(join(c.dir, "ledger.sqlite"), join(c.dir, "blobs")).ok).toBe(true);
  return { dir: c.dir, seq: readEntries(c.dir).find((e) => e.type === "action.executed")!.seq };
}
const problemsOf = (dir: string): string[] => verifyActions(dir).problems;
const recovery = (dir: string, seq: number): string | null => storedExecutionProblem(dir, readEntries(dir), seq);

test("not-requester, live approval: the person who asked for the action cannot approve it; another can", async () => {
  const c = open({ sod: ["not-requester"] });
  const r = req(c);
  expect(await msg(() => approve(c, r.id, analyst, "commander"))).toContain("not-requester");
  expect(c.session.entries().some((e) => e.type === "action.signed")).toBe(false);
  expect(approve(c, r.id, colleague, "sysadmin")).toMatchObject({ complete: false });
  c.done();
});

test("not-requester, a persona standing in for the requester (played_by) is the requester; a persona played by another is not", async () => {
  const c = open({ sod: ["not-requester"] });
  const r = req(c);
  expect(await msg(() => approve(c, r.id, persona("persona-commander", "commander"), "commander", "analyst"))).toContain("not-requester");
  expect(c.session.entries().some((e) => e.type === "action.signed")).toBe(false);
  expect(approve(c, r.id, persona("persona-commander", "commander"), "commander", "colleague")).toMatchObject({ complete: false });
  c.done();
});

test("not-requester, live execute: an approval by the requester that the live approval did not see (the lock names the clause) stops the execution, nothing is entered", async () => {
  const c = open({ lockSod: ["not-requester"] });
  const r = req(c);
  approve(c, r.id, analyst, "commander");
  approve(c, r.id, colleague, "sysadmin");
  const why = await msg(() => executeAction(c.session, c.host, c.deps, { actor: analyst, id: r.id }));
  expect(why).toContain("not-requester");
  expect(c.session.entries().some((e) => e.type === "action.executed")).toBe(false);
  expect(c.calls.enter).toBe(0);
  c.done();
});

test("not-requester, a ledger forged and re-chained so the requester's sign-off counts: recovery refuses it with a sentence and verify flags it", async () => {
  const f = await restaged(["not-requester"]);
  expect(recovery(f.dir, f.seq)).toContain("not-requester");
  expect(said(problemsOf(f.dir), "not-requester")).toBe(true);
  // an org that names no clause: unchanged
  const plain = await restaged([]);
  expect(recovery(plain.dir, plain.seq)).toBeNull();
  expect(problemsOf(plain.dir)).toEqual([]);
});

test("not-requester, alias spellings of the requester: case, padding, width and a look-alike letter are the requester", async () => {
  for (const alias of ["Analyst", "ANALYST", " analyst", "analyst ", "​analyst", "ａnalyst", "аnalyst", "analyst "]) {
    const f = await restaged(["not-requester"], (es) => { Object.assign(es.find((e) => e.type === "action.requested")!.actor, { id: alias }); return es; });
    expect(said(problemsOf(f.dir), "not-requester"), JSON.stringify(alias)).toBe(true);
    expect(recovery(f.dir, f.seq) ?? "", JSON.stringify(alias)).toContain("not-requester");
  }
});

test("not-requester, a persona played by the requester, and its played_by alias, in a forged ledger", async () => {
  const swap = (played: string) => (es: Entry[]): Entry[] => {
    const e = es.find((x) => x.type === "action.signed" && pay(x).seat === "commander")!;
    Object.assign(e.actor, { kind: "persona", id: "persona-commander", seat: "commander" });
    Object.assign(pay(e), { simulated: true, played_by: played });
    return es;
  };
  for (const played of ["analyst", "Analyst", "аnalyst", "ａnalyst"]) {
    const f = await restaged(["not-requester"], swap(played));
    expect(said(problemsOf(f.dir), "not-requester"), played).toBe(true);
    expect(recovery(f.dir, f.seq) ?? "", played).toContain("not-requester");
  }
  const ok = await restaged(["not-requester"], (es) => { swap("colleague")(es); es.find((e) => e.type === "action.requested")!.actor = { kind: "human", id: "bystander" } as never; return es; });
  expect(said(problemsOf(ok.dir), "not-requester")).toBe(false);
  expect(recovery(ok.dir, ok.seq) ?? "").not.toContain("not-requester");
});

test("not-requester, the persona's own id against a requester spelled as it: the same signer under two kinds", async () => {
  const f = await restaged(["not-requester"], (es) => {
    es.find((e) => e.type === "action.requested")!.actor = { kind: "human", id: "persona-commander" } as never;
    const e = es.find((x) => x.type === "action.signed" && pay(x).seat === "commander")!;
    Object.assign(e.actor, { kind: "persona", id: "persona-commander", seat: "commander" });
    Object.assign(pay(e), { simulated: true, played_by: "colleague" });
    return es;
  });
  expect(said(problemsOf(f.dir), "not-requester")).toBe(true);
});

/** The colleague made a statement card (an author), before the approvals. */
async function authored(): Promise<Parameters<typeof restaged>[1]> {
  return (es) => {
    const at = es.findIndex((e) => e.type === "action.signed");
    const base = es[at]!;
    const made = { ...structuredClone(base), type: "card.created", actor: { kind: "human", id: "colleague" }, payload: { card: card("C-0099", { made_by: "human" }) } } as unknown as Entry;
    es.splice(at, 0, made);
    return es;
  };
}

test("not-author, live approval: a person who authored the case (a human statement card) cannot approve; one who did not can", async () => {
  const c = open({ sod: ["not-author"] });
  c.session.commit((_s, ids) => [{ type: "card.created", actor: colleague, payload: { card: card(ids.next("card"), { made_by: "human" }) } } as never]);
  const r = req(c);
  expect(await msg(() => approve(c, r.id, colleague, "sysadmin"))).toContain("not-author");
  expect(approve(c, r.id, analyst, "commander")).toMatchObject({ complete: false });
  c.done();
});

test("not-author, a forged ledger: the author's approval counts toward the quorum; recovery refuses it and verify flags it", async () => {
  const f = await restaged(["not-author"], await authored());
  expect(recovery(f.dir, f.seq)).toContain("not-author");
  expect(said(problemsOf(f.dir), "not-author")).toBe(true);
});

test("not-author counts the signers of a plan gate as authors", async () => {
  const f = await restaged(["not-author"], (es) => {
    const at = es.findIndex((e) => e.type === "action.signed");
    es.splice(at, 0, { ...structuredClone(es[at]!), type: "gate.signed", actor: { kind: "human", id: "colleague" }, payload: { gate: "plan", stage: "plan", seat: "x", plan: null } } as unknown as Entry);
    return es;
  });
  expect(said(problemsOf(f.dir), "not-author")).toBe(true);
});

test("not-same-team, live and forged: an approver on the requester's team is refused", async () => {
  const seats = "[security-manager, system-administrator]";
  const c = open({ sod: ["not-same-team"], seats: ["security-manager", "system-administrator"] });
  const r = req(c);
  // analyst (incident response) asked; bystander holds the security manager's seat on the same team
  expect(await msg(() => approve(c, r.id, bystander, "manager"))).toContain("not-same-team");
  c.done();
  const f = await restaged(["not-same-team"], (es) => { Object.assign(es.find((e) => e.type === "action.signed" && pay(e).seat === "commander")!.actor, { id: "bystander" }); Object.assign(pay(es.find((e) => e.type === "action.signed" && pay(e).seat === "commander")!), { seat: "manager" }); return es; }, {}, seats);
  expect(said(problemsOf(f.dir), "not-same-team")).toBe(true);
});
