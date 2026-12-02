// Slice 25 review (third), finding 1: the action store is the one authority across processes. Two real `bun` processes execute at the same instant against one setup and one store (the connector made slow, so each
// has passed its own checks before either has entered): exactly one entry is in the store, exactly one execution is accepted, and the world lake equals a rebuild from scratch. Synthetic data only, in tmpdir().
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "bun:test";
import { ActionStore } from "../../src/core/actstore";
import { loadConfig } from "../../src/modules/config";
import { worldProblem } from "../../src/modules/effects-world";
import { approveAction, requestAction } from "../../src/pipeline/actions";
import { actionCase, analyst, colleague } from "../helpers/action-case";
import { HOSTS, makeConnectorSetup } from "../helpers/effect-world";
import { cleanEnv } from "../helpers/clean-env";

const CHILD = join(import.meta.dir, "..", "helpers", "race-child.ts");
const dirs: string[] = [];
afterAll(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** A case with one fully approved request of isolate_host on `target`, closed. */
function prepared(root: string, name: string, caseId: string, target: string): { dir: string; id: string } {
  const c = actionCase(root, name, { caseId });
  const r = requestAction(c.session, c.host, c.deps, { actor: analyst, kind: "isolate_host", target, reason: "contain" });
  approveAction(c.session, c.host, c.deps, { actor: analyst, id: r.id, seat: "commander" });
  approveAction(c.session, c.host, c.deps, { actor: colleague, id: r.id, seat: "sysadmin" });
  c.done();
  return { dir: c.dir, id: r.id };
}
interface Outcome { result?: string; entered?: boolean; error?: string }
async function race(jobs: { dir: string; caseId: string; id: string }[], config: string, home: string): Promise<Outcome[]> {
  const startAt = String(Date.now() + 1500);
  const procs = jobs.map((j) => Bun.spawn([process.execPath, CHILD, config, home, j.dir, j.caseId, j.id, startAt], { env: cleanEnv(home), stdout: "pipe", stderr: "pipe" }));
  const outs = await Promise.all(procs.map(async (p) => { const text = await new Response(p.stdout).text(); const err = await new Response(p.stderr).text(); await p.exited; return { text, err }; }));
  return outs.map((o) => { const line = o.text.trim().split("\n").pop() ?? ""; try { return JSON.parse(line) as Outcome; } catch { return { error: `no outcome: ${o.err.slice(0, 300)}` }; } });
}
for (let i = 1; i <= 4; i++) {
  for (const kind of ["two-cases", "one-case"] as const) {
    test(`two processes execute the same ${kind === "two-cases" ? "kind and target from two cases" : "accepted execution of one case"} at the same instant (round ${i}): one entry, one accepted, the world equals a rebuild`, async () => {
      const home = mkdtempSync(join(tmpdir(), "action-race-")); dirs.push(home);
      const file = makeConnectorSetup(home);
      const config = loadConfig({ path: file, env: {}, home });
      const target = HOSTS[0]!;
      const a = prepared(home, "a", "CASE-1", target);
      const jobs = kind === "two-cases" ? [{ ...a, caseId: "CASE-1" }, { ...prepared(home, "b", "CASE-2", target), caseId: "CASE-2" }] : [{ ...a, caseId: "CASE-1" }, { ...a, caseId: "CASE-1" }];
      const outs = await race(jobs, file, home);
      const store = ActionStore.open(config.actions.store, { synthetic: true });
      try {
        expect(store.state.entries.map((e) => [e.kind, e.target])).toEqual([["isolate_host", target]]);
        expect(store.state.skipped).toEqual([]);
        expect(outs.filter((o) => o.result === "accepted")).toHaveLength(1);
        expect(outs.filter((o) => o.entered === true)).toHaveLength(1);
        expect(worldProblem(home, store.state.entries)).toBeNull();
      } finally { store.close(); }
    }, 60_000);
  }
}
