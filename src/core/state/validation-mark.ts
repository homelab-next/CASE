// CTI flow, task 5: a failed validation a person may resume past, and that nothing may then forget. ONE shared step: the state fold, the engine (which writes the mark on run.finished) and verify derive it from the ledger by
// these functions; a recorded mark is never trusted. Pure and browser safe.
import type { Entry } from "../types";

/** What is said of a run whose publication failed validation: the publication, the publish.validated entry, and the person who resumed past it (null: nobody has). */
export interface FailedValidation { publication: number; entry: number; resumed_by: string | null }
/** The same while it is folded: `held` once the run paused on the failure, so only a resume after that counts. */
export interface ValidationMark extends FailedValidation { held: boolean }

export const markOf = ({ publication, entry, resumed_by }: FailedValidation): FailedValidation => ({ publication, entry, resumed_by });

export const isFailedValidation = (x: unknown): x is FailedValidation => {
  const o = x as Record<string, unknown> | null;
  return typeof o === "object" && o !== null && typeof o.publication === "number" && typeof o.entry === "number" && (o.resumed_by === null || typeof o.resumed_by === "string");
};

/** The mark after entry `e`; `publication` is the number of the latest publication. A new run starts with none. */
export function markStep(mark: ValidationMark | null, e: Entry, publication: number): ValidationMark | null {
  if (e.type === "run.started") return null;
  if (e.type === "publish.validated") return (e.payload as { ok?: unknown } | null)?.ok === false ? { publication, entry: e.seq, resumed_by: null, held: false } : mark;
  if (mark === null || mark.resumed_by !== null) return mark;
  if (e.type === "run.paused") return mark.held ? mark : { ...mark, held: true };
  if (e.type === "run.resumed" && mark.held && e.actor?.kind === "human") return { ...mark, resumed_by: e.actor.id };
  return mark;
}

/** The current run's mark, from its entries. */
export function failedValidationOf(entries: readonly Entry[]): FailedValidation | null {
  let mark: ValidationMark | null = null;
  let publication = 0;
  for (const e of entries) {
    if (e.type === "product.published") publication = (e.payload as { n: number }).n;
    mark = markStep(mark, e, publication);
  }
  return mark === null ? null : markOf(mark);
}

/** The mark in words. */
export const markWords = (m: FailedValidation): string =>
  `publication ${m.publication} FAILED VALIDATION (entry ${m.entry}) and ${m.resumed_by === null ? "nobody has resumed past it (handoffs and triggers held: failed validation)" : `${m.resumed_by} resumed past it`}`;
