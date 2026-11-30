// The `alert.item` event source of a synthetic setup (slice 20, R5): a queue item has closed when its public task window ends, so a case a trigger makes for it sees
// only rows up to the clock. It reads the items' PUBLIC tasks (title, question, starting values, window) through the one reader the other synth forms use, and
// nothing of what is true of an item; items another route already made a case for are not offered again. A real setup has no source at all.
import type { EventDue, EventSource } from "../pipeline/triggers";
import { claimsProblem } from "../pipeline/register-events";
import type { Claim } from "../pipeline/register-events";
import { queueTasks } from "./triage";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The source over the setup's queue; `taken` names the items (by their neutral id) a case exists for already. */
export function alertItemSource(dir: string, taken: ReadonlySet<string>): EventSource {
  const tasks = queueTasks(dir);
  return {
    due(subject: string, afterExclusive: string, untilInclusive: string): EventDue[] {
      if (subject !== "alert.item") return [];
      return tasks
        .filter((t) => t.window.to !== null && t.window.to > afterExclusive && t.window.to <= untilInclusive && !taken.has(t.storyline))
        .map((t): EventDue => ({ key: t.storyline, at: t.window.to!, title: t.title, question: t.question, observables: t.starting.map((o) => ({ type: o.type, value: o.value })), window: { from: t.window.from, to: t.window.to } }))
        .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    },
  };
}

/** The claims a synthetic setup plants (`<setup>/claims.json`, written by `synth claims`): public (a key, a claimant, an instant), never what is true of the item. None for a setup with no file. */
export function readClaims(dir: string): Claim[] {
  const file = join(dir, "claims.json");
  if (!existsSync(file)) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(readFileSync(file, "utf8")); } catch { parsed = null; }
  const why = claimsProblem(parsed);
  if (why !== null) throw new Error(`${file} is not usable: ${why}`);
  return (parsed as { claims: Claim[] }).claims.map((c) => ({ key: c.key, claimed_by: { ...c.claimed_by }, at: c.at }));
}
