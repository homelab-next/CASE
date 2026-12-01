// Slice 21, Task 3 step 4: the closure writes of a POA&M item (`close` and `reject`) are clauses over a closure case's claims, never over `inputs`: the clause
// shape, the basis (`measured` or `attested`) and the cites a close or a reject carries in its body. Synthetic values only.
import { expect, test } from "bun:test";
import { bodyOf, isBody, isEntered, isRequested, keyOf, registerDeclProblem, registersProblem, REGISTER_LIMITS } from "../../src/core/register";

const AT = "2026-12-07T09:00:00.000Z";
const SUBJECT = { control: "c-critical", entities: ["host-a.example"] };
const KEY = keyOf(SUBJECT);
const OPTIONS = [
  { id: "accept-verification", expiry: "none", conditions: "none" }, { id: "defer", expiry: "none", conditions: "none" }, { id: "close-by-attestation", expiry: "none", conditions: "required" },
];
const CLOSE = { id: "close-it", register: "poam", op: "close", on_option: "accept-verification", subject: "claims", basis: "measured" };
const REJECT = { id: "reject-it", register: "poam", op: "reject", on_option: "accept-verification", subject: "claims", basis: "measured" };
const ATTEST = { id: "attest-it", register: "poam", op: "close", on_option: "close-by-attestation", subject: "claims", basis: "attested" };
const BODY = (over: Record<string, unknown> = {}) => ({ subject: SUBJECT, owner: ["authorizing-official"], reason: "the scan no longer shows it", expiry: null, conditions: [], at: AT, ...over });

test("the closure clauses: close and reject on a claim, with the basis; close by attestation needs an option that requires conditions", () => {
  for (const d of [CLOSE, REJECT, ATTEST]) expect(registerDeclProblem(d, OPTIONS)).toBeNull();
  expect(registersProblem([CLOSE, REJECT, ATTEST], OPTIONS)).toBeNull();
  const bad: [Record<string, unknown>, RegExp][] = [
    [{ ...CLOSE, subject: "inputs" }, /close and reject are written on a closure's claims/],
    [{ ...REJECT, subject: "inputs", basis: undefined }, /close and reject are written on a closure's claims/],
    [{ ...CLOSE, register: "exceptions", op: "revoke" }, /claims are on the poam register/],
    [{ ...CLOSE, op: "open" }, /claims take close or reject/],
    [{ ...CLOSE, basis: undefined }, /basis is measured or attested/],
    [{ ...CLOSE, basis: "model" }, /basis is measured or attested/],
    [{ ...REJECT, basis: "attested" }, /a reject is measured/],
    [{ ...ATTEST, on_option: "accept-verification" }, /attested close needs an option that requires conditions/],
    [{ ...CLOSE, on_option: "close-by-attestation" }, /measured close needs an option with no conditions/],
    [{ ...CLOSE, extra: 1 }, /unknown key "extra"/],
    [{ ...CLOSE, subject: "model" }, /subject is inputs or claims/],
  ];
  for (const [d, why] of bad) expect(registerDeclProblem(d, OPTIONS) ?? "no problem").toMatch(why);
  // a basis on an inputs clause is not a thing
  expect(registerDeclProblem({ id: "w", register: "poam", op: "open", on_option: "accept-verification", subject: "inputs", basis: "measured" }, [{ id: "accept-verification", expiry: "required", conditions: "none" }])).toMatch(/basis is for a claims clause/);
});

test("a body carries a basis and cites only as documented: basis measured or attested, at most 16 cites of at most 200 characters", () => {
  expect(isBody(BODY({ basis: "measured", cites: ["c1"] }))).toBe(true);
  expect(isBody(BODY({ basis: "attested" }))).toBe(true);
  expect(isBody(BODY())).toBe(true);
  const bad = [BODY({ basis: "model" }), BODY({ basis: 3 }), BODY({ cites: "c1" }), BODY({ cites: [""] }), BODY({ cites: [3] }), BODY({ cites: ["x".repeat(201)] }), BODY({ cites: Array.from({ length: 17 }, (_, i) => `c${i}`) }), BODY({ cites: ["c1", "c1"] }), BODY({ extra: 1 })];
  for (const b of bad) expect(isBody(b)).toBe(false);
  expect(isBody(BODY({ cites: Array.from({ length: 16 }, (_, i) => `c${i}`) }))).toBe(true);
  expect(isBody(BODY({ cites: ["x".repeat(200)] }))).toBe(true);
});

test("a request or an entry carries a basis only on a close or reject of the poam register, and cites only on a reject", () => {
  const req = (op: string, body: Record<string, unknown>, register = "poam") => ({ id: "run-1/close-it/0", decl: "close-it", register, op, option: "accept-verification", key: KEY, body });
  expect(isRequested(req("close", BODY({ basis: "measured" })))).toBe(true);
  expect(isRequested(req("reject", BODY({ basis: "measured", cites: ["c1"] })))).toBe(true);
  expect(isRequested(req("close", BODY({ basis: "attested", conditions: [`close:${KEY}`] })))).toBe(true);
  expect(isRequested(req("open", BODY({ basis: "measured" })))).toBe(false);
  expect(isRequested(req("close", BODY({ basis: "measured", cites: ["c1"] })))).toBe(false);
  expect(isRequested(req("reject", BODY({ basis: "attested" })))).toBe(false);
  const entered = (op: string, body: Record<string, unknown>) => ({ id: `poam/${KEY}/2`, register: "poam", key: KEY, n: 2, op, supersedes: 1, body, source: { case: "CASE-1", seq: 4, hash: "a".repeat(64), request: "run-1/close-it/0" } });
  expect(isEntered(entered("close", BODY({ basis: "measured" })))).toBe(true);
  expect(isEntered(entered("open", BODY({ basis: "measured" })))).toBe(false);
  expect(isEntered(entered("reject", BODY({ basis: "attested" })))).toBe(false);
});

test("bodyOf for a closure: the basis and cites are put in, the expiry is none, and the reason is still the signers' note", () => {
  const input = { decision: { option: "accept-verification", conditions: [] as string[], expiry: null }, notes: ["checked the scan"], decl: { register: "poam" as const, op: "close" as const }, subject: SUBJECT, owner: ["authorizing-official"], at: AT };
  expect(bodyOf({ ...input, basis: "measured" })).toMatchObject({ basis: "measured", reason: "checked the scan", expiry: null });
  expect(bodyOf({ ...input, decl: { register: "poam", op: "reject" }, basis: "measured", cites: ["c2", "c1"] })).toMatchObject({ basis: "measured", cites: ["c1", "c2"] });
  expect("basis" in (bodyOf(input) as object)).toBe(false);
  expect(bodyOf({ ...input, notes: [""], basis: "attested" })).toMatchObject({ problem: expect.stringMatching(/note/) });
  expect(bodyOf({ ...input, decl: { register: "poam", op: "reject" }, basis: "measured", cites: Array.from({ length: 17 }, (_, i) => `c${i}`) })).toMatchObject({ problem: expect.stringMatching(/16 cites/) });
  expect(REGISTER_LIMITS).toMatchObject({ cites: 16, cite_chars: 200 });
});
