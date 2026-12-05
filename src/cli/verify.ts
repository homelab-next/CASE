// bun run src/cli/verify.ts <case-dir>
// bun run src/cli/verify.ts --ledger <ledger.sqlite> --blobs <blob-dir>   (for example the workbench chain)
import { existsSync, readFileSync, statSync } from "node:fs";
import { sha256Hex } from "../core/hash";
import { SYNTH_SETUP_FILE } from "../modules/config";
import { setupCheckOf } from "../modules/org";
import { dirname, join, resolve } from "node:path";
import { registerLines, verifyRegisterRequests, verifyRegisters } from "../core/verify-register";
import { evidenceLines, verifyEvidence } from "../core/verify-evidence";
import { actionLines, verifyActions, verifyActionStore } from "../core/verify-actions";
import { inventory as publicInventory } from "../modules/response/refuse";
import { holdLines, verifyHolds } from "../core/verify-hold";
import { compareLines, formatReport, gateLines, linkLines, probeLines, scoreLines, UnreadableLedgerError, verifyGates, handoffLines, verifyHandoffs, verifyLedger, verifyLinks, verifyCompare, verifyCriterion, criterionLines, verifyStatus, statusLines, verifyClock, clockLines, verifyTriggers, triggerLines, verifyStanding, standingLines, verifyDeadlines, deadlineLines, verifyCompartments, compartmentLines, verifyScope, scopeLines, verifyFlow, flowLines, verifyPlanned, plannedLines, verifyHypotheses, verifySections, sectionsLines, verifyDrafting, draftingLines, verifyRevisions, revisionLines, hypothesesLines, verifyLooseEnds, looseEndsLines, verifyReview, reviewLines, verifyValidation, validationLines, verifyLessonRuns, lessonRunLines, verifyMatch, matchLines, verifyCompute, computeLines, verifyProbes, verifyPublished, verifyScores, seatLines, verifySeats, anchorLines, chainBeside, verifyAnchors } from "../core/verify";

const USAGE = [
  "usage: bun run src/cli/verify.ts <case-dir>                          (the directory must contain ledger.sqlite)",
  "       bun run src/cli/verify.ts <case-dir> --config <config.yaml>          (the setup's configuration, to check a handoff decision's org against it)",
  "       bun run src/cli/verify.ts --ledger <ledger-file> --blobs <blob-dir>",
  "       a case's anchors are read from ../../workbench.sqlite; give --chain <workbench.sqlite> to name the chain, and --strict to fail when it is not there",
  "       bun run src/cli/verify.ts registers <store-dir> [--cases <cases-dir>] [--strict]   (the register store, joined to each case that made an entry; cases default to ../cases)",
  "       bun run src/cli/verify.ts actions <store-dir> [--cases <cases-dir>] [--strict]   (the action store, joined to each case that made an entry; cases default to ../cases)",
  "       a case's action lines look for the store at ../../actions; give --actions <store-dir> (after the case) to name it",
  "       a case's register lines look for the store at ../../registers; give --registers <store-dir> (after the case) to name it, and --strict to fail when it is not there",
].join("\n");

function usage(): never {
  console.error(USAGE);
  process.exit(2);
}

function parseArgs(args: string[]): { ledger: string; blobs: string; caseDir: string | null; config: string | null } {
  if (args.length === 1 && !args[0]!.startsWith("--")) return { ledger: join(args[0]!, "ledger.sqlite"), blobs: join(args[0]!, "blobs"), caseDir: args[0]!, config: null };
  if (args.length === 3 && !args[0]!.startsWith("--") && args[1] === "--config") return { ledger: join(args[0]!, "ledger.sqlite"), blobs: join(args[0]!, "blobs"), caseDir: args[0]!, config: args[2]! };
  const named: Record<string, string> = {};
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i]!, value = args[i + 1];
    if ((flag !== "--ledger" && flag !== "--blobs") || value === undefined || Object.hasOwn(named, flag)) usage();
    named[flag] = value;
  }
  if (named["--ledger"] === undefined || named["--blobs"] === undefined) usage();
  return { ledger: named["--ledger"], blobs: named["--blobs"], caseDir: null, config: null };
}

/** The setup a case ran in: the given configuration, else the config.yaml of the nearest folder above the case that holds a synth.json (a synthetic setup). Null: not available. */
function setupOfCase(caseDir: string, config: string | null): ReturnType<typeof setupCheckOf> {
  if (config !== null) return setupCheckOf(config);
  for (let d = dirname(resolve(caseDir)), i = 0; i < 8 && dirname(d) !== d; d = dirname(d), i++) {
    if (existsSync(join(d, SYNTH_SETUP_FILE))) return setupCheckOf(join(d, "config.yaml"));
  }
  return null;
}

/** The public inventory of the synthetic setup a case lives in (its world lake's assets and group members), or null when the case is in none or the setup has no world lake. */
function inventoryOfCase(caseDir: string, config: string | null): ReturnType<typeof publicInventory> | null {
  const start = config !== null ? dirname(resolve(config)) : dirname(resolve(caseDir));
  for (let d = start, i = 0; i < 8 && dirname(d) !== d; d = dirname(d), i++) {
    if (existsSync(join(d, SYNTH_SETUP_FILE)) && existsSync(join(d, "lake.sqlite"))) {
      try { return publicInventory(join(d, "lake.sqlite")); } catch { return null; }
    }
  }
  return null;
}

/** The exercise registry file of the setup a case lives in (a synthetic insider setup keeps it as context/exercise-registry.yaml), by hash: the bytes a match card is recomputed over; null when the case has no setup or the hash is not its file's. */
function registryOfCase(caseDir: string, config: string | null): ((hash: string) => Uint8Array | null) | undefined {
  const start = config !== null ? dirname(resolve(config)) : dirname(resolve(caseDir));
  for (let d = start, i = 0; i < 8 && dirname(d) !== d; d = dirname(d), i++) {
    const file = join(d, "root", "context", "exercise-registry.yaml");
    if (existsSync(join(d, SYNTH_SETUP_FILE)) && existsSync(file)) {
      const bytes = new Uint8Array(readFileSync(file));
      return (hash) => (sha256Hex(bytes) === hash ? bytes : null);
    }
  }
  return undefined;
}

// the register store (slice 21): its chain, its fold, and each entry joined to the case that signed it; a source case not loaded is NOT CHECKED (a failure under --strict)
if (process.argv[2] === "registers") {
  const rest = process.argv.slice(3);
  const strict = rest.includes("--strict");
  const args = rest.filter((a) => a !== "--strict");
  const at = args.indexOf("--cases");
  const cases = at >= 0 ? args[at + 1] : undefined;
  const dir = args.find((a, i) => !a.startsWith("--") && (at < 0 || i !== at + 1));
  if (dir === undefined || (at >= 0 && cases === undefined) || !existsSync(join(dir, "ledger.sqlite"))) usage();
  try {
    const r = verifyRegisters(dir, cases ?? join(dirname(resolve(dir)), "cases"), { strict });
    console.log([`registers ${r.ok ? "ok" : "BROKEN"}: ${r.chain.entries} entries, head ${r.chain.head.slice(0, 12)}`, ...registerLines(r)].join("\n"));
    process.exit(r.ok ? 0 : 1);
  } catch (err) {
    if (!(err instanceof UnreadableLedgerError)) throw err;
    console.log(`registers ${dir}: UNREADABLE (${err.message})`);
    process.exit(1);
  }
}
// the action store (slice 25): its chain, its fold, and each entry joined to the case execution it comes from; a source case not loaded is NOT CHECKED (a failure under --strict)
if (process.argv[2] === "actions") {
  const rest = process.argv.slice(3);
  const strict = rest.includes("--strict");
  const args = rest.filter((a) => a !== "--strict");
  const at = args.indexOf("--cases");
  const cases = at >= 0 ? args[at + 1] : undefined;
  const dir = args.find((a, i) => !a.startsWith("--") && (at < 0 || i !== at + 1));
  if (dir === undefined || (at >= 0 && cases === undefined) || !existsSync(join(dir, "ledger.sqlite"))) usage();
  try {
    const r = verifyActionStore(dir, cases ?? (existsSync(join(dirname(resolve(dir)), "cases")) ? join(dirname(resolve(dir)), "cases") : null), { strict });
    console.log([`actions ${r.ok ? "ok" : "BROKEN"}: ${r.entries} entries, head ${r.head.slice(0, 12)}`, ...r.lines, ...r.problems.filter((p) => !r.lines.some((l) => l.includes(p))), ...r.notChecked.map((n) => `NOT CHECKED: ${n}`)].join("\n"));
    process.exit(r.ok ? 0 : 1);
  } catch (err) {
    if (!(err instanceof UnreadableLedgerError)) throw err;
    console.log(`actions ${dir}: UNREADABLE (${err.message})`);
    process.exit(1);
  }
}
const withStore = ((): { args: string[]; store: string | null; strict: boolean } => {
  const a = process.argv.slice(2);
  const strict = a.includes("--strict");
  const rest = a.filter((x) => x !== "--strict");
  const i = rest.indexOf("--registers");
  if (i < 0) return { args: rest, store: null, strict };
  const store = rest[i + 1];
  if (store === undefined) usage();
  return { args: [...rest.slice(0, i), ...rest.slice(i + 2)], store, strict };
})();
const withActions = ((): { args: string[]; store: string | null } => {
  const rest = withStore.args;
  const i = rest.indexOf("--actions");
  if (i < 0) return { args: rest, store: null };
  const store = rest[i + 1];
  if (store === undefined) usage();
  return { args: [...rest.slice(0, i), ...rest.slice(i + 2)], store };
})();
const withChain = ((): { args: string[]; chain: string | null } => {
  const rest = withActions.args;
  const i = rest.indexOf("--chain");
  if (i < 0) return { args: rest, chain: null };
  const chain = rest[i + 1];
  if (chain === undefined) usage();
  return { args: [...rest.slice(0, i), ...rest.slice(i + 2)], chain };
})();
const target = parseArgs(withChain.args);
if (!existsSync(target.ledger) || !statSync(target.ledger).isFile()) usage();
try {
  const chain = verifyLedger(target.ledger, target.blobs);
  // a case folder has published bundles to check too; the workbench chain, given by file, has none
  const report = target.caseDir === null ? chain : (() => { const published = verifyPublished(target.caseDir); return { ...chain, ok: chain.ok && published.ok, published }; })();
  // a case's links to its children: each child is looked for beside the case, in the same cases folder
  const handoffs = target.caseDir === null ? null : verifyHandoffs(target.caseDir, dirname(resolve(target.caseDir)), setupOfCase(target.caseDir, target.config));
  const links = target.caseDir === null ? null : verifyLinks(target.caseDir, dirname(resolve(target.caseDir)));
  // an improve case's probes against their children, and its scores against its own blobs; nothing is printed for a case with neither
  const probes = target.caseDir === null ? null : verifyProbes(target.caseDir, dirname(resolve(target.caseDir)));
  const scores = target.caseDir === null ? null : verifyScores(target.caseDir);
  // a gate passed by code anywhere but a probe child's plan gate, and an adopted file the probed version does not name, fail the case
  const gates = target.caseDir === null ? null : verifyGates(target.caseDir);
  // every seat sign-off recomputed from the ledger and the org each run bound; nothing is printed for a case with no rule and no sign-off
  const seats = target.caseDir === null ? null : verifySeats(target.caseDir);
  // each compare card recomputed from its inputs blob and the result blobs it lists; nothing is printed for a case with none
  const compare = target.caseDir === null ? null : verifyCompare(target.caseDir);
  const criterion = target.caseDir === null ? null : verifyCriterion(target.caseDir);
  const status = target.caseDir === null ? null : verifyStatus(target.caseDir);
  // compartment labels (slice 23): recomputed from the ledger and the parent beside it; nothing is printed for a case with none
  const compartments = target.caseDir === null ? null : verifyCompartments(target.caseDir, dirname(resolve(target.caseDir)));
  // the scope of an inquiry (slice 23): each lookup rescanned against the signed record; nothing is printed for a case with none
  const scope = target.caseDir === null ? null : verifyScope(target.caseDir);
  // the flow's caps and budgets (CTI flow, task 1): each send-back and budget held to the loop version the run bound; nothing is printed for a case with nothing to check
  const flow = target.caseDir === null ? null : verifyFlow(target.caseDir);
  const hypotheses = target.caseDir === null ? null : verifyHypotheses(target.caseDir);
  // planned research: each lookup code ran held to the accepted plan; nothing is printed for a case with none
  const planned = target.caseDir === null ? null : verifyPlanned(target.caseDir);
  // a loop's named product sections: each draft held to them, and what the latest leaves out; nothing is printed for a case with none
  const sections = target.caseDir === null ? null : verifySections(target.caseDir);
  // a loop that keeps parts across revisions: each revision rebuilt; nothing is printed for a case with none
  const revisions = target.caseDir === null ? null : verifyRevisions(target.caseDir);
  // a loop that asks for the audit and caps sections while drafting; nothing is printed for a case with none
  const drafting = target.caseDir === null ? null : verifyDrafting(target.caseDir);
  // loose-ends assessments (CTI flow, task 3), recomputed from their inputs and the fold; nothing is printed for a case with none
  const looseEnds = target.caseDir === null ? null : verifyLooseEnds(target.caseDir);
  // challenges, route-backs and the senior checks (CTI flow, task 4)
  const review = target.caseDir === null ? null : verifyReview(target.caseDir);
  // CTI flow, task 5: each record of what landed recomputed, and each structured lessons call's reason; nothing is printed for a case with neither
  const validation = target.caseDir === null ? null : verifyValidation(target.caseDir);
  const lessonRuns = target.caseDir === null ? null : verifyLessonRuns(target.caseDir);
  // evidence objects (slice 24): the frozen set, the exhibits, the transfers and the custody of evidence products, recomputed; nothing is printed for a case with none
  const evidence = target.caseDir === null ? null : verifyEvidence(target.caseDir);
  // the legal hold (slice 24): every sign-off of a hold or a release recomputed; nothing is printed for a case with none
  const holds = target.caseDir === null ? null : verifyHolds(target.caseDir);
  // the exercise match of a deconfliction case (slice 23): its card checked and, with the setup's registry file, recomputed; nothing is printed for a case with none
  const match = target.caseDir === null ? null : verifyMatch(target.caseDir, registryOfCase(target.caseDir, target.config));
  // the breach counts of a breach assessment (slice 23), recomputed from the stored rows; nothing is printed for a case with none
  const compute = target.caseDir === null ? null : verifyCompute(target.caseDir);
  // a case bound to a simulated clock, recomputed; nothing is printed for a case with none
  const clock = target.caseDir === null ? null : verifyClock(target.caseDir, setupOfCase(target.caseDir, target.config));
  // a case a trigger fired, recomputed (its previous case beside it, when there); nothing is printed for a case no trigger fired
  // actions (slice 25): the case's requests, approvals, executions and world heads, recomputed; with the action store beside the cases (or --actions), its mirror too; nothing is printed for a case with none
  const actionsStore = withActions.store ?? (target.caseDir === null ? null : join(dirname(dirname(resolve(target.caseDir))), "actions"));
  const actions = target.caseDir === null ? null : verifyActions(target.caseDir, { store: actionsStore, strict: withStore.strict, inventory: inventoryOfCase(target.caseDir, target.config) });
  const registerStore = withStore.store ?? (target.caseDir === null ? null : join(dirname(dirname(resolve(target.caseDir))), "registers"));
  const trigger = target.caseDir === null ? null : verifyTriggers(target.caseDir, dirname(resolve(target.caseDir)), setupOfCase(target.caseDir, target.config), { store: registerStore, strict: withStore.strict });
  // standing budgets (slice 20): each grant, binding and draw recomputed; nothing is printed for a case with none
  const standing = target.caseDir === null ? null : verifyStanding(target.caseDir, dirname(resolve(target.caseDir)));
  // deadline clocks (slice 20): each start, met and lapse recomputed; nothing is printed for a case with none
  const deadline = target.caseDir === null ? null : verifyDeadlines(target.caseDir);
  // register requests (slice 21): each recomputed from its commit; nothing is printed for a case with none
  const registers = target.caseDir === null ? null : verifyRegisterRequests(target.caseDir, registerStore, { strict: withStore.strict });
  // the heads the workbench chain anchored (at publish and close), each still an entry of the case; --strict fails one that cannot be checked
  const anchors = target.caseDir === null ? null : verifyAnchors(target.caseDir, withChain.chain ?? chainBeside(target.caseDir));
  const anchorsOk = anchors === null || (anchors.ok && (!withStore.strict || anchors.notChecked.length === 0));
  console.log([formatReport(report), ...(registers === null ? [] : registerLines(registers)), ...(clock === null ? [] : clockLines(clock)), ...(trigger === null ? [] : triggerLines(trigger)), ...(standing === null ? [] : standingLines(standing)), ...(deadline === null ? [] : deadlineLines(deadline)), ...(links === null ? [] : linkLines(links)), ...(handoffs === null ? [] : handoffLines(handoffs)), ...(probes === null ? [] : probeLines(probes)), ...(scores === null ? [] : scoreLines(scores)), ...(gates === null ? [] : gateLines(gates)), ...(seats === null ? [] : seatLines(seats)), ...(compare === null ? [] : compareLines(compare)), ...(criterion === null ? [] : criterionLines(criterion)), ...(status === null ? [] : statusLines(status)), ...(compartments === null ? [] : compartmentLines(compartments)), ...(scope === null ? [] : scopeLines(scope)), ...(flow === null ? [] : flowLines(flow)), ...(planned === null ? [] : plannedLines(planned)), ...(hypotheses === null ? [] : hypothesesLines(hypotheses)), ...(sections === null ? [] : sectionsLines(sections)), ...(revisions === null ? [] : revisionLines(revisions)), ...(drafting === null ? [] : draftingLines(drafting)), ...(looseEnds === null ? [] : looseEndsLines(looseEnds)), ...(review === null ? [] : reviewLines(review)), ...(validation === null ? [] : validationLines(validation)), ...(lessonRuns === null ? [] : lessonRunLines(lessonRuns)), ...(evidence === null ? [] : evidenceLines(evidence)), ...(actions === null ? [] : actionLines(actions)), ...(holds === null ? [] : holdLines(holds)), ...(match === null ? [] : matchLines(match)), ...(compute === null ? [] : computeLines(compute)), ...(anchors === null ? [] : anchorLines(anchors))].join("\n"));
  process.exit(report.ok && anchorsOk && (links?.ok ?? true) && (handoffs?.ok ?? true) && (probes?.ok ?? true) && (scores?.ok ?? true) && (gates?.ok ?? true) && (seats?.ok ?? true) && (compare?.ok ?? true) && (criterion?.ok ?? true) && (status?.ok ?? true) && (compartments?.ok ?? true) && (scope?.ok ?? true) && (flow?.ok ?? true) && (planned?.ok ?? true) && (hypotheses?.ok ?? true) && (sections?.ok ?? true) && (revisions?.ok ?? true) && (drafting?.ok ?? true) && (looseEnds?.ok ?? true) && (review?.ok ?? true) && (validation?.ok ?? true) && (lessonRuns?.ok ?? true) && (evidence?.ok ?? true) && (actions?.ok ?? true) && (holds?.ok ?? true) && (match?.ok ?? true) && (compute?.ok ?? true) && (clock?.ok ?? true) && (trigger?.ok ?? true) && (standing?.ok ?? true) && (deadline?.ok ?? true) && (registers?.ok ?? true) ? 0 : 1);
} catch (err) {
  if (!(err instanceof UnreadableLedgerError)) throw err;
  console.log(`ledger ${target.ledger}: UNREADABLE (${err.message})`);
  process.exit(1);
}
