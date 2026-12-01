// Slice 22, Task 4 (step 1): `synth build --org [--variants N]` makes a stack-org setup: the stack setup plus the org overlay (synth/layouts/stack-org over synth/layouts/stack),
// its own case-type list, the keys recorded only when set; refused without the stack layout; every older setup unchanged (the pins in org-pins.test.ts).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { loadConfig } from "../../src/modules/config";
import { buildSetup, CASE_TYPES_OF } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { setupOf, SynthRefused } from "../../src/synth/setup";
import { cleanEnv } from "../helpers/clean-env";
import { scratchDir } from "../helpers/scratch";

const REPO = join(import.meta.dir, "..", "..");
const ORG = { ...TINY_PARAMS, layout: "stack" as const, org: true as const };
const TINY_ARGS = ["--seed", "15", "--start", "2026-10-01", "--days", "4", "--users", "12", "--hosts", "16", "--sites", "2", "--volume", "0.05", "--scale", "50000"];

let tmp: string;
let org: Built;
let org2: Built;
beforeAll(() => {
  tmp = scratchDir("org-setup-");
  org = buildSetup(join(tmp, "o1"), { params: ORG, model: "scripted" }, null);
  org2 = buildSetup(join(tmp, "o2"), { params: { ...ORG, variants: 2 }, model: "scripted" }, null);
});
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

function cli(args: string[]): { code: number | null; out: string; err: string } {
  const home = join(tmp, "home");
  mkdirSync(home, { recursive: true });
  const r = Bun.spawnSync(["bun", "run", join(REPO, "src", "cli", "synth.ts"), ...args], { cwd: REPO, timeout: 120_000, env: cleanEnv(home), stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}

test("an org setup has its own case-type list: the stack's and the three org types, by id", () => {
  const want = [...CASE_TYPES_OF.stack, "access-review", "capability-test", "connectivity-issue"].sort();
  expect((CASE_TYPES_OF as Record<string, readonly string[]>).org).toEqual(want);
  expect(want).toHaveLength(21);
});

test("an org setup records org true (and variants only when set), loads clean, and is a setup of this format", () => {
  expect(org.setup.params).toMatchObject({ layout: "stack", org: true });
  expect(Object.keys(org.setup.params)).not.toContain("variants");
  expect(org2.setup.params).toMatchObject({ layout: "stack", org: true, variants: 2 });
  for (const b of [org, org2]) {
    const config = loadConfig({ path: join(b.dir, "config.yaml"), env: {}, home: b.dir });
    expect(setupOf(config).setup.params).toEqual(b.setup.params);
  }
});

test("an org setup's root holds the org overlay over the stack's, and PATH's org catalogue", () => {
  const root = join(org.dir, "root");
  for (const f of ["loops/access-review.yaml", "loops/connectivity-diagnose.yaml", "loops/capability-rnd.yaml", "orgs/acme.yaml", "case-types.yaml", "pivots-org.yaml"]) expect(existsSync(join(root, f)), f).toBe(true);
  // the stack overlay is under it: a stack loop is still there, unchanged
  expect(readFileSync(join(root, "context", "stack-controls.yaml"), "utf8")).toBe(readFileSync(join(REPO, "synth", "layouts", "stack", "context", "stack-controls.yaml"), "utf8"));
  expect(existsSync(join(root, "loops", "control-assessment.yaml"))).toBe(true);
});

test("the build is refused without the stack layout, for variants outside 2 to 4 and for variants without org; nothing is left behind", () => {
  const refuse = (params: Record<string, unknown>, text: string): void => {
    const dir = join(tmp, `refused-${Math.abs(JSON.stringify(params).split("").reduce((a, c) => a * 31 + c.charCodeAt(0) | 0, 7))}`);
    let thrown: unknown = null;
    try { buildSetup(dir, { params: params as never, model: "scripted" }, null); } catch (e) { thrown = e; }
    expect(thrown).toBeInstanceOf(SynthRefused);
    expect((thrown as Error).message).toContain(text);
    expect(existsSync(dir)).toBe(false);
  };
  refuse({ ...TINY_PARAMS, org: true }, "needs the stack layout");
  refuse({ ...TINY_PARAMS, layout: "stack", variants: 2 }, "variants needs org");
  refuse({ ...ORG, variants: 5 }, "variants must be a whole number from 2 to 4");
  refuse({ ...ORG, variants: 1 }, "variants must be a whole number from 2 to 4");
});

test("a setup file with an org or variants key of another kind is not a setup (isSetup accepts exactly org true and variants 2 to 4)", () => {
  const file = join(org2.dir, "synth.json");
  const good = readFileSync(file, "utf8");
  const config = loadConfig({ path: join(org2.dir, "config.yaml"), env: {}, home: org2.dir });
  try {
    for (const [patch, label] of [[{ org: false }, "org false"], [{ org: "yes" }, "org text"], [{ variants: 7 }, "variants 7"], [{ variants: "2" }, "variants text"], [{ variants: 1 }, "variants 1"]] as const) {
      const j = JSON.parse(good) as { params: Record<string, unknown> };
      Object.assign(j.params, patch);
      writeFileSync(file, JSON.stringify(j));
      expect(() => setupOf(config), label).toThrow(SynthRefused);
    }
    const j = JSON.parse(good) as { params: Record<string, unknown> };
    delete j.params.org;
    writeFileSync(file, JSON.stringify(j));
    expect(() => setupOf(config), "variants without org").toThrow(SynthRefused);
  } finally {
    writeFileSync(file, good);
  }
  expect(() => setupOf(config)).not.toThrow();
});

test("the CLI: build --org [--variants N] needs --layout stack; --variants needs --org; the usage names both", () => {
  const dir = join(tmp, "cli-org");
  const ok = cli(["build", dir, "--scripted", ...TINY_ARGS, "--layout", "stack", "--org", "--variants", "2"]);
  expect(ok.err).toBe("");
  expect(ok.code).toBe(0);
  expect(ok.out).toContain("org=true variants=2");
  expect(cli(["build", join(tmp, "x1"), "--scripted", ...TINY_ARGS, "--org"]).code).not.toBe(0);
  const noOrg = cli(["build", join(tmp, "x2"), "--scripted", ...TINY_ARGS, "--layout", "stack", "--variants", "2"]);
  expect(noOrg.code).toBe(2);
  expect(noOrg.err).toContain("--variants is for --org");
  expect(cli(["build", join(tmp, "x3"), "--scripted", ...TINY_ARGS, "--layout", "stack", "--org", "--variants", "x"]).code).toBe(2);
  expect(cli(["--help"]).err).toContain("[--org [--variants N]]");
  expect(existsSync(join(tmp, "x1"))).toBe(false);
});
