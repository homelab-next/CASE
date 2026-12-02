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
  expect(offenders(ALL, /from "[^"]*effects-world"/, ["src/synth/build.ts", "src/modules/effects-world.ts", "src/modules/response/host.ts", "src/synth/effects-answer.ts"])).toEqual([]);
});

test("no stage, tool, route, verify or discipline code imports the effect layer at all", () => {
  const blind = ALL.filter((x) => /^src\/(agents|pipeline|server|web)\//.test(x.file) || /^src\/core\/(verify|verify-)/.test(x.file) || /^src\/synth\/(discipline|discriminate)/.test(x.file));
  expect(blind.length).toBeGreaterThan(20);
  expect(offenders(blind, /effect-table|effects-world|world-paths|core\/effects"|\.\/effects"/, [])).toEqual([]);
});

test("the Judge is imported only by `synth answer` and the CLI; no stage, tool, route, verify, discipline or world code imports it, and it is the one reader of the table beside the world lake", () => {
  expect(offenders(ALL, /from "[^"]*effects-answer"/, ["src/synth/answer.ts", "src/cli/synth.ts", "src/synth/effects-answer.ts"])).toEqual([]);
  const blind = ALL.filter((x) => /^src\/(agents|pipeline|server|web)\//.test(x.file) || /^src\/core\//.test(x.file) || /^src\/synth\/(discipline|discriminate)/.test(x.file));
  expect(offenders(blind, /from "[^"]*effects-answer"/, [])).toEqual([]);
  const planted = [{ file: "src/pipeline/y.ts", text: 'import { effectLabel } from "../synth/effects-answer";' }, { file: "src/synth/discipline.ts", text: 'import { effectsCheck } from "./effects-answer";' }];
  expect(offenders(planted, /from "[^"]*effects-answer"/, ["src/synth/answer.ts", "src/cli/synth.ts"])).toEqual(["src/pipeline/y.ts", "src/synth/discipline.ts"]);
});

test("the one connector is the simulator and the action module imports no network connector", () => {
  const conn = ALL.filter((x) => /^src\/modules\/response\//.test(x.file) && /^\s*(export\s+)?const CONNECTORS\b/m.test(x.text));
  expect(conn.map((x) => x.file)).toEqual(["src/modules/response/connector.ts"]);
  expect(ALL.find((x) => x.file === "src/modules/response/connector.ts")!.text).toMatch(/CONNECTORS[^=]*=\s*\[\s*SIMULATOR\s*\]|CONNECTORS[^=]*=\s*\[[^\],]*\]/);
  for (const f of ["src/pipeline/actions.ts", "src/pipeline/stages/execute.ts", "src/core/actions.ts", "src/core/actstore.ts", "src/modules/response/simulator.ts"]) {
    const text = ALL.find((x) => x.file === f)?.text ?? "";
    expect(text, f).not.toMatch(/from "node:(net|http|https|tls|dgram|dns)"|from "(undici|axios|ssh2|node-fetch)"|\bfetch\(|Bun\.(connect|listen|serve)|WebSocket/);
  }
});

test("the scan itself catches a planted violation", () => {
  const planted = [{ file: "src/agents/tools/x.ts", text: 'import { loadEffectTable } from "../../modules/effect-table";' }, { file: "src/pipeline/y.ts", text: "const t = effectState(table, actions);" }, { file: "src/server/z.ts", text: 'readFileSync("truth/effects.json")' }];
  expect(offenders(planted, /from "[^"]*effect-table"/, TABLE_READERS)).toEqual(["src/agents/tools/x.ts"]);
  expect(offenders(planted, /\b(effectState|rowEffects|rowsOfAction)\b/, RULE_USERS)).toEqual(["src/pipeline/y.ts"]);
  expect(offenders(planted, /effects\.json|lake-base/, TABLE_READERS)).toEqual(["src/server/z.ts"]);
});

const WORLD_WRITERS = ["src/synth/build.ts", "src/modules/effects-world.ts", "src/modules/response/host.ts", "src/synth/effects-answer.ts"];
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

// slice 25 review (third), finding 3: the raw appliers of the world (every store entry straight to the lake) are private to the world module; the only way another module rebuilds the world is the proof-filtered `rebuildWorld`,
// which takes the proof as a required argument.
const RAW_WORLD = /\b(reconcileWorld|applyWorld)\b/;
test("the raw world appliers are not exported and no other module names them; the one rebuild takes the proof", () => {
  const world = ALL.find((x) => x.file === "src/modules/effects-world.ts")!.text;
  expect(world).not.toMatch(/export (async )?function (reconcileWorld|applyWorld)\b|export \{[^}]*\b(reconcileWorld|applyWorld)\b/);
  expect(world).toMatch(/export function rebuildWorld\([^)]*caseDirOf:/);
  expect(offenders(ALL, RAW_WORLD, ["src/modules/effects-world.ts"])).toEqual([]);
});

test("a planted use of a raw world applier is caught by the same scan", () => {
  const planted = [
    { file: "src/modules/response/host.ts", text: 'import { reconcileWorld } from "../effects-world";' },
    { file: "src/server/y.ts", text: "applyWorld(dir, store.state.entries);" },
    { file: "src/modules/effects-world.ts", text: "function applyWorld() {}" },
  ];
  expect(offenders(planted, RAW_WORLD, ["src/modules/effects-world.ts"])).toEqual(["src/modules/response/host.ts", "src/server/y.ts"]);
  expect("export function reconcileWorld(dir, store) {}").toMatch(/export (async )?function (reconcileWorld|applyWorld)\b/);
});

test("every store entry made in src passes the source check (a call of `.enter(` with no check is a planted bypass the scan catches)", () => {
  const calls = ALL.flatMap((x) => (x.file === "src/core/actstore.ts" ? [] : [...x.text.matchAll(/\b(?:store\(\)|wb\.actions|store|actions)\.enter\(([^;]*)\)/g)].map((m) => ({ file: x.file, args: m[1]! }))));
  expect(calls.length).toBeGreaterThan(0);
  expect(calls.filter((c) => !/=>/.test(c.args) && !/\bcheck\b/.test(c.args)).map((c) => c.file)).toEqual([]);
  expect("store().enter(source, req)").toMatch(/\.enter\(([^;]*)\)/);
});

// slice 25, fourth review, finding 2: the proof-free check a store-only test passes (NO_CHECK) lives in tests/helpers and nowhere in src; no file of src reaches into tests/; every `.enter(` of the action store in src passes a named check
// (the type makes the argument required, so an alias or a destructured receiver cannot leave it out; the scan also refuses a constant-null lambda in its place).
test("no file of src imports from tests/ (the proof-free check cannot reach production code), and the check's constant lives only in tests/helpers", () => {
  expect(ALL.filter((x) => /from "(\.\.?\/)+tests\/|from "[^"]*\/tests\/helpers/.test(x.text) || /\bNO_CHECK\b/.test(x.text)).map((x) => x.file)).toEqual([]);
  const planted = [{ file: "src/modules/x.ts", text: 'import { NO_CHECK } from "../../tests/helpers/no-check";' }];
  expect(planted.filter((x) => /from "(\.\.?\/)+tests\/|from "[^"]*\/tests\/helpers/.test(x.text)).map((x) => x.file)).toEqual(["src/modules/x.ts"]);
});

test("a store entry in src never passes a constant-null check in place of the source's proof", () => {
  const calls = ALL.flatMap((x) => (x.file === "src/core/actstore.ts" ? [] : [...x.text.matchAll(/\.enter\(([^;]*)\)/g)].map((m) => ({ file: x.file, args: m[1]! }))));
  expect(calls.filter((c) => /=>\s*(null|undefined)\b|\(\)\s*=>\s*\{\s*return null/.test(c.args)).map((c) => c.file)).toEqual([]);
  expect("s.enter(src, req, () => null)").toMatch(/=>\s*(null|undefined)\b/);
});
