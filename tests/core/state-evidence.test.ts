// Slice 24, Task 3: the fold of the four evidence entries. A freeze is complete when both freeze seats have signed (two different signers); an exhibit is registered, verified once, and moves by transfers
// that each take both seats' sign-offs (the giver's and the receiver's, two different signers) and that chain (each from is the holder). Every other entry is skipped with a reason and changes nothing.
// A case with no evidence entry has no `evidence` key at all (the old state is byte-identical).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { fold } from "../../src/core/state";
import { makeFrozenSet } from "../../src/core/evidence-set";
import { evidenceCase, frozenItems, GOOD_HASH, human, personaOf, SYS } from "../helpers/evidence-case";
import { readEntries } from "../helpers/signed-case";
import { scratchDir } from "../helpers/scratch";

let tmp: string;
let n = 0;
beforeAll(() => { tmp = scratchDir("state-evidence-"); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

const SET = makeFrozenSet(frozenItems());
const frozen = (seat: string, extra: Record<string, unknown> = {}) => ({ set_hash: SET.set_hash, count: SET.items.length, blob: { blob: "d".repeat(64), bytes: 10 }, seat, ...extra });
const registered = (copy = 1, over: Record<string, unknown> = {}) => ({ exhibit: "EX-4100", copy, host: "host-7", claimed_hash: GOOD_HASH, bytes: 4096, condition: "original", card: "c1", ...over });
const verified = (copy = 1, over: Record<string, unknown> = {}) => ({ exhibit: "EX-4100", copy, computed_hash: GOOD_HASH, match: true, card: "c2", rows: 3, ...over });
const transfer = (nth: number, from: string, to: string, seat: string, extra: Record<string, unknown> = {}) => ({ exhibit: "EX-4100", copy: 1, n: nth, from, to, terms: "for review", seat, ...extra });

function state(entries: { type: string; payload: unknown; actor?: unknown }[]) {
  n += 1;
  const b = evidenceCase(tmp, `f${n}`);
  for (const e of entries) b.ledger.append({ type: e.type, payload: e.payload, actor: e.actor ?? SYS } as never);
  b.done();
  return fold(readEntries(b.dir));
}

test("a case with no evidence entry has no evidence key", () => {
  const s = state([]);
  expect(Object.keys(s)).not.toContain("evidence");
  expect(s.skipped).toEqual([]);
});

test("a freeze is complete when the custodian and the authorizer, two different signers, have signed the same set", () => {
  const one = state([{ type: "evidence.frozen", payload: frozen("custodian"), actor: human("analyst") }]).evidence!;
  expect(one.frozen).toMatchObject({ set_hash: SET.set_hash, count: SET.items.length, complete: false });
  expect(one.frozen!.signs.map((x) => [x.seat, x.signer])).toEqual([["custodian", { person: "analyst" }]]);
  const both = state([
    { type: "evidence.frozen", payload: frozen("custodian"), actor: human("analyst") },
    { type: "evidence.frozen", payload: frozen("authorizer", { simulated: true, played_by: "analyst" }), actor: personaOf("persona-authorizer", "authorizer") },
  ]);
  expect(both.skipped).toEqual([]);
  expect(both.evidence!.frozen).toMatchObject({ complete: true });
  expect(both.evidence!.frozen!.signs[1]).toMatchObject({ seat: "authorizer", signer: { persona: "persona-authorizer" }, simulated: true });
});

test("a freeze entry is skipped when it signs another set, a seat twice, as the same signer, or as an agent or a system", () => {
  const first = { type: "evidence.frozen", payload: frozen("custodian"), actor: human("analyst") };
  const cases: [string, { type: string; payload: unknown; actor?: unknown }][] = [
    ["another set", { type: "evidence.frozen", payload: { ...frozen("authorizer"), set_hash: "9".repeat(64) }, actor: human("colleague") }],
    ["another count", { type: "evidence.frozen", payload: { ...frozen("authorizer"), count: 2 }, actor: human("colleague") }],
    ["the same seat again", { type: "evidence.frozen", payload: frozen("custodian"), actor: human("colleague") }],
    ["the same signer in the other seat", { type: "evidence.frozen", payload: frozen("authorizer"), actor: human("analyst") }],
    ["a system", { type: "evidence.frozen", payload: frozen("authorizer"), actor: SYS }],
    ["an agent", { type: "evidence.frozen", payload: frozen("authorizer"), actor: { kind: "agent", id: "a", stage: "s", profile: "p", model: "m", effort: null, where: "machine" } }],
    ["a malformed payload", { type: "evidence.frozen", payload: { ...frozen("authorizer"), extra: 1 }, actor: human("colleague") }],
  ];
  for (const [why, entry] of cases) {
    const s = state([first, entry]);
    expect(s.skipped.length, why).toBe(1);
    expect(s.evidence!.frozen!.signs, why).toHaveLength(1);
    expect(s.evidence!.frozen!.complete, why).toBe(false);
  }
});

test("an exhibit is registered once a copy, verified once, and has at most sixteen exhibits of two copies", () => {
  const s = state([
    { type: "exhibit.registered", payload: registered(1) }, { type: "exhibit.registered", payload: registered(2, { claimed_hash: "f".repeat(64) }) },
    { type: "exhibit.verified", payload: verified(1) }, { type: "exhibit.verified", payload: verified(2, { computed_hash: GOOD_HASH, match: false }) },
  ]);
  expect(s.skipped).toEqual([]);
  expect(Object.keys(s.evidence!.exhibits).sort()).toEqual(["EX-4100#1", "EX-4100#2"]);
  expect(s.evidence!.exhibits["EX-4100#1"]).toMatchObject({ host: "host-7", holder: "custodian", verified: { match: true, rows: 3 }, transfers: [] });
  expect(s.evidence!.exhibits["EX-4100#2"]!.verified).toMatchObject({ match: false });
  // a copy twice, a verification twice, a verification of nothing registered
  const again = state([{ type: "exhibit.registered", payload: registered(1) }, { type: "exhibit.registered", payload: registered(1) }, { type: "exhibit.verified", payload: verified(1) }, { type: "exhibit.verified", payload: verified(1) }, { type: "exhibit.verified", payload: verified(2) }]);
  expect(again.skipped).toHaveLength(3);
  // sixteen exhibits are held, the seventeenth is not
  const ids = (k: number) => Array.from({ length: k }, (_, i) => ({ type: "exhibit.registered", payload: registered(1, { exhibit: `EX-${4100 + i}` }) }));
  expect(Object.keys(state(ids(16)).evidence!.exhibits)).toHaveLength(16);
  const over = state(ids(17));
  expect(Object.keys(over.evidence!.exhibits)).toHaveLength(16);
  expect(over.skipped).toHaveLength(1);
  // an agent or a persona does not register or verify
  const agent = { kind: "agent", id: "a", stage: "s", profile: "p", model: "m", effort: null, where: "machine" };
  expect(state([{ type: "exhibit.registered", payload: registered(1), actor: agent }]).skipped).toHaveLength(1);
  expect(state([{ type: "exhibit.registered", payload: registered(1), actor: personaOf("persona-custodian", "custodian") }]).skipped).toHaveLength(1);
});

test("a transfer needs the giver's and the receiver's sign-offs from two different signers and moves the exhibit; the chain starts at the custodian", () => {
  const reg = { type: "exhibit.registered", payload: registered(1) };
  const half = state([reg, { type: "exhibit.transferred", payload: transfer(1, "custodian", "examiner", "custodian"), actor: human("analyst") }]);
  expect(half.evidence!.exhibits["EX-4100#1"]).toMatchObject({ holder: "custodian" });
  expect(half.evidence!.exhibits["EX-4100#1"]!.transfers[0]).toMatchObject({ n: 1, complete: false });
  const full = state([reg,
    { type: "exhibit.transferred", payload: transfer(1, "custodian", "examiner", "custodian"), actor: human("analyst") },
    { type: "exhibit.transferred", payload: transfer(1, "custodian", "examiner", "examiner", { simulated: true, played_by: "analyst" }), actor: personaOf("persona-examiner", "examiner") },
  ]);
  expect(full.skipped).toEqual([]);
  expect(full.evidence!.exhibits["EX-4100#1"]).toMatchObject({ holder: "examiner" });
  expect(full.evidence!.exhibits["EX-4100#1"]!.transfers[0]).toMatchObject({ complete: true, from: "custodian", to: "examiner" });
});

test("a transfer entry is skipped when its chain skips a holder, it is by one signer twice, it disagrees with the first, or it is the ninth", () => {
  const reg = { type: "exhibit.registered", payload: registered(1) };
  const giver = (nth: number, from: string, to: string, over = {}) => ({ type: "exhibit.transferred", payload: transfer(nth, from, to, from, over), actor: human("analyst") });
  const take = (nth: number, from: string, to: string, who = "colleague") => ({ type: "exhibit.transferred", payload: transfer(nth, from, to, to), actor: human(who) });
  expect(state([reg, giver(1, "examiner", "second-examiner")]).skipped, "the chain starts at the custodian").toHaveLength(1);
  expect(state([reg, giver(1, "custodian", "examiner"), take(1, "custodian", "examiner"), giver(2, "custodian", "second-examiner")]).skipped, "the second from skips the holder").toHaveLength(1);
  expect(state([reg, giver(1, "custodian", "examiner"), take(1, "custodian", "examiner", "analyst")]).skipped, "one signer both sides").toHaveLength(1);
  expect(state([reg, giver(1, "custodian", "examiner"), { type: "exhibit.transferred", payload: transfer(1, "custodian", "second-examiner", "second-examiner"), actor: human("colleague") }]).skipped, "another receiver").toHaveLength(1);
  expect(state([reg, giver(1, "custodian", "examiner"), { type: "exhibit.transferred", payload: transfer(1, "custodian", "examiner", "examiner", { terms: "other terms" }), actor: human("colleague") }]).skipped, "other terms").toHaveLength(1);
  expect(state([giver(1, "custodian", "examiner")]).skipped, "an exhibit never registered").toHaveLength(1);
  expect(state([reg, take(1, "custodian", "examiner")]).evidence!.exhibits["EX-4100#1"]!.transfers, "a receiver before a giver is the same transfer").toHaveLength(1);
  expect(state([reg, giver(2, "custodian", "examiner")]).skipped, "n skips ahead").toHaveLength(1);
  // eight transfers are held (the holder alternates between two seats); a ninth is refused by the payload's own cap
  const seats = ["custodian", "examiner"];
  const chain = Array.from({ length: 8 }, (_, i) => [giver(i + 1, seats[i % 2]!, seats[(i + 1) % 2]!), take(i + 1, seats[i % 2]!, seats[(i + 1) % 2]!)]).flat();
  const eight = state([reg, ...chain]);
  expect(eight.skipped).toEqual([]);
  expect(eight.evidence!.exhibits["EX-4100#1"]!.transfers).toHaveLength(8);
  expect(state([reg, ...chain, giver(9, "custodian", "examiner")]).skipped).toHaveLength(1);
});
