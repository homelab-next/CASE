import type { ProductSection } from "./sections";
import { isPlainObject } from "./canonical";
import type { FailedValidation } from "./state/validation-mark";
import type { Json } from "./canonical";
import type { CappedPayload, DecidedPayload, MadePayload, ReceivedPayload, SettledPayload } from "./handoff";
import type { ClockBoundPayload } from "./clock";
import type { EnteredPayload as ActionEntered, OpenedPayload as ActionOpened } from "./actguards";
import type { EnteredPayload as RegisterEntered, OpenedPayload as RegisterOpened, RequestedPayload as RegisterRequested, BoundPayload as RegisterBound, SettledPayload as RegisterSettled } from "./registerguards";
import type { FiredPayload, FollowedPayload, SkippedPayload } from "./trigger";
import type { StartedPayload as DeadlineStarted, MetPayload as DeadlineMet, LapsedPayload as DeadlineLapsed } from "./deadline";
import type { BoundPayload as StandingBound, DrewPayload as StandingDrew, GrantedPayload as StandingGranted, RevokedPayload as StandingRevoked, SettledPayload as StandingSettled } from "./standing";
import type { Compartment } from "./compartments";
import type { ScopeRecord } from "./scope";
import type { AaChange, ArChange, Category, CrCoverage, CrItem, Deconfliction, DrOption, EffectLabel, DrRisk, Entity, FactWindow, Inquiry, NotifyOutcome, PackageItem, SrState, StMetric, Verdict } from "./envelope";
import type { EffectiveRule, SignedBy, Signer, SodClause } from "./org";
import type { AnswerPart } from "./parts";
import type { Disposition, Route, TnCause } from "./triage";

// ---------- primitives ----------
// The vocabulary shared with pivot is pivot's (pivot docs/design.md §4): the same shapes, re-exported so every import here stays.
import { EMPTY_MEANS, MARKINGS, WHERES, isMarking } from "pivot/types";
import type { Coverage, Cost, EmptyMeans, Marking, Observable, Observed, TimeWindow, Where } from "pivot/types";
import type { CostClass, GateReason, Grade } from "pivot/plan/explorer-types";
import type { PlanSummary } from "pivot/plan/finalplan";
import type { PlannedRecord } from "./planned";
export { EMPTY_MEANS, MARKINGS, MAX_POINTS, MAX_SIGHTINGS, PARTIAL_REASONS, WHERES, isMarking } from "pivot/types";
export type { Coverage, Cost, EmptyMeans, Marking, Observable, Observed, Sighting, Span, TimeWindow, Where } from "pivot/types";

export type Actor =
  | { kind: "human"; id: string }
  | { kind: "system"; id: string }
  | { kind: "agent"; id: string; stage: string; profile: string; model: string; effort: string | null; where: Where }
  /** A synthetic org's seat player: it signs a seat's gate in a synthetic setup only, and is never a person. */
  | { kind: "persona"; id: string; seat: string };

export interface BlobRef { blob: string; bytes: number; media?: string }
export type Place = "incoming" | "lane" | "discarded";
export interface ModelChoice { provider: string; model: string; effort: string | null }

// ---------- cards ----------
export interface Card {
  id: string;
  title: string;
  body: string;
  kind: "result" | "assessment" | "note";
  made_by: "agent" | "human" | "system";
  query: string | null;
  columns: string[];
  column_types: (string | null)[];
  rows: Json[][];
  row_count: number;
  coverage: Coverage | null;
  empty: EmptyMeans | null;
  marking: Marking;
  /** The compartment labels the card carries (its source's, or the union of the cards it read); absent for none. Labels only: nothing refuses a read because of one. */
  compartments?: Compartment[];
  source: string | null;
  step: string | null;
  subgoal: string | null;
  why: string;
  event_time: string | null;
  quality_notes: string[];
  /** What the pivot's result observed; only on a card made by a pivot's own query (from 6b). */
  observed?: Observed;
  /** Only on a statement by the person: such a card is a note a person made, with no query, no source and no rows. */
  person?: PersonStatement;
  /**
   * The typed values the result's field notes extract, read by code from every row when the card was made; absent when no
   * column of the result has an extract rule or none matched. Each carries the card's marking.
   */
  extracted?: ExtractedValue[];
  /** Only on a card that crossed a case boundary: a note the workbench made from what another case's loop gave back. */
  from?: CardOrigin;
  /** Only on a card code derived from other cards' recorded results (the compare card): what made it, the blob of its inputs, and the cards it read. */
  derived?: CardDerived;
}
/** How a derived card was made: by `compare`, from the inputs blob it names (rules, declared notes, result blobs) and the cards it read. */
export interface CardDerived {
  by: "compare" | "status" | "criterion" | "match" | "compute"; inputs: BlobRef; from: string[];
  /** The bytes of the compare stage manifest the run's lock names, copied into the case; absent for a run that bound no loop. */
  manifest?: BlobRef;
}
/** Where a card that crossed a case boundary came from: the other case, the loop and run that made it, its card there (null for one made from a finding or a section), and that case's head hash then. */
export interface CardOrigin { case: string; loop: string; run: string; card: string | null; head: string }
/** A value an extract rule pulled out of a result cell: by code, never by a model; its rule, its column and the first row (from 0) it was in. */
export interface ExtractedValue { type: string; value: string; column: string; rule: string; row: number; by: "code" }
/** How the person knows what they state: they saw it, did it, were told it, or did not say. */
export type PersonBasis = "saw" | "did" | "told" | "unstated";
/** What makes a card a person's statement: how they know it, what it is about, and the question it answers (null when they volunteered it). */
export interface PersonStatement { basis: PersonBasis; detail: string; about: Observable[]; answers: string | null }
/** A question a stage puts to the person: `why` is why the answer matters; `cards` and `about` are what it is about. */
export interface Question { id: string; text: string; why: string; cards: string[]; about: Observable[]; blocking: boolean }

// ---------- plans ----------
export type StepOutcome = "answered" | "empty" | "partial" | "blocked" | "failed";
export interface PlanStep {
  id: string; subgoal: string; pivot: string; source: string;
  from: Observable; to: string; window: TimeWindow; needs_window: boolean;
  free: boolean; weight: number; estimate: Cost | null; empty_means: EmptyMeans; warnings: string[];
  /** A step that is a playbook: its id, its manifest hash when the plan was made, and the values it starts from. A step without it is a pivot. */
  playbook?: { id: string; hash: string; inputs: Observable[] };
  /** What the person accepted, as one hash (stepPins): the pivot and its inventory, or the playbook and each of its steps' pivots. A step without it is not checked. */
  pins?: string;
  /**
   * Set only on a step a person built in the explorer: the columns it reads and finds, and what the registry said of the hop when
   * the plan was made (evidence grade, cost class, gate reasons). The server writes it from the registry; absent on every agent-built plan.
   */
  via?: { in: string[]; out: string[]; evidence: Grade; cost_class: CostClass; gate: GateReason[] };
}
/** `tests` (CTI flow, task 2): the ids of the plan's hypotheses this sub-goal bears on; written only when the planner stated some. */
/** `from_set` (lane sets, src/core/laneset.ts): the id of the loop's lane-set lane this sub-goal is; written only when the planner stated it. */
export interface SubGoal { id: string; title: string; question: string; steps: string[]; tests?: string[]; from_set?: string }
/** What the explorer recorded of a plan a person assembled: the catalogue basis it was built on, its starts and goals, and PATH's summary. */
export interface PlanExplorerNote {
  format: "path-plan"; version: 1; path_version: string; basis: string;
  starts: { key: string; type: string | null; column: string | null; value: string }[];
  goals: string[]; summary: PlanSummary;
}
export interface Plan {
  id: string; goal: string; window: TimeWindow; subgoals: SubGoal[]; steps: PlanStep[];
  /** CTI flow, task 2 (src/core/hypotheses.ts): what the planner states it is testing (H1..H6) and the skills and personas it needs from the loop's allow-lists; each written only when stated, so a plan without them hashes as before. */
  hypotheses?: { id: string; statement: string; assumptions: string[]; would_confirm: string; would_refute: string }[];
  needs?: { skills?: string[]; personas?: string[] };
  /** The lane set the plan started from and the set lanes it left out, each with its reason (src/core/laneset.ts); written only for a loop that names a set, so a plan without one hashes as before. */
  laneset?: { id: string; title: string; left_out: { lane: string; title: string; why: string }[] };
  /** Set only on a plan a person assembled in the explorer; absent on every agent-built plan. */
  explorer?: PlanExplorerNote;
}

// ---------- pipeline ----------
export interface StageDef {
  id: string; title: string; phase: string | null;
  /** "loop": the stage runs another loop as a child case. */
  runs: "agent" | "script" | "human" | "loop";
  /** "adopt": the improve loop's Adopt stage, where a person accepts or rejects the chosen candidate. */
  gate: "plan" | "publish" | "adopt" | null;
  /** True when this stage reviews the draft and must pass before publishing. */
  reviews: boolean;
  model: ModelChoice | null;
}
export interface PackItem { kind: string; id: string; title: string; hash: string; chars: number; fixed: boolean }

// ---------- analysis ----------
export type Section = "summary" | "key_findings" | "gaps_and_limits" | "alternatives" | "assessment";
export interface Finding {
  id: string; statement: string; likelihood: string;
  confidence: "low" | "moderate" | "high"; confidence_basis: string;
  cites: string[]; assumptions: string[]; reasoning: string;
}
/** One finding a person expects a product to hold: a claim in their words, a likelihood term and a confidence. */
/**
 * A claim a known answer expects. `asks`: the claim is the person's to say (only they know it): a probe that asks the person about it gets the
 * credit a finding stating it would. Present only when true; an answer recorded without it is as it was.
 */
export interface ExpectedFinding { claim: string; likelihood: string; confidence: Finding["confidence"]; asks?: true }
export interface Product {
  objective: string; question: string; marking: Marking;
  /** At least the union of the case's labels and its cited cards'; absent for none (stored sorted, each once). */
  compartments?: Compartment[];
  summary: string; key_findings: Finding[]; gaps_and_limits: string; alternatives: string; assessment: string;
  sources: { source: string; quality: string }[]; assumptions: string[]; change: string;
  /** The named sections of a loop with `flow.sections` (src/core/sections.ts), in the declared order; `sources` is code's. An assessment's only. */
  sections?: ProductSection[];
  /** The declared optional sections this draft leaves out, derived by code; written only when there is one. */
  sections_omitted?: string[];
  /**
   * The envelope (src/core/envelope.ts): absent `kind` is an assessment, and `kind: "assessment"` is never written. Each field is
   * written only when it holds something, so a product of today keeps its hash. An assessment may state `verdict`, `entities` and `window`;
   * a conformance report must carry `items`, `coverage` and `method`.
   */
  kind?: "conformance-report" | "decision-record" | "triage-note" | "action-request" | "after-action" | "status-report" | "sitrep"; variant?: string;
  verdict?: Verdict; entities?: Entity[]; window?: FactWindow; category?: Category; inquiry?: Inquiry; deconfliction?: Deconfliction; notify?: NotifyOutcome; effect?: EffectLabel;
  items?: CrItem[]; coverage?: CrCoverage; method?: string;
  /** A matter's: a forensic or investigative assessment's timeline of `{key, at}`, a forensic one's exhibits cited, a referral decision's label. */
  timeline?: { key: string; at: string }[]; exhibits?: string[]; referral?: "refer" | "hold" | "decline";
  /** A decision record's: the gate's options analysed, a recommendation among them, the statements it rests on and the seats that
   *  decide. Never the decision itself, its conditions, expiry or signers: code records those at the gate (`decision.recorded`). */
  options?: DrOption[]; recommendation?: string; package?: PackageItem[]; authority_ref?: string; risk?: DrRisk[];
  /** A triage note's (src/core/triage.ts): the analyst proposes a disposition and a route; code fills `route_seats` (the seat kinds the
   *  route reaches, from the stage) and `alerts` (the case's starting alerts). `entities` is shared with an assessment. */
  disposition?: Disposition; route?: Route; route_seats?: string[]; alerts?: string[]; cause?: TnCause; duplicate_of?: string;
  /** The business unit that owns the note's entity (0.25.0): the analyst states it from the lake's org tables, whatever the disposition; a handoff may ask that unit's owner (`seats_from: unit`). */
  unit?: string;
  /** An action request's: prose plus a verify plan a person carries out; `changes` (the product's `change` is the change-from-earlier text). */
  changes?: ArChange[]; fix_by?: string; rollback?: string; verify_plan?: string; affected?: Entity[]; backtest?: string;
  /** An after-action's: the scores are the Judge's, in code, never a field. */
  objectives?: string[]; went_well?: string[]; to_change?: AaChange[];
  /** A status report's: the case window and the metrics, whose numbers are code's (src/core/status.ts). */
  period?: { from: string; to: string }; metrics?: StMetric[];
  /** A sitrep's: `as_of` is the time of the draft's own entry, set by code; the state the analyst proposes. */
  as_of?: string; horizon?: { hours: number } | null; state?: SrState;
  /** An assessment's comparison of the accepted plan's hypotheses with its findings (CTI flow, task 2): each hypothesis once with a verdict, the findings and the cards it rests on; and an optional ACH matrix of hypothesis x card. */
  hypotheses?: { id: string; verdict: "supported" | "refuted" | "open"; finding_ids: string[]; cites: string[] }[];
  matrix?: Record<string, Record<string, "consistent" | "inconsistent" | "neutral">>;
  /** An assessment's audit of the claims it relied on, by claim id, and its likelihood term for each named topic (CTI flow, task 6b): written only when stated, and only where the setup's schemas admit them. */
  claims?: { claim_id: string; verdict: "accepted" | "rejected" | "unverified" }[];
  judgments?: { topic: string; likelihood: string }[];
}
/** `hash` is sha256Hex(canonical(product)). */
/**
 * `cited` (not part of the hashed product) is every card id a finding or a narrative section cites, sorted. A product does not store its
 * narrative's citations, so the draft does; a draft recorded without it is read as citing what its findings cite.
 */
export interface Draft { n: number; hash: string; author: Actor; product: Product; reason: string; cited?: string[] }
export interface CheckFinding { check: string; where: string; message: string }
export interface Challenge { id: string; draft_hash: string; severity: "must_address" | "consider"; text: string; cites: string[];
  /** CTI flow, task 4: written only when stated, and only in a loop with route-backs. No class is reasoning. `finding` and `quote` come as a pair, the quote being words of that finding's claim. */
  class?: "evidence" | "reasoning" | "bias" | "fallacy"; finding?: string; quote?: string }
/**
 * Two reviewers who disagree on a finding: `raised_by`'s point on the latest draft would move back a change the analyst made in it for `changed_for`'s
 * send-back. `asks` and `asked` are the two positions in a few words; `points` are `raised_by`'s points that name the finding; `reason` names both.
 */
export interface ReviewConflict {
  id: string; draft_hash: string; finding: string; change: "likelihood" | "confidence" | "dropped" | "added";
  earlier: string | null; now: string | null; raised_by: string; changed_for: string; asks: string; asked: string; points: string[]; reason: string;
}
/**
 * Why the engine paused, when a person's resume of that pause changes what comes next: a reviewer whose only points were on ruled findings runs
 * again; a stage at its run cap on the draft, or an edge at its send-back cap, gets a fresh allowance of that cap; a stage that passed with a
 * blocking question to the person unanswered (`question`, written after that stage's pass, before the next stage starts) has those questions
 * waived, and the run goes on without the answer.
 */
export type RunHold =
  | { kind: "ruled"; stage: string } | { kind: "stage_runs"; stage: string } | { kind: "send_back"; edge: string } | { kind: "question"; stage: string }
  /** A sub-loop stage waits on its child case: only the engine's childSettled, or a person's resume, lifts it. */
  | { kind: "child"; stage: string; child: string };
/**
 * Why a query was issued: for its result, to price another query (an estimate), to re-run an earlier one (a verify), or as one lookup of a
 * playbook (no model chose it).
 */
export type QueryPurpose = "result" | "estimate" | "verify" | "playbook";
/** True for a query made for its answer: a result or a playbook lookup. */
export const isAnswerPurpose = (p: QueryPurpose): boolean => p === "result" || p === "playbook";
/** One lookup of a playbook step: the value it was on, how it ended, and the query and card that answered it (sent now, or reused). */
export interface PlaybookLookup {
  value: string; outcome: "answered" | "empty" | "partial" | "failed" | "needs_budget" | "refused"; rows: number | null;
  query: string | null; card: string | null; reused: boolean; detail: string;
}
export type Proposal =
  /**
   * A query an agent may not run until a person sets a budget. `text` is the query as given to the runner (a template
   * with its bound values and window beside it), so an accepted proposal can be run from the record alone.
   */
  | {
    id: string; kind: "costly_query"; title: string; by: string; step: string | null; subgoal: string | null; source: string;
    pivot: string | null; pivot_hash: string | null; source_hash: string; text: string; bound: Record<string, Json>; window: TimeWindow; estimate: Cost | null; why: string;
  }
  | { id: string; kind: "narrative"; title: string; by: string; section: Section; text: string; cites: string[];
    /** The marking of text the workbench itself brought here (a sub-loop's returned section): no model request of this case wrote it. */
    marking?: Marking }
  /** An agent's suggestion that a card is evidence of an ATT&CK technique; nothing is on the card until a person accepts it. */
  | { id: string; kind: "technique_tag"; title: string; by: string; card: string; technique: string; attack_version: string; why: string };

// ---------- entries ----------
export interface Payloads {
  // case and run
  /**
   * `loop` (optional): the loop the case was made for, recorded at creation (the configuration's loops.default when the person named
   * none), so a later change of the default does not re-home it. A ledger without it is a case of whatever the default is when its run starts.
   */
  "case.created": { id: string; title: string; asked: string; why: string; starting: Observable[]; window: TimeWindow; objective: string | null; marking: Marking; loop?: string;
    /** The case's compartment labels (its loop's default, what it was handed, what its cards carry); absent for none. */
    compartments?: Compartment[];
    /** Who asked for the case (a person of the bound org, or, in a synthetic setup, a persona), when not its creator. */
    requested_by?: Signer };
  "case.phase_changed": { phase: string };
  /** `flow`: true when the loop the run bound declares a flow (CTI flow, task 1), so the fold keeps its counters; written only then. */
  "run.started": { run: string; pipeline: string; pipeline_hash: string; stages: StageDef[]; flow?: true };
  /** `hold`: what a person's resume of this pause does besides resuming (see RunHold). */
  "run.paused": { reason: string; hold?: RunHold };
  "run.resumed": Record<string, never>;
  "run.interrupted": Record<string, never>;
  /** `reason` is a person's, when they stopped the run with Engine.stop. `completed`: a loop with no publish gate reached its end. */
  "run.finished": { outcome: "published" | "stopped" | "completed"; reason?: string;
    /** CTI flow, task 5: written only when the run's publication failed validation; derived from the ledger (src/core/validation-mark.ts), never trusted by verify. */
    failed_validation?: FailedValidation };
  "stage.model_set": { stage: string; choice: ModelChoice };
  "stage.pack_limit_set": { stage: string; max_marking: Marking | null };
  "stage.started": { stage: string; attempt: number };
  "stage.finished": { stage: string; attempt: number; outcome: "pass" | "fail" | "declined"; draft_hash: string | null; output: BlobRef | null; reason: string | null };
  "stage.sent_back": { from: string; to: string; reason: string; count: number };
  /** `signers`: the gate's effective rule, written only when it has one. */
  /**
   * `manifest` (final review): the bytes of the gated stage's manifest its run's lock names, kept in the case, so the gate's rule is
   * recomputable from the case alone; written on every plan and publish gate of a run that bound a loop, absent in a ledger from before it.
   */
  "gate.waiting": { gate: NonNullable<StageDef["gate"]>; signers?: EffectiveRule; manifest?: BlobRef };
  "gate.passed": { gate: NonNullable<StageDef["gate"]>;
    /** The person's choice at the publish gate: unload the case once this run has published. */
    unload_after?: boolean };
  "budget.set": { tokens: number | null };
  "job.started": { job: string; title: string; kind: "research" | "query" | "model" | "check" | "playbook"; source: string | null;
    /** The plan sub-goal a research job answers, by id. */
    subgoal?: string | null;
    /** The seq of the research.requested entry a sent-back research job answers. */
    request?: number | null };
  "job.finished": { job: string; outcome: "done" | "failed" };
  // plans
  "plan.proposed": { plan: Plan };
  /** `scope` and `scope_hash`: the signed scope record of a loop that requires one, and its sha256 as the acceptance computed it; written only then. */
  "plan.accepted": { plan: string; steps: string[]; budgets: Record<string, number>; scope?: ScopeRecord; scope_hash?: string };
  "plan.denied": { plan: string; reason: string };
  "plan.replan_requested": { plan: string; note: string };
  /** `by` is "workbench" when code ran the step at the start of its job, with no model choosing the lookup. */
  "step.started": { step: string; by?: "workbench" };
  /** `reused`: the query whose recorded answer finished the step, when none was run for it. */
  "step.finished": { step: string; outcome: StepOutcome; cards: string[]; note: string; reused?: string;
    /** A step code ran under a loop with flow.research planned (src/core/planned.ts): what it looked up and what it did not; absent otherwise. */
    planned?: PlannedRecord };
  /** A person asked for the price of a costly step before accepting the plan. `query` is the estimate query the source answered, when there was one. */
  "step.estimated": { step: string; estimate: Cost | null; query: string | null };
  // queries
  "query.issued": { query: string; source: string; source_hash: string; pivot: string | null; pivot_hash: string | null; /** What pivot_hash is of: the pivot's own item (PATH 0.17). Absent on an older record: its file. */ pivot_hash_of?: "item"; connector: string; text: string; bound: Record<string, Json>; window: TimeWindow; why: string; estimate: Cost | null; step: string | null; verifies: string | null; purpose: QueryPurpose;
    /** The inventory the pivot asks, when it asks one, and whether that inventory is complete (what an empty answer then means). */
    inventory?: { id: string; hash: string; complete: boolean };
    /** In a case on a simulated clock: the window as asked, present only when the clamp changed it; `window` is the one used. */
    clamped?: TimeWindow;
    /** In a setup that records effects: the action store's head when the query was issued, so verify can say which world it saw; absent otherwise. */
    world?: { head: { seq: number; hash: string } };
    /** A lookup code ran because the accepted plan holds it (flow.research planned): that plan's id; absent for every other query. */
    planned?: { plan: string } };
  "query.result": { query: string; result: BlobRef; rows: number; rows_hash: string; coverage: Coverage; duration_ms: number; cost: Cost | null };
  "query.failed": { query: string; error: string };
  /** The end of a route the person asked for: what it reached, which pivots ran dry, what the answer rests on, and the cards its lookups made. The lookups themselves are the query entries that carry `job`. */
  "route.finished": { job: string; want: string; outcome: "answered" | "blocked"; reached: Observable[]; blocked: string[]; caveats: string[]; cards: string[] };
  /** A playbook run: which playbook (and its manifest hash), on what, why, the plan step it carries out, and every step's pivot and pivot hash. */
  "playbook.started": { job: string; playbook: string; playbook_hash: string; title: string; inputs: Observable[]; window: TimeWindow; why: string; plan_step: string | null; steps: { id: string; pivot: string; pivot_hash: string }[] };
  /** One step of a playbook run: ran or skipped and why, each lookup, the values found, and how many values were left unfollowed. */
  "playbook.step": { job: string; step: string; pivot: string; status: "ran" | "skipped"; reason: string; lookups: PlaybookLookup[]; found: string[]; left: number };
  /** The end of a playbook run: its outcome and the end step it came from, the cards, the caveats, and how many lookups were sent and reused. */
  "playbook.finished": { job: string; outcome: StepOutcome; end_step: string | null; cards: string[]; end_cards: string[]; caveats: string[]; lookups: number; reused: number };
  "verify.run": { original: string; rerun: string | null; card: string; outcome: "matches" | "differs" | "could_not_run"; detail: string };
  // models
  "model.request": { request: string; provider: string; model: string; effort: string | null; where: Where; marking: Marking; pack: PackItem[]; left_out: PackItem[]; messages: BlobRef; tools: string[];
    /** What the request did other than as asked, in a line: an endpoint refused a named tool_choice, so "required" was sent. Absent otherwise. */
    note?: string };
  "model.response": { request: string; response: BlobRef; stop: "end" | "tool_calls" | "length" | "error"; usage: { input: number; output: number; reasoning: number }; served_by: string; reasoning: BlobRef | null };
  "model.declined": { request: string; reason: string };
  "model.blocked": { stage: string; marking: Marking; model: string; where: Where };
  "tool.called": { request: string; call: string; tool: string; args: Json; why: string };
  "tool.returned": { call: string; ok: boolean; summary: string; result: BlobRef | null };
  /** Tool calls in one reply past the most a reply may have run: one entry for all of them, none of which ran. */
  "tool.skipped": { request: string; count: number; note: string };
  // cards and lanes
  "card.created": { card: Card };
  "card.kept": { card: string; lane: string; index: number | null };
  "card.moved": { card: string; lane: string; index: number };
  "card.discarded": { card: string };
  "card.restored": { card: string };
  "card.sent_back": { card: string };
  "card.pinned": { card: string; pinned: boolean };
  /**
   * A person's claim that a card is evidence of an ATT&CK technique (src/core/attack.ts). `attack_version` is the release the id was read against and
   * stays with the tag; `by` is who made the claim (a person's id, or the agent whose proposal the person accepted); `proposal`, the proposal accepted, if any.
   */
  "card.tagged": { card: string; technique: string; attack_version: string; by: string; proposal?: string };
  "card.untagged": { card: string; technique: string; reason: string };
  "lane.created": { lane: string; title: string; subgoal: string | null };
  "lane.renamed": { lane: string; title: string };
  "lane.removed": { lane: string };
  "lane.target_set": { lane: string };
  /** `tag`, for the undo of a tag change: the card stays where it is and the tag goes back as it was. */
  "undo": { target: number; card: string; place: Place; lane: string | null; index: number | null; tag?: { op: "tagged" | "untagged"; technique: string; attack_version: string; by: string } };
  // proposals
  "proposal.created": { proposal: Proposal };
  "proposal.accepted": { proposal: string; budget: number | null };
  "proposal.rejected": { proposal: string; reason: string };
  /** A person's budget did not cover the source's fresh estimate: nothing ran and the proposal stays open at the new price. `query` is the estimate query, when the source answered one. */
  "proposal.repriced": { proposal: string; estimate: Cost; budget: number; query: string | null };
  // analysis
  "assessment.made": { finding: Finding; draft_hash: string };
  "research.requested": { question: string; why: string };
  "draft.revised": { draft: Draft };
  /** `blocking` is written only as false, for a check whose manifest says it does not block: its failure is a noted exception, not a blocker. */
  "check.run": { check: string; script_hash: string; input: BlobRef; output: BlobRef; draft_hash: string; pass: boolean; findings: CheckFinding[]; blocking?: boolean };
  "evaluation.made": { draft_hash: string; pass: boolean; findings: CheckFinding[] };
  "challenge.raised": { challenge: Challenge };
  "challenge.answered": { challenge: string; answer: string; action: "revised" | "rebutted" };
  /** The engine found the reviewers disagree and paused instead of sending the work back. */
  "review.conflict": { conflict: ReviewConflict };
  /** A person's ruling on a conflict: follow one of its two reviewers (a stage id), or none, with a note. The latest ruling on a conflict is the one that holds. */
  "review.ruled": { conflict: string; follow: string | null; note: string };
  // the person
  /** An agent puts a question to the person. Asking does not stop the run. */
  "question.asked": { question: Question };
  /** The person answers a question with a statement card of theirs (its `person.answers` names the question). */
  "question.answered": { question: string; card: string };
  /** A person sets a finding's likelihood, its confidence, or whether it stays. Null leaves that alone; all three null withdraws the overrule. */
  "finding.overruled": { finding: string; draft_hash: string; likelihood: string | null; confidence: Finding["confidence"] | null; stays: boolean | null; note: string };
  // product and feedback
  "publish.rejected": { draft_hash: string; reason: string; stop: boolean };
  /** `simulated`: a persona's sign-off counted toward the gate; written only then. */
  "product.published": { n: number; draft_hash: string; head_hash: string; dir: string; bundle: BlobRef; simulated?: true };
  "feedback.recorded": { measure: string; kind: "mop" | "moe"; value: number | string; note: string };
  // your agent (the Agent lens)
  "agent.asked": { turn: string; text: string; left_out: string[]; added: string[] };
  "agent.answered": { turn: string; request: string; text: string; cites: string[] };
  /** A question that will not be answered: `asked` is the seq of its agent.asked entry; `reason` is "interrupted" or the (scrubbed) text of what failed. */
  "agent.ended": { asked: number; reason: string };
  // workbench chain
  "module.loaded": { kind: string; id: string; hash: string; root: string; path: string };
  "module.rejected": { root: string; path: string; error: string };
  "setting.changed": { key: string; value: Json };
  /** Written on the workbench chain only: the head of a case when it was published or closed. A case fold ignores it. */
  "case.anchored": { case: string; seq: number; hash: string; why: "published" | "closed"; /** The hash of the case's entry 1: ids repeat across workbenches. Absent on entries written before it. */ origin?: string };
  // cases in and out of the working set
  /** The case is being packed into a case file. `store` is the store folder's name only; `head` is the head before this entry. */
  "case.unloaded": { store: string; head: { seq: number; hash: string } };
  "case.unload_failed": { reason: string };
  /** The case came from a case file. `head` is the head it arrived with (the head before this entry); `id` is the id it has here, the id in the file. */
  "case.loaded": { file: string; head: { seq: number; hash: string }; id: string };
  // loops
  /** The loop the case is for, written before its first run.started (in the commit of case.created). A ledger without it is a case of the default loop. */
  "case.loop_set": { loop: string };
  /** The loop version a run starts with: its id, its version number, its pipeline hash, and the lock (a blob of this case) that lists every manifest by hash. */
  "loop.bound": { loop: string; version: number; hash: string; lock: BlobRef };
  /** In a child case, in the commit of its case.created: the parent case and the run, stage and attempt that made it, what it was given, its depth and its marking floor. */
  "subloop.child": { parent: string; run: string; stage: string; attempt: number; loop: string; input_hash: string; depth: number; floor: Marking; compartments?: Compartment[] };
  /**
   * In the parent: a sub-loop stage made (or adopted) a child case for this attempt, with its inputs as a blob of the parent. `origin` is the hash of the
   * child's first entry: with the id, it is which case the child is (ids repeat across workbenches).
   */
  "subloop.started": { stage: string; attempt: number; child: string; loop: string; loop_hash: string; input_hash: string; inputs: BlobRef; depth: number; origin?: string; slot?: number };
  /** In the parent: what the child gave back, at the child's head then, in one commit with the cards and proposals made from it. */
  "subloop.finished": {
    stage: string; attempt: number; slot?: number; child: string; child_run: string; head: { seq: number; hash: string };
    outcome: "published" | "completed" | "stopped"; output_hash: string; output: BlobRef; cards: string[];
  };
  // handoffs, all by code except the acceptance, which a person (or a persona in a synthetic setup) writes
  /** In the sender: a handoff made after the product was signed, its inputs as a blob, and the receiver it created (null for a notify or an escalate). */
  "handoff.made": MadePayload;
  /** In the receiver's first commit (after case.created and case.loop_set): what it was handed, the sender's canonical product as a blob. */
  "handoff.received": ReceivedPayload;
  /** In the receiver (or, for an escalate, the sender's own ledger): the named seat accepts the request, as a sign-off carries it. */
  "handoff.accepted": DecidedPayload;
  "handoff.declined": DecidedPayload;
  /** In the sender: the mirror of the receiver's acceptance or refusal, by the engine. */
  "handoff.settled": SettledPayload;
  /** In the sender: a fan-out offered more than its cap; the rest were never started. */
  "handoff.capped": CappedPayload;
  // registers
  /** In the source case, in the publish commit that holds the person's gate.signed, gate.passed and decision.recorded: what the signed decision asks a register to hold. */
  "register.requested": RegisterRequested;
  /** In the source case, by the engine: the mirror of the entry the register store made from the request. */
  "register.settled": RegisterSettled;
  /** In a run's start commit, by the engine: the register version the run reads, the snapshot of its active entries as a blob of the case. */
  "register.bound": RegisterBound;
  /** The register store's ledger only (chain id registers): its first entry, the stamp. A case fold ignores it. */
  "register.opened": RegisterOpened;
  "action.opened": ActionOpened;
  "action.entered": ActionEntered;
  /** The register store's ledger only: one version of one key, by the engine, from a request. A case fold ignores it. */
  "register.entered": RegisterEntered;
  // workbench chain only; a case fold ignores them
  /** A loop version as the registry resolved it: its two pipeline hashes and its lock. */
  "loop.recorded": { loop: string; version: number; hash: string; legacy_hash: string | null; lock: BlobRef };
  /** A declared output of a loop's run that ended published or completed, with its marking and value. */
  "loop.output": {
    loop: string; output: string; case: string; run: string; head: { seq: number; hash: string };
    outcome: "published" | "completed"; marking: Marking; hash: string; value: BlobRef;
    /** CTI flow, task 5: written only when the run's publication failed validation and a person resumed past it. */
    failed_validation?: FailedValidation;
    /** The labels of the case that ran and of the value, written only when there are some (an unlabelled case's record is what it was). */
    compartments?: Compartment[];
  };
  /** A person wrote a manifest into a root: where, what, its hash and the hash before, why, and the builder session it came from. */
  "manifest.written": {
    root: string; path: string; kind: string; id: string; hash: string; before: string | null;
    why: "save" | "copy" | "import" | "builder"; session: string | null;
  };
  // a builder session's ledger only (part B)
  /** A change the builder proposes: `bundle` is a blob of the session, the canonical JSON of { files: [{ path, text }] }. It was checked as a save is before this entry was written. */
  "builder.proposed": { change: string; title: string; why: string; root: string; files: ProposedFile[]; bundle: BlobRef };
  /** A person's decision on one file of a change. `written` is the hash written, null for a rejection. */
  "builder.decided": { change: string; file: number; accepted: boolean; written: string | null };
  /** A probe the builder asks for: one pivot on one value, or one read-only query on one source. */
  "builder.probe_asked": { probe: string; kind: "pivot" | "query"; source: string; pivot: string | null; value: Observable | null; text: string | null; window: TimeWindow; why: string };
  /** A person's decision on a probe. `query` is the query that ran for it, null for a refusal or when nothing was sent. */
  "builder.probe_decided": { probe: string; approved: boolean; query: string | null; outcome: "ran" | "refused" | "rejected"; detail: string };
  // memory: a case's type, its notebook, and what a run was given from the shared store
  /** The case's type, by a person at any time or by the workbench in the commit of case.created; null clears it. */
  "case.type_set": { type: string | null };
  /** A type the workbench read from Frame's checked output, while the case has none; a person confirms it with case.type_set. */
  "case.type_proposed": { type: string; why: string };
  /** A note of the case's notebook, by an agent (the tool note_memory) or a person. It is not evidence and is never cited. */
  "memory.noted": { item: string; kind: NoteKind; text: string; cards: string[] };
  /** A person's revision of a note in the notebook. */
  "memory.revised": { item: string; kind: NoteKind; text: string; cards: string[] };
  /** A person took a note out of the notebook. */
  "memory.dropped": { item: string; reason: string };
  /** What a run was given from the shared store: the lock (a blob of this case) and the lessons it holds, by id and hash. */
  "memory.bound": { lock: BlobRef; store: { origin: string | null; head: { seq: number; hash: string } }; case_type: string | null; lessons: { lesson: string; hash: string }[] };
  // the memory store's ledger only; a case fold ignores them
  "lesson.proposed": {
    lesson: string; case_type: string; title: string; text: string; triggers: Trigger[]; marking: Marking; supersedes: string | null; hash: string; from: LessonOrigin; compartments?: Compartment[];
  };
  /** A person accepted the proposal whose hash they saw, at a marking at least the proposal's. */
  "lesson.accepted": { lesson: string; hash: string; marking: Marking };
  "lesson.rejected": { lesson: string; reason: string };
  "lesson.retired": { lesson: string; reason: string };
  // workbench chain only; a case fold ignores them
  "memory.exported": { file: string; origin: string | null; head: { seq: number; hash: string }; lessons: number };
  "memory.loaded": { file: string; origin: string; head: { seq: number; hash: string }; before: { seq: number; hash: string } };
  // the improve loop
  /** In a task case's ledger: a person's known answer on one product the case published, marked at least as strictly as the case and the product. */
  /** `parts` and `claims_weight`: written together, and only when the answer has a part, so an answer without parts is the improve loop's. */
  "answer.known": { product: number; draft_hash: string; text: string; findings: ExpectedFinding[]; marking: Marking; parts?: AnswerPart[]; claims_weight?: number };
  /** A person took back the known answer on that product. */
  "answer.withdrawn": { product: number; reason: string };
  /**
   * In an improve case's first commit, by the person: the loop to improve, the case type, and how many tasks and candidates to try. `repeats`: how
   * many times each candidate (and the base) is probed on each task; written only when more than 1, so a request of one repeat is as it always was.
   */
  "improve.requested": { target: string; case_type: string; tasks: number; candidates: number; repeats?: number };
  /** Select: the target's version and lock, the likelihood scale of its standard (least likely first), and the cases it left out. */
  "improve.selected": { target: string; version: number; loop_hash: string; lock: BlobRef; case_type: string; scale: string[]; left_out: { case: string; why: "marking" | "cap" }[] };
  /** Select: one task, a published case with a known answer, by the seq and hash of the answer's entry only; its inputs and its record are blobs of the improve case. */
  "improve.task": {
    task: string; case: string; origin: string; head: { seq: number; hash: string }; product: { n: number; draft_hash: string }; answer: { seq: number; hash: string };
    marking: Marking; inputs: BlobRef; record: BlobRef;
    /** The labels of the task case and its product, written only when there are some. */
    compartments?: Compartment[];
  };
  /** Propose: a builder change staged as a candidate version (its lock and hash), or dropped with the reason. */
  "improve.candidate": { candidate: string; change: string; status: "staged" | "dropped"; loop_hash: string | null; lock: BlobRef | null; reason: string };
  /** In a probe child's first commit: the improve case, its probe, and the child's lookup cap. */
  "probe.child": { improve: string; origin: string; probe: string; candidate: string; task: string; plan_gate: "accept"; max_lookups: number };
  /** Probe: a child made for one candidate (or base) on one task, with its budgets. */
  "probe.started": { probe: string; candidate: string; task: string; child: string; origin: string; loop_hash: string; input_hash: string; budgets: { lookups: number; tokens: number } };
  /** Probe: what the child gave at the head it had, as a blob of the improve case. */
  "probe.finished": {
    probe: string; child: string; child_run: string | null; head: { seq: number; hash: string }; outcome: "drafted" | "incomplete"; reason: string;
    draft_hash: string | null; output_hash: string; output: BlobRef; lookups: number; tokens: number;
  };
  /** Compose: the candidate it chose (null for none), why, and the contrasts it was shown. */
  "compose.chosen": { candidate: string | null; why: string; contrasts: BlobRef };
  /** Judge: the answers it read and the scores code gave, both blobs of the improve case. */
  "judge.scored": { answers: BlobRef; scores: BlobRef; matcher: "code" | "code+model"; summary: ScoreRow[] };
  // seats
  /** The org a run uses, its canonical bytes as a blob; in the run-start commit after memory.bound, only when the configuration names an org. */
  "org.bound": { org: string; version: number; hash: string; blob: BlobRef; synthetic?: true };
  /** In a synthetic setup's case's first commit, by the engine: the case runs on a simulated clock that began at `start`. */
  "clock.bound": ClockBoundPayload;
  // triggers, all by the engine
  /** In the new case's first commit: what fired it, the previous case of the same trigger and the baseline (that case's last published product) as a blob. */
  "trigger.fired": FiredPayload;
  /** In the previous case: the case that followed it. */
  "trigger.followed": FollowedPayload;
  /** In a previous case still open: an occurrence the trigger skipped for it. */
  "trigger.skipped": SkippedPayload;
  // deadline clocks, all by the engine
  /** A deadline began: in the fired case's first commit, or by the next tick after a signed gate. */
  "deadline.started": DeadlineStarted;
  /** A product of the deadline's kind was published at or before its due time. */
  "deadline.met": DeadlineMet;
  /** The clock passed its due time with no such product: it notifies (a declared handoff) and writes nothing else. */
  "deadline.lapsed": DeadlineLapsed;
  // standing budget
  /** In the grantor's ledger, by a person, in the commit of their plan.accepted: a bounded budget later runs of the same trigger may draw on at their own plan gates. */
  "standing.granted": StandingGranted;
  /** In a fired case's first commit, by the engine: the open grant of its loop and trigger it may draw on, with the grant's terms. */
  "standing.bound": StandingBound;
  /** In the drawing case, by a person, in the commit of their plan.accepted: what the grant paid, by step. */
  "standing.drew": StandingDrew;
  /** In the grant's case, by the engine: a draw of the grant, mirrored once. */
  "standing.settled": StandingSettled;
  /** In the grant's case, by a person: no later bind or draw. */
  "standing.revoked": StandingRevoked;
  /**
   * One sign-off of a gate with a rule, in a seat's name: by a person, or (`simulated`, synthetic setups only) a persona the person made act
   * (`played_by`). `draft_hash` at a publish gate, `plan` at a plan gate. `by_policy`: the clauses the org's single-signer policy waived.
   */
  "gate.signed": {
    gate: "plan" | "publish"; stage: string; seat: string; draft_hash: string | null; plan: string | null; option?: string; conditions?: string[]; expiry?: string;
    note?: string; simulated?: true; played_by?: string; by_policy?: SodClause[];
    /** At a plan gate of more than one signer: the hash of the terms this sign-off signs (steps, budgets, scope hash); at no other gate. */
    terms?: string;
  };
  /** What a decision gate's signers decided, computed by code from their sign-offs; written before product.published. */
  "decision.recorded": { stage: string; draft_hash: string; option: string; conditions: string[]; expiry: string | null; authority: string[]; signed_by: SignedBy[] };
  // evidence objects (src/core/evidence.ts): each is a sign-off or a record of one case; the signer is the entry's actor (a persona's is `simulated`, synthetic setups only)
  /** One freeze seat's sign-off of the set of cards the case has read: the blob holds the set. The freeze is complete when both seats, two different signers, have signed the same set. */
  "evidence.frozen": { set_hash: string; count: number; blob: BlobRef; seat: string; simulated?: true; played_by?: string };
  /** An exhibit's copy registered from the lake's register: `card` holds the register's rows. */
  "exhibit.registered": { exhibit: string; copy: number; host: string; claimed_hash: string; bytes: number; condition: "original" | "re-imaged" | "superseded"; card: string };
  /** An exhibit's copy verified in code: `computed_hash` is PATH's exhibitHash over the host's artifact rows `card` holds (`rows` of them); `match` says it equals the claimed one. */
  "exhibit.verified": { exhibit: string; copy: number; computed_hash: string; match: boolean; card: string; rows: number };
  /** One seat's sign-off of transfer number `n` of an exhibit's copy, from one seat to another: complete when the giver and the receiver, two different signers, have signed it. */
  "exhibit.transferred": { exhibit: string; copy: number; n: number; from: string; to: string; terms: string; seat: string; simulated?: true; played_by?: string };
  // the legal hold (src/core/hold.ts): each is one seat's sign-off, the authorizer's and counsel's; a hold stands when both have signed it
  "hold.placed": { hold: number; scope: "case" | "exhibit"; ids: string[]; reason_code: string; seat: string; simulated?: true; played_by?: string };
  "hold.released": { hold: number; seat: string; simulated?: true; played_by?: string };
  /**
   * CTI flow, task 3 (src/core/looseends.ts): what one pass of a loose-ends stage found and chose, written by the engine once a pass. `candidates` and `dropped` are what looseEnds() makes of `inputs` (verify recomputes
   * them, and the facts of `inputs` from the fold); `pursued` is the pick (a model's, or the best ranked), refs from `candidates` cut at flow.caps.loose_ends_per_pass; `refused` the clipped picks code refused. A pass that was
   * skipped holds `skipped` and nothing else. Written only by a loop that has a loose-ends stage.
   */
  "looseends.assessed": { candidates: string[]; pursued: string[]; dropped: { ref: string; reason: "over-budget" | "over-limit" }[]; inputs?: Json; skipped?: "budget" | "passes"; refused?: string[] };
  /**
   * CTI flow, task 5 (src/core/validate.ts): what the validate stage found when it recomputed the run's publication from the bytes, written by the engine once a publication; `ok` exactly when `problems` (at most 16 of at
   * most 300 characters) is empty. verify recomputes an `ok` one. Written only by a loop that has a validate stage.
   */
  "publish.validated": { ok: boolean; problems: string[] };
  // actions (src/core/actions.ts): a person's request, each seat's sign-off, and the one execution through the simulator (the store's mirror is `action.entered`, in the action store)
  "action.requested": { id: string; kind: "isolate_host" | "disable_account"; target: string; reason: string; request_hash: string };
  "action.signed": { id: string; seat: string; request_hash: string; simulated?: true; played_by?: string };
  "action.executed": { id: string; request_hash: string; sign_hashes: string[]; connector: "simulator"; result: "accepted" | "refused"; reason: string | null; before: "reachable" | "isolated" | "enabled" | "disabled" | null; after: "reachable" | "isolated" | "enabled" | "disabled" | null; world: { head: { seq: number; hash: string } } };
}
/**
 * A candidate's row of a score sheet's summary: its score, how many of its outputs drafted, and how many tasks it was probed on. In a run of more
 * than one repeat it also has `runs` (its outputs, every repeat of every task) and `by_task`: per task, the mean over its repeats and each repeat's
 * score in order (null for one unscored); `drafted` then counts across the repeats. A run of one repeat has neither.
 */
export type ScoreRow = {
  candidate: string; score: number; drafted: number; tasks: number;
  runs?: number; by_task?: { task: string; score: number | null; scores: (number | null)[] }[];
};
/** What a note of the notebook is: a fact, a decision, or a pointer to where something is. */
export type NoteKind = "fact" | "decision" | "pointer";
/** When a lesson applies: an observable type the case holds, a source it used, or text a finding of its latest draft contains. */
export type Trigger = { observable: string } | { source: string } | { finding: string };
/** Where a lesson came from: a case (its id, the hash of its first entry, the run, its head then, the product it published, the stage; `model` true when a model wrote the text), a person with no case, or a seed manifest. */
export type LessonOrigin =
  | { kind: "case"; case: string; origin: string; run: string | null; head: { seq: number; hash: string }; product: { n: number; draft_hash: string } | null; stage: string | null; model: boolean }
  | { kind: "person" }
  | { kind: "seed"; manifest: string; item: string; hash: string };
/** One file of a proposed change: where it goes, what it is, and the sha256 of its text before (null for a new file) and after. */
export interface ProposedFile { path: string; kind: string; id: string; before: string | null; after: string }
export type EntryType = keyof Payloads;

/** The fields of payload P whose type is a blob reference (or a blob reference or null). */
export type BlobField<P> = { [K in keyof P]-?: [P[K]] extends [never] ? never : P[K] extends BlobRef | null ? K : never }[keyof P];

/**
 * Where blob references live: for each entry type that has any, the payload fields that hold one.
 * This is the only place the verifier looks for references; anything shaped like one elsewhere (in a
 * card row, a tool argument, a setting) is source data, not a reference. The type requires every
 * entry type with a BlobRef field to be listed, allows no other, and allows only BlobRef fields.
 */
export const BLOB_FIELDS: { readonly [T in EntryType as BlobField<Payloads[T]> extends never ? never : T]: readonly BlobField<Payloads[T]>[] } = {
  "query.result": ["result"],
  "model.request": ["messages"],
  "model.response": ["response", "reasoning"],
  "tool.returned": ["result"],
  "check.run": ["input", "output"],
  "stage.finished": ["output"],
  "product.published": ["bundle"],
  "loop.bound": ["lock"],
  "subloop.started": ["inputs"],
  "subloop.finished": ["output"],
  "handoff.made": ["inputs"],
  "handoff.received": ["delivered"],
  "trigger.fired": ["baseline"],
  "loop.recorded": ["lock"],
  "loop.output": ["value"],
  "builder.proposed": ["bundle"],
  "memory.bound": ["lock"],
  "register.bound": ["blob"],
  "improve.selected": ["lock"],
  "improve.task": ["inputs", "record"],
  "improve.candidate": ["lock"],
  "probe.finished": ["output"],
  "compose.chosen": ["contrasts"],
  "judge.scored": ["answers", "scores"],
  "org.bound": ["blob"],
  "evidence.frozen": ["blob"],
};

/**
 * Blob references a payload holds below its own fields, as paths from the payload: a compare card's inputs and its bound stage manifest
 *, at card.derived.inputs and card.derived.manifest. Each is optional (a card with no `derived` has none, and its entry is as
 * before), and the chain check reads it as it reads a BLOB_FIELDS position: a reference there is checked, and anything else there is malformed.
 */
export const NESTED_BLOB_PATHS: { readonly [T in EntryType]?: readonly (readonly string[])[] } = {
  "card.created": [["card", "derived", "inputs"], ["card", "derived", "manifest"]],
  "gate.waiting": [["manifest"]],
};

/** The values at the nested blob positions of a payload that are present, each with the payload field it sits under. */
export function nestedBlobValues(type: string, payload: unknown): { field: string; value: unknown }[] {
  const paths = Object.hasOwn(NESTED_BLOB_PATHS, type) ? NESTED_BLOB_PATHS[type as EntryType]! : [];
  const out: { field: string; value: unknown }[] = [];
  for (const path of paths) {
    let at: unknown = payload;
    for (const key of path) at = isPlainObject(at) && Object.hasOwn(at, key) ? at[key] : undefined;
    if (at !== undefined) out.push({ field: path[0]!, value: at });
  }
  return out;
}

/** The blob reference fields of payload P that may hold null. */
type NullableBlobField<P> = { [K in BlobField<P>]: null extends P[K] ? K : never }[BlobField<P>];

/**
 * For each typed blob position, whether it may hold null. The type requires every BLOB_FIELDS position and
 * forces each flag to agree with the payload type, so the two cannot drift. A position that may not hold
 * null must be present and hold a reference: a result with no bytes behind it is refused by the ledger and
 * reported by the verifier.
 */
export const BLOB_NULLABLE: { readonly [T in keyof typeof BLOB_FIELDS]: { readonly [K in BlobField<Payloads[T]>]: K extends NullableBlobField<Payloads[T]> ? true : false } } = {
  "query.result": { result: false },
  "model.request": { messages: false },
  "model.response": { response: false, reasoning: true },
  "tool.returned": { result: true },
  "check.run": { input: false, output: false },
  "stage.finished": { output: true },
  "product.published": { bundle: false },
  "loop.bound": { lock: false },
  "subloop.started": { inputs: false },
  "subloop.finished": { output: false },
  "handoff.made": { inputs: false },
  "handoff.received": { delivered: false },
  "trigger.fired": { baseline: true },
  "loop.recorded": { lock: false },
  "loop.output": { value: false },
  "builder.proposed": { bundle: false },
  "memory.bound": { lock: false },
  "register.bound": { blob: false },
  "improve.selected": { lock: false },
  "improve.task": { inputs: false, record: false },
  "improve.candidate": { lock: true },
  "probe.finished": { output: false },
  "compose.chosen": { contrasts: false },
  "judge.scored": { answers: false, scores: false },
  "org.bound": { blob: false },
  "evidence.frozen": { blob: false },
};

/** True when the typed blob position `field` of entry type `type` may hold null (or is not a typed position at all). */
export function blobFieldNullable(type: string, field: string): boolean {
  if (!Object.hasOwn(BLOB_NULLABLE, type)) return true;
  const flags = BLOB_NULLABLE[type as keyof typeof BLOB_NULLABLE] as Readonly<Record<string, boolean>>;
  return !Object.hasOwn(flags, field) || flags[field] === true;
}

export type EntryInput = {
  [T in EntryType]: { type: T; payload: Payloads[T]; actor: Actor; cause?: number | null; run?: string | null; stage?: string | null; job?: string | null };
}[EntryType];

export type Entry = {
  [T in EntryType]: {
    seq: number; ts: string; case: string; actor: Actor; type: T; payload: Payloads[T];
    cause: number | null; run: string | null; stage: string | null; job: string | null;
    prev_hash: string; hash: string;
  };
}[EntryType];

// ---------- runtime lists ----------
// Each list is built from an object with one key per member of its union, so a missing or extra
// name is a type error and the list cannot drift from the type beside it.

function listOf<T extends string>(members: { readonly [K in T]: true }): readonly T[] {
  return Object.freeze(Object.keys(members) as T[]);
}

export const SECTIONS = listOf<Section>({ summary: true, key_findings: true, gaps_and_limits: true, alternatives: true, assessment: true });
export const GATES = listOf<NonNullable<StageDef["gate"]>>({ plan: true, publish: true, adopt: true });
export const STAGE_RUNS = listOf<StageDef["runs"]>({ agent: true, script: true, human: true, loop: true });
export const STAGE_OUTCOMES = listOf<Payloads["stage.finished"]["outcome"]>({ pass: true, fail: true, declined: true });
export const RUN_OUTCOMES = listOf<Payloads["run.finished"]["outcome"]>({ published: true, stopped: true, completed: true });
export const PROBE_KINDS = listOf<Payloads["builder.probe_asked"]["kind"]>({ pivot: true, query: true });
export const PROBE_OUTCOMES = listOf<Payloads["builder.probe_decided"]["outcome"]>({ ran: true, refused: true, rejected: true });
export const SUBLOOP_OUTCOMES = listOf<Payloads["subloop.finished"]["outcome"]>({ published: true, completed: true, stopped: true });
export const STEP_OUTCOMES = listOf<StepOutcome>({ answered: true, empty: true, partial: true, blocked: true, failed: true });
export const JOB_KINDS = listOf<Payloads["job.started"]["kind"]>({ research: true, query: true, model: true, check: true, playbook: true });
export const JOB_OUTCOMES = listOf<Payloads["job.finished"]["outcome"]>({ done: true, failed: true });
export const QUERY_PURPOSES = listOf<QueryPurpose>({ result: true, estimate: true, verify: true, playbook: true });
export const PLAYBOOK_LOOKUP_OUTCOMES = listOf<PlaybookLookup["outcome"]>({ answered: true, empty: true, partial: true, failed: true, needs_budget: true, refused: true });
export const PLAYBOOK_STEP_STATUSES = listOf<Payloads["playbook.step"]["status"]>({ ran: true, skipped: true });
export const ROUTE_OUTCOMES = listOf<Payloads["route.finished"]["outcome"]>({ answered: true, blocked: true });
export const VERIFY_OUTCOMES = listOf<Payloads["verify.run"]["outcome"]>({ matches: true, differs: true, could_not_run: true });
export const PLACES = listOf<Place>({ incoming: true, lane: true, discarded: true });
export const CARD_KINDS = listOf<Card["kind"]>({ result: true, assessment: true, note: true });
export const CARD_MAKERS = listOf<Card["made_by"]>({ agent: true, human: true, system: true });
export const CONFIDENCES = listOf<Finding["confidence"]>({ low: true, moderate: true, high: true });
export const SEVERITIES = listOf<Challenge["severity"]>({ must_address: true, consider: true });
export const CONFLICT_CHANGES = listOf<ReviewConflict["change"]>({ likelihood: true, confidence: true, dropped: true, added: true });
export const ANSWER_ACTIONS = listOf<Payloads["challenge.answered"]["action"]>({ revised: true, rebutted: true });
export const FEEDBACK_KINDS = listOf<Payloads["feedback.recorded"]["kind"]>({ mop: true, moe: true });
export const PERSON_BASES = listOf<PersonBasis>({ saw: true, did: true, told: true, unstated: true });
export const NOTE_KINDS = listOf<NoteKind>({ fact: true, decision: true, pointer: true });

/** Every entry type, as a runtime list. Built from an object keyed by EntryType, so a name missing from Payloads or extra to it is a type error. */
export const ENTRY_TYPES = listOf<EntryType>({
  "case.created": true, "case.phase_changed": true, "run.started": true, "run.paused": true, "run.resumed": true,
  "run.interrupted": true, "run.finished": true, "stage.model_set": true, "stage.pack_limit_set": true, "stage.started": true,
  "stage.finished": true, "stage.sent_back": true, "gate.waiting": true, "gate.passed": true, "budget.set": true,
  "job.started": true, "job.finished": true, "plan.proposed": true, "plan.accepted": true, "plan.denied": true,
  "plan.replan_requested": true, "step.started": true, "step.finished": true, "step.estimated": true, "query.issued": true,
  "query.result": true, "query.failed": true, "verify.run": true, "route.finished": true,
  "playbook.started": true, "playbook.step": true, "playbook.finished": true, "model.request": true, "model.response": true,
  "model.declined": true, "model.blocked": true, "tool.called": true, "tool.returned": true, "tool.skipped": true, "card.created": true,
  "card.kept": true, "card.moved": true, "card.discarded": true, "card.restored": true, "card.sent_back": true,
  "card.pinned": true, "card.tagged": true, "card.untagged": true, "lane.created": true, "lane.renamed": true, "lane.removed": true, "lane.target_set": true,
  "undo": true, "proposal.created": true, "proposal.accepted": true, "proposal.rejected": true, "proposal.repriced": true,
  "assessment.made": true, "research.requested": true, "draft.revised": true, "check.run": true,
  "evaluation.made": true, "challenge.raised": true, "challenge.answered": true, "review.conflict": true, "review.ruled": true,
  "question.asked": true, "question.answered": true, "finding.overruled": true, "publish.rejected": true,
  "product.published": true, "feedback.recorded": true, "agent.asked": true, "agent.answered": true, "agent.ended": true,
  "module.loaded": true, "module.rejected": true, "setting.changed": true, "case.anchored": true,
  "case.unloaded": true, "case.unload_failed": true, "case.loaded": true,
  "case.loop_set": true, "loop.bound": true, "subloop.child": true, "subloop.started": true, "subloop.finished": true,
  "loop.recorded": true, "loop.output": true, "manifest.written": true,
  "builder.proposed": true, "builder.decided": true, "builder.probe_asked": true, "builder.probe_decided": true,
  "case.type_set": true, "case.type_proposed": true, "memory.noted": true, "memory.revised": true, "memory.dropped": true, "memory.bound": true,
  "lesson.proposed": true, "lesson.accepted": true, "lesson.rejected": true, "lesson.retired": true, "memory.exported": true, "memory.loaded": true,
  "answer.known": true, "answer.withdrawn": true, "improve.requested": true, "improve.selected": true, "improve.task": true, "improve.candidate": true,
  "probe.child": true, "probe.started": true, "probe.finished": true, "compose.chosen": true, "judge.scored": true,
  "handoff.made": true, "handoff.received": true, "handoff.accepted": true, "handoff.declined": true, "handoff.settled": true, "handoff.capped": true,
  "clock.bound": true, "trigger.fired": true, "trigger.followed": true, "trigger.skipped": true,
  "deadline.started": true, "deadline.met": true, "deadline.lapsed": true,
  "standing.granted": true, "standing.bound": true, "standing.drew": true, "standing.settled": true, "standing.revoked": true,
  "register.requested": true, "register.settled": true, "register.bound": true, "register.opened": true, "register.entered": true, "action.opened": true, "action.entered": true, "action.requested": true, "action.signed": true, "action.executed": true,
  "org.bound": true, "gate.signed": true, "decision.recorded": true,
  "evidence.frozen": true, "exhibit.registered": true, "exhibit.verified": true, "exhibit.transferred": true,
  "hold.placed": true, "hold.released": true,
  "looseends.assessed": true,
  "publish.validated": true,
});
const ENTRY_TYPE_SET: ReadonlySet<string> = new Set(ENTRY_TYPES);
export const isEntryType = (x: unknown): x is EntryType => typeof x === "string" && ENTRY_TYPE_SET.has(x);

const AGENT_KEYS = ["effort", "id", "kind", "model", "profile", "stage", "where"].join();

/** A well-formed Actor: one of the four kinds, with exactly the fields that kind has, each of the right type. */
export function isActor(x: unknown): x is Actor {
  if (!isPlainObject(x)) return false;
  const keys = Object.keys(x).sort().join();
  if (x.kind === "human" || x.kind === "system") return keys === "id,kind" && typeof x.id === "string";
  if (x.kind === "persona") return keys === "id,kind,seat" && typeof x.id === "string" && typeof x.seat === "string";
  if (x.kind !== "agent" || keys !== AGENT_KEYS) return false;
  return typeof x.id === "string" && typeof x.stage === "string" && typeof x.profile === "string" && typeof x.model === "string"
    && (x.effort === null || typeof x.effort === "string") && (WHERES as readonly unknown[]).includes(x.where);
}

/**
 * The most restrictive of the given markings; "TLP:CLEAR" when none are given. Anything that is not
 * one of MARKINGS (a typo, a stray space, a missing field) counts as the most restrictive, so a
 * mistake can only raise the result, never lower it.
 */
export function strictest(...markings: unknown[]): Marking {
  let best = 0;
  for (const m of markings) best = Math.max(best, isMarking(m) ? MARKINGS.indexOf(m) : MARKINGS.length - 1);
  return MARKINGS[best]!;
}
