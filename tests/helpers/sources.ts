// A real source for an action store entry: a small executed case (the engine-less case of action-case.ts) whose one accepted `action.executed` the store entry names, for a test that holds the world to the case-side proof.
// The case's clock starts at `start`, so its execution is a few seconds after it. Synthetic data only.
import { approveAction, executeAction, requestAction } from "../../src/pipeline/actions";
import type { EffectAction } from "../../src/core/effects";
import { analyst, actionCase, colleague } from "./action-case";
import { readEntries } from "./signed-case";

export interface Source { dir: string; caseId: string; src: { case: string; seq: number; hash: string }; req: { kind: EffectAction; target: string; at: string; actor: string } }
/** An executed, closed case in `root` named `caseId`, of `kind` on `target`, its clock at `start`. */
export async function executedSource(root: string, caseId: string, kind: EffectAction, target: string, start?: string): Promise<Source> {
  const c = actionCase(root, `src-${caseId}`, { caseId, ...(start === undefined ? {} : { start }) });
  const r = requestAction(c.session, c.host, c.deps, { actor: analyst, kind, target, reason: "contain" });
  approveAction(c.session, c.host, c.deps, { actor: analyst, id: r.id, seat: "commander" });
  approveAction(c.session, c.host, c.deps, { actor: colleague, id: r.id, seat: "sysadmin" });
  await executeAction(c.session, c.host, c.deps, { actor: analyst, id: r.id });
  c.done();
  const x = readEntries(c.dir).find((e) => e.type === "action.executed")!;
  return { dir: c.dir, caseId, src: { case: caseId, seq: x.seq, hash: x.hash }, req: { kind, target, at: x.ts, actor: (x.actor as { id: string }).id } };
}
