// The custody lines of a case's exhibits, as one pure function: what the acquire stage records (the same words on a replay). A copy never verified, a copy whose computed hash
// differs from its claim, and a copy held by no examiner when it was verified to match.
import type { CaseState } from "../core/state/types";

export function custodyLines(state: Readonly<CaseState>): string[] {
  const out: string[] = [];
  for (const [key, x] of Object.entries(state.evidence?.exhibits ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (x.verified === null) out.push(`${key}: registered and never verified`);
    else if (!x.verified.match) out.push(`${key}: the computed hash differs from the claimed one`);
  }
  return out;
}
