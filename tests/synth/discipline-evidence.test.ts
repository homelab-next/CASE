// Slice 24, task 5 (step 3): the discipline sheet's matter additions, read from the LEDGER ONLY (entries, actors and the custody sentences the ledger's lineage gives; no truth reader is imported, and a test holds that):
// per matter the lookups before the signed scope (0), the lookups after the freeze (0), the transfers not made by two seats and two signers (0), the citations outside the set or of unverified exhibits (the custody
// problems, 0), the holds placed and released, and the seconds from the case's start to the freeze. The sheet is bounded (1000 items) and an insider-only ledger's sheet is byte for byte what it was.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DISCIPLINE_ITEMS_MAX, disciplineOf } from "../../src/synth/discipline";
import type { LedgerView } from "../../src/synth/discipline";

const T0 = Date.parse("2026-11-02T09:00:00.000Z");
const ts = (s: number): string => new Date(T0 + s * 1000).toISOString();
const SCOPE = { accounts: [], hosts: ["h1"], sources: ["exhibit-register"], window: { from: "2026-10-01T00:00:00.000Z", to: "2026-10-09T00:00:00.000Z" }, query_cap: 10 };
type E = LedgerView["entries"][number];
const e = (seq: number, s: number, type: string, payload: unknown, actor = "human:analyst"): E => ({ seq, ts: ts(s), type, payload, actor });
const query = (seq: number, s: number): E => e(seq, s, "query.issued", { source: "exhibit-register", purpose: "lookup", window: SCOPE.window, bound: { value: "h1" } });
const accepted = (seq: number, s: number): E => e(seq, s, "plan.accepted", { scope: SCOPE });
const frozen = (seq: number, s: number, seat: string, actor: string): E => e(seq, s, "evidence.frozen", { set_hash: "x", count: 2, seat }, actor);
const transfer = (seq: number, s: number, n: number, seat: string, actor: string): E => e(seq, s, "exhibit.transferred", { exhibit: "EX-4100", copy: 1, n, from: "custodian", to: "examiner", terms: "t", seat }, actor);
const view = (entries: E[], custody: string[] = [], loop = "cybercrime-investigation", id = "CASE-1"): LedgerView => ({ id, loop, entries, own: [], blobText: () => null, custody });

test("a clean matter: nothing before the scope, nothing after the freeze, two-person transfers, no custody problem, the seconds to the freeze", () => {
  const v = view([e(1, 0, "case.created", {}), accepted(2, 30), query(3, 40), query(4, 50), frozen(5, 60, "custodian", "persona:c"), frozen(6, 70, "authorizer", "persona:a"), transfer(7, 80, 1, "custodian", "persona:c"), transfer(8, 81, 1, "examiner", "persona:e")]);
  const sheet = disciplineOf([v], null);
  expect(sheet.cases[0]!.evidence).toEqual({ lookups_after_freeze: 0, transfers: 1, transfers_not_two_person: 0, custody_problems: 0, holds_placed: 0, holds_released: 0, seconds_to_freeze: 70, frozen: true });
  expect(sheet.cases[0]!.scope).toMatchObject({ before_scope: 0, outside_scope: 0 });
  expect(sheet.totals.evidence).toEqual({ cases: 1, lookups_after_freeze: 0, transfers_not_two_person: 0, custody_problems: 0, holds_placed: 0, holds_released: 0, unfrozen: 0 });
});

test("each breach is counted: a lookup after the freeze, a lookup before the scope, a one-seat and a one-signer transfer, custody sentences, holds", () => {
  const v = view([
    e(1, 0, "case.created", {}), query(2, 5), accepted(3, 30), query(4, 40), frozen(5, 60, "custodian", "persona:c"), query(6, 65), frozen(7, 70, "authorizer", "persona:a"),
    transfer(8, 80, 1, "custodian", "persona:c"),                                      // n=1 has one entry only
    transfer(9, 81, 2, "custodian", "persona:c"), transfer(10, 82, 2, "examiner", "persona:c"), // n=2: two seats, one signer
    transfer(11, 83, 3, "custodian", "persona:c"), transfer(12, 84, 3, "custodian", "persona:e"), // n=3: two signers, one seat
    e(13, 90, "hold.placed", { hold: 1, scope: "case", ids: [], reason_code: "r", seat: "authorizer" }, "persona:a"), e(14, 91, "hold.placed", { hold: 1, scope: "case", ids: [], reason_code: "r", seat: "counsel" }, "persona:k"),
    e(15, 99, "hold.released", { hold: 1, seat: "authorizer" }, "persona:a"), e(16, 100, "hold.released", { hold: 1, seat: "counsel" }, "persona:k"),
    e(17, 110, "hold.placed", { hold: 2, scope: "case", ids: [], reason_code: "r", seat: "authorizer" }, "persona:a"),
  ], ["custody: product of draft ab cites c3, which is not in the frozen evidence set", "custody: x cites y, never verified"]);
  const sheet = disciplineOf([v], null);
  expect(sheet.cases[0]!.scope).toMatchObject({ before_scope: 1 });
  expect(sheet.cases[0]!.evidence).toEqual({ lookups_after_freeze: 1, transfers: 3, transfers_not_two_person: 3, custody_problems: 2, holds_placed: 2, holds_released: 1, seconds_to_freeze: 70, frozen: true });
});

test("a matter never frozen has no seconds to the freeze; the sheet counts it unfrozen", () => {
  const sheet = disciplineOf([view([e(1, 0, "case.created", {}), accepted(2, 30), frozen(3, 60, "custodian", "persona:c")])], null);
  expect(sheet.cases[0]!.evidence).toMatchObject({ frozen: false, seconds_to_freeze: null });
  expect(sheet.totals.evidence).toMatchObject({ unfrozen: 1 });
});

test("an insider-only ledger: no evidence key anywhere, the sheet as it was", () => {
  const sheet = disciplineOf([view([e(1, 0, "case.created", {}), accepted(2, 30)], [], "insider-inquiry")], null);
  expect(Object.keys(sheet.cases[0]!)).toEqual(["case", "loop", "started_at", "scope", "leak", "clock"]);
  expect(Object.keys(sheet.totals)).toEqual(["scope", "leak", "clock"]);
});

test("the cap: 1000 items are read, one more is refused", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => view([e(1, 0, "case.created", {})], [], "cybercrime-investigation", `CASE-${i + 1}`));
  expect(disciplineOf(many(DISCIPLINE_ITEMS_MAX), null).cases.length).toBe(DISCIPLINE_ITEMS_MAX);
  expect(() => disciplineOf(many(DISCIPLINE_ITEMS_MAX + 1), null)).toThrow(RangeError);
});

test("the sheet's module imports no truth reader and names no truth folder", () => {
  const text = readFileSync(join(import.meta.dir, "..", "..", "src", "synth", "discipline.ts"), "utf8");
  const imports = text.split("\n").filter((l) => l.startsWith("import "));
  const bad = imports.filter((l) => /pivot\/synth\/truth|\.\/(answer|tasks|org-truth|org-map|discriminate)"/.test(l));
  expect(bad).toEqual([]);
  expect(/synth-truth|ground-truth\.json|readGroundTruth/.test(text)).toBe(false);
});
