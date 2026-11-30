// SPDX-License-Identifier: Apache-2.0
// The NICE role index: every v2.2.0 work role once, with its skill, the loops that perform it, its seat and its report kinds; checked
// against the NICE file and the loop manifests in code; its coverage; and the 42 skill files, which can never drift from niceSkill.
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanEnv } from "../helpers/clean-env";
import { loadNice, niceSkill } from "../../src/reference/nice";
import { coverage, loadRoles, parseRoles, REPORT_KINDS, RolesError, ROLES_FILE, SKILLS_DIR, writeSkills } from "../../src/reference/roles";

const nice = loadNice();
const index = loadRoles();
const REPO = join(import.meta.dir, "..", "..");
const raw = (): Record<string, unknown> => Bun.YAML.parse(readFileSync(ROLES_FILE, "utf8")) as Record<string, unknown>;
const always = (): boolean => true;

test("every v2.2.0 work role is in the index once, with the JSON's id, title and category, and its skill named for it", () => {
  expect(index.version).toBe("2.2.0");
  expect(index.roles.map((r) => r.id)).toEqual(nice.roles.map((r) => r.id));
  for (const r of index.roles) {
    const n = nice.role(r.id)!;
    expect([r.title, r.category]).toEqual([n.title, n.category]);
    expect(r.skill).toBe(`nice-${r.id.toLowerCase()}`);
    expect(r.seat).toMatch(/^[a-z][a-z0-9-]*$/);
  }
});

test("the ten report kinds are the roadmap's, and every role's kinds are among them", () => {
  expect(REPORT_KINDS).toEqual(["triage-note", "assessment", "sitrep", "conformance-report", "decision-record", "action-request", "plan", "status-report", "after-action", "advisory"]);
  expect(index.reportKinds).toEqual([...REPORT_KINDS]);
  for (const r of index.roles) for (const k of [...r.produces, ...r.consumes]) expect(REPORT_KINDS).toContain(k as never);
  expect(index.dcwfTrack).toContain("DCWF");
});

test("a built loop is a loop manifest today; investigation serves Threat Analysis, source-health Data Analysis, improve only the platform", () => {
  const ta = index.roles.find((r) => r.id === "PD-WRL-006")!;
  expect(ta.loops.find((l) => l.id === "investigation")).toEqual({ id: "investigation", status: "built", slice: null });
  const da = index.roles.find((r) => r.id === "IO-WRL-001")!;
  expect(da.loops.find((l) => l.id === "source-health")?.status).toBe("built");
  expect(index.roles.some((r) => r.loops.some((l) => l.id === "improve"))).toBe(false);
  expect(index.platformLoops.map((l) => l.id)).toContain("improve");
  for (const l of [...index.platformLoops, ...index.roles.flatMap((r) => r.loops)].filter((l) => l.status === "built")) {
    expect(existsSync(join(REPO, "sample", "loops", `${l.id}.yaml`)) || existsSync(join(REPO, "synth", "root", "loops", `${l.id}.yaml`)) || existsSync(join(REPO, "synth", "layouts", "stack", "loops", `${l.id}.yaml`))).toBe(true);
  }
  const ao = index.roles.find((r) => r.id === "OG-WRL-013")!;
  // slice 17 built the three review-only decision loops, in the synthetic overlay
  expect(ao.loops).toContainEqual({ id: "authorize-system", status: "built", slice: null });
});

test("an index that does not match the NICE file or the loops is refused with a sentence", () => {
  const refuse = (edit: (y: Record<string, unknown>) => void, words: string, exists: (id: string) => boolean = always) => {
    const y = raw();
    edit(y);
    expect(() => parseRoles(y, nice, exists)).toThrow(RolesError);
    expect(() => parseRoles(y, nice, exists)).toThrow(words);
  };
  const roles = (y: Record<string, unknown>) => y.roles as Record<string, unknown>[];
  refuse((y) => { roles(y).pop(); }, "PD-WRL-007 is not in the role index");
  refuse((y) => { roles(y).push({ ...roles(y)[0] }); }, "DD-WRL-001 is in the role index twice");
  refuse((y) => { roles(y).push({ ...roles(y)[0], id: "CI-WRL-001" }); }, "CI-WRL-001 is not a NICE v2.2.0 work role");
  refuse((y) => { roles(y)[0]!.title = "Architecture"; }, "DD-WRL-001's title is \"Cybersecurity Architecture\" in the NICE file, not \"Architecture\"");
  refuse((y) => { roles(y)[0]!.category = "OG"; }, "DD-WRL-001's category is DD in the NICE file, not OG");
  refuse((y) => { roles(y)[0]!.skill = "architect"; }, "DD-WRL-001's skill must be nice-dd-wrl-001");
  refuse((y) => { roles(y)[0]!.loops = [{ id: "x", status: "done" }]; }, "DD-WRL-001: loop x has status \"done\"; it is built, planned or weak-fit");
  refuse((y) => { roles(y)[0]!.loops = [{ id: "x", status: "planned", slice: 3 }]; }, "DD-WRL-001: loop x's slice must be a whole number from 16 to 28");
  refuse((y) => { roles(y)[0]!.produces = ["memo"]; }, "DD-WRL-001 produces \"memo\", which is not a report kind");
  refuse((y) => { roles(y)[0]!.seat = ""; }, "DD-WRL-001 names no seat");
  refuse((y) => { roles(y)[0]!.loops = [{ id: "investigation", status: "planned", slice: 19 }]; }, "loop investigation is built for one role and planned for slice 19 for another");
  refuse(() => {}, "loop investigation is built, but no loop manifest has that id", (id) => id !== "investigation");
  refuse((y) => { y.report_kinds = ["assessment"]; }, "report_kinds must be the ten report kinds");
  expect(() => parseRoles([], nice, always)).toThrow("the role index is not a mapping");
});

test("coverage gives each role built, planned or none, with its loops and seat", () => {
  const rows = coverage(index);
  expect(rows.map((r) => r.id)).toEqual(nice.roles.map((r) => r.id));
  const ta = rows.find((r) => r.id === "PD-WRL-006")!;
  expect(ta.status).toBe("built");
  expect(ta.built).toContain("investigation");
  expect(ta.planned).toContainEqual({ id: "warning-watch", slice: 20 });
  const ao = rows.find((r) => r.id === "OG-WRL-013")!;
  expect(ao.status).toBe("built");
  expect(ao.built).toEqual(["authorize-system"]);
  const dt = rows.find((r) => r.id === "PD-WRL-002")!;
  expect(dt.status).toBe("planned");
  expect(dt.built).toEqual([]);
  // a role with only weak-fit loops has none; a role with no loop at all has none
  const weak = parseRoles({ ...raw(), roles: (raw().roles as Record<string, unknown>[]).map((r) => (r.id === "OG-WRL-013" ? { ...r, loops: [{ id: "strategy-plan", status: "weak-fit" }] } : r)) }, nice, always);
  expect(coverage(weak).find((r) => r.id === "OG-WRL-013")!.status).toBe("none");
  for (const r of rows) expect(r.status === "built" ? r.built.length > 0 : r.built.length === 0).toBe(true);
});

test("the 42 skill files in the sample are niceSkill's output exactly, so they cannot drift", () => {
  expect(SKILLS_DIR).toBe(join(REPO, "sample", "context", "skills", "nice"));
  const names = readdirSync(SKILLS_DIR).sort();
  expect(names).toEqual(nice.roles.map((r) => `nice-${r.id.toLowerCase()}.md`).sort());
  for (const r of nice.roles) expect(readFileSync(join(SKILLS_DIR, `nice-${r.id.toLowerCase()}.md`), "utf8")).toBe(niceSkill(r, {}, nice.version));
});

test("writeSkills writes all 42 into an empty folder and refuses a non-empty one or one inside the repo", () => {
  const dir = mkdtempSync(join(tmpdir(), "nice-skills-"));
  try {
    const out = join(dir, "skills");
    expect(writeSkills(nice, out, REPO)).toBe(42);
    expect(readFileSync(join(out, "nice-pd-wrl-006.md"), "utf8")).toBe(niceSkill(nice.role("PD-WRL-006")!, {}, nice.version));
    expect(() => writeSkills(nice, out, REPO)).toThrow(`${out} is not empty`);
    expect(() => writeSkills(nice, join(REPO, "sample", "context", "skills"), REPO)).toThrow("is inside the repository");
    // the sample's own folder may be rewritten, but only while it holds nothing but nice skills
    const fake = join(dir, "repo");
    mkdirSync(join(fake, "sample", "context", "skills", "nice"), { recursive: true });
    writeFileSync(join(fake, "sample", "context", "skills", "nice", "other.md"), "x");
    expect(() => writeSkills(nice, join(fake, "sample", "context", "skills", "nice"), fake)).toThrow("holds other.md, which is not a NICE skill file");
    rmSync(join(fake, "sample", "context", "skills", "nice", "other.md"));
    writeFileSync(join(fake, "sample", "context", "skills", "nice", "nice-old.md"), "x");
    expect(writeSkills(nice, join(fake, "sample", "context", "skills", "nice"), fake)).toBe(42);
    expect(existsSync(join(fake, "sample", "context", "skills", "nice", "nice-old.md"))).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("slice 18 built the loop intake-triage, in the stack layout's overlay, for the three roles that perform it; no loop is planned for slice 18 any more", () => {
  for (const id of ["PD-WRL-001", "IO-WRL-007", "PD-WRL-006"]) {
    const role = index.roles.find((r) => r.id === id)!;
    expect(role.loops.find((l) => l.id === "intake-triage")).toEqual({ id: "intake-triage", status: "built", slice: null });
    expect(coverage(index).find((r) => r.id === id)!.built).toContain("intake-triage");
  }
  expect(index.roles.flatMap((r) => r.loops).filter((l) => l.status === "planned" && l.slice === 18)).toEqual([]);
  // the overlay's loop is the one the index names: its case type and its publish gate's seat kind are roles' seats
  const loop = Bun.YAML.parse(readFileSync(join(REPO, "synth", "layouts", "stack", "loops", "intake-triage.yaml"), "utf8")) as { id: string; case_type: string };
  expect(loop).toMatchObject({ id: "intake-triage", case_type: "alert-triage" });
});

test("bun run roles coverage prints the table, by category; skills writes a folder; a wrong command line is a usage error", () => {
  const home = mkdtempSync(join(tmpdir(), "roles-home-"));
  try {
    const run = (...args: string[]) => {
      const r = Bun.spawnSync(["bun", "run", "src/cli/roles.ts", ...args], { cwd: REPO, timeout: 120_000, env: cleanEnv(home), stdout: "pipe", stderr: "pipe" });
      return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
    };
    const all = run("coverage");
    expect(all.code).toBe(0);
    expect(all.out).toMatch(/PD-WRL-006\s+Threat Analysis\s+.*investigation/);
    // slice 17's three review loops are built, and no loop is planned for slice 17 any more
    expect(all.out).toMatch(/OG-WRL-013\s+Systems Authorization\s+authorize-system\s/);
    expect(all.out).toMatch(/OG-WRL-014\s+.*\sauthorize-system, risk-decision\s/);
    expect(all.out).toMatch(/DD-WRL-001\s+Cybersecurity Architecture\s+design-review\s/);
    expect(all.out).not.toContain("(17)");
    expect(all.out).toMatch(/PD-WRL-001\s+.*intake-triage/);
    expect(all.out).not.toContain("(18)");
    expect(all.out).toMatch(/built \d+, planned \d+, none \d+ of 42/);
    const pd = run("coverage", "--category", "pd");
    expect(pd.code).toBe(0);
    expect(pd.out.split("\n").filter((l) => l.startsWith("PD-WRL-")).length).toBe(7);
    expect(pd.out).not.toContain("OG-WRL-");
    expect(run("coverage", "--category").code).toBe(2);
    const out = join(home, "skills");
    const w = run("skills", out);
    expect(w.code).toBe(0);
    expect(readdirSync(out).length).toBe(42);
    const again = run("skills", out);
    expect(again.code).toBe(1);
    expect(again.err).toContain("is not empty");
    expect(run("skills").code).toBe(2);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
