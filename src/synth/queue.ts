// `bun run synth queue [--score]` (slice 18): the triage cases of a setup, one line each: the case, its item, where it stands, and once its note is
// published the disposition and route. A seeded case is marked and is left out of the score. With --score, the matrix of what was true against what
// was answered, the cost summed and the class-balanced score, from the known answers the cases hold: the same read the queue view makes.
import { DISPOSITIONS } from "../core/triage";
import type { Disposition } from "../core/triage";
import { answerScale } from "../pipeline/improve/answers";
import { queueCaseOf, queuedBy, queueSummary } from "../server/queue";
import type { QueueCase } from "../server/queue";
import type { SynthContext } from "./setup";
import { withWorkbench } from "./workbench";

const caseNumber = (id: string): number => Number(id.replace(/^\D+/, ""));

/** The lines of a score: how many cases are scored, the cost, the class score and the matrix by true disposition. */
export function scoreLines(summary: NonNullable<ReturnType<typeof queueSummary>>): string[] {
  const answered = [...DISPOSITIONS, "none"] as const;
  const truths = (Object.keys(summary.matrix) as Disposition[]).filter((t) => Object.values(summary.matrix[t]).some((n) => n > 0));
  return [
    `scored: ${summary.scored}`,
    `cost: ${summary.cost}`,
    `score: ${summary.score === null ? "none" : summary.score}`,
    "matrix (true, then what was answered):",
    ...truths.map((t) => `  ${t}: ${answered.map((a) => `${a} ${summary.matrix[t][a]}`).join(", ")}`),
  ];
}

export async function synthQueue(ctx: SynthContext, opts: { score: boolean }): Promise<number> {
  const { io } = ctx;
  return withWorkbench(ctx, "queue", async (wb, _host, deps) => {
    const scale = answerScale(deps);
    const cases: QueueCase[] = [];
    for (const c of wb.listCases().sort((a, b) => caseNumber(a.id) - caseNumber(b.id))) {
      const made = queueCaseOf(wb.session(c.id), c.created_ts, scale, queuedBy(deps.loops));
      if (made !== null) cases.push(made);
    }
    if (cases.length === 0) { io.log("no triage case yet: make some with synth triage"); return 0; }
    for (const { row: r } of cases) {
      io.log(`${r.case} ${r.item ?? "-"} ${r.status}${r.disposition === null ? "" : ` ${r.disposition} ${r.route}`}${r.seeded ? " (seeded)" : ""}`);
    }
    if (opts.score) {
      const summary = queueSummary(cases);
      if (summary === null) io.log("no case is scored yet: set a known answer with synth answer once a case is published");
      else for (const l of scoreLines(summary)) io.log(l);
    }
    return 0;
  });
}
