// Slice 21, Task 3: verify recomputes a firing a register event made, from the register store and the source case, and nothing is taken on the case's word.
// Each forgery rewrites a ledger and recomputes every hash, so the chain is intact and only what the lie breaks is seen. Synthetic only (org acme-test, *.example).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BlobStore } from "../../src/core/blobs";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { keyOf } from "../../src/core/register";
import type { RegisterDecl } from "../../src/core/register";
import { RegisterStore } from "../../src/core/regstore";
import type { Entry } from "../../src/core/types";
import { triggerLines, verifyTriggers } from "../../src/core/verify";
import { registerClaimSource, registerExpirySource } from "../../src/pipeline/register-events";
import { fireTriggers, reconcileTriggers } from "../../src/pipeline/triggers";
import type { TriggerRef } from "../../src/pipeline/triggers";
import { AO_GATE, AUTHORIZE, human, loaded, ORG, readEntries, rewrite, signing } from "../helpers/signed-case";

const SUBJECT = { control: "c-patched", entities: ["host-b.example", "host-a.example"] };
const KEY = keyOf(SUBJECT);
const SINCE = "2026-11-20T00:00:00.000Z";
const EXP_AT = "2026-12-04T10:00:00.000Z";
const CLAIM_AT = "2026-12-05T10:00:00.000Z";
const sim = { synthetic: true, orgHashes: new Set<string>() };
const refs = (event: string): TriggerRef[] => [{ loop: "review", decl: { id: "fires", event, overlap: "allow" } }];

/** A case that passes a gate (a person's) writing an entry, entered in the store, then the case a register event fires, all copied out. */
async function fixture(into: string, what: "exceptions" | "poam"): Promise<void> {
  const clock: { override: string | null } = { override: null };
  const sg = signing({ synthetic: true, subject: SUBJECT, clock });
  const decl: RegisterDecl = what === "exceptions" ? { id: "waive", register: "exceptions", op: "grant", on_option: "authorize", subject: "inputs" } : { id: "track", register: "poam", op: "open", on_option: "authorize", subject: "inputs" };
  const r = sg.rig({ publish: AO_GATE, registers: [decl] }, { org: loaded(ORG), synthetic: true, product: (n) => sg.record(n, AUTHORIZE) });
  await sg.toPublishGate(r);
  r.engine.approve({ actor: human, option: "authorize", expiry: what === "exceptions" ? EXP_AT : "2026-12-20T10:00:00.000Z", note: "the vendor patch lands in January" });
  sg.wb.reconcileRegisters();
  const at = what === "exceptions" ? EXP_AT : CLAIM_AT;
  clock.override = at;
  const source = what === "exceptions" ? registerExpirySource(() => sg.wb.registerState()) : registerClaimSource(() => sg.wb.registerState(), () => [{ key: KEY, claimed_by: { person: "analyst" }, at }]);
  const fired = fireTriggers(sg.wb, refs(what === "exceptions" ? "register.expiry" : "register.claim"), { now: at, since: SINCE, cap: 16, source, mode: "wall" });
  if (fired.made.length !== 1) throw new Error(`the fixture fired ${fired.made.length} cases`);
  reconcileTriggers(sg.wb);
  sg.finish(into, "CASE-1", { all: true });
}

let root: string;
let exp: string;
let claim: string;
beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "verify-trigger-register-"));
  exp = join(root, "exp");
  claim = join(root, "claim");
  await fixture(exp, "exceptions");
  await fixture(claim, "poam");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const copies: string[] = [];
const copy = (from: string): string => { const d = mkdtempSync(join(tmpdir(), "verify-trigger-register-lie-")); copies.push(d); cpSync(from, d, { recursive: true }); return d; };
afterAll(() => { for (const d of copies) rmSync(d, { recursive: true, force: true }); });
const check = (d: string, opts: { store?: string | null; strict?: boolean } = {}, id = "CASE-2") => verifyTriggers(join(d, id), d, sim, { store: opts.store === undefined ? join(d, "_registers") : opts.store, ...(opts.strict === true ? { strict: true } : {}) });
const firedOf = (xs: Entry[]) => xs.find((e) => e.type === "trigger.fired")!.payload as unknown as { register: Record<string, unknown>; id: string; occurrence: string };
const problems = (r: { problems: string[] }): string => r.problems.join("\n");
/** An entry made in a copied store, from an invented source, as the store's engine would. */
function enterInStore(dir: string, op: "renew" | "close" | "reject" | "revoke", register: "exceptions" | "poam", at: string, expiry: string | null, source = "CASE-9"): void {
  const store = RegisterStore.open(join(dir, "_registers"), { synthetic: true, now: () => at });
  try {
    const n = store.state.byKey[`${register}/${KEY}`]!.length + 1;
    store.enter({ case: source, seq: 50 + n, hash: "b".repeat(63) + n }, { id: `run-1/other/${n}`, decl: "other", register, op, option: "opt", key: KEY, body: { subject: { control: SUBJECT.control, entities: [...SUBJECT.entities].sort() }, owner: ["ao"], reason: "later", expiry, conditions: [], at } });
  } finally {
    store.close();
  }
}

test("an honest expiry firing verifies against the store and its source case, and says so", () => {
  const r = check(exp);
  expect(r).toMatchObject({ ok: true, problems: [] });
  expect(r.not_checked).toEqual([]);
  expect(triggerLines(r).join("\n")).toContain("register exceptions");
  expect(readEntries(join(exp, "CASE-2")).find((e) => e.type === "trigger.fired")!.payload).toMatchObject({ register: { register: "exceptions", key: KEY, n: 1, reason: "expiry", source_case: "CASE-1" } });
});

test("an honest claim firing verifies, and the claimant is the case's requester", () => {
  expect(check(claim)).toMatchObject({ ok: true, problems: [], not_checked: [] });
});

test("a store that is not loaded is NOT CHECKED, not a failure, and a failure under --strict; the source case still has to agree", () => {
  const r = check(exp, { store: null });
  expect(r.ok).toBe(true);
  expect(r.not_checked).toHaveLength(1);
  expect(triggerLines(r).join("\n")).toContain("NOT CHECKED");
  expect(check(exp, { store: null, strict: true })).toMatchObject({ ok: false });
  expect(problems(check(exp, { store: null, strict: true }))).toContain("not checked");
});

test("a firing on an expiry that had not passed is named", () => {
  const lie = copy(exp);
  rewrite(join(lie, "_registers"), (xs) => { const e = xs.find((x) => x.type === "register.entered")!.payload as unknown as { body: { expiry: string } }; e.body.expiry = "2026-12-30T10:00:00.000Z"; return xs; });
  expect(problems(check(lie))).toMatch(/expiry 2026-12-30T10:00:00.000Z is after the firing/);
});

test("a firing that names an entry that was superseded before it is named", () => {
  const lie = copy(exp);
  enterInStore(lie, "renew", "exceptions", "2026-12-02T09:00:00.000Z", "2027-01-20T00:00:00.000Z");
  expect(problems(check(lie))).toMatch(/exceptions\/.+\/1 was superseded: version 2 stood at the firing/);
});

test("a firing on an exception that was revoked before the instant is named", () => {
  const lie = copy(exp);
  enterInStore(lie, "revoke", "exceptions", "2026-12-02T09:00:00.000Z", null);
  expect(problems(check(lie))).toMatch(/revoked|superseded/);
});

test("a firing that names an entry the store does not hold, at that version, is named", () => {
  const lie = copy(exp);
  rewrite(join(lie, "CASE-2"), (xs) => { const p = firedOf(xs); p.register.n = 2; p.occurrence = `exceptions/${KEY}/2/expiry`; p.id = `review/fires/${p.occurrence}`; return xs; });
  expect(problems(check(lie))).toMatch(/names exceptions\/.+\/2, which the register store does not hold/);
});

test("a firing whose subject is not the entry's is named", () => {
  const lie = copy(exp);
  rewrite(join(lie, "CASE-2"), (xs) => { firedOf(xs).register.subject = { control: "c-other", entities: ["host-a.example"] }; return xs; });
  expect(problems(check(lie))).toMatch(/subject is not the entry's/);
});

test("a reopens link to another case is named (the store says which case wrote the entry)", () => {
  const lie = copy(exp);
  rewrite(join(lie, "CASE-2"), (xs) => { firedOf(xs).register.source_case = "CASE-7"; return xs; });
  expect(problems(check(lie))).toMatch(/reopens CASE-7, and the entry was written by CASE-1/);
});

test("without the store, a reopens link to a case that holds no such entry is named, from the case that is here", () => {
  const lie = copy(exp);
  rewrite(join(lie, "CASE-2"), (xs) => { firedOf(xs).register.source_case = "CASE-2"; return xs; });
  expect(problems(check(lie, { store: null }))).toMatch(/CASE-2 holds no settled entry/);
});

test("a source case that does not record it was reopened is named", () => {
  const lie = copy(exp);
  rewrite(join(lie, "CASE-1"), (xs) => xs.filter((x) => x.type !== "trigger.followed"));
  expect(problems(check(lie))).toMatch(/CASE-1 does not record that it was reopened/);
});

test("the same occurrence fired in two cases is named, whatever the loop or trigger it was fired under", () => {
  const same = copy(exp);
  cpSync(join(same, "CASE-2"), join(same, "CASE-3"), { recursive: true });
  expect(problems(check(same))).toMatch(/is fired in CASE-3 too/);
  const other = copy(exp);
  cpSync(join(other, "CASE-2"), join(other, "CASE-3"), { recursive: true });
  rewrite(join(other, "CASE-3"), (xs) => { const p = firedOf(xs); (p as unknown as { trigger: string }).trigger = "second"; p.id = `review/second/${p.occurrence}`; return xs; });
  expect(problems(check(other))).toMatch(/occurrence exceptions\/.+\/1\/expiry is fired in CASE-3 too/);
});

test("a register firing that names a previous case or binds a baseline is named", () => {
  const lie = copy(exp);
  rewrite(join(lie, "CASE-2"), (xs) => { (xs.find((x) => x.type === "trigger.fired")!.payload as unknown as { previous: unknown }).previous = { case: "CASE-1", product_hash: "a".repeat(64) }; return xs; });
  expect(problems(check(lie))).toMatch(/names no previous case/);
});

test("a claim for a key that is not an open item is named: closed, rejected since, or never opened", () => {
  const closed = copy(claim);
  enterInStore(closed, "close", "poam", "2026-12-03T09:00:00.000Z", null);
  expect(problems(check(closed))).toMatch(/is not an open item/);
  const rejected = copy(claim);
  enterInStore(rejected, "reject", "poam", "2026-12-03T09:00:00.000Z", null);
  expect(problems(check(rejected))).toMatch(/poam\/.+\/1 was superseded: version 2 stood at the firing/);
  const unknown = copy(claim);
  rewrite(join(unknown, "CASE-2"), (xs) => { const p = firedOf(xs); p.register.key = "c-patched.000000000000"; p.occurrence = "poam/c-patched.000000000000/1/claim"; p.id = `review/fires/${p.occurrence}`; return xs; });
  expect(problems(check(unknown))).toMatch(/which the register store does not hold/);
});

test("a claim whose claimant is not the case's requester is named, and a claim on an exception is malformed", () => {
  const lie = copy(claim);
  rewrite(join(lie, "CASE-2"), (xs) => { firedOf(xs).register.claimed_by = { person: "someone-else" }; return xs; });
  expect(problems(check(lie))).toMatch(/claimed_by is not the person who asked for this case/);
  const wrong = copy(claim);
  rewrite(join(wrong, "CASE-2"), (xs) => { const p = firedOf(xs); p.register.register = "exceptions"; p.occurrence = `exceptions/${KEY}/1/claim`; p.id = `review/fires/${p.occurrence}`; return xs; });
  expect(problems(check(wrong))).toMatch(/malformed/);
});

test("a claim, with no store, is checked against the case's bound snapshot when it has one and is NOT CHECKED when it has none", () => {
  const r = check(claim, { store: null });
  expect(r.ok).toBe(true);
  expect(r.not_checked).toHaveLength(1);
});

test("with a bound snapshot and no store, a claim is held to it: its key must be an open item there", () => {
  const bind = (dir: string, entries: unknown[]): void => {
    const ref = new BlobStore(join(dir, "CASE-2", "blobs")).put(canonical({ format: 1, entries } as unknown as Json));
    rewrite(join(dir, "CASE-2"), (xs) => { const at = xs[0]!; xs.push({ ...at, ts: xs.at(-1)!.ts, type: "register.bound", payload: { version: "a".repeat(64), head: { seq: 0, hash: "0".repeat(64) }, blob: ref, at: at.ts, entries: [] } } as unknown as Entry); return xs; });
  };
  const honest = copy(claim);
  bind(honest, [{ id: `poam/${KEY}/1`, register: "poam", key: KEY, n: 1, op: "open", body: {} }]);
  const ok = check(honest, { store: null });
  expect(ok).toMatchObject({ ok: true, not_checked: [] });
  expect(triggerLines(ok).join("\n")).toContain("matches the case's bound snapshot");
  // a refused claim leaves the item open as a `reject` version: a second claim is held to it too
  const again = copy(claim);
  bind(again, [{ id: `poam/${KEY}/2`, register: "poam", key: KEY, n: 2, op: "reject", body: {} }]);
  expect(check(again, { store: null })).toMatchObject({ ok: true, not_checked: [] });
  const lie = copy(claim);
  bind(lie, []);
  expect(problems(check(lie, { store: null }))).toMatch(/not an open item of the case's bound snapshot/);
});

test("every field of a fired register is checked: an unknown field, an n of 0, 17 entities, a claimant on an expiry are each named as malformed", () => {
  const edits: [string, (r: Record<string, unknown>) => void][] = [
    ["an unknown field", (r) => { r.extra = 1; }],
    ["an n of 0", (r) => { r.n = 0; }],
    ["17 entities", (r) => { r.subject = { control: "c-patched", entities: Array.from({ length: 17 }, (_, i) => `h${i}.example`) }; }],
    ["a claimant on an expiry", (r) => { r.claimed_by = { person: "analyst" }; }],
    ["an unknown reason", (r) => { r.reason = "revoked"; }],
    ["a key that is not a key", (r) => { r.key = "nope"; }],
  ];
  for (const [what, edit] of edits) {
    const lie = copy(exp);
    rewrite(join(lie, "CASE-2"), (xs) => { edit(firedOf(xs).register); return xs; });
    expect([what, problems(check(lie))]).toEqual([what, expect.stringContaining("malformed")]);
  }
});

test("a register firing that is not by the engine, or not in the first commit, is named like any other firing", () => {
  const lie = copy(exp);
  rewrite(join(lie, "CASE-2"), (xs) => { xs.find((x) => x.type === "trigger.fired")!.actor = human; return xs; });
  expect(problems(check(lie))).toContain("was not written by the workbench");
});

// C5: once a run bound the loop version, the lock must declare the trigger that fired, as an event of the reason's subject.
const bindLock = (dir: string, triggers: unknown[]): void => {
  const lock = new BlobStore(join(dir, "CASE-2", "blobs")).put(canonical({ format: 1, loop: "review", triggers } as unknown as Json));
  rewrite(join(dir, "CASE-2"), (xs) => { xs.push({ ...structuredClone(xs.at(-1)!), type: "loop.bound", payload: { loop: "review", version: 1, hash: "h".repeat(64), lock } } as Entry); return xs; });
};

test("FORGERY (loop lock): an expiry firing whose bound loop version declares the claim event, or no such trigger, is named; an honest lock passes", () => {
  const honestLock = copy(exp);
  bindLock(honestLock, [{ id: "fires", event: "register.expiry", overlap: "allow" }]);
  expect(check(honestLock)).toMatchObject({ ok: true, problems: [] });
  const claimLock = copy(exp);
  bindLock(claimLock, [{ id: "fires", event: "register.claim", overlap: "allow" }]);
  expect(problems(check(claimLock))).toMatch(/the loop version the case bound declares the event register\.claim for trigger fires, not register\.expiry/);
  const none = copy(exp);
  bindLock(none, [{ id: "other", event: "register.expiry" }]);
  expect(problems(check(none))).toMatch(/the loop version the case bound declares no event trigger fires/);
  const schedule = copy(exp);
  bindLock(schedule, [{ id: "fires", schedule: { oncalendar: "weekly" } }]);
  expect(problems(check(schedule))).toMatch(/declares no event trigger fires/);
  const claimed = copy(claim);
  bindLock(claimed, [{ id: "fires", event: "register.expiry" }]);
  expect(problems(check(claimed))).toMatch(/declares the event register\.expiry for trigger fires, not register\.claim/);
});

test("a claim case that decided its own item at the very instant it was fired still verifies: its own decision is after its firing, whatever the clock says; another case's is not", () => {
  const own = copy(claim);
  enterInStore(own, "close", "poam", CLAIM_AT, null, "CASE-2");
  expect(check(own)).toMatchObject({ ok: true, problems: [] });
  const other = copy(claim);
  enterInStore(other, "close", "poam", CLAIM_AT, null, "CASE-9");
  expect(problems(check(other))).toMatch(/is not an open item at the firing|was superseded/);
});
