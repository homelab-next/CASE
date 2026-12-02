// The commands of an action (slice 25, task 4): a person REQUESTS an action (a typed kind, one exact target and a reason), each seat of the execute stage's rule APPROVES it (a person who holds the seat, or a persona of that seat in
// a synthetic setup, recorded simulated), and a person EXECUTES it: the simulator answers accepted or refused, the case records `action.executed`, and the action is entered in the setup's action store, which re-makes the world lake.
// No code path signs, approves, executes or retries for anyone: every function here is called by a person's command (the server's, or the CLI's). The connector, the store and the world are the HOST's (src/modules/response/host.ts,
// handed in by compose); this file imports none of them, so nothing here can read the effect table or the pristine lake.
import { actionSodProblem, executionProblems, executionSourceProblem, proofContext, storedExecutionProblem } from "../core/action-proof";
import { frozenRefusal } from "../core/evidence";
import { ACTION_LIMITS, EXECUTE_CONNECTOR, isEffectAction, nextRequestId, targetSpellingProblem, TARGET_TYPE } from "../core/actions";
import { fullPayloadProblem, requestHashOf, signHashOf } from "../core/actions-hash";
import type { EffectAction, TargetStateName } from "../core/actions";
import { ActionRefused } from "../core/actstore";
import { eachSeatProblem, executeRule, ALL_SEATS, qualifies, signerKey, smallOrg, SMALL_ORG_ID } from "../core/org";
import type { EffectiveRule, Org, Signer } from "../core/org";
import type { ScopeRecord } from "../core/scope";
import type { CaseSession } from "../core/session";
import { loopOf, signsInSeatOrder } from "../core/state";
import type { ActionSign } from "../core/state/actions";
import type { Actor, EntryInput } from "../core/types";
import type { EngineDeps } from "./engine";
import { isSigner, signing } from "./evidence";
import type { StageManifest } from "./manifests";
import { boundOrg } from "./signoff";

export { ActionRefused };
const fail = (why: string): never => { throw new ActionRefused(why); };
export interface ConnectorAnswer { result: "accepted" | "refused"; reason: string | null; before: TargetStateName | null; after: TargetStateName | null }
export interface StoreHead { seq: number; hash: string }
/**
 * What an action is handed to: the host's (compose's). The simulator is the one connector; the interface is shaped so a lab connector could be added behind this same human-approved stage, and none is built.
 * `refusal` says why the connector would not act on this exact kind and target in this case (not a synthetic setup, no simulated clock, a target that is no member of the inventory); `execute` is the connector's answer
 * and never says whether any activity stopped; `enter` writes the executed action into the store and applies the world (idempotent by its source), the store running `check` (the source's proof, read from the case's ledger now)
 * inside its own transaction: the STORE is the authority across processes, the in-process mutex below only a cheap first line; `entered` is the store's own mirror, by source.
 */
export interface ActionHost {
  head(): StoreHead;
  refusal(clock: unknown, kind: EffectAction, target: string): string | null;
  execute(clock: unknown, kind: EffectAction, target: string): Promise<ConnectorAnswer>;
  enter(source: { case: string; seq: number; hash: string }, req: { kind: EffectAction; target: string; at: string; actor: string }, check: () => string | null): { fresh: boolean };
  entered(): readonly { case: string; seq: number; hash: string; kind: EffectAction; target: string }[];
  /** One critical section per action store: in this process a mutex, and (on a real host) the store's write lock held across `fn`, so another process waits; `fn` runs alone, so the connector's state check, the case's record and the store's entry are one step for every case that shares the store (a second action on the same target sees the first). */
  exclusive<T>(fn: () => Promise<T>): Promise<T>;
}
/** A mutex: calls run one after another, in the order they were made, whether an earlier one succeeded or threw. */
export function makeExclusive(): ActionHost["exclusive"] {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(fn, fn);
    tail = run.then(() => undefined, () => undefined);
    return run;
  };
}
export type ActionDeps = Pick<EngineDeps, "pipeline" | "loops" | "config">;

// ---------- the rule ----------
/** The loop id the case runs, as the gates read it. */
const loopId = (session: CaseSession, deps: ActionDeps): string => (deps.loops === undefined ? deps.pipeline.id : loopOf(session.state, deps.config.loops.default));
/** The execute stage of the case's pipeline, or a sentence. */
export function executeStageOf(deps: Pick<ActionDeps, "pipeline">): StageManifest | string {
  const st = deps.pipeline.stages.find((s) => s.role === "execute");
  return st === undefined ? "this case's loop has no execute stage: no action is taken in it" : st;
}
/** The rule the approvals follow: the execute stage's signers under the org the run bound; a sentence when none can be used. */
export function actionRuleOf(session: CaseSession, deps: ActionDeps): { rule: EffectiveRule; org: Org } | string {
  const st = executeStageOf(deps);
  if (typeof st === "string") return st;
  const org = boundOrg(session) ?? smallOrg("person");
  const rule = executeRule(st, boundOrg(session), loopId(session, deps), st.id);
  return "problem" in rule ? rule.problem : { rule, org };
}
const orgOfActor = (session: CaseSession, actor: Actor): Org => boundOrg(session) ?? smallOrg(actor.id);

/** Which of the rule's seat kinds no sign-off covers yet (what an approval still waits for), and whether the approvals are complete. */
export function approvalStatus(org: Org, rule: EffectiveRule, signs: readonly ActionSign[]): { complete: boolean; missing: string[]; problem: string | null } {
  const seatOf = (id: string) => org.seats.find((s) => s.id === id);
  const covered = (k: string): boolean => signs.some((x) => { const s = seatOf(x.seat); return s !== undefined && (s.acts_as.includes(ALL_SEATS) || s.acts_as.includes(k)); });
  const missing = rule.seats.filter((k) => !covered(k));
  const problem = eachSeatProblem(org, rule, signs.map((x) => ({ signer: x.signer, seat: x.seat })));
  const complete = problem === null && signs.length === rule.seats.length && missing.length === 0;
  return { complete, missing, problem };
}

// ---------- request ----------
export interface RequestInput { actor: Actor; kind: string; target: string; reason: string }
const SIM_ONLY = "an action is taken only in a synthetic setup, through the simulator";
/** The scope's members for a kind, when the loop requires a signed scope; null when it does not. */
function scopeFor(session: CaseSession): { required: boolean; record: ScopeRecord | null } {
  const bound = session.state.loop.bound;
  let required = false;
  if (bound !== null) {
    try { required = (JSON.parse(session.blobs.text(bound.lock.blob)) as { scope?: unknown }).scope === "required"; } catch { required = false; }
  }
  const sc = session.state.plan.scope;
  return { required, record: sc === undefined || session.state.plan.status !== "accepted" ? null : sc.record };
}

/** The guards every command of an action shares: a person, the case's simulated clock, the connector's own refusal, a frozen matter. */
function commonRefusal(session: CaseSession, host: ActionHost | null, kind?: EffectAction, target?: string): string | null {
  if (host === null) return `${SIM_ONLY}: this workbench has no simulator (the setup was not built with --effects)`;
  if (session.state.clock === undefined) return `${SIM_ONLY}: the case does not run on a simulated clock`;
  const frozen = frozenRefusal(session.state as never);
  if (frozen !== null) return `a frozen matter changes nothing: ${frozen}`;
  if (kind !== undefined && target !== undefined) {
    const why = host.refusal({ mode: "sim", start: session.state.clock.start }, kind, target);
    if (why !== null) return why;
  }
  return null;
}

/** A person's request of an action: a typed kind, one exact target, a reason. Writes `action.requested` and returns its id. */
export function requestAction(session: CaseSession, host: ActionHost | null, deps: ActionDeps, input: RequestInput): { id: string; request_hash: string } {
  const { actor, kind, target, reason } = input;
  if (actor.kind !== "human") fail("only a person requests an action; a script, a model or a persona does not");
  if (!isEffectAction(kind)) return fail(`the kind ${JSON.stringify(kind)} is not one of isolate_host or disable_account, spelled exactly`);
  const bad = targetSpellingProblem(kind, target);
  if (bad !== null) return fail(bad);
  const why = commonRefusal(session, host, kind, target);
  if (why !== null) return fail(why);
  if (typeof reason !== "string" || reason === "" || reason.length > ACTION_LIMITS.reason_chars || reason !== reason.trim()) fail(`the reason is a trimmed text of 1 to ${ACTION_LIMITS.reason_chars} characters`);
  const st = executeStageOf(deps);
  if (typeof st === "string") fail(st);
  const a = session.state.actions;
  const count = a?.order.length ?? 0;
  if (count >= ACTION_LIMITS.per_case) fail(`a case makes at most ${ACTION_LIMITS.per_case} action requests`);
  if (Object.values(a?.requests ?? {}).some((r) => r.kind === kind && r.target === target && a!.executed[r.id]?.payload.result === "accepted")) fail(`${kind} on ${target} is already done in this case`);
  if (session.state.run.status === "finished") fail("the case's run is finished: an action is requested while the run is going");
  const sc = scopeFor(session);
  if (sc.required) {
    if (sc.record === null) return fail("this loop requires a signed scope, and no plan is signed with one: no action names a target before its scope is signed");
    const members = TARGET_TYPE[kind] === "host" ? sc.record.hosts : sc.record.accounts;
    if (!members.includes(target)) return fail(`${JSON.stringify(target)} is outside the signed scope (${TARGET_TYPE[kind] === "host" ? "hosts" : "accounts"}: ${members.join(", ") || "none"})`);
  }
  const id = nextRequestId(count);
  const payload = { id, kind, target, reason, request_hash: requestHashOf({ id, kind, target, reason }) };
  const problem = fullPayloadProblem("action.requested", payload);
  if (problem !== null) return fail(problem);
  session.commit(() => [{ type: "action.requested", actor, payload } as EntryInput]);
  const r = session.state.actions?.requests[id];
  if (r === undefined) return fail("the request was not accepted into the case record");
  return { id, request_hash: r.request_hash };
}

// ---------- approve ----------
export interface ApproveInput { actor: Actor; id: string; seat: string; played_by?: string }
/** One seat's approval of a request: a person who holds the seat, or a persona of that seat in a synthetic setup. Each seat once, one signer from each seat kind the rule names (each_seat). */
export function approveAction(session: CaseSession, host: ActionHost | null, deps: ActionDeps, input: ApproveInput): { id: string; complete: boolean } {
  const { actor, id, seat } = input;
  if (!isSigner(actor)) fail("only a person, or a persona in a synthetic setup, approves an action");
  const why = commonRefusal(session, host);
  if (why !== null) return fail(why);
  const a = session.state.actions;
  const req = typeof id === "string" && a !== undefined && Object.hasOwn(a.requests, id) ? a.requests[id]! : undefined;
  if (req === undefined) return fail(`there is no request ${JSON.stringify(id)} in this case (an id is A- and four digits)`);
  if (Object.hasOwn(a!.executed, id)) fail(`${id} is executed already`);
  const got = actionRuleOf(session, deps);
  if (typeof got === "string") return fail(got);
  const { rule, org } = got;
  const signs = a!.signs[id]!;
  if (signs.some((x) => x.seat === seat)) fail(`the ${seat} has signed ${id} already`);
  const me: Signer = actor.kind === "human" ? { person: actor.id } : { persona: actor.id };
  if (signs.some((x) => signerKey(x.signer) === signerKey(me))) fail("one signer cannot approve for two seats of an action");
  if (signs.length >= ACTION_LIMITS.signs_per_action) fail(`an action has at most ${ACTION_LIMITS.signs_per_action} approvals`);
  const at = session.now();
  const sim = signing(session, actor, seat, at, input.played_by);
  const problem = org.id === SMALL_ORG_ID ? null : qualifies(org, rule, me, seat, at);
  if (problem !== null) return fail(problem);
  const sodWhy = actionSodProblem(org, rule, session.entries(0), id, me, sim.played_by ?? null, at, session.head().seq + 1);
  if (sodWhy !== null) return fail(sodWhy);
  const each = eachSeatProblem(org, rule, [...signs.map((x) => ({ signer: x.signer, seat: x.seat })), { signer: me, seat }]);
  if (each !== null) return fail(each);
  const payload = { id, seat, request_hash: req.request_hash, ...sim };
  const bad = fullPayloadProblem("action.signed", payload);
  if (bad !== null) return fail(bad);
  session.commit(() => [{ type: "action.signed", actor, payload } as EntryInput], { at });
  const now = session.state.actions?.signs[id] ?? [];
  if (!now.some((x) => signerKey(x.signer) === signerKey(me))) return fail("the approval was not accepted into the case record");
  return { id, complete: approvalStatus(org, rule, now).complete };
}

// ---------- execute ----------
export interface ExecuteInput { actor: Actor; id: string }
export interface ExecuteResult { id: string; result: "accepted" | "refused"; reason: string | null; before: TargetStateName | null; after: TargetStateName | null; entered: boolean }

/**
 * Enters the case's accepted executions the store has not yet entered, once each by its source: what completes an execution a stop cut short. It COMPLETES only what the case-side gate allowed: before an execution is entered
 * (and so applied to the world) the shared proof (src/core/action-proof.ts, what verify and the live command recompute) must hold, and the connector must not refuse the kind and target; one that fails is not entered and is
 * said through `say`, once, as a sentence. An execution the fold did not take is said too. Idempotent; returns the ids it entered.
 */
export function completeExecutions(session: CaseSession, host: ActionHost, say: (sentence: string) => void = () => undefined): string[] {
  const out: string[] = [];
  const have = new Set(host.entered().map((e) => `${e.case}#${e.seq}#${e.hash}`));
  const all = session.entries(0);
  for (const sk of session.state.skipped) {
    const e = all.find((x) => x.seq === sk.seq);
    if (e !== undefined && e.type === "action.executed" && !have.has(`${session.id}#${e.seq}#${e.hash}`)) say(`${session.id} entry ${e.seq}: an execution of ${String((e.payload as { id?: unknown } | null)?.id)} the case's fold did not take (${sk.reason}); it is not applied`);
  }
  for (const x of Object.values(session.state.actions?.executed ?? {})) {
    if (x.payload.result !== "accepted") continue;
    const e = all.find((y) => y.seq === x.seq);
    const r = session.state.actions!.requests[x.payload.id];
    if (e === undefined || e.seq !== x.seq || r === undefined || have.has(`${session.id}#${e.seq}#${e.hash}`)) continue;
    const proof = storedExecutionProblem(session.dir, all, x.seq) ?? (session.state.clock === undefined ? "the case does not run on a simulated clock" : host.refusal({ mode: "sim", start: session.state.clock.start }, r.kind, r.target));
    if (proof !== null) { say(`${session.id} ${x.payload.id}: an accepted execution that does not stand on the case's own record (${proof}); it is not entered in the action store and not applied to the world`); continue; }
    const req = { kind: r.kind, target: r.target, at: x.ts, actor: x.by };
    try { host.enter({ case: session.id, seq: e.seq, hash: e.hash }, req, checkOf(session, host, e, req)); } catch (err) {
      if (!(err instanceof ActionRefused)) throw err;
      say(`${session.id} ${x.payload.id}: the action store refused the entry (${err.message}); it is not applied`);
      continue;
    }
    out.push(x.payload.id);
  }
  return out;
}

/** The sentence that says why a stored execution of `session` at `seq` does not stand (the shared proof), or null. The host's world is derived only from store entries this passes. */
export function sourceProblem(session: CaseSession, source: { seq: number; hash: string }, kind: EffectAction, target: string): string | null {
  const all = session.entries(0);
  const e = all.find((x) => x.seq === source.seq);
  if (e === undefined || e.hash !== source.hash || e.type !== "action.executed") return `the case holds no action.executed at entry ${source.seq} with the hash the store names`;
  const x = Object.values(session.state.actions?.executed ?? {}).find((y) => y.seq === source.seq);
  const r = x === undefined ? undefined : session.state.actions!.requests[x.payload.id];
  if (x === undefined || r === undefined || x.payload.result !== "accepted" || r.kind !== kind || r.target !== target) return "the case's fold holds no accepted execution of that kind and target there";
  return storedExecutionProblem(session.dir, all, source.seq);
}

/** The check the store runs inside its transaction for an execution of `session` (its ledger read from disk then, not the session's cached state), and the connector's own refusal. */
const checkOf = (session: CaseSession, host: ActionHost, source: { seq: number; hash: string }, req: { kind: EffectAction; target: string; at: string; actor: string }) => (): string | null =>
  executionSourceProblem(session.dir, source, req) ?? (session.state.clock === undefined ? "the case does not run on a simulated clock" : host.refusal({ mode: "sim", start: session.state.clock.start }, req.kind, req.target));

/**
 * A person's execution of a fully approved request. It re-checks everything (the person, the approvals, the clock, the freeze, the scope, the connector's own refusal), asks the simulator, writes `action.executed` with the
 * connector's answer and the action store's head, then enters an accepted action in the store, which re-makes the world. A stop between the two is completed by `completeExecutions`. One execution of a request, whatever its result.
 */
export async function executeAction(session: CaseSession, host: ActionHost | null, deps: ActionDeps, input: ExecuteInput): Promise<ExecuteResult> {
  if (host === null) return executeLocked(session, host, deps, input);
  return host.exclusive(() => executeLocked(session, host, deps, input));
}

async function executeLocked(session: CaseSession, host: ActionHost | null, deps: ActionDeps, input: ExecuteInput): Promise<ExecuteResult> {
  const { actor, id } = input;
  if (actor.kind !== "human") fail("only a person executes an action; a script, a model or a persona does not");
  const a = session.state.actions;
  const req = typeof id === "string" && a !== undefined && Object.hasOwn(a.requests, id) ? a.requests[id]! : undefined;
  if (req === undefined) return fail(`there is no request ${JSON.stringify(id)} in this case (an id is A- and four digits)`);
  if (host === null) return fail(commonRefusal(session, host)!);
  const done = a!.executed[id];
  if (done !== undefined) {
    // already executed: complete the store's entry if a stop cut it short, then say so
    const entered = done.payload.result === "accepted" ? completeExecutions(session, host).includes(id) : false;
    return fail(`${id} is executed already${entered ? " (its entry in the action store was completed now)" : ""}`);
  }
  const why = commonRefusal(session, host, req.kind, req.target);
  if (why !== null) return fail(why);
  const got = actionRuleOf(session, deps);
  if (typeof got === "string") return fail(got);
  const signs = signsInSeatOrder(a!.signs[id]!);
  const st = approvalStatus(got.org, got.rule, signs);
  if (!st.complete) return fail(`the approvals are incomplete: ${id} still waits for ${st.missing.length > 0 ? `the ${st.missing.join(" and the ")}` : "one signer from each seat"}${st.problem === null ? "" : ` (${st.problem})`}`);
  if (signs.some((x) => a!.requests[id]!.request_hash !== req.request_hash)) fail("an approval is for another request hash");
  // the same recomputation verify and recovery make, before the connector is asked: the request, every approval held to the org and the rule as the run bound them, the hashes, the instants, the freeze, the target
  const proof = executionProblems(proofContext(session.dir, session.entries(0)), id, { seq: session.head().seq + 1, ts: session.now(), actor, request_hash: req.request_hash })[0];
  if (proof !== undefined) return fail(`${id} does not stand on the case's own record: ${proof.why}`);
  const clock = { mode: "sim", start: session.state.clock!.start };
  const answer = await host.execute(clock, req.kind, req.target);
  const at = session.now();
  const head = host.head();
  const payload = {
    id, request_hash: req.request_hash, sign_hashes: signs.map((x) => signHashOf(session.entries(x.seq - 1, 1)[0]!.payload)), connector: EXECUTE_CONNECTOR, result: answer.result, reason: answer.reason,
    before: answer.before, after: answer.after, world: { head },
  };
  const bad = fullPayloadProblem("action.executed", payload);
  if (bad !== null) return fail(bad);
  const wrote = session.commit(() => [{ type: "action.executed", actor, payload } as EntryInput], { at })[0]!;
  const entry = { kind: req.kind, target: req.target, at, actor: actor.id };
  const fresh = answer.result === "accepted" ? host.enter({ case: session.id, seq: wrote.seq, hash: wrote.hash }, entry, checkOf(session, host, wrote, entry)).fresh : false;
  return { id, result: answer.result, reason: answer.reason, before: answer.before, after: answer.after, entered: fresh };
}
