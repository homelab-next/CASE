// The register entries a publish gate writes (slice 21), by code, from what the person signed: the clause the loop declares, the signed decision, and the
// subject the case was handed. Nothing here signs, closes, renews or revokes for anyone: it builds the `register.requested` entries that go into the SAME commit
// as the person's gate.signed, gate.passed and decision.recorded, or the sentence that refuses the gate when the decision cannot make a clean entry.
import { parseJson } from "../core/canonical";
import type { Decision } from "../core/org";
import { bodyOf, isSubject, keyOf } from "../core/register";
import type { RegisterDecl, RegisterSubject, RequestedPayload } from "../core/register";
import type { CaseState, SignOffState } from "../core/state";
import type { Actor, EntryInput } from "../core/types";

/** What reads a blob's text (a case's blob store). */
export interface TextOf { text(hash: string): string }

/** The subject a case was handed: the `subject` its received handoff's delivered blob names ({ control, entities[] }); null for a case with none or one that is not well formed. */
export function subjectOf(state: Readonly<CaseState>, blobs: TextOf): RegisterSubject | null {
  const ref = state.handoffs?.received?.delivered;
  if (ref === undefined) return null;
  let text: string;
  try { text = blobs.text(ref.blob); } catch { return null; }
  const parsed = parseJson(text);
  if (parsed === null || typeof parsed.value !== "object" || parsed.value === null || Array.isArray(parsed.value)) return null;
  const subject = (parsed.value as Record<string, unknown>).subject;
  return isSubject(subject) ? { control: subject.control, entities: [...subject.entities] } : null;
}

export interface RegisterRequestInput {
  decls: readonly RegisterDecl[] | undefined;
  decision: Decision;
  /** The sign-offs that counted toward the decision. */
  signoffs: readonly SignOffState[];
  state: Readonly<CaseState>;
  blobs: TextOf;
  actor: Actor;
  run: string;
  /** The instant of the gate's commit. */
  at: string;
}
export class RegisterRefusal extends Error {}

/**
 * The `register.requested` entries a signed decision asks for: one for each clause of the loop whose option is the one the signers chose, none when the loop
 * declares none or they chose another option. Throws RegisterRefusal, with the sentence, when a clause fires and the decision cannot make a clean entry: no
 * subject, no note, an expiry out of bounds. The caller refuses the gate and writes nothing.
 */
export function registerRequests(i: RegisterRequestInput): EntryInput[] {
  const out: EntryInput[] = [];
  const hit = (i.decls ?? []).filter((d) => d.on_option === i.decision.option);
  if (hit.length === 0) return out;
  const subject = subjectOf(i.state, i.blobs);
  const seats = [...new Set(i.decision.signed_by.map((x) => x.seat))];
  const notes = i.decision.signed_by.map((x) => i.signoffs.find((s) => s.seq === x.seq)?.note ?? "");
  const simulated = i.actor.kind === "persona" || i.decision.signed_by.some((x) => x.simulated === true);
  hit.forEach((decl, slot) => {
    if (subject === null) throw new RegisterRefusal(`${decl.id}: this case was handed no control and entities to write a ${decl.register} entry about, so the gate cannot be passed on ${decl.on_option}`);
    const body = bodyOf({ decision: i.decision, notes, decl, subject, owner: seats, at: i.at });
    if ("problem" in body) throw new RegisterRefusal(`${decl.id}: ${body.problem}`);
    const payload: RequestedPayload = {
      id: `${i.run}/${decl.id}/${slot}`, decl: decl.id, register: decl.register, op: decl.op, option: decl.on_option, key: keyOf(body.subject), body, ...(simulated ? { simulated: true as const } : {}),
    };
    out.push({ type: "register.requested", actor: i.actor, run: i.run, payload });
  });
  return out;
}
