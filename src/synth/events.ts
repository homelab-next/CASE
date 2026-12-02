// The `alert.item` event source of a synthetic setup (slice 20, R5): a queue item has closed when its public task window ends, so a case a trigger makes for it sees
// only rows up to the clock. It reads the items' PUBLIC tasks (title, question, starting values, window) through the one reader the other synth forms use, and
// nothing of what is true of an item; items another route already made a case for are not offered again. A real setup has no source at all.
import type { EventDue, EventSource } from "../pipeline/triggers";
import { claimsProblem } from "../pipeline/register-events";
import type { Claim } from "../pipeline/register-events";
import { queueTasks } from "./triage";
import { Database } from "bun:sqlite";
import type { ActionEntry } from "../core/actstore";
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

const DAY_MS = 86_400_000;
/**
 * The `hr.leave` event source of a synthetic org setup (slice 22): a leave the lake's public hr_events table records, offered at its effective time. It reads that table through the
 * lake file and nothing else (no truth, no other table); an event says only whose leave it is and when it took effect, never what became of the account. A lake with no such table
 * (or none at all) has no events. Rows recorded twice are one event.
 */
export function hrLeaveSource(dir: string): EventSource {
  const lake = join(dir, "lake.sqlite");
  return {
    due(subject: string, afterExclusive: string, untilInclusive: string): EventDue[] {
      if (subject !== "hr.leave" || !existsSync(lake)) return [];
      let rows: { id: string; effective_at: string; account: string }[] = [];
      let db: Database | null = null;
      try {
        db = new Database(lake, { readonly: true });
        rows = db.query("select id, effective_at, account from hr_events where kind = 'leave' and effective_at > ?1 and effective_at <= ?2 group by id, effective_at, account order by effective_at, id").all(afterExclusive, untilInclusive) as typeof rows;
      } catch {
        rows = [];
      } finally {
        db?.close();
      }
      return rows.map((r): EventDue => ({
        key: r.id, at: r.effective_at, title: `Leave recorded for ${r.account}`, question: `(access review) ${r.account}'s leave took effect: does the account still hold access?`,
        observables: [{ type: "account", value: r.account }], window: { from: new Date(Date.parse(r.effective_at) - 7 * DAY_MS).toISOString(), to: r.effective_at },
      }));
    },
  };
}

export const FOLLOWUP_SUBJECT = "action.followup";
const FOLLOWUP_MS = 24 * 3_600_000;
const TYPE_OF = { isolate_host: "host", disable_account: "account" } as const;

/**
 * The `action.followup` event source (slice 25): one due item for each action of the action store, a day after the action's own instant. It reads only what the store holds of an entry (its id, kind, target and
 * instant: public facts) and nothing of any effect; it writes nothing and signs nothing. The occurrence is `<action id>/24h`, once; the case a trigger makes from it starts at its first gate.
 */
export function actionFollowupSource(entries: () => readonly ActionEntry[]): EventSource {
  return {
    due(subject: string, afterExclusive: string, untilInclusive: string): EventDue[] {
      if (subject !== FOLLOWUP_SUBJECT) return [];
      return entries()
        .map((e) => ({ e, at: new Date(Date.parse(e.at) + FOLLOWUP_MS).toISOString() }))
        .filter(({ at }) => at > afterExclusive && at <= untilInclusive)
        .map(({ e, at }): EventDue => ({
          key: `${e.id}/24h`, at, title: `Look again at ${e.target} after ${e.id}`,
          question: `(effect check) ${e.id} (${e.kind} on ${e.target}) was carried out at ${e.at}: what do the later lookups show?`,
          observables: [{ type: TYPE_OF[e.kind], value: e.target }], window: { from: e.at, to: at },
        }))
        .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    },
  };
}
