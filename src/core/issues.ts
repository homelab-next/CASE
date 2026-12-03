// The analyst's issues and the unmet send-back (CTI flow, task 2): the rule is ONE function (issuesProblem), shared by the researcher's answer schema and re-ask sentences (src/pipeline/unmet.ts) and by verify of
// the recorded stage output. Every value is compared EXACTLY. Pure.
import { isPlainObject } from "./canonical";

/** The start of a research stage's reason when it sends the work back to Plan because a sub-goal ended blocked; the replans cap counts these with the glean send-backs (one edge). */
export const UNMET_PREFIX = "A sub-goal is not met";

export const ISSUE_KINDS = ["blocked", "gap", "conflict", "weak-source"] as const;
export type IssueKind = (typeof ISSUE_KINDS)[number];
export const ISSUES_MAX = 8;
export const ISSUE_TEXT_MAX = 300;
const ISSUE_KEYS = ["kind", "text", "step"] as const;
export interface Issue { kind: IssueKind; text: string; step?: string }

const shown = (v: unknown): string => { try { return JSON.stringify(v) ?? String(v); } catch { return String(v); } };

/** What is wrong with a sub-goal's issues, or null. `steps`: the ids of the sub-goal's accepted steps a `step` may name (undefined: not checked). */
export function issuesProblem(issues: unknown, steps?: readonly string[]): string | null {
  if (!Array.isArray(issues)) return "a sub-goal's issues must be a list";
  if (issues.length > ISSUES_MAX) return `a sub-goal logs at most ${ISSUES_MAX} issues, not ${issues.length}`;
  for (const [i, x] of (issues as unknown[]).entries()) {
    const at = `issue ${i + 1}`;
    if (!isPlainObject(x)) return `${at} must be a mapping`;
    const o = x as Record<string, unknown>;
    for (const k of Object.keys(o)) if (!(ISSUE_KEYS as readonly string[]).includes(k)) return `${at} holds ${shown(k)}, which is no part of an issue (${ISSUE_KEYS.join(", ")})`;
    if (typeof o.kind !== "string" || !(ISSUE_KINDS as readonly string[]).includes(o.kind)) return `${at}'s kind must be one of ${ISSUE_KINDS.join(", ")}, not ${shown(o.kind)}`;
    if (typeof o.text !== "string" || o.text.length < 1 || o.text.length > ISSUE_TEXT_MAX) return `${at}'s text must be 1 to ${ISSUE_TEXT_MAX} characters${typeof o.text === "string" ? `, not ${o.text.length}` : ""}`;
    if (Object.hasOwn(o, "step")) {
      if (typeof o.step !== "string") return `${at}'s step must be a step id`;
      if (steps !== undefined && !steps.includes(o.step)) return `${at} names the step ${shown(o.step)}, which is not a step of this sub-goal (${steps.length === 0 ? "none" : steps.join(", ")})`;
    }
  }
  return null;
}

