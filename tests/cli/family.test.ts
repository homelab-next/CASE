import { afterEach, expect, test } from "bun:test";
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { family } from "../../src/cli/family";
import { catalogueDoc, describeDoc, item, json, makeStub } from "../helpers/family-stub";
import type { Behaviours, Stub } from "../helpers/family-stub";
import { scratchDir } from "../helpers/scratch";

const stubs: Stub[] = [];
const dirs: string[] = [];
afterEach(() => { for (const s of stubs.splice(0)) rmSync(s.dir, { recursive: true, force: true }); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const good: Behaviours = { describe: { out: json(describeDoc()) }, catalogue: { out: json(catalogueDoc([item("T1001")])) } };
function setup(b: Behaviours, extra = "", data = true): { config: string; dir: string; out: string[]; err: string[]; run(args: string[]): Promise<number> } {
  const stub = makeStub(b); stubs.push(stub);
  const dir = scratchDir("family-cli-"); dirs.push(dir);
  const config = join(dir, "config.yaml");
  writeFileSync(config, `data_dir: ${JSON.stringify(join(dir, "data"))}\nfamily:\n  modules:\n    hunt: { command: ${JSON.stringify(stub.command)}${data ? `, data: ${JSON.stringify(stub.dir)}` : ""} }\n${extra}`);
  const out: string[] = []; const err: string[] = [];
  return { config, dir, out, err, run: (args) => family([...args, "--config", config], { log: (l) => out.push(l), error: (l) => err.push(l) }) };
}

test("family check prints one row a module: version, contract, data, state; exit 0 when it answers", async () => {
  const t = setup(good);
  expect(await t.run(["check"])).toBe(0);
  expect(t.out.join("\n")).toMatch(/^Module\s+Version\s+Contract\s+Data\s+State\nhunt\s+9\.9\.9\s+1\s+folder set\s+answering$/);
  expect(t.err).toEqual([]);
  expect(await t.run(["check", "hunt"])).toBe(0);
});

test("a module with no data folder says what it answers from: HUNT, its public library", async () => {
  const t = setup(good, "", false);
  expect(await t.run(["check"])).toBe(0);
  expect(t.out.join("\n")).toContain("no folder: public library");
  expect(t.out.join("\n")).toContain("public library they ship");
});

test("a failing module is exit 1 and the text it printed on standard error is shown, cleaned of control characters, which the page never shows", async () => {
  const t = setup({ describe: { out: "nope", code: 1, err: "Traceback: boom\n\u001b[2J\u001b]0;title\u0007 done" } });
  expect(await t.run(["check"])).toBe(1);
  const text = t.out.join("\n");
  expect(text).toContain("hunt: standard error:\n  Traceback: boom");
  expect(text).not.toContain("\u001b");
  expect(text).not.toContain("\u0007");
});

test("a module that is not named is not set up: exit 0 for the whole table, exit 1 when asked for by name; a name CASE does not know, or a wrong line, is exit 2", async () => {
  const dir = scratchDir("family-cli-"); dirs.push(dir);
  const config = join(dir, "c.yaml");
  writeFileSync(config, `data_dir: ${JSON.stringify(join(dir, "data"))}\n`);
  const run = (args: string[]): Promise<number> => family([...args, "--config", config], { log: () => {}, error: () => {} });
  expect(await run(["check"])).toBe(0);
  expect(await run(["check", "hunt"])).toBe(1);
  expect(await run(["check", "nobody"])).toBe(2);
  expect(await run(["check", "hunt", "extra"])).toBe(2);
  expect(await run(["nonsense"])).toBe(2);
  expect(await run(["check", "--json"])).toBe(2);
  expect(await family(["check", "--config"], { log: () => {}, error: () => {} })).toBe(2);
});

test("it is read only: no data folder is made and no file is written", async () => {
  const t = setup(good);
  const before = readdirSync(t.dir).sort();
  await t.run(["check"]);
  expect(readdirSync(t.dir).sort()).toEqual(before);
  expect(existsSync(join(t.dir, "data"))).toBe(false);
});
