// SPDX-License-Identifier: Apache-2.0
// The personas' text is LOADOUT's: the loader rule, and the sync that writes CASE's copies from it.
import { expect, test } from "bun:test";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanEnv } from "../helpers/clean-env";
import { applyLoadoutPersonas, loadoutPersona, PERSONAS_DIR, syncPersonas } from "../../src/reference/personas";

const FIXTURE = join(import.meta.dir, "..", "fixtures", "loadout-context");
const REPO = join(import.meta.dir, "..", "..");
const copies = readdirSync(PERSONAS_DIR).filter((n) => n.endsWith(".md") && n !== "README.md").sort();

test("LOADOUT holds all 14 personas and the sync reproduces CASE's copies byte for byte", () => {
  expect(copies.length).toBe(14);
  const tmp = mkdtempSync(join(tmpdir(), "personas-sync-"));
  try {
    cpSync(PERSONAS_DIR, tmp, { recursive: true });
    for (const f of copies) writeFileSync(join(tmp, f), "stale\n");
    const r = syncPersonas(FIXTURE, tmp);
    expect(r.written.length).toBe(14);
    expect(r.missing).toEqual([]);
    for (const f of copies) expect(readFileSync(join(tmp, f), "utf8")).toBe(readFileSync(join(PERSONAS_DIR, f), "utf8"));
    expect(syncPersonas(FIXTURE, tmp).unchanged.length).toBe(14);
  } finally { rmSync(tmp, { recursive: true }); }
});

test("the sync refuses without the setting, and writes nothing for a persona LOADOUT lacks", () => {
  expect(() => syncPersonas(undefined, PERSONAS_DIR)).toThrow("CASE_LOADOUT_DIR is not set");
  const tmp = mkdtempSync(join(tmpdir(), "personas-sync-"));
  try {
    cpSync(PERSONAS_DIR, tmp, { recursive: true });
    writeFileSync(join(tmp, "ghost.md"), "---\nkind: persona\nid: ghost\ntitle: Ghost\n---\nBoo\n");
    const r = syncPersonas(FIXTURE, tmp);
    expect(r.missing).toEqual(["ghost"]);
    expect(readFileSync(join(tmp, "ghost.md"), "utf8")).toContain("Boo");
  } finally { rmSync(tmp, { recursive: true }); }
});

test("the loader rule: LOADOUT's text is used only when it is byte for byte the copy, so the recorded hash is of what was used; otherwise the copy, with a note", () => {
  const tmp = mkdtempSync(join(tmpdir(), "personas-rule-"));
  try {
    const mk = (id: string, bytes: string) => { const path = join(tmp, `${id}.md`); writeFileSync(path, bytes); return { kind: "persona", id, title: "t", text: "copy", path }; };
    const file = (id: string) => readFileSync(join(FIXTURE, `know.persona-${id}@1-body.md`), "utf8");
    const same = mk("analyst", `---\nkind: persona\nid: analyst\ntitle: Analyst\n---\n${file("analyst")}`);
    const differs = mk("planner", `---\nkind: persona\nid: planner\ntitle: Planner\n---\nolder text\n`);
    const ghost = mk("ghost", "---\nkind: persona\nid: ghost\ntitle: Ghost\n---\nBoo\n");
    const skill = { ...mk("analyst", "x"), kind: "skill", text: "s" };
    const notes = applyLoadoutPersonas([same, differs, ghost, skill], FIXTURE);
    expect(same.text).toBe("copy");
    expect(differs.text).toBe("copy");
    expect(notes.join("\n")).toContain("the copy differs from LOADOUT: run `bun run personas sync`");
    expect(notes.join("\n")).toContain("ghost");
    expect(skill.text).toBe("s");
    expect(applyLoadoutPersonas([same], undefined)).toEqual([]);
    const miss = loadoutPersona("ghost", FIXTURE);
    expect(miss.ok || miss.why).toContain("CASE's copy is used");
  } finally { rmSync(tmp, { recursive: true }); }
});

test("bun run personas sync says what it did, and refuses without the setting", () => {
  const home = mkdtempSync(join(tmpdir(), "personas-home-"));
  try {
    const none = Bun.spawnSync(["bun", "run", "src/cli/context.ts", "sync"], { cwd: REPO, env: cleanEnv(home, { CASE_LOADOUT_DIR: "" }), stdout: "pipe", stderr: "pipe" });
    expect(none.exitCode).toBe(1);
    expect(none.stderr.toString()).toContain("CASE_LOADOUT_DIR is not set");
    const ok = Bun.spawnSync(["bun", "run", "src/cli/context.ts", "sync"], { cwd: REPO, env: cleanEnv(home, { CASE_LOADOUT_DIR: FIXTURE }), stdout: "pipe", stderr: "pipe" });
    expect(ok.exitCode).toBe(0);
    expect(ok.stdout.toString()).toContain("personas: 0 written, 14 already the same, 0 not in LOADOUT");
  } finally { rmSync(home, { recursive: true }); }
});

test("a title or id with a line break, a colon or a quote is written as one quoted value, never as a front-matter line of its own", () => {
  const { personaFile } = require("../../src/reference/personas") as typeof import("../../src/reference/personas");
  const bad = personaFile({ id: "x", title: "T\nkind: skill\nrole: admin", body_file: "b", text: "body\n" });
  const fm = bad.split("\n---\n")[0]!;
  expect(fm.split("\n").filter((l) => l.startsWith("kind:"))).toHaveLength(1);
  const parsed = Bun.YAML.parse(fm.replace(/^---\n/, "")) as Record<string, unknown>;
  expect(parsed).toEqual({ kind: "persona", id: "x", title: "T\nkind: skill\nrole: admin" });
  for (const title of ["a: b", "a #c", "'q'", " x", "true", "12"]) {
    const p = Bun.YAML.parse(personaFile({ id: "x", title, body_file: "b", text: "" }).split("\n---\n")[0]!.replace(/^---\n/, "")) as Record<string, unknown>;
    expect(p.title).toBe(title);
  }
  expect(personaFile({ id: "x", title: "OSINT analyst", body_file: "b", text: "t" })).toBe("---\nkind: persona\nid: x\ntitle: OSINT analyst\n---\nt");
});
