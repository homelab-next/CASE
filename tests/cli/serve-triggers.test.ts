// Slice 20: `serve --triggers-every <seconds>` is optional, off by default, and wants a whole number of seconds from 1 to 86400. No timer is made by a test.
import { expect, test } from "bun:test";
import { parseServeArgs, UsageError } from "../../src/cli/serve";

test("--triggers-every is off by default and wants whole seconds", () => {
  expect(parseServeArgs([]).triggers_every).toBeNull();
  expect(parseServeArgs(["--triggers-every", "300"]).triggers_every).toBe(300);
  for (const bad of ["0", "-1", "1.5", "soon", "86401"]) expect(() => parseServeArgs(["--triggers-every", bad])).toThrow(UsageError);
  expect(() => parseServeArgs(["--triggers-every"])).toThrow(UsageError);
  expect(() => parseServeArgs(["--triggers-every", "5", "--triggers-every", "6"])).toThrow(UsageError);
});
