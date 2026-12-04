import type { Json } from "../core/canonical";
import { unionCompartments, withCompartments } from "../core/compartments";
import type { Compartment } from "../core/compartments";
import type { Schema } from "../core/schema";
import { canonical } from "../core/canonical";
import { sha256Hex } from "../core/hash";
import { byItem } from "../core/compare";
import type { CompareInputs } from "../core/compare";
import { ITEMS_MAX, envelopeProblem } from "../core/envelope";
import type { AsVariant, AaChange, Category, Deconfliction, EffectLabel, Inquiry, NotifyOutcome, AaVariant, ArChange, ArVariant, CrCoverage, CrItem, DrGate, DrOption, DrRisk, DrVariant, Entity, FactWindow, PackageItem, ProductKind, SrIndicator, SrLevel, SrVariant, StVariant, Verdict } from "../core/envelope";
import { EXPLANATION_MAX } from "../core/status";
import type { ComputedMetric } from "../core/status";
import type { Disposition, Route, TnCause } from "../core/triage";
import type { DecisionOption } from "../core/org";
import { CARD_REF, cardRefs } from "../core/state/cites";
import { BASIS_TEXT, PERSON_SOURCE } from "../core/state/person";
import type { CardState } from "../core/state/types";
import type { Actor, Draft, Finding, Marking, Product, Section } from "../core/types";
import { SECTIONS, strictest } from "../core/types";
import type { SourceManifest } from "../modules/manifests";
import { escapeRe } from "../modules/sqlguard";
import { ToolError } from "./tools/kit";

export type TextSection = Exclude<Section, "key_findings">;

/**
 * The product's text sections the sample checks require non-empty (07 alternatives, 08 gaps_and_limits; the summary and assessment are
 * what a reader takes the draft for): Assemble does not finish while one is empty. The one place the list is kept.
 */
export const REQUIRED_SECTIONS: readonly TextSection[] = SECTIONS.filter((s): s is TextSection => s !== "key_findings");

/** What a draft still lacks of what the checks require: the empty required sections by name, and "findings" when it has none. */
export function lackingOf(work: DraftWork): string[] {
  const out: string[] = REQUIRED_SECTIONS.filter((k) => work.sections[k].trim() === "");
  out.push(...work.requiredNamed.filter((id) => !work.named.has(id) && !work.keptNamed.includes(id) && !work.staleNamed.includes(id)));
  out.push(...work.staleNamed.filter((id) => !work.named.has(id)));
  if (work.findings.length === 0) out.push("findings");
  // a decision record is not drafted until the gate's options are analysed
  if (work.decision !== null && work.proposal === null) out.push("options");
  // a triage note is not drafted until its disposition is proposed
  if (work.triage !== null && work.disposition === null) out.push("disposition");
  // an action request or an after-action is not drafted until it is proposed
  if (work.handoff !== null && work.handoffProposal === null) out.push(work.handoff.kind === "action-request" ? "action" : "after_action");
  // a status report is not drafted until each change in a metric is explained; a sitrep, until its warning or tick is proposed
  if (work.status !== null && work.unexplained().length > 0) out.push("explanations");
  if (work.sitrep !== null && work.warning === null) out.push("warning");
  return out;
}

/** lackingOf's names that are not sections. */
export const NOT_SECTIONS: readonly string[] = ["findings", "options", "disposition", "action", "after_action", "explanations", "warning"];

/** A tool the loop makes the model call (tool_choice names it), its parameters narrowed for that request. */
export interface Forced { tool: string; narrow?: (parameters: Schema) => Schema }

/**
 * What a draft that lacks `missing` (lackingOf's names) is made to propose next: propose_narrative with its section narrowed to the missing
 * sections, else propose_assessment for a finding; null when nothing is missing.
 */
export function forcedProposal(missing: readonly string[]): Forced | null {
  // every other name lackingOf gives is a section: one of the four, or a named one the loop's tool sets
  const sections = missing.filter((s) => !NOT_SECTIONS.includes(s));
  if (sections.length > 0) {
    return { tool: "propose_narrative", narrow: (p) => ({ ...p, properties: { ...(p.properties ?? {}), section: { type: "string", enum: [...sections] } } }) };
  }
  if (missing.includes("findings")) return { tool: "propose_assessment" };
  if (missing.includes("options")) return { tool: "propose_options" };
  if (missing.includes("action")) return { tool: "propose_action" };
  if (missing.includes("after_action")) return { tool: "propose_after_action" };
  if (missing.includes("explanations")) return { tool: "propose_explanations" };
  if (missing.includes("warning")) return { tool: "propose_warning" };
  return missing.includes("disposition") ? { tool: "propose_disposition" } : null;
}

/** What the draft builder takes from the profile's standard (context/standards): the one place the terms are listed. */
export interface StandardTerms {
  /** The likelihood terms, in the standard's order. */
  likelihood: string[];
  /** Every term and variant, lower-cased and longest first, with the term each stands for. */
  names: { text: string; term: string }[];
  judgment_markers: string[];
  change_terms: string[];
  /** The first change term: the one that says this is a first judgment. */
  first_change: string;
}

const strList = (x: unknown): string[] | null => (Array.isArray(x) && x.every((v) => typeof v === "string") ? [...x] as string[] : null);

/** The terms of a standard's body; null when it does not list likelihood terms, judgment markers and change terms. */
export function termsOf(body: unknown): StandardTerms | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const markers = strList(b.judgment_markers);
  const change = strList(b.change_terms);
  if (!Array.isArray(b.likelihood) || b.likelihood.length === 0 || markers === null || change === null || change.length === 0) return null;
  const likelihood: string[] = [];
  const names: StandardTerms["names"] = [];
  for (const l of b.likelihood as unknown[]) {
    if (typeof l !== "object" || l === null || typeof (l as { term?: unknown }).term !== "string") return null;
    const term = (l as { term: string }).term;
    const also = strList((l as { also?: unknown }).also ?? []);
    if (also === null) return null;
    likelihood.push(term);
    for (const t of [term, ...also]) names.push({ text: t.toLowerCase(), term });
  }
  names.sort((a, b2) => b2.text.length - a.text.length);
  return { likelihood, names, judgment_markers: markers, change_terms: change, first_change: change[0]! };
}


/** The likelihood terms a text holds, longest match first, so "very likely" is not also "likely", each with the words that matched. A match is a whole phrase, as check 2 reads it. */
export function likelihoodMatches(text: string, terms: StandardTerms): { term: string; text: string }[] {
  let rest = text.toLowerCase();
  const found: { term: string; text: string; at: number }[] = [];
  for (const n of terms.names) {
    const re = new RegExp(`(?<![\\w])${escapeRe(n.text)}(?![\\w])`, "g");
    rest = rest.replace(re, (m: string, at: number) => { found.push({ term: n.term, text: m, at }); return " ".repeat(m.length); });
  }
  return found.sort((a, b) => a.at - b.at).map(({ term, text: t }) => ({ term, text: t }));
}
export const likelihoodTermsIn = (text: string, terms: StandardTerms): string[] => likelihoodMatches(text, terms).map((m) => m.term);

/** Words that may start a claim and are lower-cased inside the composed sentence; any other first word (a name, an address) is kept as written. */
const LEADING = new Set(["the", "a", "an", "this", "that", "these", "those", "it", "its", "there", "one", "some", "no", "all", "each", "every", "both", "neither", "none"]);

/**
 * A finding's statement, composed by code from the likelihood and the analyst's plain claim: "We assess it is <likelihood> that <claim>.", which
 * always carries exactly the one term. The claim is normalised first: a leading judgment marker of the standard ("we assess/judge/estimate", with
 * or without "that") and a leading "it is <term> that" (any term or variant of the standard) are removed, in any case and as often as they lead.
 */
export function composeStatement(likelihood: string, claim: string, terms: StandardTerms): string {
  const leads = [
    ...[...terms.judgment_markers].sort((a, b) => b.length - a.length).map((m) => new RegExp(`^${escapeRe(m)}(?![\\w])[\\s,:]*(?:that(?![\\w])[\\s,]*)?`, "i")),
    ...terms.names.map((n) => new RegExp(`^it\\s+is\\s+${escapeRe(n.text).replace(/ /g, "\\s+")}\\s+that(?![\\w])[\\s,]*`, "i")),
  ];
  let c = claim.trim();
  for (let again = true; again;) {
    again = false;
    for (const re of leads) if (re.test(c)) { c = c.replace(re, ""); again = true; break; }
  }
  c = c.replace(/[\s.]+$/, "");
  const first = /^[A-Za-z]+/.exec(c)?.[0] ?? "";
  if (LEADING.has(first.toLowerCase())) c = first.toLowerCase() + c.slice(first.length);
  return `We assess it is ${likelihood} that ${c}.`;
}

/**
 * The product's change from earlier judgments, composed by code from its kind (a change term of the standard) and the analyst's detail, so that
 * it always starts with the term. A detail that repeats the kind is not doubled. `first` is the standard's first change term, the one a first judgment takes.
 */
export function composeChange(kind: string, detail: string, first: string): string {
  let d = detail.trim();
  if (d.toLowerCase().startsWith(kind.toLowerCase())) d = d.slice(kind.length).replace(/^[\s,:]+/, "");
  d = d.replace(/[\s.]+$/, "");
  const head = kind.charAt(0).toUpperCase() + kind.slice(1);
  if (kind.toLowerCase() === first.toLowerCase()) return d === "" ? `${head}.` : `${head}: ${d}.`;
  return `${head} ${d === "" ? "the earlier judgment" : d}.`;
}

/** The facts an assessment may state (slice 16), each set by propose_facts, the latest proposal winning per field. */
export interface AssessmentFacts {
  verdict?: Verdict; entities?: Entity[]; window?: FactWindow; category?: Category; inquiry?: Inquiry; deconfliction?: Deconfliction; notify?: NotifyOutcome; effect?: EffectLabel;
  /** Slice 24: a matter's assessment: its variant (forensic or investigative), its timeline, the exhibits a forensic one cites and the elements of the offence an investigative one states (written as `items`). */
  variant?: AsVariant | "verification"; timeline?: { key: string; at: string }[]; exhibits?: string[]; elements?: CrItem[];
}

/**
 * What a conformance report is built from in code: the compare card it copies, the report's variant, the card's items as items (each also
 * citing the card), and the coverage and method from the card's recorded inputs. No model writes any of it.
 */
export interface ReportBasis { card: string; variant: string; items: CrItem[]; coverage: CrCoverage; method: string; /** Slice 21: the card is a criterion's (its items carry their control and any waiver). */ criterion?: true }

/** The variant a conformance report takes when the compare stage names none. */
export const DEFAULT_VARIANT = "coverage";
/** An item's key, as a part reads it: lower(entity) "|" cause. */
export const itemKey = (i: Pick<CrItem, "entity" | "cause">): string => `${i.entity.trim().toLowerCase()}|${i.cause}`;
const copyItem = (i: CrItem): CrItem => ({ ...i, interval: i.interval === null ? null : { ...i.interval }, amount: i.amount === null ? null : { ...i.amount }, cites: [...i.cites], ...(i.waived === undefined ? {} : { waived: { ...i.waived } }) });
const sameInterval = (a: CrItem["interval"], b: CrItem["interval"]): boolean => (a === null || b === null ? a === b : a.from === b.from && a.to === b.to);

/**
 * The basis of a conformance report from the compare card (its columns and rows, as compare wrote them with itemRow) and the rules its inputs
 * blob records. Each item cites the compare card too, so one compare made with no citation still cites a card. Coverage: checked is the
 * entities with a measured item that is not unknown, in scope the entities the rules name, as compare counts them.
 */
export function reportBasis(card: { id: string; columns: readonly string[]; rows: readonly (readonly Json[])[] }, inputs: Pick<CompareInputs, "rules">, variant: string = DEFAULT_VARIANT): ReportBasis {
  const at = (row: readonly Json[], c: string): Json => row[card.columns.indexOf(c)] ?? null;
  const text = (row: readonly Json[], c: string): string => { const v = at(row, c); return typeof v === "string" ? v : ""; };
  const items = card.rows.map((row): CrItem => {
    const from = at(row, "from"), to = at(row, "to"), value = at(row, "amount"), unit = at(row, "unit");
    const cites = text(row, "cites").split(",").map((x) => x.trim()).filter((x) => x !== "");
    return {
      entity: text(row, "entity"), cause: text(row, "cause") as CrItem["cause"], check: text(row, "check"), expected: text(row, "expected"), observed: text(row, "observed"),
      verdict: text(row, "verdict") as CrItem["verdict"], basis: text(row, "basis") as CrItem["basis"],
      interval: typeof from === "string" && typeof to === "string" ? { from, to } : null,
      amount: typeof value === "number" && typeof unit === "string" ? { value, unit } : null,
      cites: cites.includes(card.id) ? cites : [...cites, card.id],
    };
  });
  const checked = new Set(items.filter((i) => i.basis === "measured" && i.verdict !== "unknown").map((i) => i.entity));
  const kinds = [...new Set(inputs.rules.map((r) => r.rule))];
  return { card: card.id, variant, items, coverage: { checked: checked.size, in_scope: new Set(inputs.rules.map((r) => r.entity)).size }, method: `compare: ${kinds.join(", ")}` };
}

/** The variant a conformance report made from a criterion card takes: the controls tested. */
export const CRITERION_VARIANT = "controls";
/**
 * The basis of a conformance report from a criterion card (slice 21): its rows as items, `measured`, each with its control and, for a waived deviation, the entry and its
 * expiry (the verdict untouched); coverage counts controls (those with a measured item that is not unknown, of those the recorded controls file lists); the method names the rules
 * the controls use. Each item cites the card. No model writes any of it.
 */
export function criterionBasis(card: { id: string; columns: readonly string[]; rows: readonly (readonly Json[])[] }, inputs: { controls: { controls: readonly { test: { rule: string } }[] } }): ReportBasis {
  const base = reportBasis(card, { rules: [] }, CRITERION_VARIANT);
  const at = (row: readonly Json[], c: string): Json => row[card.columns.indexOf(c)] ?? null;
  const items = base.items.map((item, k): CrItem => {
    const row = card.rows[k]!;
    const control = at(row, "control"), entry = at(row, "waived_entry"), expiry = at(row, "waived_expiry");
    return { ...item, ...(typeof control === "string" ? { control } : {}), ...(typeof entry === "string" && typeof expiry === "string" ? { waived: { entry, expiry } } : {}) };
  });
  const checked = new Set(items.filter((i) => i.basis === "measured" && i.verdict !== "unknown").map((i) => i.control));
  const kinds = [...new Set(inputs.controls.controls.map((c) => c.test.rule))];
  return { card: card.id, variant: CRITERION_VARIANT, items, coverage: { checked: checked.size, in_scope: inputs.controls.controls.length }, method: `criterion: ${kinds.join(", ")}`, criterion: true };
}

/**
 * What a decision record is drafted against (slice 17), from the loop's decision gate: the record's variant, the gate's options (ids, titles,
 * and the conditions and expiry each takes), and the authority (the effective rule's seat kinds, joined). Code fills it; no model writes it.
 */
export interface DecisionBasis { variant: DrVariant; options: readonly DecisionOption[]; authority_ref: string }
/** The analyst's analysis of a decision gate's options (propose_options): never the decision. `cites` are the cards behind it as a whole. */
export interface OptionsProposal { options: DrOption[]; recommendation: string; risk?: DrRisk[]; cites: string[] }
const copyProposal = (p: OptionsProposal): OptionsProposal => ({
  options: p.options.map((o) => ({ ...o, cites: [...o.cites] })), recommendation: p.recommendation,
  ...(p.risk === undefined ? {} : { risk: p.risk.map((r) => ({ ...r, cites: [...r.cites] })) }), cites: [...p.cites],
});

/**
 * What a triage note is drafted against (slice 18), in code: the case's starting alerts, which it disposes, and the stage's `routes`, the seat kinds
 * each route reaches. Read from the case and the stage manifest alone (no clock, no roles index, no org), so a replay builds the same note.
 */
export interface TriageBasis { alerts: readonly string[]; routes: Readonly<Record<string, readonly string[]>> }
/** The analyst's proposal for a triage note (propose_disposition): the disposition and the route; never the alerts or the seats, which are code's. */
export interface DispositionProposal { disposition: Disposition; route: Route; cause?: TnCause; entities?: Entity[]; duplicate_of?: string; unit?: string }
const copyDisposition = (d: DispositionProposal): DispositionProposal => ({
  disposition: d.disposition, route: d.route,
  ...(d.cause === undefined ? {} : { cause: { text: d.cause.text, cites: [...d.cause.cites] } }),
  ...(d.entities === undefined ? {} : { entities: d.entities.map((e) => ({ ...e, cites: [...e.cites] })) }),
  ...(d.duplicate_of === undefined ? {} : { duplicate_of: d.duplicate_of }),
  ...(d.unit === undefined ? {} : { unit: d.unit }),
});

/** What an action request or an after-action is drafted as (slice 19): the kind, and the seat kinds an after-action's owners may name (null: not checked). */
export interface HandoffBasis { kind: "action-request" | "after-action"; owners: ReadonlySet<string> | null }
/** The analyst's proposal for an action request (propose_action): prose and a verify plan, never a script. */
export interface ActionProposal { kind: "action-request"; variant: ArVariant; changes: ArChange[]; fix_by: string; rollback: string; verify_plan: string; affected: Entity[]; backtest?: string }
/** The analyst's proposal for an after-action (propose_after_action): the scores are the Judge's, not a field. */
export interface AfterActionProposal { kind: "after-action"; variant: AaVariant; objectives: string[]; went_well: string[]; to_change: AaChange[] }
export type HandoffProposal = ActionProposal | AfterActionProposal;
const copyHandoff = (p: HandoffProposal): HandoffProposal => p.kind === "action-request"
  ? { kind: p.kind, variant: p.variant, changes: p.changes.map((c) => ({ ...c })), fix_by: p.fix_by, rollback: p.rollback, verify_plan: p.verify_plan, affected: p.affected.map((e) => ({ ...e, cites: [...e.cites] })), ...(p.backtest === undefined ? {} : { backtest: p.backtest }) }
  : { kind: p.kind, variant: p.variant, objectives: [...p.objectives], went_well: [...p.went_well], to_change: p.to_change.map((c) => ({ ...c, cites: [...c.cites] })) };

/**
 * What a status report is drafted against (slice 20), in code: the variant, the period (the case window), the metrics computed from the kept result cards and
 * the baseline, and the result cards they were read from. The analyst writes only each metric's explanation.
 */
export interface StatusDraftBasis { variant: StVariant; period: { from: string; to: string }; metrics: ComputedMetric[]; cards: string[] }
/** What a sitrep is drafted against: the time of the draft's own entry, which code sets as `as_of`. */
export interface SitrepDraftBasis { as_of: string }
/** The analyst's proposal for a sitrep (propose_warning): never the time. */
export interface WarningProposal { variant: SrVariant; level: SrLevel; indicators: SrIndicator[]; scope: Entity[]; horizon: { hours: number } | null }
const copyWarning = (w: WarningProposal): WarningProposal => ({
  variant: w.variant, level: w.level, indicators: w.indicators.map((i) => ({ id: i.id, hit: i.hit, cites: [...i.cites] })),
  scope: w.scope.map((e) => ({ ...e, cites: [...e.cites] })), horizon: w.horizon === null ? null : { hours: w.horizon.hours },
});

/** The draft an analyst is assembling. Nothing here is a revision until the engine builds one from it. */
export class DraftWork {
  readonly findings: Finding[];
  readonly sections: Record<TextSection, string>;
  /** What each section's text cited. Not part of the product: it shows through the product's marking and sources. */
  readonly narrativeCites: Record<TextSection, string[]> = { summary: [], gaps_and_limits: [], alternatives: [], assessment: [] };
  readonly research: { question: string; why: string }[] = [];
  /** flow.drafting batch: the loop's named sections as propose_narrative set them in this pass (like findings, they are not carried), and the required ones. */
  readonly named = new Map<string, { text: string; cites: string[] }>();
  requiredNamed: readonly string[] = [];
  /** flow.revisions keep: the named sections kept from the draft before, and those of them that cite a card since discarded, each to be set again. */
  keptNamed: readonly string[] = [];
  staleNamed: readonly string[] = [];

  /**
   * The revision this one starts from: its marking is a floor, its sections and sources are kept (narrative cites are not stored in a product).
   * Its findings are reference only: a new revision holds the findings proposed for it, and an earlier one is kept only when proposed again.
   */
  readonly previous: Product | null;
  /** The profile standard's terms, which a finding's wording is composed from; null when the profile names none. */
  readonly terms: StandardTerms | null;
  /**
   * Ids a new finding may not take, though this revision may not replace them: every id a draft of the case has held and every id an overrule
   * names. A dropped finding's id is never given to a new claim, which the person's overrule would then be applied to.
   */
  readonly reserved: readonly string[];
  /** Set when the stage makes a conformance report: what code copies into it. Null for an assessment. */
  readonly report: ReportBasis | null;
  /** An assessment's stated facts: carried from the revision before, as its sections are, each replaced by a later proposal. */
  readonly facts: AssessmentFacts;
  /** The cards the analyst gave for its facts as a whole (the verdict's support). */
  factCites: string[] = [];
  /** A conformance report's stated items, proposed in this pass (as findings are, they are not carried). */
  readonly stated: CrItem[] = [];
  /** Set when the stage makes a decision record: the gate it is drafted against. Null for an assessment and a report. */
  readonly decision: DecisionBasis | null;
  /** A decision record's analysis of the options: carried from the record before, as its sections are, and replaced whole by propose_options. */
  proposal: OptionsProposal | null = null;
  /** Set when the stage makes a triage note: the alerts it disposes and the routes' seat kinds. Null for the other kinds. */
  readonly triage: TriageBasis | null;
  /** A triage note's disposition: carried from the note before, and replaced whole by propose_disposition. */
  disposition: DispositionProposal | null = null;
  /** Set when the stage makes an action request or an after-action (slice 19). Null for the other kinds. */
  readonly handoff: HandoffBasis | null;
  /** The action request's or after-action's fields: carried from the product before, and replaced whole by its tool. */
  handoffProposal: HandoffProposal | null = null;
  /** Set when the stage makes a status report (slice 20): what code computed. Null for the other kinds. */
  readonly status: StatusDraftBasis | null;
  /** A status report's explanations by metric id: carried from the report before for a metric it explained, and set by propose_explanations. */
  readonly explanations: Record<string, string> = {};
  /** Set when the stage makes a sitrep (slice 20). Null for the other kinds. */
  readonly sitrep: SitrepDraftBasis | null;
  /** A sitrep's warning or tick: carried from the sitrep before, and replaced whole by propose_warning. */
  warning: WarningProposal | null = null;

  constructor(previous: Product | null, terms: StandardTerms | null = null, reserved: readonly string[] = [], report: ReportBasis | null = null, decision: DecisionBasis | null = null, triage: TriageBasis | null = null, handoff: HandoffBasis | null = null, status: StatusDraftBasis | null = null, sitrep: SitrepDraftBasis | null = null) {
    this.previous = previous;
    this.status = status === null ? null : { ...status, period: { ...status.period }, metrics: status.metrics.map((m) => ({ ...m, ...(m.members === undefined ? {} : { members: [...m.members] }) })), cards: [...status.cards] };
    if (status !== null && previous !== null && previous.kind === "status-report" && Array.isArray(previous.metrics)) {
      for (const m of previous.metrics) if (status.metrics.some((x) => x.id === m.id) && m.explanation !== "") this.explanations[m.id] = m.explanation;
    }
    this.sitrep = sitrep === null ? null : { ...sitrep };
    if (sitrep !== null && previous !== null && previous.kind === "sitrep" && previous.state !== undefined && previous.variant !== undefined) {
      this.warning = copyWarning({ variant: previous.variant as SrVariant, level: previous.state.level, indicators: previous.state.indicators, scope: previous.state.scope, horizon: previous.horizon ?? null });
    }
    this.handoff = handoff === null ? null : { ...handoff };
    if (handoff !== null && previous !== null && previous.kind === handoff.kind) {
      if (handoff.kind === "action-request" && previous.changes !== undefined && previous.fix_by !== undefined && previous.rollback !== undefined && previous.verify_plan !== undefined && previous.affected !== undefined) {
        this.handoffProposal = copyHandoff({ kind: "action-request", variant: previous.variant as ArVariant, changes: previous.changes, fix_by: previous.fix_by, rollback: previous.rollback, verify_plan: previous.verify_plan, affected: previous.affected, ...(previous.backtest === undefined ? {} : { backtest: previous.backtest }) });
      } else if (handoff.kind === "after-action" && previous.objectives !== undefined && previous.went_well !== undefined && previous.to_change !== undefined) {
        this.handoffProposal = copyHandoff({ kind: "after-action", variant: previous.variant as AaVariant, objectives: previous.objectives, went_well: previous.went_well, to_change: previous.to_change });
      }
    }
    this.triage = triage === null ? null : { alerts: [...triage.alerts], routes: Object.fromEntries(Object.entries(triage.routes).map(([k, v]) => [k, [...v]])) };
    if (triage !== null && previous !== null && previous.kind === "triage-note" && previous.disposition !== undefined && previous.route !== undefined) {
      this.disposition = copyDisposition({
        disposition: previous.disposition, route: previous.route, ...(previous.cause === undefined ? {} : { cause: previous.cause }),
        ...(previous.entities === undefined ? {} : { entities: previous.entities }), ...(previous.duplicate_of === undefined ? {} : { duplicate_of: previous.duplicate_of }),
        ...(previous.unit === undefined ? {} : { unit: previous.unit }),
      });
    }
    this.decision = decision === null ? null : { ...decision, options: decision.options.map((o) => ({ ...o })) };
    if (decision !== null && previous !== null && previous.kind === "decision-record" && previous.options !== undefined && previous.recommendation !== undefined) {
      this.proposal = copyProposal({ options: previous.options, recommendation: previous.recommendation, ...(previous.risk === undefined ? {} : { risk: previous.risk }), cites: [] });
    }
    this.terms = terms;
    this.reserved = [...reserved];
    this.report = report === null ? null : { ...report, items: report.items.map(copyItem), coverage: { ...report.coverage } };
    this.facts = {};
    if (report === null && decision === null && triage === null && handoff === null && status === null && sitrep === null && previous !== null) {
      if (previous.verdict !== undefined) this.facts.verdict = previous.verdict;
      if (previous.entities !== undefined) this.facts.entities = previous.entities.map((e) => ({ ...e, cites: [...e.cites] }));
      if (previous.category !== undefined) this.facts.category = previous.category;
      if (previous.inquiry !== undefined) this.facts.inquiry = previous.inquiry;
      if (previous.deconfliction !== undefined) this.facts.deconfliction = previous.deconfliction;
      if (previous.notify !== undefined) this.facts.notify = previous.notify;
      if (previous.variant === "forensic" || previous.variant === "investigative" || previous.variant === "verification") this.facts.variant = previous.variant;
      if (previous.effect !== undefined) this.facts.effect = previous.effect;
      if (previous.timeline !== undefined) this.facts.timeline = previous.timeline.map((t) => ({ ...t }));
      if (previous.exhibits !== undefined) this.facts.exhibits = [...previous.exhibits];
      if ((previous.variant === "investigative" || previous.variant === "verification") && previous.items !== undefined) this.facts.elements = previous.items.map(copyItem);
      if (previous.window !== undefined) this.facts.window = { ...previous.window, cites: [...previous.window.cites] };
    }
    this.findings = [];
    this.sections = previous === null
      ? { summary: "", gaps_and_limits: "", alternatives: "", assessment: "" }
      : { summary: previous.summary, gaps_and_limits: previous.gaps_and_limits, alternatives: previous.alternatives, assessment: previous.assessment };
  }

  /**
   * Adds a finding as f<n>, numbered after every id of this revision, the previous one and the reserved ids, or replaces the one named: one proposed for this
   * revision, or one of the previous revision's, which is then proposed again under its id (the latest proposal wins). Throws ToolError when
   * `replaces` names neither.
   */
  setFinding(f: Omit<Finding, "id">, replaces: string | null): string {
    const earlier = this.previous?.key_findings ?? [];
    if (replaces !== null) {
      const i = this.findings.findIndex((x) => x.id === replaces);
      if (i >= 0) this.findings[i] = { id: replaces, ...f };
      else if (earlier.some((x) => x.id === replaces)) this.findings.push({ id: replaces, ...f });
      else throw new ToolError(`no such finding to replace: ${replaces}`);
      return replaces;
    }
    const used = [...earlier.map((x) => x.id), ...this.findings.map((x) => x.id), ...this.reserved].map((id) => Number(/^f(\d+)$/.exec(id)?.[1] ?? 0));
    const id = `f${Math.max(0, ...used) + 1}`;
    this.findings.push({ id, ...f });
    return id;
  }

  setSection(section: TextSection, text: string, cites: string[] = []): void {
    this.sections[section] = text;
    this.narrativeCites[section] = [...cites];
  }

  /** The kind of product this draft is: a conformance report or a decision record when the stage makes one, else an assessment. */
  get kind(): ProductKind {
    return this.report !== null ? "conformance-report" : this.decision !== null ? "decision-record" : this.triage !== null ? "triage-note" : this.handoff !== null ? this.handoff.kind
      : this.status !== null ? "status-report" : this.sitrep !== null ? "sitrep" : "assessment";
  }

  /** The metrics of a status report whose change is not yet explained: a non-zero delta with no explanation (a first week's, and a steady one's, are optional). */
  unexplained(): string[] {
    return (this.status?.metrics ?? []).filter((m) => m.delta !== null && m.delta !== 0 && (this.explanations[m.id] ?? "").trim() === "").map((m) => m.id);
  }

  /** Sets explanations by metric id (each replaces the one before). Refused outside a status report, for an id the report does not hold, and past EXPLANATION_MAX. */
  setExplanations(e: Record<string, string>): void {
    if (this.status === null) throw new ToolError("this draft is not a status report: propose_explanations explains a status report's metrics");
    const ids = this.status.metrics.map((m) => m.id);
    for (const [id, text] of Object.entries(e)) {
      if (!ids.includes(id)) throw new ToolError(`${id} is not a metric of this report: its metrics are ${ids.join(", ")}`);
      if (text.length > EXPLANATION_MAX) throw new ToolError(`the explanation of ${id} is ${text.length} characters, at most ${EXPLANATION_MAX}`);
    }
    for (const [id, text] of Object.entries(e)) this.explanations[id] = text.trim();
  }

  /** Sets the sitrep's warning or tick, replacing any before it. Refused outside a sitrep and for what the sitrep's envelope refuses (with `cards`, a cite that is not live). */
  setWarning(w: WarningProposal, cards: Pick<DrGate, "card"> | null): void {
    const basis = this.sitrep;
    if (basis === null) throw new ToolError("this draft is not a sitrep: propose_warning states a sitrep's warning or tick");
    const probe = { kind: "sitrep", variant: w.variant, as_of: basis.as_of, horizon: w.horizon, state: { level: w.level, indicators: w.indicators, scope: w.scope } } as unknown as Product;
    const why = envelopeProblem(probe, null, cards, { as_of: basis.as_of });
    if (why !== null) throw new ToolError(why);
    this.warning = copyWarning(w);
  }

  /**
   * Sets the action request's or after-action's fields, replacing any before (the latest call wins). Refused outside such a stage, for the other kind,
   * for what the envelope refuses, for a variant the stage does not make, and, for an after-action, an owner that is not a seat kind of the roles index.
   */
  setHandoff(p: HandoffProposal, cards: Pick<DrGate, "card"> | null): void {
    const basis = this.handoff;
    const tool = p.kind === "action-request" ? "propose_action" : "propose_after_action";
    if (basis === null || basis.kind !== p.kind) throw new ToolError(`this draft is not ${p.kind === "action-request" ? "an action request" : "an after-action"}: ${tool} drafts one`);
    const probe = { ...p } as unknown as Product;
    const why = envelopeProblem(probe, null, cards);
    if (why !== null) throw new ToolError(why);
    if (p.kind === "after-action" && basis.owners !== null) {
      const bad = p.to_change.find((c) => !basis.owners!.has(c.owner));
      if (bad !== undefined) throw new ToolError(`to_change owner ${JSON.stringify(bad.owner)} is not a seat kind of the roles index`);
    }
    this.handoffProposal = copyHandoff(p);
  }

  /**
   * Sets the triage note's disposition, replacing any before it (the latest call wins). Refused outside a triage note, and for what the note's
   * envelope refuses: a route its disposition does not take, a missing cause, entities, a duplicate_of; with `cards`, a cite that is not live.
   */
  setDisposition(p: DispositionProposal, cards: Pick<DrGate, "card"> | null): void {
    const basis = this.triage;
    if (basis === null) throw new ToolError("this draft is not a triage note: propose_disposition disposes the alerts of a triage case");
    const probe = {
      kind: "triage-note", variant: "alert", disposition: p.disposition, route: p.route, route_seats: [], alerts: basis.alerts,
      ...(p.cause === undefined ? {} : { cause: p.cause }), ...(p.entities === undefined ? {} : { entities: p.entities }), ...(p.duplicate_of === undefined ? {} : { duplicate_of: p.duplicate_of }),
      ...(p.unit === undefined ? {} : { unit: p.unit }),
    } as unknown as Product;
    const why = envelopeProblem(probe, null, cards);
    if (why !== null) throw new ToolError(why);
    this.disposition = copyDisposition(p);
  }

  /**
   * Sets the analysis of the gate's options, replacing any before it (the latest proposal wins). Refused outside a decision record, for
   * options that are not the gate's (ids, titles and order), and for a recommendation that is none of them. Whether its cards are live is
   * the tool's to check, and buildProduct's again.
   */
  setOptions(p: OptionsProposal): void {
    const gate = this.decision;
    if (gate === null) throw new ToolError("this draft is not a decision record: propose_options analyses a decision gate's options");
    const same = p.options.length === gate.options.length && p.options.every((o, i) => o.id === gate.options[i]!.id && o.title === gate.options[i]!.title);
    if (!same) throw new ToolError(`the options are the gate's, in its order: ${gate.options.map((o) => `${o.id} ("${o.title}")`).join(", ")}`);
    if (!gate.options.some((o) => o.id === p.recommendation)) throw new ToolError(`the recommendation is one of the gate's options: ${gate.options.map((o) => o.id).join(", ")}`);
    this.proposal = copyProposal(p);
  }

  /** Sets the facts given, each replacing what the field held; the others are kept. `cites` are the cards the facts rest on. */
  setFacts(f: AssessmentFacts, cites: readonly string[]): void {
    if (this.report !== null) throw new ToolError("this draft is a conformance report: state its items with propose_item, not facts");
    if (this.decision !== null) throw new ToolError("this draft is a decision record: analyse its options with propose_options, not facts");
    if (this.triage !== null) throw new ToolError("this draft is a triage note: give its disposition with propose_disposition, not facts");
    if (this.handoff !== null) throw new ToolError(`this draft is ${this.handoff.kind === "action-request" ? "an action request: state it with propose_action" : "an after-action: state it with propose_after_action"}, not facts`);
    if (this.status !== null) throw new ToolError("this draft is a status report: its numbers are code's; explain them with propose_explanations, not facts");
    if (this.sitrep !== null) throw new ToolError("this draft is a sitrep: state it with propose_warning, not facts");
    if (f.verdict !== undefined) this.facts.verdict = f.verdict;
    if (f.entities !== undefined) this.facts.entities = f.entities.map((e) => ({ ...e, cites: [...e.cites] }));
    if (f.window !== undefined) this.facts.window = { ...f.window, cites: [...f.window.cites] };
    if (f.category !== undefined) this.facts.category = f.category;
    if (f.inquiry !== undefined) this.facts.inquiry = f.inquiry;
    if (f.deconfliction !== undefined) this.facts.deconfliction = f.deconfliction;
    if (f.notify !== undefined) this.facts.notify = f.notify;
    if (f.variant !== undefined) this.facts.variant = f.variant;
    if (f.effect !== undefined) this.facts.effect = f.effect;
    if (f.timeline !== undefined) this.facts.timeline = f.timeline.map((t) => ({ ...t }));
    if (f.exhibits !== undefined) this.facts.exhibits = [...f.exhibits];
    if (f.elements !== undefined) this.facts.elements = f.elements.map(copyItem);
    this.factCites = [...new Set([...this.factCites, ...cites])];
  }

  /**
   * Adds a stated item, or replaces the stated one with the same key and interval; returns the item count of the report. Refused for a key a
   * measured item holds with another verdict (code measured it; the analyst may not overturn it), with an amount on a key a measured or declared
   * item holds, and past ITEMS_MAX with the code's items.
   */
  addItem(item: CrItem): number {
    if (this.report === null) throw new ToolError("this draft is an assessment: state its facts with propose_facts, not items");
    const key = itemKey(item);
    const clash = this.report.items.find((i) => i.basis === "measured" && itemKey(i) === key && i.verdict !== item.verdict);
    if (clash !== undefined) throw new ToolError(`a measured item holds ${key} with the verdict ${clash.verdict}: a stated item may not give it another`);
    // code's amount on a key is the one a metric reads: the analyst may state the item, not a length of its own beside a measured or declared one
    const held = item.amount === null ? undefined : this.report.items.find((i) => i.basis !== "stated" && i.verdict !== "unknown" && itemKey(i) === key);
    if (held !== undefined) throw new ToolError(`a ${held.basis} item holds ${key} (${held.check}): a stated item may not give it an amount; state it without one`);
    const same = this.stated.findIndex((i) => itemKey(i) === key && sameInterval(i.interval, item.interval));
    if (same >= 0) { this.stated[same] = copyItem(item); return this.report.items.length + this.stated.length; }
    if (this.report.items.length + this.stated.length >= ITEMS_MAX) throw new ToolError(`a conformance report holds at most ${ITEMS_MAX} items, with the measured and declared ones`);
    this.stated.push(copyItem(item));
    return this.report.items.length + this.stated.length;
  }
}

const cardNumber = (id: string): number => Number(/^c(\d+)$/.exec(id)?.[1] ?? Number.MAX_SAFE_INTEGER);

/**
 * The sources entry for the person's statements a revision cites: each statement in id order, how the person knows, and what cites it
 * ("cited by f1, f2", "cited in the narrative" or "cited by f1 and in the narrative"). Null when no statement is cited.
 */
function personLine(work: DraftWork, cited: readonly CardState[]): string | null {
  const said = cited.filter((c) => c.person !== undefined).sort((a, b) => {
    const x = cardNumber(a.id), y = cardNumber(b.id);
    return x < y ? -1 : x > y ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  if (said.length === 0) return null;
  const narrative = new Set(Object.values(work.narrativeCites).flat());
  const parts = said.map((c) => {
    const by = work.findings.filter((f) => f.cites.includes(c.id)).map((f) => f.id);
    const where = by.length === 0 ? "cited in the narrative" : `cited by ${by.join(", ")}${narrative.has(c.id) ? " and in the narrative" : ""}`;
    return `${c.id} (${BASIS_TEXT[c.person!.basis]}; ${where})`;
  });
  return `Statements by the person running the investigation, not data from a source and not checked by the workbench: ${parts.join(", ")}.`;
}

export function buildProduct(work: DraftWork, facts: {
  objective: string; question: string; case_marking: Marking; cards: Readonly<Record<string, CardState>>;
  source: (id: string) => SourceManifest | null;
  /** True for a source whose manifest came from an untrusted root: its quality text is not carried into the product. */
  untrusted?: (id: string) => boolean;
  assumptions: string[]; change: string;
  /** The markings of the model requests that wrote this text: text a model wrote is as strict as everything that model had seen. */
  written_at?: readonly Marking[];
  /** Slice 23: the case's compartment labels; the product carries at least them, the cited cards' and the previous draft's. */
  case_compartments?: readonly Compartment[];
  /** A decision record's: the sha256 of a card's canonical body as `card.created` recorded it; null for a card with no such entry. */
  cardHash?: (id: string) => string | null;
}): Product {
  const live = (id: string, what: string): CardState | null => {
    if (!Object.hasOwn(facts.cards, id)) return null;
    const c = facts.cards[id]!;
    if (c.place === "discarded") throw new ToolError(`${what} cites card ${id}, which was discarded`);
    return c;
  };
  const found = new Map<string, CardState>();
  for (const f of work.findings) for (const id of f.cites) { const c = live(id, `finding ${f.id}`); if (c !== null) found.set(id, c); }
  for (const [section, ids] of Object.entries(work.narrativeCites)) for (const id of ids) { const c = live(id, `section ${section}`); if (c !== null) found.set(id, c); }
  // slice 16: what the facts, the stated items and the compare card cite count as the narrative's do; none when there are none
  const cite = (ids: readonly string[], what: string): void => { for (const id of ids) { const c = live(id, what); if (c !== null) found.set(id, c); } };
  const dr = work.decision === null ? null : work.proposal;
  const tn = work.triage === null ? null : work.disposition;
  const hp = work.handoff === null ? null : work.handoffProposal;
  const wn = work.sitrep === null ? null : work.warning;
  if (work.status !== null) {
    cite(work.status.cards, "the metrics");
  } else if (work.sitrep !== null) {
    if (wn === null) throw new ToolError("the sitrep has no warning or tick yet: propose it with propose_warning");
    for (const i of wn.indicators) cite(i.cites, `indicator ${i.id}`);
    for (const e of wn.scope) cite(e.cites, `scope entity ${e.type}:${e.value}`);
  } else if (work.handoff !== null) {
    if (hp === null) throw new ToolError(`the ${work.handoff.kind === "action-request" ? "action request has no changes yet: propose them with propose_action" : "after-action has no objectives yet: propose them with propose_after_action"}`);
    if (hp.kind === "action-request") for (const e of hp.affected) cite(e.cites, `affected ${e.type}:${e.value}`);
    else for (const [i, c] of hp.to_change.entries()) cite(c.cites, `to_change ${i + 1}`);
  } else if (work.triage !== null) {
    if (tn === null) throw new ToolError("the triage note has no disposition yet: propose it with propose_disposition");
    cite(tn.cause?.cites ?? [], "the cause");
    for (const e of tn.entities ?? []) cite(e.cites, `entity ${e.type}:${e.value}`);
  } else if (work.decision !== null) {
    if (dr === null) throw new ToolError("the decision record has no options yet: analyse them with propose_options");
    cite(dr.cites, "the options");
    for (const o of dr.options) cite(o.cites, `option ${o.id}`);
    for (const r of dr.risk ?? []) cite(r.cites, `risk ${r.id}`);
  } else if (work.report === null) {
    cite(work.factCites, "the facts");
    for (const e of work.facts.entities ?? []) cite(e.cites, `entity ${e.type}:${e.value}`);
    if (work.facts.window !== undefined) cite(work.facts.window.cites, "the window");
  } else {
    cite([work.report.card], "the report");
    for (const i of work.stated) cite(i.cites, `item ${itemKey(i)}`);
  }
  const cited = [...found.values()];
  const sources: Product["sources"] = [];
  for (const id of [...new Set(cited.flatMap((c) => (c.source === null ? [] : [c.source])))].sort()) {
    const m = facts.source(id);
    if (m === null) { sources.push({ source: id, quality: "source manifest not loaded" }); continue; }
    if (facts.untrusted?.(id) === true) { sources.push({ source: id, quality: "quality text withheld: untrusted root" }); continue; }
    const named = [...new Set(cited.filter((c) => c.source === id).flatMap((c) => c.quality_notes))];
    const notes = named.map((nid) => m.quality_notes.find((n) => n.id === nid)?.text ?? `${nid} (note no longer in the source manifest)`);
    sources.push({ source: id, quality: [m.quality, ...notes].join(" ") });
  }
  const prev = work.previous;
  const kept = new Map((prev === null ? [] : prev.sources).map((x) => [x.source, x]));
  // the person's line is built from this revision's citations alone: a statement no longer cited leaves it
  kept.delete(PERSON_SOURCE);
  for (const x of sources) kept.set(x.source, x);
  const person = personLine(work, cited);
  if (person !== null) kept.set(PERSON_SOURCE, { source: PERSON_SOURCE, quality: person });
  const allSources = [...kept.values()].sort((a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : 0));
  const product: Product = {
    objective: facts.objective, question: facts.question, marking: strictest(facts.case_marking, ...cited.map((c) => c.marking), ...(prev === null ? [] : [prev.marking]), ...(facts.written_at ?? [])),
    summary: work.sections.summary, key_findings: work.findings.map((f) => ({ ...f })), gaps_and_limits: work.sections.gaps_and_limits,
    alternatives: work.sections.alternatives, assessment: work.sections.assessment, sources: allSources, assumptions: [...facts.assumptions], change: facts.change,
    ...withCompartments(unionCompartments(facts.case_compartments, ...cited.map((c) => c.compartments), prev?.compartments)),
  };
  // an assessment holds a fact only when one was stated, so a draft that stated none hashes as before slice 16
  if (work.status !== null) {
    // the numbers are code's (src/core/status.ts); the explanations are the analyst's
    product.kind = "status-report";
    product.variant = work.status.variant;
    product.period = { from: work.status.period.from, to: work.status.period.to };
    product.metrics = work.status.metrics.map((m) => ({
      id: m.id, definition: m.definition, value: m.value, previous: m.previous, delta: m.delta, explanation: work.explanations[m.id] ?? "", ...(m.members === undefined ? {} : { members: [...m.members] }),
    }));
  } else if (work.sitrep !== null && wn !== null) {
    // `as_of` is the time of the draft's own entry, from the ledger's clock at the commit: the analyst never states a time
    product.kind = "sitrep";
    product.variant = wn.variant;
    product.as_of = work.sitrep.as_of;
    product.horizon = wn.horizon === null ? null : { hours: wn.horizon.hours };
    product.state = { level: wn.level, indicators: wn.indicators.map((i) => ({ id: i.id, hit: i.hit, cites: [...i.cites] })), scope: wn.scope.map((e) => ({ ...e, cites: [...e.cites] })) };
  } else if (work.handoff !== null && hp !== null) {
    product.kind = hp.kind;
    product.variant = hp.variant;
    if (hp.kind === "action-request") {
      product.changes = hp.changes.map((c) => ({ ...c }));
      product.fix_by = hp.fix_by; product.rollback = hp.rollback; product.verify_plan = hp.verify_plan;
      product.affected = hp.affected.map((e) => ({ ...e, cites: [...e.cites] }));
      if (hp.backtest !== undefined) product.backtest = hp.backtest;
    } else {
      product.objectives = [...hp.objectives]; product.went_well = [...hp.went_well];
      product.to_change = hp.to_change.map((c) => ({ ...c, cites: [...c.cites] }));
    }
  } else if (work.triage !== null && tn !== null) {
    // the alerts and the seat kinds are code's: the case's starting alerts, and what the stage says the route reaches
    product.kind = "triage-note";
    product.variant = "alert";
    product.disposition = tn.disposition;
    product.route = tn.route;
    product.route_seats = [...(work.triage.routes[tn.route] ?? [])];
    product.alerts = [...work.triage.alerts];
    if (tn.cause !== undefined) product.cause = { text: tn.cause.text, cites: [...tn.cause.cites] };
    if (tn.entities !== undefined) product.entities = tn.entities.map((e) => ({ ...e, cites: [...e.cites] }));
    if (tn.duplicate_of !== undefined) product.duplicate_of = tn.duplicate_of;
    if (tn.unit !== undefined) product.unit = tn.unit;
  } else if (work.decision !== null && dr !== null) {
    // the package is every statement the record cites, in card order, with the hash of the card as recorded: what the signers rely on
    const pkg: PackageItem[] = cited.filter((c) => c.person !== undefined).sort((a, b) => cardNumber(a.id) - cardNumber(b.id) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((c) => {
      const sha256 = facts.cardHash?.(c.id) ?? null;
      if (sha256 === null) throw new ToolError(`statement ${c.id} has no recorded card.created to hash`);
      return { card: c.id, sha256 };
    });
    product.kind = "decision-record";
    product.variant = work.decision.variant;
    product.options = dr.options.map((o) => ({ ...o, cites: [...o.cites] }));
    product.recommendation = dr.recommendation;
    product.package = pkg;
    product.authority_ref = work.decision.authority_ref;
    // slice 24: a referral decision states the label it recommends (the signers decide; code records it at the gate)
    if (work.decision.variant === "referral") product.referral = dr.recommendation as "refer" | "hold" | "decline";
    if (dr.risk !== undefined) product.risk = dr.risk.map((r) => ({ ...r, cites: [...r.cites] }));
  } else if (work.report === null) {
    if (work.facts.verdict !== undefined) product.verdict = work.facts.verdict;
    if (work.facts.entities !== undefined) product.entities = work.facts.entities.map((e) => ({ ...e, cites: [...e.cites] }));
    if (work.facts.window !== undefined) product.window = { ...work.facts.window, cites: [...work.facts.window.cites] };
    if (work.facts.category !== undefined) product.category = work.facts.category;
    if (work.facts.inquiry !== undefined) product.inquiry = work.facts.inquiry;
    if (work.facts.deconfliction !== undefined) product.deconfliction = work.facts.deconfliction;
    if (work.facts.notify !== undefined) product.notify = work.facts.notify;
    if (work.facts.variant !== undefined) product.variant = work.facts.variant;
    if (work.facts.effect !== undefined) product.effect = work.facts.effect;
    if (work.facts.timeline !== undefined) product.timeline = work.facts.timeline.map((t) => ({ ...t }));
    if (work.facts.exhibits !== undefined) product.exhibits = [...work.facts.exhibits];
    if (work.facts.elements !== undefined) product.items = work.facts.elements.map(copyItem).sort(byItem);
  } else {
    const r = work.report;
    product.kind = "conformance-report";
    product.variant = r.variant;
    product.items = [...r.items, ...work.stated].map(copyItem).sort(byItem);
    product.coverage = { ...r.coverage };
    product.method = r.method;
  }
  builtCites.set(product, cited.map((c) => c.id));
  return product;
}

export const FORM_EXCEPTIONS = "Form exceptions noted:";

/**
 * gaps_and_limits with the Checks stage's note of failed non-blocking checks: any earlier note (from FORM_EXCEPTIONS to the end) is replaced, and
 * with no exceptions none is left. A card id in a check's message is written "card <n>", so that the note cites no card of its own.
 */
export function withFormExceptions(gaps: string, exceptions: readonly { check: string; where: string; message: string }[]): string {
  const at = gaps.indexOf(FORM_EXCEPTIONS);
  if (at < 0 && exceptions.length === 0) return gaps;
  const own = (at < 0 ? gaps : gaps.slice(0, at)).replace(/\s+$/, "");
  if (exceptions.length === 0) return own;
  const plain = (t: string): string => t.replace(CARD_REF, (id) => `card ${id.slice(1)}`).replace(/\s+/g, " ").trim();
  const lines = exceptions.map((x) => `- ${x.check} (${plain(x.where)}): ${plain(x.message)}`);
  return `${own === "" ? "" : `${own}\n\n`}${FORM_EXCEPTIONS}\n${lines.join("\n")}`;
}

/** The hash is always computed here, from the product; a model never supplies it. */
export function draftOf(product: Product, n: number, author: Actor, reason: string, narrativeCites: readonly string[] = []): Draft {
  return { n, hash: sha256Hex(canonical(product as unknown as Json)), author, product, reason, cited: citedBy(product, [...narrativeCites, ...(builtCites.get(product) ?? [])]) };
}

/** The card ids a draft cites: those it records, and always what its findings cite (an older draft records none). */
export function citedOf(draft: Draft): string[] {
  return citedBy(draft.product, draft.cited ?? []);
}

/** What a product built by buildProduct got its narrative to cite: a product does not store these, and the draft that records the product needs them. */
const builtCites = new WeakMap<Product, string[]>();

export { CARD_REF, cardRefs };

const TEXT_SECTIONS = SECTIONS.filter((k): k is TextSection => k !== "key_findings");

/**
 * The cards a new revision keeps from the one before because a section it carries over unchanged cited them by tool only (a product does not
 * store those). Those that cited the old findings are not carried, nor are cards discarded since; when every section changed there is nothing
 * carried over. Assemble and a person's edit share this rule.
 */
export function carriedCites(latest: Draft | null, product: Product, cards: Readonly<Record<string, CardState>>): string[] {
  if (latest === null || !TEXT_SECTIONS.some((k) => product[k] === latest.product[k])) return [];
  // a named section stores its own cites, as a finding does (the code-built `sources` section lists every cited card, so it says nothing here)
  const byFindings = new Set([...latest.product.key_findings.flatMap((x) => x.cites), ...(latest.product.sections ?? []).flatMap((x) => (x.id === "sources" ? [] : x.cites))]);
  return (latest.cited ?? []).filter((id) => !byFindings.has(id) && Object.hasOwn(cards, id) && cards[id]!.place !== "discarded");
}

/** Every card id the findings cite, the given narrative cites, and every card the product's narrative text names (see CARD_REF), sorted. */
export function citedBy(product: Product, narrativeCites: readonly string[] = []): string[] {
  const ids = new Set<string>([...product.key_findings.flatMap((f) => f.cites), ...narrativeCites]);
  for (const k of TEXT_SECTIONS) for (const id of cardRefs(product[k])) ids.add(id);
  // a loop's named sections (src/core/sections.ts) cite cards too, by their cites and by the cards their text names
  for (const s of product.sections ?? []) for (const id of [...s.cites, ...cardRefs(s.text)]) ids.add(id);
  return [...ids].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}
