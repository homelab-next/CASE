import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test.skipIf(!process.env.PROBE_OUT)("makes a folder and leaves it", () => {
  const d = mkdtempSync(join(tmpdir(), "probe-"));
  writeFileSync(join(d, "x"), "x");
  writeFileSync(process.env.PROBE_OUT as string, JSON.stringify({ d, run: process.env.WORKBENCH_TEST_RUN_DIR, tmp: tmpdir() }));
  expect(true).toBe(true);
});
test("a failing test", () => {
  if (process.env.PROBE_FAIL) throw new Error("boom");
});
