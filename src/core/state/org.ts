// Seats in the fold (slice 17): the org a run bound, the sign-offs of the gate the run waits at, the decisions recorded, and who asked for the
// case. The fold only records: who may sign which seat, separation of duties and quorum are checked by the sign-off command and by verify,
// from the same pure functions (src/core/org.ts). Browser-safe: no runtime imports from outside src/core.
import { OPTION_CONDITIONS, OPTION_EXPIRY, SOD_CLAUSES } from "../org";
import type { EffectiveRule, SignOff, Signer, SodClause, SodContext } from "../org";
import { GATES } from "../types";
import type { Actor, BlobRef, Entry } from "../types";
import { isBool, isNum, isObj, isOneOf, isStr, isStrList, isStrOrNull, isTermsHash, recordSkip } from "./guards";
import { isBlobRefShape } from "./shapes";
import type { CaseState } from "./types";

/** One sign-off of the current wait, as its `gate.signed` gave it; each optional field only when the entry has it. */
export interface SignOffState extends SignOff {
  ts: string; gate: "plan" | "publish"; stage: string; draft_hash: string | null; plan: string | null; note?: string; played_by?: string; terms?: string;
}
export interface OrgState {
  /** The org the latest run bound; null: the small-org default (no `org.bound`). */
  bound: { org: string; version: number; hash: string; blob: BlobRef; synthetic: boolean; seq: number } | null;
  /** The gate the run waits at, when it has a rule, with the latest sign-off of each signer since its `gate.waiting`. */
  wait: { gate: "plan" | "publish"; stage: string; rule: EffectiveRule; seq: number; signoffs: SignOffState[] } | null;
  decisions: { seq: number; stage: string; draft_hash: string; option: string; simulated: boolean }[];
  /** `case.created.requested_by`, when the case names one. */
  requested_by: Signer | null;
}

export function initialOrg(): OrgState {
  return { bound: null, wait: null, decisions: [], requested_by: null };
}

// ---------- shapes ----------
/** The gates a rule may name: every gate but adopt. */
const SIGN_GATES = GATES.filter((g): g is "plan" | "publish" => g !== "adopt");
const isClauses = (x: unknown): x is SodClause[] => Array.isArray(x) && x.every((c) => isOneOf(c, SOD_CLAUSES));
const opt = (x: Record<string, unknown>, key: string, ok: (v: unknown) => boolean): boolean => !Object.hasOwn(x, key) || ok(x[key]);
const isTrue = (x: unknown): boolean => x === true;

/** Exactly one of a person or a persona, by id. */
export const isSigner = (x: unknown): x is Signer => {
  if (!isObj(x)) return false;
  const keys = Object.keys(x);
  return keys.length === 1 && (keys[0] === "person" || keys[0] === "persona") && isStr(x[keys[0]]);
};

const isOption = (x: unknown): boolean =>
  isObj(x) && isStr(x.id) && isStr(x.title) && isOneOf(x.conditions, OPTION_CONDITIONS) && isOneOf(x.expiry, OPTION_EXPIRY);

export const isEffectiveRule = (x: unknown): x is EffectiveRule =>
  isObj(x) && isOneOf(x.gate, SIGN_GATES) && isStr(x.stage) && isStrList(x.seats) && Number.isSafeInteger(x.quorum) && (x.quorum as number) >= 1 && (x.quorum as number) <= 5
  && isClauses(x.sod) && (x.options === null || (Array.isArray(x.options) && x.options.every(isOption)))
  && opt(x, "each_seat", isTrue) && isObj(x.from) && isBool(x.from.stage) && isStrList(x.from.org);

const isSignedBy = (x: unknown): boolean =>
  isObj(x) && Number.isSafeInteger(x.seq) && isStr(x.seat) && isSigner(x.signer) && opt(x, "simulated", isTrue) && opt(x, "by_policy", isClauses);

/**
 * Why an entry's seats fields are not the shape slice 17 defines, or null: the three entries of seats, and the optional fields it adds to
 * case.created, gate.waiting and product.published. An entry with such a problem is skipped whole (apply.ts), so no reducer reads half of it.
 * Every entry of a ledger from before slice 17 has none of these and passes.
 */
export function seatsShapeProblem(entry: Entry): string | null {
  const p = entry.payload as unknown as Record<string, unknown>;
  const bad = `malformed ${String(entry.type)}`;
  switch (entry.type) {
    case "case.created":
      return opt(p, "requested_by", isSigner) ? null : bad;
    case "gate.waiting":
      return opt(p, "signers", (r) => isEffectiveRule(r) && r.gate === p.gate) && opt(p, "manifest", isBlobRefShape) ? null : bad;
    case "product.published":
      return opt(p, "simulated", isTrue) ? null : bad;
    case "org.bound":
      return isStr(p.org) && isNum(p.version) && isStr(p.hash) && isBlobRefShape(p.blob) && opt(p, "synthetic", isTrue) ? null : bad;
    case "gate.signed":
      return isOneOf(p.gate, SIGN_GATES) && isStr(p.stage) && isStr(p.seat) && isStrOrNull(p.draft_hash) && isStrOrNull(p.plan)
        && opt(p, "option", isStr) && opt(p, "conditions", isStrList) && opt(p, "expiry", isStr) && opt(p, "note", isStr)
        && opt(p, "simulated", isTrue) && opt(p, "played_by", isStr) && opt(p, "by_policy", isClauses) && opt(p, "terms", isTermsHash) ? null : bad;
    case "decision.recorded":
      return isStr(p.stage) && isStr(p.draft_hash) && isStr(p.option) && isStrList(p.conditions) && isStrOrNull(p.expiry) && isStrList(p.authority)
        && Array.isArray(p.signed_by) && p.signed_by.every(isSignedBy) ? null : bad;
    default:
      return null;
  }
}

/** The signer an actor is: a person for a human, a persona for a persona; null for the workbench and an agent, which never sign. */
export function signerOf(actor: Actor): Signer | null {
  if (actor.kind === "human") return { person: actor.id };
  if (actor.kind === "persona") return { persona: actor.id };
  return null;
}

const sameSigner = (a: Signer, b: Signer): boolean => ("person" in a ? "person" in b && a.person === b.person : "persona" in b && a.persona === b.persona);

// ---------- the reducer ----------
const withOrg = (s: CaseState, change: Partial<OrgState>): CaseState => ({ ...s, org: { ...s.org, ...change } });

/** The sign-off a `gate.signed` records, its optional fields only when given. */
function signOffOf(entry: Entry & { type: "gate.signed" }, signer: Signer): SignOffState {
  const p = entry.payload;
  return {
    seq: entry.seq, ts: entry.ts, gate: p.gate, stage: p.stage, signer, seat: p.seat, draft_hash: p.draft_hash, plan: p.plan,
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

/** The bound org, the current wait's sign-offs, the decisions and the requester. Shapes were checked before any reducer ran (seatsShapeProblem). */
export function applyOrg(s: CaseState, entry: Entry): CaseState {
  switch (entry.type) {
    case "case.created": {
      const r = entry.payload.requested_by;
      return r === undefined ? s : withOrg(s, { requested_by: "person" in r ? { person: r.person } : { persona: r.persona } });
    }
    case "org.bound": {
      const { org, version, hash, blob } = entry.payload;
      const ref: BlobRef = blob.media === undefined ? { blob: blob.blob, bytes: blob.bytes } : { blob: blob.blob, bytes: blob.bytes, media: blob.media };
      return withOrg(s, { bound: { org, version, hash, blob: ref, synthetic: entry.payload.synthetic === true, seq: entry.seq } });
    }
    case "gate.waiting": {
      const rule = entry.payload.signers;
      if (rule === undefined || entry.payload.gate === "adopt") return s.org.wait === null ? s : withOrg(s, { wait: null });
      return withOrg(s, { wait: { gate: entry.payload.gate, stage: rule.stage, rule: structuredClone(rule), seq: entry.seq, signoffs: [] } });
    }
    case "gate.signed": {
      const signer = signerOf(entry.actor);
      if (signer === null) return recordSkip(s, entry, "a sign-off is a person's or a persona's");
      const w = s.org.wait;
      if (w === null || w.gate !== entry.payload.gate || w.stage !== entry.payload.stage) return s;
      // a signer's later sign-off replaces their earlier one in this wait
      const signoffs = [...w.signoffs.filter((x) => !sameSigner(x.signer, signer)), signOffOf(entry, signer)];
      return withOrg(s, { wait: { ...w, signoffs } });
    }
    case "decision.recorded": {
      const { stage, draft_hash, option, signed_by } = entry.payload;
      return withOrg(s, { decisions: [...s.org.decisions, { seq: entry.seq, stage, draft_hash, option, simulated: signed_by.some((x) => x.simulated === true) }] });
    }
    // a new draft while a publish gate waits keeps the wait: its count starts again because only the sign-offs on the latest draft count
    // (currentSignOffs). A draft that review has not passed starts a stage in the same commit, and that stage leaves the gate.
    case "stage.started":
    case "gate.passed":
    case "run.finished":
      return s.org.wait === null ? s : withOrg(s, { wait: null });
    default:
      return s;
  }
}

// ---------- separation of duties from the ledger ----------
const AUTHORING: ReadonlySet<string> = new Set(["plan.accepted", "draft.revised", "finding.overruled", "review.ruled", "question.answered", "challenge.answered"]);

/** Whether an entry makes its actor an author of the case (plan §3), when that actor is a person or a persona. */
function authors(e: Entry): boolean {
  if (AUTHORING.has(e.type)) return true;
  if (e.type === "gate.signed") return isObj(e.payload) && e.payload.gate === "plan";
  if (e.type === "card.created") return isObj(e.payload) && isObj(e.payload.card) && e.payload.card.made_by === "human";
  return false;
}

/**
 * Who asked for the case and who authored it, from the entries before `uptoSeq`. The requester is `case.created.requested_by` when written,
 * else the actor of case.created (a case the workbench made is requested by its actor's id, read as a person's), judged at the case's
 * creation (`requested_at`). The authors are every person or persona who accepted the plan, signed a plan gate, revised a draft, made a
 * statement card, overruled a finding, ruled on a conflict, answered a question or answered a challenge. An agent is never an author, nor is
 * the workbench: the person who steered the agent is.
 */
export function sodContextOf(entries: readonly Entry[], uptoSeq: number): SodContext {
  let requester: Signer = { person: "" };
  let requested_at: string | undefined;
  const out: { signer: Signer; at: string }[] = [];
  for (const e of entries) {
    if (!isObj(e) || !isObj(e.actor) || e.seq >= uptoSeq) continue;
    if (e.type === "case.created") {
      if (requested_at !== undefined) continue;
      const r = isObj(e.payload) ? (e.payload as { requested_by?: unknown }).requested_by : undefined;
      requester = isSigner(r) ? r : signerOf(e.actor) ?? { person: e.actor.id };
      requested_at = e.ts;
      continue;
    }
    const signer = signerOf(e.actor);
    if (signer !== null && authors(e)) out.push({ signer, at: e.ts });
  }
  return requested_at === undefined ? { requester, authors: out } : { requester, requested_at, authors: out };
}
