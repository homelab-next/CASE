// The triage queue of a stack setup (slice 18): what is public of it, and `bun run synth triage`. The queue is PATH's: <synth>/truth/triage/queue.json
// (an index) and one truth file per item. Two readers, kept apart: the public one (item ids, and each item's task) is what the build's seed script and
// `synth triage` start from; the other (an item's disposition) is `seed-tasks --triage`'s alone, which stratifies the improve material by it and
// prints counts only. The queue's cases are made in time order and never chosen by what is true of them.
import { Database } from "bun:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readGroundTruth } from "pivot/synth/truth";
import type { GroundTruth, PublicTask } from "pivot/synth/truth";
import { isObj } from "../core/state/guards";
import type { Marking } from "../core/types";
import { DISPOSITIONS } from "../core/triage";
import type { Disposition } from "../core/triage";
import { withWorkbench } from "./workbench";
import type { SynthContext } from "./setup";
import { caseInput, readIndex, recordTruth, startRun } from "./tasks";

/** The loop and the case type of the queue's cases (the stack layout's overlay). */
export const TRIAGE_LOOP = "intake-triage";
export const TRIAGE_TYPE = "alert-triage";
/** Said by every form of the queue in a setup that is not of the stack layout. */
export const NOT_STACK = "the triage queue is the stack layout's; this setup is generic";
/** How many items `synth triage` makes cases for when no count is given. */
export const TRIAGE_DEFAULT = 24;

/** `<synth>/truth/triage`: the queue's truths and its index, written only for the stack layout. */
export const triageDir = (dir: string): string => join(dir, "truth", "triage");

/** The index's items as parsed, in its order (by first alert, then id); empty when the setup has no queue. Throws an Error naming the file when it is not an index. */
function indexOf(dir: string): Record<string, unknown>[] {
  const file = join(triageDir(dir), "queue.json");
  if (!existsSync(file)) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(readFileSync(file, "utf8")); } catch { parsed = null; }
  if (!isObj(parsed) || parsed.format !== 1 || !Array.isArray(parsed.items) || !parsed.items.every((i) => isObj(i) && typeof i.item === "string")) {
    throw new Error(`${file} is not an index of the triage queue`);
  }
  return parsed.items as Record<string, unknown>[];
}

/** The queue's item ids, in the index's order; nothing else of the index is taken. */
export const queueItems = (dir: string): string[] => indexOf(dir).map((i) => i.item as string);

/** An item's triage truth, or the sentence that says it is not one. */
export function readTriageTruth(dir: string, item: string): GroundTruth | string {
  const file = join(triageDir(dir), `${item}.json`);
  const truth = existsSync(file) ? readGroundTruth(readFileSync(file)) : null;
  return truth === null || truth.kind !== "triage" || truth.storyline !== item ? `${file} is not the triage truth of ${item}` : truth;
}

/** The public task of every queue item, in the index's order. Throws an Error with the sentence when a truth file is not a triage truth of its item. */
export function queueTasks(dir: string): PublicTask[] {
  return queueItems(dir).map((item) => {
    const truth = readTriageTruth(dir, item);
    if (typeof truth === "string") throw new Error(truth);
    return truth.task;
  });
}

/** Each item's disposition, from the index: only `seed-tasks --triage` reads them, to stratify the improve material. */
export function queueDispositions(dir: string): Map<string, Disposition> {
  return new Map(indexOf(dir).map((i): [string, Disposition] => {
    if (!(DISPOSITIONS as readonly unknown[]).includes(i.disposition)) throw new Error(`the index of the triage queue gives item ${String(i.item)} no disposition`);
    return [i.item as string, i.disposition as Disposition];
  }));
}

/** The queue's item ids of a stack setup, or the sentence that says why there are none to give. */
export function queueOf(ctx: Pick<SynthContext, "dir" | "setup">): string[] | string {
  if (ctx.setup.params.layout !== "stack") return NOT_STACK;
  let ids: string[];
  try { ids = queueItems(ctx.dir); } catch (err) { return (err as Error).message; }
  return ids.length === 0 ? "this setup has no triage queue (it was built before slice 18; rebuild it)" : ids;
}

/**
 * `bun run synth triage [--all | --count N | --only q-..,q-..] [--loop ID] [--start] [--marking M]`: a case on the loop intake-triage (or the one named) for each of the first N queue items by time that has none
 * yet (default 24), with the item's public title, question, starting values and window; its truth beside it. It takes items in time order and reads
 * no disposition: which item is which is the person's to find out, by working it.
 */
export async function synthTriage(ctx: SynthContext, opts: { count: number | "all" | null; marking: Marking; loop?: string | null; only?: string[] | null; start?: boolean }): Promise<number> {
  const { config, io, human, dir } = ctx;
  const items = queueOf(ctx);
  if (typeof items === "string") { io.error(items); return 1; }
  const n = opts.count === "all" ? items.length : (opts.count ?? TRIAGE_DEFAULT);
  if (!Number.isInteger(n) || n < 1) { io.error("--count is a whole number of 1 or more"); return 1; }
  const made = new Set(readIndex(config).cases.filter((c) => c.made_by === "tasks").map((c) => c.storyline));
  // CTI flow, task 6b: items named by id instead of the first N, the loop of the cases, and their start: two loops are measured on the same items
  const loop = opts.loop ?? TRIAGE_LOOP;
  const named = opts.only ?? null;
  const unknown = (named ?? []).filter((i) => !items.includes(i));
  if (unknown.length > 0) { io.error(`no queue item ${unknown.join(", ")} in this setup`); return 1; }
  const wanted = (named === null ? items.slice(0, n) : items.filter((i) => named.includes(i))).filter((item) => !made.has(item));
  const ids: string[] = [];
  let code = 0;
  if (wanted.length > 0) {
    code = await withWorkbench(ctx, "triage", async (wb, host, deps) => {
      if (deps.loops === undefined || deps.loops.current(loop) === null) {
        io.error(`there is no usable loop ${loop}: ${deps.loops?.problems(loop).join("; ") || "it is not loaded"}`);
        return 1;
      }
      if (!(deps.case_types ?? []).some((t) => t.id === TRIAGE_TYPE)) { io.error(`"${TRIAGE_TYPE}" is not a case type; this setup was built before slice 18 (rebuild it)`); return 1; }
      let bad = 0;
      for (const item of wanted) {
        const truth = readTriageTruth(dir, item);
        if (typeof truth === "string") { io.error(truth); bad = 1; continue; }
        const wrong = truth.task.starting.find((o) => !deps.runner.observables.matches(o.type, o.value));
        if (wrong !== undefined) { io.error(`${item}: ${wrong.value} is not a ${wrong.type}`); bad = 1; continue; }
        const session = wb.createCase(caseInput(truth, opts.marking), human, { loop, type: truth.task.case_type });
        recordTruth(config, truth, session, "tasks");
        ids.push(session.id);
        if (opts.start === true) io.log(await startRun(host, session, human));
      }
      return bad;
    });
  }
  io.log(ids.length === 0 ? `made 0 triage cases of ${items.length} queue items` : `made ${ids.length} triage cases (${ids[0]}${ids.length > 1 ? ` … ${ids.at(-1)}` : ""}) of ${items.length} queue items`);
  return code;
}

/** What `synth show` says of a queue, public facts only: how many items and alerts, and how many alerts each rule raised. Null when the setup has no queue. */
export interface QueueFacts { items: number; alerts: number; rules: { rule: string; alerts: number }[] }

/** Reads the item ids and alert ids of the index (public), and the lake's rule of each alert; nothing of what is true of an item. */
export function queueFacts(dir: string): QueueFacts | null {
  const items = indexOf(dir);
  if (items.length === 0) return null;
  const ids = items.flatMap((i) => (Array.isArray(i.alerts) ? (i.alerts as unknown[]).filter((a): a is string => typeof a === "string") : []));
  const db = new Database(join(dir, "lake.sqlite"), { readonly: true });
  const by = new Map<string, number>();
  try {
    for (let at = 0; at < ids.length; at += 400) {
      const chunk = ids.slice(at, at + 400);
      const rows = db.query(`select rule_id, count(*) as n from wazuh_alerts where id in (${chunk.map(() => "?").join(",")}) group by rule_id`).all(...chunk) as { rule_id: string; n: number }[];
      for (const r of rows) by.set(r.rule_id, (by.get(r.rule_id) ?? 0) + r.n);
    }
  } finally {
    db.close();
  }
  return { items: items.length, alerts: ids.length, rules: [...by].map(([rule, alerts]) => ({ rule, alerts })).sort((a, b) => (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0)) };
}

/** What is true of each item: only `show --reveal` says it, under a warning. */
export function queueSecrets(dir: string): { item: string; disposition: string; storyline: string | null }[] {
  return indexOf(dir).map((i) => ({ item: i.item as string, disposition: String(i.disposition), storyline: typeof i.storyline === "string" ? i.storyline : null }));
}
