// The sub-loop stage: runs another loop as a child case, linked both ways, and records what came back in one commit of the parent.
import { withCompartments } from "../../core/compartments";
import type { Json } from "../../core/canonical";
import { canonical } from "../../core/canonical";
import { Refused } from "../../core/refused";
import { depthOf, subloopKey } from "../../core/state";
import type { CaseState, SubloopState } from "../../core/state";
import type { Actor, EntryInput, Product } from "../../core/types";
import type { CaseSession } from "../../core/session";
import type { ChildLink } from "../../core/workbench";
import type { StageEnd, StageRunner } from "../engine";
import type { ResolvedLoop } from "../loops";
import { childRefOf, childWaitReason, fanItems, inputsOf, notTheChild, outputHash, outputsOf, returnsOf } from "../subloop";
import type { ChildCases, FanItem } from "../subloop";
import type { SubloopSpec } from "../manifests";
import type { StageEnv } from "../engine";

const ENGINE: Actor = { kind: "system", id: "engine" };
export const NO_CHILDREN = "this workbench cannot run a sub-loop here";
const firstLine = (err: unknown): string => (err instanceof Error ? err.message : String(err)).split("\n")[0]!.slice(0, 300);

/** Whether the run this stage was started in may no longer start anything: paused by a person or a stop, finished, or another run. */
const halted = (s: Readonly<CaseState>, run: string | null): boolean => s.run.id !== run || s.run.status === "paused" || s.run.status === "finished";

/** What a recorded finish gives the stage: a pass, or a fail with the child's reason when the child was stopped. */
function endOf(rec: SubloopState, reason: string | null): StageEnd {
  const f = rec.finished!;
  const output: Json = { child: rec.child, child_run: f.child_run, outcome: f.outcome, output_hash: f.output_hash, cards: [...f.cards] };
  if (f.outcome !== "stopped") return { kind: "finished", outcome: "pass", draft_hash: null, output, reason: null };
  return { kind: "finished", outcome: "fail", draft_hash: null, output, reason: `child ${rec.child} was stopped${reason === null || reason === "" ? "" : `: ${reason}`}` };
}

/**
 * A stage that runs a loop. Reads the record first: a finished child's result is returned as recorded, and nothing is written. Otherwise, within the caps,
 * it finds the child a stopped process already made for this link or makes one, records subloop.started, drives the child, and when the child has finished
 * records subloop.finished with the cards and proposals that came back, in one commit. A child that waits for a person makes the stage wait on it.
 * It never passes a gate, in the parent or the child.
 */
export const subloopRunner: StageRunner = async (env) => {
  const { session, deps, stage, attempt } = env;
  const spec = stage.subloop ?? null;
  if (spec === null) return { kind: "stalled", reason: `${stage.title} names no loop to run` };
  if (spec.collect !== undefined) return collectStage(env, spec);
  if (spec.edge === "async") return asyncStage(env, spec);
  const children = deps.children;
  if (children === undefined) return { kind: "stalled", reason: NO_CHILDREN };
  const s0 = session.state;
  const run = s0.run.id;
  if (run === null) return { kind: "stalled", reason: `${stage.title} runs only inside a run` };
  const key = subloopKey(run, stage.id, attempt);
  const recorded = (s: Readonly<CaseState>): SubloopState | null => (Object.hasOwn(s.loop.children, key) ? s.loop.children[key]! : null);
  const readOf = (rec: SubloopState): ReturnType<ChildCases["read"]> => children.read(childRefOf(session.id, rec));

  let rec = recorded(s0);
  // what was recorded stands, whether or not the child is loaded here now
  if (rec?.finished != null) return endOf(rec, readOf(rec)?.stop_reason ?? null);

  // the version of the child's loop this run runs: the one the run's lock names for this stage (the current one only for a run with no lock)
  const named = rec?.loop_hash ?? deps.lock?.subloops.find((x) => x.stage === stage.id && x.loop === spec.loop)?.hash ?? null;
  const loop: ResolvedLoop | string | null = deps.loops === undefined ? null : named === null ? deps.loops.current(spec.loop) : deps.loops.atHash(spec.loop, named);
  if (loop === null || typeof loop === "string") {
    const why = typeof loop === "string" ? loop : deps.loops?.problems(spec.loop)[0];
    return { kind: "stalled", reason: `${stage.title}: the loop "${spec.loop}" is not usable here${why === undefined ? "" : `: ${why}`}` };
  }

  if (rec === null) {
    const { max_depth, max_children } = deps.config.loops;
    const depth = depthOf(s0) + 1;
    if (depth > max_depth) return { kind: "stalled", reason: `sub-loop depth cap of ${max_depth} reached` };
    if (s0.loop.child_count >= max_children) return { kind: "stalled", reason: `this case has started ${max_children} sub-loops, the cap` };
    let made: ReturnType<typeof inputsOf>;
    try {
      made = inputsOf(s0, spec, loop.manifest.inputs, session.head().hash);
    } catch (err) {
      if (err instanceof Refused) return { kind: "stalled", reason: `${stage.title}: ${err.message}` };
      throw err;
    }
    // the floor is the parent's case marking; the child's own marking is at least it and at least each card it is given
    const link: ChildLink = { parent: session.id, run, stage: stage.id, attempt, loop: spec.loop, input_hash: made.input_hash, depth, floor: s0.meta!.marking, ...withCompartments(made.case.compartments ?? []) };
    if (halted(s0, run)) return { kind: "stopped" };
    // a child a stopped process made for this very link, and the parent never recorded, is adopted: never a second one
    const child = children.find(link) ?? children.create(made.case, link, made.cards);
    session.commit((s) => {
      if (s.run.id !== run || s.run.status === "finished" || recorded(s) !== null) return [];
      return [{
        type: "subloop.started", actor: ENGINE, run, stage: stage.id,
        payload: { stage: stage.id, attempt, child: child.id, loop: spec.loop, loop_hash: loop.pipeline.hash, input_hash: made.input_hash, inputs: session.blobs.put(canonical(made.inputs as Json)), depth, origin: child.origin },
      }];
    });
    rec = recorded(session.state);
    if (rec === null) return { kind: "stopped" };
  }

  const ref = childRefOf(session.id, rec);
  const child = rec.child;
  const before = children.read(ref);
  if (before === null) return { kind: "waiting_child", child, reason: notTheChild(ref) };
  if (before.state.run.status !== "finished") {
    if (halted(session.state, run)) return { kind: "stopped" };
    try {
      await children.drive(ref, { loop });
    } catch (err) {
      return { kind: "waiting_child", child, reason: `it could not be carried on: ${firstLine(err)}` };
    }
  }
  const view = children.read(ref);
  if (view === null) return { kind: "waiting_child", child, reason: notTheChild(ref) };
  const { state: cs, head } = view;
  // the child runs the version this run's record names, or what it gives back is not what this run's lock describes
  const ran = cs.loop.bound?.hash ?? null;
  if (cs.run.status !== "none" && ran !== rec.loop_hash) {
    return { kind: "stalled", reason: `${stage.title}: child ${child} runs version ${(ran ?? "none").slice(0, 12)} of loop "${spec.loop}"; this run's lock names ${rec.loop_hash.slice(0, 12)}` };
  }
  if (cs.run.status !== "finished" || cs.run.id === null) return { kind: "waiting_child", child, reason: childWaitReason(cs) };

  const outcome = cs.run.outcome ?? "stopped";
  // the outputs the child's version declares, not the current version's
  const outputs = outcome === "stopped" ? {} : outputsOf(cs, loop.manifest.outputs);
  const output_hash = outputHash(outputs);
  const childRun = cs.run.id;
  session.commit((s, ids) => {
    const open = recorded(s);
    if (s.run.id !== run || s.run.status === "finished" || open === null || open.finished !== null) return [];
    const back = outcome === "stopped" ? { entries: [] as EntryInput[], cards: [] as string[] }
      : returnsOf(outputs, spec, { case: child, loop: spec.loop, run: childRun, head: head.hash, compartments: cs.meta?.compartments }, ids);
    const finished: EntryInput = {
      type: "subloop.finished", actor: ENGINE, run, stage: stage.id,
      payload: { stage: stage.id, attempt, child, child_run: childRun, head: { seq: head.seq, hash: head.hash }, outcome, output_hash, output: session.blobs.put(canonical(outputs as Json)), cards: back.cards },
    };
    return [finished, ...back.entries.map((e) => ({ ...e, run, stage: stage.id }))];
  });
  const done = recorded(session.state);
  if (done?.finished == null) return { kind: "stopped" };
  return endOf(done, view.stop_reason ?? null);
};

/** The product this case was handed (`handoff.received`'s delivered blob), or null when it was handed none or it cannot be read. */
function deliveredOf(session: CaseSession): Product | null {
  const ref = session.state.handoffs?.received?.delivered;
  if (ref === undefined) return null;
  try {
    return JSON.parse(new TextDecoder().decode(session.blobs.get(ref.blob))) as Product;
  } catch {
    return null;
  }
}

const slotted = (s: Readonly<CaseState>, run: string, stage: string): SubloopState[] =>
  Object.values(s.loop.children).filter((c) => c.run === run && c.stage === stage && c.slot !== undefined);

/**
 * An async stage (slice 19): starts a child for each item of its fan-out (one child with none), up to the stage's cap, drives each as far as it goes without
 * a person, and passes at once without waiting. Each child is a slot of this stage's attempt; one a stopped process made for its link is adopted, never
 * duplicated. The items past the cap are not started: the stage's output says how many were offered, started and capped. Never passes a gate.
 */
async function asyncStage(env: StageEnv, spec: SubloopSpec): Promise<StageEnd> {
  const { session, deps, stage, attempt } = env;
  const children = deps.children;
  if (children === undefined) return { kind: "stalled", reason: NO_CHILDREN };
  const run = session.state.run.id;
  if (run === null) return { kind: "stalled", reason: `${stage.title} runs only inside a run` };
  const keyOf = (slot: number): string => subloopKey(run, stage.id, attempt, slot);
  const have = (s: Readonly<CaseState>, slot: number): SubloopState | null => (Object.hasOwn(s.loop.children, keyOf(slot)) ? s.loop.children[keyOf(slot)]! : null);

  // the version of the loop this run runs, as the lock names it (the version an earlier slot recorded, when there is one)
  const named = have(session.state, 0)?.loop_hash ?? deps.lock?.subloops.find((x) => x.stage === stage.id && x.loop === spec.loop)?.hash ?? null;
  const loop: ResolvedLoop | string | null = deps.loops === undefined ? null : named === null ? deps.loops.current(spec.loop) : deps.loops.atHash(spec.loop, named);
  if (loop === null || typeof loop === "string") {
    const why = typeof loop === "string" ? loop : deps.loops?.problems(spec.loop)[0];
    return { kind: "stalled", reason: `${stage.title}: the loop "${spec.loop}" is not usable here${why === undefined ? "" : `: ${why}`}` };
  }
  let items: (FanItem | null)[] = [null];
  let capped = 0;
  let offered = 1;
  if (spec.fan_out !== undefined) {
    try {
      const f = fanItems(session.state, spec, deliveredOf(session), session.blobs);
      items = f.items;
      capped = f.capped.length;
      offered = f.offered;
    } catch (err) {
      if (err instanceof Refused) return { kind: "stalled", reason: `${stage.title}: ${err.message}` };
      throw err;
    }
  }
  const { max_depth } = deps.config.loops;
  const depth = depthOf(session.state) + 1;
  if (items.length > 0 && depth > max_depth) return { kind: "stalled", reason: `sub-loop depth cap of ${max_depth} reached` };

  for (const [slot, item] of items.entries()) {
    if (have(session.state, slot) !== null) continue;
    const s0 = session.state;
    let made: ReturnType<typeof inputsOf>;
    try {
      made = inputsOf(s0, spec, loop.manifest.inputs, session.head().hash, item);
    } catch (err) {
      if (err instanceof Refused) return { kind: "stalled", reason: `${stage.title}: ${err.message}` };
      throw err;
    }
    if (halted(session.state, run)) return { kind: "stopped" };
    const link: ChildLink = { parent: session.id, run, stage: stage.id, attempt, loop: spec.loop, input_hash: made.input_hash, depth, floor: s0.meta!.marking, ...withCompartments(made.case.compartments ?? []) };
    const child = children.find(link) ?? children.create(made.case, link, made.cards);
    session.commit((s) => {
      if (s.run.id !== run || s.run.status === "finished" || have(s, slot) !== null) return [];
      return [{
        type: "subloop.started", actor: ENGINE, run, stage: stage.id,
        payload: { stage: stage.id, attempt, child: child.id, loop: spec.loop, loop_hash: loop.pipeline.hash, input_hash: made.input_hash, inputs: session.blobs.put(canonical(made.inputs as Json)), depth, origin: child.origin, slot },
      }];
    });
    if (have(session.state, slot) === null) return { kind: "stopped" };
  }
  // each child as far as it goes without a person; one that cannot be carried on now is carried on by the collect stage
  const started: string[] = [];
  for (const slot of items.keys()) {
    const rec = have(session.state, slot)!;
    started.push(rec.child);
    const ref = childRefOf(session.id, rec);
    const view = children.read(ref);
    if (view === null || view.state.run.status === "finished") continue;
    if (halted(session.state, run)) return { kind: "stopped" };
    try {
      await children.drive(ref, { loop });
    } catch { /* the collect stage looks again */ }
  }
  const output: Json = { edge: "async", offered, started: items.length, capped, children: started };
  return { kind: "finished", outcome: "pass", draft_hash: null, output, reason: null };
}

/** What a collect stage returns: the first stopped child's failure, or a pass with every child's record. */
function endOfAll(recs: SubloopState[], reasonOf: (rec: SubloopState) => string | null): StageEnd {
  const ends = recs.map((r) => endOf(r, reasonOf(r)));
  const failed = ends.find((e) => e.kind === "finished" && e.outcome === "fail");
  const output: Json = { children: ends.map((e) => (e.kind === "finished" ? e.output : null)) };
  if (failed !== undefined && failed.kind === "finished") return { kind: "finished", outcome: "fail", draft_hash: null, output, reason: failed.reason };
  return { kind: "finished", outcome: "pass", draft_hash: null, output, reason: null };
}

/**
 * A collect stage (slice 19): holds on the children an async stage of this run started, one at a time in slot order (the engine's child hold), and when
 * every one has ended records each `subloop.finished`, with its slot and the cards `returns` says, in one commit. A child that was stopped fails the stage with its
 * reason, as a stopped child of a plain sub-loop stage does. Run again after it finished, it returns what was recorded and writes nothing.
 */
async function collectStage(env: StageEnv, spec: SubloopSpec): Promise<StageEnd> {
  const { session, deps, stage } = env;
  const children = deps.children;
  if (children === undefined) return { kind: "stalled", reason: NO_CHILDREN };
  const run = session.state.run.id;
  if (run === null) return { kind: "stalled", reason: `${stage.title} runs only inside a run` };
  const source = spec.collect!;
  const recsOf = (s: Readonly<CaseState>): SubloopState[] => {
    const all = slotted(s, run, source);
    const latest = Math.max(0, ...all.map((c) => c.attempt));
    return all.filter((c) => c.attempt === latest).sort((a, b) => a.slot! - b.slot!);
  };
  const readOf = (rec: SubloopState): ReturnType<ChildCases["read"]> => children.read(childRefOf(session.id, rec));
  const reasonOf = (rec: SubloopState): string | null => readOf(rec)?.stop_reason ?? null;
  let recs = recsOf(session.state);
  if (recs.length === 0) return { kind: "finished", outcome: "pass", draft_hash: null, output: { children: [] }, reason: null };
  if (recs.every((r) => r.finished !== null)) return endOfAll(recs, reasonOf);

  const views = new Map<string, NonNullable<ReturnType<ChildCases["read"]>>>();
  const loops = new Map<string, ResolvedLoop>();
  for (const rec of recs) {
    if (rec.finished !== null) continue;
    const loop = deps.loops === undefined ? null : deps.loops.atHash(rec.loop, rec.loop_hash);
    if (loop === null || typeof loop === "string") {
      return { kind: "stalled", reason: `${stage.title}: the loop "${rec.loop}" is not usable here${typeof loop === "string" ? `: ${loop}` : ""}` };
    }
    loops.set(rec.key, loop);
    const ref = childRefOf(session.id, rec);
    const before = children.read(ref);
    if (before === null) return { kind: "waiting_child", child: rec.child, reason: notTheChild(ref) };
    if (before.state.run.status !== "finished") {
      if (halted(session.state, run)) return { kind: "stopped" };
      try {
        await children.drive(ref, { loop });
      } catch (err) {
        return { kind: "waiting_child", child: rec.child, reason: `it could not be carried on: ${firstLine(err)}` };
      }
    }
    const view = children.read(ref);
    if (view === null) return { kind: "waiting_child", child: rec.child, reason: notTheChild(ref) };
    const ran = view.state.loop.bound?.hash ?? null;
    if (view.state.run.status !== "none" && ran !== rec.loop_hash) {
      return { kind: "stalled", reason: `${stage.title}: child ${rec.child} runs version ${(ran ?? "none").slice(0, 12)} of loop "${rec.loop}"; this run's lock names ${rec.loop_hash.slice(0, 12)}` };
    }
    if (view.state.run.status !== "finished" || view.state.run.id === null) return { kind: "waiting_child", child: rec.child, reason: childWaitReason(view.state) };
    views.set(rec.key, view);
  }
  session.commit((s, ids) => {
    if (s.run.id !== run || s.run.status === "finished") return [];
    const out: EntryInput[] = [];
    for (const rec of recsOf(s)) {
      const view = views.get(rec.key);
      const open = Object.hasOwn(s.loop.children, rec.key) ? s.loop.children[rec.key]! : null;
      if (view === undefined || open === null || open.finished !== null) continue;
      const cs = view.state;
      const outcome = cs.run.outcome ?? "stopped";
      const outputs = outcome === "stopped" ? {} : outputsOf(cs, loops.get(rec.key)!.manifest.outputs);
      const back = outcome === "stopped" ? { entries: [] as EntryInput[], cards: [] as string[] }
        : returnsOf(outputs, spec, { case: rec.child, loop: rec.loop, run: cs.run.id!, head: view.head.hash, compartments: cs.meta?.compartments }, ids);
      out.push({
        type: "subloop.finished", actor: ENGINE, run, stage: stage.id,
        payload: {
          stage: rec.stage, attempt: rec.attempt, child: rec.child, child_run: cs.run.id!, head: { seq: view.head.seq, hash: view.head.hash }, outcome,
          output_hash: outputHash(outputs), output: session.blobs.put(canonical(outputs as Json)), cards: back.cards, slot: rec.slot!,
        },
      }, ...back.entries.map((e) => ({ ...e, run, stage: stage.id })));
    }
    return out;
  });
  recs = recsOf(session.state);
  if (!recs.every((r) => r.finished !== null)) return { kind: "stopped" };
  return endOfAll(recs, reasonOf);
}
