// What code finds in the senior analyst's draft (CTI flow, task 4): the hypothesis comparison, the ACH matrix and the cards cited without being read. ONE shared module: the opt-in checks are given these findings (their scripts only report them)
// and verify recomputes them from the same ledger. Pure: no clock, no model, no random draw.
import { hypothesisIds, productHypothesesProblem } from "./hypotheses";
import type { CaseState } from "./state";
import type { Draft, Entry, Product } from "./types";

export interface SeniorFacts { hypotheses: string[]; ach: string[]; unread: string[] }

/**
 * The ACH matrix in code. Per compared hypothesis, the cells marked inconsistent are counted. A `supported` verdict on the one with strictly the most (and at least one) needs `alternatives` to say why, naming it by its id as a
 * whole word (alternatives is a required section, so merely not empty would never bind). A cell may weigh only a card a finding or a hypothesis cites.
 */
export function achProblems(product: Product): string[] {
  const hyps = product.hypotheses ?? [];
  const matrix = product.matrix;
  if (matrix === undefined || hyps.length === 0) return [];
  const out: string[] = [];
  const count = (id: string): number => Object.values(Object.hasOwn(matrix, id) ? matrix[id]! : {}).filter((c) => c === "inconsistent").length;
  const most = Math.max(...hyps.map((h) => count(h.id)));
  const top = hyps.filter((h) => count(h.id) === most);
  if (most > 0 && top.length === 1 && top[0]!.verdict === "supported" && !new RegExp(`(?<![A-Za-z0-9])${top[0]!.id}(?![A-Za-z0-9])`).test(product.alternatives)) {
    out.push(`the matrix counts ${most} inconsistent ${most === 1 ? "card" : "cards"} against ${top[0]!.id}, the most of any hypothesis, and it is marked supported: say why under alternatives, naming ${top[0]!.id}`);
  }
  const cited = new Set([...product.key_findings.flatMap((f) => f.cites), ...hyps.flatMap((h) => h.cites)]);
  for (const card of new Set(Object.values(matrix).flatMap((row) => Object.keys(row)))) {
    if (!cited.has(card)) out.push(`the matrix weighs ${card}, which no finding or hypothesis of this draft cites`);
  }
  return out;
}

/** The finding ids a person has overruled as of `before` (code puts their values and cards in place, so the analyst need not have read them). */
function overruled(entries: readonly Entry[], before: number): Set<string> {
  const out = new Set<string>();
  for (const e of entries) {
    if (e.seq >= before || e.type !== "finding.overruled") continue;
    const p = e.payload;
    if (p.likelihood === null && p.confidence === null && p.stays === null) out.delete(p.finding); else out.add(p.finding);
  }
  return out;
}

/**
 * Each card the draft `draftHash` cites that was neither in a model request's pack in full nor read with read_card (a call that succeeded) in the pass of the analyst's stage that wrote it. A digest line is no reading. A revision code
 * wrote (form exceptions) answers from the analyst's pass behind it; a draft a person wrote is not held to it.
 */
export function unreadCited(entries: readonly Entry[], draftHash: string): string[] {
  const drafts = entries.filter((e): e is Extract<Entry, { type: "draft.revised" }> => e.type === "draft.revised");
  let at = -1;
  for (let i = drafts.length - 1; i >= 0; i--) if (drafts[i]!.payload.draft.hash === draftHash) { at = i; break; }
  if (at < 0) return [];
  const draft = drafts[at]!.payload.draft;
  let k = at;
  while (k >= 0 && drafts[k]!.actor.kind === "system") k--;
  const wrote = k < 0 ? null : drafts[k]!;
  if (wrote === null || wrote.actor.kind !== "agent") return [];
  const stage = wrote.stage ?? wrote.actor.stage;
  const start = entries.reduce((n, e) => (e.type === "stage.started" && e.payload.stage === stage && e.seq < wrote.seq ? e.seq : n), 0);
  const pass = entries.filter((e) => e.seq > start && e.seq < wrote.seq && e.stage === stage);
  const seen = new Set<string>();
  const ok = new Set(pass.flatMap((e) => (e.type === "tool.returned" && e.payload.ok ? [e.payload.call] : [])));
  for (const e of pass) {
    if (e.type === "model.request") for (const item of e.payload.pack) { if (item.kind === "card") seen.add(item.id); }
    else if (e.type === "tool.called" && e.payload.tool === "read_card" && ok.has(e.payload.call)) {
      const card = (e.payload.args as { card?: unknown } | null)?.card;
      if (typeof card === "string") seen.add(card);
    }
  }
  const product = draft.product;
  const held = overruled(entries, wrote.seq);
  const free = product.key_findings.filter((f) => !held.has(f.id)).flatMap((f) => f.cites);
  const placed = new Set(product.key_findings.filter((f) => held.has(f.id)).flatMap((f) => f.cites).filter((c) => !free.includes(c)));
  const cited = new Set([...(draft.cited ?? []), ...product.key_findings.flatMap((f) => f.cites)]);
  return [...cited].filter((c) => !seen.has(c) && !placed.has(c)).sort().map((c) => `cited but not read: ${c} was in neither the pack in full nor read with read_card in this pass`);
}

/** All three, for one draft, against the case as it stands: the accepted plan's hypotheses and the case's live cards. */
export function seniorFacts(state: Readonly<CaseState>, entries: readonly Entry[], draft: Pick<Draft, "hash" | "product">): SeniorFacts {
  const ids = state.plan.status === "accepted" && state.plan.current !== null ? hypothesisIds(state.plan.current) : null;
  const hyp = productHypothesesProblem(draft.product as unknown as Record<string, unknown>, {
    ids, card: (id) => (Object.hasOwn(state.cards, id) ? { live: state.cards[id]!.place !== "discarded" } : null),
  });
  return { hypotheses: hyp === null ? [] : [hyp], ach: achProblems(draft.product), unread: unreadCited(entries, draft.hash) };
}
