// The response connector interface (slice 25). A connector is what an executed action is handed to. This slice builds ONE, the in-process simulator (simulator.ts), and no code path performs an action
// on a real system. The interface is written so a lab connector could be added later behind the same human-approved `execute` stage; this slice does not build one, and the stage refuses any
// connector whose `simulated` is not true. The connector says only whether the command was accepted and what state the target is in: never whether any activity stopped.
import type { ActionState } from "../../core/actstore";
import type { EffectAction } from "../../core/effects";
import type { Config } from "../config";
import { SimulatorConnector } from "./simulator";

export type ActionKind = EffectAction;
export type TargetState = "reachable" | "isolated" | "enabled" | "disabled";
export interface ResponseRequest { kind: ActionKind; target: string }
/** What a connector is given: the configuration, the action store (null when there is none), the case's `clock.bound` payload (null when the case has none), and what is asked (null: about the setup alone). */
export interface ResponseContext { config: Config; store: { state: Readonly<ActionState> } | null; clock: unknown; request: ResponseRequest | null }
export interface ResponseResult { result: "accepted" | "refused"; reason: string | null; before: TargetState | null; after: TargetState | null }

export interface ResponseConnector {
  readonly id: string;
  /** True only for a connector that acts on a simulated world. The execute stage refuses any other in this slice. */
  readonly simulated: boolean;
  kinds(): ActionKind[];
  /** A sentence unless the context is one this connector may act in; null when it may. */
  refusal(ctx: ResponseContext): string | null;
  targetState(kind: ActionKind, target: string, state: Readonly<ActionState>): TargetState;
  execute(ctx: ResponseContext): Promise<ResponseResult>;
}

/** The connectors there are: exactly one. Adding a second is a deliberate change to a test (tests/modules/response-connector.test.ts). */
export const CONNECTORS: readonly ResponseConnector[] = [new SimulatorConnector()];
