// The blind fence of slice 25 (invariant 3): the effect table is truth-side and is read only by the effect layer that makes the world lake and by the Judge. No stage, tool, model context, server
// route, verify or discipline code imports it, names its file, or calls the rule that reads it. A planted violation is caught by the same scan.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, test } from "bun:test";

const REPO = join(import.meta.dir, "..", "..");
const SRC = join(REPO, "src");
const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : []));
const ALL = files(SRC).map((f) => ({ file: relative(REPO, f), text: readFileSync(f, "utf8").split("\n").filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*")).join("\n") }));

/** The files (of `list`) that match `re`, other than `allowed`. */
const offenders = (list: { file: string; text: string }[], re: RegExp, allowed: readonly string[]): string[] => list.filter((x) => re.test(x.text) && !allowed.includes(x.file)).map((x) => x.file);

const TABLE_READERS = ["src/modules/effect-table.ts", "src/modules/effects-world.ts", "src/synth/effects-answer.ts"];
const RULE_USERS = ["src/core/effects.ts", "src/modules/effects-world.ts", "src/synth/effects-answer.ts"];

test("the effect table is imported only by the world lake's module and the Judge", () => {
  expect(offenders(ALL, /from "[^"]*effect-table"/, TABLE_READERS)).toEqual([]);
  // and only they name its file or the pristine lake
  expect(offenders(ALL, /effects\.json|lake-base/, [...TABLE_READERS, "src/modules/world-paths.ts"])).toEqual([]);
});

test("the effect rule's functions that take the table are called only by the world lake's module and the Judge", () => {
  expect(offenders(ALL, /\b(effectState|rowEffects|rowsOfAction)\b/, RULE_USERS)).toEqual([]);
});

test("the world lake's module is imported only by the build and the execute stage's own writer", () => {
  expect(offenders(ALL, /from "[^"]*effects-world"/, ["src/synth/build.ts", "src/modules/effects-world.ts", "src/modules/response/host.ts"])).toEqual([]);
});

test("no stage, tool, route, verify or discipline code imports the effect layer at all", () => {
  const blind = ALL.filter((x) => /^src\/(agents|pipeline|server|web)\//.test(x.file) || /^src\/core\/(verify|verify-)/.test(x.file) || /^src\/synth\/(discipline|discriminate)/.test(x.file));
  expect(blind.length).toBeGreaterThan(20);
  expect(offenders(blind, /effect-table|effects-world|world-paths|core\/effects"|\.\/effects"/, [])).toEqual([]);
});

test("the scan itself catches a planted violation", () => {
  const planted = [{ file: "src/agents/tools/x.ts", text: 'import { loadEffectTable } from "../../modules/effect-table";' }, { file: "src/pipeline/y.ts", text: "const t = effectState(table, actions);" }, { file: "src/server/z.ts", text: 'readFileSync("truth/effects.json")' }];
  expect(offenders(planted, /from "[^"]*effect-table"/, TABLE_READERS)).toEqual(["src/agents/tools/x.ts"]);
  expect(offenders(planted, /\b(effectState|rowEffects|rowsOfAction)\b/, RULE_USERS)).toEqual(["src/pipeline/y.ts"]);
  expect(offenders(planted, /effects\.json|lake-base/, TABLE_READERS)).toEqual(["src/server/z.ts"]);
});

const WORLD_WRITERS = ["src/synth/build.ts", "src/modules/effects-world.ts", "src/modules/response/host.ts"];
test("the execute stage's writer (the action host) is the only other importer of the world lake's module, and the stage, its commands and the server reach it only through the host's interface", () => {
  expect(offenders(ALL, /from "[^"]*effects-world"/, WORLD_WRITERS)).toEqual([]);
  expect(ALL.find((x) => x.file === "src/modules/response/host.ts")?.text).toMatch(/effects-world/);
  for (const file of ["src/pipeline/actions.ts", "src/pipeline/stages/execute.ts", "src/server/actions.ts", "src/core/verify-actions.ts"]) {
    const text = ALL.find((x) => x.file === file)?.text;
    if (text !== undefined) expect(text, file).not.toMatch(/effects-world|effect-table|world-paths|response\/host|core\/effects"|\.\/effects"/);
  }
});

test("a planted bypass of the host (a stage, a command, verify or a route importing the world's writer) is caught by the same scan", () => {
  const planted = [
    { file: "src/pipeline/stages/execute.ts", text: 'import { enterAction } from "../../modules/effects-world";' },
    { file: "src/pipeline/actions.ts", text: 'import { applyWorld } from "../modules/effects-world";' },
    { file: "src/server/actions.ts", text: 'import { makeActionHost } from "../modules/response/host"; import { x } from "../modules/effects-world";' },
    { file: "src/core/verify-actions.ts", text: 'import { loadEffectTable } from "../modules/effect-table";' },
  ];
  expect(offenders(planted, /from "[^"]*effects-world"/, WORLD_WRITERS)).toEqual(["src/pipeline/stages/execute.ts", "src/pipeline/actions.ts", "src/server/actions.ts"]);
  const blind = planted.filter((x) => /^src\/(agents|pipeline|server|web)\//.test(x.file) || /^src\/core\/(verify|verify-)/.test(x.file));
  expect(offenders(blind, /effect-table|effects-world|world-paths|core\/effects"|\.\/effects"/, [])).toHaveLength(4);
});
