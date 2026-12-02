// Slice 25, task 5 (C8a): the reason of an action request, proven by assertion. A reason is a text of 1 to 200 characters, trimmed (no padding of any kind, ASCII or unicode), with no control character, and it is
// a string: anything else is refused with a sentence naming the reason, and nothing is written. The cap is tested at 200 and 201; the same shape is checked by the entry's own payload check (what the fold and verify read).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { ACTION_LIMITS, actionPayloadProblem, isReason } from "../../src/core/actions";
import { requestHashOf } from "../../src/core/actions-hash";
import { requestAction } from "../../src/pipeline/actions";
import { actionCase, HOST } from "../helpers/action-case";
import { scratchDir } from "../helpers/scratch";

let tmp: string;
beforeAll(() => { tmp = scratchDir("actions-reason-"); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });
const analyst = { kind: "human", id: "analyst" } as const;
const BAD: [string, unknown][] = [
  ["empty", ""], ["a space", " "], ["leading space", " x"], ["trailing space", "x "], ["leading tab", "\tx"], ["no-break space padding", " x"], ["em space padding", "x "],
  ["ideographic space padding", "　x"], ["line separator padding", "x "], ["an inner newline", "line\nbreak"], ["an inner tab", "a\tb"], ["a NUL", "a\u0000b"], ["a delete", "a\u007fb"],
  ["201 characters", "x".repeat(ACTION_LIMITS.reason_chars + 1)], ["a number", 7], ["null", null], ["a list", ["x"]], ["an object", { a: 1 }], ["undefined", undefined], ["a boolean", true],
];

test("the limit is 200 characters, and the request path refuses every bad reason with a sentence naming the reason and writes nothing", () => {
  expect(ACTION_LIMITS.reason_chars).toBe(200);
  const c = actionCase(tmp, "reason-request");
  const before = c.session.entries().length;
  for (const [name, reason] of BAD) {
    let said = "";
    try { requestAction(c.session, c.host, c.deps, { actor: analyst, kind: "isolate_host", target: HOST, reason } as never); } catch (e) { said = (e as Error).message; }
    expect(said, name).toContain("reason");
    expect(c.session.entries().length, `${name} wrote something`).toBe(before);
  }
  c.done();
});

test("the boundary: 1 and 200 characters are taken (the 200th is any character), 201 is not; a request that is taken records the reason as given", () => {
  const c = actionCase(tmp, "reason-bounds");
  expect(requestAction(c.session, c.host, c.deps, { actor: analyst, kind: "isolate_host", target: HOST, reason: "x" }).id).toBe("A-0001");
  expect(requestAction(c.session, c.host, c.deps, { actor: analyst, kind: "isolate_host", target: HOST, reason: `${"y".repeat(199)}z` }).id).toBe("A-0002");
  expect(c.session.state.actions!.requests["A-0002"]!.reason).toHaveLength(200);
  expect(() => requestAction(c.session, c.host, c.deps, { actor: analyst, kind: "isolate_host", target: HOST, reason: "y".repeat(201) })).toThrow(/reason/);
  c.done();
});

test("the entry's own check (what the fold and verify read) holds the same line, so a forger who writes the entry directly is refused too", () => {
  const body = (reason: unknown) => ({ id: "A-0001", kind: "isolate_host", target: HOST, reason, request_hash: requestHashOf({ id: "A-0001", kind: "isolate_host", target: HOST, reason: String(reason) }) });
  expect(actionPayloadProblem("action.requested", body("contain the relay"))).toBeNull();
  for (const [name, reason] of BAD) {
    expect(isReason(reason), name).toBe(false);
    expect(actionPayloadProblem("action.requested", body(reason)), name).toContain("reason");
  }
});
