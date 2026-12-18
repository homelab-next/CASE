import { tagCard, untagCard } from "../core/tags";
import { reconcileStanding } from "../pipeline/standing";
import type { Json } from "../core/canonical";
import { Refused } from "../core/refused";
import { validate } from "../core/schema";
import { latestDraft, runConflicts } from "../core/state";
import type { Schema } from "../core/schema";
import type { CaseSession } from "../core/session";
import type { Workbench } from "../core/workbench";
import { MARKINGS } from "../core/types";
import type { Actor, Marking, ModelChoice, Product } from "../core/types";
import type { SignedShort } from "../core/wire";
import { THEN_ADVANCE } from "../pipeline/contract";
import type { EngineCommand } from "../pipeline/contract";
import type { Engine } from "../pipeline/engine";
import type { EngineDeps } from "../pipeline/engine";
import type { Approved } from "../pipeline/publish";
import { NO_SEATS, ruleAtGate } from "../pipeline/signoff";
import type { SignInput } from "../pipeline/signoff";
import type { CaseHub } from "./hub";
import { addLane, discardCard, keepCard, moveCard, pinCard, removeLane, renameLane, restoreCard, sendBackCard, setTarget, undo } from "./triage";
import { modelsFor, neededAt } from "./views";

export interface CommandContext {
  hub: CaseHub; case: string; session: CaseSession; engine: Engine; deps: EngineDeps; actor: Extract<Actor, { kind: "human" }>;
  /** The workbench, compose's reload (the roots again, in place, after a file is written into one; the new problems) and the value of every secret the workbench holds. */
  wb: Workbench; reload: () => string[]; secrets: () => readonly string[];
}
export interface CommandDef {
  /** JSON Schema (src/core/schema.ts) for the args object; additionalProperties is always false. */
  args: Schema;
  /** Whether the server calls engine.advance() in the background once perform has returned. */
  then: "advance" | "nothing";
  /** Slow checks, made before the case's queue is entered so nothing slow ever holds it. What it returns is perform's third argument; a Refused it throws refuses the command. */
  prepare?(ctx: { case: string; session: CaseSession; deps: EngineDeps; hub: CaseHub }, args: Record<string, Json>): Promise<unknown>;
  /** What it returns is added to the command's result: a sign-off that left a gate's quorum short says so. */
  perform(ctx: CommandContext, args: Record<string, Json>, prepared: unknown): void | CommandOutcome | Promise<void | CommandOutcome>;
}
/** What a command may add to its result. */
export interface CommandOutcome { signed?: SignedShort }

export const COMMANDS: Record<string, CommandDef> = Object.create(null) as Record<string, CommandDef>;

/** Later tasks add their commands here, in their own files, and import those files from app.ts. A name defined twice throws. */
export function defineCommand(name: string, def: CommandDef): void {
  if (Object.hasOwn(COMMANDS, name)) throw new Error(`command ${name} is defined twice`);
  if (def.args.additionalProperties !== false) throw new Error(`command ${name}: args must set additionalProperties to false`);
  COMMANDS[name] = def;
}

/** A setting the case or the registry does not allow. */
export class SettingRefused extends Refused {
  constructor(message: string) {
    super(message);
    this.name = "SettingRefused";
  }
}

// ---------- schema helpers ----------
const str: Schema = { type: "string" };
const obj = (properties: Record<string, Schema>, required: string[] = Object.keys(properties)): Schema => ({ type: "object", properties, required, additionalProperties: false });
const NONE = obj({});
const markings: unknown[] = [...MARKINGS, null];
/** What the server does after a command that is the engine's `command`: exactly what THEN_ADVANCE says. */
export const thenAfter = (command: EngineCommand): "advance" | "nothing" => (THEN_ADVANCE[command] ? "advance" : "nothing");
const then = thenAfter;
const text = (a: Record<string, Json>, key: string): string => a[key] as string;

// ---------- the run and its gates ----------
defineCommand("start_run", { args: NONE, then: then("start"), perform: ({ engine, actor }) => { engine.start(actor); } });
defineCommand("pause", { args: NONE, then: then("pause"), perform: ({ engine, actor }) => { engine.pause(actor); } });
defineCommand("resume", {
  args: NONE, then: then("resume"),
  // resume drives by itself; the promise is the hub's to track
  perform: ({ hub, case: id, engine, session, actor }) => {
    const { status } = session.state.run;
    if (status !== "paused" && status !== "interrupted") throw new Refused(`there is no paused or interrupted run to resume; the run is ${status}`);
    hub.follow(id, engine.resume(actor));
  },
});
defineCommand("stop", { args: obj({ reason: str }), then: then("stop"), perform: ({ engine, actor }, a) => { engine.stop(actor, text(a, "reason")); } });
// ---------- signing a gate as a seat ----------
/** A sign-off's optional fields, each with its schema: the seat signed as, and at a decision gate the option, its conditions and expiry. */
const SIGN_ARGS: Record<string, Schema> = { seat: str, option: str, conditions: { type: "array", items: str }, expiry: str, note: str };
/** The sign-off fields the args give, each only when given. */
const signOf = (a: Record<string, Json>): SignInput => ({
  ...(a.seat === undefined ? {} : { seat: text(a, "seat") }), ...(a.option === undefined ? {} : { option: text(a, "option") }),
  ...(a.conditions === undefined ? {} : { conditions: a.conditions as string[] }), ...(a.expiry === undefined ? {} : { expiry: text(a, "expiry") }),
  ...(a.note === undefined ? {} : { note: text(a, "note") }),
});
/** A sign-off that did not complete the quorum: recorded, and how many more signers the gate needs. Nothing for one that passed the gate. */
function shortOf(session: CaseSession, r: Approved, who: string): CommandOutcome {
  if (!("signed" in r)) return {};
  const seat = session.state.org.wait?.signoffs.reduce((a, b) => (b.seq > a.seq ? b : a)).seat ?? "";
  const needed = neededAt(session.state);
  return { signed: { complete: false, needed, message: `${who} as ${seat} is recorded; the gate needs ${needed} more ${needed === 1 ? "signer" : "signers"}` } };
}

/** A plan gate's sign-off that did not accept the plan: recorded, and how many more signers the gate needs (none: the person accepts the plan). */
function planShort(session: CaseSession, who: string): CommandOutcome {
  const seat = session.state.org.wait?.signoffs.reduce((a, b) => (b.seq > a.seq ? b : a)).seat ?? "";
  const needed = neededAt(session.state);
  const rest = needed === 0 ? "its quorum is complete; accept the plan" : `the gate needs ${needed} more ${needed === 1 ? "signer" : "signers"}`;
  return { signed: { complete: false, needed, message: `${who} as ${seat} is recorded; ${rest}` } };
}

defineCommand("accept_plan", {
  args: obj({
    plan: str, steps: { type: "array", items: str }, budgets: { type: "object", additionalProperties: { type: "number" } },
    // A standing budget granted with this acceptance (a person's, bounded), or drawn on at this one (a person's too)
    standing: obj({ steps: { type: "array", items: str }, per_step: { type: "number" }, total: { type: "number" }, uses: { type: "integer" }, until: str }, ["steps", "per_step", "total", "uses"]), use_standing: { type: "boolean" },
    // The scope record a loop that requires one signs with the plan (checked by acceptPlan: what a case may query)
    scope: { type: "object" },
    ...SIGN_ARGS,
  }, ["plan"]),
  then: then("acceptPlan"),
  perform: ({ engine, session, actor, wb }, a) => {
    // the plan the person saw: a plan proposed since is not the one they accepted
    if (session.state.plan.current !== null && session.state.plan.current.id !== a.plan) throw new SettingRefused("a newer plan arrived; review it before accepting");
    const sign = signOf(a);
    // a plan gate decides nothing: its sign-off names a seat and a note only
    if (sign.option !== undefined || sign.conditions !== undefined || sign.expiry !== undefined) {
      throw new SettingRefused(ruleAtGate(session.state) === null ? NO_SEATS : "a plan gate offers no options: sign it without an option, conditions or an expiry");
    }
    const signed = engine.acceptPlan({
      actor,
      ...(a.steps === undefined ? {} : { steps: a.steps as string[] }),
      ...(a.budgets === undefined ? {} : { budgets: a.budgets as Record<string, number> }),
      ...(a.standing === undefined ? {} : { standing: { ...(a.standing as { steps: string[]; per_step: number; total: number; uses: number; until?: string }), until: (a.standing as { until?: string }).until ?? null } }),
      ...(a.use_standing === undefined ? {} : { use_standing: a.use_standing as boolean }),
      ...(a.scope === undefined ? {} : { scope: a.scope }),
      ...(sign.seat === undefined ? {} : { seat: sign.seat }), ...(sign.note === undefined ? {} : { note: sign.note }),
    });
    // a draw is mirrored in its grant's ledger by code, at once when that case is here (idempotent; a stop between is completed by the next call)
    if (a.use_standing === true) reconcileStanding(wb);
    // A plan gate of more than one signer: a sign-off short of the quorum is recorded and the gate keeps waiting
    return signed.accepted ? {} : planShort(session, "your sign-off");
  },
});
// In a synthetic setup, the person makes a persona of the bound org sign a seat of a plan gate that names more than one signer (the person then accepts the plan): the body names the persona, never an actor
defineCommand("simulate_sign_plan", {
  args: obj({
    plan: str, persona: str, steps: { type: "array", items: str }, budgets: { type: "object", additionalProperties: { type: "number" } }, scope: { type: "object" }, note: str,
  }, ["plan", "persona"]),
  then: then("simulateSignPlan"),
  perform: ({ engine, session, actor }, a) => {
    if (session.state.plan.current !== null && session.state.plan.current.id !== a.plan) throw new SettingRefused("a newer plan arrived; review it before signing");
    const persona = text(a, "persona");
    engine.simulateSignPlan({
      actor, persona,
      ...(a.steps === undefined ? {} : { steps: a.steps as string[] }), ...(a.budgets === undefined ? {} : { budgets: a.budgets as Record<string, number> }),
      ...(a.scope === undefined ? {} : { scope: a.scope }), ...(a.note === undefined ? {} : { note: text(a, "note") }),
    });
    return planShort(session, `${persona}'s sign-off`);
  },
});
// A person ends a standing budget their case granted; no later bind or draw
defineCommand("revoke_standing", {
  args: obj({ grant: str, reason: str }),
  then: "nothing",
  perform: ({ wb, case: caseId, actor }, a) => {
    try {
      wb.revokeStanding(caseId, a.grant as string, actor, a.reason as string);
    } catch (err) {
      if (err instanceof TypeError) throw new SettingRefused(err.message);
      throw err;
    }
  },
});
/** What the explorer's two commands share with accept_plan: the plan the person saw, and a sign-off that names a seat and a note only. */
function planGate(session: CaseSession, a: Record<string, Json>): SignInput {
  const edit = a.edit as { basis?: unknown };
  if (session.state.plan.current !== null && edit.basis !== session.state.plan.current.id) throw new SettingRefused("a newer plan arrived; review it before editing");
  const sign = signOf(a);
  if (sign.option !== undefined || sign.conditions !== undefined || sign.expiry !== undefined) {
    throw new SettingRefused(ruleAtGate(session.state) === null ? NO_SEATS : "a plan gate offers no options: sign it without an option, conditions or an expiry");
  }
  return sign;
}
// "Propose only": the person's explorer plan, written as their own plan.proposed; they accept it afterwards as any plan
defineCommand("propose_explorer_plan", {
  args: obj({ edit: { type: "object" } }), then: then("proposeExplorerPlan"),
  perform: ({ engine, session, actor }, a) => {
    planGate(session, a);
    engine.proposeExplorerPlan({ actor, edit: a.edit });
  },
});
// "Accept edited plan" (controller ruling C2): the explorer's plan and its acceptance in one commit, under every rule accept_plan has.
// Budgets are by pivot id: the steps do not exist until the plan is built.
defineCommand("accept_explorer_plan", {
  args: obj({ edit: { type: "object" }, budgets: { type: "object", additionalProperties: { type: "number" } }, ...SIGN_ARGS }, ["edit"]),
  then: then("acceptExplorerPlan"),
  perform: ({ engine, session, actor }, a) => {
    const sign = planGate(session, a);
    engine.acceptExplorerPlan({
      actor, edit: a.edit, ...(a.budgets === undefined ? {} : { budgets: a.budgets as Record<string, number> }),
      ...(sign.seat === undefined ? {} : { seat: sign.seat }), ...(sign.note === undefined ? {} : { note: sign.note }),
    });
  },
});
defineCommand("deny_plan", { args: obj({ reason: str }), then: then("denyPlan"), perform: ({ engine, actor }, a) => { engine.denyPlan({ actor, reason: text(a, "reason") }); } });
defineCommand("replan", { args: obj({ note: str }), then: then("replan"), perform: ({ engine, actor }, a) => { engine.replan({ actor, note: text(a, "note") }); } });
defineCommand("revise", {
  args: obj({ product: { type: "object" }, reason: str }), then: then("revise"),
  perform: ({ engine, actor }, a) => { engine.revise({ actor, product: a.product as unknown as Product, reason: text(a, "reason") }); },
});
defineCommand("answer_challenge", {
  args: obj({ challenge: str, answer: str, action: { enum: ["revised", "rebutted"] } }), then: then("answerChallenge"),
  perform: ({ engine, session, actor }, a) => {
    const id = text(a, "challenge");
    const { state } = session;
    const c = Object.hasOwn(state.challenges, id) ? state.challenges[id]! : null;
    if (c !== null && c.run !== state.run.id) throw new SettingRefused(`challenge ${id} is from an earlier run`);
    engine.answerChallenge(actor, id, text(a, "answer"), a.action as "revised" | "rebutted");
  },
});
defineCommand("rule_conflict", {
  args: obj({ conflict: str, follow: { type: ["string", "null"] }, note: str }), then: then("rule"),
  perform: ({ hub, case: caseId, engine, session, actor }, a) => {
    const id = text(a, "conflict");
    // a ruling revised at the publish gate waits there for the person's send_back_changes
    engine.rule(actor, id, a.follow as string | null, text(a, "note"));
    // the run paused on this disagreement goes on once every disagreement it paused on is ruled: the person's resume, by their ruling
    const s = session.state;
    const c = s.conflicts[id]!;
    const paused = s.run.status === "paused" && (s.run.pause_reason ?? "").includes(c.reason);
    const open = runConflicts(s).some((x) => x.ruling === null && (s.run.pause_reason ?? "").includes(x.reason));
    if (paused && !open) hub.follow(caseId, engine.resume(actor));
  },
});
defineCommand("approve", {
  args: obj({ draft_hash: str, unload_after: { type: "boolean" }, ...SIGN_ARGS }, ["draft_hash"]), then: then("approve"),
  perform: ({ engine, session, actor }, a) => {
    // the draft the person saw: a newer one is not what they approved
    if (latestDraft(session.state) !== null && latestDraft(session.state)!.hash !== a.draft_hash) throw new SettingRefused("a newer draft arrived; review it before approving");
    // the person's "Unload after publishing": recorded on their gate.passed; the hub unloads once the run has finished. At a gate with a
    // rule the approval is a sign-off as a seat; one short of the quorum is recorded and the run keeps waiting.
    return shortOf(session, engine.approve({ actor, unload_after: a.unload_after === true, ...signOf(a) }), "your sign-off");
  },
});
// In a synthetic setup, the person makes a persona of the bound org sign the publish gate: the body names the persona, never an actor
defineCommand("simulate_sign", {
  args: obj({ persona: str, draft_hash: str, option: str, conditions: { type: "array", items: str }, expiry: str, note: str }, ["persona", "draft_hash"]), then: then("approve"),
  perform: ({ engine, session, actor }, a) => {
    if (latestDraft(session.state) !== null && latestDraft(session.state)!.hash !== a.draft_hash) throw new SettingRefused("a newer draft arrived; review it before signing");
    const { seat: _seat, ...sign } = signOf(a);
    const persona = text(a, "persona");
    return shortOf(session, engine.simulateSign({ actor, persona, ...sign }), `${persona}'s sign-off`);
  },
});
// "Send back to Assemble with my changes": the person's changes at the publish gate, sent back at once; it passes no gate
defineCommand("send_back_changes", {
  args: obj({ draft_hash: str }), then: then("sendBack"),
  perform: ({ engine, actor }, a) => { engine.sendBackChanges(actor, text(a, "draft_hash")); },
});
defineCommand("reject", {
  args: obj({ reason: str, stop: { type: "boolean" }, draft_hash: str }), then: then("reject"),
  perform: ({ engine, session, actor }, a) => {
    if (latestDraft(session.state) !== null && latestDraft(session.state)!.hash !== a.draft_hash) throw new SettingRefused("a newer draft arrived; review it before rejecting");
    engine.reject({ actor, reason: text(a, "reason"), stop: a.stop as boolean });
  },
});
defineCommand("feedback", {
  args: obj({ measure: str, value: { type: ["number", "string"] }, note: str }), then: then("feedback"),
  perform: ({ engine, actor }, a) => { engine.feedback({ actor, measure: text(a, "measure"), value: a.value as number | string, note: text(a, "note") }); },
});

// ---------- settings ----------
defineCommand("set_model", {
  args: obj({ stage: str, provider: str, model: str, effort: { type: ["string", "null"] } }), then: then("setModel"),
  async prepare({ session, deps }, a): Promise<ModelChoice> {
    const stage = text(a, "stage");
    if (stage !== "agent" && !deps.pipeline.stages.some((s) => s.id === stage)) throw new SettingRefused(`there is no stage ${stage}`);
    const marking: Marking = session.state.meta?.marking ?? "TLP:RED";
    let slow = false;
    const view = (await modelsFor(deps, marking, () => { slow = true; })).find((m) => m.provider === a.provider && m.model === a.model);
    if (view === undefined) throw new SettingRefused(slow ? "the model list could not be read" : `no provider lists the model ${text(a, "model")} for ${text(a, "provider")}`);
    const effort = a.effort as string | null;
    if (effort !== null && !view.efforts.includes(effort)) throw new SettingRefused(`the model ${view.model} has no effort ${effort}`);
    if (!view.allowed) throw new SettingRefused(view.reason ?? `${marking} may not go to this model`);
    return { provider: view.provider, model: view.model, effort };
  },
  perform: ({ engine, actor }, a, choice) => { engine.setModel(text(a, "stage"), choice as ModelChoice, actor); },
});
defineCommand("set_budget", {
  args: obj({ tokens: { type: ["integer", "null"], minimum: 1 } }), then: then("setBudget"),
  perform: ({ engine, actor }, a) => { engine.setBudget(a.tokens as number | null, actor); },
});
defineCommand("set_pack_limit", {
  args: obj({ stage: str, max_marking: { enum: markings } }), then: then("setPackLimit"),
  perform: ({ engine, deps, actor }, a) => {
    const stage = text(a, "stage");
    if (stage !== "agent" && !deps.pipeline.stages.some((s) => s.id === stage)) throw new SettingRefused(`there is no stage ${stage}`);
    engine.setPackLimit(stage, a.max_marking as Marking | null, actor);
  },
});

// ---------- triage ----------
const card = obj({ card: str });
const index: Schema = { type: "integer", minimum: 0 };
const triage = (name: string, args: Schema, perform: (ctx: CommandContext, a: Record<string, Json>) => void): void => defineCommand(name, { args, then: "nothing", perform });
triage("keep", obj({ card: str, lane: str, index: { type: ["integer", "null"], minimum: 0 } }, ["card"]), ({ session, actor }, a) => {
  keepCard(session, actor, { card: text(a, "card"), ...(a.lane === undefined ? {} : { lane: text(a, "lane") }), ...(a.index === undefined ? {} : { index: a.index as number | null }) });
});
triage("move", obj({ card: str, lane: str, index }), ({ session, actor }, a) => { moveCard(session, actor, { card: text(a, "card"), lane: text(a, "lane"), index: a.index as number }); });
triage("discard", card, ({ session, actor }, a) => { discardCard(session, actor, text(a, "card")); });
triage("restore", card, ({ session, actor }, a) => { restoreCard(session, actor, text(a, "card")); });
triage("send_back", card, ({ session, actor }, a) => { sendBackCard(session, actor, text(a, "card")); });
triage("pin", obj({ card: str, pinned: { type: "boolean" } }), ({ session, actor }, a) => { pinCard(session, actor, text(a, "card"), a.pinned as boolean); });
triage("tag", obj({ card: str, technique: str }), ({ session, actor }, a) => { tagCard(session, actor, { card: text(a, "card"), technique: text(a, "technique") }); });
triage("untag", obj({ card: str, technique: str, reason: str }, ["card", "technique"]), ({ session, actor }, a) => { untagCard(session, actor, { card: text(a, "card"), technique: text(a, "technique"), reason: a.reason === undefined ? "" : text(a, "reason") }); });
triage("add_lane", obj({ title: str }), ({ session, actor }, a) => { addLane(session, actor, text(a, "title")); });
triage("rename_lane", obj({ lane: str, title: str }), ({ session, actor }, a) => { renameLane(session, actor, text(a, "lane"), text(a, "title")); });
triage("remove_lane", obj({ lane: str }), ({ session, actor }, a) => { removeLane(session, actor, text(a, "lane")); });
triage("set_target", obj({ lane: str }), ({ session, actor }, a) => { setTarget(session, actor, text(a, "lane")); });
triage("undo", obj({ target: { type: "integer", minimum: 0 } }, []), ({ session, actor }, a) => { undo(session, actor, a.target === undefined ? undefined : (a.target as number)); });

/** Why `args` is not what the command takes: one line per violation, empty when it is valid. */
export function argProblems(def: CommandDef, args: unknown): string[] {
  return validate(def.args, args).map((e) => `${e.path === "$" ? "args" : `args${e.path.slice(1)}`}: ${e.message}`);
}
