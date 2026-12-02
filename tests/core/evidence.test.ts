// Slice 24, Task 3 (P11 core): the pure rules of evidence objects. The frozen set's blob (its shape, its hash, 64 items at the cap and 65 over), the four ledger entries' payloads (exact key
// sets, types, enums, caps, alternative spellings), the query and rows hashes. Synthetic only.
import { expect, test } from "bun:test";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { CUSTODY_START, EVIDENCE_LIMITS, FREEZE_SEATS, evidencePayloadProblem } from "../../src/core/evidence";
import type { FrozenItem } from "../../src/core/evidence";
import { frozenSetProblem, makeFrozenSet, queryHashOf, rowsHashOf, setHashOf } from "../../src/core/evidence-set";

const H = (c: string): string => c.repeat(64);
const item = (n: number, over: Partial<FrozenItem> = {}): FrozenItem => ({ card: `c${n}`, query_hash: H("a"), rows_hash: H("b"), source: "badge", row_count: 3, ...over });
const items = (n: number): FrozenItem[] => Array.from({ length: n }, (_, i) => item(i + 1));

test("the limits are the ruling's: 64 items a set, 16 exhibits a case, 8 transfers an exhibit, 4 holds, two copies an exhibit", () => {
  expect(EVIDENCE_LIMITS).toMatchObject({ items: 64, exhibits: 16, transfers: 8, holds: 4, copies: 2 });
  expect(CUSTODY_START).toBe("custodian");
  expect([...FREEZE_SEATS]).toEqual(["custodian", "authorizer"]);
});

test("the hashes are the canonical sha256 of what they name; the order of keys moves nothing", () => {
  const q = { source: "badge", text: "select 1", bound: { value: "a" }, window: { from: "2026-10-01T00:00:00.000Z", to: "2026-10-02T00:00:00.000Z" } };
  expect(queryHashOf(q)).toBe(sha256Hex(canonical(q as unknown as Json)));
  expect(queryHashOf({ window: q.window, bound: q.bound, text: q.text, source: q.source })).toBe(queryHashOf(q));
  expect(queryHashOf({ ...q, text: "select 2" })).not.toBe(queryHashOf(q));
  expect(rowsHashOf(["a"], [["x"]])).toBe(sha256Hex(canonical({ columns: ["a"], rows: [["x"]] })));
  expect(setHashOf(items(2))).toBe(sha256Hex(canonical(items(2) as unknown as Json)));
});

test("a frozen set is { format: 1, items, set_hash }, its items sorted by card, its hash the hash of the items; makeFrozenSet makes one", () => {
  const set = makeFrozenSet([item(2), item(1)]);
  expect(set.items.map((i) => i.card)).toEqual(["c1", "c2"]);
  expect(set.set_hash).toBe(setHashOf(set.items));
  expect(set.format).toBe(1);
  expect(frozenSetProblem(set)).toBeNull();
  expect(frozenSetProblem(makeFrozenSet([]))).toContain("at least one");
});

test("a frozen set holds 64 items at the cap and refuses 65", () => {
  expect(frozenSetProblem(makeFrozenSet(items(64)))).toBeNull();
  expect(frozenSetProblem(makeFrozenSet(items(65)))).toContain("at most 64");
});

test("a frozen set that lies in any way is refused: hash, order, duplicates, key set, types, spellings", () => {
  const good = makeFrozenSet(items(3));
  const bad: [string, unknown][] = [
    ["a hash that is not the items'", { ...good, set_hash: H("0") }],
    ["items out of order", { ...good, items: [good.items[1], good.items[0], good.items[2]] }],
    ["a card twice", (() => { const it = [item(1), item(1)]; return { format: 1, items: it, set_hash: setHashOf(it) }; })()],
    ["another format", { ...good, format: 2 }],
    ["an extra key", { ...good, extra: 1 }],
    ["an extra item key", (() => { const it = [{ ...item(1), extra: 1 }]; return { format: 1, items: it, set_hash: setHashOf(it as never) }; })()],
    ["a missing key", { format: 1, items: good.items }],
    ["items not a list", { ...good, items: "x" }],
    ["an upper-case hash", (() => { const it = [item(1, { rows_hash: "A".repeat(64) })]; return { format: 1, items: it, set_hash: setHashOf(it) }; })()],
    ["a short hash", (() => { const it = [item(1, { query_hash: "ab" })]; return { format: 1, items: it, set_hash: setHashOf(it) }; })()],
    ["a card id with spaces", (() => { const it = [item(1, { card: " c1" })]; return { format: 1, items: it, set_hash: setHashOf(it) }; })()],
    ["a negative row count", (() => { const it = [item(1, { row_count: -1 })]; return { format: 1, items: it, set_hash: setHashOf(it) }; })()],
    ["a fractional row count", (() => { const it = [item(1, { row_count: 1.5 })]; return { format: 1, items: it, set_hash: setHashOf(it) }; })()],
    ["a text row count", (() => { const it = [item(1, { row_count: "3" as never })]; return { format: 1, items: it, set_hash: setHashOf(it) }; })()],
    ["a source of spaces", (() => { const it = [item(1, { source: "  " })]; return { format: 1, items: it, set_hash: setHashOf(it) }; })()],
    ["null", null], ["a list", []], ["text", "x"],
  ];
  for (const [name, x] of bad) expect(frozenSetProblem(x), name).not.toBeNull();
});

const SIGNED = { seat: "custodian" };
const FROZEN = { set_hash: H("c"), count: 3, blob: { blob: H("d"), bytes: 100 }, ...SIGNED };
const REGISTERED = { exhibit: "EX-4100", copy: 1, host: "host-7", claimed_hash: H("e"), bytes: 4096, condition: "original", card: "c1" };
const VERIFIED = { exhibit: "EX-4100", copy: 1, computed_hash: H("e"), match: true, card: "c2", rows: 3 };
const TRANSFERRED = { exhibit: "EX-4100", copy: 1, n: 1, from: "custodian", to: "examiner", terms: "for imaging review", seat: "custodian" };

test("each of the four entries has exactly its keys, and a good one passes", () => {
  expect(evidencePayloadProblem("evidence.frozen", FROZEN)).toBeNull();
  expect(evidencePayloadProblem("exhibit.registered", REGISTERED)).toBeNull();
  expect(evidencePayloadProblem("exhibit.verified", VERIFIED)).toBeNull();
  expect(evidencePayloadProblem("exhibit.transferred", TRANSFERRED)).toBeNull();
  for (const [type, ok] of [["evidence.frozen", FROZEN], ["exhibit.registered", REGISTERED], ["exhibit.verified", VERIFIED], ["exhibit.transferred", TRANSFERRED]] as const) {
    expect(evidencePayloadProblem(type, { ...ok, extra: 1 }), `${type} with an extra key`).not.toBeNull();
    for (const key of Object.keys(ok)) {
      const { [key]: _gone, ...rest } = ok as Record<string, unknown>;
      expect(evidencePayloadProblem(type, rest), `${type} without ${key}`).not.toBeNull();
    }
    expect(evidencePayloadProblem(type, null)).not.toBeNull();
    expect(evidencePayloadProblem(type, [])).not.toBeNull();
  }
});

test("a simulated sign-off carries simulated: true and played_by together, nothing else is read", () => {
  for (const [type, ok] of [["evidence.frozen", FROZEN], ["exhibit.transferred", TRANSFERRED]] as const) {
    expect(evidencePayloadProblem(type, { ...ok, simulated: true, played_by: "analyst" }), type).toBeNull();
    expect(evidencePayloadProblem(type, { ...ok, simulated: true }), `${type} simulated without played_by`).not.toBeNull();
    expect(evidencePayloadProblem(type, { ...ok, played_by: "analyst" }), `${type} played_by without simulated`).not.toBeNull();
    expect(evidencePayloadProblem(type, { ...ok, simulated: false, played_by: "analyst" }), `${type} simulated false`).not.toBeNull();
    expect(evidencePayloadProblem(type, { ...ok, simulated: "true", played_by: "analyst" }), `${type} simulated text`).not.toBeNull();
  }
});

test("typed inputs have no other spelling: ids, copies, hashes, sizes, enums, counts, seats, terms", () => {
  const cases: [string, string, Record<string, unknown>][] = [
    ["exhibit.registered", "exhibit id lower case", { ...REGISTERED, exhibit: "ex-4100" }],
    ["exhibit.registered", "exhibit id with a space", { ...REGISTERED, exhibit: "EX-4100 " }],
    ["exhibit.registered", "exhibit id of three digits", { ...REGISTERED, exhibit: "EX-410" }],
    ["exhibit.registered", "copy 3", { ...REGISTERED, copy: 3 }],
    ["exhibit.registered", "copy 0", { ...REGISTERED, copy: 0 }],
    ["exhibit.registered", "copy as text", { ...REGISTERED, copy: "1" }],
    ["exhibit.registered", "copy fractional", { ...REGISTERED, copy: 1.5 }],
    ["exhibit.registered", "hash upper case", { ...REGISTERED, claimed_hash: "E".repeat(64) }],
    ["exhibit.registered", "hash 63 digits", { ...REGISTERED, claimed_hash: "e".repeat(63) }],
    ["exhibit.registered", "negative bytes", { ...REGISTERED, bytes: -1 }],
    ["exhibit.registered", "bytes as text", { ...REGISTERED, bytes: "4096" }],
    ["exhibit.registered", "unknown condition", { ...REGISTERED, condition: "Original" }],
    ["exhibit.registered", "host with spaces around", { ...REGISTERED, host: " host-7" }],
    ["exhibit.registered", "empty host", { ...REGISTERED, host: "" }],
    ["exhibit.registered", "card of no id", { ...REGISTERED, card: "" }],
    ["exhibit.verified", "match as text", { ...VERIFIED, match: "true" }],
    ["exhibit.verified", "negative rows", { ...VERIFIED, rows: -1 }],
    ["exhibit.verified", "hash upper case", { ...VERIFIED, computed_hash: "E".repeat(64) }],
    ["exhibit.transferred", "n 0", { ...TRANSFERRED, n: 0 }],
    ["exhibit.transferred", "n 9 (over 8 transfers)", { ...TRANSFERRED, n: 9 }],
    ["exhibit.transferred", "n as text", { ...TRANSFERRED, n: "1" }],
    ["exhibit.transferred", "from equals to", { ...TRANSFERRED, to: "custodian" }],
    ["exhibit.transferred", "a seat that is neither giver nor receiver", { ...TRANSFERRED, seat: "authorizer" }],
    ["exhibit.transferred", "empty terms", { ...TRANSFERRED, terms: "  " }],
    ["exhibit.transferred", "terms over 500 characters", { ...TRANSFERRED, terms: "x".repeat(501) }],
    ["exhibit.transferred", "a seat id in capitals", { ...TRANSFERRED, from: "Custodian" }],
    ["evidence.frozen", "count 65", { ...FROZEN, count: 65 }],
    ["evidence.frozen", "count 0", { ...FROZEN, count: 0 }],
    ["evidence.frozen", "count as text", { ...FROZEN, count: "3" }],
    ["evidence.frozen", "set hash upper case", { ...FROZEN, set_hash: "C".repeat(64) }],
    ["evidence.frozen", "a blob that is not a ref", { ...FROZEN, blob: "x" }],
    ["evidence.frozen", "a seat that is not a freeze seat", { ...FROZEN, seat: "examiner" }],
  ];
  for (const [type, why, payload] of cases) expect(evidencePayloadProblem(type as never, payload), `${type}: ${why}`).not.toBeNull();
  // the boundaries themselves are fine
  expect(evidencePayloadProblem("exhibit.transferred", { ...TRANSFERRED, n: 8 })).toBeNull();
  expect(evidencePayloadProblem("exhibit.transferred", { ...TRANSFERRED, terms: "x".repeat(500) })).toBeNull();
  expect(evidencePayloadProblem("evidence.frozen", { ...FROZEN, count: 64 })).toBeNull();
  expect(evidencePayloadProblem("exhibit.registered", { ...REGISTERED, copy: 2 })).toBeNull();
  expect(evidencePayloadProblem("exhibit.registered", { ...REGISTERED, bytes: 0 })).toBeNull();
});
