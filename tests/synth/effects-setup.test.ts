// `synth build --effects` (PATH v0.13.0's opt-in parameter, slice 25): the setup records `effects: true` only when set and only on the stack layout; the build keeps the pristine
// lake in truth/ and serves a world lake copy in which every response beat's rows start absent; a setup built without it has none of this. Synthetic only; built small under the scratch folder.
import { Database } from "bun:sqlite";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { TINY_PARAMS } from "pivot/synth/params";
import { readLakeCatalog } from "pivot/synth/format";
import { preflight } from "../../src/cli/preflight";
import { loadConfig } from "../../src/modules/config";
import { loadEffectTable } from "../../src/modules/effect-table";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { setupOf, SynthRefused } from "../../src/synth/setup";
import { cleanEnv } from "../helpers/clean-env";
import { scratchDir } from "../helpers/scratch";

const REPO = join(import.meta.dir, "..", "..");
const CLI = join(REPO, "src", "cli", "synth.ts");
const TINY = ["--seed", "15", "--start", "2026-10-01", "--days", "4", "--users", "10", "--hosts", "12", "--sites", "2", "--volume", "0.02", "--scale", "50000"];
const SMALL = { ...TINY_PARAMS, users: 10, hosts: 12, volume: 0.02 };
let tmp: string;
let eff: Built;
let plain: Built;
const run = (args: string[]): { code: number | null; out: string; err: string } => {
  const r = Bun.spawnSync(["bun", "run", CLI, ...args], { cwd: REPO, timeout: 120_000, env: cleanEnv(join(tmp, "home")), stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const count = (file: string, table: string): number => {
  const db = new Database(file, { readonly: true });
  try { return (db.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n; } finally { db.close(); }
};

beforeAll(() => {
  tmp = scratchDir("effects-setup-");
  eff = buildSetup(join(tmp, "eff"), { params: { ...SMALL, layout: "stack", effects: true }, model: "scripted" }, null);
  plain = buildSetup(join(tmp, "plain"), { params: { ...SMALL, layout: "stack" }, model: "scripted" }, null);
}, 600_000);
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

test("an effects setup records effects true and loads; a default stack setup records no such key", () => {
  expect(eff.setup.params).toMatchObject({ layout: "stack", effects: true });
  expect(Object.keys(plain.setup.params)).not.toContain("effects");
  const config = loadConfig({ path: eff.config, env: {}, home: tmp });
  expect(setupOf(config).setup.params.effects).toBe(true);
});

test("a setup file whose effects is not true, or is on a generic layout, is not a setup of this format", () => {
  const file = join(eff.dir, "synth.json");
  const good = readFileSync(file, "utf8");
  const config = loadConfig({ path: eff.config, env: {}, home: tmp });
  try {
    const j = JSON.parse(good) as { params: Record<string, unknown> };
    const { layout: _l, ...generic } = j.params;
    for (const params of [{ ...j.params, effects: false }, { ...j.params, effects: "yes" }, { ...j.params, effects: 1 }, { ...j.params, effects: null }, { ...generic, effects: true }]) {
      writeFileSync(file, JSON.stringify({ ...j, params }));
      expect(() => setupOf(config), JSON.stringify(params)).toThrow(SynthRefused);
    }
  } finally { writeFileSync(file, good); }
  expect(setupOf(config).setup.params.effects).toBe(true);
});

test("the build is refused unless the layout is stack, or when effects is not a boolean, or when the lake would be over 1.2 GB; nothing is left behind", () => {
  for (const [name, params, want] of [
    ["generic", { ...TINY_PARAMS, effects: true }, "effects needs the stack layout"],
    ["string", { ...TINY_PARAMS, layout: "stack", effects: "yes" }, "effects must be true or false"],
    ["big", { ...TINY_PARAMS, layout: "stack", effects: true, days: 40, hosts: 300, users: 200, sites: 3, volume: 1 }, "over the effects limit"],
  ] as const) {
    const dir = join(tmp, `refused-${name}`);
    let thrown: unknown = null;
    try { buildSetup(dir, { params: params as never, model: "scripted" }, null); } catch (e) { thrown = e; }
    expect(thrown, name).toBeInstanceOf(SynthRefused);
    expect((thrown as Error).message).toContain(want);
    expect(existsSync(dir)).toBe(false);
  }
});

test("the pristine lake is kept in truth/ and the world lake is a copy of it with every response beat's rows absent, rowids unchanged, and nothing else removed", () => {
  const base = join(eff.dir, "truth", "lake-base.sqlite"), world = join(eff.dir, "lake.sqlite");
  expect(existsSync(base)).toBe(true);
  const table = loadEffectTable(eff.dir);
  if (typeof table === "string") throw new Error(table);
  const response = table.beats.filter((b) => b.role === "response");
  expect(response.length).toBeGreaterThan(0);
  const hidden = new Map<string, Set<number>>();
  for (const b of response) for (const r of b.rows) hidden.set(r.table, (hidden.get(r.table) ?? new Set()).add(r.rowid));
  const db = new Database(base, { readonly: true }), wdb = new Database(world, { readonly: true });
  try {
    expect(readLakeCatalog(db)?.digest).toBe(eff.setup.digest);
    expect(readLakeCatalog(wdb)?.digest).toBe(eff.setup.digest);
    for (const [t, ids] of hidden) {
      const baseN = (db.query(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n;
      const worldN = (wdb.query(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n;
      expect(worldN, t).toBe(baseN - ids.size);
      for (const id of ids) expect(wdb.query(`SELECT count(*) AS n FROM ${t} WHERE rowid = ?`).get(id), `${t} ${id}`).toEqual({ n: 0 });
      // a row that stays has the same rowid and the same content in both
      const keep = db.query(`SELECT rowid AS r, * FROM ${t} WHERE rowid NOT IN (${[...ids].join(",")}) ORDER BY rowid LIMIT 50`).all();
      for (const row of keep as { r: number }[]) expect(wdb.query(`SELECT rowid AS r, * FROM ${t} WHERE rowid = ?`).get(row.r)).toEqual(row as never);
    }
    // the harm and collateral rows are all present at the start, and response_actions is empty in both
    for (const b of table.beats.filter((x) => x.role !== "response")) for (const r of b.rows) expect(wdb.query(`SELECT count(*) AS n FROM ${r.table} WHERE rowid = ?`).get(r.rowid)).toEqual({ n: 1 });
  } finally { db.close(); wdb.close(); }
  expect(count(base, "response_actions")).toBe(0);
  expect(count(world, "response_actions")).toBe(0);
});

test("the configuration names the action store inside the data folder; a default setup names none and holds no pristine lake", () => {
  const config = loadConfig({ path: eff.config, env: {}, home: tmp });
  expect(config.actions.store).toBe(join(eff.dir, "data", "actions"));
  expect(readFileSync(eff.config, "utf8")).toContain("actions: { store: ./data/actions }");
  expect(readFileSync(plain.config, "utf8")).not.toContain("actions");
  expect(existsSync(join(plain.dir, "truth", "lake-base.sqlite"))).toBe(false);
  expect(existsSync(join(plain.dir, "data", "actions"))).toBe(false);
  expect(existsSync(join(plain.dir, "truth", "effects.json"))).toBe(false);
});

test("the catalogue overlay: the response-actions source and its pivot are in the root of an effects setup only", () => {
  expect(existsSync(join(eff.dir, "root", "sources", "response-actions.yaml"))).toBe(true);
  expect(readFileSync(join(eff.dir, "root", "pivots-effects.yaml"), "utf8")).toContain("host_to_response_actions");
  expect(existsSync(join(plain.dir, "root", "sources", "response-actions.yaml"))).toBe(false);
  expect(statSync(join(eff.dir, "lake.sqlite")).size).toBeGreaterThan(0);
});

test("synth build --effects passes the flag on, prints the world-lake notice, and show prints it; --effects needs --layout stack", () => {
  const dir = join(tmp, "cli-eff");
  const b = run(["build", dir, "--scripted", ...TINY, "--layout", "stack", "--effects"]);
  expect({ code: b.code, err: b.err }).toEqual({ code: 0, err: "" });
  expect(b.out).toContain("effects=true");
  expect(b.out).toContain("world lake");
  const s = run(["show", "--config", join(dir, "config.yaml")]);
  expect(s.code).toBe(0);
  expect(s.out).toContain("effects=true");
  expect(JSON.parse(readFileSync(join(dir, "synth.json"), "utf8")).params.effects).toBe(true);
  const bad = run(["build", join(tmp, "cli-eff-bad"), "--scripted", ...TINY, "--effects"]);
  expect(bad.code).not.toBe(0);
  expect(bad.err).toContain("--effects is for --layout stack");
  expect(existsSync(join(tmp, "cli-eff-bad"))).toBe(false);
}, 180_000);

test("preflight of an effects setup says what effects means and its caps; a default setup has no such line", async () => {
  const lines = async (config: string): Promise<{ name: string; level: string; detail: string }[]> =>
    (await preflight(["--config", config, "--no-question"], { env: {}, home: tmp, repoRoot: REPO })).checks.filter((c) => c.name === "effects");
  const on = await lines(eff.config);
  expect(on).toHaveLength(1);
  expect(on[0]!.level).toBe("ok");
  for (const word of ["world lake", "simulator", "synthetic", "8 actions a case", "64 a setup", "5000"]) expect(on[0]!.detail).toContain(word);
  expect(await lines(plain.config)).toEqual([]);
}, 120_000);
