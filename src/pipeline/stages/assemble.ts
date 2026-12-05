import type { Json } from "../../core/canonical";
import { AUDIT_NEEDED, auditProblem, claimIdsOf } from "../../core/drafting-limits";
import { isPlainObject } from "../../core/canonical";
import { activeOverrules, latestDraft, loopOf, openMustAddress, openQuestions, caseLabels } from "../../core/state";
import type { Actor, Draft, Entry, EntryInput, Product } from "../../core/types";
import type { Schema } from "../../core/schema";
import type { CaseSession } from "../../core/session";
import { ContextError, packPart } from "../../agents/context";
import type { PackPart } from "../../agents/context";
import type { CallRecord } from "../../agents/loop";
import { draftState, notSeen } from "../../agents/tools/analysis";
import { carriedParts, staleSections } from "../../core/carry";
import type { AnswerParts } from "../../core/carry";
import { buildProduct, criterionBasis, forcedProposal, lackingOf, carriedCites, composeChange, DEFAULT_VARIANT, DraftWork, draftOf, NOT_SECTIONS, REQUIRED_SECTIONS, reportBasis, termsOf } from "../../agents/draft";
import { isCriterionInputs } from "../../core/criterion";
import type { DecisionBasis, HandoffBasis, ReportBasis, TriageBasis } from "../../agents/draft";
import type { CompareInputs } from "../../core/compare";
import { envelopeProblem } from "../../core/envelope";
import { hypothesesSchema, hypothesisIds, productHypothesesProblem } from "../../core/hypotheses";
import { namedCards, productSectionsProblem, sectionCards, SECTION_CITES_MAX, sectionsAskSentence, sectionsToolSentence, SOURCES_SECTION, sourcesCited, statedSections, withSections, writtenSections } from "../../core/sections";
import type { ProductSection, SectionsDecl } from "../../core/sections";
import type { HypComparison, HypMatrix } from "../../core/hypotheses";
import type { DrGate } from "../../core/envelope";
import { ALERT_TYPE, ROUTE_ALLOWED } from "../../core/triage";
import { orgKinds } from "../../reference/roles";
import { sha256Hex } from "../../core/hash";
import { canonical } from "../../core/canonical";
import { effectiveRule } from "../../core/org";
import type { Org } from "../../core/org";
import { ToolError } from "../../agents/tools/kit";
import type { StageEnd, StageEnv } from "../engine";
import { overruledFindings } from "../overrule";
import { digestParts, restParts } from "../digest";
import { questionMarking, withOpenQuestions } from "../questions";
import { pendingSendBack, reviewPointsPart } from "../review-points";
import { agentActor, lastPass, noSchema, requestsOfPass, stageAgent, stageOfRole, titleOf } from "./agent";
import { statusCardEntry, statusOf } from "./status";
import type { StatusMade } from "./status";

/**
 * What is wrong with the latest draft, from the ledger: failed checks and a person's rejection, as one part. The reviewers' points are a part of their own.
 * It is about that draft, so it has the draft's marking at least.
 */
function mustFix(session: CaseSession): PackPart | null {
  const state = session.state;
  const d = latestDraft(state);
  if (d === null || !Object.hasOwn(state.reviews, d.hash)) return null;
  const entries = session.entries();
  const r = state.reviews[d.hash]!;
  const out: string[] = [];
  for (const c of r.checks) {
    if (c.pass) continue;
    if (c.findings.length === 0) out.push(`Check ${c.check} failed`);
    for (const x of c.findings) out.push(`Check ${x.check} failed at ${x.where}: ${x.message}`);
  }
  // the reviewers' points are in their own part, one list labelled by reviewer (reviewPointsPart)
  if (r.rejected !== null) out.push(`The person rejected this revision: ${r.rejected.reason}`);
  if (out.length === 0) return null;
  return packPart({
    kind: "note", id: "must-fix", title: "What must be fixed in the latest draft", text: out.map((x) => `- ${x}`).join("\n"), fixed: true,
    entries, written_by: [], floor: d.product.marking,
  });
}

/** The previous draft's findings, shown as reference to an Assemble pass whose draft holds only what it proposes. As strict as that draft. */
function previousFindings(session: CaseSession, d: Draft): PackPart {
  return packPart({
    kind: "draft", id: `draft-${d.n}-findings`, title: `Draft ${d.n}'s findings, for reference: they are not carried into the new draft; restate the ones you keep`,
    text: JSON.stringify(d.product.key_findings, null, 2), fixed: true, entries: session.entries(), written_by: [], floor: d.product.marking,
  });
}

/** Said when an answer carries a change kind the record rules out. `first` is the standard's first change term. */
export const nothingPublished = (first: string): string => `nothing has been published in this case before, so the change is '${first}'`;
/** The answer schema with change_kind allowing exactly the standard's change terms. A schema with no change_kind is unchanged. */
export function changeKinds(schema: Schema, terms: readonly string[]): Schema {
  const kind = schema.properties?.change_kind;
  if (kind === undefined) return schema;
  return { ...schema, properties: { ...schema.properties, change_kind: { ...kind, enum: [...terms] } } };
}
/** The answer schema with change_kind allowing only the first change term: what a case with no earlier publication allows. Other schemas are unchanged. */
export function firstJudgmentOnly(schema: Schema, first: string): Schema {
  const kind = schema.properties?.change_kind;
  if (kind === undefined || !Array.isArray(kind.enum) || !kind.enum.includes(first)) return schema;
  return { ...schema, properties: { ...schema.properties, change_kind: { ...kind, enum: [first] } } };
}

/**
 * What a conformance report is built from: the latest compare card of the case that is not discarded, the rules its recorded inputs hold, and
 * the variant the compare stage names (DEFAULT_VARIANT when none). A sentence when there is no such card or its inputs cannot be read.
 */
function reportOf(env: StageEnv): ReportBasis | string {
  const { session, deps } = env;
  // the latest card a report is copied from: a compare card, or (slice 21) a criterion card, whichever the case made last and has not discarded
  const card = Object.values(session.state.cards)
    .filter((c) => (c.derived?.by === "compare" || c.derived?.by === "criterion") && c.place !== "discarded")
    .sort((a, b) => b.created_seq - a.created_seq)[0];
  if (card === undefined) return "there is no compare card to report on: a conformance report is made from one";
  let inputs: unknown;
  try {
    inputs = JSON.parse(session.blobs.text(card.derived!.inputs.blob));
  } catch {
    return `the inputs of ${card.derived!.by} card ${card.id} cannot be read`;
  }
  if (card.derived!.by === "criterion") {
    if (!isCriterionInputs(inputs)) return `the inputs of criterion card ${card.id} are not criterion inputs`;
    return criterionBasis(card, inputs);
  }
  if (!Array.isArray((inputs as CompareInputs).rules)) return `the inputs of compare card ${card.id} hold no rules`;
  const variant = deps.pipeline.stages.find((x) => x.role === "compare")?.compare?.variant ?? DEFAULT_VARIANT;
  return reportBasis(card, inputs as CompareInputs, variant);
}

/**
 * What a decision record is drafted against (slice 17): the loop's decision gate (its publish stage with `decision`), its variant and options,
 * and the authority: the seat kinds of the gate's effective rule under the org the run bound (from the case's own `org.bound` blob, so a
 * replay reads what the run read; the small-org default when none). A sentence when there is no such gate or its rule cannot be used.
 */
function decisionOf(env: StageEnv): DecisionBasis | string {
  const { session, deps } = env;
  const decide = deps.pipeline.stages.find((x) => x.gate === "publish" && x.decision !== undefined);
  if (decide === undefined || decide.decision === undefined) return "the loop has no decision gate: a decision record is drafted for one";
  let org: Org | null = null;
  const bound = session.state.org.bound;
  if (bound !== null) {
    try {
      org = JSON.parse(session.blobs.text(bound.blob.blob)) as Org;
    } catch {
      return `the org ${bound.org} the run bound cannot be read`;
    }
  }
  const rule = effectiveRule(decide, org, loopOf(session.state, deps.config.loops.default), decide.id);
  if (rule === null) return `the decision gate "${decide.id}" names no seats`;
  if ("problem" in rule) return rule.problem;
  return { variant: decide.decision.variant, options: rule.options ?? decide.decision.options, authority_ref: rule.seats.join(", ") };
}

/**
 * What a triage note is drafted against (slice 18): the case's starting values of type `alert`, in order, and the stage's `routes`. Both are
 * the ledger's and the manifest's, so a replay reads what the run read. A sentence when the case has no starting alert.
 */
function triageOf(env: StageEnv): TriageBasis | string {
  const alerts = (env.session.state.meta?.starting ?? []).filter((o) => o.type === ALERT_TYPE).map((o) => o.value);
  if (alerts.length === 0) return "a triage note disposes the case's starting alerts, and this case has none";
  if (env.stage.routes === undefined) return "the triage-note stage names no routes";
  return { alerts, routes: env.stage.routes };
}

/** The sha256 of each card's canonical body as its `card.created` recorded it: what a decision record's package names. */
function cardHashes(session: StageEnv["session"]): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of session.entries()) if (e.type === "card.created") out.set(e.payload.card.id, sha256Hex(canonical(e.payload.card as unknown as Json)));
  return out;
}

/** What the analyst is told it may state, only in a stage that makes a conformance report, a decision record or lists propose_facts (so a sample run's task is as before). */
function statesLines(env: StageEnv, report: ReportBasis | null, decision: DecisionBasis | null = null, triage: TriageBasis | null = null, handoff: HandoffBasis | null = null, status: StatusMade | null = null): string[] {
  if (status !== null) {
    const changed = status.basis.metrics.filter((m) => m.delta !== null && m.delta !== 0);
    return [
      `This draft is a status report (${status.basis.variant}) over ${status.basis.period.from} to ${status.basis.period.to}. Code computed its metrics from the kept result cards, and their changes from the earlier report: you state no number.`,
      ...status.basis.metrics.map((m) => `- ${m.id} (${m.definition}): ${m.value}${m.previous === null ? ", no earlier value" : `, was ${m.previous}, change ${m.delta! > 0 ? "+" : ""}${m.delta}`}`),
      changed.length === 0 ? "With propose_explanations you may explain any metric; none changed." : `With propose_explanations explain each metric that changed: ${changed.map((m) => m.id).join(", ")}.`,
    ];
  }
  if (env.stage.product === "sitrep") {
    return [
      "This draft is a sitrep. With propose_warning state it: warning (level warn) when something is about to happen to the named entities, or a watch-tick (level clear or watch) when nothing warrants a warning.",
      "Give the indicators you weighed, each with whether it hit and the cards that show it; a warning needs at least one hit indicator and at least one entity in its scope. You state no time: code sets when the sitrep was made.",
    ];
  }
  if (handoff !== null) {
    return handoff.kind === "action-request" ? [
      "This draft is an action request.",
      "With propose_action give its variant (contain, block, patch, rule-change, config, account, logging or collect-evidence) and list the changes (a target, the action and why), the ISO date to fix it by, how to roll it back, how a person verifies it was done, and the entities it affects, citing the cards each rests on.",
      "It is prose and a plan a person carries out: the workbench changes nothing, so write no script and no configuration text.",
    ] : [
      "This draft is an after-action.",
      "With propose_after_action give the objectives (its variant is incident unless it is an exercise, a purple-team or a near-miss), what went well, and what to change: each a lesson, detection, telemetry, playbook or process item with its summary, the seat kind that owns it and the cards it rests on.",
      "You do not score it: the Judge does.",
    ];
  }
  if (triage !== null) {
    return [
      `This draft is a triage note on ${triage.alerts.length === 1 ? "1 alert" : `${triage.alerts.length} alerts`}: ${triage.alerts.join(", ")}. Code puts them in it.`,
      "With propose_disposition say what should become of them: the disposition (fp, benign-tp, tp-escalate, duplicate or needs-info) and the route it takes.",
      ...(Object.entries(ROUTE_ALLOWED) as [string, readonly string[]][]).map(([d, rs]) => `- ${d}: ${rs.join(", ")}`),
      "For fp and benign-tp give the cause, what the activity was, citing the cards that show it. For tp-escalate name the entities with their roles, at least one affected or actor. For duplicate give duplicate_of.",
      "You propose: the route is a proposal, a person signs the publish gate, and the signed publish is the decision.",
    ];
  }
  if (decision !== null) {
    // the options and what each takes, and nothing of who signs: the analyst drafts, the signers decide
    return [
      `This draft is a decision record (${decision.variant}). Its decision gate offers these options, in this order:`,
      ...decision.options.map((o) => `- ${o.id} ("${o.title}"): conditions ${o.conditions}, expiry ${o.expiry}`),
      "With propose_options analyse every option, in this order with its id and title, citing the cards each rests on, recommend one, and name any risks. You do not decide: the signers choose an option at the gate, with its conditions and expiry, and code records their decision.",
      "The statements the record cites are its package: code lists them with their hashes.",
    ];
  }
  if (report !== null && report.criterion === true) {
    return [
      `This draft is a conformance report (${report.variant}). Code copies the items of criterion card ${report.card} into it: each control tested in code, measured, with its control and, for a deviation an active exception covers, the exception (the verdict stays deviate). You state no verdict and no item.`,
      "Write the findings and the narrative from the card: explain what deviates and what is waived, and say what could not be measured.",
    ];
  }
  if (report !== null) {
    return [
      `This draft is a conformance report (${report.variant}). Code copies the items of compare card ${report.card} into it, measured and declared, as they are: you do not set or change them.`,
      "With propose_item you may add a stated item that code did not measure: an entity, its cause, the check, what was observed and the verdict, deviate or unknown, citing the cards that show it. An item whose entity and cause a measured item holds with another verdict is refused.",
    ];
  }
  if ((env.stage.tools ?? []).includes("propose_facts")) {
    return ["With propose_facts you may state the assessment's verdict (hostile, benign or undetermined), the entities it names with their roles (actor, affected, infrastructure or context) and the window of the activity, each citing cards. A fact you do not set again is kept from the draft before."];
  }
  return [];
}

const typedSources = "the sources section is built by code from the cited cards: leave it out of the answer";

/** The answer schema with the `sections` list of a loop that declares some, added in code (the schema file every loop shares is not changed): the ids the model may write, and nothing but id, text and cites. */
function sectionsSchema(schema: Schema, decl: SectionsDecl): Schema {
  const ids = writtenSections(decl);
  if (schema.properties === undefined || ids.length === 0) return schema;
  return {
    ...schema,
    properties: {
      ...schema.properties,
      sections: {
        type: "array", maxItems: ids.length * 2, description: "the draft's named sections, each id once",
        items: { type: "object", additionalProperties: false, required: ["id", "text", "cites"], properties: { id: { type: "string", enum: ids }, text: { type: "string" }, cites: { type: "array", maxItems: SECTION_CITES_MAX * 2, items: { type: "string" } } } },
      },
    },
  };
}

/** The previous draft's named sections, as reference: like its findings they are not carried into the new draft. As strict as that draft. */
function previousSections(session: CaseSession, d: Draft, keep = false): PackPart {
  return packPart({
    kind: "draft", id: `draft-${d.n}-sections`, title: keep ? `Draft ${d.n}'s named sections: each is kept unless you set it again` : `Draft ${d.n}'s named sections, for reference: they are not carried into the new draft; give again the ones you keep`,
    text: JSON.stringify((d.product.sections ?? []).filter((s) => s.id !== SOURCES_SECTION), null, 2), fixed: true, entries: session.entries(), written_by: [], floor: d.product.marking,
  });
}

/** flow.revisions keep: the parts of the draft before that only an answer states, so one that changes them can give them whole. */
function previousAnswerParts(session: CaseSession, d: Draft): PackPart {
  const { claims, judgments, hypotheses, matrix } = d.product;
  return packPart({
    kind: "draft", id: `draft-${d.n}-answer-parts`, title: `Draft ${d.n}'s claims, judgments, hypotheses and matrix: each is kept unless your answer gives it`,
    text: JSON.stringify({ claims, judgments, hypotheses, matrix }), fixed: true, entries: session.entries(), written_by: [], floor: d.product.marking,
  });
}

/** The reason for the draft: why this revision exists. */
function reasonFor(env: StageEnv): string {
  const { session, stage } = env;
  if (session.state.drafts.length === 0) return "first draft";
  // the current run's send-back that this pass answers (a failed pass before it did not answer it)
  const back = pendingSendBack(session.state, session.entries(), stage.id);
  if (back !== null) {
    const from = session.state.run.stages.find((s) => s.id === back.payload.from)?.title ?? back.payload.from;
    return `revised after ${from}: ${back.payload.reason}`;
  }
  return "revised";
}

/** flow.audit required: the answer schema made to hold the audit, so that the example under it shows one. A schema with no claims is left as it is. */
function auditSchema(schema: Schema): Schema {
  const claims = schema.properties?.claims;
  if (claims === undefined || claims.items === undefined) return schema;
  const items = claims.items;
  return {
    ...schema, required: [...(schema.required ?? []), "claims"],
    properties: {
      ...schema.properties,
      claims: {
        ...claims, minItems: 1, description: `your claim audit, each claim id once: ${AUDIT_NEEDED}`,
        items: { ...items, properties: { ...items.properties, claim_id: { ...items.properties?.claim_id, default: "a claim id from the cards" }, verdict: { ...items.properties?.verdict, default: "unverified" } } },
      },
    },
  } as Schema;
}

/** flow.drafting batch: what the analyst is told of how to work. Each reply is a request that resends everything, so the calls go in as few replies as can be. */
function batchLines(session: CaseSession, declared: SectionsDecl | null, hypIds: readonly string[], audit: boolean): string[] {
  const open = Object.values(session.state.challenges).some((c) => c.status === "open" && c.run === session.state.run.id);
  // every section by its own name: a model told "every section" has taken a loop's named ones to be the four under other names
  const required = [...REQUIRED_SECTIONS, ...(declared === null ? [] : writtenSections({ required: declared.required, optional: [] }))];
  const optional = declared === null ? [] : writtenSections({ required: [], optional: declared.optional });
  return [
    "Each reply you give is a new request that sends you all of this again, and the run has a token budget. Put every call you can into one reply (at most 16): do not send one call at a time.",
    `In one reply: propose_assessment for every finding (each finding once); one propose_narrative call for each of these section values: ${required.join(", ")} (each is a section of its own)${optional.length === 0 ? "" : `, and for each of these you can support: ${optional.join(", ")}`}; and any other proposal this draft needs. Do not set again what was accepted; correct only what a call's refusal names. Then reply with the output.`,
    ...(audit ? [`The output also holds your claim audit, which no tool takes and prose in a section does not replace: in the output, ${AUDIT_NEEDED}. Give judgments there too if the question asks for them.`] : []),
    open ? "Answer each open challenge with answer_challenge in that same reply." : "There is no open challenge, so do not call answer_challenge: what sent the work back is fixed by revising the draft.",
    // the product's own rules for the comparison (src/core/hypotheses.ts), said before the answer rather than only when it breaks one
    ...(hypIds.length === 0 ? [] : [`In your answer compare each hypothesis (${hypIds.join(", ")}) once. A refuted one cites at least one card. A supported and a refuted one may not rest on the same findings unless an open one over those findings states the doubt.`]),
  ];
}

/**
 * Assemble: the analyst proposes findings and sections into a work copy of the latest draft. Code builds the product (objective, question,
 * marking and sources are never the model's) and is the only writer of `draft.revised` here. A request for research writes no draft.
 */
export async function assembleRunner(env: StageEnv): Promise<StageEnd> {
  const stalled = noSchema(env);
  if (stalled !== null) return stalled;
  const { session, deps, stage } = env;
  const state = session.state;
  const m = state.meta;
  if (m === null) return { kind: "stalled", reason: "Assemble: the case has no record yet" };
  const latest = latestDraft(state);
  // a finding's wording is composed from the profile standard's terms, read from the standard: one place
  const standard = deps.profile.standard === null ? null : deps.registry.get("standard", deps.profile.standard);
  const terms = termsOf(standard?.body ?? null);
  // a new finding takes an id no draft of the case has held and no overrule names: a dropped finding's id is never a new claim's (final review I1)
  const reserved = [...new Set([...state.drafts.flatMap((d) => d.product.key_findings.map((f) => f.id)), ...Object.keys(state.overrules)])];
  // a conformance report is built from the latest compare card, copied in code (slice 16); an assessment has none
  let report: ReportBasis | null = null;
  if (stage.product === "conformance-report") {
    const made = reportOf(env);
    if (typeof made === "string") return { kind: "stalled", reason: `${titleOf(env)}: ${made}` };
    report = made;
  }
  // a decision record is drafted against the loop's decision gate (slice 17): its options and authority, set in code
  let decision: DecisionBasis | null = null;
  if (stage.product === "decision-record") {
    const made = decisionOf(env);
    if (typeof made === "string") return { kind: "stalled", reason: `${titleOf(env)}: ${made}` };
    decision = made;
  }
  // a triage note disposes the case's starting alerts and records the seat kinds its route reaches, from the stage (slice 18)
  let triage: TriageBasis | null = null;
  if (stage.product === "triage-note") {
    const made = triageOf(env);
    if (typeof made === "string") return { kind: "stalled", reason: `${titleOf(env)}: ${made}` };
    triage = made;
  }
  // an action request or an after-action (slice 19): its variant is the stage's, its owners are seat kinds of the roles index
  let handoff: HandoffBasis | null = null;
  if (stage.product === "action-request" || stage.product === "after-action") {
    handoff = { kind: stage.product, owners: orgKinds().seatKinds };
  }
  // a status report's numbers are computed in code from the kept result cards and the baseline (slice 20); a sitrep's as_of is read again at the commit
  let status: StatusMade | null = null;
  if (stage.product === "status-report") {
    const made = statusOf(env);
    if (typeof made === "string") return { kind: "stalled", reason: made };
    status = made;
  }
  const sitrep = stage.product === "sitrep" ? { as_of: session.now() } : null;
  const work = new DraftWork(latest?.product ?? null, terms, reserved, report, decision, triage, handoff, status === null ? null : status.basis, sitrep);

  const extras: PackPart[] = [];
  let fixes: PackPart | null;
  let research: ReturnType<typeof lastPass> = null;
  try {
    fixes = mustFix(session);
    const points = reviewPointsPart(session, deps.pipeline, "assemble");
    const researchStage = stageOfRole(env, "research");
    research = researchStage === null ? null : lastPass(session, researchStage);
    if (fixes !== null) extras.push(fixes);
    if (points !== null) extras.push(points);
    if (research !== null) {
      // the researchers' notes are text models wrote: as strict as the requests of that pass
      const entries = session.entries();
      extras.push(packPart({
        kind: "research", id: "research-output", title: "Research's output", text: JSON.stringify(research.output, null, 2), fixed: false,
        entries, written_by: requestsOfPass(entries, research.entry), floor: null,
      }));
    }
  } catch (err) {
    if (err instanceof ContextError) return { kind: "stalled", reason: `${titleOf(env)}: ${err.message}` };
    throw err;
  }
  // the previous draft's findings are reference: this pass's draft holds only the findings proposed in it
  if (latest !== null && latest.product.key_findings.length > 0) extras.push(previousFindings(session, latest));
  const declared = deps.pipeline.flow?.sections ?? null;
  const batch = deps.pipeline.flow?.drafting === "batch";
  if (batch && declared !== null) work.requiredNamed = writtenSections({ required: declared.required, optional: [] });
  // flow.revisions keep: the parts this revision does not replace or remove are the draft before's (src/core/carry.ts)
  const keep = deps.pipeline.flow?.revisions === "keep";
  const live = (id: string): boolean => Object.hasOwn(session.state.cards, id) && session.state.cards[id]!.place !== "discarded";
  const stale = keep && latest !== null ? staleSections(latest.product, declared, live) : [];
  if (keep && latest !== null) {
    work.staleNamed = stale.map((s) => s.id);
    work.keptNamed = carriedParts(latest.product, {}, [], declared, []).sections.map((s) => s.id).filter((id) => !work.staleNamed.includes(id));
  }
  if (declared !== null && latest !== null && (latest.product.sections?.length ?? 0) > 0) extras.push(previousSections(session, latest, keep));
  if (keep && latest !== null && (latest.product.claims ?? latest.product.judgments ?? latest.product.hypotheses ?? latest.product.matrix) !== undefined) extras.push(previousAnswerParts(session, latest));
  if (deps.pipeline.flow?.pack === "digest") {
    // by reference (CTI flow, task 2): a line for every live card, the full text of the cited and the open-hypothesis cards only; the model reads the rest with read_card
    extras.push(...digestParts(state, { registry: deps.registry, max_marking: Object.hasOwn(state.pack_limits, stage.id) ? state.pack_limits[stage.id]! : null }));
    if (batch) extras.push(...restParts(state, deps.registry));
  } else {
    const live = Object.values(state.cards).filter((c) => c.place !== "discarded").sort((a, b) => b.created_seq - a.created_seq);
    for (const c of live) extras.push(packPart({ card: c, registry: deps.registry }));
  }

  // flow.audit required: the claim ids the cards hold; with none, or with an audit kept from the draft before, the output is not made to hold one
  const claimIds = deps.pipeline.flow?.audit === "required" && stage.product === undefined ? claimIdsOf(state.cards) : new Set<string>();
  const auditAsked = claimIds.size > 0 && !(keep && (latest?.product.claims?.length ?? 0) > 0);

  // CTI flow, task 2: a loop with a flow, whose accepted plan holds hypotheses, lets the answer compare them: added to the schema in code, narrowed to the plan's own ids
  const hypIds = deps.pipeline.flow !== undefined && state.plan.status === "accepted" && state.plan.current !== null ? hypothesisIds(state.plan.current) : [];
  const task = [
    "Assemble the draft.",
    `The question asked: ${m.asked}`,
    latest === null ? "There is no draft yet." : `Start from draft ${latest.n}; change only what needs changing. Its sections are kept unless you set them again. Its findings are not kept: this draft holds only the findings you propose now, so propose again each one you keep (name it in replaces to keep its id).`,
    ...(batch ? batchLines(session, declared, hypIds, auditAsked) : ["Propose one finding at a time, set each section, answer each open challenge, then reply with the output."]),
    ...(declared === null ? [] : [batch ? sectionsToolSentence(declared) : sectionsAskSentence(declared)]),
    ...(keep && latest !== null ? [
      `This is a revision. Claims, judgments, hypotheses, matrix and named sections you leave out are kept from draft ${latest.n} as they are. Give one to replace it whole; give claims, judgments or matrix as empty to remove it; set an optional named section's text to - to remove it.`,
      ...stale.map((s) => `Section ${s.id} of draft ${latest.n} cites ${s.cards.join(", ")}, which ${s.cards.length === 1 ? "was" : "were"} discarded: it is not kept as it is. Set it again with propose_narrative${declared!.optional.includes(s.id) ? " (or - to remove it)" : ""}.`),
    ] : []),
    "A finding's claim is the plain assertion; its likelihood is one of the standard's terms; the statement is worded from them by code. The change from earlier judgments is a change_kind and a change_detail.",
    ...statesLines(env, report, decision, triage, handoff, status),
    // CTI flow, task 4: only where the loop lists the check
    ...(deps.lock?.flow?.checks?.includes("read-before-cite") === true ? ["Read with read_card each card you will cite that is not in your context in full: a digest line is not a reading."] : []),
  ].join("\n");
  const actorId = deps.profile.stages[stage.id]?.agent ?? "analyst";
  // flow.audit required: a first comparison (none kept from the draft before) is named with whatever else a refused answer lacks
  const comparisonAsked = deps.pipeline.flow?.audit === "required" && hypIds.length > 0 && !(keep && latest?.product.hypotheses !== undefined);
  // the change follows the record: with nothing published in this case, the only change is a first judgment
  // the kinds are the standard's change terms; its first is the only one while nothing is published
  const nothing = state.published.length === 0;
  const byTerms = terms === null ? null : (s: Schema): Schema => (nothing ? firstJudgmentOnly(changeKinds(s, terms.change_terms), terms.first_change) : changeKinds(s, terms.change_terms));
  const explain = (a: Json): string[] => {
    if (!isPlainObject(a)) return [];
    const given = a as Record<string, Json>;
    return [
      ...(auditAsked && !Object.hasOwn(given, "claims") ? [`the output holds no claim audit: ${AUDIT_NEEDED}`] : []),
      // the one re-ask says this too: it is otherwise found only once the answer fits its schema, when no re-ask is left
      ...(comparisonAsked && !Object.hasOwn(given, "hypotheses") ? [`the output compares no hypothesis: compare each of ${hypIds.join(", ")} once in hypotheses`] : []),
      ...(terms !== null && nothing && typeof given.change_kind === "string" && given.change_kind !== terms.first_change ? [nothingPublished(terms.first_change)] : []),
      ...(declared !== null && Array.isArray(given.sections) && given.sections.some((s) => isPlainObject(s) && (s as Record<string, Json>).id === SOURCES_SECTION) ? [typedSources] : []),
    ];
  };
  const narrowing = byTerms === null && hypIds.length === 0 && declared === null && !auditAsked ? {} : {
    narrow: (s: Schema): Schema => {
      const compared = hypothesesSchema(byTerms === null ? s : byTerms(s), hypIds);
      const made = auditAsked ? auditSchema(compared) : compared;
      return declared === null || batch ? made : sectionsSchema(made, declared);
    },
    ...((terms !== null && nothing) || declared !== null || auditAsked || comparisonAsked ? { explain } : {}),
  };
  // an answer over an empty required section or no finding is not accepted; a request for research is not a draft, so it is not held to it
  const lacking = (): string[] => (work.research.length > 0 ? [] : lackingOf(work));
  const lackingAsk = (missing: string[]): string => {
    const sections = missing.filter((x) => !NOT_SECTIONS.includes(x));
    const tools = [
      ...(sections.length > 0 ? ["propose_narrative"] : []), ...(missing.includes("findings") ? ["propose_assessment"] : []), ...(missing.includes("options") ? ["propose_options"] : []),
      ...(missing.includes("disposition") ? ["propose_disposition"] : []), ...(missing.includes("action") ? ["propose_action"] : []), ...(missing.includes("after_action") ? ["propose_after_action"] : []),
      ...(missing.includes("explanations") ? ["propose_explanations"] : []), ...(missing.includes("warning") ? ["propose_warning"] : []),
    ].join(" and ");
    return `The draft still has no ${missing.join(", ")}; propose ${missing.length === 1 && missing[0] === "findings" ? "one" : "them"} with ${tools}, then answer`;
  };
  // flow.drafting batch: after a reply of proposals the analyst is told what is kept and what is left
  const after = (ran: readonly CallRecord[]): { say: string; complete: boolean } | null => {
    if (!ran.some((c) => c.tool.startsWith("propose_") || c.tool === "answer_challenge")) return null;
    const missing = lacking();
    const clean = ran.every((c) => c.ok);
    const next = !clean ? "Correct only what was refused, in one reply."
      : missing.length > 0 ? "Propose what is missing now, in one reply."
        : `Unless you have a fact or an optional section you have not sent, reply now with the output and no tool call.${auditAsked ? ` The output must hold your claim audit: ${AUDIT_NEEDED}.` : ""}`;
    const left = missing.length > 0 ? `Still missing: ${missing.join(", ")}.` : "Nothing required is missing.";
    return { say: `Kept: ${draftState(work)}. Do not send again what you have sent and had accepted. ${left} ${next}`, complete: clean && missing.length === 0 };
  };
  // flow.drafting batch: a comparison the product could not hold is asked for again with the rule's own sentence, rather than ending the stage after the answer
  const problem = (answer: Json): string[] => {
    if (work.research.length > 0 || !isPlainObject(answer)) return [];
    const given = answer as Record<string, Json>;
    const held = (keep ? carriedParts(latest?.product ?? null, given as AnswerParts, [], null, hypIds) : given) as AnswerParts;
    // flow.audit required: the one rule verify holds the draft to
    const unaudited = auditProblem(held.claims, claimIds);
    if (unaudited !== null) return [unaudited];
    if (hypIds.length === 0) return [];
    const part: Record<string, unknown> = { key_findings: work.findings, ...(held.hypotheses === undefined ? {} : { hypotheses: held.hypotheses }), ...(held.matrix === undefined ? {} : { matrix: held.matrix }) };
    const why = productHypothesesProblem(part, { ids: hypIds, card: (id) => (Object.hasOwn(session.state.cards, id) ? { live: session.state.cards[id]!.place !== "discarded" } : null) });
    if (why !== null) return [why];
    const cited = [...((held.hypotheses ?? []) as HypComparison[]).flatMap((h) => h.cites), ...Object.values((held.matrix ?? {}) as HypMatrix).flatMap((row) => Object.keys(row))];
    const silent = [...new Set(cited)].filter((id) => notSeen({ session }, id) && !new RegExp(`(?<![\\w])${id}(?![\\w])`, "i").test(work.sections.gaps_and_limits));
    return silent.map((id) => `${id} is not seen (not proof of absence): leave it out of the hypotheses and the matrix`);
  };
  const end = await stageAgent(env, { actor_id: actorId, task, extras, draft: work, draft_hash: latest?.hash ?? null, lacking, lackingAsk, force: forcedProposal, ...(batch ? { after, problem } : {}), ...narrowing });
  if (end.kind !== "output") return end;
  const output = end.output as { change_kind?: string; change_detail?: string; assumptions?: string[]; hypotheses?: HypComparison[]; matrix?: HypMatrix; sections?: ProductSection[]; claims?: Product["claims"]; judgments?: Product["judgments"] };
  // flow.revisions keep: the answer's parts over the draft before's, and the named sections this pass set over those kept
  const set = [...work.named].map(([id, s]) => ({ id, ...s }));
  const parts = keep ? carriedParts(latest?.product ?? null, output, set, declared, hypIds) : null;
  const compared = parts ?? output;
  // the cards the comparison cites are cited like the facts' are: they take part in the product's marking, compartments, sources and recorded citations
  if (hypIds.length > 0 && (compared.hypotheses !== undefined || compared.matrix !== undefined)) {
    const cites = [...(compared.hypotheses ?? []).flatMap((h) => h.cites), ...Object.values(compared.matrix ?? {}).flatMap((row) => Object.keys(row))];
    work.factCites = [...new Set([...work.factCites, ...cites])];
  }

  // flow.drafting batch: the named sections are the tool's; otherwise they are the answer's
  const written = parts !== null ? parts.sections : batch ? set : output.sections ?? [];
  const given = declared === null ? [] : statedSections(declared, written).map((s) => ({ id: s.id, text: s.text, cites: [...s.cites] }));
  if (given.some((s) => s.id === SOURCES_SECTION)) return { kind: "stalled", reason: `${titleOf(env)}: ${typedSources}` };

  if (work.research.length > 0) {
    return { kind: "finished", outcome: "fail", draft_hash: null, output: end.output, reason: `more research is needed: ${work.research.map((r) => r.question).join("; ")}` };
  }
  // a must-address challenge left open would be lost in the new revision: the work is not accepted until it is answered
  const open = openMustAddress(session.state);
  if (open.length > 0) return { kind: "finished", outcome: "fail", draft_hash: null, output: end.output, reason: `challenge ${open[0]!.id} is still open` };
  // a person edited the draft while the analyst worked from the one before; theirs is not overwritten
  if ((latestDraft(session.state)?.hash ?? null) !== (latest?.hash ?? null)) {
    return { kind: "stalled", reason: `${titleOf(env)}: the draft was edited while it was being assembled. Resume to assemble again.` };
  }

  const now = session.state;
  const objective = m.objective === null ? "" : deps.registry.get("objective", m.objective)?.title ?? m.objective;
  // the requests of this pass wrote the text: those made in this stage since its latest start
  const entries = session.entries();
  const started = entries.reduce((n, e) => (e.type === "stage.started" && e.payload.stage === stage.id ? e.seq : n), 0);
  const written_at = entries.flatMap((e) => (e.type === "model.request" && e.stage === stage.id && e.seq > started ? [e.payload.marking] : []));
  // the person's overrules hold in every draft, whatever the analyst proposed: code puts them in place
  const held = overruledFindings(work.findings, activeOverrules(now), now.drafts, terms, (id) => Object.hasOwn(now.cards, id) && now.cards[id]!.place !== "discarded");
  work.findings.splice(0, work.findings.length, ...held);
  // a question the person has not answered is a gap, named by code; its text is a model's, so the draft is as strict as the request that wrote it
  const unanswered = openQuestions(now);
  work.setSection("gaps_and_limits", withOpenQuestions(work.sections.gaps_and_limits, unanswered), work.narrativeCites.gaps_and_limits);
  // a question whose request cannot be found fails closed, as its answer does
  for (const q of unanswered) written_at.push(questionMarking(session, q) ?? "TLP:RED");
  // a decision record's package names each statement with the hash of its card as recorded
  const hashes = decision === null ? null : cardHashes(session);
  // a sitrep's as_of is the time of its own draft entry: read now, after the analyst's turns, and the commit below is made at it
  const asOf = work.sitrep === null ? null : session.now();
  if (work.sitrep !== null && asOf !== null) work.sitrep.as_of = asOf;
  // the cards the named sections cite, and every card a finding's or a section's text names, are cited like the facts' are: they raise the marking and the compartments as a cite does (read here, with the findings as they will be written)
  if (declared !== null) {
    const named = namedCards({ ...work.sections, key_findings: work.findings, sections: given });
    work.factCites = [...new Set([...work.factCites, ...[...given.flatMap((s) => s.cites), ...named].filter((id) => Object.hasOwn(now.cards, id) && now.cards[id]!.place !== "discarded")])];
  }
  let product;
  try {
    product = buildProduct(work, {
      objective, question: m.asked, case_marking: m.marking, case_compartments: caseLabels(session.state), cards: now.cards, source: (id) => deps.registry.source(id),
      untrusted: (id) => { const src = deps.registry.source(id); return src === null || deps.registry.rootOf(src.dir)?.trusted !== true; },
      assumptions: output.assumptions ?? [], change: output.change_kind === undefined ? "" : composeChange(output.change_kind, output.change_detail ?? "", terms?.first_change ?? ""), written_at,
      ...(hashes === null ? {} : { cardHash: (id: string) => hashes.get(id) ?? null }),
    });
  } catch (err) {
    if (err instanceof ToolError) return { kind: "stalled", reason: `${titleOf(env)}: ${err.message}` };
    throw err;
  }
  // the product's kind has its own shape; one that does not hold to it is not written (the fold would not take it)
  // a decision record is checked against its gate's options and the case's cards as they are now
  const gate: DrGate | null = decision === null || hashes === null ? null : {
    options: decision.options,
    card: (id) => (Object.hasOwn(now.cards, id) ? { live: now.cards[id]!.place !== "discarded", statement: now.cards[id]!.person !== undefined, sha256: hashes.get(id) ?? "" } : null),
  };
  // a triage note's cause and entities cite live cards, as the case holds them now
  const cardsNow = { card: (id: string) => (Object.hasOwn(now.cards, id) ? { live: now.cards[id]!.place !== "discarded", statement: now.cards[id]!.person !== undefined, sha256: "" } : null) };
  // the part is written only after the shared rule accepts it (envelopeProblem), against the plan accepted now
  if (hypIds.length > 0) {
    if (compared.hypotheses !== undefined) product.hypotheses = compared.hypotheses.map((h) => ({ id: h.id, verdict: h.verdict, finding_ids: [...h.finding_ids], cites: [...h.cites] }));
    if (compared.matrix !== undefined) product.matrix = Object.fromEntries(Object.entries(compared.matrix).map(([id, row]) => [id, { ...row }]));
  }
  // CTI flow, task 6b: an assessment's claims audit and judgments, where the setup's answer schema admits them; as given, and written only when they hold something
  if (product.kind === undefined) {
    if ((compared.claims?.length ?? 0) > 0) product.claims = compared.claims!.map((c) => ({ claim_id: c.claim_id, verdict: c.verdict }));
    if ((compared.judgments?.length ?? 0) > 0) product.judgments = compared.judgments!.map((j) => ({ topic: j.topic, likelihood: j.likelihood }));
  }
  const shape = envelopeProblem(product, gate, cardsNow, status === null && asOf === null ? null : {
    ...(status === null ? {} : { period: status.basis.period, metrics: status.basis.metrics }), ...(asOf === null ? {} : { as_of: asOf }),
  }, hypIds.length > 0 ? hypIds : null);
  if (shape !== null) return { kind: "stalled", reason: `${titleOf(env)}: ${shape}` };
  // a section carried over from the draft before keeps the cards it cited by tool only
  let carried = carriedCites(latest, product, now.cards);
  // named sections: code builds `sources` from the cards the draft will record as cited and derives what was left out; the shared rule (src/core/sections.ts) is the one verify holds the ledger to
  if (declared !== null) {
    const card = sectionCards(now.cards);
    // read from the built product itself (what buildProduct cited is held beside that object), and carried to the new one
    carried = draftOf(product, 1, { kind: "system", id: "engine" }, "", carried).cited ?? [];
    product = withSections(product, declared, given, carried, card);
    const why = productSectionsProblem(product as unknown as Record<string, unknown>, declared, { cited: sourcesCited(product as unknown as Record<string, unknown>, carried), card });
    if (why !== null) return { kind: "stalled", reason: `${titleOf(env)}: ${why}` };
  }
  const actor = agentActor(session, actorId);
  const reason = reasonFor(env);
  let hash = "";
  session.commit((s, ids) => {
    // a person stopped the run while the model was answering: the work is not recorded
    if (s.run.id !== state.run.id || s.run.status === "finished") return [];
    const draft = draftOf(product, s.drafts.length + 1, actor as Actor, reason, carried);
    hash = draft.hash;
    const entries: EntryInput[] = [];
    // the record of what a status report's numbers were computed from is written in the draft's own commit
    if (status !== null) entries.push(statusCardEntry(env, status, draft.hash, s.run.id, ids.next("card")));
    entries.push({ type: "draft.revised", actor, run: s.run.id, stage: stage.id, payload: { draft } });
    for (const finding of product.key_findings) entries.push({ type: "assessment.made", actor, run: s.run.id, stage: stage.id, payload: { finding, draft_hash: draft.hash } });
    return entries;
  }, asOf === null ? {} : { at: asOf });
  if (hash === "") return { kind: "stopped" };
  return { kind: "finished", outcome: "pass", draft_hash: hash, output: end.output as Json, reason: null };
}
