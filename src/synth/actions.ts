// `synth action request|approve|execute` (slice 25, task 4): the person's commands of an action in a synthetic effects setup, run as the configuration's user (a human actor). `approve --as-persona ID` makes a persona of the
// seat approve, recorded simulated with the person who made it act (a synthetic setup only). Nothing here runs unattended and nothing acts on a real system: the one connector is the in-process simulator. After execute the run is
// advanced once, so the execute stage (which waits for the execution) can pass.
import { Refused } from "../core/refused";
import { approveAction, completeExecutions, executeAction, requestAction } from "../pipeline/actions";
import { SynthRefused } from "./setup";
import type { SynthContext } from "./setup";
import { withWorkbench } from "./workbench";

export type ActionCommand =
  | { sub: "request"; case: string; kind: string; target: string; reason: string }
  | { sub: "approve"; case: string; id: string; seat: string; as_persona: string | null }
  | { sub: "execute"; case: string; id: string };

export async function synthAction(ctx: SynthContext, cmd: ActionCommand): Promise<number> {
  const { io, human } = ctx;
  return withWorkbench(ctx, `action ${cmd.sub}`, async (wb, host, deps) => {
    const session = wb.session(cmd.case);
    const engine = host.engine(cmd.case);
    const actionHost = deps.actions ?? null;
    try {
      if (cmd.sub === "request") {
        const r = requestAction(session, actionHost, deps, { actor: human, kind: cmd.kind, target: cmd.target, reason: cmd.reason });
        io.log(`${cmd.case}: action ${r.id} requested by ${human.id} (${cmd.kind} on ${cmd.target})`);
      } else if (cmd.sub === "approve") {
        const actor = cmd.as_persona === null ? human : ({ kind: "persona", id: cmd.as_persona, seat: cmd.seat } as const);
        const r = approveAction(session, actionHost, deps, { actor, id: cmd.id, seat: cmd.seat, ...(cmd.as_persona === null ? {} : { played_by: human.id }) });
        io.log(`${cmd.case}: ${cmd.id} approved as ${cmd.seat}${cmd.as_persona === null ? "" : ` (simulated: persona ${cmd.as_persona}, made to act by ${human.id})`}; ${r.complete ? "every seat has approved" : "other seats still to approve"}`);
      } else {
        const r = await executeAction(session, actionHost, deps, { actor: human, id: cmd.id });
        io.log(`${cmd.case}: ${cmd.id} ${r.result}${r.reason === null ? "" : ` (${r.reason})`}; the target was ${r.before ?? "?"}, is ${r.after ?? "?"}. Query later simulated time to learn whether it took.`);
      }
    } catch (err) {
      if (err instanceof Refused) throw new SynthRefused(err.message);
      throw err;
    }
    if (actionHost !== null) completeExecutions(session, actionHost);
    await engine.advance();
    return 0;
  });
}
