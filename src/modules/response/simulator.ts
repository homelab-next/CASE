// The simulator (slice 25): the one connector. It acts on nothing real: it answers that a command was accepted and what state the target is in, as a pure fold of the action store. It never says
// whether any activity stopped (that is for the analyst to find out by querying later simulated time), and it does not write the store (the person's execute stage does, in one commit with the
// case's record). It reads neither the effect table nor the world lake's rows.
import type { ActionState } from "../../core/actstore";
import { EFFECT_ACTIONS, TARGET_TYPE } from "../../core/effects";
import type { ActionKind, ResponseConnector, ResponseContext, ResponseResult, TargetState } from "./connector";
import { syntheticRefusal } from "./refuse";

const ALREADY: Record<ActionKind, string> = { isolate_host: "already isolated", disable_account: "already disabled" };

export class SimulatorConnector implements ResponseConnector {
  readonly id = "simulator";
  readonly simulated = true;

  kinds(): ActionKind[] { return [...EFFECT_ACTIONS]; }

  refusal(ctx: ResponseContext): string | null { return syntheticRefusal(ctx); }

  /** The target's state: `isolated` (a host) or `disabled` (an account) once an action of that kind on that exact name is in the store; `reachable` / `enabled` before. */
  targetState(kind: ActionKind, target: string, state: Readonly<ActionState>): TargetState {
    const done = state.entries.some((e) => e.kind === kind && e.target === target);
    return TARGET_TYPE[kind] === "host" ? (done ? "isolated" : "reachable") : (done ? "disabled" : "enabled");
  }

  async execute(ctx: ResponseContext): Promise<ResponseResult> {
    const why = this.refusal(ctx);
    if (why !== null) return { result: "refused", reason: why, before: null, after: null };
    const req = ctx.request!;
    const before = this.targetState(req.kind, req.target, ctx.store!.state);
    const done = before === "isolated" || before === "disabled";
    if (done) return { result: "refused", reason: ALREADY[req.kind], before, after: before };
    return { result: "accepted", reason: null, before, after: req.kind === "isolate_host" ? "isolated" : "disabled" };
  }
}
