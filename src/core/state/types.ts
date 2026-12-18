import type { ValidationMark } from "./validation-mark";
import type { Compartment } from "../compartments";
import type { ScopeState } from "../scope";
import type {
  Actor, BlobRef, Card, Cost, Marking, Challenge, CheckFinding, Coverage, Draft, ExpectedFinding, Finding, ModelChoice, NoteKind, Observable, Payloads,
  Place, Plan, ProposedFile, Proposal, Question, QueryPurpose, ReviewConflict, RunHold, ScoreRow, StageDef, StepOutcome, TimeWindow,
} from "../types";
import type { AnswerPart } from "../parts";
import type { HandoffsState } from "./handoffs";
import type { OrgState } from "./org";
import type { TriggerState } from "./trigger";
import type { StandingState } from "./standing";
import type { RegistersState } from "./register";
import type { DeadlineState } from "./deadline";
import type { ActionsState } from "./actions";
import type { EvidenceState } from "./evidence";
import type { HoldsState } from "./hold";

export type IdKind = "card" | "lane" | "query" | "job" | "proposal" | "challenge" | "request" | "call" | "turn" | "run" | "plan" | "conflict" | "question" | "change" | "probe" | "memory";
export const ID_PREFIX: Record<IdKind, string> = {
  card: "c", lane: "l", query: "q", job: "j", proposal: "p", challenge: "x",
  request: "r", call: "t", turn: "u", run: "run-", plan: "plan-", conflict: "k", question: "ask-", change: "chg-", probe: "probe-", memory: "m",
};

export interface CardState extends Card {
  place: Place;
  lane: string | null;
  pinned: boolean;
  created_seq: number;
  created_ts: string;
  validated: null | { outcome: "matches" | "differs" | "could_not_run"; detail: string; seq: number; ts: string };
  /** The ATT&CK techniques a person says this card is evidence of, in the order tagged. Absent until the first tag, so a case that never tagged folds as it always did. */
  techniques?: TagState[];
}
/** One technique tag on a card: the id, the ATT&CK release it was read against (it keeps it when the data is updated), who made the claim, and the entry that wrote it. */
export interface TagState { technique: string; attack_version: string; by: string; seq: number; ts: string; proposal?: string }
export interface LaneState { id: string; title: string; subgoal: string | null; cards: string[] }
/** `tag`: set when the action was a tag change (not a move): what it did and the tag it concerned, so an undo can reverse it. */
export interface UndoItem { seq: number; card: string; place: Place; lane: string | null; index: number | null; tag?: { op: "tagged" | "untagged"; technique: string; attack_version: string; by: string } }

export interface StageState extends StageDef {
  status: "idle" | "running" | "passed" | "failed" | "waiting" | "declined" | "blocked";
  attempts: number;
  last_reason: string | null;
}
export interface RunState {
  id: string | null;
  status: "none" | "running" | "paused" | "waiting" | "interrupted" | "finished";
  outcome: "published" | "stopped" | "completed" | null;
  pause_reason: string | null;
  waiting: "plan" | "publish" | "adopt" | null;
  stages: StageState[];
  /** CTI flow, task 5: set only once the run's publication failed validation (src/core/validation-mark.ts). */
  failed_validation?: ValidationMark;
  current: string | null;
  /** Keyed "from>to". */
  sendbacks: Record<string, number>;
  /**
   * Per stage, its starts on one draft (the latest when it started): `starts`, those that were send-backs (`sent_back`), and `base`, the count a person's
   * resume past the run cap set aside. A start on another draft begins the count again.
   */
  repeats: Record<string, { draft: string | null; starts: number; sent_back: number; base: number }>;
  /** Per edge "from>to", the send-backs a person's resume past the send-back cap set aside. */
  sendback_base: Record<string, number>;
  /**
   * The flow's counters (CTI flow, task 1), derived from the ledger and never from a number an entry carries: `backedges`, the stage.sent_back entries since run.started per edge;
   * `base`, what a person's resume of a send_back pause set aside; `marks`, per edge, the cards and drafts of the case when its latest send-back was made (the progress rule).
   * Absent until the run's first send-back (so a case that never sent work back folds to the state it always did).
   */
  flow?: { backedges: Record<string, number>; base: Record<string, number>; marks: Record<string, { cards: number; drafts: number }> };
  /** The stage that last sent work back to each stage (keyed by the stage sent to), until that stage finishes. */
  sent_back_to: Record<string, string>;
  /** What a person's resume of the current pause does besides resuming; null for none. */
  hold: RunHold | null;
  /** Case totals: every model.response in the case, in or out of a run. */
  usage: Usage;
  model_calls: number;
  /** The case totals when the current run started, so this run's own figures are `usage - usage_at_start` (see runUsage). */
  usage_at_start: Usage;
  calls_at_start: number;
  budget_tokens: number | null;
}
export interface Usage { input: number; output: number; reasoning: number }
export interface PlanState {
  current: Plan | null;
  status: "none" | "proposed" | "accepted" | "denied" | "replanning";
  accepted_steps: string[];
  budgets: Record<string, number>;
  /** The price a person asked for, per step of the current plan (null: asked, and none could be given). Cleared by every plan.proposed. */
  estimates: Record<string, Cost | null>;
  /** The scope the accepted plan was signed with, when its loop requires one; absent otherwise. A new plan clears it. */
  scope?: ScopeState;
  /** `by` is "workbench" when the step was last started by code, not by a model. */
  steps: Record<string, { status: "pending" | "running" | StepOutcome; cards: string[]; note: string; by?: "workbench" }>;
}
export interface JobState {
  id: string; title: string; kind: Payloads["job.started"]["kind"]; source: string | null;
  /** The plan sub-goal the job answers, by id; null when the entry names none. */
  subgoal: string | null;
  /** The research.requested entry (its seq) the job answers; null when the entry names none. */
  request: number | null;
  status: "running" | "done" | "failed"; started_ts: string; ended_ts: string | null;
}
export interface QueryState {
  id: string; source: string; text: string; why: string; window: TimeWindow; by: Actor;
  step: string | null; verifies: string | null; purpose: QueryPurpose;
  /** The pivot the query ran, and the value it was bound to (when that is a string); null otherwise. */
  pivot: string | null; value: string | null;
  issued_seq: number; issued_ts: string;
  status: "running" | "done" | "failed";
  rows: number | null; rows_hash: string | null; coverage: Coverage | null; result: BlobRef | null;
  error: string | null; card: string | null;
}
/**
 * A playbook run, keyed by its job. `status` is running until playbook.finished gives the outcome; a job that failed first (a stopped server,
 * a run that threw) leaves it interrupted. `steps` holds each step's entry as written, `order` the order the steps were written in.
 */
export interface PlaybookRunState {
  job: string; playbook: string; title: string; inputs: Observable[]; window: TimeWindow; plan_step: string | null; started_seq: number;
  status: "running" | "interrupted" | StepOutcome; end_step: string | null;
  steps: Record<string, Payloads["playbook.step"]>; order: string[]; cards: string[]; end_cards: string[]; caveats: string[];
}
export type ProposalState = Proposal & { status: "open" | "accepted" | "rejected"; seq: number; budget: number | null; reason: string | null; refused_budget: number | null };
export interface ReviewState {
  /** `blocking` is present, as false, only for a check that does not block publishing. */
  checks: { check: string; pass: boolean; findings: CheckFinding[]; blocking?: false }[];
  evaluation: { pass: boolean; findings: CheckFinding[] } | null;
  challenges: string[];
  /** Ids of stages that finished with outcome "pass" for this draft hash. */
  passed_stages: string[];
  /** Ids of stages whose latest finish on this draft hash was a fail; present only once one has failed it. */
  failed_stages?: string[];
  /** The latest publish.rejected for this hash: the person's verdict, shown in the Narrative lens. It clears passed_stages. */
  rejected: { reason: string; stop: boolean; seq: number; ts: string } | null;
}
/** A person's ruling on a conflict. */
export interface Ruling { follow: string | null; note: string; by: string; seq: number; ts: string }
/**
 * `run` is the run in progress when the conflict was found; `ruling` is the person's latest, once made. `earlier_rulings` is present only once a
 * ruling was replaced: those it replaced, oldest first.
 */
export type ConflictState = ReviewConflict & { run: string | null; seq: number; ruling: Ruling | null; earlier_rulings?: Ruling[] };
/** A question put to the person: the run and stage that asked it (null outside one), who asked, the answer once given, and the waiver once the person went on without it. */
export type QuestionState = Question & {
  run: string | null; stage: string | null; by: string; seq: number; ts: string;
  answer: { card: string; by: string; seq: number; ts: string } | null;
  /** The person resumed the run without answering: the stage went on. */
  waived: { by: string; seq: number; ts: string } | null;
};
/** A person's overrule of a finding, as written, with who made it and when. */
export interface Overrule {
  finding: string; draft_hash: string; likelihood: string | null; confidence: Finding["confidence"] | null; stays: boolean | null; note: string;
  by: string; seq: number; ts: string;
}
/** The latest overrule of a finding, and those it replaced, oldest first. */
export type OverruleState = Overrule & { earlier: Overrule[] };
/** `run` is the run in progress when the challenge was raised (null when none). */
export type ChallengeState = Challenge & { run: string | null; status: "open" | "answered"; answer: string | null; action: "revised" | "rebutted" | null };

/** A case's moves out of and into the working set (case.unloaded, case.unload_failed, case.loaded), and the person's choice to unload it after publishing. */
export interface ArchiveState {
  /** The latest case.unloaded with no case.loaded or case.unload_failed after it: an unload under way, or one a stopped process left. */
  pending: { store: string; head: { seq: number; hash: string }; by: string; seq: number; ts: string } | null;
  /** The latest failed unload, until an unload or a load after it. */
  failed: { reason: string; seq: number; ts: string } | null;
  /** The latest load. */
  loaded: { file: string; head: { seq: number; hash: string }; id: string; by: string; seq: number; ts: string } | null;
  /** The person ticked "Unload after publishing" when they passed the publish gate of the current run, and no unload has been tried since. */
  unload_after: boolean;
  unloads: number;
  loads: number;
}

/** A child case one stage attempt of this case's run made, keyed `run/stage/attempt` (subloopKey), and what it gave back once it finished. */
export interface SubloopState {
  key: string; run: string; stage: string; attempt: number; child: string; loop: string; loop_hash: string; input_hash: string; inputs: BlobRef; depth: number; started_seq: number;
  /** The hash of the child's first entry, as subloop.started recorded it; null when it recorded none. */
  origin: string | null;
  /** The slot of a fanned-out start; absent for an unslotted one. */
  slot?: number;
  finished: null | { child_run: string; head: { seq: number; hash: string }; outcome: "published" | "completed" | "stopped"; output_hash: string; output: BlobRef; cards: string[]; seq: number };
}
/** The loop a case is for, the version its run is bound to, its parent when it is a child, and the children its runs made. */
export interface LoopState {
  /** The loop the case was made for; null on a ledger from before loops (read as the default loop). */
  id: string | null;
  /** A loop.bound not yet followed by its run.started. */
  pending: { loop: string; version: number; hash: string; lock: BlobRef; seq: number } | null;
  /** What the current run started with; null for a run with no loop.bound (one from before loops). */
  bound: { loop: string; version: number; hash: string; lock: BlobRef; seq: number } | null;
  /** Set on a child case: the stage of the parent's run that made it. */
  parent: { case: string; run: string; stage: string; attempt: number; loop: string; input_hash: string; depth: number; floor: Marking; compartments?: Compartment[] } | null;
  children: Record<string, SubloopState>;
  /** Every subloop.started of the case, over all its runs. */
  child_count: number;
  /** Sub-loops started in a slot (a fan-out); absent until one is, so an old ledger folds as it did. `child_count` counts the unslotted starts only. */
  fan_count?: number;
}

/** A change the builder proposed (builder.proposed), with each file's decision by a person once made. */
export interface BuilderChange {
  id: string; title: string; why: string; root: string;
  files: (ProposedFile & { decided: null | { accepted: boolean; written: string | null; by: string; seq: number } })[];
  bundle: BlobRef; by: string; seq: number;
}
/** A probe the builder asked for (builder.probe_asked), with the person's decision once made. */
export interface BuilderProbe {
  id: string; kind: "pivot" | "query"; source: string; pivot: string | null; value: Observable | null; text: string | null; window: TimeWindow; why: string; by: string; seq: number;
  decided: null | { approved: boolean; query: string | null; outcome: "ran" | "refused" | "rejected"; detail: string; by: string; seq: number };
}
/** What a builder session proposed and probed, and what the person decided (part B). Empty in a case's ledger. */
export interface BuilderState { changes: Record<string, BuilderChange>; probes: Record<string, BuilderProbe> }

/** A note of the case's notebook: who wrote it (an agent, with its stage, or a person), when, and a person's latest revision or drop. */
export interface NoteState {
  id: string; kind: NoteKind; text: string; cards: string[]; by: "agent" | "human"; author: string; stage: string | null; noted_seq: number; noted_ts: string;
  revised: { by: string; seq: number; ts: string } | null; dropped: { by: string; reason: string; seq: number; ts: string } | null;
}
/** A memory.bound as the fold keeps it, with the seq it was written at. */
export interface BoundMemory { lock: BlobRef; store: { origin: string | null; head: { seq: number; hash: string } }; case_type: string | null; lessons: { lesson: string; hash: string }[]; seq: number }
/** The case's type, its notebook, and what the run in progress was given from the shared store. */
export interface MemoryState {
  /** The case's type; null when none was set (a ledger from before memory, or a case the person gave none). */
  type: string | null; type_by: { actor: string; seq: number } | null;
  /** What Frame proposed, while no type is set. */
  proposed_type: { type: string; why: string; seq: number } | null;
  notes: Record<string, NoteState>; order: string[];
  /** A memory.bound not yet followed by its run.started. */
  pending: BoundMemory | null;
  /** What the run in progress was given; null for a run with no memory.bound. */
  bound: BoundMemory | null;
}

/** A person's known answer on one published product of a task case, with the entry that set it. */
/** `parts` and `claims_weight` only when the answer has parts. */
export interface KnownAnswerState {
  product: number; draft_hash: string; text: string; findings: ExpectedFinding[]; marking: Marking; by: string; seq: number; hash: string; ts: string;
  parts?: AnswerPart[]; claims_weight?: number;
}
/** One task Select took: the case, its head then, the product, the answer's entry (its seq and hash only) and the blobs of the improve case. */
export interface TaskState {
  task: string; case: string; origin: string; head: { seq: number; hash: string }; product: { n: number; draft_hash: string }; answer: { seq: number; hash: string };
  marking: Marking; inputs: BlobRef; record: BlobRef;
  /** The labels of the task case and its product; absent for a task with none. */
  compartments?: Compartment[];
}
/** A candidate Propose made: staged (its lock and hash) or dropped with the reason. */
export interface CandidateState { candidate: string; change: string; status: "staged" | "dropped"; loop_hash: string | null; lock: BlobRef | null; reason: string; seq: number }
/** One probe: a child for one candidate (or base) on one task, and what it gave once it ended. */
export interface ProbeState {
  probe: string; candidate: string; task: string; child: string; origin: string; loop_hash: string; input_hash: string; budgets: { lookups: number; tokens: number }; started_seq: number;
  finished: null | {
    child_run: string | null; head: { seq: number; hash: string }; outcome: "drafted" | "incomplete"; reason: string; draft_hash: string | null; output_hash: string;
    output: BlobRef; lookups: number; tokens: number; seq: number;
  };
}
/** An improve case's request and the record of its run, and, on a probe child, the probe it is. */
export interface ImproveState {
  /** What the person asked for when the improve case was made; null in every other case. */
  /** `repeats` only when more than 1: how many times each candidate and the base is probed on each task. */
  request: { target: string; case_type: string; tasks: number; candidates: number; repeats?: number; by: string } | null;
  /** Of the run in progress or the last one: cleared by the next improve.selected. */
  selected: {
    target: string; version: number; loop_hash: string; lock: BlobRef; case_type: string; scale: string[]; left_out: { case: string; why: "marking" | "cap" }[];
    run: string; seq: number;
  } | null;
  tasks: Record<string, TaskState>; task_order: string[];
  candidates: Record<string, CandidateState>; candidate_order: string[];
  probes: Record<string, ProbeState>; probe_order: string[];
  chosen: { candidate: string | null; why: string; contrasts: BlobRef; by: string; seq: number } | null;
  scored: { answers: BlobRef; scores: BlobRef; matcher: "code" | "code+model"; summary: ScoreRow[]; seq: number } | null;
  /** Set on a probe child. */
  probe_of: { improve: string; origin: string; probe: string; candidate: string; task: string; plan_gate: "accept"; max_lookups: number } | null;
}

export interface CaseState {
  seq: number;
  head_ts: string | null;
  /** Entries the fold could not apply (malformed or failing), most recent 100. */
  skipped: { seq: number; type: string; reason: string }[];
  meta: Payloads["case.created"] | null;
  phase: string | null;
  counters: Record<IdKind, number>;
  // cards and lanes (Task 5)
  cards: Record<string, CardState>;
  incoming: string[];
  lanes: LaneState[];
  target: string | null;
  discarded: string[];
  undoable: UndoItem[];
  // run (Task 6)
  stage_models: Record<string, ModelChoice>;
  /** The strictest marking a stage may put in front of its model; a stage with no entry has no limit. */
  pack_limits: Record<string, Marking>;
  run: RunState;
  plan: PlanState;
  jobs: Record<string, JobState>;
  queries: Record<string, QueryState>;
  proposals: Record<string, ProposalState>;
  // analysis (Task 7)
  drafts: Draft[];
  reviews: Record<string, ReviewState>;
  challenges: Record<string, ChallengeState>;
  /** For each draft hash made after a reviewer sent work back, that reviewer's stage id (the latest revision with the hash wins). */
  made_for: Record<string, string>;
  conflicts: Record<string, ConflictState>;
  // the person
  /** Questions put to the person, keyed by id. */
  questions: Record<string, QuestionState>;
  /** The person's overrules, keyed by finding id: case-wide, not per run. */
  overrules: Record<string, OverruleState>;
  /** Playbook runs, keyed by job. */
  playbooks: Record<string, PlaybookRunState>;
  published: { n: number; draft_hash: string; head_hash: string; dir: string; seq: number; ts: string }[];
  feedback: Payloads["feedback.recorded"][];
  /** `asked_seq` is the seq of the turn's agent.asked entry; `ended` is why it will not be answered (agent.ended), else null. */
  conversation: { turn: string; asked: string; answer: string | null; cites: string[]; request: string | null; asked_seq: number; ended: string | null }[];
  /** Model use by your agent (the conversation), kept apart from the run's: a question does not spend the run's budget. */
  agent_usage: { usage: Usage; calls: number };
  /** Unloads and loads of the case, and the choice to unload it after publishing. */
  archive: ArchiveState;
  /** The case's loop, its bound version, its parent and its children. */
  loop: LoopState;
  /** A builder session's changes and probes (part B); empty for a case. */
  builder: BuilderState;
  /** The case's type, its notebook and what its run was given from memory. */
  memory: MemoryState;
  /** Known answers on the case's published products, keyed by the product's number. */
  answers: Record<string, KnownAnswerState>;
  /** An improve case's request and run, or a probe child's mark; empty in every other case. */
  improve: ImproveState;
  /** The bound org, the sign-offs of the gate the run waits at, the decisions and the requester; empty with no org and no rule. */
  org: OrgState;
  /** What the case made for others and was handed; absent until a handoff entry is applied, so a ledger without one folds as it always did. */
  handoffs?: HandoffsState;
  /** The simulated clock the case runs on; absent until clock.bound is applied, so a ledger without one folds as it always did. */
  clock?: { mode: "sim"; start: string; seq: number };
  /** What fired the case, what followed it and what it made skip; absent until a trigger entry is applied. */
  trigger?: TriggerState;
  /** The standing budgets this case granted, was bound to and drew on; absent until a standing entry is applied. */
  standing?: StandingState;
  /** The register entries this case requested at its publish gate and the store's mirror of each; absent until a register entry is applied. */
  registers?: RegistersState;
  /** The deadline clocks this case started, met or lapsed; absent until a deadline entry is applied. */
  deadline?: DeadlineState;
  /** The set of cards the case froze and the exhibits it registered, verified and moved; absent until an evidence entry is applied, so a ledger without one folds as it always did. */
  evidence?: EvidenceState;
  /** The legal holds this case has had; absent until a hold entry is applied. */
  holds?: HoldsState;
  /** The action requests this case made, signed and executed; absent until an action entry is applied. */
  actions?: ActionsState;
}
