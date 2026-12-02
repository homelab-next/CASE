import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

test("os.tmpdir() is the per-run folder", () => {
  const run = process.env.WORKBENCH_TEST_RUN_DIR as string;
  expect(run).toBeTruthy();
  expect(tmpdir()).toBe(run);
  expect(process.env.TMPDIR).toBe(run);
  const d = mkdtempSync(join(tmpdir(), "x-"));
  expect(dirname(d)).toBe(run);
  rmSync(d, { recursive: true });
});

for (const fail of [false, true]) {
  test(`a child test run removes exactly its run folder (${fail ? "with a failure" : "passing"})`, () => {
    const outer = mkdtempSync(join(tmpdir(), "outer-"));
    const out = join(outer, "out.json");
    const sentinel = join(outer, "keep");
    const fixture = join(import.meta.dir, "..", "fixtures", "tmp-hygiene", "probe.test.ts");
    const env: Record<string, string> = { ...(process.env as Record<string, string>), PROBE_OUT: out, WORKBENCH_TEST_SCRATCH: outer };
    delete env.WORKBENCH_TEST_RUN_DIR;
    delete env.WORKBENCH_TEST_RUN_OWNER;
    if (fail) env.PROBE_FAIL = "1";
    else delete env.PROBE_FAIL;
    const r = Bun.spawnSync([process.execPath, "test", "./" + relative(join(import.meta.dir, "..", ".."), fixture)], { cwd: join(import.meta.dir, "..", ".."), env });
    expect(r.exitCode).toBe(fail ? 1 : 0);
    const got = JSON.parse(readFileSync(out, "utf8")) as { d: string; run: string; tmp: string };
    expect(dirname(got.run)).toBe(outer);
    expect(got.tmp).toBe(got.run);
    expect(dirname(got.d)).toBe(got.run);
    expect(existsSync(got.run)).toBe(false);
    expect(existsSync(got.d)).toBe(false);
    expect(existsSync(outer)).toBe(true);
    rmSync(outer, { recursive: true });
    void sentinel;
  });
}
