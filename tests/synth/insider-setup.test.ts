// Slice 23, Task 3 (steps 1 and 2): `synth build --org --insider` makes a stack-org-insider setup: the org overlay plus synth/layouts/stack-insider (four more seats and their personas, its own
// case-type list), the key recorded only when set, refused without --org; PATH's four modelled sources come from its catalogue. With --insider off every older setup is byte-identical (the pins
// in org-pins.test.ts and insider-pins.test.ts). Synthetic only; built under the scratch folder.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { loadConfig } from "../../src/modules/config";
import { orgOf, orgProblem } from "../../src/core/org";
import { orgKinds } from "../../src/reference/roles";
import { buildSetup, CASE_TYPES_OF } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { setupOf, SynthRefused } from "../../src/synth/setup";
import { cleanEnv } from "../helpers/clean-env";
import { scratchDir } from "../helpers/scratch";

const REPO = join(import.meta.dir, "..", "..");
const INSIDER = { ...TINY_PARAMS, layout: "stack" as const, org: true as const, insider: true as const };
const TINY_ARGS = ["--seed", "15", "--start", "2026-10-01", "--days", "4", "--users", "12", "--hosts", "16", "--sites", "2", "--volume", "0.05", "--scale", "50000"];

let tmp: string;
let ins: Built;
beforeAll(() => {
  tmp = scratchDir("insider-setup-");
  ins = buildSetup(join(tmp, "i1"), { params: INSIDER, model: "scripted" }, null);
});
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

function cli(args: string[]): { code: number | null; out: string; err: string } {
  const home = join(tmp, "home");
  mkdirSync(home, { recursive: true });
  const r = Bun.spawnSync(["bun", "run", join(REPO, "src", "cli", "synth.ts"), ...args], { cwd: REPO, timeout: 120_000, env: cleanEnv(home), stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}

test("an insider setup has its own case-type list: the org's twenty-one and six more, by id", () => {
  const want = [...CASE_TYPES_OF.org, "breach-assessment", "deconfliction", "file-activity", "insider-inquiry", "legal-review", "remote-session"].sort();
  expect((CASE_TYPES_OF as Record<string, readonly string[]>).insider).toEqual(want);
  expect(want).toHaveLength(27);
  expect(CASE_TYPES_OF.org).toHaveLength(21);
});

test("an insider setup records insider true after org, loads clean, and is a setup of this format", () => {
  expect(ins.setup.params).toMatchObject({ layout: "stack", org: true, insider: true });
  const config = loadConfig({ path: join(ins.dir, "config.yaml"), env: {}, home: ins.dir });
  expect(setupOf(config).setup.params).toEqual(ins.setup.params);
});

test("an insider setup's root holds the insider overlay over the org's, and PATH's four modelled sources", () => {
  const root = join(ins.dir, "root");
  for (const f of ["orgs/acme.yaml", "case-types.yaml", "loops/access-review.yaml", "pivots-org.yaml"]) expect(existsSync(join(root, f)), f).toBe(true);
  const sources = readFileSync(join(root, "sources", "org-access.yaml"), "utf8");
  expect(sources.length).toBeGreaterThan(0);
  const all = Bun.spawnSync(["grep", "-rlE", "badge_events|file_access|data_inventory|exercise_registry", join(root, "sources")]).stdout.toString();
  expect(all.length).toBeGreaterThan(0);
});

test("the insider org keeps the org's seats and adds counsel, privacy-officer, hr-partner and white-cell with one synthetic persona each", () => {
  const root = join(ins.dir, "root");
  const insider = Bun.YAML.parse(readFileSync(join(root, "orgs", "acme.yaml"), "utf8")) as Record<string, unknown>;
  const org = Bun.YAML.parse(readFileSync(join(REPO, "synth", "layouts", "stack-org", "orgs", "acme.yaml"), "utf8")) as Record<string, unknown>;
  expect(orgProblem(insider, { synthetic: true, ...orgKinds() })).toBeNull();
  const seats = insider.seats as { id: string; work_roles: string[]; acts_as: string[]; views: string[] }[];
  const old = org.seats as { id: string }[];
  expect(seats.slice(0, old.length)).toEqual(old as never);
  const added = seats.slice(old.length);
  expect(added.map((s) => s.id)).toEqual(["counsel", "privacy-officer", "hr-partner", "white-cell"]);
  expect(added.find((s) => s.id === "counsel")).toMatchObject({ work_roles: ["OG-WRL-006"], acts_as: ["counsel"] });
  expect(added.find((s) => s.id === "privacy-officer")).toMatchObject({ work_roles: ["OG-WRL-008"], acts_as: ["privacy-officer"] });
  // the HR partner signs (a seat kind of its own, with no work role: slice 23, task 4a); the white cell signs the deconfliction's publish gate (a seat kind with no work role, slice 23 task 4b)
  expect(added.find((s) => s.id === "hr-partner")).toMatchObject({ work_roles: [], acts_as: ["hr-partner"], views: ["requester"] });
  expect(added.find((s) => s.id === "white-cell")).toMatchObject({ work_roles: [], acts_as: ["white-cell"], views: ["requester"] });
  const personas = insider.personas as { id: string; seat: string }[];
  const oldPersonas = org.personas as { id: string }[];
  expect(personas.slice(0, oldPersonas.length)).toEqual(oldPersonas as never);
  expect(personas.slice(oldPersonas.length).map((p) => p.seat)).toEqual(["counsel", "privacy-officer", "hr-partner", "white-cell"]);
  expect(insider.synthetic).toBe(true);
  // the person holds none of the four seats: only a persona signs for them, in a synthetic setup
  const persons = insider.persons as { id: string; holds: { seat: string }[] }[];
  for (const p of persons) for (const h of p.holds) expect(["counsel", "privacy-officer", "hr-partner", "white-cell"]).not.toContain(h.seat);
  // the org loads in the setup's own configuration (the server would not start otherwise)
  const config = loadConfig({ path: join(ins.dir, "config.yaml"), env: {}, home: ins.dir });
  expect(config.org).toBe("acme");
});

test("the build is refused without org, and a setup file with an insider key of another kind is not a setup; nothing is left behind", () => {
  const dir = join(tmp, "refused-1");
  let thrown: unknown = null;
  try { buildSetup(dir, { params: { ...TINY_PARAMS, layout: "stack", insider: true } as never, model: "scripted" }, null); } catch (e) { thrown = e; }
  expect(thrown).toBeInstanceOf(SynthRefused);
  expect((thrown as Error).message).toContain("insider needs org");
  expect(existsSync(dir)).toBe(false);
  const file = join(ins.dir, "synth.json");
  const good = readFileSync(file, "utf8");
  const config = loadConfig({ path: join(ins.dir, "config.yaml"), env: {}, home: ins.dir });
  try {
    for (const patch of [{ insider: false }, { insider: "yes" }, { insider: 1 }]) {
      const j = JSON.parse(good) as { params: Record<string, unknown> };
      writeFileSync(file, JSON.stringify({ ...j, params: { ...j.params, ...patch } }));
      expect(() => setupOf(config), JSON.stringify(patch)).toThrow(SynthRefused);
    }
    const j = JSON.parse(good) as { params: Record<string, unknown> };
    const { org: _org, ...rest } = j.params;
    writeFileSync(file, JSON.stringify({ ...j, params: rest }));
    expect(() => setupOf(config), "insider without org").toThrow(SynthRefused);
  } finally {
    writeFileSync(file, good);
  }
  expect(() => setupOf(config)).not.toThrow();
});

test("the CLI: build --insider needs --org; with both it builds, and the setup records insider", () => {
  const bad = cli(["build", join(tmp, "cli-bad"), "--layout", "stack", "--insider", "--scripted", ...TINY_ARGS]);
  expect(bad.code).not.toBe(0);
  expect(bad.err).toContain("--insider is for --org");
  expect(existsSync(join(tmp, "cli-bad"))).toBe(false);
  const ok = cli(["build", join(tmp, "cli-ok"), "--layout", "stack", "--org", "--insider", "--scripted", ...TINY_ARGS]);
  expect(ok.err).toBe("");
  expect(ok.code).toBe(0);
  const setup = JSON.parse(readFileSync(join(tmp, "cli-ok", "synth.json"), "utf8")) as { params: Record<string, unknown> };
  expect(setup.params.insider).toBe(true);
  expect(setup.params.org).toBe(true);
});

test("an org setup without --insider records no insider key and holds no insider seat or source", () => {
  const org = buildSetup(join(tmp, "plain"), { params: { ...TINY_PARAMS, layout: "stack", org: true }, model: "scripted" }, null);
  expect(Object.keys(org.setup.params)).not.toContain("insider");
  const text = readFileSync(join(org.dir, "root", "orgs", "acme.yaml"), "utf8");
  expect(text).not.toContain("hr-partner");
  expect(orgOf).toBeDefined();
});

test("an insider setup's product schema admits the compartments a product carries (labels from the cards it cites): a list of at most four of the fixed three; an org setup's schema does not", () => {
  const schemaOf = (dir: string): { schema: { properties: Record<string, unknown> } } => Bun.YAML.parse(readFileSync(join(dir, "root", "context", "schemas", "product.yaml"), "utf8")) as never;
  expect(schemaOf(ins.dir).schema.properties.compartments).toEqual({ type: "array", maxItems: 4, uniqueItems: true, items: { type: "string", enum: ["insider", "privileged-legal", "exercise"] } });
  const org = buildSetup(join(tmp, "o1"), { params: { ...TINY_PARAMS, layout: "stack" as const, org: true as const }, model: "scripted" }, null);
  expect(Object.keys(schemaOf(org.dir).schema.properties)).not.toContain("compartments");
});
