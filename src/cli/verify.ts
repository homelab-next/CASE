// bun run src/cli/verify.ts <case-dir>
// bun run src/cli/verify.ts --ledger <ledger.sqlite> --blobs <blob-dir>   (for example the workbench chain)
import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { registerLines, verifyRegisters } from "../core/verify-register";
import { verifyActionStore } from "../core/verify-actions";
import { contextBeside } from "../modules/verify-context";
import { formatReport, UnreadableLedgerError, verifyLedger } from "../core/verify";
import { verifyAll } from "../core/verify-all";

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
  // a case folder: its chain, its published folders and every check of src/core/verify-all.ts; the workbench chain, given by file, has only its own
  let text: string[];
  let ok: boolean;
  if (target.caseDir === null) {
    const report = verifyLedger(target.ledger, target.blobs);
    [text, ok] = [[formatReport(report)], report.ok];
  } else {
    const all = verifyAll(target.caseDir, contextBeside(target.caseDir, { config: target.config, strict: withStore.strict, chain: withChain.chain, registers: withStore.store, actions: withActions.store }));
    [text, ok] = [[formatReport(all.report), ...all.checks.flatMap((c) => c.lines)], all.ok];
  }
  console.log(text.join("\n"));
  process.exit(ok ? 0 : 1);
} catch (err) {
  if (!(err instanceof UnreadableLedgerError)) throw err;
  console.log(`ledger ${target.ledger}: UNREADABLE (${err.message})`);
  process.exit(1);
}
