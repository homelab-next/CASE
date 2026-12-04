// A flow rig whose loop opts in to planned research, with the plans its tests use. The researchers call no tool: what runs, code ran.
import type { Json } from "../../src/core/canonical";
import { answered, flowRig, FRAME, human, planOut, say } from "./flow-rig";
import type { FlowRig } from "./flow-rig";

export const PLANNED_FLOW = { research: "planned", caps: { token_budget: 600000, plan_subgoals: 6, planned_lookups: 40 } };
/** The planned flow with its plan-wide caps set. */
export const planCaps = (planned_lookups: number, plan_subgoals = 6) => ({ research: "planned", caps: { token_budget: 600000, plan_subgoals, planned_lookups } });
/** One sub-goal of two hops that follows every client of a name to its asset, and one costly sub-goal on the same name's clients. */
export const fanPlan = (name: string, last: "address_to_asset" | "address_to_verdict" = "address_to_asset") => ({
  goal: "who looked the name up",
  subgoals: [{ title: "Clients", question: "Which assets?", have: [{ type: "domain", value: name }], want: last === "address_to_asset" ? "asset" : "verdict", route: ["domain_to_clients", last] }],
});
export interface Planned { rig: FlowRig }
export async function runPlanned(opts: { plan?: Json; budgets?: Record<string, number>; flow?: Record<string, unknown> | null; replies?: Parameters<typeof flowRig>[0]; parallel?: number } = {}): Promise<FlowRig> {
  const note = [answered("read the cards"), answered("read the cards"), answered("read the cards")];
  const rig = flowRig({ orchestrator: [say(FRAME)], planner: [say(opts.plan ?? planOut())], "researcher-g1": note, "researcher-g2": note, "researcher-g3": note, "researcher-g4": note, ...opts.replies }, opts.flow === undefined ? PLANNED_FLOW : opts.flow, opts.parallel === undefined ? {} : { parallel: opts.parallel });
  rig.engine.start(human);
  await rig.engine.advance();
  if (rig.s.state.run.waiting !== "plan") return rig;
  rig.engine.acceptPlan({ actor: human, ...(opts.budgets === undefined ? {} : { budgets: opts.budgets }) });
  await rig.engine.advance();
  return rig;
}
