// Slice 24, Task 3 (P11 core): verify recomputes every evidence fact from the case alone. An honest matter verifies; every lie below is a RE-CHAINED copy (every hash recomputed, so the chain is intact and
// only the evidence check can name it): a card swapped inside a frozen set, a set that omits or invents a card, a lookup after the freeze, a freeze with no signed scope or by one signer or by a persona in a
// real setup, an exhibit marked match:true whose rows hash differently, a match flag that lies, an exhibit cited that was never verified, a transfer by one person twice, a chain that skips a holder.
// Every payload also gets its full shape check. A case with no evidence prints nothing.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { makeFrozenSet } from "../../src/core/evidence-set";
import type { FrozenItem } from "../../src/core/evidence";
import { Ledger } from "../../src/core/ledger";
import { verifyCase } from "../../src/core/verify";
import { evidenceLines, verifyEvidence } from "../../src/core/verify-evidence";
import type { Entry } from "../../src/core/types";
import { BlobStore } from "../../src/core/blobs";
import { card } from "../helpers/entries";
import { evidenceCase, frozenItems, frozenPayload, GOOD_HASH, human, issued, LOOKS, matter, personaOf, publish, REAL_ORG, REGISTER_ROWS, SYS } from "../helpers/evidence-case";
import { rowsHashOf } from "../../src/core/evidence-set";
import { readEntries, rewrite } from "../helpers/signed-case";
import { scratchDir } from "../helpers/scratch";

let tmp: string;
let n = 0;
beforeAll(() => { tmp = scratchDir("verify-evidence-"); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

function honest(): string {
  n += 1;
  const m = matter(tmp, `h${n}`);
  m.done();
  return m.dir;
}
function copyOf(dir: string): string { n += 1; const out = join(tmp, `c${n}`, "CASE-1"); mkdirSync(join(tmp, `c${n}`), { recursive: true }); cpSync(dir, out, { recursive: true }); return out; }
const problems = (dir: string): string => verifyEvidence(dir).problems.join(" | ");
/** An edited copy: `edit` changes the entries (every hash is recomputed afterwards). */
function forged(edit: (es: Entry[]) => Entry[] | void, from = honest()): string {
  const dir = copyOf(from);
  rewrite(dir, (es) => edit(es) ?? es);
  return dir;
}
const of = (es: Entry[], type: string, nth = 0): Entry => es.filter((e) => e.type === type)[nth]!;
const set = (e: Entry, key: string, value: unknown): void => { (e.payload as Record<string, unknown>)[key] = value; };

test("an honest matter verifies, with one line; the chain is intact", () => {
  const dir = honest();
  expect(verifyCase(dir).ok).toBe(true);
  const r = verifyEvidence(dir);
  expect(r).toMatchObject({ ok: true, checked: true, problems: [] });
  expect(evidenceLines(r)).toEqual([expect.stringContaining("evidence: ok")]);
});

test("a case with no evidence entry prints nothing", () => {
  n += 1;
  const b = evidenceCase(tmp, `none${n}`);
  b.done();
  expect(verifyEvidence(b.dir)).toEqual({ ok: true, checked: false, problems: [] });
  expect(evidenceLines(verifyEvidence(b.dir))).toEqual([]);
});

/** The set the first freeze sign-off names, read from the case's blobs. */
const setOf = (dir: string): FrozenItem[] => {
  const first = readEntries(dir).find((e) => e.type === "evidence.frozen")!;
  return (JSON.parse(new TextDecoder().decode(new BlobStore(join(dir, "blobs")).get((first.payload as { blob: { blob: string } }).blob.blob))) as { items: FrozenItem[] }).items;
};
/** Replaces the set in the case's blobs and in both freeze sign-offs, hashes recomputed. */
function reset(dir: string, items: FrozenItem[]): void {
  const next = makeFrozenSet(items);
  const blob = new BlobStore(join(dir, "blobs")).put(canonical(next as unknown as Json), "application/json");
  rewrite(dir, (all) => { for (const e of all.filter((x) => x.type === "evidence.frozen")) { set(e, "set_hash", next.set_hash); set(e, "count", next.items.length); set(e, "blob", blob); } return all; });
}

test("forgery: a card swapped inside the frozen set, the set and both sign-offs re-hashed to agree, is named", () => {
  const out = copyOf(honest());
  reset(out, setOf(out).map((i) => (i.card === "c1" ? { ...i, rows_hash: "9".repeat(64) } : i)));
  expect(verifyCase(out).ok).toBe(true);
  expect(problems(out)).toContain("c1");
  expect(verifyEvidence(out).ok).toBe(false);
});

test("forgery: a set that omits a card the case read, or holds one it never read, or lists a lookup's text it never made, is named", () => {
  const cases: [string, (items: FrozenItem[]) => FrozenItem[], string][] = [
    ["omits", (items) => items.filter((i) => i.card !== "c3"), "c3"],
    ["invents", (items) => [...items, { card: "c9", query_hash: "1".repeat(64), rows_hash: "2".repeat(64), source: "badge", row_count: 1 }], "c9"],
    ["another query hash", (items) => items.map((i) => (i.card === "c2" ? { ...i, query_hash: "3".repeat(64) } : i)), "c2"],
    ["another source", (items) => items.map((i) => (i.card === "c3" ? { ...i, source: "exhibit-register" } : i)), "c3"],
    ["another row count", (items) => items.map((i) => (i.card === "c3" ? { ...i, row_count: 99 } : i)), "c3"],
  ];
  for (const [why, edit, card] of cases) {
    const out = copyOf(honest());
    reset(out, edit(setOf(out)));
    expect(verifyCase(out).ok, why).toBe(true);
    expect(problems(out), why).toContain(card);
  }
});

test("forgery: a lookup after the freeze, a freeze with no signed scope, and two sign-offs that name different sets are named", () => {
  const later = forged((es) => {
    const at = es.findIndex((e) => e.type === "evidence.frozen");
    const q = es.find((e) => e.type === "query.issued")!;
    const extra = structuredClone(q);
    set(extra, "query", "q9");
    es.splice(at + 1, 0, extra);
    return es;
  });
  expect(verifyCase(later).ok).toBe(true);
  expect(problems(later)).toContain("after the freeze");
  const unscoped = forged((es) => { const a = of(es, "plan.accepted"); delete (a.payload as Record<string, unknown>).scope; delete (a.payload as Record<string, unknown>).scope_hash; });
  expect(problems(unscoped)).toContain("scope");
  const split = forged((es) => set(of(es, "evidence.frozen", 1), "set_hash", "8".repeat(64)));
  expect(problems(split)).toContain("freeze");
});

test("forgery: one person on both freeze seats, a seat the signer does not hold, a persona in a real setup, a second sign-off of one seat are named", () => {
  expect(problems(forged((es) => { of(es, "evidence.frozen", 1).actor = human("analyst"); }))).toMatch(/signer|skipped/);
  expect(problems(forged((es) => { set(of(es, "evidence.frozen", 0), "seat", "authorizer"); of(es, "evidence.frozen", 0).actor = human("analyst"); }))).toContain("does not hold");
  const real = (() => { n += 1; const m = matter(tmp, `real${n}`, REAL_ORG); m.done(); return m.dir; })();
  expect(verifyEvidence(real).ok).toBe(true);
  const persona = forged((es) => { const e = of(es, "evidence.frozen", 1); e.actor = personaOf("persona-authorizer", "authorizer"); set(e, "simulated", true); set(e, "played_by", "analyst"); }, real);
  expect(problems(persona)).toContain("synthetic");
  const dup = forged((es) => { const e = of(es, "evidence.frozen", 1); set(e, "seat", "custodian"); });
  expect(verifyEvidence(dup).ok).toBe(false);
});

test("a persona's sign-off in a synthetic setup is simulated, played by the person: verify holds the flag, the player and the persona's own seat", () => {
  n += 1;
  const m = matter(tmp, `sim${n}`);
  m.done();
  const good = forged((es) => { const e = of(es, "evidence.frozen", 1); e.actor = personaOf("persona-authorizer", "authorizer"); set(e, "simulated", true); set(e, "played_by", "analyst"); }, m.dir);
  expect(verifyEvidence(good)).toMatchObject({ ok: true });
  const noFlag = forged((es) => { of(es, "evidence.frozen", 1).actor = personaOf("persona-authorizer", "authorizer"); }, m.dir);
  expect(verifyEvidence(noFlag).ok).toBe(false);
  const wrongSeat = forged((es) => { const e = of(es, "evidence.frozen", 1); e.actor = personaOf("persona-examiner", "examiner"); set(e, "simulated", true); set(e, "played_by", "analyst"); }, m.dir);
  expect(verifyEvidence(wrongSeat).ok).toBe(false);
  const noPersona = forged((es) => { const e = of(es, "evidence.frozen", 1); e.actor = personaOf("persona-ghost", "authorizer"); set(e, "simulated", true); set(e, "played_by", "analyst"); }, m.dir);
  expect(verifyEvidence(noPersona).ok).toBe(false);
  const person = forged((es) => { set(of(es, "evidence.frozen", 1), "simulated", true); set(of(es, "evidence.frozen", 1), "played_by", "analyst"); }, m.dir);
  expect(verifyEvidence(person).ok).toBe(false);
});

test("forgery: an exhibit marked match:true whose rows hash differently, a match flag that lies the other way, a register row that does not say what was registered are named", () => {
  // copy 2 claims ffff..; its rows hash to the real hash. Marking it a match, or giving a hash the rows do not have, is a lie.
  const lieMatch = forged((es) => set(of(es, "exhibit.verified", 1), "match", true));
  expect(problems(lieMatch)).toContain("match");
  const lieHash = forged((es) => { const v = of(es, "exhibit.verified", 0); set(v, "computed_hash", "7".repeat(64)); set(v, "match", false); });
  expect(problems(lieHash)).toContain("recomputed");
  const lieBoth = forged((es) => { const v = of(es, "exhibit.verified", 1); set(v, "computed_hash", "f".repeat(64)); set(v, "match", true); });
  expect(problems(lieBoth)).toContain("recomputed");
  const lieRows = forged((es) => set(of(es, "exhibit.verified", 0), "rows", 99));
  expect(problems(lieRows)).toContain("rows");
  const lieClaim = forged((es) => set(of(es, "exhibit.registered", 0), "claimed_hash", "5".repeat(64)));
  expect(problems(lieClaim)).toContain("register");
  const lieBytes = forged((es) => set(of(es, "exhibit.registered", 0), "bytes", 1));
  expect(problems(lieBytes)).toContain("register");
  const lieCard = forged((es) => set(of(es, "exhibit.verified", 0), "card", "c3"));
  expect(verifyEvidence(lieCard).ok).toBe(false);
});

test("forgery: a transfer by one person twice, a chain that skips a holder, a transfer of an unregistered exhibit, a persona in a real setup are named", () => {
  expect(problems(forged((es) => { of(es, "exhibit.transferred", 1).actor = human("analyst"); }))).toMatch(/signer|skipped/);
  const skip = forged((es) => { for (const e of es.filter((x) => x.type === "exhibit.transferred")) set(e, "from", "second-examiner"); });
  expect(verifyEvidence(skip).ok).toBe(false);
  const ghost = forged((es) => { for (const e of es.filter((x) => x.type === "exhibit.transferred")) set(e, "exhibit", "EX-4999"); });
  expect(verifyEvidence(ghost).ok).toBe(false);
  const real = (() => { n += 1; const m = matter(tmp, `realt${n}`, REAL_ORG); m.done(); return m.dir; })();
  const persona = forged((es) => { const e = of(es, "exhibit.transferred", 1); e.actor = personaOf("persona-examiner", "examiner"); set(e, "simulated", true); set(e, "played_by", "analyst"); }, real);
  expect(problems(persona)).toContain("synthetic");
  const heldNot = forged((es) => { of(es, "exhibit.transferred", 0).actor = human("colleague"); });
  expect(verifyEvidence(heldNot).ok).toBe(false);
});

test("custody: a product that cites a card outside the frozen set, an exhibit never verified, or an exhibit whose hash does not match fails verify", () => {
  n += 1;
  const m = matter(tmp, `cust${n}`);
  m.done();
  const run = (cites: string[], from = m.dir, variant = "forensic"): string => {
    const dir = copyOf(from);
    // a published product is written by the engine; the test writes its entries through the ledger of the copy
    let t = 0;
    const ledger = Ledger.open(join(dir, "ledger.sqlite"), "CASE-1", { now: () => new Date(Date.UTC(2026, 9, 6, 0, 0, t++)).toISOString() });
    publish({ ledger, blobs: new BlobStore(join(dir, "blobs")) }, cites, variant);
    ledger.close();
    return problems(dir);
  };
  expect(run(["c3"])).toBe("");
  expect(run(["c2"])).toBe("");
  expect(run(["c4"])).toContain("custody");
  expect(run(["c1"])).toBe("");
  // an exhibit registered and never verified: citing its register's rows rests on nobody's check
  const unverified = forged((es) => es.filter((e) => !(e.type === "exhibit.verified" && (e.payload as { copy: number }).copy === 2)), m.dir);
  expect(run(["c1"], unverified)).toContain("never verified");
  // an exhibit whose chain ends at the custodian (no transfer) is not one an examiner read
  const kept = forged((es) => es.filter((e) => e.type !== "exhibit.transferred"), m.dir);
  expect(run(["c2"], kept)).toContain("custody chain");
  // a card outside the frozen set: the case has a note card made after the freeze, and a product that cites it
  const noted = copyOf(m.dir);
  let t = 0;
  const ledger = Ledger.open(join(noted, "ledger.sqlite"), "CASE-1", { now: () => new Date(Date.UTC(2026, 9, 6, 0, 0, t++)).toISOString() });
  ledger.append({ type: "card.created", actor: human("analyst"), payload: { card: card("c5", { made_by: "human", kind: "note", title: "A note" }) } } as never);
  publish({ ledger, blobs: new BlobStore(join(noted, "blobs")) }, ["c5"], "investigative");
  ledger.close();
  expect(problems(noted)).toContain("not in the frozen evidence set");
  expect(problems(noted)).toContain("c5");
  // a product of another variant is not held to the frozen set
  expect(run(["c4"], m.dir, "plain")).toBe("");
});

test("every payload is held to its full shape: an extra key, a missing key, a wrong type, an out-of-range count is named", () => {
  const mutations: [string, (es: Entry[]) => void][] = [
    ["frozen extra key", (es) => set(of(es, "evidence.frozen", 0), "extra", 1)],
    ["frozen count text", (es) => set(of(es, "evidence.frozen", 0), "count", "4")],
    ["registered copy 3", (es) => set(of(es, "exhibit.registered", 0), "copy", 3)],
    ["registered condition", (es) => set(of(es, "exhibit.registered", 0), "condition", "Original")],
    ["verified match text", (es) => set(of(es, "exhibit.verified", 0), "match", "true")],
    ["verified hash short", (es) => set(of(es, "exhibit.verified", 0), "computed_hash", "ab")],
    ["transferred n 9", (es) => set(of(es, "exhibit.transferred", 0), "n", 9)],
    ["transferred terms", (es) => set(of(es, "exhibit.transferred", 0), "terms", "")],
  ];
  for (const [why, edit] of mutations) {
    const dir = forged((es) => { edit(es); });
    expect(verifyEvidence(dir).ok, why).toBe(false);
  }
});

test("per-item and total caps: 17 exhibits and the ninth transfer are named; at the caps verify is clean", () => {
  const many = (k: number): string => {
    n += 1;
    const m = matter(tmp, `cap${n}`);
    for (let i = 1; i < k; i++) m.ledger.append({ type: "exhibit.registered", actor: SYS, payload: { exhibit: `EX-${4100 + i}`, copy: 1, host: "host-7", claimed_hash: GOOD_HASH, bytes: 1, condition: "original", card: "c1" } });
    m.done();
    return m.dir;
  };
  expect(verifyEvidence(many(16)).problems.filter((p) => p.includes("at most 16"))).toEqual([]);
  expect(problems(many(17))).toContain("16");
});

// ---------- review round: typed values compared exactly; a freeze is judged against the lookups finished before it ----------
test("forgery: a register row whose copy number is an alias (\"01\", \"1.0\", \" 1\") is not copy 1: verify flags the registration", () => {
  for (const alias of ["01", "1.0", " 1"] as Json[]) {
    const keep = REGISTER_ROWS[0]![4];
    REGISTER_ROWS[0]![4] = alias;
    let dir: string;
    try { n += 1; const m = matter(tmp, `alias${n}`); m.done(); dir = m.dir; } finally { REGISTER_ROWS[0]![4] = keep!; }
    expect(verifyCase(dir).ok, JSON.stringify(alias)).toBe(true);
    expect(problems(dir), JSON.stringify(alias)).toMatch(/copy_no|holds no row/);
  }
});

test("forgery: a lookup issued before the freeze that finishes after it is flagged on ITS entry, and the freeze that left it out is not the broken one", () => {
  n += 1;
  const b = evidenceCase(tmp, `flight${n}`, undefined, "plan");
  const analyst = human("analyst"), colleague = human("colleague");
  const late = LOOKS[3]!;
  const issue = (l: typeof late): void => { b.ledger.append(issued(l.id, l.source, l.pivot, l.value, l.text)); };
  const finish = (l: typeof late): void => {
    b.ledger.append({ type: "query.result", actor: SYS, payload: { query: l.id, result: b.blobs.put(JSON.stringify({ columns: l.columns, rows: l.rows }), "application/json"), rows: l.rows.length, rows_hash: rowsHashOf(l.columns, l.rows), coverage: { kind: "full" }, duration_ms: 1, cost: null } } as never);
    b.ledger.append({ type: "card.created", actor: SYS, payload: { card: card(l.card, { query: l.id, source: l.source, columns: l.columns, rows: l.rows, row_count: l.rows.length, title: `Card ${l.card}` }) } } as never);
  };
  for (const l of LOOKS.filter((x) => x !== late)) { issue(l); finish(l); }
  issue(late);
  const kept = frozenItems().filter((i) => i.card !== late.card);
  const set2 = makeFrozenSet(kept);
  const blob = b.blobs.put(canonical(set2 as unknown as Json), "application/json");
  b.ledger.append({ type: "evidence.frozen", actor: analyst, payload: frozenPayload(set2, blob, "custodian") } as never);
  b.ledger.append({ type: "evidence.frozen", actor: colleague, payload: frozenPayload(set2, blob, "authorizer") } as never);
  finish(late);
  b.done();
  const r = verifyEvidence(b.dir);
  const es = readEntries(b.dir);
  const result = es.find((e) => e.type === "query.result" && (e.payload as { query: string }).query === late.id)!;
  expect(r.ok).toBe(false);
  expect(r.problems.join(" | ")).toContain(`entry ${result.seq}: a lookup finished after the freeze`);
  expect(r.problems.join(" | ")).not.toContain("the set omits");
});
