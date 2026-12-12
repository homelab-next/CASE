// SPDX-License-Identifier: Apache-2.0
// The skills, procedures, rules and standard are LOADOUT's text: the check, the sync, and the profile note.
import { expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanEnv } from "../helpers/clean-env";
import { applyLoadoutContext, CONTEXT_DIR, profileNotes, syncContext } from "../../src/reference/context";

const FIXTURE = join(import.meta.dir, "..", "fixtures", "loadout-context");
const REPO = join(import.meta.dir, "..", "..");
const FILES = ["skills/ask-the-person.md", "skills/building-loops.md", "skills/find-the-device.md", "skills/sat-ach.md", "skills/writing-guide.md", "procedures/assemble.md", "procedures/research.md", "rules.md", "standards/icd203.yaml"];

const withCopy = (f: (tmp: string) => void): void => {
  const tmp = mkdtempSync(join(tmpdir(), "context-sync-"));
  try { cpSync(CONTEXT_DIR, tmp, { recursive: true }); f(tmp); } finally { rmSync(tmp, { recursive: true }); }
};

test("every copy is already what LOADOUT holds: the sync writes nothing on the fixture", () => {
  withCopy((tmp) => {
    const rs = syncContext(FIXTURE, tmp);
    expect(rs.map((r) => [r.label, r.written.length, r.unchanged.length, r.missing.length])).toEqual([["personas", 0, 14, 0], ["skills", 0, 5, 0], ["procedures", 0, 2, 0], ["rules", 0, 1, 0], ["standards", 0, 1, 0]]);
  });
});

test("the sync restores a stale body behind the copy's own front matter, and the standard whole; nothing for what LOADOUT lacks", () => {
  withCopy((tmp) => {
    for (const f of FILES) writeFileSync(join(tmp, f), f.endsWith(".yaml") ? "id: icd203\nstale: 1\n" : readFileSync(join(tmp, f), "utf8").replace(/\n---\n[\s\S]*$/, "\n---\nstale\n"));
    writeFileSync(join(tmp, "skills", "ghost.md"), "---\nkind: skill\nid: ghost\ntitle: Ghost\n---\nBoo\n");
    const rs = syncContext(FIXTURE, tmp);
    expect(rs.find((r) => r.label === "skills")!.missing).toEqual(["ghost"]);
    expect(readFileSync(join(tmp, "skills", "ghost.md"), "utf8")).toContain("Boo");
    for (const f of FILES) expect(readFileSync(join(tmp, f), "utf8")).toBe(readFileSync(join(CONTEXT_DIR, f), "utf8"));
    expect(() => syncContext(undefined, tmp)).toThrow("CASE_LOADOUT_DIR is not set");
  });
});

test("the check: a differing copy or one LOADOUT lacks is a plain note, a profile naming what LOADOUT lacks is a note, and nothing is substituted", () => {
  const tmp = mkdtempSync(join(tmpdir(), "context-check-"));
  try {
    const mk = (kind: string, id: string, bytes: string) => { const path = join(tmp, `${kind}-${id}`); writeFileSync(path, bytes); return { kind, id, path }; };
    const same = mk("skill", "sat-ach", readFileSync(join(CONTEXT_DIR, "skills/sat-ach.md"), "utf8"));
    const differs = mk("procedure", "research-sop", "---\nkind: procedure\nid: research-sop\ntitle: R\n---\nolder\n");
    const ghost = mk("skill", "ghost", "---\nkind: skill\nid: ghost\ntitle: G\n---\nBoo\n");
    const std = mk("standard", "icd203", "stale\n");
    const prof = mk("profile", "p", "kind: profile\nid: p\ntitle: P\nstages:\n  a:\n    agent: x\n    persona: analyst\n    goal: g\n    skills: [sat-ach, nope]\n  b:\n    agent: y\n    persona: nobody\n    goal: g\n");
    const notes = applyLoadoutContext([same, differs, ghost, std, prof], FIXTURE).join("\n");
    expect(notes).toContain("the copy differs from LOADOUT: run `bun run context sync` (procedure research-sop");
    expect(notes).toContain("(standard icd203");
    expect(notes).toContain("the skill ghost is not in CASE_LOADOUT_DIR");
    expect(notes).toContain("the profile p names the skill nope, which LOADOUT lacks");
    expect(notes).toContain("the profile p names the persona nobody, which LOADOUT lacks");
    expect(notes).not.toContain("sat-ach");
    expect(notes).not.toContain("persona analyst");
    expect(readFileSync(differs.path, "utf8")).toContain("older");
    expect(applyLoadoutContext([differs], undefined)).toEqual([]);
  } finally { rmSync(tmp, { recursive: true }); }
});

test("CASE's own profiles name only what LOADOUT holds", () => {
  for (const f of ["profile", "builder-profile", "device-check-profile", "improve-profile", "triage-profile", "unknown-device-profile"]) expect(profileNotes(join(CONTEXT_DIR, `${f}.yaml`), FIXTURE)).toEqual([]);
});

test("bun run context sync reports every copy already the same, and refuses a missing command", () => {
  const home = mkdtempSync(join(tmpdir(), "context-home-"));
  try {
    const r = Bun.spawnSync(["bun", "run", "src/cli/context.ts", "sync"], { cwd: REPO, env: cleanEnv(home, { CASE_LOADOUT_DIR: FIXTURE }), stdout: "pipe", stderr: "pipe" });
    expect(r.exitCode).toBe(0);
    expect(r.stdout.toString()).toContain("0 written, 23 already the same, 0 not in LOADOUT");
    const old = Bun.spawnSync(["bun", "run", "src/cli/context.ts"], { cwd: REPO, env: cleanEnv(home, { CASE_LOADOUT_DIR: "" }), stdout: "pipe", stderr: "pipe" });
    expect(old.exitCode).toBe(2);
  } finally { rmSync(home, { recursive: true }); }
});
