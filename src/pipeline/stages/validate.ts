// The validate stage (CTI flow, task 5): after the publish gate, code recomputes what landed (src/core/validate.ts) and records publish.validated once a publication, as the engine. A failure pauses the run with the
// reason; nothing is published again and nothing is sent back. A person may always resume past it; the run, the case list and verify then say it failed and who resumed (src/core/validation-mark.ts). The person may end the run instead.
import { checkPublication } from "../../core/validate";
import { runEntries } from "../../core/mops";
import { failedValidationOf } from "../../core/state/validation-mark";
import type { Actor, Entry } from "../../core/types";
import type { StageEnd, StageEnv } from "../engine";

const ENGINE: Actor = { kind: "system", id: "engine" };
const passed = (reason: string | null): StageEnd => ({ kind: "finished", outcome: "pass", draft_hash: null, output: null, reason });
const failed = (n: number, problems: readonly string[]): StageEnd => ({
  kind: "stalled",
  reason: `Validate: publication ${n} is not as recorded. Nothing is published again; resume to go on with the failure on record, or end the run. ${problems[0] ?? ""}${problems.length > 1 ? ` (and ${problems.length - 1} more)` : ""}`,
});

export async function validateRunner(env: StageEnv): Promise<StageEnd> {
  const { session, stage } = env;
  const entries = session.entries();
  const published = runEntries(entries).findLast((e): e is Extract<Entry, { type: "product.published" }> => e.type === "product.published");
  if (published === undefined) return { kind: "stalled", reason: "Validate: nothing was published in this run" };
  const n = published.payload.n;
  const prior = entries.find((e): e is Extract<Entry, { type: "publish.validated" }> => e.type === "publish.validated" && e.seq > published.seq);
  if (prior !== undefined) {
    if (prior.payload.ok) return passed(null);
    const by = failedValidationOf(entries)?.resumed_by ?? null;
    return by === null ? failed(n, prior.payload.problems) : passed(`publication ${n} FAILED VALIDATION (entry ${prior.seq}) and the person resumed past it: ${by}`);
  }
  const upto = session.state.seq;
  const problems = checkPublication(session.dir, entries, published, upto);
  const run = session.state.run.id;
  const written = session.commit((s) => (s.run.id !== run || s.run.status === "finished" || s.seq !== upto
    ? [] : [{ type: "publish.validated" as const, actor: ENGINE, run: s.run.id, stage: stage.id, payload: { ok: problems.length === 0, problems } }]));
  if (written.length === 0) return { kind: "stalled", reason: "Validate: the case changed while the publication was checked; resume to check it again" };
  return problems.length === 0 ? passed(null) : failed(n, problems);
}
