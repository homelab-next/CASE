// Sign-offs at the gates (slice 17): the org a run bound, each gate's effective rule, who may sign it as which seat, separation of duties from
// the case's own ledger, the quorum and the decision. The pure rules are src/core/org.ts's, the same ones verify reads; this file reads the
// session and writes nothing itself: the plan gate (plans.ts) and the publish gate (publish.ts) write the entries it checks.
import { parseJson } from "../core/canonical";
import { decisionOf, eachSeatProblem, latestSignOffs, quorumOf, REQUESTER, signerId, signingSeat, signoffProblem, smallOrg, SMALL_ORG_ID, sodVerdict, DECISION_LIMITS, effectiveRule, executeRule } from "../core/org";
import type { Decision, EffectiveRule, Org, SignOff, Signer, SodClause, SodFailure, StageGate } from "../core/org";
import { Refused } from "../core/refused";
import type { CaseSession } from "../core/session";
import type { CaseState, SignOffState } from "../core/state";
import { latestDraft, loopOf, signerOf, sodContextOf } from "../core/state";
import type { Actor, Entry, EntryInput, Payloads } from "../core/types";
import { loadRoles, EXTRA_SEAT_KINDS } from "../reference/roles";
import type { EngineDeps } from "./engine";
import type { Pipeline } from "./manifests";

export class SignRefused extends Refused {
  constructor(message: string) {
    super(message);
    this.name = "SignRefused";
  }
}

/** What a signer gives with a sign-off: the seat they sign as, and at a decision gate their choice. Each optional. */
export interface SignInput { seat?: string; option?: string; conditions?: string[]; expiry?: string | null; note?: string }
/** The refusal of a seat, an option or a note at a gate that names no seats. */
export const NO_SEATS = "this gate names no seats: pass it without a seat, an option, conditions, an expiry or a note";
/** True when the input names any field only a gate with a rule reads. */
export const signsAnything = (i: SignInput): boolean =>
  i.seat !== undefined || i.option !== undefined || i.conditions !== undefined || (i.expiry !== undefined && i.expiry !== null) || i.note !== undefined;

export { signerOf };

// ---------- the seat kinds ----------
let kinds: ReadonlySet<string> | null = null;
/** The seat kinds a rule may name: each NICE role's seat in the roles index (read once). `requester` signs nothing. */
function seatKinds(): ReadonlySet<string> {
  kinds ??= new Set([...loadRoles().roles.map((r) => r.seat), ...EXTRA_SEAT_KINDS]);
  return kinds;
}

/** The rule a gated stage of `pipeline` follows under `org`, or the first reason one cannot be used: what `start` checks before writing. */
export function rulesProblem(pipeline: Pipeline, org: Org | null, loop: string): string | null {
  for (const stage of pipeline.stages) {
    // slice 25: an execute stage is no gate; its approvals follow the rule of its own signers
    const rule = stage.role === "execute" ? executeRule(stage, org, loop, stage.id) : effectiveRule(stage as StageGate, org, loop, stage.id);
    if (rule === null) continue;
    if ("problem" in rule) return rule.problem;
    const bad = rule.seats.find((k) => k === REQUESTER || !seatKinds().has(k));
    if (bad !== undefined) return `${loop}/${stage.id}: ${JSON.stringify(bad)} is not a seat kind that signs (the roles index's seats)`;
  }
  return null;
}

/** The rule of the stage the run waits at, from the org the run bound; null for a gate with none; a problem when it cannot be used. */
export function ruleOfStage(session: CaseSession, pipeline: Pipeline, loop: string, stageId: string): EffectiveRule | null | { problem: string } {
  const stage = pipeline.stages.find((s) => s.id === stageId);
  if (stage === undefined) return null;
  return effectiveRule(stage as StageGate, boundOrg(session), loop, stageId);
}

// ---------- the bound org ----------
const START_COMMIT: ReadonlySet<string> = new Set(["loop.bound", "memory.bound", "register.bound", "org.bound"]);

/**
 * The org the run in progress bound: the org.bound in its start commit (just before its run.started), read from its blob in the case. Null
 * when that run bound none (the small-org default), and when the case has no run. Never the configuration's: a replay and a probe child read
 * the org the run bound.
 */
export function boundOrg(session: CaseSession): Org | null {
  const entries = session.entries();
  let i = entries.length - 1;
  while (i >= 0 && entries[i]!.type !== "run.started") i--;
  if (i < 0) return null;
  const started = entries[i]!;
  for (let j = i - 1; j >= 0 && entries[j]!.ts === started.ts && START_COMMIT.has(entries[j]!.type); j--) {
    const e = entries[j]!;
    if (e.type !== "org.bound") continue;
    const parsed = parseJson(session.blobs.text(e.payload.blob.blob));
    if (parsed === null) throw new SignRefused("the org this run bound cannot be read from the case");
    return parsed.value as unknown as Org;
  }
  return null;
}

/** The bound org, else the small-org default for `person`. */
export const orgAt = (session: CaseSession, person: string): Org => boundOrg(session) ?? smallOrg(person);

// ---------- the gate ----------
/** What a sign-off command reads the gate's rule from: the run's bound pipeline, and the loop it is a run of. */
export type GateDeps = Pick<EngineDeps, "pipeline" | "loops" | "config" | "standing">;

/**
 * The rule of the gate the run waits at, recomputed from the run's bound stage manifest and the org the run bound, whenever `run.waiting` is
 * set, whatever the run's status (waiting, or paused there): what a sign-off command passes a gate by. It never reads the fold's wait, which
 * says nothing when it is null. Null only when the stage names no rule; throws SignRefused when the rule cannot be used.
 */
export function gateRule(session: CaseSession, deps: GateDeps): EffectiveRule | null {
  const { run } = session.state;
  if (run.status === "none" || run.status === "finished" || (run.waiting !== "plan" && run.waiting !== "publish")) return null;
  const waiting = run.waiting;
  const stage = deps.pipeline.stages.find((s) => s.id === run.current && s.gate === waiting) ?? deps.pipeline.stages.find((s) => s.gate === waiting);
  if (stage === undefined) return null;
  const loop = deps.loops === undefined ? deps.pipeline.id : loopOf(session.state, deps.config.loops.default);
  const rule = ruleOfStage(session, deps.pipeline, loop, stage.id);
  if (rule !== null && "problem" in rule) throw new SignRefused(rule.problem);
  return rule;
}

/** Why a gate with a rule takes no sign-off now: the run is paused there (it waits again once resumed). Null while it waits. */
export function notSigningNow(state: Readonly<CaseState>, rule: EffectiveRule): string | null {
  return state.run.status === "waiting" ? null : `the run is ${state.run.status} at the ${rule.gate} gate; resume it, then sign`;
}

/** The effective rule of the gate the run waits at now, as the fold recorded it: for showing the gate. A command reads gateRule. */
export function ruleAtGate(state: Readonly<CaseState>): EffectiveRule | null {
  const w = state.org.wait;
  if (w === null || state.run.status !== "waiting" || state.run.waiting !== w.gate) return null;
  return w.rule;
}

/** The sign-offs of the current wait that still count: at a publish gate, those on the latest draft; with `rule`, only a wait of its gate and stage. */
export function currentSignOffs(state: Readonly<CaseState>, rule?: EffectiveRule): SignOffState[] {
  const w = state.org.wait;
  if (w === null) return [];
  if (rule !== undefined && (w.gate !== rule.gate || w.stage !== rule.stage)) return [];
  if (w.gate === "plan") return [...w.signoffs];
  const hash = latestDraft(state as CaseState)?.hash ?? null;
  return w.signoffs.filter((x) => x.draft_hash === hash);
}

// ---------- the check ----------
const VERB: Partial<Record<Entry["type"], string>> = {
  "plan.accepted": "accepted the plan", "draft.revised": "revised the draft", "finding.overruled": "overruled a finding", "review.ruled": "ruled on a conflict",
  "question.answered": "answered a question", "challenge.answered": "answered a challenge",
};
/** What an entry made its actor an author by, in words (the same entries sodContextOf counts), or null. */
function authored(e: Entry): string | null {
  if (e.type === "gate.signed") return e.payload.gate === "plan" ? "signed the plan gate" : null;
  if (e.type === "card.created") return e.payload.card.made_by === "human" ? `made statement card ${e.payload.card.id}` : null;
  return VERB[e.type] ?? null;
}
const sameAs = (a: Signer | null, b: Signer): boolean => a !== null && signerId(a) === signerId(b) && ("person" in a) === ("person" in b);
const MAX_NAMED = 3;

/** Each failing clause with whom it is about and the entries that make it so: "not-author: analyst accepted the plan at seq 9". The gate view shows the same words. */
export function failureText(entries: readonly Entry[], f: SodFailure, signer: Signer): string {
  const who = signerId(f.about);
  if (f.clause === "not-requester") {
    const created = entries.find((e) => e.type === "case.created");
    return `not-requester: ${who} asked for the case${created === undefined ? "" : ` at seq ${created.seq}`}`;
  }
  if (f.clause === "not-same-team") return `not-same-team: ${who} ${sameAs(f.about, signer) ? "is" : "shares a team with"} ${sameAs(f.about, signer) ? "the requester or an author of the case" : signerId(signer)}`;
  const named = entries.flatMap((e) => {
    const verb = sameAs(signerOf(e.actor), f.about) ? authored(e) : null;
    return verb === null ? [] : [`${verb} at seq ${e.seq}`];
  });
  const more = named.length > MAX_NAMED ? `, and ${named.length - MAX_NAMED} more` : "";
  return `not-author: ${who} ${named.slice(0, MAX_NAMED).join(", ")}${more}`;
}

export interface CheckedSignOff { signer: Signer; seat: string; by_policy: SodClause[]; rule: EffectiveRule; at: string }

/**
 * Whether `actor` may sign the gate the run waits at now, as a seat, with this choice, at `at` (the commit's time): a person or a persona,
 * a seat held at `at` that the rule accepts, the option's conditions and expiry rules, and separation of duties from the case's own ledger
 * (or the single-signer policy, recorded as by_policy). Throws SignRefused naming the reason; writes nothing.
 */
export function checkSignoff(session: CaseSession, org: Org, actor: Actor, input: SignInput, at: string, rule: EffectiveRule): CheckedSignOff {
  const state = session.state;
  const paused = notSigningNow(state, rule);
  if (paused !== null) throw new SignRefused(paused);
  const signer = signerOf(actor);
  if (signer === null) throw new SignRefused("only a person, or a persona in a synthetic setup, signs a gate");
  const seat = signingSeat(org, rule, signer, at, input.seat);
  if ("problem" in seat) throw new SignRefused(seat.problem);
  if (input.note !== undefined && (typeof input.note !== "string" || input.note.length > DECISION_LIMITS.note_chars)) {
    throw new SignRefused(`a note is at most ${DECISION_LIMITS.note_chars} characters`);
  }
  const conditions = input.conditions ?? [];
  const expiry = input.expiry ?? null;
  if (rule.options === null) {
    if (input.option !== undefined || conditions.length > 0 || expiry !== null) throw new SignRefused("this gate offers no options: sign it without an option, conditions or an expiry");
  } else {
    const ids = rule.options.map((o) => o.id).join(", ");
    if (input.option === undefined) throw new SignRefused(`this gate decides: name an option (${ids})`);
    const option = rule.options.find((o) => o.id === input.option);
    if (option === undefined) throw new SignRefused(`${input.option} is not an option of this gate (${ids})`);
    if (!Array.isArray(conditions)) throw new SignRefused("conditions is a list of text");
    const problem = signoffProblem(option, conditions, expiry, at, input.note);
    if (problem !== null) throw new SignRefused(problem);
  }
  const entries = session.entries();
  const verdict = sodVerdict(org, rule, signer, at, sodContextOf(entries, state.seq + 1));
  if ("problem" in verdict) {
    const named = verdict.failures.map((f) => failureText(entries, f, signer)).join("; ");
    const hint = "person" in signer && org.personas.length === 0
      ? `; another person signs, or ${org.id === SMALL_ORG_ID ? "an org file of one person" : "an org of one person"} sets policy single_signer_sod: true`
      : "";
    throw new SignRefused(`separation of duties: ${named}${hint}`);
  }
  if (rule.each_seat === true) {
    const together = [...currentSignOffs(state, rule).map((x) => ({ signer: x.signer, seat: x.seat })), { signer, seat: seat.seat }];
    const why = eachSeatProblem(org, rule, together);
    if (why !== null) throw new SignRefused(why);
  }
  return { signer, seat: seat.seat, by_policy: verdict.by_policy, rule, at };
}

/** The gate.signed payload of a checked sign-off: each optional field only when it holds something. */
export function signedPayload(c: CheckedSignOff, input: SignInput, place: { draft_hash: string | null; plan: string | null }, played_by?: string): Payloads["gate.signed"] {
  const conditions = input.conditions ?? [];
  return {
    gate: c.rule.gate === "handoff" ? "publish" : c.rule.gate, stage: c.rule.stage, seat: c.seat, draft_hash: place.draft_hash, plan: place.plan,
    ...(input.option !== undefined ? { option: input.option } : {}),
    ...(conditions.length > 0 ? { conditions: [...conditions] } : {}),
    ...(input.expiry !== undefined && input.expiry !== null ? { expiry: input.expiry } : {}),
    ...(input.note !== undefined && input.note !== "" ? { note: input.note } : {}),
    ...(played_by !== undefined ? { simulated: true as const, played_by } : {}),
    ...(c.by_policy.length > 0 ? { by_policy: [...c.by_policy] } : {}),
  };
}

/** The sign-off the fold will read from a gate.signed written at `seq` with this payload. */
export function signOffOf(seq: number, signer: Signer, p: Payloads["gate.signed"], ts: string): SignOffState {
  return {
    seq, ts, gate: p.gate, stage: p.stage, signer, seat: p.seat, draft_hash: p.draft_hash, plan: p.plan,
    ...(p.option !== undefined ? { option: p.option } : {}),
    ...(p.conditions !== undefined ? { conditions: [...p.conditions] } : {}),
    ...(p.expiry !== undefined ? { expiry: p.expiry } : {}),
    ...(p.note !== undefined ? { note: p.note } : {}),
    ...(p.terms !== undefined ? { terms: p.terms } : {}),
    ...(p.simulated === true ? { simulated: true as const } : {}),
    ...(p.played_by !== undefined ? { played_by: p.played_by } : {}),
    ...(p.by_policy !== undefined ? { by_policy: [...p.by_policy] } : {}),
  };
}

/**
 * Whether the quorum is complete once `added` is counted with the current wait's sign-offs (a signer's later one replaces their earlier), the
 * sign-offs that count, and at a decision gate the decision. Throws SignRefused when the signers' choices together cannot be a decision.
 */
export function quorumAfter(state: Readonly<CaseState>, rule: EffectiveRule, added: SignOffState): { complete: boolean; decision: Decision | null; counted: SignOffState[] } {
  const all = latestSignOffs([...currentSignOffs(state, rule), added] as SignOff[]) as SignOffState[];
  if (rule.options === null) {
    const q = quorumOf(rule, all);
    return { complete: q.met, decision: null, counted: q.counted as SignOffState[] };
  }
  const d = decisionOf(rule, all);
  if (d === null) return { complete: false, decision: null, counted: all };
  if ("problem" in d) throw new SignRefused(d.problem);
  const seqs = new Set(d.signed_by.map((x) => x.seq));
  return { complete: true, decision: d, counted: all.filter((x) => seqs.has(x.seq)) };
}

/**
 * The entries of a sign-off's commit, the sign-off first: each entry after it names it as its cause (slice 17). The ledger records no commit
 * of its own, and two commits at one instant (a frozen clock) are otherwise one run of equal times; this link is the commit's bounds, written
 * only in a commit that holds a gate.signed, so every ledger before it reads as it did.
 */
export function signedCommit(entries: EntryInput[], signedSeq: number): EntryInput[] {
  return entries.map((e, i) => (i === 0 ? e : { ...e, cause: signedSeq }));
}
