// The acquire stage (slice 24): the matter's preservation. A script stage that signs nothing and writes nothing: it waits until the custodian and the authorizer (two different signers) have frozen the set of cards the case has read
// (src/pipeline/evidence.ts freezeEvidence, called by a person's command or by a persona a person made act in a synthetic setup), then passes with the set's hash, its count and the custody it found. From the first sign-off the runner
// refuses every lookup of the case; later stages read only the set's cards. A custody break (an exhibit copy never verified, or whose computed hash differs from its claim) is a line of `custody` in the stage's output: a ledger
// fact the Judge reads, and the publish check refuses a product that cites it.
import type { Json } from "../../core/canonical";
import { FREEZE_SEATS } from "../../core/evidence";
import type { StageEnd, StageEnv } from "../engine";
import { frozenCardsOf } from "../evidence";
import { custodyLines } from "../evidence-custody";

export async function acquireRunner(env: StageEnv): Promise<StageEnd> {
  const { session, stage } = env;
  const frozen = session.state.evidence?.frozen ?? null;
  if (frozen === null) return { kind: "stalled", reason: `${stage.title}: waiting for the ${FREEZE_SEATS.join(" and the ")} to sign the freeze of the evidence set (two different signers)` };
  if (!frozen.complete) {
    const have = new Set(frozen.signs.map((x) => x.seat));
    return { kind: "stalled", reason: `${stage.title}: the freeze of set ${frozen.set_hash.slice(0, 12)} waits for the ${FREEZE_SEATS.filter((x) => !have.has(x)).join(" and the ")}` };
  }
  if (frozenCardsOf(session) === null) return { kind: "stalled", reason: `${stage.title}: the frozen set's blob cannot be read back` };
  const output = { set_hash: frozen.set_hash, count: frozen.count, custody: custodyLines(session.state) } satisfies Json;
  return { kind: "finished", outcome: "pass", draft_hash: null, output, reason: null };
}
