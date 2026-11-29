import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { orgOf } from "../../src/core/org";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { loadOrg } from "../../src/modules/org";
import { loadRegistry, WORKBENCH_TRUSTED_ONLY } from "../../src/modules/registry-record";

const dirs: string[] = [];
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), "rw-org-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A small real org over the committed NICE roles index: a SOC L2 seat, an AO seat and a requester seat. */
function orgYaml(over: { id?: string; synthetic?: boolean; persons?: string; policy?: string } = {}): string {
  return [
    "kind: org",
    `id: ${over.id ?? "acme"}`,
    "title: Acme",
    "version: 1",
    ...(over.synthetic === true ? ["synthetic: true"] : []),
    "teams:",
    "  - { id: soc, title: SOC }",
    "  - { id: grc, title: GRC }",
    "seats:",
    "  - { id: soc-l2, team: soc, title: SOC L2, work_roles: [PD-WRL-001], acts_as: [soc-analyst], views: [analyst] }",
    "  - { id: ao, team: grc, title: AO, work_roles: [OG-WRL-013], acts_as: [authorizing-official], views: [leader] }",
    "persons:",
    over.persons ?? "  - { id: synth-person, holds: [{ seat: soc-l2 }] }\n  - { id: synth-ao, holds: [{ seat: ao, from: '2030-01-01T00:00:00.000Z' }] }",
    ...(over.policy === undefined ? [] : [over.policy]),
    "",
  ].join("\n");
}

interface Rig { config: Config; registry: ReturnType<typeof loadRegistry>; dir: string }

/** A configuration over one root holding orgs/<file>; `synth` puts a synth.json beside the configuration file. */
function rig(opts: { org?: string | null; user?: string; role?: string; yaml?: string; trusted?: boolean; synth?: boolean } = {}): Rig {
  const dir = tmp();
  const root = join(dir, "root");
  mkdirSync(join(root, "orgs"), { recursive: true });
  writeFileSync(join(root, "orgs", "acme.yaml"), opts.yaml ?? orgYaml());
  const lines = [`data_dir: ${join(dir, "data")}`, `user: ${opts.user ?? "synth-person"}`, `role: ${opts.role ?? "analyst"}`, "roots:", `  - { path: ${root}, trusted: ${opts.trusted ?? true} }`];
  if (opts.org !== null) lines.push(`org: ${opts.org ?? "acme"}`);
  const path = join(dir, "config.yaml");
  writeFileSync(path, `${lines.join("\n")}\n`);
  if (opts.synth === true) writeFileSync(join(dir, "synth.json"), "{}\n");
  const config = loadConfig({ path, env: {}, home: dir, repoRoot: dir });
  const registry = loadRegistry(config.roots);
  return { config, registry, dir };
}

test("org is a trusted-only kind", () => {
  expect(WORKBENCH_TRUSTED_ONLY).toContain("org");
});

test("no org key: loadOrg is null and nothing is read", () => {
  const r = rig({ org: null });
  expect(r.config.org).toBeNull();
  expect(loadOrg(r.registry, r.config)).toBeNull();
});

test("the named org loads: the org with its defaults, its canonical bytes and their sha256", () => {
  const r = rig();
  const got = loadOrg(r.registry, r.config);
  expect(got).not.toBeNull();
  if (got === null || "problem" in got) throw new Error(`refused: ${JSON.stringify(got)}`);
  const m = r.registry.get("org", "acme")!;
  const org = orgOf(m.body);
  expect(got.org).toEqual(org);
  expect(got.bytes).toBe(canonical(org as unknown as Json));
  expect(got.hash).toBe(sha256Hex(got.bytes));
  expect(got.org.persons.map((p) => p.id)).toEqual(["synth-person", "synth-ao"]);
});

test("a configuration naming an org no trusted root holds is refused with the sentence", () => {
  const r = rig({ org: "globex" });
  expect(loadOrg(r.registry, r.config)).toEqual({ problem: 'the configuration names org "globex", but no trusted root holds an org manifest with that id' });
});

test("an org manifest in an untrusted root is refused by the registry, and loadOrg says why", () => {
  const r = rig({ trusted: false });
  expect(r.registry.get("org", "acme")).toBeNull();
  expect(r.registry.problems.map((p) => p.error)).toContain("an org manifest is accepted only from a trusted root");
  const got = loadOrg(r.registry, r.config);
  expect(got).not.toBeNull();
  expect(got !== null && "problem" in got ? got.problem : "").toStartWith('the configuration names org "acme", but no trusted root holds an org manifest with that id; refused: ');
  expect(got !== null && "problem" in got ? got.problem : "").toEndWith("acme.yaml: an org manifest is accepted only from a trusted root");
});

test("an org orgProblem refuses does not load: single_signer_sod with two persons", () => {
  const r = rig({ yaml: orgYaml({ policy: "policy: { single_signer_sod: true }" }) });
  const got = loadOrg(r.registry, r.config);
  expect(got !== null && "problem" in got ? got.problem : "").toMatch(/^org "acme" \(.*acme\.yaml\) does not load: single_signer_sod is allowed only in an org of one person and no persona$/);
});

test("an org with a work role the NICE file does not have is refused", () => {
  const r = rig({ yaml: orgYaml().replace("work_roles: [OG-WRL-013]", "work_roles: [OG-WRL-999]") });
  const got = loadOrg(r.registry, r.config);
  expect(got !== null && "problem" in got ? got.problem : "").toEndWith("does not load: seat ao names work role OG-WRL-999, which is not a NICE v2.2.0 work role");
});

test("an acts_as kind the seat's work roles do not justify is refused (seat kinds come from the roles index)", () => {
  const r = rig({ yaml: orgYaml().replace("acts_as: [authorizing-official]", "acts_as: [soc-analyst]") });
  const got = loadOrg(r.registry, r.config);
  expect(got !== null && "problem" in got ? got.problem : "").toEndWith("does not load: seat ao acts as soc-analyst, which none of its work roles (OG-WRL-013) justifies");
});

test("a synthetic org is refused outside a synthetic setup and loads with a synth.json beside the configuration", () => {
  const out = rig({ yaml: orgYaml({ synthetic: true }) });
  expect(out.config.synthetic).toBe(false);
  const got = loadOrg(out.registry, out.config);
  expect(got !== null && "problem" in got ? got.problem : "").toEndWith("does not load: org acme is synthetic; a synthetic org loads only in a synthetic setup");
  const inside = rig({ yaml: orgYaml({ synthetic: true }), synth: true });
  expect(inside.config.synthetic).toBe(true);
  const ok = loadOrg(inside.registry, inside.config);
  expect(ok !== null && !("problem" in ok) ? ok.org.synthetic : null).toBe(true);
});

test("the configuration's user must be a person of the org", () => {
  const r = rig({ user: "someone-else" });
  expect(loadOrg(r.registry, r.config)).toEqual({ problem: 'org "acme" does not list the configuration\'s user "someone-else" as a person' });
});

test("the configuration's role must be a view of a seat the user holds, at any time", () => {
  const r = rig({ role: "leader" });
  expect(loadOrg(r.registry, r.config)).toEqual({ problem: 'the configuration\'s role "leader" is not a view of a seat "synth-person" holds in org "acme" (its views: analyst)' });
  // a hold that has not begun yet still gives its views: the server's view does not change mid-run
  const later = rig({ user: "synth-ao", role: "leader" });
  const got = loadOrg(later.registry, later.config);
  expect(got !== null && !("problem" in got) ? got.org.id : got).toBe("acme");
});
