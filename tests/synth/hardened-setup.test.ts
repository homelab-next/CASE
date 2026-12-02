// `synth build --hardened` (PATH v0.12.0's opt-in build parameter): the setup records `hardened: true` only when set, only on the stack layout, and a setup file with any other
// `hardened` is not a setup of this format. Default builds record no such key. Synthetic only; built under the scratch folder.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { TINY_PARAMS } from "pivot/synth/params";
import { loadConfig } from "../../src/modules/config";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { setupOf, SynthRefused } from "../../src/synth/setup";
import { cleanEnv } from "../helpers/clean-env";
import { scratchDir } from "../helpers/scratch";

const REPO = join(import.meta.dir, "..", "..");
const CLI = join(REPO, "src", "cli", "synth.ts");
// a hardened build keeps more queue items than a default one, so the default TINY company's seed script is over the 1 MiB read limit; this one is smaller (10 users, 12 hosts)
const TINY = ["--seed", "15", "--start", "2026-10-01", "--days", "4", "--users", "10", "--hosts", "12", "--sites", "2", "--volume", "0.02", "--scale", "50000"];
const SMALL = { ...TINY_PARAMS, users: 10, hosts: 12, volume: 0.02 };
let tmp: string;
let hard: Built;
let plain: Built;
const run = (args: string[]): { code: number | null; out: string; err: string } => {
  const r = Bun.spawnSync(["bun", "run", CLI, ...args], { cwd: REPO, timeout: 120_000, env: cleanEnv(join(tmp, "home")), stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};

beforeAll(() => {
  tmp = scratchDir("hardened-setup-");
  hard = buildSetup(join(tmp, "hard"), { params: { ...SMALL, layout: "stack", hardened: true }, model: "scripted" }, null);
  plain = buildSetup(join(tmp, "plain"), { params: { ...SMALL, layout: "stack" }, model: "scripted" }, null);
}, 600_000);
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

test("a hardened stack setup records hardened true, loads, and a default stack setup records no such key", () => {
  expect(hard.setup.params).toMatchObject({ layout: "stack", hardened: true });
  expect(Object.keys(plain.setup.params)).not.toContain("hardened");
  const config = loadConfig({ path: hard.config, env: {}, home: tmp });
  expect(setupOf(config).setup.params.hardened).toBe(true);
});

test("the build is refused unless the layout is stack, or when hardened is not a boolean; nothing is left behind", () => {
  for (const [name, params, want] of [
    ["generic", { ...TINY_PARAMS, hardened: true }, "hardened needs the stack layout"],
    ["string", { ...TINY_PARAMS, layout: "stack", hardened: "yes" }, "hardened must be true or false"],
  ] as const) {
    const dir = join(tmp, `refused-${name}`);
    let thrown: unknown = null;
    try { buildSetup(dir, { params: params as never, model: "scripted" }, null); } catch (e) { thrown = e; }
    expect(thrown, name).toBeInstanceOf(SynthRefused);
    expect((thrown as Error).message).toContain(want);
    expect(existsSync(dir)).toBe(false);
  }
});

test("a setup file whose hardened is not true, or is on a generic layout, is not a setup of this format", () => {
  const file = join(hard.dir, "synth.json");
  const good = readFileSync(file, "utf8");
  const config = loadConfig({ path: hard.config, env: {}, home: tmp });
  try {
    const j = JSON.parse(good) as { params: Record<string, unknown> };
    const { layout: _l, ...generic } = j.params;
    for (const params of [{ ...j.params, hardened: false }, { ...j.params, hardened: "yes" }, { ...j.params, hardened: 1 }, { ...generic, hardened: true }]) {
      writeFileSync(file, JSON.stringify({ ...j, params }));
      expect(() => setupOf(config), JSON.stringify(params)).toThrow(SynthRefused);
    }
  } finally { writeFileSync(file, good); }
  expect(setupOf(config).setup.params.hardened).toBe(true);
});

test("synth build --hardened passes the flag on and show prints it; --hardened needs --layout stack", () => {
  mkdirp();
  const dir = join(tmp, "cli-hard");
  const b = run(["build", dir, "--scripted", ...TINY, "--layout", "stack", "--hardened"]);
  expect({ code: b.code, err: b.err }).toEqual({ code: 0, err: "" });
  expect(b.out).toContain("hardened=true");
  const s = run(["show", "--config", join(dir, "config.yaml")]);
  expect(s.code).toBe(0);
  expect(s.out).toContain("hardened=true");
  expect(JSON.parse(readFileSync(join(dir, "synth.json"), "utf8")).params.hardened).toBe(true);
  const refused = run(["build", join(tmp, "cli-never"), "--scripted", ...TINY, "--hardened"]);
  expect(refused.code).toBe(2);
  expect(refused.err).toContain("--hardened is for --layout stack");
  expect(existsSync(join(tmp, "cli-never"))).toBe(false);
});

function mkdirp(): void { try { require("node:fs").mkdirSync(join(tmp, "home")); } catch { /* exists */ } }
