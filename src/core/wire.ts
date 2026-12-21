/**
 * What crosses between the server and the browser besides entries. Types and one constant, browser-safe: the server and src/web/ both import from here.
 */
import type { FailedValidation } from "./state/validation-mark";
import type { Json } from "./canonical";
import type { Compartment } from "./compartments";
import type { LinkRecord } from "./handoff";
import type { EffectiveRule, Signer, SodClause } from "./org";
import type { QueueMatrix } from "./queue";
import type { Disposition, Route } from "./triage";
import type { RunState, ScoreSheet } from "./state";
import type { EmptyMeans, Marking, ModelChoice, Observable, StageDef, TimeWindow, Trigger, Where } from "./types";

/** The id of the playbook the server makes on the spot for "does it belong?"; no manifest may take it. pivot owns the name. */
export { BELONGS_ID } from "pivot/types";
/** The dispositions of a triage note, for the queue view's filter. */
export { DISPOSITIONS } from "./triage";

export interface Me {
  user: string; role: "analyst" | "requester" | "leader"; origin: string; markings: Marking[]; policy: Record<Marking, Where[]>; problems: string[];
  /** The case store's folder, and cases.on_complete: the default of "Unload after publishing". */
  cases: { store: string; on_complete: "keep" | "unload" };
  /** The configuration's default loop (`loops.default`): a case of it says nothing of its loop on the case list. */
  loops: { default: string };
  /** The org the configuration names; null: the small-org default. */
  org: { id: string; title: string; synthetic: boolean } | null;
  /** The seats the person holds now, in the org's order: ["me"] in the small-org default. */
  seats: string[];
}
/**
 * The gate the run waits at, as the person may sign it: its effective rule, the sign-offs that count so far, how many more signers
 * it needs, the seats the person holds now that the rule accepts, the separation-of-duties clauses the person fails now with whom each is
 * about (or that the org's single-signer policy would waive, by_policy), and in a synthetic setup the bound org's personas and whether each
 * may sign. A gate with no rule: rule null, needed 0, every list empty.
 */
export interface GateView {
  gate: "plan" | "publish" | "adopt" | null; rule: EffectiveRule | null;
  signoffs: { seq: number; ts: string; seat: string; signer: Signer; option?: string; conditions?: string[]; expiry?: string; note?: string; simulated?: true; played_by?: string; by_policy?: SodClause[] }[];
  needed: number; may_sign: string[];
  clauses: { clause: SodClause; about: Signer; text: string }[]; by_policy: SodClause[];
  personas: { id: string; seat: string; may_sign: boolean; why: string | null }[];
}
export interface CaseSummaryView { id: string; title: string; marking: Marking; created_ts: string; run_status: RunState["status"]; phase: string | null; incoming: number; kept: number;
  /** Why the last unload of this case failed, or that one did not finish; null when none did. */
  unload_failed: string | null;
  /** The loop the case is for (the default loop when its ledger names none); the case that made it, for a child; the child its paused run waits on. */
  loop: string; parent: string | null; waiting_on: string | null;
  /** The case's type; null for a case with none. */
  type: string | null;
  /** CTI flow, task 5: only for a case whose latest run's publication failed validation. */
  failed_validation?: FailedValidation;
  /** Only for a case whose latest draft leaves out optional sections its loop declares. */
  sections_omitted?: string[] }
/** A case file in the store, as its case.json describes it. */
export interface StoredCaseView {
  file: string; bytes: number; id: string; title: string; asked: string; marking: Marking; starting: Observable[]; status: string;
  outcome: "published" | "completed" | "stopped" | null; published: number; head: string; entries: number; unloaded_ts: string; workbench: string;
  /** This case is in the working set now. */
  loaded: boolean;
  /** CTI flow, task 5: only for a case whose latest run's publication failed validation. */
  failed_validation?: FailedValidation;
}
/** The case store: its folder, the files in it newest first, the files named like case files that could not be read, and how many temporary files a stopped unload left. */
export interface StoreView { store: string; cases: StoredCaseView[]; unreadable: { file: string; reason: string }[]; leftovers: number }
export interface NewCaseInput { title: string; asked: string; why: string; starting: Observable[]; window: TimeWindow; objective: string | null; marking: Marking;
  /** A usable loop's id; omitted: the default loop. */
  loop?: string;
  /** A loaded case type's id; omitted: the loop's case type, if it has one. */
  type?: string }

/** One component, check or built-in rule of a loop's stage: where it comes from and its hash (null for what is built in). */
export interface ItemView { kind: string; id: string; title: string; source: "root" | "pinned" | "loop-output" | "inline" | "built-in" | "memory" | "staged"; hash: string | null;
  /** The selector, for a memory item: shared/<case-type>, shared/* or case/notes. */
  memory?: string }
export interface LoopStageView {
  id: string; title: string; runs: StageDef["runs"]; role: string; gate: StageDef["gate"]; reviews: boolean; on_pass: string | null; on_fail: string | null; hash: string; inline: boolean;
  /** persona, rules, goal, procedure, skills, references (a memory source among them, with its selector), gate guides, schema, framework, standard */
  context: ItemView[];
  /** checks and their scripts; built in: the query guard, the marking policy, the citation check of a review stage */
  middleware: ItemView[];
  orchestration: { tools: string[]; model: ModelChoice | null; fast_model: ModelChoice | null; max_turns: number | null; send_back_cap: number; subloop: { loop: string; hash: string | null; inputs: Record<string, string>; returns: Record<string, string> } | null };
}
/** A loop as the Loops page lists it. `root` is the folder name of the root it comes from; `problems` say why it is not usable. */
export interface LoopSummaryView { id: string; title: string; about: string; version: number | null; hash: string | null; stages: string[]; usable: boolean; problems: string[]; implicit: boolean; trusted: boolean; root: string;
  /** The case type a new case of this loop takes when it names none; null when the loop has none. */
  case_type: string | null;
  /** The lane set the loop names (a `laneset` file's id); absent when it names none. */
  laneset?: string }
export interface LoopView extends LoopSummaryView {
  entry: string | null; profile: string | null; inputs: Record<string, { type: string; required: boolean }>; outputs: Record<string, { from: string }>; stage_views: LoopStageView[];
  caps: { max_depth: number; max_children: number };
  /** The loop as the forms edit it (every stage inline); null when it is not usable. */
  draft: Json | null;
}
/** A loop file in the loop store, and what importing it would do now (null with `problem` when it cannot be imported). */
export interface LoopFileView { file: string; loop: string; version: number; title: string; hash: string; files: number; bytes: number; plan: { write: number; same: number; conflicts: string[] } | null; problem: string | null }

// ---------- the loop builder (part B) ----------
/** One line of a diff: kept (" "), added ("+") or removed ("-"). The text is shown as text. */
export interface DiffLine { op: " " | "+" | "-"; text: string }
/** One file of a proposed change, as a line diff against the file on disk. `stale`: the file changed on disk since it was proposed, so it cannot be accepted. */
export interface BuilderFileView { index: number; path: string; kind: string; id: string; new_file: boolean; lines: DiffLine[]; decided: null | { accepted: boolean }; stale: boolean }
/** A builder session, as the Loops page lists it: what it is about, its marking now, and what waits for the person (GET /api/builders, newest first). */
export interface BuilderSummaryView { id: string; title: string; loop: string | null; marking: Marking; created_ts: string; open_changes: number; open_probes: number; turns: number }
/** A builder session as its page shows it: what it proposed, file by file, and the probes it asked for with what the person decided. */
export interface BuilderView { id: string; loop: string | null; marking: Marking; model: ModelChoice | null; changes: { id: string; title: string; why: string; files: BuilderFileView[] }[];
  probes: { id: string; kind: "pivot" | "query"; source: string; pivot: string | null; value: Observable | null; text: string | null; why: string; costly: boolean; decided: null | { approved: boolean; outcome: string; detail: string; card: string | null } }[] }
// ---------- the improve loop ----------
/**
 * What the person asks of a new improve case (POST /api/improve): the loop to improve, the case type it improves for, how many tasks and candidates,
 * how many repeats (optional: 1 when absent), and its marking.
 */
export interface NewImproveInput { loop: string; case_type: string; tasks: number; candidates: number; repeats?: number; marking: Marking }
/** An improve case as its lens shows it. It holds no known answer: an expected finding is named by its number, and the scores are code's. */
export interface ImproveView {
  /** `repeats` only when the request asked for more than 1. */
  request: { target: string; case_type: string; tasks: number; candidates: number; repeats?: number } | null;
  selected: null | { target: string; version: number; loop_hash: string; tasks: { task: string; case: string; marking: Marking }[]; left_out: { case: string; why: string }[] };
  candidates: { candidate: string; change: string; title: string; why: string; status: "staged" | "dropped"; reason: string; files: BuilderFileView[] }[];
  probes: { probe: string; candidate: string; task: string; child: string; head: { seq: number; hash: string } | null; outcome: "drafted" | "incomplete" | null; reason: string; lookups: number | null; tokens: number | null }[];
  chosen: { candidate: string | null; why: string } | null;
  /** Null until judge.scored. */
  scores: ScoreSheet | null;
  lessons: { lesson: string; title: string }[];
  /** The chosen candidate, offered whole at the adopt gate: the person accepts or rejects all of its files at once. */
  adopt: { waiting: boolean; candidate: string; change: string; undecided: number } | null;
}
// ---------- memory ----------
/** A lesson of the shared store, as the Memory page shows it. Every text is shown scrubbed. */
export interface LessonView {
  id: string; case_type: string; title: string; text: string; triggers: Trigger[]; trigger_words: string[]; marking: Marking; proposed_marking: Marking;
  status: "proposed" | "accepted" | "rejected" | "retired" | "superseded"; hash: string; supersedes: string | null; superseded_by: string | null;
  /** Where it came from, in words, and the case to open when it is loaded here. */
  from: { words: string; case: string | null; kind: "case" | "person" | "seed"; model: boolean };
  proposed: { by: string; ts: string }; decided: { by: string; ts: string; reason: string | null } | null;
  history: { seq: number; ts: string; what: string; by: string }[];
  /** The labels the lesson carries (those of the case it was proposed from); present only on a labelled lesson. */
  compartments?: Compartment[];
}
export interface MemoryView {
  store: { origin: string | null; head: { seq: number; hash: string }; lessons: number; skipped: number };
  /** One group per loaded case type, by id, then one for lessons whose type is not loaded now (`type` null). Within a group: proposals first, then shared, then the rest, each newest first. */
  groups: { type: { id: string; title: string; about: string } | null; lessons: LessonView[] }[];
  files: { file: string; bytes: number; marking: string; lessons: number; head: string; problem: string | null }[];
}
export interface CaseMemoryView {
  type: string | null; type_title: string | null; proposed_type: { type: string; title: string; why: string } | null;
  /** Whether the case's loop reads shared memory, and the case's notebook. */
  reads: { shared: boolean; notes: boolean };
  /** What the run in progress (or the last run) was given, and why; null when no run bound memory. */
  bound: null | { seq: number; store_head: number; lessons: { id: string; title: string; text: string; marking: Marking; matched: string[]; stages: string[]; from: string; still_shared: boolean; compartments?: Compartment[] }[]; left_out: { marking: number; trigger: number; cap: number } };
  /** Lessons proposed from this case. */
  proposed: { id: string; title: string; status: LessonView["status"]; compartments?: Compartment[] }[];
  /** TYPE_GAP when the person resumed the run without answering the question of the case's type and the case still has none; else null. */
  gap: string | null;
}

export interface SourceView { id: string; title: string; connector: string; marking: Marking; where: Where; confirmed: boolean; adhoc: boolean; cost: { weight: number; unit: string }; quality: string }
export interface PivotView { id: string; title: string; from: string; to: string; source: string; free: boolean; weight: number; needs_window: boolean; empty_means: EmptyMeans; inventory: string | null }
/** A list a source keeps, and whether it is declared complete for its scope (only then is an empty answer from it a proven negative). */
export interface InventoryView { id: string; title: string; holds: string; scope: string; complete: boolean }
export interface Reference {
  types: { id: string; title: string }[]; sources: SourceView[]; pivots: PivotView[];
  objectives: { id: string; title: string; measures: { id: string; kind: "mop" | "moe"; title: string }[] }[];
  phases: { id: string; title: string }[]; profile: { id: string; title: string };
  /** The most times one stage is sent back to before the run pauses (a person may allow more). */
  send_back_cap: number;
  playbooks: PlaybookView[];
  inventories: InventoryView[];
  /** The profile standard's likelihood terms, least likely first; [] when it names none. */
  likelihood: string[];
  /** The tool names a stage manifest may list, in the fixed list's order (the loop forms' checkboxes). */
  stage_tools: string[];
  /** Every model a stage of a loaded loop names, as model or fast model, once each (the loop forms' choice of model). */
  stage_models: ModelChoice[];
  /** The loaded case types, by id. */
  case_types: { id: string; title: string; about: string }[];
  /** The most tasks, candidates and repeats one improve request may ask for: the configuration's, held to the fixed maxima. */
  improve?: { max_tasks: number; max_candidates: number; max_repeats: number };
}
export interface PlaybookView {
  id: string; title: string; about: string; inputs: { name: string; type: string }[];
  steps: { id: string; pivot: string; from: string; when: string | null; max_values: number }[];
  end: string[]; free: boolean; max_lookups: number;
}
export interface ModelView { provider: string; model: string; where: Where; efforts: string[]; context: number | null; allowed: boolean; reason: string | null }
/** What a command returns: where the ledger now ends, or why it was refused. Never state. */
export type CommandResult = { ok: true; seq: number; signed?: SignedShort } | { ok: false; refused: string[] };
/** A sign-off that left the gate's quorum short: recorded, and how many more signers the gate needs. */
export interface SignedShort { complete: false; needed: number; message: string }

export interface PublishedReport {
  ok: boolean;
  /** One per product.published entry, in order. "missing": no folder (the bundle is still in the blob). "differs": a file or the manifest is not what the blob holds. "bad_head": the head the manifest names is not an entry of this ledger. "bad_blob": the bundle blob is missing, corrupt or unreadable. */
  bundles: { n: number; seq: number; state: "ok" | "missing" | "differs" | "bad_head" | "bad_blob"; detail: string }[];
  /** Folders under published/ that no entry records (names starting ".tmp-" are leftovers and are listed too). */
  unrecorded: string[];
}

/** The custody report: what the check of the record found, in words. `line` is the one sentence the screen shows. */
export interface Custody {
  ok: boolean; entries: number; head: string; first_bad: { seq: number; reason: string } | null;
  bad_blobs: { blob: string; state: string; seq: number }[]; published: PublishedReport; skipped: number; line: string;
  /** Every check of verify that failed, with its lines; empty for a case that passes them all. */
  checks: { id: string; ok: boolean; lines: string[] }[];
}
/** The bundle `approve` would write now, or why there is none. Computed from the ledger; it writes nothing. */
export type Preview =
  | { manifest: { n: number; draft: number; draft_hash: string; marking: Marking; title: string; note: string; files: { name: string; sha256: string; bytes: number }[] }; files: Record<string, string> }
  | { reasons: string[] };

/** One thing in the context the conversational agent would be given: `key` is `<kind>:<id>`; `excerpt` is the first 600 characters of its text. */
export interface PartView { key: string; kind: string; id: string; title: string; chars: number; fixed: boolean; marking: Marking | null; excerpt: string }
/** What the Agent lens shows besides the conversation (which it reads from the entries): computed from the ledger and the registry, and written nowhere. */
export interface AgentView {
  agent: string; profile: string; objective: string | null; model: ModelChoice | null; budget_chars: number | null;
  parts: PartView[]; addable: { key: string; title: string }[];
}

/** What a re-run of a card's query found against the original, row by row: `removed` is in the original only, `added` in the re-run only. Each list is cut at 200 rows (`cut`). Computed from the two recorded results; it writes nothing. */
export interface Difference { original: string; rerun: string; columns: string[]; removed: Json[][]; added: Json[][]; same: number; cut: boolean }
/** A route the finder offers: its hops in order, cheapest route first. */
/** What `/api/routes` answers: the routes offered, and whether the search stopped at its step cap, so that some may be missing. */
export interface RouteList { routes: RouteView[]; stopped_early: boolean }
export interface RouteView {
  weight: number;
  hops: { pivot: string; title: string; source: string; source_title: string; from: string; to: string; free: boolean; weight: number; unit: string; needs_window: boolean; empty_means: EmptyMeans; confirmed: boolean }[];
}

/** Where a triage case stands: the run has not started, waits at a gate, is working, or is done. */
export const QUEUE_STATUSES = ["new", "plan gate", "working", "publish gate", "published", "stopped"] as const;
export type QueueStatus = (typeof QUEUE_STATUSES)[number];
/**
 * One triage case of the queue. `disposition`, `route`, `route_seats` and `seats` only once its note is published (a disposition is not shown before:
 * it is the analyst's proposal until a person signs it); `seats` the seat ids acting as the route's kinds in the org the run bound, null with none;
 * `score` only when the case holds a known answer. Never a truth, a storyline or an answer's text.
 */
export interface QueueRowView {
  case: string; title: string; item: string | null; alert: string | null; opened: string; status: QueueStatus; seeded: boolean;
  disposition: Disposition | null; route: Route | null; route_seats: string[] | null; seats: { kind: string; seats: string[] }[] | null; score: number | null;
  /** Where the case's handoffs stand (made, requested, accepted, declined); written only when it made one. */
  handoff?: "made" | "requested" | "accepted" | "declined";
}
/** The queue's rows, and the class-balanced summary over the scored ones that are not seeded (null when none is scored). */
export interface QueueView { rows: QueueRowView[]; summary: { scored: number; matrix: QueueMatrix; cost: number; score: number | null } | null }

// ---------- the links read ----------
// What the links read gives a case: ids, loops, edge and status only, never a card, a product or a query.
/** The request a case awaits, or has decided: who may decide it, and whether this person may now (the server's own check, with its reason). */
export interface AwaitingView {
  id: string; edge: string; sender: string; requested_by: string | null; seats: string[]; sod: string[];
  status: "requested" | "accepted" | "declined"; note: string | null; decided_by: string | null; simulated: boolean;
  /** Whether the person using this workbench may accept or decline it now; when not, why. */
  may: boolean; why: string | null;
}
/** `held` only when the current run has a publication whose handoffs and triggers are held. */
export interface LinksView { links: LinkRecord[]; awaiting: AwaitingView | null; problems: string[]; held?: string[] }
export { LEFT_OUT_STAYS, SET_CHANGE_NOTE } from "./laneset";
