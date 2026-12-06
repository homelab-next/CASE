// Every check `verify` makes of one case, as one list: the command line, the interface's custody check and the load of a case file all run it, so
// none of them reads narrower than another. A new check is one entry of CHECKS (or one given to verifyAll). Reads only. Server-side core: never
// imported by src/web or src/core/state.
import { join } from "node:path";
import * as v from "./verify";
import type { SetupCheck, VerifyReport, PublishedReport } from "./verify";
import { actionLines, verifyActions } from "./verify-actions";
import type { ActionsOptions } from "./verify-actions";
import { evidenceLines, verifyEvidence } from "./verify-evidence";
import { holdLines, verifyHolds } from "./verify-hold";
import { registerLines, verifyRegisterRequests } from "./verify-register";

/** What the checks read beside the case's own folder. Absent facts are said as NOT CHECKED by the check that wanted them. */
export interface VerifyContext {
  /** Where sibling cases (parents, children, senders, probes) are looked for. */
  casesDir: string;
  /** The workbench chain the case's anchors are on; null when there is none to read. */
  chain: string | null;
  /** A fact that cannot be checked fails the check that wanted it. */
  strict: boolean;
  setup: SetupCheck | null;
  inventory: ActionsOptions["inventory"];
  exerciseRegistry: ((hash: string) => Uint8Array | null) | undefined;
  registers: string | null;
  actions: string | null;
}

export type CaseContext = VerifyContext & { caseDir: string };

export interface Check<R extends { ok: boolean } = { ok: boolean }> { id: string; make(ctx: CaseContext): R; lines(r: R): string[] }

/** One entry of the list, its report's type held between its two halves. */
export const check = <R extends { ok: boolean }>(id: string, run: (ctx: CaseContext) => R, lines: (r: R) => string[]): Check =>
  ({ id, make: run, lines } as unknown as Check);

/** The checks, in the order their lines are printed. */
export const CHECKS: Check[] = [
  check("registers", (c) => verifyRegisterRequests(c.caseDir, c.registers, { strict: c.strict }), registerLines),
  check("clock", (c) => v.verifyClock(c.caseDir, c.setup), v.clockLines),
  check("trigger", (c) => v.verifyTriggers(c.caseDir, c.casesDir, c.setup, { store: c.registers, strict: c.strict }), v.triggerLines),
  check("standing", (c) => v.verifyStanding(c.caseDir, c.casesDir), v.standingLines),
  check("deadlines", (c) => v.verifyDeadlines(c.caseDir), v.deadlineLines),
  check("links", (c) => v.verifyLinks(c.caseDir, c.casesDir), v.linkLines),
  check("handoffs", (c) => v.verifyHandoffs(c.caseDir, c.casesDir, c.setup), v.handoffLines),
  check("probes", (c) => v.verifyProbes(c.caseDir, c.casesDir), v.probeLines),
  check("scores", (c) => v.verifyScores(c.caseDir), v.scoreLines),
  check("gates", (c) => v.verifyGates(c.caseDir), v.gateLines),
  check("seats", (c) => v.verifySeats(c.caseDir), v.seatLines),
  check("compare", (c) => v.verifyCompare(c.caseDir), v.compareLines),
  check("criterion", (c) => v.verifyCriterion(c.caseDir), v.criterionLines),
  check("status", (c) => v.verifyStatus(c.caseDir), v.statusLines),
  check("compartments", (c) => v.verifyCompartments(c.caseDir, c.casesDir), v.compartmentLines),
  check("scope", (c) => v.verifyScope(c.caseDir), v.scopeLines),
  check("flow", (c) => v.verifyFlow(c.caseDir), v.flowLines),
  check("planned", (c) => v.verifyPlanned(c.caseDir), v.plannedLines),
  check("hypotheses", (c) => v.verifyHypotheses(c.caseDir), v.hypothesesLines),
  check("sections", (c) => v.verifySections(c.caseDir), v.sectionsLines),
  check("revisions", (c) => v.verifyRevisions(c.caseDir), v.revisionLines),
  check("drafting", (c) => v.verifyDrafting(c.caseDir), v.draftingLines),
  check("loose-ends", (c) => v.verifyLooseEnds(c.caseDir), v.looseEndsLines),
  check("review", (c) => v.verifyReview(c.caseDir), v.reviewLines),
  check("validation", (c) => v.verifyValidation(c.caseDir), v.validationLines),
  check("lessons", (c) => v.verifyLessonRuns(c.caseDir), v.lessonRunLines),
  check("evidence", (c) => verifyEvidence(c.caseDir), evidenceLines),
  check("actions", (c) => verifyActions(c.caseDir, { store: c.actions, strict: c.strict, inventory: c.inventory }), actionLines),
  check("holds", (c) => verifyHolds(c.caseDir), holdLines),
  check("match", (c) => v.verifyMatch(c.caseDir, c.exerciseRegistry), v.matchLines),
  check("compute", (c) => v.verifyCompute(c.caseDir), v.computeLines),
  check("anchors", (c) => {
    const r = v.verifyAnchors(c.caseDir, c.chain);
    return { ...r, ok: r.ok && (!c.strict || r.notChecked.length === 0) };
  }, v.anchorLines),
];

/** Adds checks to the list the command line, the custody chip and a load run: a name is taken once. Returns the function that takes them out. */
export function registerChecks(...checks: Check[]): () => void {
  for (const c of checks) if (CHECKS.some((have) => have.id === c.id)) throw new Error(`check ${c.id} is defined twice`);
  CHECKS.push(...checks);
  return () => { for (const c of checks) { const at = CHECKS.indexOf(c); if (at >= 0) CHECKS.splice(at, 1); } };
}

export interface CheckOutcome { id: string; ok: boolean; lines: string[] }
export interface VerifyAllReport { ok: boolean; report: VerifyReport & { published: PublishedReport }; checks: CheckOutcome[] }

/** The chain, blobs and published folders of a case, then every check. A ledger that cannot be read throws, as verifyLedger does; a check that fails to run fails. */
export function verifyAll(caseDir: string, context: VerifyContext, checks: readonly Check[] = CHECKS): VerifyAllReport {
  // every check reads one record: each ledger a check opens is read once, and its entries and fold made once
  return v.sharedReads(() => runAll(caseDir, context, checks));
}

function runAll(caseDir: string, context: VerifyContext, checks: readonly Check[]): VerifyAllReport {
  const report = v.verifyCase(caseDir);
  const ctx: CaseContext = { ...context, caseDir };
  const outcomes = checks.map((c): CheckOutcome => {
    try {
      const r = c.make(ctx);
      return { id: c.id, ok: r.ok, lines: c.lines(r) };
    } catch (err) {
      if (err instanceof v.UnreadableLedgerError) throw err;
      return { id: c.id, ok: false, lines: [`${c.id}: BROKEN: the check could not be made (${(err instanceof Error ? err.message : String(err)).split("\n")[0]!})`] };
    }
  });
  return { ok: report.ok && outcomes.every((o) => o.ok), report, checks: outcomes };
}

/** The context of a case file being loaded: no sibling case is read (another case may hold a sibling's id here), and no store of this workbench. */
export const aloneContext = (caseDir: string, chain: string | null): VerifyContext => ({
  casesDir: join(caseDir, ".no-sibling-cases"), chain, strict: false, setup: null, inventory: null, exerciseRegistry: undefined, registers: null, actions: null,
});
