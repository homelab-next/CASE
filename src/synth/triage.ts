// The queue of a stack setup (slice 18), read from <synth>/truth/triage/: only what is public. The index is read for its item ids and each item's
// truth file for its public task; neither a disposition, a storyline, a line nor a summary is taken from either (the build's seed script and the
// person's `synth triage` start from these tasks alone).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readGroundTruth } from "pivot/synth/truth";
import type { PublicTask } from "pivot/synth/truth";
import { isObj } from "../core/state/guards";

/** `<synth>/truth/triage`: the queue's truths and its index, written only for the stack layout. */
export const triageDir = (dir: string): string => join(dir, "truth", "triage");

/** The queue's item ids, in the index's order (by first alert, then id); empty when the setup has no queue. Throws an Error naming the file when it is not an index. */
export function queueItems(dir: string): string[] {
  const file = join(triageDir(dir), "queue.json");
  if (!existsSync(file)) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(readFileSync(file, "utf8")); } catch { parsed = null; }
  if (!isObj(parsed) || parsed.format !== 1 || !Array.isArray(parsed.items) || !parsed.items.every((i) => isObj(i) && typeof i.item === "string")) {
    throw new Error(`${file} is not an index of the triage queue`);
  }
  return parsed.items.map((i) => (i as { item: string }).item);
}

/** The public task of every queue item, in the index's order. Throws an Error naming the file when a truth file is not a triage truth of its item. */
export function queueTasks(dir: string): PublicTask[] {
  return queueItems(dir).map((item) => {
    const file = join(triageDir(dir), `${item}.json`);
    const truth = existsSync(file) ? readGroundTruth(readFileSync(file)) : null;
    if (truth === null || truth.kind !== "triage" || truth.storyline !== item) throw new Error(`${file} is not the triage truth of ${item}`);
    return truth.task;
  });
}
