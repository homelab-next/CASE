// Slice 24, Task 3: the verify command prints the evidence line and the hold line after the scope's, none for a case with no evidence, and exits 1 on a forged one (every hash recomputed).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv } from "../helpers/clean-env";
import { evidenceCase, matter } from "../helpers/evidence-case";
import { rewrite } from "../helpers/signed-case";
import { scratchDir } from "../helpers/scratch";
import { placeHold } from "../../src/pipeline/hold";
import { CaseSession } from "../../src/core/session";
import { BlobStore } from "../../src/core/blobs";

let tmp: string;
beforeAll(() => { tmp = scratchDir("cli-verify-evidence-"); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });
const run = (dir: string) => Bun.spawnSync(["bun", "run", "src/cli/verify.ts", dir], { cwd: join(import.meta.dir, "../.."), env: cleanEnv(tmp) });
const lines = (r: { stdout: Buffer }): string[] => r.stdout.toString().split("\n").filter((l) => l !== "");

test("an honest matter prints evidence: ok and exits 0; a forged one prints BROKEN and exits 1; a case with no evidence prints no evidence line", () => {
  const m = matter(tmp, "ok");
  m.done();
  const ok = run(m.dir);
  expect(lines(ok).some((l) => l.startsWith("evidence: ok"))).toBe(true);
  expect(ok.exitCode).toBe(0);
  const bad = join(tmp, "bad", "CASE-1");
  mkdirSync(join(tmp, "bad"), { recursive: true });
  cpSync(m.dir, bad, { recursive: true });
  rewrite(bad, (es) => { (es.find((e) => e.type === "exhibit.verified")!.payload as Record<string, unknown>).match = false; return es; });
  const broke = run(bad);
  expect(lines(broke).some((l) => l.startsWith("evidence: BROKEN"))).toBe(true);
  expect(broke.exitCode).toBe(1);
  const plain = evidenceCase(tmp, "plain");
  plain.done();
  expect(lines(run(plain.dir)).some((l) => l.startsWith("evidence:") || l.startsWith("hold:"))).toBe(false);
});

test("a held case prints hold: ok; a forged hold prints hold: BROKEN and exits 1", () => {
  const b = evidenceCase(tmp, "held");
  const s = new CaseSession({ id: "CASE-1", dir: b.dir, ledger: b.ledger, blobs: new BlobStore(join(b.dir, "blobs")), onError: () => {} });
  placeHold(s, { actor: { kind: "human", id: "colleague" }, seat: "authorizer", scope: "case", ids: [], reason_code: "preservation-notice" });
  placeHold(s, { actor: { kind: "human", id: "analyst" }, seat: "counsel", scope: "case", ids: [], reason_code: "preservation-notice" });
  b.done();
  const ok = run(b.dir);
  expect(lines(ok).some((l) => l.startsWith("hold: ok"))).toBe(true);
  expect(ok.exitCode).toBe(0);
  const bad = join(tmp, "badhold", "CASE-1");
  mkdirSync(join(tmp, "badhold"), { recursive: true });
  cpSync(b.dir, bad, { recursive: true });
  rewrite(bad, (es) => { es.find((e) => e.type === "hold.placed")!.actor = { kind: "human", id: "analyst" }; return es; });
  const broke = run(bad);
  expect(lines(broke).some((l) => l.startsWith("hold: BROKEN"))).toBe(true);
  expect(broke.exitCode).toBe(1);
});
