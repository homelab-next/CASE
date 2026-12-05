import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ledger } from "../../src/core/ledger";
import { aloneContext, check, CHECKS, verifyAll } from "../../src/core/verify-all";

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "verify-all-")); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

/** A case folder of one entry, and optionally a gate passed by code. */
function caseDir(forged: boolean): string {
  const dir = join(root, "CASE-1");
  mkdirSync(join(dir, "blobs"), { recursive: true });
  const ledger = Ledger.open(join(dir, "ledger.sqlite"), "CASE-1");
  ledger.append({ type: "case.phase_changed", actor: { kind: "system", id: "engine" }, payload: { phase: "one" } });
  if (forged) ledger.append({ type: "gate.passed", actor: { kind: "system", id: "engine" }, payload: { gate: "publish", stage: "publish" } as never });
  ledger.close();
  return dir;
}

test("verifyAll runs the chain and every check, and names the one that fails", () => {
  const dir = caseDir(true);
  const all = verifyAll(dir, aloneContext(dir, null));
  expect(all.report.ok).toBe(true);
  expect(all.ok).toBe(false);
  expect(all.checks.map((c) => c.id)).toEqual(CHECKS.map((c) => c.id));
  expect(all.checks.filter((c) => !c.ok).map((c) => c.id)).toEqual(["gates"]);
});

test("adding a check is one entry of the list, and a check that cannot be made fails", () => {
  const dir = caseDir(false);
  const dummy = check("dummy", () => ({ ok: false }), () => ["dummy: BROKEN: said so"]);
  const broken = check("broken", () => { throw new Error("no"); }, () => []);
  const all = verifyAll(dir, aloneContext(dir, null), [...CHECKS, dummy, broken]);
  expect(all.checks.slice(-2)).toEqual([
    { id: "dummy", ok: false, lines: ["dummy: BROKEN: said so"] },
    { id: "broken", ok: false, lines: ["broken: BROKEN: the check could not be made (no)"] },
  ]);
  expect(verifyAll(dir, aloneContext(dir, null)).ok).toBe(true);
});
