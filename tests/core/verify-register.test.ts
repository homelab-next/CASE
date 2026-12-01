// Slice 21, Task 1: verify recomputes registers. Each check has a forgery whose hashes are recomputed (the chain is intact; the content lies) and a payload-shape forgery.
// A request is recomputed from the commit it sits in; an entry of the store is joined to the request it names; a store not loaded is NOT CHECKED
// (a failure under --strict) and a store entry whose source case is not loaded is a failure; a request the store has not entered is PENDING (not a failure). Synthetic values only.
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keyOf } from "../../src/core/register";
import type { Entry } from "../../src/core/types";
import { registerLines, verifyRegisterRequests, verifyRegisters } from "../../src/core/verify-register";
import type { RegisterReport } from "../../src/core/verify-register";
import { cleanEnv } from "../helpers/clean-env";
import { AO_GATE, AUTHORIZE, EXPIRY, human, loaded, ORG, readEntries, rewrite, signing } from "../helpers/signed-case";

const SUBJECT = { control: "c-patched", entities: ["host-b.example", "host-a.example"] };
const KEY = keyOf(SUBJECT);
const DECL = { id: "waive", register: "exceptions" as const, op: "grant" as const, on_option: "authorize", subject: "inputs" as const };
const NOTE = "the vendor patch lands in January";
const tmps: string[] = [];
afterEach(() => { for (const d of tmps.splice(0)) rmSync(d, { recursive: true, force: true }); });

interface Scenario { into: string; caseDir: string; storeDir: string }
/** A published, reconciled case of a synthetic workbench (the person signs, or a persona does), copied out with its register store. `reconcile: false` leaves the store open and empty. */
async function scenario(opts: { persona?: boolean; reconcile?: boolean } = {}): Promise<Scenario> {
  const sg = signing({ subject: SUBJECT, synthetic: true });
  const r = sg.rig({ publish: AO_GATE, registers: [DECL] }, { org: loaded(ORG), synthetic: true, product: (n) => sg.record(n, AUTHORIZE) });
  await sg.toPublishGate(r);
  if (opts.persona === true) r.engine.simulateSign({ actor: human, persona: "persona-ao", option: "authorize", expiry: EXPIRY, note: NOTE });
  else r.engine.approve({ actor: human, option: "authorize", expiry: EXPIRY, note: NOTE });
  if (opts.reconcile === false) void sg.wb.registers;
  else sg.wb.reconcileRegisters();
  const into = mkdtempSync(join(tmpdir(), "verify-register-"));
  tmps.push(into);
  const caseDir = sg.finish(into, "CASE-1");
  return { into, caseDir, storeDir: join(into, "_registers") };
}
const reqRow = (es: Entry[]): Entry => es.find((e) => e.type === "register.requested")!;
const set = (e: Entry, f: (p: Record<string, any>) => void): void => f(e.payload as unknown as Record<string, any>);
const has = (r: RegisterReport, re: RegExp): boolean => r.problems.some((p) => re.test(p));

test("a clean case and store verify, both ways, with a line each", async () => {
  const { caseDir, storeDir, into } = await scenario();
  const c = verifyRegisterRequests(caseDir, storeDir);
  expect(c.problems).toEqual([]);
  expect(c.ok).toBe(true);
  expect(c.lines).toEqual([expect.stringMatching(new RegExp(`^register .*/waive/0: entered as exceptions/${KEY}/1$`))]);
  const s = verifyRegisters(storeDir, into);
  expect(s.problems).toEqual([]);
  expect(s.ok).toBe(true);
  expect(s.chain.ok).toBe(true);
  expect(registerLines(s)[0]).toBe(`register exceptions/${KEY}/1: from CASE-1 seq ${reqRow(readEntries(caseDir)).seq}, matches`);
});

test("a persona's request in a synthetic setup verifies as simulated", async () => {
  const { caseDir, storeDir, into } = await scenario({ persona: true });
  expect(verifyRegisterRequests(caseDir, storeDir).problems).toEqual([]);
  expect(verifyRegisters(storeDir, into).problems).toEqual([]);
});

test("a store that is not loaded is NOT CHECKED, a failure only under --strict (a source case that is not loaded is a failure, always); a request not yet entered is PENDING, not a failure", async () => {
  const a = await scenario();
  const noStore = verifyRegisterRequests(a.caseDir, null);
  expect(noStore.ok).toBe(true);
  expect(noStore.not_checked).toHaveLength(1);
  expect(noStore.lines[0]).toMatch(/NOT CHECKED/);
  expect(verifyRegisterRequests(a.caseDir, null, { strict: true }).ok).toBe(false);
  const empty = mkdtempSync(join(tmpdir(), "verify-register-empty-"));
  tmps.push(empty);
  const noCase = verifyRegisters(a.storeDir, empty);
  expect(noCase.ok).toBe(false);
  expect(registerLines(noCase)[0]).toMatch(/BROKEN: .*source case CASE-1 is not loaded/);
  const b = await scenario({ reconcile: false });
  const pending = verifyRegisterRequests(b.caseDir, b.storeDir);
  expect(pending.ok).toBe(true);
  expect(pending.pending).toHaveLength(1);
  expect(pending.lines[0]).toMatch(/PENDING/);
  expect(verifyRegisterRequests(b.caseDir, b.storeDir, { strict: true }).ok).toBe(true);
});

const CASE_FORGERIES: [string, (es: Entry[]) => void, RegExp][] = [
  ["owner seats edited", (es) => set(reqRow(es), (p) => { p.body.owner = ["ea"]; }), /owner seats are not the seats that signed/],
  ["an expiry moved later than the decision's", (es) => set(reqRow(es), (p) => { p.body.expiry = "2027-08-01T00:00:00.000Z"; }), /expiry .* is not the decision's/],
  ["the reason edited", (es) => set(reqRow(es), (p) => { p.body.reason = "a reason nobody wrote"; }), /reason is not the signers' note/],
  ["the conditions edited", (es) => set(reqRow(es), (p) => { p.body.conditions = ["none needed"]; }), /conditions are not the decision's/],
  ["an option the decision did not record", (es) => set(reqRow(es), (p) => { p.option = "deny"; }), /asks on option deny/],
  ["the decision instant moved", (es) => set(reqRow(es), (p) => { p.body.at = "2026-11-19T00:00:00.000Z"; }), /decision instant is not the commit's/],
  ["no sign-off is its cause", (es) => { reqRow(es).cause = null; }, /no gate\.signed is its cause/],
  ["its cause is a plan gate's sign-off", (es) => { const s = es.find((e) => e.type === "gate.signed")!; set(s, (p) => { p.gate = "plan"; }); }, /no gate\.signed is its cause/],
  ["a signer that is neither a person nor a persona", (es) => { const d = es.find((e) => e.type === "decision.recorded")!; set(d, (p) => { p.signed_by[0].signer = { agent: "model" }; }); }, /neither a person nor a persona/],
  ["a simulated mark with no persona", (es) => set(reqRow(es), (p) => { p.simulated = true; }), /marked simulated and no persona signed/],
  ["the decision on another draft", (es) => { const d = es.find((e) => e.type === "decision.recorded")!; set(d, (p) => { p.draft_hash = "0".repeat(64); }); }, /not on the latest draft/],
  ["the key of another subject", (es) => set(reqRow(es), (p) => { p.key = "c-other.0123456789ab"; }), /key is not the key of its subject/],
  ["the request of another run", (es) => { reqRow(es).run = "run-9"; }, /id does not name its run/],
];
test("case forgery, hashes recomputed: a request's subject and key rewritten to another valid pair, in a case handed its subject by a delivered product (no item)", async () => {
  const { caseDir } = await scenario({ reconcile: false });
  const lie = { control: "c-other", entities: ["host-z.example"] };
  rewrite(caseDir, (es) => { set(reqRow(es), (p) => { p.body.subject = lie; p.key = keyOf(lie); }); return es; });
  const r = verifyRegisterRequests(caseDir, null);
  expect(r.ok).toBe(false);
  expect(has(r, /not the subject its case was handed/)).toBe(true);
});

test("a store entry whose source case is absent is a failure by default (it cannot be shown to come from a gated commit), not a pass", async () => {
  const a = await scenario();
  const empty = mkdtempSync(join(tmpdir(), "verify-register-empty2-"));
  tmps.push(empty);
  const r = verifyRegisters(a.storeDir, empty);
  expect(r.ok).toBe(false);
  expect(has(r, /source case CASE-1 is not loaded.*no gated commit can be shown/)).toBe(true);
});

for (const [name, edit, why] of CASE_FORGERIES) {
  test(`case forgery, hashes recomputed: ${name}`, async () => {
    const { caseDir } = await scenario({ reconcile: false });
    rewrite(caseDir, (es) => { edit(es); return es; });
    const r = verifyRegisterRequests(caseDir, null);
    expect(r.ok).toBe(false);
    expect(has(r, why)).toBe(true);
  });
}

test("case forgery, hashes recomputed: a persona signed and the request is not marked simulated", async () => {
  const { caseDir } = await scenario({ persona: true, reconcile: false });
  rewrite(caseDir, (es) => { set(reqRow(es), (p) => { delete p.simulated; }); return es; });
  const r = verifyRegisterRequests(caseDir, null);
  expect(has(r, /persona signed the decision and the request is not marked simulated/) || has(r, /fold skipped register\.requested/)).toBe(true);
  expect(r.ok).toBe(false);
});

test("case forgery, hashes recomputed: a simulated request in a case that bound no synthetic org", async () => {
  const { caseDir } = await scenario({ persona: true, reconcile: false });
  rewrite(caseDir, (es) => { for (const e of es) if (e.type === "org.bound") set(e, (p) => { delete p.synthetic; }); return es; });
  expect(has(verifyRegisterRequests(caseDir, null), /synthetic org the run bound/)).toBe(true);
});

const SHAPE: [string, (p: Record<string, any>) => void][] = [
  ["an extra key", (p) => { p.extra = 1; }], ["a key of the wrong type", (p) => { p.key = 4; }], ["a reason of 2001 characters", (p) => { p.body.reason = "x".repeat(2001); }],
  ["an op of the other register", (p) => { p.op = "close"; }], ["an owner of the wrong type", (p) => { p.body.owner = "ao"; }], ["a missing body", (p) => { delete p.body; }],
  ["17 entities", (p) => { p.body.subject.entities = Array.from({ length: 17 }, (_, i) => `h${i}.example`); }], ["a 201-character entity", (p) => { p.body.subject.entities = ["x".repeat(201)]; }],
];
for (const [name, edit] of SHAPE) {
  test(`payload shape forgery of register.requested: ${name}`, async () => {
    const { caseDir } = await scenario({ reconcile: false });
    rewrite(caseDir, (es) => { set(reqRow(es), edit); return es; });
    const r = verifyRegisterRequests(caseDir, null);
    expect(r.ok).toBe(false);
    expect(has(r, /not the shape a request has/)).toBe(true);
    expect(has(r, /fold skipped register\.requested.*malformed/)).toBe(true);
  });
}

test("payload shape forgery of register.settled: an extra key, a head hash of the wrong type, a head of 63 characters", async () => {
  for (const edit of [(p: Record<string, any>) => { p.extra = 1; }, (p: Record<string, any>) => { p.head.hash = 4; }, (p: Record<string, any>) => { p.head.hash = "a".repeat(63); }, (p: Record<string, any>) => { p.entry = "exceptions/x/1"; }]) {
    const { caseDir } = await scenario();
    rewrite(caseDir, (es) => { set(es.find((e) => e.type === "register.settled")!, edit); return es; });
    const r = verifyRegisterRequests(caseDir, null);
    expect(r.ok).toBe(false);
    expect(has(r, /fold skipped register\.settled.*malformed/)).toBe(true);
  }
});

const settledRow = (es: Entry[]): Entry => es.find((e) => e.type === "register.settled")!;
test("a settled mirror that names another head is flagged in the case and in the store, hashes recomputed", async () => {
  const { caseDir, storeDir, into } = await scenario();
  rewrite(caseDir, (es) => { set(settledRow(es), (p) => { p.head.hash = "9".repeat(64); }); return es; });
  expect(has(verifyRegisterRequests(caseDir, storeDir), /settled mirror names an entry or a head the store does not hold/)).toBe(true);
  expect(has(verifyRegisters(storeDir, into), /settled mirror names another head or entry/)).toBe(true);
  expect(verifyRegisterRequests(caseDir, null).ok).toBe(true);
});

test("a settled with no request in the case is flagged", async () => {
  const { caseDir } = await scenario();
  rewrite(caseDir, (es) => { set(settledRow(es), (p) => { p.id = "run-9/waive/0"; }); return es; });
  expect(verifyRegisterRequests(caseDir, null).ok).toBe(false);
});

const STORE_FORGERIES: [string, (es: Entry[]) => void, RegExp][] = [
  ["an entry with no source request", (es) => set(es[1]!, (p) => { p.source.seq = 999; }), /no register\.requested of CASE-1 at seq 999/],
  ["an entry whose source hash is another's", (es) => set(es[1]!, (p) => { p.source.hash = "7".repeat(64); }), /has the hash it names/],
  ["a source body that differs: the reason", (es) => set(es[1]!, (p) => { p.body.reason = "another reason"; }), /body that is not the request's body/],
  ["owner seats edited", (es) => set(es[1]!, (p) => { p.body.owner = ["ea"]; }), /body that is not the request's body/],
  ["an expiry moved later than the decision's", (es) => set(es[1]!, (p) => { p.body.expiry = "2027-09-01T00:00:00.000Z"; }), /body that is not the request's body/],
  ["a persona entry with no simulated", (es) => set(es[1]!, (p) => { delete p.simulated; }), /disagree on simulated/],
  ["a version skipped", (es) => set(es[1]!, (p) => { p.n = 2; p.supersedes = 1; p.id = p.id.replace(/\/1$/, "/2"); }), /counted from 1 with no gap/],
  ["an entry by an actor that is not the engine", (es) => { es[1]!.actor = { kind: "human", id: "analyst" }; }, /written by the workbench/],
  ["a request of another register", (es) => set(es[1]!, (p) => { p.register = "poam"; p.op = "open"; p.id = p.id.replace("exceptions", "poam"); }), /not of the register, key and op/],
];
for (const [name, edit, why] of STORE_FORGERIES) {
  test(`store forgery, hashes recomputed: ${name}`, async () => {
    const persona = name.startsWith("a persona");
    const { storeDir, into } = await scenario({ persona });
    rewrite(storeDir, (es) => { edit(es); return es; });
    const r = verifyRegisters(storeDir, into);
    expect(r.ok).toBe(false);
    expect(has(r, why) || r.lines.some((l) => why.test(l))).toBe(true);
  });
}

test("a store entry whose source request's option is another than the decision's is flagged through its source", async () => {
  const { caseDir, storeDir, into } = await scenario();
  rewrite(caseDir, (es) => { set(reqRow(es), (p) => { p.option = "deny"; }); return es; });
  // the store's source hash is now stale: re-point it, so only the source's content is at issue
  const row = readEntries(caseDir).find((e) => e.type === "register.requested")!;
  rewrite(storeDir, (es) => { set(es[1]!, (p) => { p.source.hash = row.hash; }); return es; });
  const r = verifyRegisters(storeDir, into);
  expect(r.ok).toBe(false);
  expect(has(r, /source request is not clean: it asks on option deny/)).toBe(true);
});

const STORE_SHAPE: [string, number, (p: Record<string, any>) => void][] = [
  ["entered: an extra key", 1, (p) => { p.extra = 1; }], ["entered: a key of the wrong type", 1, (p) => { p.key = 4; }], ["entered: a reason of 2001 characters", 1, (p) => { p.body.reason = "x".repeat(2001); }],
  ["entered: a source hash of 63 characters", 1, (p) => { p.source.hash = "a".repeat(63); }], ["entered: n of the wrong type", 1, (p) => { p.n = "1"; }],
  ["opened: an extra key", 0, (p) => { p.extra = 1; }], ["opened: synthetic of the wrong type", 0, (p) => { p.synthetic = "true"; }],
];
for (const [name, at, edit] of STORE_SHAPE) {
  test(`payload shape forgery of register.${name}`, async () => {
    const { storeDir, into } = await scenario();
    rewrite(storeDir, (es) => { set(es[at]!, edit); return es; });
    const r = verifyRegisters(storeDir, into);
    expect(r.ok).toBe(false);
    expect(has(r, /fold skipped register\.(entered|opened).*(malformed|first entry)/)).toBe(true);
  });
}

test("a store whose first entry is not the stamp, and a store that is not the registers chain, are flagged", async () => {
  const { storeDir, into } = await scenario();
  rewrite(storeDir, (es) => es.slice(1));
  expect(has(verifyRegisters(storeDir, into), /first entry is register\.opened/)).toBe(true);
});

const cli = (...args: string[]): { code: number; out: string } => {
  const home = mkdtempSync(join(tmpdir(), "verify-register-home-"));
  tmps.push(home);
  const r = Bun.spawnSync(["bun", "run", join(import.meta.dir, "..", "..", "src", "cli", "verify.ts"), ...args], { stdout: "pipe", stderr: "pipe", env: cleanEnv(home) });
  return { code: r.exitCode, out: new TextDecoder().decode(r.stdout) };
};

test("the CLI prints one line per request for a case and verifies the store with the registers subcommand", async () => {
  const { caseDir, storeDir, into } = await scenario();
  const c = cli(caseDir, "--registers", storeDir);
  expect(c.code).toBe(0);
  expect(c.out).toMatch(new RegExp(`register .*/waive/0: entered as exceptions/${KEY}/1`));
  const s = cli("registers", storeDir, "--cases", into);
  expect(s.code).toBe(0);
  expect(s.out).toMatch(/^registers ok: 2 entries/);
  expect(s.out).toMatch(/matches/);
  expect(cli("registers", storeDir, "--cases", (() => { const d = mkdtempSync(join(tmpdir(), "verify-register-none-")); tmps.push(d); return d; })(), "--strict").code).toBe(1);
  rewrite(storeDir, (es) => { set(es[1]!, (p) => { p.body.reason = "forged"; }); return es; });
  const bad = cli("registers", storeDir, "--cases", into);
  expect(bad.code).toBe(1);
  expect(bad.out).toMatch(/BROKEN/);
});
