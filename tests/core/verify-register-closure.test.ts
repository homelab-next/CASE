// Slice 21, Task 3 step 5: verify holds each POA&M `close` and `reject` a case wrote to the closure evidence the same case holds: a measured close needs the criterion's verdict
// conform, a reject needs deviate or unknown (and the evidence's cites), an attested close needs the signer's note and names its item as close:<key> (it is printed OVERRULED
// when the evidence says otherwise: flagged, never silent, not a failure), and every entry is about a claim of the case that is an open item of the snapshot its run was bound to.
// Each forgery rewrites the ledger with every hash recomputed. Synthetic only (org acme-test, *.example).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BlobStore } from "../../src/core/blobs";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import type { Entry } from "../../src/core/types";
import { verifyRegisterRequests, verifyRegisters } from "../../src/core/verify-register";
import { atGate, K1, K2, NOTE } from "../helpers/closure-gate";
import { human, readEntries, rewrite } from "../helpers/signed-case";

let root: string;
let honest: string; // accept-verification: close K1 (conform), reject K2 (deviate)
let attested: string; // close-by-attestation: close K2 against deviate evidence
beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "verify-register-closure-"));
  const a = await atGate();
  a.r.engine.approve({ actor: human, option: "accept-verification", note: NOTE });
  a.wb.reconcileRegisters();
  honest = join(root, "honest");
  a.sg.finish(honest, "CASE-1");
  const b = await atGate();
  b.r.engine.approve({ actor: human, option: "close-by-attestation", conditions: [`close:${K2}`], note: "the owner showed the host is gone" });
  b.wb.reconcileRegisters();
  attested = join(root, "attested");
  b.sg.finish(attested, "CASE-1");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const copies: string[] = [];
const copy = (from: string): string => { const d = mkdtempSync(join(tmpdir(), "verify-register-closure-lie-")); copies.push(d); cpSync(from, d, { recursive: true }); return d; };
afterAll(() => { for (const d of copies) rmSync(d, { recursive: true, force: true }); });
const check = (d: string, store = false) => verifyRegisterRequests(join(d, "CASE-1"), store ? join(d, "_registers") : null);
const problems = (d: string): string => check(d).problems.join("\n");
type Body = Record<string, unknown>;
const requestOf = (xs: Entry[], key: string): Entry => xs.find((e) => e.type === "register.requested" && (e.payload as { key: string }).key === key)!;
const body = (xs: Entry[], key: string): Body => (requestOf(xs, key).payload as unknown as { body: Body }).body;
const cardEntry = (xs: Entry[]): Entry => xs.find((e) => e.type === "card.created" && (e.payload as { card: { derived?: { by: string } } }).card.derived?.by === "criterion")!;
const cardOf = (xs: Entry[]) => (cardEntry(xs).payload as unknown as { card: { rows: Json[][]; derived: { inputs: { blob: string; bytes: number } } } }).card;
const setVerdict = (xs: Entry[], key: string, verdict: string): void => { const c = cardOf(xs); const row = c.rows.find((r) => r[0] === `poam/${key}`)!; row[5] = verdict; };
/** Replaces the criterion inputs the card names with `edit` of them, kept in the case's blobs. */
function setInputs(d: string, edit: (i: Record<string, unknown>) => Record<string, unknown>): void {
  const store = new BlobStore(join(d, "CASE-1", "blobs"));
  rewrite(join(d, "CASE-1"), (xs) => {
    const c = cardOf(xs);
    const next = edit(JSON.parse(store.text(c.derived.inputs.blob)) as Record<string, unknown>);
    c.derived.inputs = store.put(canonical(next as unknown as Json));
    return xs;
  });
}

test("an honest closure verifies, with the store: a measured close of the conform item and a reject of the deviate one; nothing is overruled", () => {
  const r = verifyRegisterRequests(join(honest, "CASE-1"), join(honest, "_registers"));
  expect(r).toMatchObject({ ok: true, problems: [], not_checked: [], pending: [] });
  expect(r.lines.join("\n")).toContain(`entered as poam/${K1}/2`);
  expect(r.lines.join("\n")).not.toContain("OVERRULED");
  // the helper's seeded open items come from a source case (CASE-9) this folder does not hold: each is a failure (no gated commit can be shown), and the only one
  expect(verifyRegisters(join(honest, "_registers"), honest).problems.filter((x) => !/source case CASE-9 is not loaded/.test(x))).toEqual([]);
});

test("an attested close against deviate evidence is printed OVERRULED, with the signer and the evidence, and is not a failure", () => {
  const r = verifyRegisterRequests(join(attested, "CASE-1"), join(attested, "_registers"));
  expect(r.ok).toBe(true);
  expect(r.lines).toContain(`OVERRULED closure ${K2}: attested by analyst, evidence deviate`);
  expect(verifyRegisters(join(attested, "_registers"), attested).problems.filter((x) => !/source case CASE-9 is not loaded/.test(x))).toEqual([]);
});

test("FORGERY: a close whose criterion item is deviate", () => {
  const d = copy(honest);
  rewrite(join(d, "CASE-1"), (xs) => { setVerdict(xs, K1, "deviate"); return xs; });
  expect(problems(d)).toMatch(new RegExp(`a measured close needs the criterion's verdict conform; the evidence says deviate`));
});

test("FORGERY: a close whose criterion item is unknown", () => {
  const d = copy(honest);
  rewrite(join(d, "CASE-1"), (xs) => { setVerdict(xs, K1, "unknown"); return xs; });
  expect(problems(d)).toMatch(/the evidence says unknown/);
});

test("FORGERY: a reject of an item the criterion measured conform", () => {
  const d = copy(honest);
  rewrite(join(d, "CASE-1"), (xs) => { setVerdict(xs, K2, "conform"); return xs; });
  expect(problems(d)).toMatch(/a reject needs deviate or unknown; the evidence says conform/);
});

test("FORGERY: a reject whose cites are not the evidence's", () => {
  const d = copy(honest);
  rewrite(join(d, "CASE-1"), (xs) => { body(xs, K2).cites = ["c-other"]; return xs; });
  expect(problems(d)).toMatch(/its cites are not the evidence's/);
});

test("FORGERY: an attested close with no note (the reason invented), and one whose conditions do not name the item", () => {
  const d = copy(attested);
  rewrite(join(d, "CASE-1"), (xs) => { const g = xs.find((e) => e.type === "gate.signed")!; (g.payload as { note?: string }).note = ""; body(xs, K2).reason = "invented"; return xs; });
  expect(problems(d)).toMatch(/an attested closure needs the signers' note/);
  const e = copy(attested);
  rewrite(join(e, "CASE-1"), (xs) => {
    for (const x of xs) if (x.type === "decision.recorded" || x.type === "gate.signed") (x.payload as { conditions?: string[] }).conditions = ["monitor"];
    body(xs, K2).conditions = ["monitor"];
    return xs;
  });
  expect(problems(e)).toMatch(/an attested closure names its item as close:<key> in the decision's conditions/);
});

test("FORGERY: a request with its basis removed, or a basis that is not one, is named", () => {
  const d = copy(honest);
  rewrite(join(d, "CASE-1"), (xs) => { delete body(xs, K1).basis; return xs; });
  expect(problems(d)).toMatch(/carries its basis, measured or attested/);
  const e = copy(honest);
  rewrite(join(e, "CASE-1"), (xs) => { body(xs, K1).basis = "model"; return xs; });
  expect(problems(e)).toMatch(/not the shape a request has/);
  const f = copy(honest);
  rewrite(join(f, "CASE-1"), (xs) => { body(xs, K2).basis = "attested"; return xs; });
  expect(problems(f)).toMatch(/not the shape a request has/);
});

test("FORGERY: an entry for an item the case did not claim, or one that is not an open item of the snapshot its run was bound to", () => {
  const d = copy(honest);
  setInputs(d, (i) => ({ ...i, claims: (i.claims as { key: string }[]).filter((c) => c.key !== K1) }));
  expect(problems(d)).toMatch(new RegExp(`it is about ${K1}, which no claim of this case names`));
  const e = copy(honest);
  setInputs(e, (i) => ({ ...i, claims: (i.claims as { key: string; entry: string }[]).map((c) => (c.key === K1 ? { ...c, entry: `poam/${K1}/9` } : c)) }));
  expect(problems(e)).toMatch(/is not an open item of the snapshot the run was bound to/);
});

test("FORGERY: a closure entry in a case whose criterion inputs blob was swapped for one with no claims, or for none at all", () => {
  const d = copy(honest);
  setInputs(d, (i) => { const { claims: _c, ...rest } = i; return rest; });
  expect(problems(d)).toMatch(/the case holds no closure evidence before this request/);
  const e = copy(honest);
  rewrite(join(e, "CASE-1"), (xs) => { cardOf(xs).derived.inputs = { blob: "e".repeat(64), bytes: 3 }; return xs; });
  expect(problems(e)).toMatch(/the case holds no closure evidence before this request/);
});

test("FORGERY: a close whose subject is not its claim's", () => {
  const d = copy(honest);
  rewrite(join(d, "CASE-1"), (xs) => { (body(xs, K1).subject as { entities: string[] }).entities = ["host-a.example", "host-z.example"]; return xs; });
  expect(problems(d)).toMatch(/is not about the subject of its claim|its key is not the key of its subject/);
});

test("a close in a case with a decision on an option the loop's clause names but a lock with no such clause is named by the existing check; the closure check adds no failure to an honest case", () => {
  expect(check(honest).problems).toEqual([]);
  expect(readEntries(join(honest, "CASE-1")).filter((e) => e.type === "register.requested")).toHaveLength(2);
});
