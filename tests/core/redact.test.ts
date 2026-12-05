import { expect, test } from "bun:test";
import { holdsSecret, REDACTED, redactSecrets } from "../../src/core/redact";

test("two secrets that share characters leave no character of either behind", () => {
  expect(redactSecrets("x qrstuvwx5678yzabcdef y", ["qrstuvwx5678", "5678yzabcdef"])).toBe(`x ${REDACTED} y`);
  // a value that overlaps itself
  expect(redactSecrets("abababababab", ["abababab"])).toBe(REDACTED);
  // two that only touch are two
  expect(redactSecrets("qrstuvwx5678yzabcdef", ["qrstuvwx", "5678yzab"])).toBe(`${REDACTED}${REDACTED}cdef`);
});

test("a value is found as written and as escaped inside a quoted string", () => {
  const s = 'qu"ot\\back-7742';
  expect(redactSecrets(`a ${s} b ${JSON.stringify(s)}`, [s])).toBe(`a ${REDACTED} b "${REDACTED}"`);
  expect(holdsSecret([JSON.stringify({ title: s })], [s])).toBe(true);
});
