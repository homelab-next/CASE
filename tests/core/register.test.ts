// Slice 21, Task 1: the register's pure core (R2 to R5): its limits, the loop clause, the body built from a signed decision, the payload guards of the four
// register entries and the fold with its computed status. Synthetic values only (control ids and *.example hosts).
import { expect, test } from "bun:test";
import {
  activeEntries, applyRegister, bodyOf, foldRegister, initialRegister, isBody, isEntered, isOpened, isRegisterBound, isRegisterSettled, isRequested, isSubject, keyOf, REGISTER_LIMITS,
  REGISTER_TABLE, REGISTERS, registerDeclProblem, registersProblem, snapshotOf, statusOf, versionOf,
} from "../../src/core/register";
import type { Entry } from "../../src/core/types";

const AT = "2026-12-07T09:00:00.000Z";
const day = (n: number): string => new Date(Date.parse(AT) + n * 86_400_000).toISOString();
const SUBJECT = { control: "c-patched", entities: ["host-b.example", "host-a.example"] };
const OPTIONS = [
  { id: "accept", expiry: "required" }, { id: "revoke", expiry: "none" }, { id: "deny", expiry: "none" },
];
const DECL = { id: "waive", register: "exceptions", op: "grant", on_option: "accept", subject: "inputs" };
const ENGINE = { kind: "system", id: "engine" };
const PERSON = { kind: "human", id: "analyst" };
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

const BODY = (over: Record<string, unknown> = {}) => ({ subject: SUBJECT, owner: ["authorizing-official"], reason: "the vendor patch lands in January", expiry: day(30), conditions: ["monitor weekly"], at: AT, ...over });
const KEY = keyOf(SUBJECT);
const REQUESTED = (over: Record<string, unknown> = {}) => ({ id: "run-1/waive/0", decl: "waive", register: "exceptions", op: "grant", option: "accept", key: KEY, body: BODY(), ...over });
const ENTERED = (n: number, over: Record<string, unknown> = {}) => ({
  id: `exceptions/${KEY}/${n}`, register: "exceptions", key: KEY, n, op: n === 1 ? "grant" : "renew", supersedes: n === 1 ? null : n - 1, body: BODY(),
  source: { case: "CASE-1", seq: 10 + n, hash: "a".repeat(63) + String(n), request: "run-1/waive/0" }, ...over,
});
let seq = 0;
const E = (type: string, payload: unknown, actor: unknown = ENGINE): Entry =>
  ({ seq: ++seq, ts: AT, case: "registers", actor, type, payload, cause: null, run: null, stage: null, job: null, prev_hash: "", hash: "" }) as unknown as Entry;
const store = (synthetic = false) => { seq = 0; return [E("register.opened", { synthetic })]; };
const fold = (...es: Entry[]) => foldRegister([...store(), ...es]);

test("the registers, their ops and the limits of R4 and R5", () => {
  expect([...REGISTERS]).toEqual(["exceptions", "poam"]);
  expect(REGISTER_TABLE.exceptions.ops).toEqual(["grant", "renew", "revoke"]);
  expect(REGISTER_TABLE.poam.ops).toEqual(["open", "close", "reject"]);
  expect(REGISTER_LIMITS).toMatchObject({
    entities: 16, entity_chars: 200, conditions: 8, condition_chars: 500, reason_chars: 2000, body_bytes: 4096, versions_per_key: 32, entries_per_register: 2000,
    snapshot_entries: 200, snapshot_bytes: 262144, decls: 4,
  });
  expect(REGISTER_TABLE.exceptions.max_days).toBe(366);
  expect(REGISTER_TABLE.poam.max_days).toBe(730);
});

test("a loop's registers clause: the option exists at the decision gate and its expiry rule fits the op", () => {
  expect(registerDeclProblem(DECL, OPTIONS)).toBeNull();
  expect(registerDeclProblem({ ...DECL, id: "r", op: "revoke", on_option: "revoke" }, OPTIONS)).toBeNull();
  expect(registerDeclProblem({ ...DECL, register: "poam", op: "open" }, OPTIONS)).toBeNull();
  const bad: [Record<string, unknown>, RegExp][] = [
    [{ ...DECL, register: "systems" }, /register is one of exceptions, poam/],
    [{ ...DECL, op: "close" }, /exceptions takes the ops grant, renew, revoke/],
    [{ ...DECL, on_option: "nope" }, /not an option of the decision gate/],
    [{ ...DECL, on_option: "deny" }, /grant needs an option whose expiry is required/],
    [{ ...DECL, op: "revoke", on_option: "accept" }, /revoke needs an option with no expiry/],
    [{ ...DECL, id: "Bad Id" }, /id matches/],
    [{ ...DECL, subject: "model" }, /subject is inputs/],
    [{ ...DECL, extra: 1 }, /unknown key "extra"/],
  ];
  for (const [d, why] of bad) expect(registerDeclProblem(d, OPTIONS) ?? "no problem").toMatch(why);
  expect(registerDeclProblem(DECL, null) ?? "no problem").toMatch(/decision gate/);
  expect(registerDeclProblem("x", OPTIONS) ?? "no problem").toMatch(/mapping/);
});

test("at most 4 clauses, each id once", () => {
  const four = ["a", "b", "c", "d"].map((id) => ({ ...DECL, id }));
  expect(registersProblem(four, OPTIONS)).toBeNull();
  expect(registersProblem([...four, { ...DECL, id: "e" }], OPTIONS) ?? "no problem").toMatch(/at most 4/);
  expect(registersProblem([DECL, DECL], OPTIONS) ?? "no problem").toMatch(/declared twice/);
  expect(registersProblem("x", OPTIONS) ?? "no problem").toMatch(/list/);
});

test("a subject is a control and 1 to 16 distinct entities of at most 200 characters; its key is the same for any order", () => {
  expect(isSubject(SUBJECT)).toBe(true);
  expect(isSubject({ control: "c-a", entities: Array.from({ length: 16 }, (_, i) => `h${i}.example`) })).toBe(true);
  expect(isSubject({ control: "c-a", entities: Array.from({ length: 17 }, (_, i) => `h${i}.example`) })).toBe(false);
  expect(isSubject({ control: "c-a", entities: ["x".repeat(200)] })).toBe(true);
  expect(isSubject({ control: "c-a", entities: ["x".repeat(201)] })).toBe(false);
  for (const s of [{ control: "c-a", entities: [] }, { control: "c-a", entities: ["a", "a"] }, { control: "c-a", entities: [""] }, { control: "C A", entities: ["a"] }, { control: "c-a", entities: [1] }, { control: "c-a", entities: ["a"], extra: 1 }, null, "x"]) {
    expect(isSubject(s)).toBe(false);
  }
  expect(keyOf(SUBJECT)).toBe(keyOf({ control: "c-patched", entities: ["host-a.example", "host-b.example"] }));
  expect(keyOf(SUBJECT)).toMatch(/^c-patched\.[0-9a-f]{12}$/);
  expect(keyOf(SUBJECT)).not.toBe(keyOf({ control: "c-patched", entities: ["host-a.example"] }));
});

test("bodyOf builds the body from the signed decision, and refuses what the decision cannot give", () => {
  const input = { decision: { option: "accept", conditions: ["monitor weekly"], expiry: day(30) }, notes: ["the vendor patch lands in January"], decl: { register: "exceptions", op: "grant" }, subject: SUBJECT, owner: ["authorizing-official"], at: AT };
  expect(bodyOf(input as never)).toEqual(BODY({ subject: { control: "c-patched", entities: ["host-a.example", "host-b.example"] } }));
  const problem = (over: Record<string, unknown>): string => { const r = bodyOf({ ...input, ...over } as never) as { problem?: string }; return r.problem ?? "no problem"; };
  expect(problem({ notes: [] })).toMatch(/needs the signers' note/);
  expect(problem({ notes: ["  ", ""] })).toMatch(/needs the signers' note/);
  expect(problem({ notes: ["x".repeat(2000)] })).toBe("no problem");
  expect(problem({ notes: ["x".repeat(2001)] })).toMatch(/at most 2000/);
  expect(problem({ decision: { ...input.decision, expiry: null } })).toMatch(/needs an expiry/);
  expect(problem({ decision: { ...input.decision, expiry: day(366) } })).toBe("no problem");
  expect(problem({ decision: { ...input.decision, expiry: day(367) } })).toMatch(/1 to 366 days/);
  expect(problem({ decision: { ...input.decision, expiry: day(400) } })).toMatch(/1 to 366 days/);
  expect(problem({ decision: { ...input.decision, expiry: AT } })).toMatch(/1 to 366 days/);
  expect(problem({ decision: { ...input.decision, expiry: day(1) } })).toBe("no problem");
  expect(problem({ decl: { register: "poam", op: "open" }, decision: { ...input.decision, expiry: day(730) } })).toBe("no problem");
  expect(problem({ decl: { register: "poam", op: "open" }, decision: { ...input.decision, expiry: day(731) } })).toMatch(/1 to 730 days/);
  expect(problem({ decl: { register: "exceptions", op: "revoke" } })).toMatch(/takes no expiry/);
  expect(problem({ decision: { ...input.decision, conditions: Array.from({ length: 9 }, () => "c") } })).toMatch(/at most 8 conditions/);
  expect(problem({ decision: { ...input.decision, conditions: Array.from({ length: 8 }, () => "c") } })).toBe("no problem");
  expect(problem({ decision: { ...input.decision, conditions: ["x".repeat(501)] } })).toMatch(/500 characters/);
  expect(problem({ subject: null })).toMatch(/subject/);
  expect(problem({ owner: [] })).toMatch(/owner/);
  // 16 entities of 200 characters and 8 conditions of 500 characters are over the 4 KiB of a body
  const big = { control: "c-a", entities: Array.from({ length: 16 }, (_, i) => String(i).padStart(2, "0") + "x".repeat(198)) };
  expect(problem({ subject: big, decision: { ...input.decision, conditions: Array.from({ length: 8 }, () => "c".repeat(500)) } })).toMatch(/at most 4096 bytes/);
});

test("isBody: every field, type and bound", () => {
  expect(isBody(BODY())).toBe(true);
  expect(isBody(BODY({ expiry: null }))).toBe(true);
  const bad: Record<string, unknown>[] = [
    BODY({ subject: { control: "c", entities: [] } }), BODY({ owner: "x" }), BODY({ owner: [1] }), BODY({ owner: [] }), BODY({ reason: "" }), BODY({ reason: "x".repeat(2001) }), BODY({ reason: 4 }),
    BODY({ expiry: "tomorrow" }), BODY({ expiry: 5 }), BODY({ conditions: "x" }), BODY({ conditions: Array.from({ length: 9 }, () => "c") }), BODY({ conditions: [""] }), BODY({ conditions: ["x".repeat(501)] }),
    BODY({ at: "yesterday" }), BODY({ extra: 1 }), { ...BODY(), at: undefined },
  ];
  for (const b of bad) expect(isBody(b)).toBe(false);
  expect(isBody(null)).toBe(false);
});

const shapeCases = (good: () => Record<string, unknown>, guard: (x: unknown) => boolean, mutate: Record<string, unknown[]>, required: string[]): void => {
  expect(guard(good())).toBe(true);
  expect(guard({ ...good(), extra: 1 })).toBe(false);
  for (const k of required) { const x = good(); delete x[k]; expect(guard(x)).toBe(false); }
  for (const [k, vs] of Object.entries(mutate)) for (const v of vs) expect(guard({ ...good(), [k]: v })).toBe(false);
  expect(guard(null)).toBe(false);
  expect(guard([])).toBe(false);
};

test("register.requested: exactly the documented shape", () => {
  shapeCases(() => REQUESTED(), isRequested, {
    id: [4, "", "no-slash", "run-1/Bad/0", "run-1/waive/x"], decl: ["", 3, "Bad Id"], register: ["systems", 3], op: ["close", "x", 3], option: ["", 3],
    key: ["", "c-patched.zz", 3], body: [null, {}, BODY({ reason: "" })], simulated: [false, 1, "true"],
  }, ["id", "decl", "register", "op", "option", "key", "body"]);
  expect(isRequested(REQUESTED({ simulated: true }))).toBe(true);
  expect(isRequested(REQUESTED({ op: "revoke" }))).toBe(true);
  expect(isRequested(REQUESTED({ register: "poam", op: "open", key: KEY, body: BODY() }))).toBe(true);
  expect(isRequested(REQUESTED({ register: "poam", op: "grant" }))).toBe(false);
});

test("register.entered: exactly the documented shape", () => {
  shapeCases(() => ENTERED(1), isEntered, {
    id: [4, "", "exceptions/x/1"], register: ["systems", 3], key: ["", 3], n: [0, -1, 1.5, "1"], op: ["close", 3], supersedes: [0, 2, "x", undefined],
    body: [null, BODY({ owner: [] })], source: [null, {}, { case: "", seq: 1, hash: "a", request: "r" }, { case: "CASE-1", seq: -1, hash: "a", request: "r" }, { case: "CASE-1", seq: 1, hash: "a", request: "r", extra: 1 }], simulated: [false, 1],
  }, ["id", "register", "key", "n", "op", "supersedes", "body", "source"]);
  expect(isEntered(ENTERED(2))).toBe(true);
  expect(isEntered({ ...ENTERED(1), supersedes: 1 })).toBe(false);
  expect(isEntered({ ...ENTERED(2), supersedes: null })).toBe(false);
  expect(isEntered({ ...ENTERED(1), simulated: true })).toBe(true);
});

test("register.settled and register.opened: exactly the documented shapes", () => {
  shapeCases(() => ({ id: "run-1/waive/0", entry: `exceptions/${KEY}/1`, head: { seq: 3, hash: "b".repeat(64) } }), isRegisterSettled, {
    id: ["", 3], entry: ["", "exceptions/x/9", 3], head: [null, { seq: -1, hash: "b" }, { seq: 1, hash: 4 }, { seq: 1, hash: "b", extra: 1 }],
  }, ["id", "entry", "head"]);
  shapeCases(() => ({ synthetic: false }), isOpened, { synthetic: ["x", 1, null] }, ["synthetic"]);
  expect(isOpened({ synthetic: true })).toBe(true);
});

test("the fold: opened first, then versions; status is computed at an instant and never written", () => {
  const s = fold(E("register.entered", ENTERED(1)), E("register.entered", ENTERED(2, { body: BODY({ expiry: day(60), at: day(31) }) })));
  expect(s.skipped).toEqual([]);
  expect(s.synthetic).toBe(false);
  expect(s.entries.map((e) => e.id)).toEqual([`exceptions/${KEY}/1`, `exceptions/${KEY}/2`]);
  const [one, two] = s.entries;
  expect(statusOf(s, one!, AT)).toBe("active");
  expect(statusOf(s, one!, day(31))).toBe("expired");
  expect(statusOf(s, two!, day(31))).toBe("active");
  expect(statusOf(s, two!, day(59))).toBe("active");
  expect(statusOf(s, two!, day(60))).toBe("expired");
  expect(statusOf(s, two!, day(61))).toBe("expired");
  expect(activeEntries(s, day(40)).map((e) => e.n)).toEqual([2]);
  expect(activeEntries(s, day(61))).toEqual([]);
  expect(JSON.stringify(s)).not.toContain('"status"');
});

test("the fold: revoked and closed; a reject keeps the item as it was", () => {
  const rev = fold(E("register.entered", ENTERED(1)), E("register.entered", ENTERED(2, { op: "revoke", body: BODY({ expiry: null, at: day(2) }) })));
  expect(rev.skipped).toEqual([]);
  expect(statusOf(rev, rev.entries[1]!, day(3))).toBe("revoked");
  expect(activeEntries(rev, day(3))).toEqual([]);
  const P = (n: number, op: string, expiry: string | null, at: string) => ({
    id: `poam/${KEY}/${n}`, register: "poam", key: KEY, n, op, supersedes: n === 1 ? null : n - 1, body: BODY({ expiry, at }), source: { case: "CASE-2", seq: 20 + n, hash: "c".repeat(63) + String(n), request: "run-2/open/0" },
  });
  const poam = fold(E("register.entered", P(1, "open", day(30), AT)), E("register.entered", P(2, "reject", null, day(5))));
  expect(poam.skipped).toEqual([]);
  expect(statusOf(poam, poam.entries[1]!, day(6))).toBe("active");
  // C6: a POA&M item past its due instant is overdue, an open obligation that stays in the active snapshot; only an exception expires
  expect(statusOf(poam, poam.entries[1]!, day(31))).toBe("overdue");
  expect(activeEntries(poam, day(31)).map((e) => e.id)).toEqual([`poam/${KEY}/2`]);
  expect(activeEntries(poam, day(31), ["exceptions"])).toEqual([]);
  expect(snapshotOf(poam, day(31)).entries.map((e) => [e.id, e.op])).toEqual([[`poam/${KEY}/2`, "reject"]]);
  expect(snapshotOf(poam, day(400)).entries).toHaveLength(1);
  const justOpen = fold(E("register.entered", P(1, "open", day(30), AT)));
  expect(statusOf(justOpen, justOpen.entries[0]!, day(29))).toBe("active");
  expect(statusOf(justOpen, justOpen.entries[0]!, day(30))).toBe("overdue");
  const closed = fold(E("register.entered", P(1, "open", day(30), AT)), E("register.entered", P(2, "close", null, day(5))));
  expect(statusOf(closed, closed.entries[1]!, day(6))).toBe("closed");
  expect(activeEntries(closed, day(6))).toEqual([]);
});

const skips = (...es: Entry[]): string[] => fold(...es).skipped.map((k) => k.reason);

test("the fold skips, with a reason, what the gate and the store's own rules do not allow", () => {
  expect(skips(E("register.entered", ENTERED(2)))).toEqual(["a version follows the one before it, counted from 1 with no gap"]);
  expect(skips(E("register.entered", ENTERED(1)), E("register.entered", ENTERED(1, { source: { case: "CASE-9", seq: 3, hash: "d".repeat(64), request: "r/x/0" } })))).toEqual(["a version follows the one before it, counted from 1 with no gap"]);
  // a second grant of an active key is a renew
  expect(skips(E("register.entered", ENTERED(1)), E("register.entered", ENTERED(2, { op: "grant" })))).toEqual(["exceptions/" + KEY + " is active: renew it, do not grant it again"]);
  expect(skips(E("register.entered", ENTERED(1, { op: "renew" })))).toEqual(["renew needs an earlier grant of this key"]);
  expect(skips(E("register.entered", ENTERED(1, { op: "revoke", body: BODY({ expiry: null }) })))).toEqual(["revoke needs an active grant of this key"]);
  expect(skips(E("register.entered", ENTERED(1, { body: BODY({ expiry: null }) })))).toEqual(["grant needs an expiry"]);
  expect(skips(E("register.entered", ENTERED(1, { body: BODY({ expiry: day(400) }) })))).toEqual(["the expiry is from 1 to 366 days after the decision"]);
  expect(skips(E("register.entered", ENTERED(1, { body: BODY({ expiry: AT }) })))).toEqual(["the expiry is from 1 to 366 days after the decision"]);
  expect(skips(E("register.entered", ENTERED(1, { id: "exceptions/other.0123456789ab/1" })))).toEqual(["malformed register.entered"]);
  expect(skips(E("register.entered", ENTERED(1, { key: "c-other.0123456789ab", id: "exceptions/c-other.0123456789ab/1" })))).toEqual(["the key is not the key of the subject"]);
  expect(skips(E("register.entered", ENTERED(1, { simulated: true })))).toEqual(["a simulated entry is in a store stamped synthetic only"]);
  expect(skips(E("register.entered", ENTERED(1), PERSON))).toEqual(["a register entry is written by the workbench"]);
  expect(skips(E("register.entered", { nope: 1 }))).toEqual(["malformed register.entered"]);
  // poam transitions
  const P = (n: number, op: string) => ({ id: `poam/${KEY}/${n}`, register: "poam", key: KEY, n, op, supersedes: n === 1 ? null : n - 1, body: BODY({ expiry: op === "open" ? day(30) : null }), source: { case: "CASE-2", seq: 20 + n, hash: "c".repeat(63) + String(n), request: "r/o/0" } });
  expect(skips(E("register.entered", P(1, "close")))).toEqual(["close needs an open item of this key"]);
  expect(skips(E("register.entered", P(1, "open")), E("register.entered", P(2, "open")))).toEqual(["poam/" + KEY + " is open: close it or reject the claim before opening it again"]);
  // the same key in the other register
  expect(skips(E("register.entered", ENTERED(1)), E("register.entered", P(1, "open")))).toEqual(["the key " + KEY + " is already used in exceptions"]);
});

test("a simulated entry is entered in a store stamped synthetic, and the stamp is the first entry, once", () => {
  seq = 0;
  const s = foldRegister([E("register.opened", { synthetic: true }), E("register.entered", ENTERED(1, { simulated: true }))]);
  expect(s.skipped).toEqual([]);
  expect(s.synthetic).toBe(true);
  expect(s.entries[0]!.simulated).toBe(true);
  seq = 0;
  const two = foldRegister([E("register.opened", { synthetic: false }), E("register.opened", { synthetic: true })]);
  expect(two.skipped.map((k) => k.reason)).toEqual(["the store is opened once, by its first entry"]);
  expect(two.synthetic).toBe(false);
  seq = 0;
  expect(foldRegister([E("register.entered", ENTERED(1))]).skipped.map((k) => k.reason)).toEqual(["a store's first entry is register.opened"]);
  seq = 0;
  expect(foldRegister([E("register.opened", { synthetic: false }, PERSON)]).skipped.map((k) => k.reason)).toEqual(["a register entry is written by the workbench"]);
});

test("the fold enforces the same source once, 32 versions of a key and 2000 entries of a register, each at the cap and one over", () => {
  // 32 versions of a key: grant, then renews
  const versions = (count: number): Entry[] => Array.from({ length: count }, (_, i) => E("register.entered", ENTERED(i + 1, { body: BODY({ expiry: day(30 + i), at: day(i) }), source: { case: "CASE-1", seq: 100 + i, hash: String(i).padStart(64, "0"), request: "r/w/0" } })));
  const at32 = fold(...versions(32));
  expect(at32.skipped).toEqual([]);
  expect(at32.entries).toHaveLength(32);
  const at33 = fold(...versions(33));
  expect(at33.skipped.map((k) => k.reason)).toEqual(["a key has at most 32 versions"]);
  expect(at33.entries).toHaveLength(32);
  // 2000 entries of a register: distinct keys
  const keyed = (count: number): Entry[] => Array.from({ length: count }, (_, i) => {
    const subject = { control: "c-patched", entities: [`h${i}.example`] };
    const key = keyOf(subject);
    return E("register.entered", { ...ENTERED(1), id: `exceptions/${key}/1`, key, body: BODY({ subject }), source: { case: "CASE-1", seq: 1000 + i, hash: String(i).padStart(64, "1"), request: "r/w/0" } });
  });
  const at2000 = fold(...keyed(2000));
  expect(at2000.skipped).toEqual([]);
  expect(at2000.entries).toHaveLength(2000);
  const over = fold(...keyed(2001));
  expect(over.skipped.map((k) => k.reason)).toEqual(["a register holds at most 2000 entries"]);
  expect(over.entries).toHaveLength(2000);
});

test("a snapshot holds the active entries by id, and its version is the hash of exactly them", () => {
  const s = fold(E("register.entered", ENTERED(1)));
  const a = snapshotOf(s, day(1));
  expect(a).toMatchObject({ format: 1, entries: [{ id: `exceptions/${KEY}/1`, register: "exceptions", key: KEY, n: 1, op: "grant" }] });
  expect(versionOf(a)).toMatch(/^[0-9a-f]{64}$/);
  expect(versionOf(snapshotOf(s, day(2)))).toBe(versionOf(a));
  expect(versionOf(snapshotOf(s, day(31)))).not.toBe(versionOf(a));
  expect(snapshotOf(s, day(31)).entries).toEqual([]);
  expect(snapshotOf(s, day(1), ["poam"]).entries).toEqual([]);
  expect({ ...applyRegister(initialRegister(), E("lesson.proposed", {})), seq: 0 }).toEqual(initialRegister());
});

test("register.bound: exactly the documented shape, entries capped at 200", () => {
  const BOUND = () => ({ version: "a".repeat(64), head: { seq: 3, hash: "b".repeat(64) }, blob: { blob: "a".repeat(64), bytes: 120 }, at: AT, entries: [`exceptions/${KEY}/1`] });
  shapeCases(BOUND, isRegisterBound, {
    version: ["a".repeat(63), 4, ""], head: [null, { seq: -1, hash: "b".repeat(64) }, { seq: 1, hash: "b" }, { seq: 1, hash: "b".repeat(64), extra: 1 }], blob: [null, { blob: 4, bytes: 1 }, "x"],
    at: ["yesterday", 5], entries: ["x", [4], ["exceptions/x/1"], Array.from({ length: 201 }, (_, i) => `exceptions/${KEY.replace(/\d$/, String(i % 10))}/${i + 1}`)],
  }, ["version", "head", "blob", "at", "entries"]);
  expect(isRegisterBound({ ...BOUND(), entries: [] })).toBe(true);
  expect(isRegisterBound({ ...BOUND(), entries: Array.from({ length: 200 }, (_, i) => `exceptions/${KEY}/${i + 1}`) })).toBe(true);
});
