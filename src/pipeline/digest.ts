// The senior analyst's pack by reference (CTI flow, task 2, `flow.pack: digest`). One code-made line per live card (no model call, no model-written text: the id, the source's id, the row count, the
// coverage kind, the types of the values extracted, how it was derived and which sub-goals and hypotheses it bears on), then the full text of only the cards worth it: those the previous draft cited and
// those bearing on an open hypothesis. The model reads any other with read_card. Order is priority, not recency, so the oldest card is never the one that silently falls out. Pure but for packPart.
import type { CaseState, CardState } from "../core/state";
import { latestDraft } from "../core/state";
import type { Marking } from "../core/types";
import { citedOf } from "../agents/draft";
import { packPart } from "../agents/context";
import type { PackPart } from "../agents/context";
import { tooStrict } from "../agents/pack";
import type { Registry } from "../modules/registry";

/** A digest line is shorter than this. */
export const DIGEST_LINE_MAX = 300;
const SOURCE_MAX = 60;
const TYPES_MAX = 8;
const BEARS_MAX = 12;

const listed = (xs: readonly string[], max: number): string => (xs.length === 0 ? "-" : xs.length <= max ? xs.join(", ") : `${xs.slice(0, max).join(", ")} +${xs.length - max}`);

/** flow.drafting batch: the most characters of card text added in full beside the chosen cards. */
export const BATCH_CARD_CHARS = 60_000;

/** flow.drafting batch: the full text of every live card the digest did not choose, so none needs a read turn; none of them when together they are too long (the assembled pack's own budget still binds). */
export function restParts(state: Readonly<CaseState>, registry: Registry): PackPart[] {
  const chosen = new Set(chosenCards(state));
  const parts = Object.values(state.cards).filter((c) => c.place !== "discarded" && !chosen.has(c.id)).sort((a, b) => a.created_seq - b.created_seq).map((c) => packPart({ card: c, registry }));
  return parts.reduce((n, p) => n + p.text.length, 0) > BATCH_CARD_CHARS ? [] : parts;
}

/** The card's line: only what code holds of it. `bears` are the sub-goal and hypothesis ids it bears on. */
export function digestLine(card: Pick<CardState, "id" | "source" | "row_count" | "coverage" | "extracted" | "derived">, bears: readonly string[]): string {
  const source = card.source === null ? "none" : card.source.slice(0, SOURCE_MAX);
  const coverage = card.coverage === null ? "unknown" : card.coverage.kind;
  const types = [...new Set((card.extracted ?? []).map((x) => x.type))].sort();
  const line = `${card.id} | source: ${source} | rows: ${card.row_count} | coverage: ${coverage} | values: ${listed(types, TYPES_MAX)} | derived-by: ${card.derived?.by ?? "-"} | bears-on: ${listed(bears, BEARS_MAX)}`;
  return line.length < DIGEST_LINE_MAX ? line : line.slice(0, DIGEST_LINE_MAX - 1);
}

/** The line of a card the stage's pack limit forbids: its id and its marking, nothing of what it holds. */
export const withheldLine = (card: Pick<CardState, "id" | "marking">): string => `${card.id} | marking: ${card.marking} | detail withheld by this stage's pack limit`;

/** For each card, the sub-goals it was made for and the hypotheses those sub-goals test (sub-goal ids sorted, then hypothesis ids sorted); a card that bears on none is not in the map. */
export function bearsOn(state: Readonly<CaseState>): Map<string, string[]> {
  const plan = state.plan.current;
  const out = new Map<string, string[]>();
  if (plan === null) return out;
  const goals = new Map<string, Set<string>>();
  const note = (card: string, goal: string): void => {
    if (!Object.hasOwn(state.cards, card)) return;
    if (!goals.has(card)) goals.set(card, new Set());
    goals.get(card)!.add(goal);
  };
  for (const step of plan.steps) {
    const made = Object.hasOwn(state.plan.steps, step.id) ? state.plan.steps[step.id]!.cards : [];
    for (const c of made) note(c, step.subgoal);
  }
  for (const c of Object.values(state.cards)) if (c.subgoal !== null && plan.subgoals.some((g) => g.id === c.subgoal)) note(c.id, c.subgoal);
  for (const [card, set] of goals) {
    const ids = [...set].sort();
    const hyps = [...new Set(ids.flatMap((g) => plan.subgoals.find((x) => x.id === g)?.tests ?? []))].sort();
    out.set(card, [...ids, ...hyps]);
  }
  return out;
}

/** The hypotheses of the plan the previous draft has not settled: those it does not compare, or compares as open. Every hypothesis is open before there is a draft. */
function openHypotheses(state: Readonly<CaseState>): Set<string> {
  const held = state.plan.current?.hypotheses ?? [];
  const draft = latestDraft(state);
  const settled = new Set((draft?.product.hypotheses ?? []).filter((h) => h.verdict !== "open").map((h) => h.id));
  return new Set(held.map((h) => h.id).filter((id) => !settled.has(id)));
}

/** The cards whose full text the pack carries: those the previous draft cited, then those bearing on an open hypothesis (card order); live cards only, each once. */
export function chosenCards(state: Readonly<CaseState>): string[] {
  const live = (id: string): boolean => Object.hasOwn(state.cards, id) && state.cards[id]!.place !== "discarded";
  const draft = latestDraft(state);
  const cited = draft === null ? [] : citedOf(draft).filter(live);
  const open = openHypotheses(state);
  const bears = bearsOn(state);
  const bearing = Object.values(state.cards).filter((c) => live(c.id) && (bears.get(c.id) ?? []).some((b) => open.has(b))).sort((a, b) => a.created_seq - b.created_seq).map((c) => c.id);
  return [...new Set([...cited, ...bearing])];
}

/**
 * The parts for the live cards: a digest line for every one (the chosen first, then card order), then the chosen cards in full. A line is its own part, as strict as its card, so the stage's pack limit
 * holds it as it holds the card; a card the limit forbids has a line of its id and marking only, and its full text is left out by the limit as it would be.
 */
export function digestParts(state: Readonly<CaseState>, opts: { registry: Registry; max_marking: Marking | null }): PackPart[] {
  const live = Object.values(state.cards).filter((c) => c.place !== "discarded").sort((a, b) => a.created_seq - b.created_seq);
  const chosen = chosenCards(state);
  const bears = bearsOn(state);
  const ordered = [...chosen.map((id) => state.cards[id]!), ...live.filter((c) => !chosen.includes(c.id))];
  const lines: PackPart[] = ordered.map((c) => (tooStrict(c.marking, opts.max_marking)
    ? { kind: "digest", id: `digest-${c.id}`, title: `Digest ${c.id}`, text: withheldLine(c), marking: null, fixed: false }
    : { kind: "digest", id: `digest-${c.id}`, title: `Digest ${c.id}`, text: digestLine(c, bears.get(c.id) ?? []), marking: c.marking, fixed: false }));
  return [...lines, ...chosen.map((id) => packPart({ card: state.cards[id]!, registry: opts.registry }))];
}
