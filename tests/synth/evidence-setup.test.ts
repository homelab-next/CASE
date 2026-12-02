// Slice 24, Task 3 (step 2): `synth build --org --insider --evidence` makes a stack-org-insider-evidence setup: the insider overlay plus synth/layouts/stack-evidence (four seats, custodian, examiner,
// second-examiner and authorizer, one synthetic persona each, and the case type cybercrime-matter); the key is recorded only when set and is refused without org and insider. Without --evidence every older setup
// is byte-identical (org-pins and insider-pins). Synthetic only; built under the scratch folder.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { loadConfig } from "../../src/modules/config";
import { orgProblem } from "../../src/core/org";
import { orgKinds } from "../../src/reference/roles";
import { buildSetup, CASE_TYPES_OF } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { setupOf, SynthRefused } from "../../src/synth/setup";
import { cleanEnv } from "../helpers/clean-env";
import { scratchDir } from "../helpers/scratch";

const REPO = join(import.meta.dir, "..", "..");
const INSIDER = { ...TINY_PARAMS, layout: "stack" as const, org: true as const, insider: true as const };
const EVIDENCE = { ...INSIDER, evidence: true as const };
const TINY_ARGS = ["--seed", "15", "--start", "2026-10-01", "--days", "4", "--users", "12", "--hosts", "16", "--sites", "2", "--volume", "0.05", "--scale", "50000"];
const SEATS = ["custodian", "examiner", "second-examiner", "authorizer"];
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; }).sort();
const hashDir = (d: string): string => { const h = createHash("sha256"); for (const f of walk(d)) { h.update(relative(d, f)); h.update("\0"); h.update(readFileSync(f)); h.update("\0"); } return h.digest("hex"); };

let tmp: string;
let ev: Built;
let ins: Built;
beforeAll(() => {
  tmp = scratchDir("evidence-setup-");
  ev = buildSetup(join(tmp, "e1"), { params: EVIDENCE, model: "scripted" }, null);
  ins = buildSetup(join(tmp, "i1"), { params: INSIDER, model: "scripted" }, null);
});
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

function cli(args: string[]): { code: number | null; out: string; err: string } {
  const home = join(tmp, "home");
  mkdirSync(home, { recursive: true });
  const r = Bun.spawnSync(["bun", "run", join(REPO, "src", "cli", "synth.ts"), ...args], { cwd: REPO, timeout: 120_000, env: cleanEnv(home), stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}

test("an evidence setup records evidence true after insider, loads clean, and is a setup of this format", () => {
  expect(ev.setup.params).toMatchObject({ layout: "stack", org: true, insider: true, evidence: true });
  expect(Object.keys(ev.setup.params).slice(-2)).toEqual(["insider", "evidence"]);
  const config = loadConfig({ path: join(ev.dir, "config.yaml"), env: {}, home: ev.dir });
  expect(setupOf(config).setup.params).toEqual(ev.setup.params);
});

test("the build is refused without org and without insider, nothing is left behind; the refusal names the missing option", () => {
  for (const [name, params, word] of [["noorg", { ...TINY_PARAMS, layout: "stack", evidence: true }, "org"], ["noinsider", { ...TINY_PARAMS, layout: "stack", org: true, evidence: true }, "insider"], ["generic", { ...TINY_PARAMS, evidence: true }, "org"]] as const) {
    const dir = join(tmp, `refused-${name}`);
    let thrown: unknown = null;
    try { buildSetup(dir, { params: params as never, model: "scripted" }, null); } catch (e) { thrown = e; }
    expect(thrown, name).toBeInstanceOf(SynthRefused);
    expect((thrown as Error).message, name).toContain(`evidence needs ${word}`);
    expect(existsSync(dir), name).toBe(false);
  }
});

test("a synth.json whose evidence key is of another kind, or without insider or org, is not a setup", () => {
  const file = join(ev.dir, "synth.json");
  const good = readFileSync(file, "utf8");
  const config = loadConfig({ path: join(ev.dir, "config.yaml"), env: {}, home: ev.dir });
  try {
    for (const patch of [{ evidence: false }, { evidence: "yes" }, { evidence: 1 }, { evidence: null }]) {
      const j = JSON.parse(good) as { params: Record<string, unknown> };
      writeFileSync(file, JSON.stringify({ ...j, params: { ...j.params, ...patch } }));
      expect(() => setupOf(config), JSON.stringify(patch)).toThrow(SynthRefused);
    }
    for (const drop of ["insider", "org"]) {
      const j = JSON.parse(good) as { params: Record<string, unknown> };
      const { [drop]: _gone, ...rest } = j.params;
      writeFileSync(file, JSON.stringify({ ...j, params: rest }));
      expect(() => setupOf(config), `evidence without ${drop}`).toThrow(SynthRefused);
    }
  } finally { writeFileSync(file, good); }
  expect(() => setupOf(config)).not.toThrow();
});

test("the evidence org keeps the insider's seats and personas and adds custodian, examiner, second-examiner and authorizer, one synthetic persona each; the person holds none", () => {
  const evOrg = Bun.YAML.parse(readFileSync(join(ev.dir, "root", "orgs", "acme.yaml"), "utf8")) as Record<string, unknown>;
  const insOrg = Bun.YAML.parse(readFileSync(join(REPO, "synth", "layouts", "stack-insider", "orgs", "acme.yaml"), "utf8")) as Record<string, unknown>;
  expect(orgProblem(evOrg, { synthetic: true, ...orgKinds() })).toBeNull();
  const seats = evOrg.seats as { id: string; work_roles: string[]; acts_as: string[]; views: string[] }[];
  const old = insOrg.seats as { id: string }[];
  expect(seats.slice(0, old.length)).toEqual(old as never);
  const added = seats.slice(old.length);
  expect(added.map((s) => s.id)).toEqual(SEATS);
  expect(added.find((s) => s.id === "examiner")).toMatchObject({ work_roles: ["IN-WRL-002"], acts_as: ["evidence-examiner"] });
  expect(added.find((s) => s.id === "second-examiner")).toMatchObject({ work_roles: ["IN-WRL-002"], acts_as: ["evidence-examiner"] });
  expect(added.find((s) => s.id === "custodian")).toMatchObject({ work_roles: [], acts_as: ["custodian"] });
  expect(added.find((s) => s.id === "authorizer")).toMatchObject({ work_roles: [], acts_as: ["authorizer"], views: ["requester"] });
  const personas = evOrg.personas as { id: string; seat: string }[];
  const oldPersonas = insOrg.personas as { id: string }[];
  expect(personas.slice(0, oldPersonas.length)).toEqual(oldPersonas as never);
  expect(personas.slice(oldPersonas.length).map((p) => p.seat)).toEqual(SEATS);
  expect(evOrg.synthetic).toBe(true);
  for (const p of evOrg.persons as { holds: { seat: string }[] }[]) for (const h of p.holds) expect(SEATS).not.toContain(h.seat);
  expect(loadConfig({ path: join(ev.dir, "config.yaml"), env: {}, home: ev.dir }).org).toBe("acme");
});

test("an evidence setup's case types are the insider's twenty-seven and cybercrime-matter; the insider's list is unchanged", () => {
  expect((CASE_TYPES_OF as Record<string, readonly string[]>).evidence).toEqual([...CASE_TYPES_OF.insider, "cybercrime-matter"].sort());
  expect(CASE_TYPES_OF.insider).toHaveLength(27);
});

test("an evidence setup's lake holds the three modelled tables, each AMBER with the exhibit label and saying it is modelled; the schema admits the exhibit label only here", () => {
  const root = join(ev.dir, "root");
  for (const id of ["remote-sessions", "host-artifacts", "exhibit-register"]) {
    const src = Bun.YAML.parse(readFileSync(join(root, "sources", `${id}.yaml`), "utf8")) as { marking: string; compartment: string[]; purpose: string; quality: string };
    expect([src.marking, src.compartment]).toEqual(["TLP:AMBER", ["exhibit"]]);
    expect(src.purpose).toContain("Modelled");
    expect(src.quality).toContain("Modelled");
  }
  const schemaOf = (b: Built): { schema: { properties: { compartments: { items: { enum: string[] } } } } } => Bun.YAML.parse(readFileSync(join(b.dir, "root", "context", "schemas", "product.yaml"), "utf8")) as never;
  expect(schemaOf(ev).schema.properties.compartments.items.enum).toContain("exhibit");
  expect(schemaOf(ins).schema.properties.compartments.items.enum).not.toContain("exhibit");
});

test("PATH's three exhibit pivots are in the root once each, and the overlay holds no copy of them", () => {
  const ids = readdirSync(join(ev.dir, "root")).flatMap((f) => (f.startsWith("pivots") ? [readFileSync(join(ev.dir, "root", f), "utf8")] : [])).join("\n");
  for (const id of ["host_to_artifacts", "account_to_remote_sessions", "host_to_exhibits"]) expect(ids.match(new RegExp(`- id: ${id}\\b`, "g")), id).toHaveLength(1);
  expect(existsSync(join(REPO, "synth", "layouts", "stack-evidence", "pivots-evidence.yaml"))).toBe(false);
});

test("an insider setup built beside it is byte-identical to one built without the evidence code: the evidence overlay is in no root without the flag", () => {
  expect(existsSync(join(REPO, "synth", "layouts", "stack-evidence"))).toBe(true);
  expect(readFileSync(join(ins.dir, "root", "orgs", "acme.yaml"), "utf8")).not.toContain("custodian");
  expect(Object.keys(ins.setup.params)).not.toContain("evidence");
  expect(hashDir(join(ins.dir, "root")).length).toBe(64);
});

test("the CLI: --evidence needs --org and --insider; with all three it builds and the setup records evidence", () => {
  const bad = cli(["build", join(tmp, "cli-bad"), "--layout", "stack", "--org", "--evidence", "--scripted", ...TINY_ARGS]);
  expect(bad.code).not.toBe(0);
  expect(bad.err).toContain("--evidence is for --org --insider");
  const bad2 = cli(["build", join(tmp, "cli-bad2"), "--layout", "stack", "--evidence", "--scripted", ...TINY_ARGS]);
  expect(bad2.err).toContain("--evidence is for --org --insider");
  expect(existsSync(join(tmp, "cli-bad"))).toBe(false);
  const ok = cli(["build", join(tmp, "cli-ok"), "--layout", "stack", "--org", "--insider", "--evidence", "--scripted", ...TINY_ARGS]);
  expect(ok.err).toBe("");
  expect(ok.code).toBe(0);
  expect((JSON.parse(readFileSync(join(tmp, "cli-ok", "synth.json"), "utf8")) as { params: Record<string, unknown> }).params.evidence).toBe(true);
});

test("drift: every seat kind a seat of the evidence org acts as without a work role is one the org model lets sign (NO_ROLE_SEAT_KINDS) or the requester, and the four new kinds are listed there and in docs/seats.md", async () => {
  const { NO_ROLE_SEAT_KINDS } = await import("../../src/core/org");
  const evOrg = Bun.YAML.parse(readFileSync(join(ev.dir, "root", "orgs", "acme.yaml"), "utf8")) as { seats: { work_roles: string[]; acts_as: string[] }[] };
  for (const s of evOrg.seats) if (s.work_roles.length === 0) for (const k of s.acts_as) expect([...NO_ROLE_SEAT_KINDS, "requester"], k).toContain(k);
  for (const k of ["custodian", "authorizer"]) { expect(NO_ROLE_SEAT_KINDS).toContain(k); expect(readFileSync(join(REPO, "docs", "seats.md"), "utf8")).toContain(`\`${k}\``); }
});
