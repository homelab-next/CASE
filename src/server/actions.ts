// The commands of an action (slice 25, task 4): a person requests, approves (each seat) and executes an action through the simulator, in a synthetic effects setup. Each is a person's act: the server writes it in the person's
// name, never a stage's or a script's, and an approval for a persona is the person making a persona of the seat act, recorded `simulated`. The host (the simulator, the store, the world) is the engine deps', set by compose only
// for a synthetic effects setup; without it every command here is refused with a sentence.
import type { Schema } from "../core/schema";
import { approveAction, executeAction, requestAction } from "../pipeline/actions";
import { defineCommand } from "./commands";

const str: Schema = { type: "string" };
const obj = (properties: Record<string, Schema>, required: string[] = Object.keys(properties)): Schema => ({ type: "object", properties, required, additionalProperties: false });

defineCommand("action_request", {
  args: obj({ kind: str, target: str, reason: str }),
  then: "advance",
  perform: ({ session, deps, actor }, a) => { requestAction(session, deps.actions ?? null, deps, { actor, kind: a.kind as string, target: a.target as string, reason: a.reason as string }); },
});

defineCommand("action_approve", {
  args: obj({ id: str, seat: str, as_persona: str }, ["id", "seat"]),
  then: "advance",
  perform: ({ session, deps, actor }, a) => {
    const seat = a.seat as string;
    const who = a.as_persona === undefined ? actor : ({ kind: "persona", id: a.as_persona as string, seat } as const);
    approveAction(session, deps.actions ?? null, deps, { actor: who, id: a.id as string, seat, ...(a.as_persona === undefined ? {} : { played_by: actor.id }) });
  },
});

defineCommand("action_execute", {
  args: obj({ id: str }),
  then: "advance",
  perform: async ({ session, deps, actor }, a) => { await executeAction(session, deps.actions ?? null, deps, { actor, id: a.id as string }); },
});
