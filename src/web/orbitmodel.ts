// What the Orbit view and its list on the left read: ONE derived reading of the case, made from the same helpers the lanes view uses
// (orderIncoming, knownValues, shownQuestions, graphOf, stageMark), never a second copy of the cards. Pure: no DOM.
import { latestDraft } from "../core/state";
import type { CardState, CaseState, ProposalState, QuestionState } from "../core/state";
import { graphOf } from "../core/state/graph";
import { valueKey } from "../core/state/observed";
import type { Observable } from "../core/types";
import type { NodeKind } from "./explain";
import { LEFT_OUT_STAYS } from "../core/wire";
import { cardStatus, cellText, setMarkOf, knownValues, orderIncoming, stageMark } from "./derive";
import type { CardStatus, IncomingView, StageMark } from "./derive";
import { shownQuestions } from "./views/questions";

/** The key of a left-out set lane's slot. */
export const LEFT_OUT_PREFIX = "leftout:";

/** The most distinct typed values the orbit fans out of one card. */
export const VALUES_MAX = 8;

export interface ValueModel { key: string; type: string; value: string; known: boolean }
export interface CardModel {
  id: string; title: string; place: CardState["place"]; lane: string | null; pinned: boolean; status: CardStatus; madeBy: CardState["made_by"]; source: string | null; ts: string;
  /** Every typed value of the card's preview rows, in order of appearance (at most VALUES_MAX). */
  values: ValueModel[]; moreValues: number;
}
export interface HypModel { id: string; statement: string; supports: string; refutes: string; result: "supported" | "refuted" | "open" | null }
/** `set`: the title of the lane set the lane came from (its mark reads "from <set> set"); null for a lane that did not come from one. */
export interface LaneModel { id: string; title: string; target: boolean; cards: string[]; hyps: HypModel[]; set: string | null }
/** A set lane the plan left out: shown as a dimmed slot for the life of the case (LEFT_OUT_STAYS). Not a lane: it has no id in the ledger until a person adds one. */
export interface LeftOutModel { key: string; lane: string; title: string; why: string; set: string }
export interface StageModel { id: string; title: string; mark: StageMark }
export interface ProposalModel { id: string; title: string; kind: ProposalState["kind"]; by: string; why: string }
export interface OrbitModel {
  id: string; title: string; marking: string; asked: string;
  stages: StageModel[]; current: string | null; runStatus: CaseState["run"]["status"];
  target: string | null;
  lanes: LaneModel[];
  leftOut: LeftOutModel[];
  /** Incoming in the order the person's sort gives (orderIncoming, flattened). */
  incoming: string[];
  discarded: number;
  cards: Map<string, CardModel>;
  proposals: ProposalModel[];
  questions: QuestionState[];
  /** The edges graphOf() draws, as the card each one grew from: `card` was made by a pivot that ran on the value `from`. */
  links: { card: string; from: string }[];
  /** For a value's key, the cards (kept or incoming) whose rows hold it. */
  holders: Map<string, string[]>;
}

/** The typed values of a card's preview rows, distinct, in order, at most `max`; `more` counts those left out. */
export function valuesOf(c: Pick<CardState, "rows" | "column_types">, known: ReadonlySet<string>, max = VALUES_MAX): { values: ValueModel[]; more: number } {
  const out: ValueModel[] = [];
  const seen = new Set<string>();
  let more = 0;
  for (const row of c.rows) {
    c.column_types.forEach((type, col) => {
      if (type === null || type === undefined) return;
      const value = cellText(row[col]);
      const key = valueKey(type, value);
      if (value === "" || seen.has(key)) return;
      seen.add(key);
      if (out.length >= max) { more++; return; }
      out.push({ key, type, value, known: known.has(key) });
    });
  }
  return { values: out, more };
}

/** The values a card's Pivot panel starts from: the same list, as observables. */
export const observables = (values: readonly ValueModel[]): Observable[] => values.map((v) => ({ type: v.type, value: v.value }));

/** The plan's hypotheses a lane carries: the ones its sub-goal says it tests. Each result is the latest draft's own verdict, read, never set here. */
function hypsOf(state: CaseState, subgoal: string | null): HypModel[] {
  const plan = state.plan.current;
  if (plan === null || subgoal === null) return [];
  const tests = plan.subgoals.find((g) => g.id === subgoal)?.tests ?? [];
  const verdicts = latestDraft(state)?.product.hypotheses ?? [];
  return (plan.hypotheses ?? []).filter((h) => tests.includes(h.id)).map((h) => ({
    id: h.id, statement: h.statement, supports: h.would_confirm, refutes: h.would_refute, result: verdicts.find((v) => v.id === h.id)?.verdict ?? null,
  }));
}

export function modelOf(state: CaseState, incomingView: IncomingView): OrbitModel {
  const known = knownValues(state);
  const cards = new Map<string, CardModel>();
  const holders = new Map<string, string[]>();
  for (const c of Object.values(state.cards)) {
    if (c.place === "discarded") continue;
    const { values, more } = valuesOf(c, known);
    cards.set(c.id, { id: c.id, title: c.title, place: c.place, lane: c.lane, pinned: c.pinned, status: cardStatus(c), madeBy: c.made_by, source: c.source, ts: c.created_ts, values, moreValues: more });
    for (const v of values) { const l = holders.get(v.key); if (l === undefined) holders.set(v.key, [c.id]); else l.push(c.id); }
  }
  const incoming = orderIncoming(state, incomingView).flatMap((g) => g.cards).filter((id) => cards.has(id));
  const lanes: LaneModel[] = state.lanes.map((l) => ({ id: l.id, title: l.title, target: state.target === l.id, cards: l.cards.filter((id) => cards.has(id)), hyps: hypsOf(state, l.subgoal), set: setMarkOf(state, l.subgoal) }));
  const set = state.plan.current?.laneset;
  const leftOut: LeftOutModel[] = !LEFT_OUT_STAYS || set === undefined ? [] : set.left_out.map((x) => ({ key: `${LEFT_OUT_PREFIX}${x.lane}`, lane: x.lane, title: x.title, why: x.why, set: set.title }));
  const links = graphOf(state).edges.flatMap((e) => e.via.map((v) => ({ card: v.card, from: e.from })));
  const seenLink = new Set<string>();
  const proposals = Object.values(state.proposals).filter((p) => p.status === "open").sort((a, b) => a.seq - b.seq)
    .map((p): ProposalModel => ({ id: p.id, title: p.title, kind: p.kind, by: p.by, why: p.kind === "costly_query" ? p.why : p.kind === "technique_tag" ? p.why : `Proposed text for the ${p.section} section` }));
  return {
    id: state.meta?.id ?? "", title: state.meta?.title ?? "", marking: state.meta?.marking ?? "", asked: state.meta?.asked ?? "",
    stages: state.run.stages.map((s) => ({ id: s.id, title: s.title, mark: stageMark(state, s) })), current: state.run.current, runStatus: state.run.status,
    target: state.target, lanes, leftOut, incoming, discarded: state.discarded.length, cards, proposals,
    questions: shownQuestions(state).filter((q) => q.answer === null),
    links: links.filter((l) => { const k = `${l.card}>${l.from}`; if (seenLink.has(k)) return false; seenLink.add(k); return true; }),
    holders,
  };
}

/** What a selection key names: a lane, a card, a value of a card ("c3:1" is its second value), a proposal, a question, or one of the orbit's own nodes. Null when nothing here has that key. */
export function kindOf(m: OrbitModel, key: string): NodeKind | null {
  if (key === "hub") return "hub";
  if (key === "newlane") return "newlane";
  if (m.leftOut.some((x) => x.key === key)) return "leftout";
  if (key === "more:lanes") return "morelanes";
  if (key === "more:incoming") return "more";
  if (key.startsWith("more:lane:")) return m.lanes.some((l) => l.id === key.slice("more:lane:".length)) ? "morecards" : null;
  if (m.lanes.some((l) => l.id === key)) return "lane";
  const c = m.cards.get(key);
  if (c !== undefined) return c.place === "incoming" ? "incoming" : "card";
  if (m.proposals.some((p) => p.id === key)) return "prop";
  if (m.questions.some((q) => q.id === key)) return "question";
  return valueOf(m, key) === null ? null : "value";
}
/** The value a key names ("<card>:<index>"), with its card. */
export function valueOf(m: OrbitModel, key: string): { card: CardModel; value: ValueModel } | null {
  const at = key.lastIndexOf(":");
  if (at < 0) return null;
  const card = m.cards.get(key.slice(0, at));
  const value = card?.values[Number(key.slice(at + 1))];
  return card === undefined || value === undefined ? null : { card, value };
}
