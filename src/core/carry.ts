// What a revision keeps (`flow.revisions: keep`): the parts of the draft before that the new one holds unless it replaces or removes them. ONE shared module: the assemble stage builds the product by it and
// verify rebuilds the same parts from the ledger. Pure and browser safe: no clock, no model, no random draw.
import { statedSections, SOURCES_SECTION, writtenSections } from "./sections";
import type { ProductSection, SectionsDecl } from "./sections";
import { cardRefs } from "./state/cites";
import type { Product } from "./types";

/** The parts only an answer states. A part the answer leaves out is kept; an empty list or matrix removes it. */
export interface AnswerParts { claims?: Product["claims"]; judgments?: Product["judgments"]; hypotheses?: Product["hypotheses"]; matrix?: Product["matrix"] }
export interface Carried extends AnswerParts { sections: ProductSection[] }

/** The named sections of a draft that a model writes (all but the code-built sources). */
const writtenOf = (previous: Product | null, decl: SectionsDecl | null): ProductSection[] => {
  const ids = decl === null ? [] : writtenSections(decl);
  return (previous?.sections ?? []).filter((s) => s.id !== SOURCES_SECTION && ids.includes(s.id));
};

/**
 * The parts of the new draft. `set` are the named sections this pass set (each replaces the one kept; an optional one with no text a reader can see removes it). `hypIds` are the accepted plan's
 * hypotheses: with none, no comparison is kept or taken. A part with nothing in it is left out.
 */
export function carriedParts(previous: Product | null, answer: AnswerParts, set: readonly ProductSection[], decl: SectionsDecl | null, hypIds: readonly string[]): Carried {
  const claims = answer.claims ?? previous?.claims ?? [];
  const judgments = answer.judgments ?? previous?.judgments ?? [];
  const hypotheses = hypIds.length === 0 ? undefined : answer.hypotheses ?? previous?.hypotheses;
  const matrix = hypotheses === undefined ? undefined : answer.matrix ?? previous?.matrix;
  const kept = writtenOf(previous, decl);
  const sections = (decl === null ? [] : writtenSections(decl)).flatMap((id) => {
    const s = set.find((x) => x.id === id) ?? kept.find((x) => x.id === id);
    return s === undefined ? [] : [{ id: s.id, text: s.text, cites: [...s.cites] }];
  });
  return {
    ...(claims.length === 0 ? {} : { claims: claims.map((c) => ({ claim_id: c.claim_id, verdict: c.verdict })) }),
    ...(judgments.length === 0 ? {} : { judgments: judgments.map((j) => ({ topic: j.topic, likelihood: j.likelihood })) }),
    ...(hypotheses === undefined ? {} : { hypotheses: hypotheses.map((h) => ({ id: h.id, verdict: h.verdict, finding_ids: [...h.finding_ids], cites: [...h.cites] })) }),
    ...(matrix === undefined || Object.keys(matrix).length === 0 ? {} : { matrix: Object.fromEntries(Object.entries(matrix).map(([id, row]) => [id, { ...row }])) }),
    sections: decl === null ? [] : statedSections(decl, sections),
  };
}

/** The kept named sections that cite or name a card no longer live: not kept silently, each is to be set again (or, when optional, removed). */
export function staleSections(previous: Product | null, decl: SectionsDecl | null, live: (id: string) => boolean): { id: string; cards: string[] }[] {
  return writtenOf(previous, decl).flatMap((s) => {
    const gone = [...new Set([...s.cites, ...cardRefs(s.text)])].filter((c) => !live(c));
    return gone.length === 0 ? [] : [{ id: s.id, cards: gone }];
  });
}
