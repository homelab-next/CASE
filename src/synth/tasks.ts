// `bun run synth tasks`: a case for each storyline's public task, made by the person, its ground truth beside the cases folder. It starts no run.
// pivot v0.4.0's source-health truths (<synth>/truth/source-health-<k>.json) are tasks too, labelled health-<k>, on the loop source-health.
// The truth is written to <data>/synth-truth/<case>/ground-truth.json, never into a case's own folder: a case's folder is packed whole when the
// case is unloaded, and a known answer's source must not travel in a case file.
import { simOptions } from "./clock";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readGroundTruth } from "pivot/synth/truth";
import type { GroundTruth } from "pivot/synth/truth";
import { compose } from "../cli/compose";
import { hostsFor } from "../cli/improve";
import type { CaseSession } from "../core/session";
import { isObj } from "../core/state/guards";
import type { Marking } from "../core/types";
import { Workbench } from "../core/workbench";
import type { NewCase } from "../core/workbench";
import type { Config } from "../modules/config";
import { labelOf, storyLabels, SYNTHETIC_PREFIX } from "./setup";
import type { SynthContext } from "./setup";

export type { SynthContext } from "./setup";

export interface TruthFile extends GroundTruth { case: string; origin: string; made_by: "tasks" | "seed-tasks" | "trigger" }
export interface TruthIndex { format: 1; cases: { storyline: string; case: string; origin: string; made_by: "tasks" | "seed-tasks" | "trigger" }[] }

/** The folder beside the cases that holds each synthetic case's ground truth: `<data>/synth-truth/`. Named here only, where it is read. */
export const TRUTH_DIR = "synth-truth";

const MADE_BY = ["tasks", "seed-tasks", "trigger"];
/** The loop a source-health task's case is for (the overlay's `synth/root/loops/source-health.yaml`). */
export const SOURCE_HEALTH_LOOP = "source-health";
const HEALTH_ID = /^source-health-([1-9][0-9]*)$/;

/** True for the id of a source-health truth (source-health-<k>). */
export const isHealthId = (id: string): boolean => HEALTH_ID.test(id);

/** The id of a queue item: a triage truth's id, public like the item's task; it is its own label. */
const ITEM_ID = /^q-\d{8}-\d{4}$/;

/** The ids of a cti setup's four rollup truths (PATH v0.14.0): the files <synth>/truth/intel-<kind>.json. An id says only what kind of rollup it is, which its public task says too, so it is its own label. */
const CTI_ID = /^intel-(actor|cve|nation|window)$/;
export const isCtiId = (id: string): boolean => CTI_ID.test(id);
/** The ids of the setup's rollup truths; none for a setup not built with cti. */
export function ctiIds(dir: string, setup: Pick<SynthContext["setup"], "params">): string[] {
  if (setup.params.cti !== true) return [];
  return ["actor", "cve", "nation", "window"].map((k) => `intel-${k}`).filter((id) => existsSync(join(dir, "truth", `${id}.json`)));
}

/** The label of a truth by id: a storyline's story-<n>, a source-health week's health-<k> (a week's number says nothing of what it holds), a queue item's own id. */
export function truthLabel(setup: Pick<SynthContext["setup"], "params" | "storylines" | "left_out">, id: string): string {
  if (ITEM_ID.test(id) || CTI_ID.test(id)) return id;
  const m = HEALTH_ID.exec(id);
  return m === null ? labelOf(setup, id) : `health-${m[1]}`;
}

/** The ids of the setup's source-health truths, in week order: the files <synth>/truth/source-health-<k>.json. None in a setup from before product parts. */
export function healthIds(dir: string): string[] {
  const folder = join(dir, "truth");
  if (!existsSync(folder)) return [];
  return readdirSync(folder).map((f) => (f.endsWith(".json") ? f.slice(0, -5) : "")).filter(isHealthId)
    .sort((a, b) => Number(HEALTH_ID.exec(a)![1]) - Number(HEALTH_ID.exec(b)![1]));
}

/**
 * The truth ids that `only` names by label, of the storylines the setup placed and its source-health weeks; or the sentence that refuses it.
 * Only a label is taken: an id is refused in the sentence an unknown label gets, so no output but `show --reveal` says which ids a setup holds.
 */
export function onlyTruths(ctx: Pick<SynthContext, "dir" | "setup">, only: string[] | null): { ids: string[] | null } | { error: string } {
  const rest = (): string[] => [...healthIds(ctx.dir), ...ctiIds(ctx.dir, ctx.setup)];
  if (only === null) return { ids: null };
  const labels = storyLabels(ctx.setup);
  const placed = ctx.setup.storylines.map((s) => ({ id: s.id, label: labels.get(s.id)! })).sort((a, b) => Number(a.label.slice(6)) - Number(b.label.slice(6)));
  const all = [...placed, ...rest().map((id) => ({ id, label: truthLabel(ctx.setup, id) }))];
  const unknown = only.filter((l) => !all.some((p) => p.label === l));
  if (unknown.length > 0) return { error: `no storyline ${unknown.join(", ")} in this setup; name one by its label: ${all.map((p) => p.label).join(", ")}` };
  return { ids: all.filter((p) => only.includes(p.label)).map((p) => p.id) };
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** `<data>/synth-truth/<case>/ground-truth.json`. */
export function truthPath(config: Config, id: string): string {
  return join(config.data_dir, TRUTH_DIR, id, "ground-truth.json");
}

const indexPath = (config: Config): string => join(config.data_dir, TRUTH_DIR, "index.json");

const isRow = (x: unknown): x is TruthIndex["cases"][number] =>
  isObj(x) && typeof x.storyline === "string" && typeof x.case === "string" && typeof x.origin === "string" && MADE_BY.includes(x.made_by as string);

/** The index of the cases a setup's truth was written for: `<data>/synth-truth/index.json`; empty when there is none. A file that is not one is an error that names it. */
export function readIndex(config: Config): TruthIndex {
  const file = indexPath(config);
  if (!existsSync(file)) return { format: 1, cases: [] };
  let parsed: unknown;
  try { parsed = JSON.parse(readFileSync(file, "utf8")); } catch { parsed = null; }
  if (!isObj(parsed) || parsed.format !== 1 || !Array.isArray(parsed.cases) || !parsed.cases.every(isRow)) throw new Error(`${file} is not an index of synthetic cases`);
  return { format: 1, cases: parsed.cases };
}

/** Writes `text` to `file` through a temporary file beside it and a rename, so a reader sees the old file or the new one. */
function writeWhole(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

/** Writes the truth beside the case and adds it to the index (a temporary file, then a rename). Shared with seed-tasks. */
export function recordTruth(config: Config, truth: GroundTruth, session: CaseSession, made_by: TruthFile["made_by"]): void {
  const origin = session.entries(0, 1)[0]!.hash;
  const file: TruthFile = { ...truth, case: session.id, origin, made_by };
  writeWhole(truthPath(config, session.id), `${JSON.stringify(file, null, 2)}\n`);
  const index = readIndex(config);
  const cases = [...index.cases.filter((c) => c.case !== session.id), { storyline: truth.storyline, case: session.id, origin, made_by }];
  writeWhole(indexPath(config), `${JSON.stringify({ format: 1, cases }, null, 2)}\n`);
}

/** The objective every synthetic case carries, the overlay's `synth/root/context/synth-objective.yaml`: the checks ask that a product state one. It names no verdict and no storyline. */
export const SYNTH_OBJECTIVE = "synth-objective";

/**
 * The case input of a storyline's task, as both forms make it, with the setup's objective. Every agent of the case is told its title, question
 * and why, so none of them names the storyline: its id (phish-chain, smart-tv) or its title would say what the case will be found to be.
 */
export function caseInput(truth: GroundTruth, marking: Marking): NewCase {
  const { task } = truth;
  return {
    title: SYNTHETIC_PREFIX + task.title, asked: task.question, why: `synthetic task, seed ${truth.seed}`,
    starting: task.starting.map((o) => ({ type: o.type, value: o.value })), window: { from: task.window.from, to: task.window.to }, objective: SYNTH_OBJECTIVE, marking,
  };
}

/**
 * The ground truths of the setup's storylines by id, each `<synth>/truth/<id>.json`, then its source-health weeks', each
 * `<synth>/truth/source-health-<k>.json` (of kind source-health); a file that is not one is in `bad`, with what is wrong with it. Shared with seed-tasks.
 */
export function readTruths(ctx: Pick<SynthContext, "dir" | "setup">): { truths: GroundTruth[]; bad: { storyline: string; why: string; file: string }[] } {
  const truths: GroundTruth[] = [];
  const bad: { storyline: string; why: string; file: string }[] = [];
  const ids = [...ctx.setup.storylines.map((s) => s.id).sort(byText), ...healthIds(ctx.dir), ...ctiIds(ctx.dir, ctx.setup)];
  for (const id of ids) {
    const file = join(ctx.dir, "truth", `${id}.json`);
    let bytes: Uint8Array;
    try { bytes = readFileSync(file); } catch { bad.push({ storyline: id, why: "cannot be read", file }); continue; }
    const truth = readGroundTruth(bytes);
    if (truth === null || truth.storyline !== id || isHealthId(id) !== (truth.kind === "source-health")) { bad.push({ storyline: id, why: "is not a ground truth", file }); continue; }
    truths.push(truth);
  }
  return { truths, bad };
}

/** The line that names a truth file that is not one, by the storyline's label: the file's name is the storyline's id, so only show --reveal prints it. Shared with seed-tasks. */
export function badLine(setup: SynthContext["setup"], b: { storyline: string; why: string }): string {
  return `${truthLabel(setup, b.storyline)}: its truth file ${b.why}; synth show --reveal names the file`;
}

/** Starts a case's run as the person and carries it to where it first waits, as a line a command prints. */
export async function startRun(host: ReturnType<typeof hostsFor>, session: CaseSession, human: SynthContext["human"]): Promise<string> {
  const engine = host.engine(session.id);
  engine.start(human);
  const run = await engine.advance();
  return `${session.id} started: ${run.status}${run.waiting === null ? "" : ` waiting=${run.waiting}`}`;
}

/**
 * `opts.only` names storylines by their labels (story-1, ..., health-1, ..., intel-actor, ...), as every output but show --reveal does. `loop` (CTI flow, task 6b) is the loop of each case made (a source-health week keeps its own),
 * so that two loops can be measured on one task; `start` starts each case made.
 */
export async function synthTasks(ctx: SynthContext, opts: { only: string[] | null; marking: Marking; loop?: string | null; start?: boolean }): Promise<number> {
  const { config, io, human } = ctx;
  const only = onlyTruths(ctx, opts.only);
  if ("error" in only) { io.error(only.error); return 1; }
  const asked = (id: string): boolean => only.ids === null || only.ids.includes(id);
  const label = (id: string): string => truthLabel(ctx.setup, id);
  const { truths, bad } = readTruths(ctx);
  let code = 0;
  for (const b of bad.filter((x) => asked(x.storyline))) { io.error(badLine(ctx.setup, b)); code = 1; }
  const made = new Set(readIndex(config).cases.filter((c) => c.made_by === "tasks").map((c) => c.storyline));
  const wanted = truths.filter((t) => asked(t.storyline) && !made.has(t.storyline));
  let count = 0;
  if (wanted.length > 0) {
    const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, ...simOptions(config), onError: (e) => io.error(`workbench: ${e instanceof Error ? e.message : String(e)}`) });
    try {
      const composed = compose(config, wb);
      const host = opts.start === true ? hostsFor(wb, composed.deps, (e) => io.error(`tasks: ${e instanceof Error ? e.message : String(e)}`)) : null;
      try {
        const deps = composed.deps;
        const loop = opts.loop ?? null;
        if (loop !== null && (deps.loops === undefined || deps.loops.current(loop) === null)) {
          io.error(`there is no usable loop ${loop}: ${deps.loops?.problems(loop).join("; ") || "it is not loaded"}`);
          return 1;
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
          // a source-health week is for its own loop, which starts from nothing; a storyline's case takes the default loop
          const health = isHealthId(truth.storyline);
          if (health && (deps.loops === undefined || deps.loops.current(SOURCE_HEALTH_LOOP) === null)) {
            io.error(`${label(truth.storyline)}: there is no usable loop ${SOURCE_HEALTH_LOOP}: ${deps.loops?.problems(SOURCE_HEALTH_LOOP).join("; ") || "it is not loaded"}`);
            code = 1;
            continue;
          }
          const session = wb.createCase(caseInput(truth, opts.marking), human, { ...(health ? { default_loop: SOURCE_HEALTH_LOOP } : loop === null ? { default_loop: config.loops.default } : { loop }), type: task.case_type });
          recordTruth(config, truth, session, "tasks");
          count++;
          io.log(`${session.id} ${label(truth.storyline)} (${task.case_type}): ${task.question}`);
          if (host !== null) io.log(await startRun(host, session, human));
        }
      } finally {
        host?.close();
        composed.close();
      }
    } finally {
      wb.close();
    }
  }
  if (count === 0) io.log("no case made: every storyline asked for already has a task case");
  const cfg = config.path ?? "<synth>/config.yaml";
  io.log("next:");
  io.log(`  bun run serve --config ${cfg}`);
  io.log(`  bun run synth answer <case> --config ${cfg}   (once the case is published)`);
  return code;
}
