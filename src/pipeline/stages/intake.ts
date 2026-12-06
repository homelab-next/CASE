// The intake stage: code only, no model. It registers, from the register's rows the case read (the stage's `intake.register` lookup), every copy of an exhibit, then verifies each copy from the host's artifact rows its
// own lookup holds (`intake.rows`; PATH's exhibitHash), all as the system, never as a person or a persona. Then it WAITS, signing nothing: each copy that verified to match is moved to an examiner seat by a two-person transfer (the
// giver's and the receiver's sign-offs, src/pipeline/evidence.ts transferExhibit, a person's command). A copy whose computed hash differs is recorded `match: false` and is not waited for: it may not be cited.
import type { Json } from "../../core/canonical";
import { EXAMINER_SEATS, EXHIBIT_ID } from "../../core/evidence";
import { exhibitKey } from "../../core/state/evidence";
import type { Actor } from "../../core/types";
import type { StageEnd, StageEnv } from "../engine";
import { intakeLookups } from "../manifests";
import { registerExhibit, verifyExhibit } from "../evidence";

const ENGINE: Actor = { kind: "system", id: "engine" };
const rowsOf = (card: { columns: string[]; rows: Json[][] }): Record<string, Json>[] => card.rows.map((r) => Object.fromEntries(card.columns.map((c, i) => [c, r[i]!])));
const byId = (a: string, b: string): number => (a.length - b.length) || (a < b ? -1 : a > b ? 1 : 0);

export async function intakeRunner(env: StageEnv): Promise<StageEnd> {
  const { session, stage } = env;
  const state = session.state;
  const looked = (pivot: string): string[] => Object.values(state.queries).filter((q) => q.pivot === pivot && q.status === "done" && q.card !== null).map((q) => q.card as string).sort(byId);
  const lookups = intakeLookups(stage);
  const registers = looked(lookups.register);
  if (registers.length === 0) return { kind: "stalled", reason: `${stage.title}: no lookup of ${lookups.register} has a card: the register's rows are what an exhibit is registered from` };
  for (const card of registers) {
    for (const row of rowsOf(state.cards[card]!)) {
      // exact: the id is the canonical string and the copy number the integer itself (no String(), no Number() coercion); anything else is a row the stage names and stops at
      if (!(typeof row.exhibit_id === "string" && EXHIBIT_ID.test(row.exhibit_id) && Number.isSafeInteger(row.copy_no))) return { kind: "stalled", reason: `${stage.title}: a register row names the exhibit ${JSON.stringify(row.exhibit_id)} copy ${JSON.stringify(row.copy_no)}, which is not a canonical id (EX- and four digits) with a whole copy number` };
      const exhibit = row.exhibit_id, copy = row.copy_no as number;
      if (Object.hasOwn(session.state.evidence?.exhibits ?? {}, exhibitKey(exhibit, copy))) continue;
      try { registerExhibit(session, { actor: ENGINE, card, exhibit, copy }); } catch (e) { return { kind: "stalled", reason: `${stage.title}: ${exhibit} copy ${copy} cannot be registered: ${e instanceof Error ? e.message : String(e)}` }; }
    }
  }
  // each copy is verified from the rows of a lookup of its own host: copy k reads the k-th such card (or the last there is)
  const rows = looked(lookups.rows);
  for (const x of Object.values(session.state.evidence?.exhibits ?? {}).sort((a, b) => byId(exhibitKey(a.exhibit, a.copy), exhibitKey(b.exhibit, b.copy)))) {
    if (x.verified !== null) continue;
    const mine = rows.filter((c) => rowsOf(state.cards[c]!).every((r) => r.host === x.host) && state.cards[c]!.rows.length > 0);
    const card = mine[Math.min(x.copy - 1, mine.length - 1)];
    if (card === undefined) return { kind: "stalled", reason: `${stage.title}: no lookup of ${lookups.rows} holds the rows of ${x.host}, which ${exhibitKey(x.exhibit, x.copy)} is verified from` };
    try { verifyExhibit(session, { actor: ENGINE, exhibit: x.exhibit, copy: x.copy, card }); } catch (e) { return { kind: "stalled", reason: `${stage.title}: ${exhibitKey(x.exhibit, x.copy)} cannot be verified: ${e instanceof Error ? e.message : String(e)}` }; }
  }
  const exhibits = Object.values(session.state.evidence?.exhibits ?? {}).sort((a, b) => byId(exhibitKey(a.exhibit, a.copy), exhibitKey(b.exhibit, b.copy)));
  const waiting = exhibits.filter((x) => x.verified?.match === true && !EXAMINER_SEATS.includes(x.holder));
  if (waiting.length > 0) return { kind: "stalled", reason: `${stage.title}: waiting for a two-person transfer to an examiner of ${waiting.map((x) => `${x.exhibit} copy ${x.copy}`).join(", ")}` };
  const output = { exhibits: exhibits.map((x) => ({ key: exhibitKey(x.exhibit, x.copy), match: x.verified?.match === true, holder: x.holder })) } satisfies Json;
  return { kind: "finished", outcome: "pass", draft_hash: null, output, reason: null };
}
