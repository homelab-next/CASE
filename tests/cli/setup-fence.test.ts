// Slice 17: every command line that opens a workbench holds a synthetic setup to its own folder (setupOf) before it opens or makes anything.
// serve, run and cases are tested where they are; this file is the improve, loops and memory commands'.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
