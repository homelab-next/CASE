// CTI flow, task 5: the structured lessons of a loop with flow.lessons: structured, and the gaps and reasons code finds. ONE shared module: the feedback stage and verify judge by these functions. Pure: no clock, no model,
// no random draw. Every typed value is compared exactly.
import { isPlainObject } from "./canonical";
import { LESSON_TEXT_MAX } from "./lessons";
import type { Entry } from "./types";

export const ROOT_CAUSE_MAX = 300;
export const FACTORS_MAX = 4;
export const FACTOR_MAX = 200;
export const LESSON_LINE_MAX = 200;
export const FIX_MAX = 300;
const KEYS = ["root_cause", "contributing_factors", "lesson", "fix"];
/** A line break or a control character: a part holding one could write a line of the rendered text that code writes. */
const BREAKS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

export interface StructuredLesson { root_cause: string; contributing_factors: string[]; lesson: string; fix: string }

export const NO_REASON = "this run has no gap, send-back, blocking challenge, rejection or failed validation";
export const REASONS = { gap: "a measure missed its target", sentBack: "work was sent back", challenge: "a blocking challenge was raised", rejected: "a person rejected", validation: "the validation failed" } as const;

/** The entries of the current run: from the last run.started. */
export function runEntries(entries: readonly Entry[]): readonly Entry[] {
  let from = 0;
  entries.forEach((e, i) => { if (e.type === "run.started") from = i; });
  return entries.slice(from);
}

/** Code's gap sentence for a measure past its target (a target is the most the measure should be); null at or under it, or when either is not a number. */
export function gapSentence(measure: string, value: unknown, target: unknown): string | null {
  return typeof value === "number" && typeof target === "number" && value > target ? `${measure} ${value} vs target ${target}` : null;
}

/** The gaps the current run's recorded measures of performance carry: the note ends with the sentence gapSentence writes. */
export function gapsRecorded(entries: readonly Entry[]): { measure: string; sentence: string }[] {
  return runEntries(entries).flatMap((e) => {
    if (e.type !== "feedback.recorded" || e.payload.kind !== "mop" || typeof e.payload.note !== "string") return [];
    const { measure, value, note } = e.payload;
    const at = note.lastIndexOf("; ");
    if (at < 0) return [];
    const sentence = note.slice(at + 2);
    const head = `${measure} ${value} vs target `;
    if (!sentence.startsWith(head)) return [];
    const target = Number(sentence.slice(head.length));
    return gapSentence(measure, value, target) === sentence ? [{ measure, sentence }] : [];
  });
}

/** Why the current run is worth a lessons call, in a fixed order; empty for a clean run. */
export function lessonReasons(entries: readonly Entry[]): string[] {
  const run = runEntries(entries);
  const any = (pick: (e: Entry) => boolean): boolean => run.some(pick);
  const found: [string, boolean][] = [
    [REASONS.gap, gapsRecorded(entries).length > 0],
    [REASONS.sentBack, any((e) => e.type === "stage.sent_back")],
    [REASONS.challenge, any((e) => e.type === "challenge.raised" && isPlainObject(e.payload.challenge) && e.payload.challenge.severity === "must_address")],
    [REASONS.rejected, any((e) => (e.type === "publish.rejected" || e.type === "plan.denied") && e.actor?.kind === "human")],
    [REASONS.validation, any((e) => e.type === "publish.validated" && isPlainObject(e.payload) && e.payload.ok === false)],
  ];
  return found.flatMap(([reason, yes]) => (yes ? [reason] : []));
}

const lineProblem = (what: string, v: unknown, max: number): string | null => {
  if (typeof v !== "string" || v.trim() === "" || v.length > max) return `a lesson's ${what} is text of 1 to ${max} characters`;
  return BREAKS.test(v) ? `a lesson's ${what} is one line, with no control characters` : null;
};

/** The text of a lesson, written by code from the four parts. */
export function renderLesson(x: StructuredLesson): string {
  return [
    `Root cause: ${x.root_cause}`,
    ...(x.contributing_factors.length === 0 ? [] : ["Contributing factors:", ...x.contributing_factors.map((f) => `- ${f}`)]),
    `Lesson: ${x.lesson}`,
    `Fix: ${x.fix}`,
  ].join("\n");
}

/** Why these are not the four parts of a structured lesson within their caps, or null. */
export function structuredProblem(x: unknown): string | null {
  if (!isPlainObject(x)) return "a structured lesson is a mapping";
  const unknown = Object.keys(x).find((k) => !KEYS.includes(k));
  if (unknown !== undefined) return `a structured lesson has the unknown key ${JSON.stringify(unknown)}`;
  const root = lineProblem("root_cause", x.root_cause, ROOT_CAUSE_MAX);
  if (root !== null) return root;
  const factors = x.contributing_factors;
  if (!Array.isArray(factors)) return "a lesson's contributing_factors is a list";
  if (factors.length > FACTORS_MAX) return `a lesson has at most ${FACTORS_MAX} contributing factors`;
  for (const f of factors) { const why = lineProblem("contributing factor", f, FACTOR_MAX); if (why !== null) return why; }
  const rest = lineProblem("lesson", x.lesson, LESSON_LINE_MAX) ?? lineProblem("fix", x.fix, FIX_MAX);
  if (rest !== null) return rest;
  return renderLesson(x as unknown as StructuredLesson).length > LESSON_TEXT_MAX ? `the lesson's rendered text is over ${LESSON_TEXT_MAX} characters` : null;
}

/** Why a lesson may not explain this measure, or null (a lesson need explain none): only a gap code listed may be explained, named exactly. */
export function explainProblem(measure: unknown, gaps: readonly { measure: string }[]): string | null {
  if (measure === undefined || gaps.some((g) => g.measure === measure)) return null;
  return `it explains the measure ${JSON.stringify(measure)}, for which code listed no gap`;
}
