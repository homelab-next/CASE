// Slice 21 (invariant 8): an old ledger folds to the state it always did, with no registers key, and a case with no register entry is written as before.
// The old score sheet is pinned by tests/core/score-golden.test.ts, which stays green unchanged.
import { expect, setSystemTime, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fold } from "../../src/core/state";
import type { CaseState } from "../../src/core/state";
import { readEntries } from "../helpers/signed-case";

function stateHash(x: unknown): string {
  const sorted = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sorted);
    if (v !== null && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])]));
    return v;
  };
  return createHash("sha256").update(JSON.stringify(sorted(x))).digest("hex");
}

test("PIN: the investigation ledger 83e2b1f's code wrote folds to its recorded state, with no registers key", () => {
  const tmp = mkdtempSync(join(tmpdir(), "register-pin-"));
  try {
    const r = Bun.spawnSync(["tar", "-xzf", join(import.meta.dir, "..", "fixtures", "golden", "investigation-83e2b1f.tar.gz"), "-C", tmp]);
    expect(r.exitCode).toBe(0);
    setSystemTime(new Date(Date.UTC(2026, 10, 25)));
    let s: CaseState;
    try { s = fold(readEntries(join(tmp, "CASE-1"))); } finally { setSystemTime(); }
    expect(s.skipped).toEqual([]);
    const { org: _org, ...rest } = s as CaseState & { org?: unknown };
    expect(stateHash(rest)).toBe("d297c08ce56caab5738305e5802a2df983fe66c708859323fd2eb61d8a3ae851");
    expect(Object.hasOwn(s, "registers")).toBe(false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
