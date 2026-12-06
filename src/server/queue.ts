// The triage queue (slice 18): one row per triage case of the loaded ones, read from each case's own ledger. A row says where the case stands and,
// once its note is published, what the note disposed and where it routed (and the seats acting as the route's kinds in the org the run bound); and,
// once the person has set a known answer, its score, scored in code. The summary is the class-balanced queue score. The read never holds an answer's
// parts, claims or text, a truth path or a storyline: a score and the matrix of what was answered against what was known are all it says of them.
import { CaseRefused } from "../core/workbench";
import { parseJson } from "../core/canonical";
import type { Org } from "../core/org";
import { costOf, producedOf } from "../core/parts";
import { queueScore } from "../core/queue";
import type { QueueRow } from "../core/queue";
import { scoreOutput } from "../core/score";
import type { CaseSession } from "../core/session";
import { latestDraft } from "../core/state";
import { isQueueLoop } from "../pipeline/loops";
import type { LoopCatalog } from "../pipeline/loops";
import type { AnswerCopy, ProbeOutput } from "../core/state/improve";
import { kindOf } from "../core/envelope";
import type { QueueRowView, QueueStatus, QueueView } from "../core/wire";
import type { CaseHub } from "./hub";
import type { Workbench } from "../core/workbench";

/** Whether a case's loop is one of the queue's: what its manifest says (isQueueLoop), or for a loop not loaded here what its name did. */
export const queuedBy = (loops: LoopCatalog | undefined) => (id: string | null): boolean =>
  id !== null && isQueueLoop(loops?.list().find((x) => x.id === id)?.manifest ?? { id });
const ITEM = /alert group (q-\d{8}-\d{4}) /;
const SEEDED = /^seeded synthetic task, seed /;

/** The org the case's run bound, read from the case itself (never the configuration's); null with none. */
function orgOf(session: CaseSession): Org | null {
  const bound = session.state.org.bound;
  if (bound === null) return null;
  const parsed = parseJson(session.blobs.text(bound.blob.blob));
  return parsed === null ? null : (parsed.value as unknown as Org);
}

function statusOf(session: CaseSession): QueueStatus {
  const { run, published } = session.state;
  if (published.length > 0) return "published";
  if (run.status === "finished") return run.outcome === "stopped" ? "stopped" : "working";
  if (run.status === "waiting") return run.waiting === "plan" ? "plan gate" : run.waiting === "publish" ? "publish gate" : "working";
  return run.status === "none" ? "new" : "working";
}

/** Where a case's handoffs stand, the one that most needs a person first; null when it made none. */
function handoffOf(session: CaseSession): QueueRowView["handoff"] | null {
  const made = Object.values(session.state.handoffs?.made ?? {});
  if (made.length === 0) return null;
  const word = (m: (typeof made)[number]): NonNullable<QueueRowView["handoff"]> => (m.status === "accepted" || m.status === "declined" ? m.status : m.edge === "request" || m.edge === "escalate" ? "requested" : "made");
  const words = made.map(word);
  return (["requested", "declined", "accepted", "made"] as const).find((w) => words.includes(w)) ?? null;
}

/** One triage case as the queue reads it: its row, and (when its known answer holds a cost part and it is scored) what the summary counts. */
export interface QueueCase { row: QueueRowView; counted: QueueRow | null }

/**
 * The queue's reading of one case: null when it is no row (an improve case, a probe child, a case of another loop whose latest draft is no triage
 * note). A published triage note shows its disposition, route and seats; a known answer on it gives the score, scored in code from the answer alone.
 */
export function queueCaseOf(session: CaseSession, created_ts: string, scale: readonly string[] | null, queued = queuedBy(undefined)): QueueCase | null {
  const state = session.state;
  // an improve case and a probe child are never rows
  if (state.improve.request !== null || state.improve.probe_of !== null || state.meta === null) return null;
  const draft = latestDraft(state);
  const isTn = draft !== null && kindOf(draft.product) === "triage-note";
  if (!queued(state.loop.id) && !isTn) return null;
  const item = ITEM.exec(state.meta.asked)?.[1] ?? null;
  const seeded = SEEDED.test(state.meta.why);
  const base: QueueRowView = {
    case: session.id, title: state.meta.title, item, alert: state.meta.starting.find((o) => o.type === "alert")?.value ?? null, opened: created_ts,
    status: statusOf(session), seeded, disposition: null, route: null, route_seats: null, seats: null, score: null,
  };
  const handoff = handoffOf(session);
  if (handoff !== null) base.handoff = handoff;
  const last = state.published[state.published.length - 1];
  const note = last === undefined ? undefined : state.drafts.find((d) => d.hash === last.draft_hash);
  if (last === undefined || note === undefined || kindOf(note.product) !== "triage-note") return { row: base, counted: null };
  const product = note.product;
  const org = orgOf(session);
  const kinds = product.route_seats ?? [];
  const row: QueueRowView = {
    ...base, disposition: product.disposition ?? null, route: product.route ?? null, route_seats: [...kinds],
    seats: org === null ? null : kinds.map((kind) => ({ kind, seats: org.seats.filter((x) => x.acts_as.includes(kind)).map((x) => x.id) })),
  };
  const known = state.answers[String(last.n)];
  if (known === undefined) return { row, counted: null };
  const answer: AnswerCopy = { task: session.id, seq: known.seq, hash: known.hash, text: known.text, findings: known.findings, marking: known.marking, ...(known.parts === undefined ? {} : { parts: known.parts, claims_weight: known.claims_weight! }) };
  const output: ProbeOutput = { format: 1, outcome: "drafted", reason: "", draft_hash: note.hash, product, stats: { lookups: 0, tokens: 0, model_calls: 0, stages: [] } };
  const score = scoreOutput({ probe: session.id, candidate: "queue", task: session.id }, output, answer, scale ?? []).score;
  row.score = score;
  const cost = known.parts?.find((p) => p.scorer === "cost");
  if (cost === undefined || cost.scorer !== "cost") return { row, counted: null };
  const said = producedOf("disposition", product);
  return { row, counted: { case: session.id, item, seeded, truth: cost.truth, answered: said !== null && said.kind === "label" ? (said.value as QueueRow["answered"]) : null, score, cost: costOf(cost, product) } };
}

/** The summary over the cases that count and are not seeded; null when none does. */
export function queueSummary(cases: readonly QueueCase[]): QueueView["summary"] {
  const counted = cases.flatMap((c) => (c.counted === null ? [] : [c.counted]));
  return counted.some((r) => !r.seeded) ? queueScore(counted) : null;
}

/** The rows of the queue, oldest first, and the summary, from the loaded cases (a case in the store is not read). */
export function queueView(wb: Workbench, hub: CaseHub, scale: readonly string[] | null, loops?: LoopCatalog): QueueView {
  const queued = queuedBy(loops);
  const cases: QueueCase[] = [];
  for (const c of wb.listCases()) {
    let session: ReturnType<CaseHub["read"]>;
    try {
      session = hub.read(c.id);
    } catch (error) {
      // being unloaded: it is leaving the queue, and the rest of the queue is still there to answer
      if (error instanceof CaseRefused) continue;
      throw error;
    }
    const made = queueCaseOf(session, c.created_ts, scale, queued);
    if (made !== null) cases.push(made);
  }
  const rows = cases.map((c) => c.row).sort((a, b) => (a.opened < b.opened ? -1 : a.opened > b.opened ? 1 : a.case.length - b.case.length || (a.case < b.case ? -1 : 1)));
  return { rows, summary: queueSummary(cases) };
}
