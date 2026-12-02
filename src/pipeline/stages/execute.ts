// The execute stage (slice 25): the human gate of an action. A script stage that signs nothing, executes nothing and writes nothing: it waits until the seats of its rule (one signer from each, each_seat) have approved a
// request and a person has executed it (src/pipeline/actions.ts, a person's command), then passes with the action's id, kind, target and the instant it was executed. A refused execution (the connector said so) stalls with its
// sentence: the stage never retries. Nothing here reads the effect table, the world or a clock.
import type { Json } from "../../core/canonical";
import { signsInSeatOrder } from "../../core/state";
import type { StageEnd, StageEnv } from "../engine";
import { actionRuleOf, approvalStatus } from "../actions";

export async function executeRunner(env: StageEnv): Promise<StageEnd> {
  const { session, stage } = env;
  const a = session.state.actions;
  if (a === undefined || a.order.length === 0) return { kind: "stalled", reason: `${stage.title}: waiting for a person to request an action (a kind, one exact target and a reason)` };
  const executed = a.order.map((id) => a.executed[id]).filter((x) => x !== undefined);
  const ok = executed.find((x) => x.payload.result === "accepted");
  if (ok !== undefined) {
    const r = a.requests[ok.payload.id]!;
    const output = { id: r.id, kind: r.kind, target: r.target, executed_at: ok.ts } satisfies Json;
    return { kind: "finished", outcome: "pass", draft_hash: null, output, reason: null };
  }
  const refused = executed[executed.length - 1];
  const open = a.order.find((id) => a.executed[id] === undefined);
  if (open === undefined) return { kind: "stalled", reason: `${stage.title}: ${refused!.payload.id} was refused by the connector (${refused!.payload.reason ?? "no reason given"}); a person requests another action` };
  const rule = actionRuleOf(session, env.deps);
  if (typeof rule === "string") return { kind: "stalled", reason: `${stage.title}: ${rule}` };
  const st = approvalStatus(rule.org, rule.rule, signsInSeatOrder(a.signs[open]!));
  if (!st.complete) return { kind: "stalled", reason: `${stage.title}: ${open} waits for the ${st.missing.length > 0 ? st.missing.join(" and the ") : "approval of one signer from each seat"} to approve it` };
  return { kind: "stalled", reason: `${stage.title}: ${open} is approved; waiting for a person to execute it` };
}
