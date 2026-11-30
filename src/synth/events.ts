// The `alert.item` event source of a synthetic setup (slice 20, R5): a queue item has closed when its public task window ends, so a case a trigger makes for it sees
// only rows up to the clock. It reads the items' PUBLIC tasks (title, question, starting values, window) through the one reader the other synth forms use, and
// nothing of what is true of an item; items another route already made a case for are not offered again. A real setup has no source at all.
import type { EventDue, EventSource } from "../pipeline/triggers";
import { queueTasks } from "./triage";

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
