// The triage queue (slice 18): one row per triage case of the loaded ones, read from each case's own ledger. A row says where the case stands and,
// once its note is published, what the note disposed and where it routed (and the seats acting as the route's kinds in the org the run bound); and,
// once the person has set a known answer, its score, scored in code. The summary is the class-balanced queue score. The read never holds an answer's
// parts, claims or text, a truth path or a storyline: a score and the matrix of what was answered against what was known are all it says of them.
import { parseJson } from "../core/canonical";
import type { Org } from "../core/org";
import { costOf, producedOf } from "../core/parts";
import { queueScore } from "../core/queue";
import type { QueueRow } from "../core/queue";
import { scoreOutput } from "../core/score";
import type { CaseSession } from "../core/session";
import { latestDraft } from "../core/state";
import type { AnswerCopy, ProbeOutput } from "../core/state/improve";
import { kindOf } from "../core/envelope";
import type { QueueRowView, QueueStatus, QueueView } from "../core/wire";
import type { CaseHub } from "./hub";
import type { Workbench } from "../core/workbench";

/** The loop whose cases are the queue's (slice 18, the stack layout's overlay). */
export const TRIAGE_LOOP = "intake-triage";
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

/** The rows of the queue, and the summary over the scored ones, from the loaded cases (a case that is in the store is not read). */
export function queueView(wb: Workbench, hub: CaseHub, scale: readonly string[] | null): QueueView {
  const rows: QueueRowView[] = [];
  const counted: QueueRow[] = [];
  for (const c of wb.listCases()) {
    const session = hub.read(c.id);
    const state = session.state;
    // an improve case and a probe child are never rows
    if (state.improve.request !== null || state.improve.probe_of !== null || state.meta === null) continue;
    const draft = latestDraft(state);
    const isTn = draft !== null && kindOf(draft.product) === "triage-note";
    if (state.loop.id !== TRIAGE_LOOP && !isTn) continue;
    const status = statusOf(session);
    const item = ITEM.exec(state.meta.asked)?.[1] ?? null;
    const seeded = SEEDED.test(state.meta.why);
    const base: QueueRowView = {
      case: c.id, title: state.meta.title, item, alert: state.meta.starting.find((o) => o.type === "alert")?.value ?? null, opened: c.created_ts, status, seeded,
      disposition: null, route: null, route_seats: null, seats: null, score: null,
    };
    const last = state.published[state.published.length - 1];
    const note = last === undefined ? undefined : state.drafts.find((d) => d.hash === last.draft_hash);
    if (last === undefined || note === undefined || kindOf(note.product) !== "triage-note") { rows.push(base); continue; }
    const product = note.product;
    const org = orgOf(session);
    const kinds = product.route_seats ?? [];
    const row: QueueRowView = {
      ...base, disposition: product.disposition ?? null, route: product.route ?? null, route_seats: [...kinds],
      seats: org === null ? null : kinds.map((kind) => ({ kind, seats: org.seats.filter((x) => x.acts_as.includes(kind)).map((x) => x.id) })),
    };
    const known = state.answers[String(last.n)];
    if (known !== undefined) {
      const answer: AnswerCopy = { task: c.id, seq: known.seq, hash: known.hash, text: known.text, findings: known.findings, marking: known.marking, ...(known.parts === undefined ? {} : { parts: known.parts, claims_weight: known.claims_weight! }) };
      const output: ProbeOutput = {
        format: 1, outcome: "drafted", reason: "", draft_hash: note.hash, product,
        stats: { lookups: 0, tokens: 0, model_calls: 0, stages: [] },
      };
      const score = scoreOutput({ probe: c.id, candidate: "queue", task: c.id }, output, answer, scale ?? []).score;
      row.score = score;
      const cost = known.parts?.find((p) => p.scorer === "cost");
      if (cost !== undefined && cost.scorer === "cost") {
        const said = producedOf("disposition", product);
        counted.push({ case: c.id, item, seeded, truth: cost.truth, answered: said !== null && said.kind === "label" ? (said.value as QueueRow["answered"]) : null, score, cost: costOf(cost, product) });
      }
    }
    rows.push(row);
  }
  rows.sort((a, b) => (a.opened < b.opened ? -1 : a.opened > b.opened ? 1 : a.case.length - b.case.length || (a.case < b.case ? -1 : 1)));
  const summary = queueScore(counted);
  return { rows, summary: counted.some((r) => !r.seeded) ? summary : null };
}
