// What a draft is held to while it is being written (`flow.audit`, `flow.section_caps`). ONE shared module: the assemble stage and its tools refuse by these functions and verify judges the ledger by
// them. Pure and browser safe: no clock, no model, no random draw. Nothing here knows which claims an answer is graded on.

import { SECTIONS } from "./types";
import type { Section } from "./types";

/** The text sections a loop may cap. */
export const CAPPED_SECTIONS: readonly Exclude<Section, "key_findings">[] = SECTIONS.filter((s): s is Exclude<Section, "key_findings"> => s !== "key_findings");
export type SectionCaps = Partial<Record<Exclude<Section, "key_findings">, number>>;
/** The most a cap may be: a section's text is never longer through the tool. */
export const SECTION_CAP_MAX = 4000;

/** Why a section's text is over the loop's cap, with the count and the limit, or null. */
export function capProblem(section: string, text: string, caps: SectionCaps): string | null {
  const cap = Object.hasOwn(caps, section) ? caps[section as keyof SectionCaps] : undefined;
  return cap === undefined || text.length <= cap ? null : `${section} is ${text.length} characters; the most is ${cap}`;
}

/** The claim ids the case's cards hold: the values of every `claim_id` column. */
export function claimIdsOf(cards: Readonly<Record<string, { columns: readonly string[]; rows: readonly (readonly unknown[])[] }>>): Set<string> {
  const out = new Set<string>();
  for (const card of Object.values(cards)) {
    const at = card.columns.indexOf("claim_id");
    if (at < 0) continue;
    for (const row of card.rows) if (typeof row[at] === "string" && row[at] !== "") out.add(row[at] as string);
  }
  return out;
}

/** What is said of the audit a draft needs. */
export const AUDIT_NEEDED = "give claims, a verdict (accepted, rejected or unverified) for each claim id you rely on; unverified is an honest verdict where you cannot tell";

/** Why a draft's claims are no audit of this case, or null. A case whose cards hold no claim id asks for none. */
export function auditProblem(claims: unknown, known: ReadonlySet<string>): string | null {
  if (known.size === 0) return null;
  if (!Array.isArray(claims) || claims.length === 0) return `the draft holds no claim audit: ${AUDIT_NEEDED}`;
  const held = claims.some((c) => typeof c === "object" && c !== null && known.has((c as { claim_id?: unknown }).claim_id as string));
  return held ? null : `none of the claim ids in claims is in a card of this case: ${AUDIT_NEEDED}, with the ids as the cards give them`;
}
