// `synth standing grant|use|revoke` (slice 20): a standing budget in a synthetic setup, passed by the person the synth commands run as (the configuration's user, a
// human actor), never by a persona: spending authority stays a person's. `grant` and `use` accept the plan waiting at a case's plan gate; the grant or the draw is in
// that acceptance's own commit. `revoke` ends a grant. Nothing here runs unattended: each command is the person's act.
import { reconcileStanding } from "../pipeline/standing";
import { SynthRefused } from "./setup";
import type { SynthContext } from "./setup";
import { withWorkbench } from "./workbench";

export type StandingCommand =
  | { sub: "grant"; case: string; steps: string[]; per_step: number; total: number; uses: number; until: string | null; budget: number | null }
  | { sub: "use"; case: string; budget: number | null }
  | { sub: "revoke"; case: string; grant: string; reason: string };

export async function synthStanding(ctx: SynthContext, cmd: StandingCommand): Promise<number> {
  const { io, human } = ctx;
  return withWorkbench(ctx, `standing ${cmd.sub}`, async (wb, host) => {
    if (cmd.sub === "revoke") {
      try { wb.revokeStanding(cmd.case, cmd.grant, human, cmd.reason); } catch (err) { if (err instanceof TypeError) throw new SynthRefused(err.message); throw err; }
      io.log(`${cmd.case}: standing budget ${cmd.grant} revoked`);
      return 0;
    }
    const session = wb.session(cmd.case);
    const plan = session.state.plan.current;
    if (session.state.run.waiting !== "plan" || plan === null) throw new SynthRefused(`${cmd.case} is not waiting at its plan gate`);
    const engine = host.engine(cmd.case);
    const costly = plan.steps.filter((x) => !x.free).map((x) => x.id);
    const typed = cmd.budget === null ? {} : Object.fromEntries(costly.map((id) => [id, cmd.budget!]));
    try {
      if (cmd.sub === "grant") engine.acceptPlan({ actor: human, budgets: typed, standing: { steps: cmd.steps, per_step: cmd.per_step, total: cmd.total, uses: cmd.uses, until: cmd.until } });
      else engine.acceptPlan({ actor: human, ...(cmd.budget === null ? {} : { budgets: typed }), use_standing: true });
    } catch (err) {
      if (err instanceof Error && err.name === "PlanRefused") throw new SynthRefused(err.message);
      throw err;
    }
    reconcileStanding(wb);
    io.log(`${cmd.case}: plan accepted by ${human.id}${cmd.sub === "grant" ? ", with a standing budget" : ", drawing on its standing budget"}; the run goes on to its next gate`);
    await engine.advance();
    return 0;
  });
}
