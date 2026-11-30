// Slice 17: every command line that opens a workbench holds a synthetic setup to its own folder (setupOf) before it opens or makes anything.
// serve, run and cases are tested where they are; this file is the improve, loops and memory commands'.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { improve } from "../../src/cli/improve";
import { loops } from "../../src/cli/loops";
import { memory } from "../../src/cli/memory";
import { writeSetupFile } from "../helpers/seats";

let tmp: string;
beforeAll(() => { tmp = mkdtempSync(join(tmpdir(), "setup-fence-")); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

/** A setup folder whose configuration puts its data folder outside the setup; returns the configuration and that data folder. */
function reaching(name: string): { config: string; data: string; dir: string } {
  const dir = join(tmp, name);
  mkdirSync(join(dir, "root"), { recursive: true });
  writeSetupFile(dir);
  const data = join(tmp, `${name}-outside-data`);
  const config = join(dir, "config.yaml");
  writeFileSync(config, `data_dir: ${data}\nuser: synth-person\nroots: [{ path: ./root, trusted: true }]\n`);
  return { config, data, dir };
}
const sentence = (dir: string, data: string): string =>
  `this synthetic setup's configuration puts the data folder (${data}) outside the setup's folder ${dir}; a synthetic setup keeps everything in its own`;

type Cli = (argv: string[], io: { log(l: string): void; error(l: string): void }) => Promise<number>;
const FORMS: [string, Cli, string[]][] = [
  ["improve", improve, ["show", "CASE-1"]],
  ["loops", loops, ["list"]],
  ["memory", memory, ["list"]],
];

for (const [name, cli, argv] of FORMS) {
  test(`${name} refuses a synth.json whose configuration reaches outside the setup, before the data folder is made`, async () => {
    const e = reaching(name);
    const out: string[] = [], err: string[] = [];
    const code = await cli([...argv, "--config", e.config], { log: (l) => void out.push(l), error: (l) => void err.push(l) });
    expect(code).toBe(1);
    expect(err).toEqual([sentence(e.dir, e.data)]);
    expect(out).toEqual([]);
    expect(existsSync(e.data)).toBe(false);
  });
}

// Slice 17, Task 12: each command line opens its workbench as synthetic exactly when its configuration is a synthetic setup's, so a case
// holding simulated sign-offs is refused by every real one (the cases command's load is driven end to end in tests/synth/seats.acceptance).
const REPO = join(import.meta.dir, "..", "..");
/** Each Workbench.open of a file, and whether it passes the configuration's synthetic mark. */
function opens(path: string, text: string): string[] {
  return [...text.matchAll(/\bWorkbench\.open\(([^\n]*)/g)].filter((m) => !/\bsynthetic: config\.synthetic\b/.test(m[1]!)).map(() => `${path} opens a workbench without synthetic: config.synthetic`);
}
test("every command line and synth command that opens a workbench passes config.synthetic", () => {
  const files = ["src/cli", "src/synth"].flatMap((d) => readdirSync(join(REPO, d)).filter((f) => f.endsWith(".ts")).map((f) => `${d}/${f}`));
  const opening = files.filter((f) => /\bWorkbench\.open\(/.test(readFileSync(join(REPO, f), "utf8")));
  expect(opening.sort()).toEqual(["src/cli/cases.ts", "src/cli/improve.ts", "src/cli/loops.ts", "src/cli/memory.ts", "src/cli/run.ts", "src/cli/serve.ts", "src/synth/answer.ts", "src/synth/build.ts", "src/synth/seed.ts", "src/synth/tasks.ts", "src/synth/workbench.ts"]);
  expect(files.flatMap((f) => opens(f, readFileSync(join(REPO, f), "utf8")))).toEqual([]);
  // planted: one that forgets it, and one that passes something else
  expect(opens("src/cli/x.ts", "wb = Workbench.open(config.data_dir, { store: config.cases.store });")).toEqual(["src/cli/x.ts opens a workbench without synthetic: config.synthetic"]);
  expect(opens("src/cli/x.ts", "wb = Workbench.open(config.data_dir, { synthetic: true });")).toHaveLength(1);
});
