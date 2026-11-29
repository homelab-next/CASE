// The verify command's compare line (slice 16): one line for a case with compare cards, none for any other, so a slice 14 or 15 case prints what it printed.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatReport, verifyCase } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import type { Card } from "../../src/core/types";
import { cleanEnv } from "../helpers/clean-env";
import { makeRoot, person, rig } from "../pipeline/stages/rig";

let health: ReturnType<typeof makeRoot>;
let tmp: string;
beforeAll(() => {
  health = makeRoot();
  tmp = mkdtempSync(join(tmpdir(), "verify-cli-"));
});
afterAll(() => {
  health.close();
  rmSync(tmp, { recursive: true, force: true });
});

const run = (dir: string) => Bun.spawnSync(["bun", "run", "src/cli/verify.ts", dir], { cwd: join(import.meta.dir, "../.."), env: cleanEnv(tmp) });

/** A source-health case driven to its end on the profile/compare rig, copied out; returns the copy and its compare card. */
async function healthCase(name: string): Promise<{ dir: string; card: Card }> {
  const r = rig(health.root);
  try {
    r.engine.start(person);
    await r.engine.advance();
    r.engine.acceptPlan({ actor: person, budgets: { s1: 1000 } });
    expect(await r.engine.advance()).toMatchObject({ status: "finished", outcome: "completed" });
    expect(r.s.state.skipped).toEqual([]);
    const card = Object.values(r.s.state.cards).find((c) => c.derived !== undefined)!;
    const from = r.s.dir;
    r.wb.close();
    cpSync(from, join(tmp, name), { recursive: true });
    return { dir: join(tmp, name), card };
  } finally {
    r.close();
  }
}

test("the command prints the compare line after the case's own report and exits 0 when every card recomputes", async () => {
  const { dir } = await healthCase("ok");
  const r = run(dir);
  const lines = r.stdout.toString().split("\n").filter((l) => l !== "");
  expect(lines.at(-1)).toBe("compare: ok, 1 card recomputed");
  expect(lines.filter((l) => l.startsWith("compare:"))).toHaveLength(1);
  expect(r.exitCode).toBe(0);
});

test("a compare card whose inputs blob is gone is reported by the chain check itself (the chain intact, the blob missing), and compare: BROKEN, exit 1", async () => {
  const { dir, card } = await healthCase("no-inputs");
  rmSync(join(dir, "blobs", card.derived!.inputs.blob));
  const r = run(dir);
  const out = r.stdout.toString();
  expect(out.split("\n")[0]).toStartWith(`case ${verifyCase(dir).case}: BROKEN · 1 blob missing or corrupt · chain intact`);
  expect(out).toContain(`missing blob ${card.derived!.inputs.blob}, referenced by entry`);
  expect(out).toContain(`compare: BROKEN: ${card.id}: its inputs blob is missing or is not compare inputs`);
  expect(r.exitCode).toBe(1);
});

test("a case with no compare card prints exactly its own report, as before slice 16", () => {
  const wb = Workbench.open(join(tmp, "wb"), { onError: () => {} });
  let dir: string;
  try {
    const s = wb.createCase({ title: "T", asked: "Who?", why: "test", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" }, person);
    s.commit(() => [{ type: "case.phase_changed", actor: person, payload: { phase: "analyse" } }]);
    dir = s.dir;
  } finally {
    wb.close();
  }
  const r = run(dir);
  expect(r.stdout.toString()).toBe(`${formatReport(verifyCase(dir))}\n`);
  expect(r.exitCode).toBe(0);
});
