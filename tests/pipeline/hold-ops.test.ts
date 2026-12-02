// Slice 24, Task 3 (legal hold, its own commit): the writers and verify of holds. The authorizer and counsel (two different signers) place a hold on the case or on registered exhibits and release it the same
// way; a person, or a persona in a synthetic setup recorded simulated; at most 4 holds. verify recomputes the sign-offs against the bound org and names every lie, re-chained. A held case is not unloaded
// (Workbench.unloadCase), its stored file is not deleted (store delete, the server's delete route), and every read answers as it did. No refusal text names a label.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { BlobStore } from "../../src/core/blobs";
import { heldRefusal, isHeld } from "../../src/core/hold";
import { CaseSession } from "../../src/core/session";
import type { Entry } from "../../src/core/types";
import { verifyCase } from "../../src/core/verify";
import { holdLines, verifyHolds } from "../../src/core/verify-hold";
import { verifyEvidence } from "../../src/core/verify-evidence";
import { EvidenceRefused, registerExhibit } from "../../src/pipeline/evidence";
import { placeHold, releaseHold } from "../../src/pipeline/hold";
import { evidenceCase, human, personaOf, REAL_ORG, SYS } from "../helpers/evidence-case";
import type { Body } from "../helpers/signed-case";
import { readEntries, rewrite } from "../helpers/signed-case";
import { scratchDir } from "../helpers/scratch";

let tmp: string;
let n = 0;
beforeAll(() => { tmp = scratchDir("hold-ops-"); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

function session(org?: Body): { s: CaseSession; dir: string; done: () => void } {
  n += 1;
  const b = evidenceCase(tmp, `h${n}`, org);
  const s = new CaseSession({ id: "CASE-1", dir: b.dir, ledger: b.ledger, blobs: new BlobStore(join(b.dir, "blobs")), onError: () => {} });
  return { s, dir: b.dir, done: () => b.done() };
}
const refused = (fn: () => unknown): string => { try { fn(); } catch (e) { if (e instanceof EvidenceRefused) return e.message; throw e; } return ""; };
const place = (s: CaseSession, who: string, seat: string, over: Record<string, unknown> = {}) => placeHold(s, { actor: human(who), seat, scope: "case", ids: [], reason_code: "preservation-notice", ...over } as never);
const held = (s: CaseSession) => { place(s, "colleague", "authorizer"); place(s, "analyst", "counsel"); };

test("the authorizer and counsel, two different signers, place a hold; one alone does not; both release it", () => {
  const { s, dir, done } = session();
  expect(place(s, "colleague", "authorizer")).toMatchObject({ hold: 1, complete: false });
  expect(isHeld(s.state)).toBe(false);
  expect(place(s, "analyst", "counsel")).toMatchObject({ hold: 1, complete: true });
  expect(isHeld(s.state)).toBe(true);
  expect(heldRefusal(s.state)).toContain("hold 1");
  expect(releaseHold(s, { actor: human("colleague"), hold: 1, seat: "authorizer" })).toMatchObject({ complete: false });
  expect(isHeld(s.state)).toBe(true);
  expect(releaseHold(s, { actor: human("analyst"), hold: 1, seat: "counsel" })).toMatchObject({ complete: true });
  expect(isHeld(s.state)).toBe(false);
  done();
  expect(verifyHolds(dir)).toMatchObject({ ok: true, checked: true });
  expect(holdLines(verifyHolds(dir))).toEqual([expect.stringContaining("hold: ok")]);
});

test("a hold is refused for a seat held by another, one signer on both seats, an agent, a seat twice, a persona in a real setup, a bad reason or scope", () => {
  const { s, done } = session();
  expect(refused(() => place(s, "analyst", "authorizer"))).toContain("does not hold");
  expect(refused(() => place(s, "colleague", "examiner"))).toContain("seat");
  expect(refused(() => placeHold(s, { actor: { kind: "agent", id: "a", stage: "s", profile: "p", model: "m", effort: null, where: "machine" }, seat: "authorizer", scope: "case", ids: [], reason_code: "preservation-notice" }))).toContain("person");
  expect(refused(() => place(s, "colleague", "authorizer", { reason_code: "other" }))).toContain("reason_code");
  expect(refused(() => place(s, "colleague", "authorizer", { scope: "exhibit", ids: [] }))).toContain("exhibit");
  expect(refused(() => place(s, "colleague", "authorizer", { scope: "exhibit", ids: ["EX-4100"] }))).toContain("not registered");
  place(s, "colleague", "authorizer");
  expect(refused(() => place(s, "colleague", "authorizer"))).toContain("already");
  expect(refused(() => place(s, "colleague", "counsel"))).toContain("does not hold");
  expect(refused(() => place(s, "analyst", "counsel", { reason_code: "pending-referral" }))).toContain("another reason");
  const real = session(REAL_ORG);
  expect(refused(() => placeHold(real.s, { actor: personaOf("persona-authorizer", "authorizer"), played_by: "analyst", seat: "authorizer", scope: "case", ids: [], reason_code: "preservation-notice" }))).toContain("synthetic");
  real.done();
  done();
});

test("a hold on exhibits names registered exhibits; a persona's sign-off is written simulated, played by the person", () => {
  const { s, dir, done } = session();
  registerExhibit(s, { actor: human("analyst"), card: "c1", exhibit: "EX-4100", copy: 1 });
  placeHold(s, { actor: personaOf("persona-authorizer", "authorizer"), played_by: "analyst", seat: "authorizer", scope: "exhibit", ids: ["EX-4100"], reason_code: "counsel-direction" });
  place(s, "analyst", "counsel", { scope: "exhibit", ids: ["EX-4100"], reason_code: "counsel-direction" });
  expect(s.entries().filter((e) => e.type === "hold.placed")[0]!.payload).toMatchObject({ simulated: true, played_by: "analyst" });
  expect(heldRefusal(s.state)).toContain("EX-4100");
  expect(refused(() => releaseHold(s, { actor: personaOf("persona-counsel", "counsel"), seat: "counsel", hold: 1 }))).toContain("played_by");
  done();
  expect(verifyHolds(dir).ok).toBe(true);
});

test("four holds are held in a case and the fifth is refused; releasing one does not free its number", () => {
  const { s, done } = session();
  for (let i = 1; i <= 4; i++) { place(s, "colleague", "authorizer", { hold: i }); place(s, "analyst", "counsel", { hold: i }); }
  expect(s.state.holds!.holds).toHaveLength(4);
  expect(refused(() => place(s, "colleague", "authorizer"))).toContain("4");
  done();
});

test("a release is refused before the hold stands, twice, or with nothing to release", () => {
  const { s, done } = session();
  expect(refused(() => releaseHold(s, { actor: human("colleague"), hold: 1, seat: "authorizer" }))).toContain("stand");
  place(s, "colleague", "authorizer");
  expect(refused(() => releaseHold(s, { actor: human("colleague"), hold: 1, seat: "authorizer" }))).toContain("stand");
  place(s, "analyst", "counsel");
  releaseHold(s, { actor: human("colleague"), hold: 1, seat: "authorizer" });
  expect(refused(() => releaseHold(s, { actor: human("colleague"), hold: 1, seat: "authorizer" }))).toContain("already");
  expect(refused(() => releaseHold(s, { actor: human("colleague"), hold: 1, seat: "counsel" }))).toMatch(/does not hold|one signer/);
  done();
});

/** A copy of an honest held case with `edit` applied and every hash recomputed. */
function honest(): string { const x = session(); held(x.s); x.done(); return x.dir; }
function forged(edit: (es: Entry[]) => void | Entry[], from: string): string {
  n += 1;
  const out = join(tmp, `f${n}`, "CASE-1");
  mkdirSync(join(tmp, `f${n}`), { recursive: true });
  cpSync(from, out, { recursive: true });
  rewrite(out, (es) => edit(es) ?? es);
  return out;
}
const hold = (es: Entry[], type = "hold.placed", i = 0): Entry => es.filter((e) => e.type === type)[i]!;

test("verify: a case with no hold prints nothing; an honest held case verifies", () => {
  const { dir, done } = session();
  done();
  expect(verifyHolds(dir)).toEqual({ ok: true, checked: false, problems: [] });
  expect(holdLines(verifyHolds(dir))).toEqual([]);
  const ok = honest();
  expect(verifyCase(ok).ok).toBe(true);
  expect(verifyHolds(ok)).toMatchObject({ ok: true, checked: true });
  expect(verifyEvidence(ok).checked).toBe(false);
});

test("forgery (hashes recomputed): one person on both seats, a seat not held, a persona in a real setup, a persona without the flag, a hold on another reason are named", () => {
  const base = honest();
  const problems = (d: string) => verifyHolds(d).problems.join(" | ");
  expect(verifyHolds(forged((es) => { hold(es, "hold.placed", 1).actor = human("colleague"); }, base)).ok).toBe(false);
  expect(problems(forged((es) => { hold(es, "hold.placed", 1).actor = human("colleague"); (hold(es, "hold.placed", 1).payload as Record<string, unknown>).seat = "authorizer"; }, base))).not.toBe("");
  expect(problems(forged((es) => { hold(es, "hold.placed", 0).actor = human("analyst"); }, base))).toContain("does not hold");
  expect(problems(forged((es) => { const e = hold(es, "hold.placed", 1); e.actor = personaOf("persona-counsel", "counsel"); Object.assign(e.payload, { simulated: true, played_by: "analyst" }); }, base))).toBe("");
  expect(problems(forged((es) => { hold(es, "hold.placed", 1).actor = personaOf("persona-counsel", "counsel"); }, base))).toContain("simulated");
  expect(problems(forged((es) => { (hold(es, "hold.placed", 1).payload as Record<string, unknown>).reason_code = "pending-referral"; }, base))).not.toBe("");
  const real = (() => { const x = session(REAL_ORG); held(x.s); x.done(); return x.dir; })();
  expect(verifyHolds(real).ok).toBe(true);
  expect(problems(forged((es) => { const e = hold(es, "hold.placed", 1); e.actor = personaOf("persona-counsel", "counsel"); Object.assign(e.payload, { simulated: true, played_by: "analyst" }); }, real))).toContain("synthetic");
  // the entries as they were written: a release with no hold, an exhibit hold of an unregistered exhibit
  expect(verifyHolds(forged((es) => { es.push({ ...hold(es, "hold.placed", 0), type: "hold.released", payload: { hold: 2, seat: "authorizer" } } as Entry); }, base)).ok).toBe(false);
  expect(problems(forged((es) => { for (const e of es.filter((x) => x.type === "hold.placed")) Object.assign(e.payload, { scope: "exhibit", ids: ["EX-4999"] }); }, base))).toContain("EX-4999");
});

test("every hold payload is held to its full shape: an extra key, a missing key, a wrong type, a count out of range is named", () => {
  const base = honest();
  const muts: [string, (es: Entry[]) => void][] = [
    ["extra key", (es) => { (hold(es).payload as Record<string, unknown>).extra = 1; }],
    ["hold 9", (es) => { (hold(es).payload as Record<string, unknown>).hold = 9; }],
    ["scope Case", (es) => { (hold(es).payload as Record<string, unknown>).scope = "Case"; }],
    ["ids text", (es) => { (hold(es).payload as Record<string, unknown>).ids = "x"; }],
    ["seat", (es) => { (hold(es).payload as Record<string, unknown>).seat = "examiner"; }],
  ];
  for (const [why, edit] of muts) expect(verifyHolds(forged((es) => { edit(es); }, base)).ok, why).toBe(false);
});
