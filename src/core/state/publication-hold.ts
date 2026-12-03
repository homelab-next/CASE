// "Is this publication held?": the ONE answer for everything that fires a handoff or a trigger off a publication, and for verify. In a loop with a validate stage a publication is held from product.published until
// publish.validated says ok, or, when it failed, until a person resumes the run past it; a run a person stopped instead is held for good. A loop with no validate stage holds nothing. Derived from the ledger's
// entries (as of whatever prefix of them is given) and the run's bound lock. Pure and browser safe: the caller reads the lock blob.
import { markOf, markStep } from "./validation-mark";
import type { FailedValidation, ValidationMark } from "./validation-mark";
import type { Entry } from "../types";

/** The text of the blob a reference names, or null when it cannot be read. */
export type LockText = (ref: unknown) => string | null;
/** `publication` 0: nothing is published yet. */
export interface PublicationHold { publication: number; why: "awaiting" | "failed" }
/** `hold`: what is held, or null. `mark`: what a firing of a publication a person resumed past must carry, or null. `gated`: the loop has a validate stage. */
export interface PublicationStanding { hold: PublicationHold | null; mark: FailedValidation | null; gated: boolean }

const FREE: PublicationStanding = { hold: null, mark: null, gated: false };
const RELEASED: PublicationStanding = { hold: null, mark: null, gated: true };
const obj = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null ? (x as Record<string, unknown>) : {});

/** The validate stage of the loop version bound before entry `seq`: its id, null when the loop has none, undefined when the bound lock cannot be read. */
function validateStageAt(entries: readonly Entry[], seq: number, lockText: LockText): string | null | undefined {
  const bound = entries.findLast((e) => e.type === "loop.bound" && e.seq < seq);
  if (bound === undefined) return null;
  const text = lockText(obj(bound.payload).lock);
  if (text === null) return undefined;
  try {
    const stage = obj(JSON.parse(text) as unknown).validate;
    return typeof stage === "string" ? stage : null;
  } catch {
    return undefined;
  }
}

/** Where the publication of the `product.published` entry `published` stands, by the entries given. An unreadable lock holds it (fail closed). */
export function publicationStanding(entries: readonly Entry[], published: Entry, lockText: LockText): PublicationStanding {
  const stage = validateStageAt(entries, published.seq, lockText);
  if (stage === null) return FREE;
  const n = obj(published.payload).n as number;
  let mark: ValidationMark | null = null;
  let judged = false;
  for (const e of entries) {
    if (e.seq <= published.seq) continue;
    if (e.type === "run.started" || e.type === "product.published") break;
    if (!judged) {
      // the first verdict of this publication, the engine's, of the loop's validate stage
      if (e.type !== "publish.validated" || e.actor?.kind !== "system" || e.actor.id !== "engine" || e.stage !== stage) continue;
      if (obj(e.payload).ok === true) return RELEASED;
      judged = true;
    } else if (e.type === "publish.validated") continue;
    mark = markStep(mark, e, n);
    if (mark !== null && mark.resumed_by !== null) return { hold: null, mark: markOf(mark), gated: true };
  }
  return { hold: { publication: n, why: judged ? "failed" : "awaiting" }, mark: null, gated: true };
}

const whyWords = (h: PublicationHold): string => (h.why === "failed" ? "failed validation" : "awaiting validation");
export const holdWords = (h: PublicationHold): string => (h.publication === 0 ? `not yet published, held: ${whyWords(h)}` : `publication ${h.publication} held: ${whyWords(h)}`);

/** As verify says it of a firing made while held. */
export const whileWords = (h: PublicationHold): string => (h.publication === 0 ? "before it had published anything" : `while publication ${h.publication} was held: ${whyWords(h)}`);

/** The publications of run `run` (the case's current one) that are held, in words. */
export function heldOf(entries: readonly Entry[], run: string | null, lockText: LockText): string[] {
  const out: string[] = [];
  for (const e of entries) {
    if (e.type !== "product.published" || e.run !== run) continue;
    const { hold } = publicationStanding(entries, e, lockText);
    if (hold !== null) out.push(holdWords(hold));
  }
  return out;
}

/** The publication a register request (entry `seq`) was made with: the first one after it in its run, or null. */
export function publicationOfRequest(entries: readonly Entry[], seq: number): Entry | null {
  const asked = entries.find((e) => e.seq === seq);
  return asked === undefined ? null : entries.find((e) => e.type === "product.published" && e.seq > seq && e.run === asked.run) ?? null;
}

/** Where a register request stands: as its publication does; with none, a loop with a validate stage holds it (the gate commits both at once, so this is fail closed). */
export function requestStanding(entries: readonly Entry[], seq: number, lockText: LockText): PublicationStanding {
  const published = publicationOfRequest(entries, seq);
  if (published !== null) return publicationStanding(entries, published, lockText);
  if (!entries.some((e) => e.seq === seq) || validateStageAt(entries, seq + 1, lockText) === null) return FREE;
  return { hold: { publication: 0, why: "awaiting" }, mark: null, gated: true };
}
