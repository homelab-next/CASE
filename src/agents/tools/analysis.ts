import type { Json } from "../../core/canonical";
import { isPlainObject } from "../../core/canonical";
import { activeOverrules, isPersonCard, namesFinding, overruleSays, reopensOverrule, ruledFindings } from "../../core/state";
import { ANSWER_ACTIONS, CONFIDENCES, SECTIONS, SEVERITIES } from "../../core/types";
import type { Schema } from "../../core/schema";
import { SECTION_CITES_MAX, statedSections } from "../../core/sections";
import { CHALLENGE_QUOTE_MAX, decideChallenge } from "../../core/challenge";
import { capProblem } from "../../core/drafting-limits";
import { FLOW_CLASSES } from "../../core/flow";
import type { FlowClass } from "../../core/flow";
import type { Challenge } from "../../core/types";
import { composeStatement, likelihoodMatches } from "../draft";
import type { AssessmentFacts, ActionProposal, AfterActionProposal, DispositionProposal, DraftWork, OptionsProposal, TextSection, WarningProposal } from "../draft";
import { EXPLANATION_MAX } from "../../core/status";
import { AS_VARIANTS, ELEMENTS_MAX, EXHIBITS_CITED_MAX, ITEM_VERDICTS, TIMELINE_ITEMS_MAX, CATEGORIES, DECONFLICTIONS, EFFECT_LABELS, INQUIRIES, NOTIFY_OUTCOMES, SR_HORIZON_MAX_HOURS, SR_INDICATORS_MAX, SR_LEVELS, SR_VARIANTS } from "../../core/envelope";
import { AA_CHANGES_MAX, AA_CHANGE_TYPES, AA_VARIANTS, AR_AFFECTED_MAX, AR_CHANGES_MAX, AR_VARIANTS, CAUSES, DR_IMPACTS, DR_OPTIONS_MAX, DR_OPTIONS_MIN, DR_RISKS_MAX, ENTITIES_MAX, ENTITY_ROLES, VERDICTS } from "../../core/envelope";
import { CAUSE_MAX, DISPOSITIONS, ROUTES } from "../../core/triage";
import type { Disposition, Route } from "../../core/triage";
import type { AsVariant, AaChange, Category, ArChange, CrItem, Deconfliction, DrRisk, EffectLabel, Entity, EntityRole, FactWindow, Inquiry, NotifyOutcome, Verdict } from "../../core/envelope";
import { escapeRe } from "../../modules/sqlguard";
import type { ToolContext, ToolDef, ToolResult } from "./index";
import { idArg, MAX_TEXT, params, str, ToolError } from "./kit";

const done = (summary: string, view: Json): ToolResult => ({ ok: true, summary, view, marking: null });
const strings = (v: Json | undefined): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

function drafting(ctx: ToolContext): DraftWork {
  if (ctx.draft === null) throw new ToolError("no draft is being assembled in this stage");
  return ctx.draft;
}
function reviewing(ctx: ToolContext): string {
  if (ctx.draft_hash === null) throw new ToolError("no draft is under review in this stage");
  return ctx.draft_hash;
}
function cardsExist(ctx: ToolContext, ids: string[]): void {
  for (const id of ids) {
    if (!Object.hasOwn(ctx.session.state.cards, id)) throw new ToolError(`unknown card: ${id}`);
    if (ctx.session.state.cards[id]!.place === "discarded") throw new ToolError(`card ${id} was discarded`);
  }
}

/** An empty result is evidence only when it is a proven negative over full coverage; anything else is a gap (check 8 reads the same rule). */
export function notSeen(ctx: Pick<ToolContext, "session">, id: string): boolean {
  const card = ctx.session.state.cards[id]!;
  // a statement by the person has no rows by nature: it is their word, not an empty result
  if (isPersonCard(card)) return false;
  return card.row_count === 0 && !(card.empty === "proven-negative" && card.coverage !== null && card.coverage.kind === "full");
}
/** True when the text names the card, as a whole word in any case (as check 8 reads a section). */
const names = (text: string, id: string): boolean => new RegExp(`(?<![\\w])${escapeRe(id)}(?![\\w])`, "i").test(text);

async function proposeAssessment(ctx: ToolContext, a: Record<string, Json>): Promise<ToolResult> {
  const work = drafting(ctx);
  const terms = work.terms;
  if (terms === null) throw new ToolError("the profile names no standard with likelihood terms, so a finding cannot be worded");
  const likelihood = str(a.likelihood);
  if (!terms.likelihood.includes(likelihood)) throw new ToolError(`"${likelihood}" is not a likelihood term of the standard: give one of ${terms.likelihood.join(", ")}`);
  const claim = str(a.claim);
  // the likelihood is said once, in the composed sentence: a claim with a term of its own would hold two
  const held = likelihoodMatches(claim, terms);
  if (held.length > 0) {
    const m = held[0]!;
    throw new ToolError(`the claim holds the likelihood term "${m.term}"${m.text === m.term ? "" : ` (as "${m.text}")`}: state the claim plainly and give how likely it is only in likelihood`);
  }
  const cites = strings(a.cites);
  cardsExist(ctx, cites);
  for (const c of cites) {
    if (notSeen(ctx, c)) throw new ToolError(`${c} is not seen (not proof of absence): put it in gaps_and_limits, not in a finding`);
  }
  const statement = composeStatement(likelihood, claim, terms);
  // the same words again are the same finding: one held in this pass, and (a loop that keeps parts) one of the draft before, so a kept comparison still names it
  const same = (list: readonly { id: string; statement: string }[]): string | null => list.find((f) => f.statement === statement)?.id ?? null;
  const replaces = typeof a.replaces === "string" ? a.replaces
    : ctx.batch_drafting !== true ? null
      : same(work.findings) ?? (ctx.keep_parts === true ? same((work.previous?.key_findings ?? []).filter((f) => !work.findings.some((x) => x.id === f.id))) : null);
  if (ctx.batch_drafting === true && replaces !== null) {
    const may = [...new Set([...(work.previous?.key_findings ?? []), ...work.findings].map((f) => f.id))];
    if (!may.includes(replaces)) throw new ToolError(`no such finding to replace: ${replaces}; ${may.length === 0 ? "leave replaces out" : `replaces may name ${may.join(", ")}`}`);
  }
  const id = work.setFinding({
    statement, likelihood, confidence: str(a.confidence) as "low" | "moderate" | "high",
    confidence_basis: str(a.confidence_basis), cites, assumptions: strings(a.assumptions), reasoning: str(a.reasoning),
  }, replaces);
  return done(`finding ${id}`, { finding: id });
}

/** What the draft being assembled holds, in a line: "the draft now has findings f1, f3 and gaps_and_limits set". */
export function draftState(work: DraftWork): string {
  const ids = work.findings.map((x) => x.id);
  const findings = ids.length === 0 ? "no findings" : `${ids.length === 1 ? "finding" : "findings"} ${ids.join(", ")}`;
  const set = [...(Object.keys(work.sections) as TextSection[]).filter((k) => work.sections[k].trim() !== ""), ...work.named.keys(), ...work.keptNamed.filter((id) => !work.named.has(id))];
  return `the draft now has ${findings} and ${set.length === 0 ? "no section set" : `${set.join(", ")} set`}`;
}
/** A refused proposal says why and what the draft now holds, so the model does not propose again blindly. Outside a drafting stage, the reason alone. */
const refusedProposal = (ctx: ToolContext, reason: string): string => (ctx.draft === null ? reason : `refused: ${reason}; ${draftState(ctx.draft)}`);

async function proposeNarrative(ctx: ToolContext, a: Record<string, Json>): Promise<ToolResult> {
  const work = drafting(ctx);
  const cites = strings(a.cites);
  cardsExist(ctx, cites);
  const section = str(a.section) as TextSection;
  const said = str(a.text);
  const named = ctx.named_by_tool === true && ctx.named_sections!.includes(section);
  // flow.section_caps: said at the call, with the count, rather than by the checks after the whole pass (src/core/drafting-limits.ts)
  const over = ctx.section_caps === undefined ? null : capProblem(section, said, ctx.section_caps);
  if (over !== null) throw new ToolError(`${over}: shorten it and send it again`);
  // a section other than gaps_and_limits that names a card not seen would use it as evidence (check 8 fails it)
  if (section !== "gaps_and_limits") {
    for (const c of Object.values(ctx.session.state.cards)) {
      if (c.place !== "discarded" && notSeen(ctx, c.id) && names(said, c.id)) throw new ToolError(`${c.id} is not seen (not proof of absence): name it only in gaps_and_limits`);
    }
  }
  // flow.drafting batch: check 8 fails a card not seen that a section cites by tool only, so it is said now, not after the stage
  if (ctx.batch_drafting === true && section !== "gaps_and_limits") {
    for (const c of cites) if (notSeen(ctx, c)) throw new ToolError(`${c} is not seen (not proof of absence): cite it only in gaps_and_limits, naming it there`);
  }
  // and gaps_and_limits may cite such a card only by naming it: cited by tool alone, check 8 cannot see where it is used
  if (ctx.batch_drafting === true && section === "gaps_and_limits") {
    const unnamed = cites.filter((c) => notSeen(ctx, c) && !names(said, c));
    if (unnamed.length > 0) throw new ToolError(`gaps_and_limits cites ${unnamed.join(", ")}, which ${unnamed.length === 1 ? "has" : "have"} no rows, and its text does not name ${unnamed.length === 1 ? "it" : "them"}: name ${unnamed.join(", ")} in the text, or leave ${unnamed.length === 1 ? "it" : "them"} out of cites`);
  }
  if (named && ctx.keep_parts === true && work.requiredNamed.includes(section) && statedSections({ required: [], optional: [section] }, [{ id: section, text: said }]).length === 0) {
    throw new ToolError(`section ${section} is required: give it text a reader can see`);
  }
  if (named) {
    // the shared rule's limit on cites (src/core/sections.ts), said now rather than at the end of the stage; the text's is the tool's own (MAX_TEXT)
    if (cites.length > SECTION_CITES_MAX) throw new ToolError(`section ${section} names ${cites.length} cards; the most is ${SECTION_CITES_MAX}`);
    work.named.set(section, { text: said, cites });
  } else {
    work.setSection(section, said, cites);
  }
  return done(`section ${section}`, { section });
}

/** Whether two times are an interval with from before to. */
const ordered = (from: string, to: string): boolean => {
  const a = Date.parse(from), b = Date.parse(to);
  return Number.isFinite(a) && Number.isFinite(b) && a < b;
};

async function proposeFacts(ctx: ToolContext, a: Record<string, Json>): Promise<ToolResult> {
  const work = drafting(ctx);
  if (work.kind !== "assessment") throw new ToolError("this draft is a conformance report: state its items with propose_item, not facts");
  const facts: AssessmentFacts = {};
  if (typeof a.verdict === "string") facts.verdict = a.verdict as Verdict;
  if (typeof a.category === "string") facts.category = a.category as Category;
  if (typeof a.inquiry === "string") facts.inquiry = a.inquiry as Inquiry;
  if (typeof a.deconfliction === "string") facts.deconfliction = a.deconfliction as Deconfliction;
  if (typeof a.notify === "string") facts.notify = a.notify as NotifyOutcome;
  if (typeof a.effect === "string") facts.effect = a.effect as EffectLabel;
  if (Array.isArray(a.entities)) {
    facts.entities = (a.entities as Record<string, Json>[]).map((e) => ({ role: str(e.role) as EntityRole, type: str(e.type), value: str(e.value), cites: strings(e.cites) }));
  }
  if (isPlainObject(a.window)) {
    const w = a.window as Record<string, Json>;
    if (!ordered(str(w.from), str(w.to))) throw new ToolError("the window is two times with from before to");
    facts.window = { from: str(w.from), to: str(w.to), cites: strings(w.cites) };
  }
  // slice 24: a matter's assessment: a variant, its timeline, the exhibits a forensic one cites, the elements an investigative one states (an element is an item of basis stated, cause other)
  if (typeof a.variant === "string") facts.variant = a.variant as AsVariant;
  if (Array.isArray(a.timeline)) facts.timeline = (a.timeline as Record<string, Json>[]).map((t) => ({ key: str(t.key), at: str(t.at) }));
  if (Array.isArray(a.exhibits)) facts.exhibits = strings(a.exhibits);
  if (Array.isArray(a.elements)) {
    facts.elements = (a.elements as Record<string, Json>[]).map((e) => ({
      entity: str(e.entity), cause: "other" as const, check: str(e.check), expected: str(e.expected), observed: str(e.observed), verdict: str(e.verdict) as CrItem["verdict"], basis: "stated" as const,
      interval: null, amount: null, cites: strings(e.cites),
    }));
  }
  if (Object.keys(facts).length === 0) throw new ToolError("state a verdict, entities or a window");
  const cites = strings(a.cites);
  for (const ids of [cites, ...(facts.entities ?? []).map((e) => e.cites), facts.window?.cites ?? [], ...(facts.elements ?? []).map((e) => e.cites)]) {
    cardsExist(ctx, ids);
    for (const c of ids) if (notSeen(ctx, c)) throw new ToolError(`${c} is not seen (not proof of absence): a fact may not rest on it`);
  }
  work.setFacts(facts, cites);
  return done(`facts ${Object.keys(facts).join(", ")}`, { facts: Object.keys(facts) });
}

async function proposeItem(ctx: ToolContext, a: Record<string, Json>): Promise<ToolResult> {
  const work = drafting(ctx);
  if (work.kind !== "conformance-report") throw new ToolError("this draft is an assessment: state its facts with propose_facts, not items");
  const cites = strings(a.cites);
  cardsExist(ctx, cites);
  for (const c of cites) if (notSeen(ctx, c)) throw new ToolError(`${c} is not seen (not proof of absence): an item may not rest on it`);
  let interval: CrItem["interval"] = null;
  if (isPlainObject(a.interval)) {
    const w = a.interval as Record<string, Json>;
    if (!ordered(str(w.from), str(w.to))) throw new ToolError("the interval is two times with from before to");
    interval = { from: str(w.from), to: str(w.to) };
  }
  const amount = isPlainObject(a.amount) ? { value: (a.amount as Record<string, Json>).value as number, unit: str((a.amount as Record<string, Json>).unit) } : null;
  if (amount !== null && !Number.isSafeInteger(amount.value)) throw new ToolError("the amount is a safe integer in its unit");
  const item: CrItem = {
    entity: str(a.entity).trim(), cause: str(a.cause) as CrItem["cause"], check: str(a.check), expected: str(a.expected), observed: str(a.observed),
    verdict: str(a.verdict) as CrItem["verdict"], basis: "stated", interval, amount, cites,
  };
  const items = work.addItem(item);
  const key = `${item.entity.toLowerCase()}|${item.cause}`;
  return done(`item ${key}`, { item: key, items });
}

/**
 * A decision record's analysis (slice 17): each of the gate's options analysed with the cards it rests on, a recommendation among them, and
 * any risks. Never the decision: the signers choose at the gate, and code records it. The latest call replaces the one before.
 */
async function proposeOptions(ctx: ToolContext, a: Record<string, Json>): Promise<ToolResult> {
  const work = drafting(ctx);
  if (work.decision === null) throw new ToolError("this draft is not a decision record: propose_options analyses a decision gate's options");
  const options = (Array.isArray(a.options) ? a.options as Record<string, Json>[] : []).map((o) => ({ id: str(o.id), title: str(o.title), analysis: str(o.analysis), cites: strings(o.cites) }));
  const risk: DrRisk[] | undefined = Array.isArray(a.risk) && a.risk.length > 0
    ? (a.risk as Record<string, Json>[]).map((r) => ({ id: str(r.id), statement: str(r.statement), likelihood: str(r.likelihood), impact: str(r.impact) as DrRisk["impact"], cites: strings(r.cites) }))
    : undefined;
  const cites = strings(a.cites);
  for (const ids of [cites, ...options.map((o) => o.cites), ...(risk ?? []).map((r) => r.cites)]) {
    cardsExist(ctx, ids);
    for (const c of ids) if (notSeen(ctx, c)) throw new ToolError(`${c} is not seen (not proof of absence): an option may not rest on it`);
  }
  if (risk !== undefined) {
    const twice = risk.find((r, i) => risk.findIndex((x) => x.id === r.id) !== i);
    if (twice !== undefined) throw new ToolError(`risk ${twice.id} is named twice`);
  }
  const proposal: OptionsProposal = { options, recommendation: str(a.recommendation), ...(risk === undefined ? {} : { risk }), cites };
  work.setOptions(proposal);
  return done(`options, recommending ${proposal.recommendation}`, { options: options.map((o) => o.id), recommendation: proposal.recommendation });
}

/**
 * A triage note's disposition and route (slice 18): what the analyst says of the case's alert group, with the cause (for a false or benign alert)
 * or the entities (for a hostile one) and the cards they rest on. The alerts and the seats the route reaches are code's. The latest call
 * replaces the one before. It proposes: a person signs the publish gate, and the signed publish is the decision.
 */
async function proposeDisposition(ctx: ToolContext, a: Record<string, Json>): Promise<ToolResult> {
  const work = drafting(ctx);
  if (work.triage === null) throw new ToolError("this draft is not a triage note: propose_disposition disposes the alerts of a triage case");
  const cause = isPlainObject(a.cause) ? { text: str((a.cause as Record<string, Json>).text), cites: strings((a.cause as Record<string, Json>).cites) } : undefined;
  const entities = Array.isArray(a.entities)
    ? (a.entities as Record<string, Json>[]).map((e) => ({ role: str(e.role) as EntityRole, type: str(e.type), value: str(e.value), cites: strings(e.cites) }))
    : undefined;
  for (const ids of [cause?.cites ?? [], ...(entities ?? []).map((e) => e.cites)]) {
    cardsExist(ctx, ids);
    for (const c of ids) if (notSeen(ctx, c)) throw new ToolError(`${c} is not seen (not proof of absence): a disposition may not rest on it`);
  }
  const proposal: DispositionProposal = {
    disposition: str(a.disposition) as Disposition, route: str(a.route) as Route,
    ...(cause === undefined ? {} : { cause }), ...(entities === undefined ? {} : { entities }), ...(typeof a.duplicate_of === "string" ? { duplicate_of: a.duplicate_of } : {}),
    ...(typeof a.unit === "string" ? { unit: a.unit } : {}),
  };
  const cards = ctx.session.state.cards;
  work.setDisposition(proposal, { card: (id) => (Object.hasOwn(cards, id) ? { live: cards[id]!.place !== "discarded", statement: false, sha256: "" } : null) });
  return done(`disposition ${proposal.disposition}, route ${proposal.route}`, { disposition: proposal.disposition, route: proposal.route });
}

/** The cards a handoff product rests on must exist and be seen, as a disposition's do. */
function restsOn(ctx: ToolContext, lists: string[][]): void {
  for (const ids of lists) {
    cardsExist(ctx, ids);
    for (const c of ids) if (notSeen(ctx, c)) throw new ToolError(`${c} is not seen (not proof of absence): a request or an after-action may not rest on it`);
  }
}
const cardsLive = (ctx: ToolContext): { card: (id: string) => { live: boolean; statement: boolean; sha256: string } | null } => {
  const cards = ctx.session.state.cards;
  return { card: (id) => (Object.hasOwn(cards, id) ? { live: cards[id]!.place !== "discarded", statement: false, sha256: "" } : null) };
};

/**
 * An action request's changes (slice 19): what to change where and why, when by, how to undo it and how a person checks it was done. Prose: the
 * workbench changes nothing. The latest call replaces the one before.
 */
async function proposeAction(ctx: ToolContext, a: Record<string, Json>): Promise<ToolResult> {
  const work = drafting(ctx);
  if (work.handoff?.kind !== "action-request") throw new ToolError("this draft is not an action request: propose_action drafts one");
  const changes: ArChange[] = (Array.isArray(a.changes) ? a.changes as Record<string, Json>[] : []).map((c) => ({ target: str(c.target), action: str(c.action), reason: str(c.reason) }));
  const affected = (Array.isArray(a.affected) ? a.affected as Record<string, Json>[] : []).map((e) => ({ role: str(e.role) as EntityRole, type: str(e.type), value: str(e.value), cites: strings(e.cites) }));
  restsOn(ctx, affected.map((e) => e.cites));
  const proposal: ActionProposal = {
    kind: "action-request", variant: str(a.variant) as ActionProposal["variant"], changes, fix_by: str(a.fix_by), rollback: str(a.rollback), verify_plan: str(a.verify_plan), affected,
    ...(typeof a.backtest === "string" ? { backtest: a.backtest } : {}),
  };
  work.setHandoff(proposal, cardsLive(ctx));
  return done(`action request, ${changes.length} change${changes.length === 1 ? "" : "s"}`, { changes: changes.length, fix_by: proposal.fix_by });
}

/**
 * An after-action's account (slice 19): the objectives, what went well and what to change, each change with its type, its owner seat kind and
 * the cards it rests on. The scores are the Judge's, in code; never a field. The latest call replaces the one before.
 */
async function proposeAfterAction(ctx: ToolContext, a: Record<string, Json>): Promise<ToolResult> {
  const work = drafting(ctx);
  if (work.handoff?.kind !== "after-action") throw new ToolError("this draft is not an after-action: propose_after_action drafts one");
  const to_change: AaChange[] = (Array.isArray(a.to_change) ? a.to_change as Record<string, Json>[] : []).map((c) => ({ type: str(c.type) as AaChange["type"], summary: str(c.summary), owner: str(c.owner), cites: strings(c.cites) }));
  restsOn(ctx, to_change.map((c) => c.cites));
  const proposal: AfterActionProposal = { kind: "after-action", variant: (typeof a.variant === "string" ? a.variant : "incident") as AfterActionProposal["variant"], objectives: strings(a.objectives), went_well: strings(a.went_well), to_change };
  work.setHandoff(proposal, cardsLive(ctx));
  return done(`after-action, ${to_change.length} to change`, { to_change: to_change.length });
}

/**
 * A status report's explanations (slice 20): one text for each metric whose change the analyst explains, by metric id. The numbers are code's and
 * there is no field for one; a change in a metric (a non-zero delta) must be explained before the draft is written. The latest call sets only the ids it names.
 */
async function proposeExplanations(ctx: ToolContext, a: Record<string, Json>): Promise<ToolResult> {
  const work = drafting(ctx);
  if (work.status === null) throw new ToolError("this draft is not a status report: propose_explanations explains a status report's metrics");
  const given = isPlainObject(a.explanations) ? a.explanations as Record<string, Json> : {};
  const explanations: Record<string, string> = {};
  for (const [id, v] of Object.entries(given)) explanations[id] = str(v);
  work.setExplanations(explanations);
  const left = work.unexplained();
  return done(`explained ${Object.keys(explanations).length} metric${Object.keys(explanations).length === 1 ? "" : "s"}`, { explained: Object.keys(explanations), still_to_explain: left });
}

/**
 * A sitrep's warning or watch tick (slice 20): its variant, level, the indicators weighed (each with whether it hit and the live cards that show it), the
 * entities it is about and how many hours it looks ahead. `as_of` is not an argument: code sets it to the time of the draft's own entry. The latest call replaces the one before.
 */
async function proposeWarning(ctx: ToolContext, a: Record<string, Json>): Promise<ToolResult> {
  const work = drafting(ctx);
  if (work.sitrep === null) throw new ToolError("this draft is not a sitrep: propose_warning states a sitrep's warning or tick");
  const indicators = (Array.isArray(a.indicators) ? a.indicators as Record<string, Json>[] : []).map((i) => ({ id: str(i.id), hit: i.hit === true, cites: strings(i.cites) }));
  const scope = (Array.isArray(a.scope) ? a.scope as Record<string, Json>[] : []).map((e) => ({ role: str(e.role) as EntityRole, type: str(e.type), value: str(e.value), cites: strings(e.cites) }));
  for (const i of indicators) {
    cardsExist(ctx, i.cites);
    // an indicator that did not hit may rest on an empty result; one that hit rests on what was seen
    if (i.hit) for (const c of i.cites) if (notSeen(ctx, c)) throw new ToolError(`${c} is not seen (not proof of absence): an indicator that hit may not rest on it`);
  }
  for (const e of scope) {
    cardsExist(ctx, e.cites);
    for (const c of e.cites) if (notSeen(ctx, c)) throw new ToolError(`${c} is not seen (not proof of absence): a warning's scope may not rest on it`);
  }
  const proposal: WarningProposal = {
    variant: str(a.variant) as WarningProposal["variant"], level: str(a.level) as WarningProposal["level"], indicators, scope,
    horizon: typeof a.horizon_hours === "number" ? { hours: a.horizon_hours } : null,
  };
  work.setWarning(proposal, cardsLive(ctx));
  return done(`${proposal.variant}, level ${proposal.level}`, { variant: proposal.variant, level: proposal.level, hits: indicators.filter((i) => i.hit).length, scope: scope.length });
}

async function requestResearch(ctx: ToolContext, a: Record<string, Json>): Promise<ToolResult> {
  const work = drafting(ctx);
  const question = str(a.question);
  const why = str(a.why);
  ctx.session.commit(() => [{ type: "research.requested", actor: ctx.actor, payload: { question, why } }]);
  work.research.push({ question, why });
  return done("research requested", { requested: true });
}

async function raiseChallenge(ctx: ToolContext, a: Record<string, Json>): Promise<ToolResult> {
  const hash = reviewing(ctx);
  if (!Object.hasOwn(ctx.session.state.reviews, hash)) throw new ToolError("no draft is under review in this stage");
  const cites = strings(a.cites);
  cardsExist(ctx, cites);
  // a finding the person has ruled on is fixed for the run: neither reviewer reopens it
  const said = str(a.text);
  for (const [finding] of ruledFindings(ctx.session.state)) {
    if (namesFinding(said, finding)) throw new ToolError(`the person has ruled on ${finding}: it may not be reopened`);
  }
  // an overrule settles only what it set: a point that would move the finding back is refused, any other point on it is taken
  for (const o of activeOverrules(ctx.session.state)) {
    if (reopensOverrule(said, o)) throw new ToolError(`the person has overruled ${o.finding} (${overruleSays(o)}): that may not be reopened; any other point on ${o.finding} may be raised`);
  }
  let severity = str(a.severity) as "must_address" | "consider";
  let extra: Pick<Challenge, "class" | "finding" | "quote"> = {};
  let note: string | null = null;
  if (ctx.challenge_classes === true) {
    // CTI flow, task 4: the shared rule (src/core/challenge.ts) says what is recorded, against the findings of the draft under review
    const findings = ctx.session.state.drafts.findLast((d) => d.hash === hash)?.product.key_findings ?? [];
    const decided = decideChallenge({
      severity, ...(typeof a.class === "string" ? { class: a.class as FlowClass } : {}), ...(typeof a.finding === "string" ? { finding: a.finding } : {}), ...(typeof a.quote === "string" ? { quote: a.quote } : {}),
    }, findings);
    if ("refuse" in decided) throw new ToolError(decided.refuse);
    ({ severity, note } = decided);
    extra = { ...(decided.class === undefined ? {} : { class: decided.class }), ...(decided.finding === undefined ? {} : { finding: decided.finding, quote: decided.quote! }) };
  }
  let id = "";
  ctx.session.commit((_s, ids) => {
    id = ids.next("challenge");
    return [{ type: "challenge.raised", actor: ctx.actor, payload: { challenge: { id, draft_hash: hash, severity, text: str(a.text), cites, ...extra } } }];
  });
  if (!Object.hasOwn(ctx.session.state.challenges, id)) throw new ToolError("the challenge was not recorded");
  return done(note === null ? `challenge ${id}` : `challenge ${id}: ${note}`, { challenge: id, ...(note === null ? {} : { note }) });
}

const OPEN_LISTED = 20;
const GIVEN_CHARS = 200;
/** What the model itself gave, on one line and cut short, for the refusal it reads. */
const clip = (t: string): string => {
  const flat = t.replace(/\s+/g, " ").trim();
  return flat.length > GIVEN_CHARS ? `${flat.slice(0, GIVEN_CHARS)}…` : flat;
};

async function answerChallenge(ctx: ToolContext, a: Record<string, Json>): Promise<ToolResult> {
  reviewing(ctx);
  const given = str(a.challenge);
  const open = Object.values(ctx.session.state.challenges).filter((c) => c.status === "open");
  // the challenge's id, or else its exact text (a model often answers a challenge by its question)
  const byId = open.find((c) => c.id === given);
  const byText = byId === undefined ? open.filter((c) => c.text.trim() === given.trim()) : [];
  const c = byId ?? (byText.length === 1 ? byText[0]! : null);
  if (c === null) {
    // ids only: a challenge's text may be stricter than what this model may receive, and a refusal carries no marking of it
    const listed = open.slice(0, OPEN_LISTED).map((o) => o.id);
    const more = open.length > OPEN_LISTED ? `, and ${open.length - OPEN_LISTED} more` : "";
    const why = byText.length > 1 ? "; several open challenges have that text: answer by id" : "";
    throw new ToolError(`${clip(given)} is not an open challenge${why}; ${open.length === 0 ? "there is no open challenge" : `open challenges: ${listed.join(", ")}${more}`}`);
  }
  const id = c.id;
  ctx.session.commit(() => [{ type: "challenge.answered", actor: ctx.actor, payload: { challenge: id, answer: str(a.answer), action: str(a.action) as "revised" | "rebutted" } }]);
  return done(`answered ${id}`, { answered: id });
}

const text = { type: "string", minLength: 1, maxLength: MAX_TEXT, pattern: "\\S" } as const;
const card = idArg;
const cites = { type: "array", items: card, description: "ids of cards" } as const;
const citesOne = { ...cites, minItems: 1 } as const;
const time = { type: "string", minLength: 1, maxLength: 64, description: "an ISO UTC time" } as const;
const entity: Schema = { type: "object", additionalProperties: false, required: ["role", "type", "value", "cites"], properties: { role: { type: "string", enum: [...ENTITY_ROLES] }, type: idArg, value: idArg, cites: citesOne } };

/** propose_assessment's parameters. While a draft is assembled the likelihood is an enum of the profile standard's terms, read from the standard. */
/** Offered only where the loop declares route-backs (CTI flow, task 4). */
const CLASS_PARAMETERS: Record<string, Schema> = {
  class: { type: "string", enum: [...FLOW_CLASSES], description: "what kind of objection: evidence or reasoning may block; bias or fallacy block only with a finding and a quote of its claim; none is reasoning" },
  finding: { type: "string", minLength: 1, maxLength: 16, description: "the id of a finding of this draft" },
  quote: { type: "string", minLength: 1, maxLength: CHALLENGE_QUOTE_MAX, pattern: "\\S", description: "words of that finding's statement, exactly as written" },
};

function assessmentParameters(likelihood: readonly string[] | null): Schema {
  return params({
    claim: { ...text, description: "the plain assertion, without how likely it is (that goes in likelihood); it is worded as \"We assess it is <likelihood> that <claim>.\"" },
    likelihood: likelihood === null ? text : { type: "string", enum: [...likelihood] },
    confidence: { type: "string", enum: [...CONFIDENCES] }, confidence_basis: text, cites: citesOne,
    assumptions: { type: "array", items: text }, reasoning: text, replaces: card,
  }, ["claim", "likelihood", "confidence", "confidence_basis", "cites", "assumptions", "reasoning"]);
}
/** propose_options's parameters. While a decision record is assembled the option ids are the gate's, and a risk's likelihood the standard's terms. */
function optionsParameters(ids: readonly string[] | null, likelihood: readonly string[] | null): Schema {
  const id: Schema = ids === null ? idArg : { type: "string", enum: [...ids] };
  const option: Schema = { type: "object", additionalProperties: false, required: ["id", "title", "analysis", "cites"], properties: { id, title: text, analysis: text, cites: citesOne } };
  const risk: Schema = {
    type: "object", additionalProperties: false, required: ["id", "statement", "likelihood", "impact", "cites"],
    properties: { id: idArg, statement: text, likelihood: likelihood === null ? text : { type: "string", enum: [...likelihood] }, impact: { type: "string", enum: [...DR_IMPACTS] }, cites: citesOne },
  };
  return params({
    options: { type: "array", items: option, minItems: ids?.length ?? DR_OPTIONS_MIN, maxItems: ids?.length ?? DR_OPTIONS_MAX, description: "every option of the gate, in the gate's order, with its id and title as the gate gives them" },
    recommendation: { ...id, description: "the option you recommend: the signers choose, not you" },
    risk: { type: "array", items: risk, maxItems: DR_RISKS_MAX }, cites: citesOne,
  }, ["options", "recommendation", "cites"]);
}

/** propose_disposition's parameters: the closed vocabularies; never the seats or the alerts, which code fills. */
function dispositionParameters(): Schema {
  return params({
    disposition: { type: "string", enum: [...DISPOSITIONS] }, route: { type: "string", enum: [...ROUTES] },
    cause: { type: "object", additionalProperties: false, required: ["text", "cites"], properties: { text: { type: "string", minLength: 1, maxLength: CAUSE_MAX, pattern: "\\S" }, cites: citesOne } },
    entities: { type: "array", items: entity, minItems: 1, maxItems: ENTITIES_MAX }, duplicate_of: idArg,
    unit: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,31}$", description: "In a setup with business units: the unit that owns the host or account the alerts are about, as the org lookups show it (host_to_unit, account_to_person). Leave it out when no lookup names one." },
  }, ["disposition", "route"]);
}

/** propose_action's parameters: prose and a plan a person carries out; no script, no connector. */
function actionParameters(): Schema {
  const change: Schema = { type: "object", additionalProperties: false, required: ["target", "action", "reason"], properties: { target: text, action: text, reason: text } };
  return params({
    variant: { type: "string", enum: [...AR_VARIANTS] }, changes: { type: "array", items: change, minItems: 1, maxItems: AR_CHANGES_MAX }, fix_by: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "an ISO date, YYYY-MM-DD" },
    rollback: text, verify_plan: text, affected: { type: "array", items: entity, maxItems: AR_AFFECTED_MAX }, backtest: text,
  }, ["variant", "changes", "fix_by", "rollback", "verify_plan", "affected"]);
}
/** propose_after_action's parameters: the owner is a seat kind (checked against the roles index); no score. */
function afterActionParameters(): Schema {
  const change: Schema = { type: "object", additionalProperties: false, required: ["type", "summary", "owner", "cites"], properties: { type: { type: "string", enum: [...AA_CHANGE_TYPES] }, summary: text, owner: idArg, cites: citesOne } };
  return params({
    variant: { type: "string", enum: [...AA_VARIANTS] }, objectives: { type: "array", items: text, minItems: 1 }, went_well: { type: "array", items: text }, to_change: { type: "array", items: change, minItems: 1, maxItems: AA_CHANGES_MAX },
  }, ["objectives", "went_well", "to_change"]);
}

/** propose_explanations's parameters: a text per metric id; there is no field for a number. */
function explanationsParameters(): Schema {
  return params({ explanations: { type: "object", additionalProperties: { type: "string", minLength: 1, maxLength: EXPLANATION_MAX, pattern: "\\S" } } }, ["explanations"]);
}
/** propose_warning's parameters: the closed vocabularies and cards; never a time. */
function warningParameters(): Schema {
  const indicator: Schema = { type: "object", additionalProperties: false, required: ["id", "hit", "cites"], properties: { id: idArg, hit: { type: "boolean" }, cites: citesOne } };
  return params({
    variant: { type: "string", enum: [...SR_VARIANTS] }, level: { type: "string", enum: [...SR_LEVELS] },
    indicators: { type: "array", items: indicator, maxItems: SR_INDICATORS_MAX }, scope: { type: "array", items: entity, maxItems: ENTITIES_MAX },
    horizon_hours: { type: "integer", minimum: 1, maximum: SR_HORIZON_MAX_HOURS, description: "how many hours ahead the warning looks; leave out for none" },
  }, ["variant", "level", "indicators", "scope"]);
}

/** A refused narrative in a loop with named sections says where those go: they are the answer's, and no tool sets one. */
const refusedNarrative = (ctx: ToolContext, reason: string): string => {
  const said = refusedProposal(ctx, reason);
  return ctx.named_sections === undefined || ctx.named_by_tool === true ? said : `${said}; the named sections (${ctx.named_sections.join(", ")}) are not set with this tool: give them in your final answer's "sections"`;
};

export const ANALYSIS_TOOLS: ToolDef[] = [
  {
    name: "propose_assessment",
    description: "Propose a finding in the draft, citing the cards that support it. Write the claim plainly, give how likely it is as one of the standard's likelihood terms, and say how confident you are and why; the statement is worded from them. A card with no rows may be cited only when it is a proven negative with full coverage; any other empty card is a gap. A statement by the person may be cited; say in confidence_basis that the finding rests on the person's word. Name `replaces` to change one you already proposed.",
    parameters: assessmentParameters(null),
    parametersFor: (ctx) => assessmentParameters(ctx.draft?.terms?.likelihood ?? null),
    call: proposeAssessment, refused: refusedProposal,
  },
  {
    name: "propose_narrative", description: "Write one section of the draft: summary, gaps_and_limits, alternatives or assessment. A card with no rows that is not a proven negative with full coverage is a gap: name it only in gaps_and_limits.",
    parameters: params({ section: { type: "string", enum: SECTIONS.filter((s) => s !== "key_findings") }, text, cites }, ["section", "text", "cites"]),
    parametersFor: (ctx) => params({ section: { type: "string", enum: [...SECTIONS.filter((s) => s !== "key_findings"), ...(ctx.named_by_tool === true ? ctx.named_sections! : [])] }, text, cites }, ["section", "text", "cites"]),
    call: proposeNarrative, refused: refusedNarrative,
  },
  {
    name: "propose_facts",
    description: "State the assessment's facts: its verdict (hostile, benign or undetermined), the entities it names with each one's role (actor, affected, infrastructure or context), and the window the activity took place in. Each entity and the window cite the cards they rest on, and cites names the cards behind the facts as a whole. Give only the fields you set: each replaces what that field held, and the others are kept.",
    parameters: params({
      verdict: { type: "string", enum: [...VERDICTS] }, category: { type: "string", enum: [...CATEGORIES], description: "where a connectivity fault lies; leave out for none" },
      inquiry: { type: "string", enum: [...INQUIRIES], description: "what an insider inquiry finds: violation, authorised or compromised; leave out for none" },
      deconfliction: { type: "string", enum: [...DECONFLICTIONS], description: "whether activity was a registered exercise's; leave out for none" },
      effect: { type: "string", enum: [...EFFECT_LABELS], description: "what the later lookups show of an action's effect (a verification assessment): verified, partial, failed or side-effects; leave out for none" },
      notify: { type: "string", enum: [...NOTIFY_OUTCOMES], description: "whether a breach is to be notified; leave out for none" }, entities: { type: "array", items: entity, minItems: 1, maxItems: ENTITIES_MAX },
      window: { type: "object", additionalProperties: false, required: ["from", "to", "cites"], properties: { from: time, to: time, cites: citesOne } }, cites: citesOne,
      variant: { type: "string", enum: [...AS_VARIANTS, "verification"], description: "a matter's assessment: forensic (an examination of exhibits) or investigative (an offence's elements and actors); leave out for none" },
      timeline: { type: "array", maxItems: TIMELINE_ITEMS_MAX, items: { type: "object", additionalProperties: false, required: ["key", "at"], properties: { key: idArg, at: time } }, description: "events in order of time, each a key in lower case and an ISO UTC time" },
      exhibits: { type: "array", minItems: 1, maxItems: EXHIBITS_CITED_MAX, items: { type: "string", pattern: "^EX-[0-9]{4}$" }, description: "the exhibits a forensic assessment examined" },
      elements: { type: "array", minItems: 1, maxItems: ELEMENTS_MAX, items: { type: "object", additionalProperties: false, required: ["entity", "check", "expected", "observed", "verdict", "cites"], properties: { entity: idArg, check: text, expected: text, observed: text, verdict: { type: "string", enum: [...ITEM_VERDICTS] }, cites: citesOne } }, description: "the elements of the offence an investigative assessment states, each met (conform), not met (deviate) or unknown" },
    }, ["cites"]),
    call: proposeFacts, refused: refusedProposal,
  },
  {
    name: "propose_item",
    description: "State one item of the conformance report that code did not measure: an entity (a source), its cause, the check, what was observed, and the verdict, deviate or unknown, citing the cards that show it. Code copies the measured and declared items in; an item whose entity and cause a measured item holds with another verdict is refused, and so is an amount on an entity and cause a measured or declared item holds. A card with no rows that is not a proven negative with full coverage may not be cited. The same entity, cause and interval again replaces the item you stated.",
    parameters: params({
      entity: idArg, cause: { type: "string", enum: [...CAUSES] }, check: text, expected: text, observed: text, verdict: { type: "string", enum: ["deviate", "unknown"] },
      interval: { type: "object", additionalProperties: false, required: ["from", "to"], properties: { from: time, to: time } },
      amount: { type: "object", additionalProperties: false, required: ["value", "unit"], properties: { value: { type: "integer" }, unit: { type: "string", enum: ["hours", "minutes", "permille"] } } },
      cites: citesOne,
    }, ["entity", "cause", "check", "observed", "verdict", "cites"]),
    call: proposeItem, refused: refusedProposal,
  },
  {
    name: "propose_options",
    description: "Analyse the decision gate's options for the decision record: every option, in the gate's order with its id and title, each with your analysis and the cards it rests on; the option you recommend; and any risks, each with its likelihood, impact and cards. You do not decide: the signers choose an option at the gate, and code records their decision. Call it again to replace the whole analysis.",
    parameters: optionsParameters(null, null),
    parametersFor: (ctx) => optionsParameters(ctx.draft?.decision?.options.map((o) => o.id) ?? null, ctx.draft?.terms?.likelihood ?? null),
    call: proposeOptions, refused: refusedProposal,
  },
  {
    name: "propose_disposition",
    description: "Say what should become of the alert group this case disposes: its disposition (fp, benign-tp, tp-escalate, duplicate or needs-info) and the route (close or detection-engineering for fp and benign-tp; investigation, incident-response or insider-inquiry for tp-escalate; merge for duplicate; hold for needs-info). For fp and benign-tp give the cause, what the activity was, citing the cards that show it. For tp-escalate name the entities with their roles, at least one affected or actor. For duplicate give duplicate_of. Code adds the alerts and the seats the route reaches. You propose: a person signs the publish gate, and the signed publish is the decision. Call it again to replace the proposal.",
    parameters: dispositionParameters(), call: proposeDisposition, refused: refusedProposal,
  },
  {
    name: "propose_action",
    description: "Draft the action request: its variant, the changes it asks for (a target, the action and why), the date to fix it by, how to roll it back, how a person verifies it was done, and the entities it affects, citing the cards each rests on. It is prose and a plan a person carries out: the workbench changes nothing. Call it again to replace the request.",
    parameters: actionParameters(), call: proposeAction, refused: refusedProposal,
  },
  {
    name: "propose_after_action",
    description: "Draft the after-action: its variant (incident unless an exercise, purple-team or near-miss), its objectives, what went well, and what to change, each with a type (lesson, detection, telemetry, playbook or process), a summary, the seat kind that owns it and the cards it rests on. You do not score it: the Judge does. Call it again to replace the account.",
    parameters: afterActionParameters(), call: proposeAfterAction, refused: refusedProposal,
  },
  {
    name: "propose_explanations",
    description: "Explain a status report's metrics: one short text for each metric whose value changed (a non-zero delta), by metric id. The values, the previous values and the deltas are computed by code from the kept result cards and the earlier report: you state no number. A first report's metrics need no explanation; any other may be explained too. Call it again to add or replace explanations.",
    parameters: explanationsParameters(), call: proposeExplanations, refused: refusedProposal,
  },
  {
    name: "propose_warning",
    description: "State the sitrep: its variant (warning when something is about to happen to named entities, watch-tick when nothing warrants a warning), the level (warn for a warning; clear or watch for a tick), the indicators you weighed with whether each hit and the cards that show it, the entities a warning is about (none for a tick) and how many hours ahead it looks. A warning needs at least one hit indicator and one entity. You state no time: code sets when the sitrep was made. Call it again to replace it.",
    parameters: warningParameters(), call: proposeWarning, refused: refusedProposal,
  },
  { name: "request_research", description: "Ask for more research on a question the draft cannot answer yet.", parameters: params({ question: text }, ["question"]), call: requestResearch },
  {
    name: "raise_challenge", description: "Challenge the draft under review. must_address means it cannot pass until answered.",
    parameters: params({ severity: { type: "string", enum: [...SEVERITIES] }, text, cites }, ["severity", "text", "cites"]), call: raiseChallenge,
    parametersFor: (ctx) => params({ severity: { type: "string", enum: [...SEVERITIES] }, text, cites, ...(ctx.challenge_classes === true ? CLASS_PARAMETERS : {}) }, ["severity", "text", "cites"]),
  },
  {
    name: "answer_challenge", description: "Answer an open challenge, named by its id (or its exact text): say it was revised in the draft or rebut it.",
    parameters: params({ challenge: { ...text, description: "the challenge's id, or its exact text" }, answer: text, action: { type: "string", enum: [...ANSWER_ACTIONS] } }, ["challenge", "answer", "action"]), call: answerChallenge,
  },
];
