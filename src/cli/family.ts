// bun run family check [<module>] [--config <file>]: the Modules screen at a terminal. For each module the configuration names (and the Hunt tile's module,
// named or not): its version, contract, whether a data folder is set, and whether it answers, with the text a failing command printed on standard error,
// which the page never shows. Reads only: it opens no workbench, no case store and writes no file.
import { ConfigError, loadConfig } from "../modules/config";
import { FamilyReader } from "../family/service";
import { tokenInfo } from "../family/tokens";
import { modulesBanner, noDataWord } from "../family/wire";

const USAGE = "usage: bun run family check [<module>] [--config <file>]";
export interface Io { log(line: string): void; error(line: string): void }

const pad = (cells: string[], widths: number[]): string => cells.map((c, i) => c.padEnd(widths[i]!)).join("  ").trimEnd();

/** The exit code: 0 when every module asked about answers (or, for the whole table, is not named at all), 1 when one does not, 2 for a wrong command line. */
export async function family(argv: string[], io: Io): Promise<number> {
  const args = [...argv];
  let configPath: string | undefined;
  const at = args.indexOf("--config");
  if (at >= 0) {
    configPath = args[at + 1];
    if (configPath === undefined || configPath.startsWith("--")) { io.error(USAGE); return 2; }
    args.splice(at, 2);
  }
  if (args[0] !== "check" || args.length > 2 || args.some((a) => a.startsWith("--"))) { io.error(USAGE); return 2; }
  const token = args[1];
  if (token !== undefined && tokenInfo(token) === null) { io.error(`${token.slice(0, 40)} is not a module this workbench knows\n${USAGE}`); return 2; }
  let config;
  try {
    config = loadConfig(configPath === undefined ? {} : { path: configPath });
  } catch (err) {
    if (err instanceof ConfigError) { io.error(err.message); return 1; }
    throw err;
  }
  const reader = new FamilyReader(config.family.modules, { limits: { keepStderr: true } });
  const view = await reader.modulesView();
  const rows = view.modules.filter((m) => token === undefined || m.token === token);
  const table = [["Module", "Version", "Contract", "Data", "State"], ...rows.map((m) => [
    m.token, m.version ?? "", m.contract === null ? "" : String(m.contract),
    m.state === "not set up" ? "" : m.data === "set" ? "folder set" : noDataWord(m.ships, true),
    `${m.state}${m.changed === null ? "" : ` (changed: ${m.changed})`}`,
  ])];
  const widths = table[0]!.map((_, i) => Math.max(...table.map((r) => r[i]!.length)));
  for (const r of table) io.log(pad(r, widths));
  for (const m of rows) {
    if (m.say !== null && m.state !== "answering") io.log(`${m.token}: ${m.say}`);
    const err = reader.stderrOf(m.token);
    if (m.state !== "answering" && m.state !== "not set up" && err !== "") io.log(`${m.token}: standard error:\n${err.trimEnd().split("\n").map((l) => `  ${l}`).join("\n")}`);
  }
  if (view.examples || view.library) io.log(modulesBanner(rows.some((m) => m.examples && m.ships === "examples"), rows.some((m) => m.examples && m.ships === "library")));
  return rows.some((m) => (token !== undefined || m.state !== "not set up") && m.state !== "answering") ? 1 : 0;
}

if (import.meta.main) {
  process.exitCode = await family(process.argv.slice(2), { log: (l) => console.log(l), error: (l) => console.error(l) });
}
