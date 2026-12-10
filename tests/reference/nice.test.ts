// SPDX-License-Identifier: Apache-2.0
// The NICE Framework components: read from the committed file, joined into roles, searched and written as skills, in code.
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanEnv } from "../helpers/clean-env";
import { loadNice, LOADOUT_ENV, NICE_FILE, parseNice, roleText, rolesFor } from "../../src/reference/nice";

const nice = loadNice();

test("the committed file is NIST's v2.2.0, unchanged", () => {
  expect(createHash("sha256").update(readFileSync(NICE_FILE)).digest("hex")).toBe("3ad1d9d7e0d6b32895cb569f86c3bc05af2937a68e96eab4d1c9b3d9fa6e575e");
  expect(nice.version).toBe("2.2.0");
});

test("it joins 5 categories, 42 roles and 11 competency areas, each role with its tasks, knowledge and skills", () => {
  expect(nice.categories.map((c) => c.id)).toEqual(["DD", "IN", "IO", "OG", "PD"]);
  expect(nice.roles.length).toBe(42);
  expect(nice.areas.length).toBe(11);
  const counts = Object.fromEntries(nice.categories.map((c) => [c.id, nice.roles.filter((r) => r.category === c.id).length]));
  expect(counts).toEqual({ DD: 9, IN: 2, IO: 7, OG: 17, PD: 7 });
  const ta = nice.role("PD-WRL-006")!;
  expect(ta.title).toBe("Threat Analysis");
  expect(ta.category).toBe("PD");
  expect(ta.tasks.length).toBeGreaterThan(10);
  expect(ta.knowledge.length).toBeGreaterThan(10);
  expect(ta.skills.length).toBeGreaterThan(5);
  for (const s of [...ta.tasks, ...ta.knowledge, ...ta.skills]) expect(s.text.length).toBeGreaterThan(0);
  // the statements are in id order, and every link the file makes from a role is kept
  expect(ta.tasks.map((t) => t.id)).toEqual([...ta.tasks.map((t) => t.id)].sort());
  const links = nice.roles.reduce((n, r) => n + r.tasks.length + r.knowledge.length + r.skills.length, 0);
  expect(links).toBe(1467 + 2852 + 1091);
  expect(nice.role("CI-WRL-001")).toBeUndefined();
});

test("a role is found by its words, ranked in code with ties broken by id", () => {
  const hits = rolesFor(nice, "threat intelligence indicators adversary", 3);
  expect(hits[0]!.role.id).toBe("PD-WRL-006");
  expect(hits.length).toBe(3);
  expect(rolesFor(nice, "threat intelligence indicators adversary", 3)).toEqual(hits);
  expect(rolesFor(nice, "digital forensics evidence", 1)[0]!.role.id).toBe("PD-WRL-002");
  // a role's title words count, and a long statement list is not favoured for its length
  expect(rolesFor(nice, "digital evidence analysis chain of custody", 1)[0]!.role.id).toBe("IN-WRL-002");
  expect(rolesFor(nice, "security control assessment", 1)[0]!.role.id).toBe("OG-WRL-012");
  expect(rolesFor(nice, "incident response containment", 1)[0]!.role.id).toBe("PD-WRL-003");
  expect(rolesFor(nice, "software security code review", 1)[0]!.role.id).toBe("DD-WRL-005");
  expect(rolesFor(nice, "", 3)).toEqual([]);
  expect(rolesFor(nice, "zzzz qqqq", 3)).toEqual([]);
});

const FIXTURE = join(import.meta.dir, "..", "fixtures", "loadout-nice");

test("a role's text is read from the LOADOUT folder named by CASE_LOADOUT_DIR, and its absence is said plainly, never thrown", () => {
  expect(LOADOUT_ENV).toBe("CASE_LOADOUT_DIR");
  const t = roleText("PD-WRL-006", FIXTURE);
  expect(t.ok).toBe(true);
  if (t.ok) {
    expect(t.id).toBe("know.nice-pd-wrl-006");
    expect(t.text.startsWith("You work in the NICE Framework v2.2.0 role PD-WRL-006, Threat Analysis.")).toBe(true);
    expect(t.text).toContain("Responsible for");
  }
  const unset = roleText("PD-WRL-006", undefined);
  expect(unset.ok || unset.why).toContain("CASE_LOADOUT_DIR is not set");
  expect(roleText("PD-WRL-006", "").ok).toBe(false);
  const missing = roleText("PD-WRL-001", FIXTURE);
  expect(missing.ok || missing.why).toContain("know.nice-pd-wrl-001@1-body.md is not in CASE_LOADOUT_DIR");
  expect(roleText("PD-WRL-006", join(FIXTURE, "no-such-folder")).ok).toBe(false);
});


test("a file that is not the components shape is refused with a sentence", () => {
  expect(() => parseNice({})).toThrow("the NICE components file has no documents, elements or relationships");
  expect(() => parseNice({ documents: [], elements: [], relationships: [] })).toThrow("the NICE components file names no version");
});

test("bun run roles lists, shows, searches and writes a skill; a wrong command line is a usage error", () => {
  const home = mkdtempSync(join(tmpdir(), "nice-home-"));
  const run = (...args: string[]) => {
    const r = Bun.spawnSync(["bun", "run", "src/cli/roles.ts", ...args], { cwd: join(import.meta.dir, "..", ".."), timeout: 120_000, env: cleanEnv(home), stdout: "pipe", stderr: "pipe" });
    return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
  };
  const list = run("list", "--category", "PD");
  expect(list.code).toBe(0);
  expect(list.out.trim().split("\n").length).toBe(7);
  expect(list.out).toContain("PD-WRL-006  Threat Analysis");
  const show = run("show", "PD-WRL-006", "--json");
  expect(show.code).toBe(0);
  expect((JSON.parse(show.out) as { id: string }).id).toBe("PD-WRL-006");
  expect(run("search", "incident", "response", "containment").out.split("\n")[0]).toContain("PD-WRL-003");
  const text = Bun.spawnSync(["bun", "run", "src/cli/roles.ts", "text", "OG-WRL-013"], { cwd: join(import.meta.dir, "..", ".."), env: cleanEnv(home, { CASE_LOADOUT_DIR: FIXTURE }), stdout: "pipe", stderr: "pipe" });
  expect(text.exitCode).toBe(0);
  expect(text.stdout.toString()).toContain("role OG-WRL-013");
  const none = run("text", "OG-WRL-013");
  expect(none.code).toBe(1);
  expect(none.err).toContain("CASE_LOADOUT_DIR is not set");
  expect(run("skill", "PD-WRL-006").code).toBe(2);
  const bad = run("show", "XX-WRL-999");
  expect(bad.code).toBe(1);
  expect(bad.err).toContain("there is no NICE work role XX-WRL-999");
  expect(run().code).toBe(2);
  expect(run("nope").err).toContain("usage:");
  rmSync(home, { recursive: true, force: true });
});

