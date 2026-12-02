// A child process of the source-proof interleaving test. Child 1 ("enter") enters one executed action in the store and the world; its source check runs the shared proof on the case's ledger as it is NOW, and then (a test hook:
// the check is the caller's closure) writes `checked` into the barrier folder and waits for `late`, so a second process can write to the case ledger in exactly the window after the check and before the entry is appended.
// Child 2 ("late") waits for `checked`, appends an approval of the same request to the case's ledger as a process with a stale session does, then writes `late`. Invented names only; the folders are the test's own temporary ones.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { executionSourceProblem } from "../../src/core/action-proof";
import { ActionStore } from "../../src/core/actstore";
import { Ledger } from "../../src/core/ledger";
import { enterAction } from "../../src/modules/effects-world";

const [role, setup, storeDir, caseDir, barrier, job] = process.argv.slice(2) as [string, string, string, string, string, string];
const j = JSON.parse(job) as { caseId: string; src: { case: string; seq: number; hash: string }; req: { kind: "isolate_host"; target: string; at: string; actor: string }; late: { id: string; seat: string; request_hash: string; by: string } };

function wait(name: string): void {
  const sleep = new Int32Array(new SharedArrayBuffer(4));
  for (let i = 0; i < 1000 && !existsSync(join(barrier, name)); i++) Atomics.wait(sleep, 0, 0, 20);
  if (!existsSync(join(barrier, name))) throw new Error(`no ${name} in 20 s`);
}

if (role === "enter") {
  const store = ActionStore.open(storeDir, { synthetic: true });
  const check = (): string | null => {
    const why = executionSourceProblem(caseDir, j.src, j.req);
    writeFileSync(join(barrier, "checked"), "1");
    wait("late");
    return why;
  };
  let out: Record<string, unknown>;
  try { out = { entered: enterAction(setup, store, j.src, j.req, check).fresh }; } catch (err) { out = { error: err instanceof Error ? err.message : String(err) }; }
  console.log(JSON.stringify(out));
  store.close();
} else {
  wait("checked");
  const ledger = Ledger.open(join(caseDir, "ledger.sqlite"), j.caseId);
  ledger.append({ type: "action.signed", actor: { kind: "human", id: j.late.by }, payload: { id: j.late.id, seat: j.late.seat, request_hash: j.late.request_hash } } as never);
  ledger.close();
  writeFileSync(join(barrier, "late"), "1");
  console.log(JSON.stringify({ late: true }));
}
