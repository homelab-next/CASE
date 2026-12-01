// A unique temporary folder for a test: under WORKBENCH_TEST_SCRATCH when that names a folder, else under the system's temporary folder. A test removes the exact folder it made, by its full path.
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function scratchDir(prefix: string): string {
  const base = process.env.WORKBENCH_TEST_SCRATCH ?? tmpdir();
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, prefix));
}
