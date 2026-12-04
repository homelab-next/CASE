// What the later stages of a loop with planned research are told of the lookups that did not run: read from the records code left on step.finished (src/core/planned.ts), never from a model's words.
import { PLANNED_PER_HOP, PLANNED_PER_SUBGOAL } from "../core/planned";
import { ISSUES_MAX, ISSUE_TEXT_MAX } from "../core/issues";
import type { Issue } from "../core/issues";
import type { CaseSession } from "../core/session";
import { strictest } from "../core/types";
import type { Entry, Marking } from "../core/types";
import type { Registry } from "../modules/registry";
import { packPart } from "../agents/context";
import type { PackPart } from "../agents/context";

type Finished = Extract<Entry, { type: "step.finished" }>;

/** The latest record of each of these steps under the plan, in the order the steps are given. */
function recordsOf(entries: readonly Entry[], plan: string, steps: readonly string[]): Finished[] {
  const last = new Map<string, Finished>();
  for (const e of entries) if (e.type === "step.finished" && e.payload.planned?.plan === plan) last.set(e.payload.step, e);
  return steps.flatMap((s) => (last.has(s) ? [last.get(s)!] : []));
}

const clip = (t: string): string => (t.length <= ISSUE_TEXT_MAX ? t : `${t.slice(0, ISSUE_TEXT_MAX - 1)}…`);

/** The issues code logs for these steps: a step that ran nothing, a value nothing was learnt of, and values left over a cap. */
export function plannedIssues(entries: readonly Entry[], plan: string, steps: readonly string[]): Issue[] {
  const out: Issue[] = [];
  for (const e of recordsOf(entries, plan, steps)) {
    const { step, note, planned } = e.payload;
    const r = planned!;
    const add = (kind: Issue["kind"], text: string): void => { out.push({ kind, text: clip(`${step}: ${text}`), step }); };
    const lost = r.lookups.filter((l) => l.outcome === "failed" || l.outcome === "refused" || l.outcome === "needs_budget").length;
    if (r.unrun !== null) add("blocked", note);
    else if (lost > 0) add("blocked", r.lookups.length === 1 ? note : `${lost} of ${r.lookups.length} lookups did not run: ${note}`);
    if (r.unrun === null && r.left > 0) add("gap", `${r.left} more values were not looked up (over a cap: ${PLANNED_PER_HOP} a hop, ${PLANNED_PER_SUBGOAL} a sub-goal, the plan's own, 1 for a costly step)`);
  }
  return out;
}

/** Code's issues first, then the analyst's, at most ISSUES_MAX; when some do not fit, the last one says how many are not listed. */
export function mergedIssues(code: readonly Issue[], model: readonly Issue[]): Issue[] {
  const all = [...code, ...model];
  return all.length <= ISSUES_MAX ? all : [...all.slice(0, ISSUES_MAX - 1), { kind: "gap", text: `${all.length - ISSUES_MAX + 1} more issues are not listed` }];
}

/**
 * The issues for a sub-goal whose planned lookups all ran and found nothing (flow.empty_lookups gap), or null when it is not one. Every step has code's record; each ran every value to an end (or ran
 * nothing because the step before it ran whole and found nothing). A new plan would send the same lookups and read the same answers, so there is nothing to re-plan.
 */
export function emptyGap(entries: readonly Entry[], plan: string, steps: readonly string[]): Issue[] | null {
  const records = recordsOf(entries, plan, steps);
  if (steps.length === 0 || records.length !== steps.length) return null;
  const whole = (e: Finished): boolean => {
    const r = e.payload.planned!;
    return r.unrun === null && r.left === 0 && r.lookups.length > 0 && r.lookups.every((l) => l.outcome === "answered" || l.outcome === "empty");
  };
  const empty = (e: Finished): boolean => whole(e) && e.payload.planned!.lookups.every((l) => l.outcome === "empty");
  const nothingToFollow = (e: Finished): boolean => {
    const r = e.payload.planned!;
    return r.unrun === "no-values" && records.some((x) => x.payload.step === r.from?.step && empty(x));
  };
  if (!records.every((e) => whole(e) || nothingToFollow(e))) return null;
  const found = records.filter(empty);
  return found.length === 0 ? null : found.map((e) => ({ kind: "gap" as const, text: clip(`${e.payload.step}: every planned lookup ran and found nothing: a recorded gap, not proof of absence`), step: e.payload.step }));
}

/** The part "Planned lookups that did not run" for the stages after research; null when every planned lookup of the accepted plan ran. It is as strict as the sources of the steps it names. */
export function unrunPart(session: CaseSession, registry: Registry): PackPart | null {
  const { plan } = session.state;
  if (plan.current === null || plan.status !== "accepted") return null;
  const current = plan.current;
  const entries = session.entries();
  const issues = plannedIssues(entries, current.id, current.steps.map((s) => s.id).filter((s) => plan.accepted_steps.includes(s)));
  if (issues.length === 0) return null;
  const markings: Marking[] = issues.flatMap((x) => {
    const step = current.steps.find((s) => s.id === x.step);
    const source = step === undefined ? null : registry.source(registry.pivot(step.pivot)?.source ?? step.source);
    return source === null ? [] : [source.marking];
  });
  return packPart({
    kind: "note", id: "planned-unrun", title: "Planned lookups that did not run", fixed: false, entries, written_by: [], floor: markings.length === 0 ? null : strictest(...markings),
    text: ["Code ran the accepted plan's lookups. These did not run, or not for every value; say what that leaves unknown.", ...issues.map((x) => `- ${x.text}`)].join("\n"),
  });
}
