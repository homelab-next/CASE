// Unmet goals and the analyst's issues (CTI flow, task 2). A research answer may log `issues` for its sub-goal; a sub-goal that ends blocked can send the run back to Plan within
// `flow.caps.replans`; the planner's pack then lists what was not met. The issue rule is ONE function (issuesProblem): the researcher's answer schema, its re-ask sentences and verify of the
// recorded stage output all judge by it. Every value is compared EXACTLY. Pure but for the pack part, which reads the ledger.
import type { Json } from "../core/canonical";
import { ISSUE_KINDS, ISSUES_MAX, ISSUE_TEXT_MAX, UNMET_PREFIX } from "../core/issues";
export { ISSUE_KINDS, ISSUES_MAX, ISSUE_TEXT_MAX, issuesProblem, UNMET_PREFIX } from "../core/issues";
export type { Issue, IssueKind } from "../core/issues";
import { isPlainObject, parseJson } from "../core/canonical";
import type { FlowRuntime } from "../core/flow";
import type { Schema } from "../core/schema";
import type { CaseSession } from "../core/session";
import { packPart } from "../agents/context";
import type { PackPart } from "../agents/context";
import { requestsOfPass } from "./stages/agent";

const shown = (v: unknown): string => { try { return JSON.stringify(v) ?? String(v); } catch { return String(v); } };

/** The research answer schema with `issues`, for a loop with a flow: added in code (the schema file every loop shares is not changed). `steps` are the sub-goal's accepted steps. The given schema is not changed. */
export function issuesSchema(schema: Schema, steps: readonly string[]): Schema {
  if (schema.properties === undefined) return schema;
  const item: Schema = {
    type: "object", additionalProperties: false, required: ["kind", "text"],
    properties: {
      kind: { type: "string", enum: [...ISSUE_KINDS] }, text: { type: "string", minLength: 1, maxLength: ISSUE_TEXT_MAX },
      ...(steps.length === 0 ? {} : { step: { type: "string", enum: [...steps] } }),
    },
  };
  return { ...schema, properties: { ...schema.properties, issues: { type: "array", maxItems: ISSUES_MAX, items: item, description: "what stopped or weakened your answer for this sub-goal: blocked, gap, conflict or weak-source, each in at most 300 characters" } } };
}

/** The research stage's reason for sending the work back to Plan for the blocked sub-goals, or null: the loop declares no replans (or 0), or nothing is blocked. The cap itself is nextStep's, on the edge's counter. */
export function unmetSendBack(flow: FlowRuntime | undefined, blocked: readonly { id: string; title: string }[]): string | null {
  const cap = flow?.caps.replans;
  if (cap === undefined || cap <= 0 || blocked.length === 0) return null;
  const them = blocked.length === 1 ? "it" : "them";
  return `${UNMET_PREFIX}: ${blocked.map((g) => `${g.id} ${shown(g.title)}`).join("; ")}. Re-plan a route for ${them}, or leave ${them}.`;
}

/**
 * The planner's part "What was not met": the blocked sub-goals of the research pass that sent the work back, each with the issues its analyst logged; null when the stage's latest finish was not
 * such a send-back. The sub-goal titles and the issues are text models wrote: the part is as strict as the requests of that pass.
 */
export function unmetPart(session: CaseSession, researchStage: string | null): PackPart | null {
  if (researchStage === null) return null;
  const entries = session.entries();
  const last = [...entries].reverse().find((e) => e.type === "stage.finished" && e.payload.stage === researchStage && e.payload.outcome !== "declined");
  if (last === undefined || last.type !== "stage.finished" || last.payload.outcome !== "fail" || last.payload.output === null) return null;
  if (typeof last.payload.reason !== "string" || !last.payload.reason.startsWith(UNMET_PREFIX)) return null;
  const parsed = parseJson(session.blobs.text(last.payload.output.blob));
  const goals = parsed !== null && isPlainObject(parsed.value) && Array.isArray((parsed.value as Record<string, Json>).subgoals) ? ((parsed.value as Record<string, Json>).subgoals as Json[]) : [];
  const lines: string[] = ["Sub-goals the last research pass could not answer (outcomes are code's), with the issues each analyst logged:"];
  for (const g of goals) {
    if (!isPlainObject(g) || g.outcome !== "blocked") continue;
    lines.push(`${String(g.id)} ${shown(g.title)}: blocked`);
    if (Array.isArray(g.issues)) for (const x of g.issues) if (isPlainObject(x)) lines.push(`- ${String(x.kind)}: ${String(x.text)}${typeof x.step === "string" ? ` (step ${x.step})` : ""}`);
  }
  if (lines.length === 1) return null;
  return packPart({ kind: "unmet", id: "unmet-goals", title: "What was not met", text: lines.join("\n"), fixed: false, entries, written_by: requestsOfPass(entries, last), floor: null });
}
