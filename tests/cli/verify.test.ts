// The verify command's compare line (slice 16): one line for a case with compare cards, none for any other, so a slice 14 or 15 case prints what it printed.
// And its seats line (slice 17), after the gates lines: one line for a case with a rule or a sign-off, none for any other.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { Ledger } from "../../src/core/ledger";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatReport, verifyCase } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import type { Card } from "../../src/core/types";
import { cleanEnv } from "../helpers/clean-env";
import { makeRoot, person, rig } from "../pipeline/stages/rig";
import { AO_GATE, AUTHORIZE, human, loaded, ORG, readEntries, rewrite, signing } from "../helpers/signed-case";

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
  // copied out of its data folder, so there is no chain to read its anchors from
  expect(lines.at(-1)).toStartWith("anchors: NOT CHECKED: ");
  expect(lines.at(-2)).toBe("compare: ok, 1 card recomputed");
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

// ---------- seats (slice 17) ----------

test("a signed case prints the seats line after the gates line and exits 0; a hand-edited sign-off prints seats: BROKEN and exits 1", async () => {
  const g = signing();
  const r = g.rig({ publish: AO_GATE }, { org: loaded(ORG), synthetic: true, product: (n) => g.record(n, AUTHORIZE) });
  await g.toPublishGate(r);
  r.engine.simulateSign({ actor: human, persona: "persona-ao", option: "deny" });
  const dir = g.finish(tmp, "seats-ok");
  const ok = run(dir);
  const lines = ok.stdout.toString().split("\n").filter((l) => l !== "");
  expect(lines.filter((l) => l.startsWith("seats:"))).toEqual(["seats: ok, 1 gate signed by seat (0 real, 1 simulated and not counted, 0 by policy)"]);
  expect(lines.some((l) => l.startsWith("gates:"))).toBe(false);
  expect(ok.exitCode).toBe(0);
  const bad = join(tmp, "seats-bad");
  cpSync(dir, bad, { recursive: true });
  rewrite(bad, (xs) => { for (const x of xs) if (x.actor.kind === "persona") x.actor = { kind: "persona", id: "persona-nobody", seat: "ao" }; return xs; });
  const no = run(bad);
  const seq = readEntries(bad).find((e) => e.actor.kind === "persona")!.seq;
  expect(no.stdout.toString()).toContain(`seats: BROKEN at seq ${seq}: org acme-test lists no persona persona-nobody`);
  expect(no.exitCode).toBe(1);
}, 60_000);

test("verify holds a case to the heads the workbench chain anchored, and says when there is no chain to read", () => {
  const data = join(tmp, "anchored");
  const dir = join(data, "cases", "CASE-1");
  mkdirSync(dir, { recursive: true });
  const ledger = Ledger.open(join(dir, "ledger.sqlite"), "CASE-1");
  const last = ledger.append({ type: "case.phase_changed", actor: { kind: "system", id: "engine" }, payload: { phase: "one" } });
  ledger.close();
  mkdirSync(join(dir, "blobs"));
  const alone = run(dir);
  expect(alone.stdout.toString()).toContain("anchors: NOT CHECKED: ");
  expect(alone.exitCode).toBe(0);
  expect(Bun.spawnSync(["bun", "run", "src/cli/verify.ts", dir, "--strict"], { cwd: join(import.meta.dir, "../.."), env: cleanEnv(tmp) }).exitCode).toBe(1);
  const chain = Ledger.open(join(data, "workbench.sqlite"), "workbench");
  chain.append({ type: "case.anchored", actor: { kind: "system", id: "engine" }, payload: { case: "CASE-1", seq: last.seq + 1, hash: "a".repeat(64), why: "closed" } });
  chain.close();
  const cut = run(dir);
  expect(cut.stdout.toString()).toContain("anchors: BROKEN: ");
  expect(cut.exitCode).toBe(1);
});
