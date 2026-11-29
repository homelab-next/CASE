// `bun run synth seed-tasks`: for each storyline, a case of the scripted seed loop synth-seed, run as the person who runs the command: the plan
// accepted (a stack route's costly step with SEED_BUDGET) and the product approved, through the engine calls `investigate accept-plan` and
// `investigate approve` use, then the known answer set from the ground truth. The product judges nothing (it is not the answer); only the
// known answer holds the truth.
// A source-health week (slice 16) is seeded on the loop source-health, not synth-seed: the person sets its agent stages to the scripted model
// synth-seed, accepts the plan code proposed with no budget (so only its free steps run) and approves the report, which holds code's measured
// and declared items and one finding that judges nothing.
import { hostsFor } from "../cli/improve";
import { compose } from "../cli/compose";
import type { CaseSession } from "../core/session";
import { blockers, latestDraft } from "../core/state";
import type { Marking } from "../core/types";
import { Workbench, WorkbenchLockedError } from "../core/workbench";
import type { Engine } from "../pipeline/engine";
import { answerFromTruth } from "./answer";
import { SEED_SCRIPT } from "./seed-script";
import { SynthRefused } from "./setup";
import type { SynthContext } from "./setup";
import { badLine, caseInput, isHealthId, onlyTruths, readIndex, readTruths, recordTruth, SOURCE_HEALTH_LOOP, truthLabel } from "./tasks";

export const SEED_LOOP = "synth-seed";
/** The objective of a seeded case, the overlay's: the checks ask that a product state one. */
export const SEED_OBJECTIVE = "synth-objective";
/** The budget a seed's costly step is accepted with, in its source's unit: a seeded lookup over a task's window costs a small part of it. */
export const SEED_BUDGET = 1;

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();
type Stopped = { where: string; why: string };

/** Null when the run waits at `gate` (at publish, with no blocker); else where it is and why it is not there. */
function notAt(session: CaseSession, gate: "plan" | "publish"): Stopped | null {
  const { run } = session.state;
  if (run.status === "waiting" && run.waiting === gate) {
    if (gate === "plan") return null;
    const draft = latestDraft(session.state);
    if (draft === null) return { where: "the publish gate", why: "there is no draft" };
    const b = blockers(session.state, draft.hash);
    return b.length === 0 ? null : { where: "the publish gate", why: b.map(oneLine).join("; ") };
  }
  const where = run.status === "waiting" && run.waiting !== null ? `the ${run.waiting} gate` : run.current !== null ? `stage ${run.current} (${run.status})` : run.status;
  const why = run.pause_reason !== null ? oneLine(run.pause_reason) : `the run is ${run.status}, not waiting at its ${gate} gate`;
  return { where, why };
}

/** One case: its plan accepted and its product approved as the person, then its known answer. A run anywhere else is not pushed on. */
async function seedOne(engine: Engine, session: CaseSession, ctx: SynthContext, anchor: (s: CaseSession) => void, freeOnly: boolean): Promise<Stopped | { product: number }> {
  const { human, config } = ctx;
  engine.start(human);
  await engine.advance();
  const atPlan = notAt(session, "plan");
  if (atPlan !== null) return atPlan;
  // a seed's one step is accepted whole: free on a generic setup's route, so no budget is given and nothing costly runs; a stack setup's
  // route mostly reads a costly source (the archive, OCSF), and its step gets SEED_BUDGET, in its source's unit, as a person gives one at
  // the plan gate. A source-health plan is accepted in its free steps only, so no query of a costly source is made, not even an estimate
  // (its rules give unknown items)
  const plan = session.state.plan.current;
  const costly = freeOnly || plan === null ? [] : plan.steps.filter((x) => !x.free).map((x) => x.id);
  engine.acceptPlan(freeOnly && plan !== null ? { actor: human, steps: plan.steps.filter((x) => x.free).map((x) => x.id) }
    : costly.length === 0 ? { actor: human } : { actor: human, budgets: Object.fromEntries(costly.map((id) => [id, SEED_BUDGET])) });
  await engine.advance();
  const atPublish = notAt(session, "publish");
  if (atPublish !== null) return atPublish;
  engine.approve({ actor: human, unload_after: false });
  await engine.advance();
  const { run } = session.state;
  if (run.status !== "finished" || run.outcome !== "published") {
    return { where: run.current === null ? run.status : `stage ${run.current} (${run.status})`, why: oneLine(run.pause_reason ?? `the run is ${run.status}, not published`) };
  }
  anchor(session);
  try {
    return { product: answerFromTruth(session, engine.bound, config, human, null).product };
  } catch (err) {
    if (err instanceof SynthRefused) return { where: "the known answer", why: err.message };
    throw err;
  }
}

/** `opts.only` names storylines by their labels (story-1, ..., health-1, ...), as every output but show --reveal does. */
export async function synthSeed(ctx: SynthContext, opts: { only: string[] | null; marking: Marking }): Promise<number> {
  const { config, io, human } = ctx;
  const only = onlyTruths(ctx, opts.only);
  if ("error" in only) { io.error(only.error); return 1; }
  const asked = (id: string): boolean => only.ids === null || only.ids.includes(id);
  const label = (id: string): string => truthLabel(ctx.setup, id);
  const { truths, bad } = readTruths(ctx);
  let code = 0;
  for (const b of bad.filter((x) => asked(x.storyline))) { io.error(badLine(ctx.setup, b)); code = 1; }
  const seeded = new Set(readIndex(config).cases.filter((c) => c.made_by === "seed-tasks").map((c) => c.storyline));
  const wanted = truths.filter((t) => asked(t.storyline) && !seeded.has(t.storyline));
  if (wanted.length === 0) {
    io.log("no case seeded: every storyline asked for already has a seeded case");
    return code;
  }
  let wb: Workbench | null = null;
  let composed: ReturnType<typeof compose> | null = null;
  let host: ReturnType<typeof hostsFor> | null = null;
  try {
    wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, onError: (e) => io.error(`workbench: ${messageOf(e)}`) });
    composed = compose(config, wb);
    const base = composed.deps;
    // what the engine anchored, so a run this command finished is anchored at its last entry once, as `investigate approve` does
    const anchoredAt = new Map<string, number>();
    const deps = { ...base, anchor: (a: Parameters<NonNullable<typeof base.anchor>>[0]) => { base.anchor?.(a); anchoredAt.set(a.case, a.seq); } };
    host = hostsFor(wb, deps, (e) => io.error(`seed-tasks: ${messageOf(e)}`));
    const anchor = (s: CaseSession): void => {
      const head = s.head();
      if (anchoredAt.get(s.id) === head.seq) return;
      try { deps.anchor({ case: s.id, seq: head.seq, hash: head.hash, why: "published" }); } catch (err) { io.error(`the case head could not be anchored: ${messageOf(err)}`); }
    };
    const loopOf = (id: string): string => (isHealthId(id) ? SOURCE_HEALTH_LOOP : SEED_LOOP);
    for (const loop of [...new Set(wanted.map((t) => loopOf(t.storyline)))]) {
      if (deps.loops === undefined || deps.loops.current(loop) === null) {
        io.error(`there is no usable loop ${loop}: ${deps.loops?.problems(loop).join("; ") || "it is not loaded"}`);
        return 1;
      }
    }
    const types = (deps.case_types ?? []).map((t) => t.id);
    for (const truth of wanted) {
      const { task } = truth;
      if (!types.includes(task.case_type)) {
        io.error(`${label(truth.storyline)}: "${task.case_type}" is not a case type${types.length === 0 ? "; none is loaded" : `; one of ${types.join(", ")}`}`);
        code = 1;
        continue;
      }
      const wrong = task.starting.find((o) => !deps.runner.observables.matches(o.type, o.value));
      if (wrong !== undefined) { io.error(`${label(truth.storyline)}: ${wrong.value} is not a ${wrong.type}`); code = 1; continue; }
      const loop = loopOf(truth.storyline);
      const session = wb.createCase({ ...caseInput(truth, opts.marking), objective: SEED_OBJECTIVE }, human, { loop, type: task.case_type });
      recordTruth(config, truth, session, "seed-tasks");
      const engine = host.engine(session.id);
      // the source-health loop's agent stages run on the setup's model; the person sets each to the seed script for this case
      if (loop === SOURCE_HEALTH_LOOP) {
        for (const st of deps.loops!.current(loop)!.pipeline.stages.filter((x) => x.runs === "agent")) engine.setModel(st.id, { provider: "scripted", model: SEED_SCRIPT, effort: null }, human);
      }
      const done = await seedOne(engine, session, ctx, anchor, loop === SOURCE_HEALTH_LOOP);
      if ("product" in done) {
        io.log(`seeded ${session.id} for ${label(truth.storyline)}: product ${done.product} published, known answer set (synthetic)`);
      } else {
        io.error(`${session.id} for ${label(truth.storyline)} stopped at ${done.where}: ${done.why}`);
        code = 1;
      }
    }
    return code;
  } catch (err) {
    if (err instanceof WorkbenchLockedError) {
      io.error(`${err.message}; stop the server or the command that holds it, then try again`);
      return 1;
    }
    throw err;
  } finally {
    try { host?.close(); } catch { /* closed */ }
    try { composed?.close(); } catch { /* the pool is already closed */ }
    try { wb?.close(); } catch (err) { io.error(`closing the workbench failed: ${messageOf(err)}`); }
  }
}
